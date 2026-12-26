import type { API } from './types.mts'

/** A sound of the game. url is the file a player chose and wins over buffer, the
 * built-in one. An empty url means built in, as in every slot. */
export interface Cue {
  url?: string
  buffer?: AudioBuffer
  /** 0 to 100 %, 80 without one. */
  loudness?: number
  /** Half steps from -12 to 12. Higher is also shorter. */
  pitch?: number
  /** The part to play, in seconds of the sound itself. End 0 is its end. */
  start?: number
  end?: number
}

interface Voice {
  gain: GainNode
  at: number
  sound: AudioBuffer
}

interface SoundFile {
  wait: Promise<AudioBuffer>
  buffer?: AudioBuffer
  broken?: boolean
}

const rate = 48000
// Decoded sound is large, a stereo song of a minute takes 23 MB, and as much
// again with a cut. Room for two songs and every short sound of a game.
const plenty = 48 * 1024 * 1024
// Seconds. A small file can hold an hour, and decoding that takes more memory
// than a phone may give the whole page.
const longest = 600
const repeats = 6
const bytes = (buffer?: AudioBuffer) => (buffer ? buffer.length * buffer.numberOfChannels * 4 : 0)
// The game and the editor beside it play the same files. What one of them has
// read or is reading, the other takes over.
const caches: WeakRef<Map<string, SoundFile>>[] = []
// The last cut of each sound.
const pieces = new WeakMap<AudioBuffer, { name: string; buffer: AudioBuffer }>()
const within = (n: number | undefined, min: number, max: number, usual: number) =>
  typeof n === 'number' && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : usual

/** How many seconds a WAV, MP3 or OGG file plays, read from its bytes without
 * decoding it. 0 for every other kind of file. */
function soundLength(file: ArrayBuffer): number {
  const raw = new Uint8Array(file), view = new DataView(file), size = raw.length
  const word = (at: number) => String.fromCharCode(...raw.subarray(at, at + 4))

  if (word(0) === 'RIFF' && word(8) === 'WAVE') {
    let speed = 0
    for (let at = 12; at + 8 <= size; ) {
      const part = view.getUint32(at + 4, true)
      // What the decoder goes by. Many programs get the bytes a second or the block size wrong.
      if (word(at) === 'fmt ')
        speed = view.getUint16(at + 8, true) === 85 ? view.getUint32(at + 16, true)
          : view.getUint32(at + 12, true) * view.getUint16(at + 10, true) * Math.ceil(view.getUint16(at + 22, true) / 8)
      // A program that writes while it records leaves the size at 0 or far too large.
      if (word(at) === 'data') return Math.min(part || size, size - at - 8) / (speed || Infinity)
      at += 8 + part + (part % 2)
    }
    return 0
  }

  if (word(0) === 'OggS') {
    const head = 27 + raw[26]
    const hz = word(head) === 'Opus' ? 48000 : word(head + 1) === 'vorb' ? view.getUint32(head + 12, true) : 0
    let first = 0, last = 0
    // Every page counts the samples up to its end, except one that ends inside a packet.
    // A piece of a longer stream does not begin at 0.
    for (let at = 0; hz && at + 27 <= size && word(at) === 'OggS'; ) {
      const samples = Number(view.getBigInt64(at + 6, true)), body = at + 27 + raw[at + 26]
      if (samples > 0) {
        first ||= samples
        last = samples
      }
      at = raw.subarray(at + 27, body).reduce((sum, part) => sum + part, body)
    }
    return hz && (last - first) / hz
  }

  // An MP3 names no length to rely on. Add up its frames, after the tag with the title.
  const tag = word(0).startsWith('ID3')
  let seconds = 0
  for (let at = tag ? 10 + raw.subarray(6, 10).reduce((sum, byte) => sum * 128 + byte, 0) : 0; at + 4 <= size; ) {
    const version = (raw[at + 1] >> 3) & 3, samples = version === 3 ? 1152 : 576
    const hz = [44100, 48000, 32000][(raw[at + 2] >> 2) & 3] / [4, 0, 2, 1][version]
    const kbps = (version === 3 ? [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]
      : [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160])[raw[at + 2] >> 4]
    const step = Math.floor((samples * 125 * kbps) / hz) + ((raw[at + 2] >> 1) & 1)
    if (raw[at] === 0xff && (raw[at + 1] & 0xe6) === 0xe2 && step > 4) {
      seconds += samples / hz
      at += step
    } else if (tag || seconds) at++
    else return 0
  }
  return seconds
}

