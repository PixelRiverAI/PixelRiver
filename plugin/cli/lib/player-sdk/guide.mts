import type { Field, Guide, Obj, Section } from './types.mts'

type Plain = Record<string, unknown>
const record = (v: unknown): v is Plain => !!v && typeof v === 'object' && !Array.isArray(v)
const names = ['look', 'place', 'moves', 'sound', 'rules'] as const
const isSection = (v: unknown): v is Section => names.some((name) => name === v)

/**
 * A line that people read: not blank, no control or direction characters and no
 * half emoji, as slice() can leave behind. The app throws away a whole message
 * with one of those in it, and a game without its `ready` never opens.
 */
export function plainText(v: unknown, max: number): v is string {
  return typeof v === 'string' && v.length <= max && v.trim().length > 0 &&
    !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\p{Cs}]/u.test(v)
}

/**
 * Check and copy the description of a game. Any part of the wrong shape, or
 * more than 48 KB, and there is no guide at all. A line about an object or a
 * setting that does not exist is left out. `skipped` collects both in words,
 * so that a build can fail where a player's device carries on.
 */
export function checkGuide(raw: unknown, objects: Obj[], skipped: string[] = []): Guide | undefined {
  try {
    const text = JSON.stringify(raw)
    if (text === undefined || text.length > 48 * 1024) throw Error('more than 48 KB')
    return read(JSON.parse(text), objects, skipped)
  } catch (error) {
    skipped.push('the whole guide: ' + (error instanceof Error ? error.message : error))
  }
}

