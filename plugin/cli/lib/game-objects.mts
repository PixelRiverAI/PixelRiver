// A game's declarations for Studio, Workshop and Editor. The checked objects are data, including the descriptions
// of operations. No agent command or game code from this file runs here. A broken object leaves its siblings usable.
import { closeSync, lstatSync, openSync, readFileSync, readSync } from 'node:fs';
import path from 'node:path';
import { parseGlb } from './glb.mts';
import { errorCode, isFiniteNumber, isInt, isRecord } from './guards.mts';
import { linkOnTheWay } from './paths.mts';
import { fileHashNow, meshSrc, pictureSrc } from './recipe-home.mts';
import { RUN_ID_RE } from './recipes/run-events.mts';
import { workshopFileId } from './recipes/workshop-data.mts';
import type { GameCatalog, GameObject, GameProperty, GameStage, GameView } from './game-object-data.d.mts';
export type { GameCatalog, GameObject, GameProperty, GameStage, GameView } from './game-object-data.d.mts';

export const GAME_OBJECTS_FILE = 'pixelriver/objects.json';
const MIB = 1024 * 1024;
const MAX_ISSUES = 24;

class Invalid extends Error {}

function record(value: unknown, where: string) {
  if (!isRecord(value)) throw new Invalid(where + ' needs a record.');
  return value;
}

function text(value: unknown, key: string, max = 100): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\x00-\x1f\x7f]/.test(value)) {
    throw new Invalid(key + ' needs a single line of up to ' + max + ' characters.');
  }
  return value.trim();
}

function id(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(value)) {
    throw new Invalid('Use a short id with letters, digits, underscores or dashes, starting with a letter or digit.');
  }
  return value;
}

function items(value: unknown, key: string, limit: number): unknown[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > limit) throw new Invalid(key + ' needs a list of up to ' + limit + ' entries.');
  return value;
}

function unique<T>(rows: T[], key: string): T[] {
  if (new Set(rows).size !== rows.length) throw new Invalid('Duplicate ' + key + '.');
  return rows;
}

function count(value: unknown, key: string, limit: number): number {
  if (!isInt(value) || value < 1 || value > limit) throw new Invalid(key + ' needs a whole number from 1 to ' + limit + '.');
  return value;
}

function readView(entry: unknown): GameView {
  const v = record(entry, 'Each view');
  const { kind } = v;
  if (kind !== 'image' && kind !== 'sprite' && kind !== 'tiles' && kind !== 'model') throw new Invalid('Choose image, sprite, tiles or model for the view kind.');
  const view: GameView = { id: id(v.id), name: text(v.name, 'View name'), kind, src: text(v.src, 'View source', 240) };
  if (kind === 'sprite' || kind === 'tiles') {
    view.columns = count(v.columns, 'Columns', 128);
    view.rows = count(v.rows, 'Rows', 128);
    const cells = view.columns * view.rows;
    if (cells > 4096) throw new Invalid('Use at most 4,096 cells per sheet.');
    if (kind === 'sprite') {
      view.frames = v.frames === undefined ? cells : count(v.frames, 'Frames', cells);
      view.fps = v.fps === undefined ? 12 : count(v.fps, 'FPS', 60);
    } else if (v.labels !== undefined) {
      view.labels = items(v.labels, 'Tile labels', cells).map((label) => text(label, 'Tile label', 64));
    }
  }
  return view;
}

function readProperty(entry: unknown): GameProperty {
  const p = record(entry, 'Each property');
  const { value, min, max, step, choices } = p;
  const property: GameProperty = {
    id: id(p.id), name: text(p.name, 'Property name'),
    value: isFiniteNumber(value) || typeof value === 'boolean' ? value : text(value, 'Property value', 240),
  };
  if (p.unit !== undefined) property.unit = text(p.unit, 'Unit', 16);
  if (min !== undefined || max !== undefined || step !== undefined) {
    if (!isFiniteNumber(value) || !isFiniteNumber(min) || !isFiniteNumber(max) || min >= max || value < min || value > max || !Number.isFinite(max - min)) {
      throw new Invalid('Provide min and max in increasing order and a numeric value in range.');
    }
    property.min = min;
    property.max = max;
    if (step !== undefined) {
      if (!isFiniteNumber(step) || step <= 0 || step > max - min) throw new Invalid('Use a positive step within the range.');
      const steps = (value - min) / step;
      if (!Number.isSafeInteger(Math.round(steps)) || Math.abs(steps - Math.round(steps)) > 1e-7) {
        throw new Invalid('Place the current value on a step from min.');
      }
      property.step = step;
    }
  }
  if (choices !== undefined) {
    property.choices = unique(items(choices, 'Choices', 32).map((c) => text(c, 'Choice')), 'choice');
    if (typeof property.value !== 'string' || !property.choices.includes(property.value)) throw new Invalid('Set the property value to one of the choices.');
  }
  return property;
}