/** What is left of a sound after the cut, and how long it can be heard. A cut
 * that leaves nothing comes from another, longer file and does not count. */
export function soundCut(duration: number, cue: Pick<Cue, 'start' | 'end' | 'pitch'>) {
  const speed = 2 ** (within(cue.pitch, -12, 12, 0) / 12)
  let from = within(cue.start, 0, Infinity, 0)
  let to = Math.min(duration, within(cue.end, 0, Infinity, 0) || duration)
  if (from >= to) [from, to] = [0, duration]
  return { from, length: to - from, speed, seconds: (to - from) / speed }
}

/** The part of a sound that is left after the cut. A cut through the middle of a
 * wave clicks, so its ends are rounded off. In a copy, because a fade timed by
 * the clock is over too early when the browser starts the source a moment late. */
function cutOut(whole: AudioBuffer, from: number, length: number): AudioBuffer {
  const { sampleRate, numberOfChannels } = whole
  const first = Math.min(whole.length - 1, Math.round(from * sampleRate))
  const count = Math.max(1, Math.min(whole.length - first, Math.round(length * sampleRate)))
  if (count === whole.length) return whole
  const name = first + '+' + count,
    known = pieces.get(whole)
  if (known?.name === name) return known.buffer
  const buffer = new AudioBuffer({ length: count, numberOfChannels, sampleRate })
  const edge = Math.min(Math.round(0.003 * sampleRate), Math.floor(count / 2))
  for (let channel = 0; channel < numberOfChannels; channel++) {
    const data = buffer.getChannelData(channel)
    data.set(whole.getChannelData(channel).subarray(first, first + count))
    for (let i = 0; i < edge; i++) {
      if (first > 0) data[i] *= i / edge
      if (first + count < whole.length) data[count - 1 - i] *= i / edge
    }
  }
  pieces.set(whole, { name, buffer })
  return buffer
}

/** The loudest moment of each of `count` equal parts, from 0 to 1. */
export function soundPeaks(buffer: AudioBuffer, count = 96): number[] {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i))
  return Array.from({ length: count }, (_, part) => {
    const from = Math.floor((part * buffer.length) / count)
    const to = Math.max(from + 1, Math.floor(((part + 1) * buffer.length) / count))
    let top = 0
    for (const data of channels)
      for (let i = from; i < to; i++) {
        const height = Math.abs(data[i])
        if (height > top) top = height
      }
    return Math.round(Math.min(1, top) * 1000) / 1000
  })
}

/** Load files once and play them for the moments of a game. Call load() early
 * for what is heard first. A file that is missing, broken or longer than ten
 * minutes stays silent.
 * `room` is how many bytes of decoded sound may stay. The newest always does. */
