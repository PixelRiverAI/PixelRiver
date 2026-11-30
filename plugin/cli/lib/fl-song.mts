// The song file `pixelriver fl` writes into an FL Studio project (schema "pixelriver.song/1"): channels that play FL
// presets, mixer inserts with effect presets, sections whose parts are notes, and the order the sections play in.
// A part is a list of notes ({ t, d, k, v, pan }: start and length in beats, key, velocity 0-1, pan -1..1) and note
// lines ("B4:.5 E5:.5 r:1 C4+E4+G4:1 A4:1/3@.9": name:beats, r a rest, + a chord, a/b a fraction of a beat, @ a
// velocity). Everything is checked here and every error names its place in the file; nothing reads FL's files.

/** The roles a channel may name: each has a default level target (fl-check.mts); the drum roles have no pitch. */
export const ROLES = Object.freeze(['lead', 'counter', 'keys', 'pad', 'arp', 'bass', 'kick', 'snare', 'hat', 'perc'] as const);
export type Role = (typeof ROLES)[number];
/** Roles whose notes have no pitch to check. */
export const UNPITCHED_ROLES: readonly Role[] = Object.freeze(['kick', 'snare', 'hat', 'perc']);

export const SONG_SCHEMA = 'pixelriver.song/1';
/** FL's channel volume knob: 1 is its default (78%), 1.28 its top (100%). */
export const MAX_VOLUME = 1.28;
/** Mixer inserts a song may use: 1-16 (FL's template routes them to the master; 0 is the master itself). */
export const MAX_INSERT = 16;
/** Effect slots per mixer insert. */
export const MAX_SLOTS = 10;
export const MAX_CHANNELS = 64;
export const MAX_PATTERNS = 999;
export const MAX_NOTES = 200_000;
/** FL's keys: 0 (C-1) to 131 (B9); 60 is middle C (FL names it C5, this file C4). */
export const MAX_KEY = 131;
export const DEFAULT_VELOCITY = 0.8;
/** Semitones a channel may transpose by. */
export const MAX_TRANSPOSE = 48;
/** The longest note (beats): a 999-bar section of 16 beats, and room. */
export const MAX_NOTE_BEATS = 16_384;
/** Sections an arrangement may play. */
export const MAX_ARRANGEMENT = 999;
export const DEFAULT_GATE = 0.95;

export type SongNote = { t: number; d: number; k: number; v: number; pan: number };
export type SongChannel = {
  name: string; preset: string; insert: number; volume: number; pan: number; transpose: number;
  color: number | null; level: number | null; role: Role | null; pitched: boolean | null;
};
export type SongInsert = { index: number; name: string; effects: string[]; color: number | null };
export type SongSection = { name: string; bars: number; parts: Map<string, SongNote[]> };
export type Song = {
  title: string; artist: string; genre: string; comments: string;
  bpm: number; beatsPerBar: number; beatUnit: number;
  channels: SongChannel[]; inserts: SongInsert[]; sections: SongSection[]; arrangement: string[];
};

/** A song file that does not check out: every problem with its place (`sections[1].parts["Lead"][0]`). */
export class SongError extends Error {
  problems: string[];
  constructor(problems: string[]) {
    super(`the song file has ${problems.length === 1 ? 'a problem' : `${problems.length} problems`}: ${problems.slice(0, 12).join('; ')}${problems.length > 12 ? `; and ${problems.length - 12} more` : ''}`);
    this.problems = problems;
  }
}

const STEP: Readonly<Record<string, number>> = Object.freeze({ C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 });
const NOTE_RE = /^([A-G])(#|b)?(-?\d{1,2})$/;
const COLOR_RE = /^#([0-9a-fA-F]{6})$/;
const NUM_RE = /^(?:\d+(?:\.\d*)?|\.\d+)$/;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const shown = (v: unknown, max = 40) => JSON.stringify(v)?.slice(0, max) ?? String(v);
const keyPath = (k: string) => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(k) ? `.${k}` : `[${JSON.stringify(k)}]`);

