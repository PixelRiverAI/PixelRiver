// Writes an FL Studio project (.flp) for a song file, from FL's own files read at run time (never shipped):
//   - the base: FL's template "Minimal/Delay and reverb" (its project header, and a mixer whose inserts 1-16 route to
//     the master, with a Fruity Reeverb 2 on an insert whose slot wrapper models every effect slot written here);
//   - the channel shape: the first channel of an FL render-test project (a 3x Osc channel saved by the same FL build),
//     into which each channel preset's plugin, state and channel settings are swapped;
//   - the presets (.fst): a channel's instrument, and an insert's effects.
// The project plays in song mode: one pattern per section and channel with notes, one playlist track per channel.
// Every layout fact here was verified by rendering with FL Studio 2026 (projects in FL 24.2's format).
import { EV, FlpError, dataOf, encodeFl, flText, readFlText } from './flp.mts';
import type { Bytes, FlEvent, FlFile } from './flp.mts';
import type { Song, SongChannel, SongNote } from './fl-song.mts';
import { MAX_VOLUME } from './fl-song.mts';

/** Where the writer reads its inputs: FL's parsed template and channel shape, and a preset loader by name. */
export type FlSources = { base: FlFile; shape: FlFile; preset: (name: string, kind: 'instrument' | 'effect') => FlFile };

/** A channel colour when the song names none (FL's grey blue), and an insert's. */
export const DEFAULT_CHANNEL_COLOR = 0x7f8a99;
export const DEFAULT_INSERT_COLOR = 0x5c6bc0;
/** The plugin whose effect-slot events (its wrapper above all) the template's mixer must hold. */
export const SLOT_MODEL_PLUGIN = 'Fruity Reeverb 2';

/** 0xRRGGBB as FL stores colours (0xBBGGRR). */
const bgr = (rgb: number): number => ((rgb & 0xff) << 16) | (rgb & 0xff00) | ((rgb >> 16) & 0xff);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** The template's parts: everything before the first channel, the first channel's events, everything from the arrangement. */
function splitBase(base: FlFile): { header: FlEvent[]; tail: FlEvent[] } {
  const firstChannel = base.events.findIndex((e) => e.id === EV.channel);
  const arrangement = base.events.findIndex((e, i) => i > firstChannel && e.id === EV.arrangement);
  const missing = [
    firstChannel < 0 && 'a channel',
    arrangement < 0 && 'an arrangement after its channels',
    !base.events.some((e) => e.id === EV.playlist) && 'a playlist',
    !base.events.some((e) => e.id === EV.insertFlags) && 'mixer inserts',
    !base.events.some((e) => e.id === EV.tempo) && 'a tempo',
  ].filter((x): x is string => typeof x === 'string');
  if (missing.length) throw new FlpError(`FL's template project has no ${missing.join(', ')}: this FL version saves projects in a layout the writer does not know`, 'fl-template-unknown');
  return { header: base.events.slice(0, firstChannel), tail: base.events.slice(arrangement) };
}

/** The shape's first channel: its events from the channel event up to the next channel or the arrangement. */
function channelShape(shape: FlFile): FlEvent[] {
  const start = shape.events.findIndex((e) => e.id === EV.channel);
  const end = shape.events.findIndex((e, i) => i > start && (e.id === EV.channel || e.id === EV.arrangement));
  if (start < 0 || end < 0) throw new FlpError("FL's render-test project has no channel to model channels on", 'fl-template-unknown');
  const events = shape.events.slice(start, end);
  for (const id of [EV.pluginName, EV.pluginState, EV.channelName, EV.levels, EV.channelInsert]) {
    if (!events.some((e) => e.id === id)) throw new FlpError(`FL's render-test channel has no event ${id}: this FL version saves channels in a layout the writer does not know`, 'fl-template-unknown');
  }
  return events;
}

/** A preset's plugin: its name (UTF-16, as projects hold it), wrapper and state. */
function pluginOf(preset: FlFile, name: string): { name: string; wrapper: Bytes | null; state: FlEvent } {
  const raw = dataOf(preset.events.find((e) => e.id === EV.pluginName));
  const state = preset.events.find((e) => e.id === EV.pluginState);
  if (!raw || !state || !Buffer.isBuffer(state.value)) throw new FlpError(`the preset "${name}" holds no plugin (it is not an instrument or effect preset)`, 'fl-preset-unusable');
  return { name: readFlText(raw).text, wrapper: dataOf(preset.events.find((e) => e.id === EV.wrapper)), state };
}