export function createSounds(api: Pick<API, 'audio' | 'master' | 'muted' | 'mode'>, room = plenty) {
  // Most recently used last.
  const files = new Map<string, SoundFile>()
  caches.push(new WeakRef(files))
  const waiting = new Map<string, Cue>()
  const voices = new Map<AudioBufferSourceNode, Voice>()
  let decoder: OfflineAudioContext | undefined

  async function decode(url: string) {
    const response = await fetch(url)
    if (!response.ok) throw Error('No sound at ' + url)
    const file = await response.arrayBuffer()
    if (soundLength(file) > longest) throw Error('A sound can be up to ten minutes long')
    // An offline context decodes while the game is muted, stopped or has not
    // been touched yet, when api.audio() has nothing to offer.
    decoder ??= new OfflineAudioContext(1, 1, rate)
    return decoder.decodeAudioData(file)
  }

  function makeRoom(newest: SoundFile) {
    const size = ({ buffer }: SoundFile) => (buffer ? bytes(buffer) + bytes(pieces.get(buffer)?.buffer) : 0)
    let used = 0
    for (const file of files.values()) used += size(file)
    for (const [url, file] of files) {
      if (used <= room) return
      if (!file.buffer || file === newest) continue
      files.delete(url)
      used -= size(file)
    }
  }

  function elsewhere(url: string) {
    for (const cache of caches) {
      const file = cache.deref()?.get(url)
      if (file && !file.broken) return file.wait
    }
  }

  /** The decoded file. Asking again is free, except for one that failed. */
  function load(url: string): Promise<AudioBuffer> {
    let file = files.get(url)
    if (!file || file.broken) {
      const next: SoundFile = (file = { wait: elsewhere(url) ?? decode(url) })
      next.wait.then(
        (buffer) => {
          next.buffer = buffer
          makeRoom(next)
        },
        // Handled here, so that a game may preload without a catch.
        () => {
          next.broken = true
        },
      )
    }
    files.delete(url)
    files.set(url, file)
    return file.wait
  }

  function hush(source: AudioBufferSourceNode) {
    const voice = voices.get(source)
    if (!voice) return
    voices.delete(source)
    const now = source.context.currentTime
    if (voice.at >= now) {
      voice.gain.disconnect()
      source.stop()
      return
    }
    const { gain } = voice.gain
    const level = gain.value
    gain.cancelScheduledValues(now)
    gain.setValueAtTime(level, now)
    gain.linearRampToValueAtTime(0, now + 0.008)
    source.stop(now + 0.008)
  }

  function play(cue: Cue) {
    const level = within(cue.loudness, 0, 100, 80) / 100
    if (!level || api.muted || api.mode !== 'play') return
    const context = api.audio(),
      out = api.master()
    if (!context || !out) return

    let sound = cue.buffer, file: SoundFile | undefined
    if (cue.url) {
      const { url } = cue
      file = files.get(url)
      if (file?.broken) return
      if (!file?.buffer) {
        // Ten shots while the file is read are one shot, not ten at once.
        const asked = waiting.has(url)
        waiting.set(url, cue)
        if (!asked)
          load(url).then(
            () => {
              const next = waiting.get(url)
              waiting.delete(url)
              if (next) play(next)
            },
            () => waiting.delete(url),
          )
        return
      }
      sound = file.buffer
      load(url)
    }
    if (!sound) return

    const now = context.currentTime
    const same: AudioBufferSourceNode[] = []
    for (const [source, voice] of voices) {
      // The clock stands still until the browser lets the page make sound.
      // Keep only the newest cue, or all of them would go off together.
      if (context.state !== 'running' && voice.at === now) hush(source)
      else if (voice.sound === sound) same.push(source)
    }
    if (same.length >= repeats) hush(same[0])

    const { from, length, speed } = soundCut(sound.duration, cue)
    const source = context.createBufferSource(),
      gain = context.createGain()
    const before = pieces.get(sound)
    source.buffer = cutOut(sound, from, length)
    if (file && pieces.get(sound) !== before) makeRoom(file)
    source.playbackRate.value = speed
    gain.gain.value = level
    source.connect(gain).connect(out)
    source.onended = () => {
      voices.delete(source)
      gain.disconnect()
    }
    voices.set(source, { gain, at: now, sound })
    source.start(now)
  }

  /** Silence now, and for every sound that is still being read. */
  function stop() {
    waiting.clear()
    for (const source of [...voices.keys()]) hush(source)
  }

  /** Silence, and nothing stays in memory. What is asked for again is read again. */
  function clear() {
    stop()
    files.clear()
  }

  return { play, load, peaks: soundPeaks, stop, clear }
}
