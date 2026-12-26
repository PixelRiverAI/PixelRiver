// What the editor on a device makes of a release, before anybody opens it. Read from data alone:
// the objects, the saved design and the guide that the build leaves in index.html. No game code runs.
import { count, escapeLine } from './output.mts';
import { parseRiverJson } from './river-format.mts';
import { checkGuide, sectionOf } from './player-sdk/guide.mts';
import type { RiverArchive } from './river-archive.mts';
import type { RiverField, RiverObject } from './river-core.mts';
import type { Field, Guide, Obj, Section } from './player-sdk/types.mts';

const SECTIONS = ['look', 'place', 'moves', 'sound', 'rules'] as const;
type Group = { settings: number; things: string[]; changes: string[] };
export type EditorReport = {
  /** 'own' comes with the file. Without one the app sorts the settings by their words alone. */
  guide: 'own' | 'none' | 'broken';
  /** settings: how many can be changed. changes: names of the ready ones, such as "Double goal". */
  groups: Record<Section, Group>;
  stars: string[];
  /** size in squares. spare: layers a player can still add. */
  layers: { names: string[]; spare: number; width: number; height: number } | null;
  /** Things to place: name, how many stand in the level, how many a player can still add. */
  things: { name: string; used: number; spare: number }[];
  movements: string[];
  sounds: string[];
  /** Settings that take a picture, a strip or a sound of somebody else. */
  art: { name: string; kind: string }[];
  /** What to do about the rest, most important first. */
  missing: string[];
};

const TYPES = ['number', 'color', 'boolean', 'enum', 'text'] as const;
function plain(key: string, raw: RiverField, saved: unknown): Field {
  const label = 'label' in raw && typeof raw.label === 'string' ? raw.label : key;
  const group = 'group' in raw && typeof raw.group === 'string' ? raw.group : undefined;
  const type = TYPES.find(name => name === raw.type) ?? 'text';
  const value = typeof saved === 'string' || typeof saved === 'number' || typeof saved === 'boolean' ? saved : raw.value;
  return { label, type, value, options: raw.options, asset: raw.asset, ...(group && { group }) };
}
function thing(raw: RiverObject, design: Record<string, unknown> = {}): Obj {
  const palette = 'palette' in raw && typeof raw.palette === 'string' ? raw.palette : undefined;
  return { id: raw.id, label: raw.label, kind: raw.kind, tools: raw.tools, palette,
    fields: Object.fromEntries(Object.entries(raw.fields).map(([key, field]) =>
      [key, plain(key, field, Object.hasOwn(design, key) ? design[key] : undefined)])) };
}