/** A key from a note name: "C4" = 60 (middle C), "F#5", "Bb3"; null when it is not one or falls outside 0-131. */
export function noteKey(name: string): number | null {
  const m = NOTE_RE.exec(name);
  if (!m) return null;
  const k = 12 * (Number(m[3]) + 1) + STEP[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
  return k >= 0 && k <= MAX_KEY ? k : null;
}

/** "C4" for 60. */
export function keyName(k: number): string {
  const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  return `${names[((k % 12) + 12) % 12]}${Math.floor(k / 12) - 1}`;
}

/** Beats from "1.5", ".5", "2" or "1/3"; null when it is none of them or not above 0. */
function beatsOf(s: string): number | null {
  const frac = /^(\d+)\/(\d+)$/.exec(s);
  const n = frac ? Number(frac[1]) / Number(frac[2]) : NUM_RE.test(s) ? Number(s) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

type LineOpts = { at: number; v: number; gate: number; accent: number; pan: number };

/**
 * The notes of a note line and its length in beats. Tokens: `<note>:<beats>` (`E5:.5`, `C4+E4+G4:1` a chord,
 * `r:1` a rest), with `@<velocity>` to set one note's velocity (`G5:1@.95`); `|` tokens (bar lines) are skipped.
 * `gate` scales each note's sounding length; `accent` adds velocity to a note that starts on a whole beat (not to one
 * with its own @).
 */
export function parseLine(src: string, o: LineOpts): { notes: SongNote[]; beats: number; problems: string[] } {
  const notes: SongNote[] = [];
  const problems: string[] = [];
  let t = o.at;
  let i = 0;
  for (const tok of src.trim().split(/\s+/)) {
    if (tok === '' || tok === '|') continue;
    i++;
    const m = /^([^:@]+):([^:@]+)(?:@([^:@]+))?$/.exec(tok);
    const dur = m ? beatsOf(m[2]) : null;
    if (!m || dur === null || dur > MAX_NOTE_BEATS) {
      problems.push(`token ${i} ${shown(tok)} is not <note>:<beats> (E5:.5, r:1, C4+E4+G4:1, A4:1/3@.9)`);
      continue;
    }
    const vel = m[3] === undefined ? null : NUM_RE.test(m[3]) ? Number(m[3]) : NaN;
    if (vel !== null && !(vel > 0 && vel <= 1)) problems.push(`token ${i} ${shown(tok)}: the velocity after @ is above 0 and at most 1`);
    if (m[1] !== 'r') {
      const keys = m[1].split('+').map(noteKey);
      if (keys.some((k) => k === null)) problems.push(`token ${i} ${shown(tok)}: ${shown(m[1])} is not a note name (C4 is middle C; F#5, Bb3; r is a rest)`);
      else {
        const onBeat = Math.abs(t - Math.round(t)) < 1e-6;
        const v = vel !== null && Number.isFinite(vel) ? vel : Math.min(1, o.v + (onBeat ? o.accent : 0));
        for (const k of keys) if (k !== null) notes.push({ t, d: dur * o.gate, k, v, pan: o.pan });
      }
    }
    t += dur;
  }
  return { notes, beats: t - o.at, problems };
}

function colorOf(v: unknown, where: string, problems: string[]): number | null {
  if (v === undefined) return null;
  const m = typeof v === 'string' ? COLOR_RE.exec(v) : null;
  if (!m) {
    problems.push(`${where}: a colour is "#rrggbb" (got ${shown(v)})`);
    return null;
  }
  return parseInt(m[1], 16);
}

/** Every key of `o` not in `allowed`, as problems: a misspelt field is an error, not a silent default. */
function unknownKeys(o: Record<string, unknown>, allowed: readonly string[], where: string, problems: string[]) {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) problems.push(`${where}${keyPath(k)}: not a field here (fields: ${allowed.join(', ')})`);
}

function optNumber(o: Record<string, unknown>, key: string, where: string, problems: string[], { min, max, def, int = false }: { min: number; max: number; def: number; int?: boolean }): number {
  const v = o[key];
  if (v === undefined) return def;
  if (!isNum(v) || v < min || v > max || (int && !Number.isInteger(v))) {
    problems.push(`${where}.${key}: ${int ? 'a whole number' : 'a number'} from ${min} to ${max} (got ${shown(v)})`);
    return def;
  }
  return v;
}

function optString(o: Record<string, unknown>, key: string, where: string, problems: string[], max: number): string {
  const v = o[key];
  if (v === undefined) return '';
  if (typeof v !== 'string' || v.length > max) {
    problems.push(`${where}.${key}: text of at most ${max} characters`);
    return '';
  }
  return v;
}

/** A name: 1-60 characters with no control characters (they become FL names and file names). */
function nameOf(v: unknown, where: string, problems: string[], max = 60): string | null {
  if (typeof v !== 'string' || v.trim() === '' || v.length > max || /[\p{Cc}\p{Cf}]/u.test(v)) {
    problems.push(`${where}: a name of 1-${max} characters with no control characters (got ${shown(v)})`);
    return null;
  }
  return v;
}

const NOTE_KEYS = Object.freeze(['t', 'd', 'k', 'v', 'pan']);
const LINE_KEYS = Object.freeze(['line', 'at', 'v', 'gate', 'accent', 'pan', 'beats']);

function partNotes(part: unknown, where: string, problems: string[]): SongNote[] {
  const items = typeof part === 'string' ? [part] : Array.isArray(part) ? part : null;
  if (items === null) {
    problems.push(`${where}: a part is a note line or a list of notes and note lines`);
    return [];
  }
  const out: SongNote[] = [];
  items.forEach((item, i) => {
    const at = `${where}[${i}]`;
    if (typeof item === 'string' || (isObj(item) && 'line' in item)) {
      const o: Record<string, unknown> = typeof item === 'string' ? { line: item } : item;
      unknownKeys(o, LINE_KEYS, at, problems);
      if (typeof o.line !== 'string' || o.line.trim() === '') {
        problems.push(`${at}.line: a note line ("B4:.5 E5:.5 r:1")`);
        return;
      }
      const opts: LineOpts = {
        at: optNumber(o, 'at', at, problems, { min: 0, max: 1e6, def: 0 }),
        v: optNumber(o, 'v', at, problems, { min: 0.01, max: 1, def: DEFAULT_VELOCITY }),
        gate: optNumber(o, 'gate', at, problems, { min: 0.01, max: 4, def: DEFAULT_GATE }),
        accent: optNumber(o, 'accent', at, problems, { min: 0, max: 1, def: 0 }),
        pan: optNumber(o, 'pan', at, problems, { min: -1, max: 1, def: 0 }),
      };
      const r = parseLine(o.line, opts);
      for (const p of r.problems) problems.push(`${at}.line: ${p}`);
      if (o.beats !== undefined) {
        if (!isNum(o.beats) || o.beats <= 0) problems.push(`${at}.beats: the beats the line must fill, a number above 0`);
        else if (Math.abs(r.beats - o.beats) > 1e-6) problems.push(`${at}.line: it fills ${+r.beats.toFixed(4)} beats, not the ${o.beats} its beats field says (a miscounted bar)`);
      }
      out.push(...r.notes);
      return;
    }
    if (!isObj(item)) {
      problems.push(`${at}: a note ({ "t": 0, "d": 1, "k": "C4" }) or a note line`);
      return;
    }
    unknownKeys(item, NOTE_KEYS, at, problems);
    const t = item.t;
    const d = item.d;
    const k = typeof item.k === 'string' ? noteKey(item.k) : item.k;
    if (!isNum(t) || t < 0) problems.push(`${at}.t: the start in beats from the section's start, 0 or more (got ${shown(t)})`);
    if (!isNum(d) || d <= 0 || d > MAX_NOTE_BEATS) problems.push(`${at}.d: the length in beats, above 0 and at most ${MAX_NOTE_BEATS} (got ${shown(d)})`);
    if (!isNum(k) || !Number.isInteger(k) || k < 0 || k > MAX_KEY) problems.push(`${at}.k: a key 0-${MAX_KEY} or a note name ("C4" = 60, middle C) (got ${shown(item.k)})`);
    const v = optNumber(item, 'v', at, problems, { min: 0.01, max: 1, def: DEFAULT_VELOCITY });
    const pan = optNumber(item, 'pan', at, problems, { min: -1, max: 1, def: 0 });
    if (isNum(t) && t >= 0 && isNum(d) && d > 0 && d <= MAX_NOTE_BEATS && isNum(k) && Number.isInteger(k) && k >= 0 && k <= MAX_KEY) out.push({ t, d, k, v, pan });
  });
  return out;
}

const CHANNEL_KEYS = Object.freeze(['name', 'preset', 'insert', 'volume', 'pan', 'transpose', 'color', 'level', 'role', 'pitched']);
const INSERT_KEYS = Object.freeze(['index', 'name', 'effects', 'color']);
const SECTION_KEYS = Object.freeze(['name', 'bars', 'parts']);
const SONG_KEYS = Object.freeze(['schema', 'title', 'artist', 'genre', 'comments', 'bpm', 'beatsPerBar', 'beatUnit', 'channels', 'inserts', 'sections', 'arrangement']);

/** A preset name as `pixelriver fl presets` prints it: a path under FL's Patches folder, without .fst. */
function presetName(v: unknown, where: string, problems: string[]): string | null {
  if (typeof v !== 'string' || v.trim() === '' || v.length > 400) {
    problems.push(`${where}: a preset name as pixelriver fl presets prints it ("Channel presets/3x Osc/Square")`);
    return null;
  }
  const parts = v.replace(/\\/g, '/').split('/');
  if (/^[A-Za-z]:/.test(v) || v.startsWith('/') || v.startsWith('\\') || parts.some((s) => s === '..' || s === '.' || s === '') || /[\p{Cc}]/u.test(v)) {
    problems.push(`${where}: ${shown(v, 80)} is a name under FL's Patches folder ("Packs/Instruments/Keyboard/Grand Piano"), not a path`);
    return null;
  }
  return parts.join('/').replace(/\.fst$/i, '');
}

/**
 * Check a parsed song file and resolve it: notes from lines, defaults filled in, colours as numbers. Throws SongError
 * with every problem found.
 */
export function songFromJson(data: unknown): Song {
  const problems: string[] = [];
  if (!isObj(data)) throw new SongError(['the file holds a JSON object ({ "schema": "pixelriver.song/1", … })']);
  unknownKeys(data, SONG_KEYS, '', problems);
  if (data.schema !== SONG_SCHEMA) problems.push(`schema: "${SONG_SCHEMA}" (got ${shown(data.schema)})`);
  const title = nameOf(data.title, 'title', problems, 100) ?? '';
  if (/[<>:"/\\|?*]/.test(title) || /[. ]$/.test(title)) problems.push('title: it names the .flp file, so it holds none of < > : " / \\ | ? * and does not end in a dot or a space');
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(title)) problems.push(`title: "${title}" is a device name Windows keeps, not a file name`);
  const bpm = data.bpm;
  if (!isNum(bpm) || bpm < 10 || bpm > 522) problems.push(`bpm: a tempo from 10 to 522 (got ${shown(bpm)})`);
  const beatsPerBar = data.beatsPerBar;
  if (!isNum(beatsPerBar) || !Number.isInteger(beatsPerBar) || beatsPerBar < 1 || beatsPerBar > 16) problems.push(`beatsPerBar: a whole number from 1 to 16 (got ${shown(beatsPerBar)})`);
  // a beat is a quarter note: FL counts bars in quarter notes, and the writer times notes in them
  const beatUnit = data.beatUnit === undefined ? 4 : data.beatUnit;
  if (beatUnit !== 4) problems.push(`beatUnit: 4, a quarter-note beat (got ${shown(beatUnit)}); write 6/8 as beatsPerBar 3 in eighths (A4:.5), or as beatsPerBar 2 in triplets (A4:1/3) at the dotted quarter's BPM`);

  // inserts
  const inserts: SongInsert[] = [];
  if (data.inserts !== undefined && !Array.isArray(data.inserts)) problems.push('inserts: a list of mixer inserts');
  const insertList: unknown[] = Array.isArray(data.inserts) ? data.inserts : [];
  insertList.forEach((x, i) => {
    const at = `inserts[${i}]`;
    if (!isObj(x)) {
      problems.push(`${at}: { "index": 1, "name": "Hall", "effects": ["Plugin presets/Effects/Fruity Reeverb 2/Large Hall"] }`);
      return;
    }
    unknownKeys(x, INSERT_KEYS, at, problems);
    const index = x.index;
    if (!isNum(index) || !Number.isInteger(index) || index < 1 || index > MAX_INSERT) problems.push(`${at}.index: a mixer insert from 1 to ${MAX_INSERT}`);
    else if (insertList.slice(0, i).some((y) => isObj(y) && y.index === index)) problems.push(`${at}.index: insert ${index} is already described`);
    const name = nameOf(x.name, `${at}.name`, problems) ?? '';
    const effects: string[] = [];
    if (!Array.isArray(x.effects) || x.effects.length > MAX_SLOTS) problems.push(`${at}.effects: a list of at most ${MAX_SLOTS} effect presets (slot 1 first)`);
    else x.effects.forEach((e, j) => {
      const p = presetName(e, `${at}.effects[${j}]`, problems);
      if (p !== null) effects.push(p);
    });
    const color = colorOf(x.color, `${at}.color`, problems);
    if (isNum(index)) inserts.push({ index, name, effects, color });
  });

  // channels
  const channels: SongChannel[] = [];
  if (!Array.isArray(data.channels) || data.channels.length === 0 || data.channels.length > MAX_CHANNELS) problems.push(`channels: a list of 1-${MAX_CHANNELS} channels`);
  const channelList: unknown[] = Array.isArray(data.channels) ? data.channels.slice(0, MAX_CHANNELS) : [];
  channelList.forEach((c, i) => {
    const at = `channels[${i}]`;
    if (!isObj(c)) {
      problems.push(`${at}: { "name": "Lead", "preset": "Channel presets/3x Osc/Square" }`);
      return;
    }
    unknownKeys(c, CHANNEL_KEYS, at, problems);
    const name = nameOf(c.name, `${at}.name`, problems);
    if (name !== null && channelList.slice(0, i).some((x) => isObj(x) && x.name === name)) problems.push(`${at}.name: "${name}" names two channels`);
    const preset = presetName(c.preset, `${at}.preset`, problems);
    const insert = optNumber(c, 'insert', at, problems, { min: 0, max: MAX_INSERT, def: 0, int: true });
    const volume = optNumber(c, 'volume', at, problems, { min: 0, max: MAX_VOLUME, def: 1 });
    const pan = optNumber(c, 'pan', at, problems, { min: -1, max: 1, def: 0 });
    const transpose = optNumber(c, 'transpose', at, problems, { min: -MAX_TRANSPOSE, max: MAX_TRANSPOSE, def: 0, int: true });
    const color = colorOf(c.color, `${at}.color`, problems);
    const level = c.level === undefined ? null : optNumber(c, 'level', at, problems, { min: -60, max: 0, def: -20 });
    const role = c.role === undefined ? null : (ROLES as readonly unknown[]).includes(c.role) ? (c.role as Role) : null;
    if (c.role !== undefined && role === null) problems.push(`${at}.role: one of ${ROLES.join(', ')} (got ${shown(c.role)})`);
    if (c.pitched !== undefined && typeof c.pitched !== 'boolean') problems.push(`${at}.pitched: true or false`);
    const pitched = typeof c.pitched === 'boolean' ? c.pitched : null;
    if (name !== null && preset !== null) channels.push({ name, preset, insert, volume, pan, transpose, color, level, role, pitched });
  });

  // sections
  const sections: SongSection[] = [];
  if (!Array.isArray(data.sections) || data.sections.length === 0) problems.push('sections: a list of sections ({ "name": "A", "bars": 8, "parts": { … } })');
  const sectionList: unknown[] = Array.isArray(data.sections) ? data.sections : [];
  const beatsInBar = isNum(beatsPerBar) ? beatsPerBar : 4;
  let noteCount = 0;
  sectionList.forEach((s, i) => {
    const at = `sections[${i}]`;
    if (!isObj(s)) {
      problems.push(`${at}: { "name": "A", "bars": 8, "parts": { "<channel>": [ … ] } }`);
      return;
    }
    unknownKeys(s, SECTION_KEYS, at, problems);
    const name = nameOf(s.name, `${at}.name`, problems);
    if (name !== null && sectionList.slice(0, i).some((x) => isObj(x) && x.name === name)) problems.push(`${at}.name: "${name}" names two sections`);
    const bars = s.bars;
    if (!isNum(bars) || !Number.isInteger(bars) || bars < 1 || bars > 999) problems.push(`${at}.bars: a whole number from 1 to 999`);
    const parts = new Map<string, SongNote[]>();
    if (!isObj(s.parts)) problems.push(`${at}.parts: an object of channel name → notes`);
    else for (const [ch, part] of Object.entries(s.parts)) {
      const pat = `${at}.parts${keyPath(ch)}`;
      if (!channelList.some((c) => isObj(c) && c.name === ch)) {
        problems.push(`${pat}: no channel is named ${shown(ch)}`);
        continue;
      }
      const notes = partNotes(part, pat, problems);
      const end = isNum(bars) ? bars * beatsInBar : Infinity;
      const late = notes.find((n) => n.t >= end - 1e-9);
      if (late) problems.push(`${pat}: a note starts at beat ${+late.t.toFixed(4)}, past the section's end (${end} beats)`);
      noteCount += notes.length;
      if (notes.length) parts.set(ch, notes);
    }
    if (name !== null && isNum(bars)) sections.push({ name, bars, parts });
  });
  if (noteCount > MAX_NOTES) problems.push(`the song holds ${noteCount} notes, more than ${MAX_NOTES}`);

  // arrangement
  const arrangement: string[] = [];
  if (!Array.isArray(data.arrangement) || data.arrangement.length === 0 || data.arrangement.length > MAX_ARRANGEMENT) problems.push(`arrangement: the section names in the order they play (["Intro", "A", "A", "B"]), at most ${MAX_ARRANGEMENT}`);
  else data.arrangement.forEach((n, i) => {
    if (typeof n !== 'string' || !sectionList.some((s) => isObj(s) && s.name === n)) problems.push(`arrangement[${i}]: ${shown(n)} is not a section's name`);
    else arrangement.push(n);
  });

  // keys after transpose stay inside FL's range
  for (const s of sections) for (const [ch, notes] of s.parts) {
    const c = channels.find((x) => x.name === ch);
    if (!c || c.transpose === 0) continue;
    const bad = notes.find((n) => n.k + c.transpose < 0 || n.k + c.transpose > MAX_KEY);
    if (bad) problems.push(`sections: "${s.name}" plays ${keyName(bad.k)} on "${ch}", which its transpose ${c.transpose} moves outside FL's keys (0-${MAX_KEY})`);
  }
  const patterns = sections.reduce((n, s) => n + s.parts.size, 0);
  if (patterns > MAX_PATTERNS) problems.push(`the song makes ${patterns} patterns (one per section and channel with notes), more than FL's ${MAX_PATTERNS}`);
  for (const x of inserts) if (!channels.some((c) => c.insert === x.index)) problems.push(`inserts: insert ${x.index} ("${x.name}") has no channel playing into it`);
  for (const c of channels) if (c.insert !== 0 && !inserts.some((x) => x.index === c.insert)) problems.push(`channels: "${c.name}" plays into insert ${c.insert}, which inserts does not describe`);

  const artist = optString(data, 'artist', '', problems, 200);
  const genre = optString(data, 'genre', '', problems, 200);
  const comments = optString(data, 'comments', '', problems, 2000);
  if (problems.length) throw new SongError(problems);
  return {
    title, artist, genre, comments,
    bpm: bpm as number, beatsPerBar: beatsInBar, beatUnit: beatUnit as number,
    channels, inserts, sections, arrangement,
  };
}

/** The song's playing time in seconds (the arranged bars; the last notes' tails ring on past it). */
export function songSeconds(song: Song): number {
  const bars = song.arrangement.reduce((n, name) => n + (song.sections.find((s) => s.name === name)?.bars ?? 0), 0);
  return (bars * song.beatsPerBar * 60) / song.bpm;
}

/** When the song's last note stops sounding (seconds): FL's render ends there plus the tails, not at the last bar's end. */
export function lastNoteSeconds(song: Song): number {
  const spb = 60 / song.bpm;
  let t0 = 0;
  let end = 0;
  for (const name of song.arrangement) {
    const s = song.sections.find((x) => x.name === name);
    if (!s) continue;
    for (const notes of s.parts.values()) for (const n of notes) end = Math.max(end, t0 + (n.t + n.d) * spb);
    t0 += s.bars * song.beatsPerBar * spb;
  }
  return end;
}

/** "1:03". */
export function clock(seconds: number): string {
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * The song with one channel's notes and nothing on the mixer: every channel plays into the master and no insert has
 * effects, so the render is that channel dry (`pixelriver fl check`).
 */
export function soloSong(song: Song, channel: string): Song {
  return {
    ...song,
    title: `${song.title} - ${channel}`,
    inserts: [],
    channels: song.channels.map((c) => ({ ...c, insert: 0 })),
    sections: song.sections.map((s) => ({ ...s, parts: new Map([...s.parts].filter(([ch]) => ch === channel)) })),
  };
}

/**
 * JSON with short arrays and objects on one line (at most `width` characters), as a song file reads best: one note
 * per line, a channel per line when it fits.
 */
export function compactJson(value: unknown, width = 110, indent = ''): string {
  const flat = JSON.stringify(value);
  if (flat === undefined) return 'null';
  if (typeof value !== 'object' || value === null || indent.length + flat.length <= width) return flat;
  const inner = `${indent}  `;
  if (Array.isArray(value)) return `[\n${value.map((v) => `${inner}${compactJson(v, width, inner)}`).join(',\n')}\n${indent}]`;
  const entries = Object.entries(value).filter(([, v]) => v !== undefined);
  return `{\n${entries.map(([k, v]) => `${inner}${JSON.stringify(k)}: ${compactJson(v, width - JSON.stringify(k).length - 2, inner)}`).join(',\n')}\n${indent}}`;
}
