import type { Field, Game, LevelFootprint, LevelGrid, LevelTile, Obj, Value } from './types.mts'
export type { LevelGrid, LevelTile } from './types.mts'

export interface LevelLayer {
  id: string
  label: string
  depth: number
  visible: boolean
  locked: boolean
  rows: string[]
  tiles: LevelTile[]
  /** These four are settings only in a level with `extras`. */
  name: string
  /** Per cent. 0 is solid. */
  seeThrough: number
  /** Per cent of the way that the camera moves. 100 is fixed to the level. */
  scroll: number
  enabled: boolean
}

export interface LevelSprite {
  id: string
  label: string
  palette: string
  color: string
  footprint?: LevelFootprint
  x: number
  y: number
  layer: string
  enabled: boolean
}

export interface LevelDesign {
  width: number
  height: number
  layers: Array<Pick<LevelLayer, 'id' | 'label' | 'depth'> & Partial<LevelLayer>>
  sprites?: Array<Omit<LevelSprite, 'enabled'> & { enabled?: boolean }>
  /** Let players name layers, see through them, let them pass at another speed and take them out. */
  extras?: boolean
  /** Empty layers that a player can add, with every tile of the others. They need `extras`. */
  spares?: number
}

type Changes = Record<string, unknown>
const inRange = (n: unknown, max: number): n is number =>
  typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= max
const color = (s: string) => typeof s === 'string' && /^#[a-fA-F0-9]{6}$/.test(s)
const named = (s: string) => typeof s === 'string' && s.trim().length > 0
// A cut through an emoji leaves half of it, and the app refuses a message with one.
const halved = /\p{Cs}/u
const record = (v: unknown): v is Changes => !!v && typeof v === 'object' && !Array.isArray(v)
const check = (ok: boolean, detail: string) => {
  if (!ok) throw Error('Invalid level ' + detail)
}

/** A save from before the level grew has shorter rows. The rest stays empty. */
export function fillRows(changes: Changes, width: number): Changes {
  return Object.fromEntries(Object.entries(changes).map(([key, value]) =>
    [key, /^row\d+$/.test(key) && typeof value === 'string' ? value.padEnd(width, '.') : value]))
}

type Size = { w: number; h: number }
const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)
/**
 * The part of the game that a picture shows. A host names all four numbers or none, because only the
 * game knows its units. drawLevel in the types says what it gets then.
 */
export function picturePart(asked: Changes, game: Pick<Game, 'editorDeck' | 'viewBounds'>, level: Size | undefined, screen: Size) {
  const part: unknown = ['x', 'y', 'w', 'h'].some(key => asked[key] !== undefined) ? asked
    : level && !game.editorDeck ? { x: 0, y: 0, ...level }
    : game.viewBounds ? game.viewBounds() : { x: 0, y: 0, ...screen }
  const { x, y, w, h }: Changes = record(part) ? part : {}
  if (!finite(x) || !finite(y) || !finite(w) || !finite(h) || w <= 0 || h <= 0) throw Error('Invalid part of the level')
  return { x, y, w, h }
}

/**
 * One editable map. Use stable IDs for layers and slots, including spares
 * (enabled:false). A dot is empty. Paint and collide against the same rows.
 * Iterate visible layers in order and render enabled sprites on their layer.
 * Example: new LevelMap({width:3,height:2,layers:[{id:'ground',label:'Ground',
 * depth:10,tiles:[{code:'M',label:'Moss',color:'#86be52'}],rows:['...','M.M']}]})
 *
 * Forward objects(grid), apply and snapshot/restore from the game. Supply
 * grid only in edit mode, projected through the actual inspection camera.
 * Restart the player independently. Locks protect gestures in the editor
 * while undo, history and restore must still be able to replay edits.
 *
 * With `extras` the game also draws seeThrough and scroll, and leaves out a
 * layer that is not enabled, together with everything on it.
 */
export class LevelMap {
  readonly width: number
  readonly height: number
  readonly extras: boolean
  readonly layers: LevelLayer[] = []
  readonly sprites: LevelSprite[] = []
  private byId = new Map<string, LevelLayer | LevelSprite>()
  private layerIds: string[] = []