/** A channel's events: the shape's, with the preset's plugin and channel settings and the song's name, levels and insert. */
function channelEvents(index: number, spec: SongChannel, preset: FlFile, shape: FlEvent[]): FlEvent[] {
  const ev = preset.events;
  const first = (id: number) => ev.find((e) => e.id === id);
  const all = (id: number) => ev.filter((e) => e.id === id);
  const fullChannel = ev.some((e) => e.id === EV.fullChannel);
  const plugin = pluginOf(preset, spec.preset);
  const wrapper = plugin.wrapper ? Buffer.from(plugin.wrapper) : null;
  // the plugin window stays closed when the project opens
  if (wrapper && wrapper.length >= 18) wrapper.writeUInt16LE(wrapper.readUInt16LE(16) & ~1, 16);

  // levels: pan, volume, pitch, mod x, mod y, filter type (FL 12+ 24-byte layout); an old full-channel preset's own
  // levels (12 bytes: pan, volume, pitch in percent) and filter (mod x, mod y, type) carry over
  let pan = 6400;
  let vol = 10000;
  let pitch = 0;
  let modx = 256;
  let mody = 0;
  let ftype = 0;
  const oldLevels = dataOf(first(EV.levels));
  const oldFilter = dataOf(first(EV.oldFilter));
  if (fullChannel && oldLevels && oldLevels.length === 12) {
    pan = oldLevels.readInt32LE(0) * 100;
    vol = oldLevels.readInt32LE(4) * 100;
    pitch = oldLevels.readInt32LE(8);
  }
  if (fullChannel && oldFilter && oldFilter.length === 12) {
    modx = oldFilter.readInt32LE(0);
    mody = oldFilter.readInt32LE(4);
    ftype = oldFilter.readInt32LE(8);
  }
  vol = Math.round((spec.volume * 12800) / MAX_VOLUME);
  pan = Math.round(6400 + spec.pan * 6400);
  const levels = Buffer.alloc(24);
  [pan, vol, pitch, modx, mody, ftype].forEach((v, i) => levels.writeInt32LE(v, i * 4));

  const shapeEnvelopes = shape.filter((e) => e.id === EV.envelope);
  const envelopes = fullChannel ? all(EV.envelope) : [];
  const tracking = fullChannel ? all(228) : [];
  const out: FlEvent[] = [];
  let envelopeAt = 0;
  let trackingAt = 0;
  for (const e of shape) {
    switch (e.id) {
      case EV.channel: out.push({ id: EV.channel, value: index }); break;
      case EV.pluginName: out.push({ id: EV.pluginName, value: flText(plugin.name) }); break;
      case EV.wrapper: out.push(wrapper ? { id: EV.wrapper, value: wrapper } : e); break;
      case EV.channelName: out.push({ id: EV.channelName, value: flText(spec.name) }); break;
      case EV.color: out.push({ id: EV.color, value: spec.color !== null ? bgr(spec.color) : e.value }); break;
      case EV.pluginState: out.push(plugin.state); break;
      case EV.channelInsert: out.push({ id: EV.channelInsert, value: spec.insert }); break;
      case EV.levels: out.push({ id: EV.levels, value: levels }); break;
      case EV.envelope: {
        // the preset's envelope, padded to the shape's newer, longer layout
        const model = dataOf(shapeEnvelopes[envelopeAt]) ?? dataOf(e);
        const mine = dataOf(envelopes[envelopeAt]);
        envelopeAt++;
        out.push(mine && model ? { id: EV.envelope, value: mine.length >= model.length ? mine : Buffer.concat([mine, model.subarray(mine.length)]) } : e);
        break;
      }
      // delay, arpeggiator, parameters, cut and cut-by groups, and their kin: the preset's when it holds a channel
      case 209: case 221: case 215: case 132: case 143: {
        out.push((fullChannel ? first(e.id) : undefined) ?? e);
        const root = first(135);
        if (e.id === 132 && fullChannel && root) out.push(root); // the preset's root note
        break;
      }
      case 228: out.push(tracking[trackingAt++] ?? e); break; // key and velocity tracking (two events)
      default: out.push(e);
    }
  }
  return out;
}

/** An effect slot's events (they precede the slot's own `98 = <slot>` event): the preset's plugin in a wrapper placed there. */
function effectEvents(preset: FlFile, name: string, model: Bytes, color: number, insert: number, slot: number): FlEvent[] {
  const plugin = pluginOf(preset, name);
  const wrapper = Buffer.from(model);
  // an effect's wrapper names its own place: a copy that kept another insert's numbers lands back on that insert
  wrapper.writeUInt32LE(insert, 0);
  wrapper.writeUInt32LE(slot, 4);
  return [
    { id: EV.pluginName, value: flText(plugin.name) },
    { id: EV.wrapper, value: wrapper },
    { id: 155, value: 0 },
    { id: EV.color, value: bgr(color) },
    { id: 41, value: 0 },
    plugin.state,
  ];
}