function read(raw: unknown, objects: Obj[], skipped: string[]): Guide {
  const known = new Map(objects.map((o) => [o.id, o]))
  // A kind is what the player calls it: the name in the palette, else the kind.
  const kinds = new Set(objects.flatMap((o) => [o.palette, o.kind, o.label]))
  const need = (ok: boolean, what: string) => {
    if (!ok) throw Error(what)
  }
  const keep = (ok: boolean, line: string) => {
    if (!ok) skipped.push(line)
    return ok
  }
  const has = (id: string, key: string) => {
    const object = known.get(id)
    return !!object && Object.hasOwn(object.fields, key)
  }
  const setting = (path: string) => {
    const [id, key, ...more] = path.split('/')
    return !more.length && key !== undefined && has(id, key)
  }
  const target = (path: string) => {
    const [id, key, ...more] = path.split('/')
    return known.has(path) || setting(path) ||
      (!more.length && !!known.get(id)?.tools?.some((tool) => tool.id === key))
  }
  function shape(v: unknown, keys: string[], where: string): Plain {
    if (!record(v)) throw Error(where + ' has the wrong shape')
    for (const key of Object.keys(v)) need(keys.includes(key), where + ' does not know ' + key)
    return v
  }
  function list(v: unknown, max: number, where: string): unknown[] {
    if (!Array.isArray(v)) throw Error(where + ' is not a list')
    need(v.length <= max, where + ' has more than ' + max)
    return v
  }
  function texts(v: unknown, max: number, where: string): string[] {
    return list(v, max, where).map((item) => string(item, where))
  }
  function string(v: unknown, where: string): string {
    if (typeof v !== 'string') throw Error(where + ' is not text')
    return v
  }
  function label(v: unknown, where: string): string {
    if (!plainText(v, 32)) throw Error(where + ' needs 1 to 32 plain characters')
    return v
  }
  // Keep the lines for which `line` finds something to say.
  function table<T>(v: unknown, where: string, line: (key: string, value: unknown, path: string) => T | undefined) {
    if (!record(v)) throw Error(where + ' has the wrong shape')
    const kept: [string, T][] = []
    for (const [key, value] of Object.entries(v)) {
      const result = line(key, value, where + ' ' + key)
      if (result !== undefined) kept.push([key, result])
    }
    return Object.fromEntries(kept)
  }
  // The other names of a clip or a sound may be wrong one by one.
  function refer<K extends string>(from: Plain, id: string, keys: readonly K[], where: string) {
    const found: Partial<Record<K, string>> = {}
    for (const key of keys) {
      if (from[key] === undefined) continue
      const name = string(from[key], where)
      if (keep(has(id, name), where + ', ' + key + ' ' + name)) found[key] = name
    }
    return found
  }

  const from = shape(raw, ['sections', 'stars', 'about', 'many', 'words', 'clips', 'sounds', 'ways',
    'length', 'keepsRun', 'restarts'], 'guide')
  const guide: Guide = {}
  if (from.sections !== undefined)
    guide.sections = table(from.sections, 'sections', (path, value, where) => {
      if (!isSection(value)) throw Error(where + ' is no group')
      return keep(target(path), where) ? value : undefined
    })
  if (from.stars !== undefined)
    guide.stars = [...new Set(texts(from.stars, 12, 'stars'))].filter((path) => keep(setting(path), 'stars ' + path))
  if (from.about !== undefined) {
    need(record(from.about) && Object.keys(from.about).length <= 32, 'about has more than 32')
    guide.about = table(from.about, 'about', (id, value, where) => {
      const targets = texts(value, 8, where).filter((name) => keep(known.has(name) || kinds.has(name), where + ': ' + name))
      return keep(known.has(id), where) && targets.length ? targets : undefined
    })
  }
  if (from.many !== undefined)
    guide.many = table(from.many, 'many', (name, value, where) => {
      const several = label(value, where)
      return keep(kinds.has(name), where) ? several : undefined
    })
  if (from.words !== undefined)
    guide.words = table(from.words, 'words', (path, value, where) => {
      const { label: name, unit, options } = shape(value, ['label', 'unit', 'options'], where)
      const [id, key] = path.split('/')
      const choices = known.get(id)?.fields[key]?.options
      const line = {
        ...(name !== undefined && { label: label(name, where) }),
        ...(unit !== undefined && { unit: label(unit, where) }),
        ...(options !== undefined && {
          options: table(options, where, (option, word, choice) => {
            const said = label(word, choice)
            return keep(!!choices?.includes(option), choice) ? said : undefined
          }),
        }),
      }
      return keep(setting(path), where) ? line : undefined
    })
  if (from.clips !== undefined)
    guide.clips = table(from.clips, 'clips', (id, value, where) => {
      const seen = new Set<string>()
      const clips = list(value, 12, where).flatMap((item) => {
        const clip = shape(item, ['id', 'label', 'slot', 'frames', 'speed', 'loop', 'hold'], where)
        const name = string(clip.id, where), slot = string(clip.slot, where), title = label(clip.label, where)
        need(/^[A-Za-z0-9_.-]{1,160}$/.test(name) && !seen.has(name), where + ' repeats or misnames ' + name)
        seen.add(name)
        if (!keep(has(id, slot), where + ', ' + name + ' ' + slot)) return []
        return [{ id: name, label: title, slot, ...refer(clip, id, ['frames', 'speed', 'loop', 'hold'], where + ', ' + name) }]
      })
      return clips.length ? clips : undefined
    })
  if (from.sounds !== undefined) {
    const seen = new Set<string>()
    guide.sounds = list(from.sounds, 32, 'sounds').flatMap((item) => {
      const sound = shape(item, ['object', 'label', 'slot', 'loudness', 'pitch', 'start', 'end'], 'sounds')
      const object = string(sound.object, 'sounds'), slot = string(sound.slot, 'sounds')
      const title = label(sound.label, 'sounds'), where = 'sounds ' + object
      // listen and soundWave name a sound by its object alone.
      need(!seen.has(object), where + ' stands there twice')
      seen.add(object)
      if (!keep(has(object, slot), where + ' ' + slot)) return []
      return [{ object, label: title, slot, ...refer(sound, object, ['loudness', 'pitch', 'start', 'end'], where) }]
    })
  }
  if (from.ways !== undefined)
    guide.ways = table(from.ways, 'ways', (id, value, where) => {
      const key = string(value, where)
      return keep(has(id, key), where + ' ' + key) ? key : undefined
    })
  if (from.length !== undefined) {
    const path = string(from.length, 'length')
    if (keep(setting(path), 'length ' + path)) guide.length = path
  }
  if (from.keepsRun !== undefined) {
    if (typeof from.keepsRun !== 'boolean') throw Error('keepsRun is true or false')
    guide.keepsRun = from.keepsRun
  }
  if (from.restarts !== undefined)
    guide.restarts = texts(from.restarts, 500, 'restarts').filter((path) => keep(setting(path), 'restarts ' + path))
  return guide
}

