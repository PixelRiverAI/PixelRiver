// Public Studio interchange v1. Pure code, safe to use in a game or browser.
// Exported values are in the declaring registry's units. No inferred conversions.
export const studioSchema = 'pixelriver.studio/1';
export const patchSchema = 'pixelriver.edits/1';
export const planSchema = 'pixelriver.brief/1';
export type Scalar = boolean | number | string;
export type Setting = {
  type: string; min?: number; max?: number; step?: number; options?: string[];
  label?: string; group?: string; help?: string; unit?: string; value: Scalar;
};
export type StudioObject = { id: string; label: string; fields: Record<string, Setting> };
export type StudioFile = {
  schema: typeof studioSchema; projectId: string; versionId: string; title: string;
  objects: StudioObject[]; brief?: { schema: string; pitch: string };
  files?: Record<string, string>;
};
export type StudioChange = { id: string; key: string; before: Scalar; value: Scalar };
export function studioId(id: unknown): id is string {
  return typeof id === 'string' && /^[A-Za-z0-9_.-]{1,160}$/.test(id) &&
    !['__proto__', 'constructor', 'prototype'].includes(id);
}
export function validSetting(f: Setting, v: unknown): v is Scalar {
  if (f.type === 'number') {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < (f.min ?? -Infinity) || v > (f.max ?? Infinity)) return false;
    if (f.step === undefined) return true;
    const ticks = (v - (f.min ?? 0)) / f.step;
    return f.step > 0 && Math.abs(ticks - Math.round(ticks)) < .001;
  }
  if (f.type === 'boolean') return typeof v === 'boolean';
  if (typeof v !== 'string') return false;
  if (f.type === 'enum') return Array.isArray(f.options) && f.options.includes(v);
  if (f.type === 'color') return /^#[a-f0-9]{6}$/i.test(v);
  return f.type === 'text' && v.length <= (f.max || 250);
}
export function studioFile(raw: unknown): StudioFile {
  const s = raw as StudioFile;
  if (!s || s.schema !== studioSchema || !studioId(s.projectId) || !studioId(s.versionId) ||
      typeof s.title !== 'string' || !Array.isArray(s.objects) || !s.objects.length || s.objects.length > 5000)
    throw Error('Choose a PixelRiver Studio v1 project.');
  const ids = new Set<string>();
  for (const obj of s.objects) {
    if (!studioId(obj.id) || ids.has(obj.id) || !obj.fields || typeof obj.label !== 'string')
      throw Error('Ambiguous Studio object.');
    ids.add(obj.id);
    for (const [key, field] of Object.entries(obj.fields)) {
      if (!studioId(key) || !field || !validSetting(field, field.value))
        throw Error('Check the setting ' + obj.id + '.' + key);
    }
  }
  return s;
}
// The reply is a minimal compare-and-set patch. Never copy the archive, brief,
// user permissions or runtime state into an edits document.
export function studioPatch(source: StudioFile, changes: StudioChange[]) {
  const index = new Map(source.objects.map(o => [o.id, o.fields]));
  const seen = new Set<string>();
  const edits = changes.map(({id, key, before, value}) => {
    const name = id + '/' + key;
    const f = index.get(id)?.[key];
    if (!studioId(key) || seen.has(name) || !f || f.value !== before || !validSetting(f, value))
      throw Error('Review the change to ' + name);
    seen.add(name);
    return { id, key, before, value };
  }).filter(e => e.before !== e.value);
  if (edits.length > 500) throw Error('Return at most 500 edits at a time.');
  return { schema: patchSchema, projectId: source.projectId, versionId: source.versionId, edits };
}