/** A pattern's notes, 24 bytes each: position, flags, channel, length, key, group, fine pitch, release, pan, velocity, mod. */
function noteBytes(n: SongNote, channel: number, transpose: number, ppq: number): Bytes {
  const b = Buffer.alloc(24);
  b.writeUInt32LE(Math.round(n.t * ppq), 0);
  b.writeUInt16LE(0x4000, 4);
  b.writeUInt16LE(channel, 6);
  b.writeUInt32LE(Math.max(1, Math.round(n.d * ppq)), 8);
  b.writeUInt16LE(n.k + transpose, 12);
  b.writeUInt16LE(0, 14); // group
  b[16] = 120; // fine pitch: centred
  b[17] = 0;
  b[18] = 64; // release
  b[19] = 0; // MIDI channel
  b[20] = clamp(Math.round(64 + n.pan * 64), 0, 128);
  b[21] = clamp(Math.round(n.v * 128), 1, 128);
  b[22] = 128; // mod x
  b[23] = 128; // mod y
  return b;
}

/**
 * A playlist item (FL 24's 80 bytes): position, the pattern base (20480) and 20480 + pattern id, length, the track counted
 * from the last (499 - track), group, then FL's defaults for a pattern clip: fine pitch 120, flags 64, pan 64,
 * velocity 100, mod x and y 128, no start or end offset (-1), the item's serial number, and gain 1.0 (a float at
 * offset 52 and a double at offset 64).
 */
function playlistItem(pos: number, pattern: number, len: number, track: number, serial: number): Bytes {
  const b = Buffer.alloc(80);
  b.writeUInt32LE(pos, 0);
  b.writeUInt16LE(20480, 4);
  b.writeUInt16LE(20480 + pattern, 6);
  b.writeUInt32LE(len, 8);
  b.writeUInt16LE(499 - track, 12);
  b.writeUInt16LE(0, 14);
  b.writeUInt16LE(120, 16);
  b.writeUInt16LE(64, 18);
  b[20] = 64;
  b[21] = 100;
  b[22] = 128;
  b[23] = 128;
  b.writeInt32LE(-1, 24);
  b.writeInt32LE(-1, 28);
  b.writeUInt32LE(serial, 32);
  b.writeFloatLE(1, 52);
  b.writeDoubleLE(1, 64);
  return b;
}

/** What the writer made, for the command's report. */
export type FlProject = { bytes: Bytes; patterns: number; notes: number; tracks: number; version: string };