  constructor({ width, height, layers, sprites = [], extras = false, spares = 0 }: LevelDesign) {
    check(inRange(width, 160) && width > 0 && inRange(height, 40) && height > 0, 'dimensions')
    check(Array.isArray(layers) && layers.length > 0 && layers.length <= 32 &&
      Array.isArray(sprites) && sprites.length + layers.length <= 5000, 'registry')
    check(typeof extras === 'boolean' && inRange(spares, 32 - layers.length) && (extras || !spares), 'spare layers')
    this.width = width
    this.height = height
    this.extras = extras
    // Where two layers use the same letter, the first one counts.
    const tiles = layers.flatMap(layer => layer.tiles ?? [])
      .filter(({ code }, i, all) => all.findIndex(tile => tile.code === code) === i)
    check(!spares || tiles.length > 0, 'spare layers without tiles')
    const above = Math.max(...layers.map(layer => layer.depth))
    const added: LevelDesign['layers'] = Array.from({ length: spares }, (_, i) => {
      const name = 'Layer ' + (layers.length + i + 1)
      return { id: 'spare-' + (i + 1), label: name, depth: above, tiles, enabled: false }
    })
    for (const input of [...layers, ...added]) {
      const { id, label, depth, visible = true, locked = false, tiles = [], enabled = true, seeThrough = 0, scroll = 100 } = input
      const name = input.name ?? (typeof label === 'string' ? label.trim().slice(0, 24).replace(/\p{Cs}$/u, '').trim() : '')
      check(Array.isArray(tiles) && tiles.length <= 26, 'palette')
      const codes = new Set<string>()
      for (const { code, label, color: ink } of tiles) {
        check(typeof code === 'string' && /^[A-Z]$/.test(code) && !codes.has(code) &&
          named(label) && color(ink), 'tile in ' + id)
        codes.add(code)
      }
      const rows = input.rows ?? (tiles.length ? Array(height).fill('.'.repeat(width)) : [])
      check(Array.isArray(rows) && rows.length === (tiles.length ? height : 0), 'rows in ' + id)
      const layer = { id, label, depth, visible, locked, name, seeThrough, scroll, enabled, rows: [...rows],
        tiles: tiles.map(({ code, label, color }) => ({ code, label, color })) }
      this.register(layer)
      this.layerIds.push(id)
      this.layers.push(layer)
    }
    for (const input of sprites) {
      const { id, label, color: ink, palette, x, y, layer, enabled = true } = input
      check(color(ink) && named(palette) && palette.length <= 32, 'sprite in ' + id)
      const footprint = input.footprint
      if (footprint !== undefined) {
        check(!!footprint && [footprint.w, footprint.h].every(n => Number.isFinite(n) && n >= 0.25 && n <= 12) &&
          (footprint.behind === undefined || typeof footprint.behind === 'boolean'), 'sprite footprint in ' + id)
      }
      const sprite = { id, label, color: ink, palette, x, y, layer, enabled,
        ...(footprint && { footprint: { w: footprint.w, h: footprint.h, ...(footprint.behind && { behind: true }) } }) }
      this.register(sprite)
      this.sprites.push(sprite)
    }
    for (const obj of this.byId.values()) this.validate(obj, this.values(obj))
    this.sortLayers()
  }

  private register(obj: LevelLayer | LevelSprite) {
    check(typeof obj.id === 'string' && /^[A-Za-z0-9_.-]{1,160}$/.test(obj.id) &&
      !['__proto__', 'constructor', 'prototype'].includes(obj.id) &&
      !this.byId.has(obj.id) && named(obj.label), 'object ' + obj.id)
    this.byId.set(obj.id, obj)
  }

  private sortLayers() {
    this.layers.sort((a, b) => a.depth - b.depth || this.layerIds.indexOf(a.id) - this.layerIds.indexOf(b.id))
  }

  /** Raw authored tile, even on a hidden layer. Check layer.visible in play. */
  tile(layerId: string, x: number, y: number): string {
    const layer = this.byId.get(layerId)
    return layer && 'rows' in layer ? layer.rows[y]?.[x] ?? '.' : '.'
  }