function stageValues(value: unknown, field: string): GameStage['input'] {
  if (typeof value === 'string') return text(value, field, 600);
  const pairs = Object.entries(record(value, field));
  if (!pairs.length || pairs.length > 24) throw new Invalid(field + ' needs 1 to 24 named values.');
  const seen = new Set<string>();
  return Object.fromEntries(pairs.map(([key, item]) => {
    const label = text(key, 'Parameter label', 64);
    if (seen.has(label)) throw new Invalid('Duplicate parameter label.');
    seen.add(label);
    const scalar = typeof item === 'boolean' || (typeof item === 'number' && Number.isFinite(item))
      ? item : text(item, label, 2000);
    return [label, scalar] as const;
  }));
}

function readStage(entry: unknown): GameStage {
  const s = record(entry, 'Each stage');
  const stage: GameStage = {
    name: text(s.name, 'Stage name'), input: stageValues(s.input, 'Stage input'),
    operation: text(s.operation, 'Stage operation', 600), output: stageValues(s.output, 'Stage output'),
  };
  if (s.tool !== undefined) stage.tool = text(s.tool, 'Tool', 80);
  if (s.version !== undefined) {
    if (!stage.tool) throw new Invalid('A tool version needs a tool name.');
    stage.version = text(s.version, 'Tool version', 64);
  }
  if (s.replay !== undefined) stage.replay = text(s.replay, 'Replay guidance', 600);
  if (s.run !== undefined) {
    if (typeof s.run !== 'string' || !RUN_ID_RE.test(s.run)) throw new Invalid('Use an existing recipe run id for run or omit it.');
    stage.run = s.run;
  }
  return stage;
}

function readObject(entry: unknown): GameObject {
  const o = record(entry, 'Each object');
  const result: GameObject = {
    id: id(o.id), name: text(o.name, 'Name'), type: text(o.type, 'Type', 64),
    related: unique(items(o.related, 'Related objects', 64).map(id), 'related id'),
    views: items(o.views, 'Views', 16).map(readView),
    properties: items(o.properties, 'Properties', 64).map(readProperty),
    stages: items(o.stages, 'Stages', 64).map(readStage),
  };
  if (o.entity !== undefined) result.entity = text(o.entity, 'Editor entity id', 120);
  if (o.instances !== undefined) result.instances = items(o.instances, 'Additional instances', 512)
    .map((v) => text(v, 'Editor instance id', 120));
  if (o.description !== undefined) result.description = text(o.description, 'Description', 600);
  unique(result.views.map((v) => v.id), 'view id');
  unique(result.properties.map((p) => p.id), 'property id');
  return result;
}

// The standard viewer loads GLB buffers and images. External sidecars are not part of a game object's media grant.
// Check each model once per content hash, including the chunk boundaries to rule out a second JSON chunk.
const checkedModels = new Map<string, boolean>();
function embeddedModel(file: string, hash: string, size: number): boolean {
  const known = checkedModels.get(hash);
  if (known !== undefined) return known;
  let embedded = false;
  const fd = openSync(file, 'r');
  try {
    // Read only the JSON, never the mesh or texture bytes. Bound the allocation even for a bogus chunk header.
    const header = Buffer.alloc(20);
    if (readSync(fd, header) !== 20 || header.readUInt32LE(4) !== 2 || header.readUInt32LE(8) !== size) return false;
    const n = header.readUInt32LE(12);
    if (n > 4 * MIB || n + 20 > size) return false;
    const bytes = Buffer.alloc(n + 20);
    header.copy(bytes);
    if (readSync(fd, bytes, 20, n, null) !== n) return false;
    if (n + 20 < size) {
      const bin = Buffer.alloc(8);
      if (readSync(fd, bin) !== 8 || bin.readUInt32LE(4) !== 0x004e4942 || n + 28 + bin.readUInt32LE(0) !== size) return false;
    }
    const { gltf } = parseGlb(bytes);
    const refs = [gltf.images, gltf.buffers];
    embedded = refs.every((list) => list === undefined || (Array.isArray(list) && list.every((ref: unknown) =>
      isRecord(ref) && (ref.uri === undefined || (typeof ref.uri === 'string' && ref.uri.startsWith('data:'))))));
  } catch {
    // Model is absent or invalid.
  } finally {
    closeSync(fd);
  }
  if (checkedModels.size >= 1024) checkedModels.clear();
  checkedModels.set(hash, embedded);
  return embedded;
}