/**
 * How a setting finds its group when the guide does not say. The app guesses
 * with a copy of these lists. Its setting-groups.json holds examples that both
 * sides are tested with, so change the three together.
 */
export const groupRule = {
  place: ['x', 'y', 'z', 'layer', 'enabled', 'visible', 'locked', 'depth', 'lane', 'w', 'd', 'h', 'len',
    'offsetX', 'offsetY', 'rotationDeg', 'scalePct'],
  placeKinds: ['levelLayer'],
  soundKinds: ['audio', 'sound', 'sounds', 'music', 'song', 'instrument', 'track', 'sequencer', 'sample',
    'rhythm', 'melody'],
  soundLabels: ['sound', 'sounds', 'music', 'volume', 'loudness', 'mute', 'muted'],
  lookKinds: ['camera', 'background', 'hud', 'interface', 'scenery', 'light', 'scene', 'sky'],
  words: {
    moves: ['move', 'moves', 'movement', 'motion', 'path', 'patrol', 'travel', 'speed', 'pace', 'velocity',
      'gravity', 'jump', 'jumps', 'jumping', 'hop', 'dash', 'launch', 'spring', 'glide', 'float', 'fly',
      'flying', 'flight', 'swim', 'walk', 'climb', 'drift', 'spin', 'turn', 'orbit', 'bounce', 'friction',
      'grip', 'boost', 'acceleration', 'steering', 'follow', 'sway', 'direction'],
    sound: ['sound', 'sounds', 'music', 'musical', 'song', 'melody', 'tune', 'volume', 'loudness', 'mute',
      'muted', 'tempo', 'bpm', 'pitch', 'chime', 'chimes', 'drums', 'bass', 'stereo', 'groove'],
    look: ['look', 'color', 'colors', 'colour', 'colours', 'style', 'theme', 'season', 'palette', 'texture',
      'skin', 'outfit', 'outline', 'shadow', 'glow', 'brightness', 'exposure', 'size', 'scale', 'font',
      'lettering', 'title', 'name', 'message', 'poem', 'clue', 'sky', 'background', 'landscape', 'weather',
      'rain', 'snow', 'fog', 'decoration', 'particles', 'effects', 'quality', 'resolution'],
  },
}

const spoken = (text: string) => text.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z]+/)
function byWord(text: string): Section | undefined {
  const said = spoken(text), { moves, sound, look } = groupRule.words
  return said.some((word) => moves.includes(word)) ? 'moves' :
    said.some((word) => sound.includes(word)) ? 'sound' :
      said.some((word) => look.includes(word)) ? 'look' : undefined
}

/** The group of one setting: what the guide says, else the best guess. */
export function sectionOf(object: Obj, key: string, field: Field, guide?: Guide): Section {
  const { id, kind = '' } = object, sections = guide?.sections
  for (const path of [id + '/' + key, id])
    if (sections && Object.hasOwn(sections, path)) return sections[path]

  const { place, placeKinds, soundKinds, soundLabels, lookKinds } = groupRule
  if (field.asset) return field.asset.kind === 'audio' ? 'sound' : 'look'
  if (field.type === 'color') return 'look'
  if (placeKinds.includes(kind) || place.includes(key) || /^row\d+$/.test(key)) return 'place'
  const group = field.group ?? ''
  const named = spoken(group).find(isSection) ?? byWord(group)
  if (named) return named
  if (soundKinds.includes(kind) || spoken(field.label).some((word) => soundLabels.includes(word))) return 'sound'
  if (lookKinds.includes(kind)) return 'look'
  return byWord(field.label) ?? byWord(key) ?? 'rules'
}