  objects(grid?: LevelGrid): Obj[] {
    if (grid) check([grid.left, grid.top, grid.dx, grid.dy].every(Number.isFinite) &&
      grid.dx > 0 && grid.dy > 0, 'grid')
    const placement = grid && {
      x: Math.max(0, Math.min(this.width - 1, Math.floor((.5 - grid.left) / grid.dx))),
      y: Math.max(0, Math.min(this.height - 1, Math.floor((.5 - grid.top) / grid.dy))),
    }
    const out: Obj[] = []
    for (const obj of this.byId.values()) {
      const { id, label } = obj
      if ('rows' in obj) {
        const fields: Record<string, Field> = {
          visible: { type: 'boolean', label: 'Visible', value: obj.visible },
          locked: { type: 'boolean', label: 'Locked', value: obj.locked },
          depth: { type: 'number', label: 'Depth', min: 0, max: 99, step: 1, value: obj.depth },
          ...(this.extras && {
            name: { type: 'text', label: 'Name', max: 24, value: obj.name },
            seeThrough: { type: 'number', label: 'See-through', min: 0, max: 100, step: 1, unit: '%', value: obj.seeThrough },
            scroll: { type: 'number', label: 'Moves along', min: 0, max: 150, step: 1, unit: '%', value: obj.scroll },
            enabled: { type: 'boolean', label: 'In level', value: obj.enabled },
          }),
        }
        obj.rows.forEach((value, i) => {
          fields['row' + i] = { type: 'text', label: 'Row ' + (i + 1), max: this.width, value }
        })
        out.push({ id, label: this.extras ? obj.name : label, kind: 'levelLayer', fields, level: {
          width: this.width, height: this.height, tiles: obj.tiles.map(t => ({ ...t })),
          ...(grid && { grid: { ...grid } }),
        } })
      } else {
        out.push({ id, label, kind: 'levelSprite', palette: obj.palette,
          level: { color: obj.color, ...(obj.footprint && { footprint: { ...obj.footprint } }) },
          placement: placement ? { ...placement } : { x: obj.x, y: obj.y },
          fields: {
            enabled: { type: 'boolean', label: 'In level', value: obj.enabled },
            x: { type: 'number', label: 'Column', min: 0, max: this.width - 1, step: 1, value: obj.x },
            y: { type: 'number', label: 'Row', min: 0, max: this.height - 1, step: 1, value: obj.y },
            layer: { type: 'enum', label: 'Layer', options: [...this.layerIds], value: obj.layer },
          } })
      }
    }
    return out
  }

  private values(obj: LevelLayer | LevelSprite): Record<string, Value> {
    if ('rows' in obj) {
      const values: Record<string, Value> = { visible: obj.visible, locked: obj.locked, depth: obj.depth,
        ...(this.extras && { name: obj.name, seeThrough: obj.seeThrough, scroll: obj.scroll, enabled: obj.enabled }) }
      obj.rows.forEach((row, i) => { values['row' + i] = row })
      return values
    }
    return { enabled: obj.enabled, x: obj.x, y: obj.y, layer: obj.layer }
  }

  private validate(obj: LevelLayer | LevelSprite, changes: Changes) {
    check(record(changes), 'edits')
    for (const [key, value] of Object.entries(changes)) {
      const path = obj.id + '.' + key
      if ('rows' in obj) {
        if (key === 'visible' || key === 'locked') check(typeof value === 'boolean', path)
        else if (key === 'depth') check(inRange(value, 99), path)
        else if (this.extras && key === 'enabled') check(typeof value === 'boolean', path)
        else if (this.extras && (key === 'seeThrough' || key === 'scroll')) check(inRange(value, key === 'scroll' ? 150 : 100), path)
        else if (this.extras && key === 'name') check(typeof value === 'string' && value.length <= 24 && named(value) && !halved.test(value), path)
        else check(/^row(0|[1-9]\d*)$/.test(key) && Number(key.slice(3)) < obj.rows.length &&
          typeof value === 'string' && value.length === this.width &&
          [...value].every(ch => ch === '.' || obj.tiles.some(t => t.code === ch)), path)
      } else {
        if (key === 'enabled') check(typeof value === 'boolean', path)
        else if (key === 'layer') check(typeof value === 'string' && this.layerIds.includes(value), path)
        else check((key === 'x' || key === 'y') &&
          inRange(value, (key === 'x' ? this.width : this.height) - 1), path)
      }
    }
  }

  private write(obj: LevelLayer | LevelSprite, changes: Changes) {
    for (const [key, value] of Object.entries(changes)) {
      if ('rows' in obj && key.startsWith('row') && typeof value === 'string') obj.rows[Number(key.slice(3))] = value
      else Object.assign(obj, { [key]: value })
    }
  }

  /** Return false for the game's other objects. Reject malformed edits atomically. */
  apply(id: string, changes: Changes): boolean {
    const obj = this.byId.get(id)
    if (!obj) return false
    this.validate(obj, changes)
    this.write(obj, changes)
    if ('depth' in changes) this.sortLayers()
    return true
  }

  snapshot(): Record<string, Record<string, Value>> {
    return Object.fromEntries([...this.byId].map(([id, obj]) => [id, this.values(obj)]))
  }

  /** Apply saved settings to surviving IDs. Never partially restore a malformed map. */
  restore(saved: unknown) {
    if (saved == null) return
    if (!record(saved)) throw Error('Invalid level snapshot')
    const entries: Array<[LevelLayer | LevelSprite, Changes]> = []
    for (const [id, values] of Object.entries(saved)) {
      const obj = this.byId.get(id)
      if (!obj) continue
      if (!record(values)) throw Error('Invalid level settings for ' + id)
      const changes = 'rows' in obj ? fillRows(values, this.width) : values
      this.validate(obj, changes)
      entries.push([obj, changes])
    }
    for (const [obj, changes] of entries) this.write(obj, changes)
    this.sortLayers()
  }
}