const ENTITIES: Record<string, string> = { quot: '"', '#39': "'", '#x27': "'", apos: "'", lt: '<', gt: '>', amp: '&' };
/** The guide as the build wrote it: <meta name="pixelriver-guide" content="...">. Undefined without one. */
export function releaseGuide(html: string): unknown {
  const tag = /<meta\s+name=["']pixelriver-guide["']\s+content=(?:"([^"]*)"|'([^']*)')/i.exec(html);
  if (!tag) return undefined;
  const text = (tag[1] ?? tag[2]).replace(/&(quot|#39|#x27|apos|lt|gt|amp);/g, (_, name: string) => ENTITIES[name]);
  return parseRiverJson(Buffer.from(text));
}

export function editorReport({ files, objects, release }: Pick<RiverArchive, 'files' | 'objects' | 'release'>): EditorReport {
  const all = objects.map(object => thing(object, release.design[object.id]));
  const missing: string[] = [], skipped: string[] = [];
  let guide: Guide | undefined, state: EditorReport['guide'] = 'none';
  try {
    const raw = releaseGuide(files.get('index.html')?.toString() ?? '');
    if (raw !== undefined) guide = checkGuide(raw, all, skipped);
    if (raw !== undefined) state = guide ? 'own' : 'broken';
  } catch (error) {
    state = 'broken';
    skipped.push('the whole guide: ' + (error instanceof Error ? error.message : 'not JSON'));
  }

  const on = (o: Obj) => o.fields.enabled?.value !== false;
  const layers = all.filter(o => o.kind === 'levelLayer');
  // A kind of thing counts once, however many of it stand in the level.
  const kinds = Map.groupBy(all.filter(o => o.palette), o => o.palette ?? '');
  const owners = [...all.filter(o => !o.palette && o.kind !== 'levelLayer'), ...[...kinds.values()].map(list => list[0])];
  // "Cloud · jump through" is a name and a line that explains it.
  const word = (label: string) => label.split(' · ')[0];
  // An object may be called toString, a word that every record answers to.
  const own = <T,>(record: Partial<Record<string, T>> = {}, id: string) => Object.hasOwn(record, id) ? record[id] : undefined;
  const called = (o: Obj) => word(o.palette ?? o.label);
  const setting = (o: Obj, key: string) => guide?.words?.[o.id + '/' + key]?.label ?? word(o.fields[key].label);

  const group = (): Group => ({ settings: 0, things: [], changes: [] });
  const groups: EditorReport['groups'] = { look: group(), place: group(), moves: group(), sound: group(), rules: group() };
  const art: EditorReport['art'] = [], raw: string[] = [];
  for (const o of owners) {
    const name = called(o);
    for (const [key, field] of Object.entries(o.fields)) {
      if (key === 'locked') continue;
      const into = groups[sectionOf(o, key, field, guide)];
      into.settings++;
      if (!into.things.includes(name)) into.things.push(name);
      if (field.asset) art.push({ name: name + ' · ' + (clipLabel(o, key) ?? setting(o, key)), kind: field.asset.kind });
      const said = guide?.words?.[o.id + '/' + key]?.options;
      if (field.type === 'enum' && key !== 'layer' && field.options?.some(option => !said?.[option] && /^[a-z]|[a-z][A-Z]|[-_]/.test(option)))
        raw.push(o.id + '/' + key);
    }
    for (const tool of o.tools ?? []) {
      const said = guide?.sections?.[o.id + '/' + tool.id] ?? own(guide?.sections, o.id);
      const into = groups[said ?? sectionOf({ ...o, kind: '' }, tool.id, { label: tool.label, type: 'text', value: '' })];
      into.changes.push(word(tool.label));
    }
  }
  function clipLabel(o: Obj, key: string) { return own(guide?.clips, o.id)?.find(clip => clip.slot === key)?.label; }
  const find = (path: string, show: (o: Obj, key: string) => string) => {
    const [id, key] = path.split('/'), o = all.find(o => o.id === id);
    return o ? [show(o, key)] : [];
  };

  const report: EditorReport = {
    guide: state, groups, stars: guide?.stars?.flatMap(path => find(path, setting)) ?? [],
    layers: layers.length ? { names: layers.filter(on).map(layerName), spare: layers.filter(o => !on(o)).length, ...size(objects) } : null,
    things: [...kinds].map(([name, list]) => ({ name: word(name), used: list.filter(on).length, spare: list.filter(o => !on(o)).length })),
    movements: Object.entries(guide?.clips ?? {}).flatMap(([id, clips]) =>
      clips.flatMap(clip => find(id, o => called(o) + ' · ' + clip.label))),
    sounds: guide?.sounds?.map(sound => sound.label) ?? [], art, missing,
  };
  if (!objects.length) return report;

  const say = (ok: unknown, line: string) => { if (!ok) missing.push(line); };
  say(state !== 'none', 'No guide in index.html. If the game has guide(), let the build write it there too, as the starter does. ' +
    'Without one the app sorts settings by their words and shows no stars, movements or sounds.');
  for (const line of skipped.slice(0, 12)) missing.push('Left out of the guide · ' + line);
  if (skipped.length > 12) missing.push('Left out of the guide · ' + (skipped.length - 12) + ' more');
  for (const id of SECTIONS)
    say(groups[id].settings || groups[id].changes.length || id === 'place' && layers.length, title(id) + ' is empty and stays gray.');
  say(layers.length, 'No level layers, so nobody can paint ground or place things. LevelMap gives both.');
  say(!layers.length || kinds.size, 'No things to place. Give the level sprites with a palette name.');
  const full = report.things.filter(({ spare }) => !spare).map(({ name }) => name);
  say(!full.length, 'No spare ' + some(full) + '. Add slots with enabled: false, so that a player can place more.');
  if (guide) {
    say(report.stars.length >= 3, 'Name at least three stars. The first three stand in the small tray.');
    say(guide.keepsRun, 'Every change starts the game over. Set keepsRun once apply() leaves the player, the clock and collected things alone.');
    say(report.movements.length, 'No movements. Name the picture strips of a figure in clips.');
    say(report.sounds.length, 'No sounds of a moment. Name them in sounds, one object each.');
  }
  say(art.length, 'No place for other art. A text field with an asset slot takes a picture, a strip or a sound.');
  say(!raw.length, 'Choices without plain words · ' + some(raw));
  return report;
}

const some = (names: string[], most = 6) =>
  names.slice(0, most).join(', ') + (names.length > most ? ' and ' + (names.length - most) + ' more' : '');
const ART: Partial<Record<string, string>> = { image: 'picture', sprite: 'picture strip', audio: 'sound', model: '3D model' };
const title = (id: Section) => id[0].toUpperCase() + id.slice(1);
function layerName(o: Obj) {
  const name = o.fields.name?.value;
  return typeof name === 'string' && name.trim() ? name : o.label.split(' · ')[0];
}
function size(objects: RiverObject[]) {
  const level = objects.flatMap(o => o.kind === 'levelLayer' && 'level' in o && o.level && typeof o.level === 'object' ? [o.level] : [])[0];
  const side = (key: 'width' | 'height') => { const n: unknown = level && Reflect.get(level, key); return typeof n === 'number' ? n : 0; };
  return { width: side('width'), height: side('height') };
}

/** The same in lines for a terminal. */
export function reportLines(report: EditorReport): string[] {
  const { groups, layers, things } = report;
  // Every name comes from the release, and none of them may start a line of its own.
  const line = (head: string, text: string) => '  ' + head.padEnd(12) + escapeLine(text);
  if (SECTIONS.every(id => !groups[id].settings && !groups[id].changes.length) && !layers)
    return ['In the editor · Nothing to change. The release lists no objects.'];
  const places = Map.groupBy(report.art, ({ kind }) => ART[kind] ?? kind);
  return [
    'In the editor · ' + { own: 'Sorted by the guide of the game', none: 'No guide in the file, sorted by the words of the settings',
      broken: 'The guide is broken, sorted by the words of the settings' }[report.guide],
    ...SECTIONS.map(id => {
      const { settings, things: names, changes } = groups[id];
      return line(title(id), [count(settings, 'setting') + (names.length ? ' (' + some(names) + ')' : ''),
        ...(changes.length ? [count(changes.length, 'ready change') + ' (' + some(changes) + ')'] : [])].join(', '));
    }),
    line('Stars', some(report.stars, 12) || 'none'),
    line('Layers', layers ? some(layers.names) + (layers.spare ? ' and ' + layers.spare + ' spare' : '') +
      ' · ' + layers.width + ' by ' + layers.height + ' squares' : 'none'),
    ...(layers && layers.width > 100
      ? [line('', 'Wider than 100 squares. Players with an older Pixel River app can play it but not draw in it.')] : []),
    line('Things', some(things.map(({ name, used, spare }) => used + ' ' + name + (spare ? ' (' + spare + ' spare)' : ''))) || 'none'),
    line('Movements', some(report.movements) || 'none'),
    line('Sounds', some(report.sounds) || 'none'),
    line('Other art', [...places].map(([kind, list]) => count(list.length, kind)).join(', ') || 'none'),
    ...(report.missing.length ? ['Missing', ...report.missing.map(text => '  - ' + escapeLine(text))] : ['Nothing is missing.']),
  ];
}