/** The project for `song`. Throws FlpError (`fl-template-unknown`, `fl-preset-unusable`) or what `sources.preset` throws. */
export function buildProject(song: Song, sources: FlSources): FlProject {
  const { header, tail } = splitBase(sources.base);
  const shape = channelShape(sources.shape);
  const ppq = sources.base.ppq;
  const version = readFlText(dataOf(header.find((e) => e.id === EV.version)) ?? Buffer.alloc(0)).text;
  const channelIndex = new Map(song.channels.map((c, i) => [c.name, i]));

  // one pattern per (section, channel) with notes
  type Pattern = { id: number; name: string; channel: number; notes: SongNote[]; color: number };
  const patterns: Pattern[] = [];
  const patternOf = new Map<string, Pattern>();
  for (const s of song.sections) {
    for (const c of song.channels) {
      const notes = s.parts.get(c.name);
      if (!notes || notes.length === 0) continue;
      const p: Pattern = { id: patterns.length + 1, name: `${s.name} - ${c.name}`, channel: channelIndex.get(c.name) ?? 0, notes, color: c.color ?? DEFAULT_CHANNEL_COLOR };
      patterns.push(p);
      patternOf.set(`${s.name}\u0000${c.name}`, p);
    }
  }

  const out: FlEvent[] = [];
  for (const e of header) {
    if (e.id === EV.tempo) out.push({ id: EV.tempo, value: Math.round(song.bpm * 1000) });
    else if (e.id === EV.beatsPerBar) out.push({ id: EV.beatsPerBar, value: song.beatsPerBar });
    else if (e.id === EV.beatUnit) out.push({ id: EV.beatUnit, value: song.beatUnit });
    else if (e.id === EV.title) out.push({ id: EV.title, value: flText(song.title) });
    else if (e.id === EV.artist) out.push({ id: EV.artist, value: flText(song.artist) });
    else if (e.id === EV.genre) out.push({ id: EV.genre, value: flText(song.genre) });
    else if (e.id === EV.comments) out.push({ id: EV.comments, value: flText(song.comments) });
    else if (e.id === EV.currentPattern) out.push({ id: EV.currentPattern, value: 1 });
    else if (e.id === EV.songMode) out.push({ id: EV.songMode, value: 1 }); // the template is saved in pattern mode
    else out.push(e);
  }
  let notes = 0;
  for (const p of patterns) {
    out.push({ id: EV.pattern, value: p.id });
    const sorted = [...p.notes].sort((a, b) => a.t - b.t || a.k - b.k);
    const transpose = song.channels[p.channel].transpose;
    out.push({ id: EV.notes, value: Buffer.concat(sorted.map((n) => noteBytes(n, p.channel, transpose, ppq))) });
    notes += sorted.length;
  }
  song.channels.forEach((c, i) => out.push(...channelEvents(i, c, sources.preset(c.preset, 'instrument'), shape)));
  for (const p of patterns) out.push({ id: EV.pattern, value: p.id }, { id: EV.patternName, value: flText(p.name) }, { id: EV.patternColor, value: bgr(p.color) });

  // the arrangement: each section's patterns side by side, one playlist track per channel
  const items: Bytes[] = [];
  let pos = 0;
  let serial = 0x1b1;
  for (const name of song.arrangement) {
    const s = song.sections.find((x) => x.name === name);
    if (!s) throw new FlpError(`the arrangement names "${name}", which is not a section`, 'fl-song-invalid');
    const len = s.bars * song.beatsPerBar * ppq;
    song.channels.forEach((c, track) => {
      const p = patternOf.get(`${s.name}\u0000${c.name}`);
      if (p) items.push(playlistItem(pos, p.id, len, track, serial++));
    });
    pos += len;
  }

  const trackCount = tail.filter((e) => e.id === EV.trackData).length;
  if (trackCount < song.channels.length) throw new FlpError(`FL's template project has ${trackCount} playlist tracks, fewer than the song's ${song.channels.length} channels`, 'fl-template-unknown');
  const insertCount = tail.filter((e) => e.id === EV.insertFlags).length;
  const highest = Math.max(0, ...song.inserts.map((x) => x.index), ...song.channels.map((c) => c.insert));
  if (insertCount <= highest) throw new FlpError(`FL's template project has ${insertCount} mixer inserts; the song uses insert ${highest}`, 'fl-template-unknown');
  // the effect-slot model: the wrapper of the template's own reverb on its mixer
  const modelAt = tail.findIndex((e) => e.id === EV.pluginName && Buffer.isBuffer(e.value) && readFlText(e.value).text === SLOT_MODEL_PLUGIN);
  const slotModel = modelAt >= 0 ? dataOf(tail.slice(modelAt).find((e) => e.id === EV.wrapper)) : null;
  if (song.inserts.some((x) => x.effects.length) && (!slotModel || slotModel.length < 8)) {
    throw new FlpError(`FL's template project has no ${SLOT_MODEL_PLUGIN} on its mixer to model effect slots on`, 'fl-template-unknown');
  }
  const insertsBy = new Map(song.inserts.map((x) => [x.index, x]));
  let track = -1;
  let insert = -1;
  for (const e of tail) {
    if (e.id === EV.insertFlags) {
      insert++;
      const spec = insertsBy.get(insert);
      if (spec) out.push({ id: EV.insertName, value: flText(spec.name) });
      out.push(e);
      continue;
    }
    if (e.id === EV.slot && typeof e.value === 'number') {
      const spec = insertsBy.get(insert);
      const fx = spec?.effects[e.value];
      if (spec && fx && slotModel) out.push(...effectEvents(sources.preset(fx, 'effect'), fx, slotModel, spec.color ?? DEFAULT_INSERT_COLOR, insert, e.value));
      out.push(e);
      continue;
    }
    if (e.id === EV.playlist) {
      out.push({ id: EV.playlist, value: Buffer.concat(items) });
      continue;
    }
    if (e.id === EV.trackData) {
      track++;
      const c = song.channels[track];
      const data = dataOf(e);
      if (c && data && data.length >= 8) {
        const b = Buffer.from(data);
        b.writeUInt32LE(bgr(c.color ?? DEFAULT_CHANNEL_COLOR), 4);
        out.push({ id: EV.trackData, value: b });
        continue;
      }
    }
    out.push(e);
    // a track's name follows its byte event 43
    if (e.id === 43 && track >= 0 && track < song.channels.length) out.push({ id: EV.trackName, value: flText(song.channels[track].name) });
  }
  return { bytes: encodeFl(out, { channels: song.channels.length, ppq }), patterns: patterns.length, notes, tracks: song.channels.length, version };
}