/** Index strictly public media through the existing hash-bound Workshop registry. Its file route checks again on read. */
function mediaResolver(root: string) {
  type Media = { src: string; at: string; fileId: string };
  const seen = new Map<string, Media | null>();
  let budget = 256 * MIB;
  function resolve(src: string, model: boolean): Media | null {
    if (!src.split('/').every((part) => /^[\p{L}\p{N}_-][\p{L}\p{N}_. -]*$/u.test(part) && !/[. ]$/.test(part))) return null;
    const relative = 'public/' + src;
    if (linkOnTheWay(root, relative)) return null;
    const file = path.resolve(root, relative);
    const st = lstatSync(file);
    if (!st.isFile() || st.nlink !== 1 || !st.size || st.size > budget || st.size > (model ? 128 : 32) * MIB) return null;
    budget -= st.size;
    const hash = fileHashNow(file);
    if (!hash || (model && !embeddedModel(file, hash, st.size))) return null;
    const ref = { kind: 'shipped', path: relative, bytes: st.size, hash } as const;
    const url = model ? meshSrc(root, ref) : pictureSrc(root, ref);
    return url ? { src: url, fileId: workshopFileId(relative), at: st.mtime.toISOString() } : null;
  }
  return (view: GameView): Media | null => {
    const { src } = view;
    const model = view.kind === 'model';
    if (!src || !(model ? /\.glb$/i : /\.(?:png|jpe?g|webp|gif)$/i).test(src)) return null;
    if (!seen.has(src) && seen.size < 1024) {
      try {
        seen.set(src, resolve(src, model));
      } catch {
        seen.set(src, null);
      }
    }
    return seen.get(src) ?? null;
  };
}

/** The editor only needs identities and relationships. Pass media:false there to avoid opening or indexing assets. */
export function gameCatalog(root: string | null, { media = true }: { media?: boolean } = {}): GameCatalog {
  const objects: GameObject[] = [];
  const issues: string[] = [];
  const result = { objects, issues };
  if (!root) return result;
  const warn = (message: string) => {
    if (issues.length < MAX_ISSUES) issues.push(message);
  };
  let entries: unknown[];
  try {
    const file = path.resolve(root, GAME_OBJECTS_FILE);
    if (linkOnTheWay(root, GAME_OBJECTS_FILE)) throw new Invalid('Use a local file without links.');
    const st = lstatSync(file);
    if (!st.isFile() || st.nlink !== 1 || st.size > MIB) throw new Invalid('Use a single regular file up to 1 MiB.');
    const doc: unknown = JSON.parse(readFileSync(file, 'utf8'));
    if (!isRecord(doc) || doc.objects === undefined) throw new Invalid('Provide an objects array.');
    entries = items(doc.objects, 'Objects', 512);
  } catch (err) {
    if (errorCode(err) !== 'ENOENT') warn(GAME_OBJECTS_FILE + ' · ' + (err instanceof Invalid ? err.message : 'Cannot read this JSON file.'));
    return result;
  }
  const ids = new Set<string>();
  const entities = new Set<string>();
  for (const [index, entry] of entries.entries()) {
    try {
      const obj = readObject(entry);
      if (ids.has(obj.id)) throw new Invalid('Duplicate object id.');
      const bindings = unique([obj.entity ?? obj.id, ...(obj.instances ?? [])], 'editor entity');
      if (bindings.some((value) => entities.has(value))) throw new Invalid('Duplicate editor entity.');
      ids.add(obj.id);
      for (const value of bindings) entities.add(value);
      objects.push(obj);
    } catch (err) {
      if (!(err instanceof Invalid)) throw err;
      warn('Object ' + (index + 1) + ' · ' + err.message);
    }
  }
  const resolve = mediaResolver(root);
  for (const obj of objects) {
    obj.related = obj.related.filter((other) => {
      if (other !== obj.id && ids.has(other)) return true;
      warn(obj.id + ' · Check the related object ' + other + '.');
      return false;
    });
    for (const view of obj.views) {
      const found = media ? resolve(view) : null;
      view.src = found?.src ?? null;
      if (found) {
        view.at = found.at;
        view.fileId = found.fileId;
      }
      if (media && !view.src) warn(obj.id + ' · Check the public media for ' + view.id + '.');
    }
  }
  return result;
}
