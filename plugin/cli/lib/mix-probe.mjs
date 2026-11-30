// The mix probe, a function whose text ships into the page: page-watch.mts sends installMixProbe.toString() as an init
// script beside the audio probe (AUDIO_PROBE_SCRIPT). Node strips a .mts file's types by blanking them with spaces, so
// a typed function would ship the gaps: this one stays JavaScript, typed by mix-probe.d.mts beside it and checked by
// tsconfig.page.json as page code. audio-mix.mts turns what it records into levels.

/**
 * In the page (an init script): the mix as the speakers get it, and when each sound started. Sound made in code has no
 * file to level, so every connect() to a real AudioContext's destination goes through one tap (a gain of 1, made the
 * first time) that also feeds two analysers: one raw, for the sample peak, and one through an approximate K-weighting
 * (a +4 dB high shelf at 1.5 kHz and a 38 Hz high-pass, ITU-R BS.1770). Every 100 ms the newest 400 ms are read as a
 * block of loudness (`win.__pixelriverMix.blocks`, only blocks above -70 LUFS) and the peak of every sample since the
 * last read (by the context's own clock; a read later than the analyser's buffer reaches back counts in `gaps`). A
 * rise in the game's named-sound counters (`win.__gameSfx`, as the PixelRiver starters keep them) is a start: it goes
 * on `win.__pixelriverSoundLog` with its time (ms since the probe started) and, for the next 500 ms, the blocks and
 * peaks are that sound's levels too (other sounds playing then count with it). An audio file that starts (an
 * AudioBufferSourceNode whose buffer the audio probe tagged is not visible here) is not on the list: the audio probe
 * counts those per file. A disconnect() from the destination is a disconnect from the tap.
 * An <audio> or <video> element the game plays without routing it through Web Audio (no createMediaElementSource or
 * MediaElementAudioSourceNode) is heard too, without changing what the player hears: its captureStream() (the element
 * keeps playing to the speakers as before) feeds a context of the probe's own, made from the unwrapped AudioContext
 * class (the audio probe's `__pixelriverOrig`, so the game's context counts stay the game's), whose output reaches the
 * speakers through a gain of 0. Each element counts at its own volume (0 while muted), read every poll, and adds to the
 * blocks, the peak and the named sounds' levels like any other output. The probe holds an element only through a
 * WeakRef: a browser keeps a limited number of media players (Chromium refuses a new one past 1000), so a game that
 * plays each sound with `new Audio(url).play()` must be able to drop its spent elements. A capture ends (its nodes
 * disconnected, its tracks stopped) when the element ends, fails, is emptied or is collected; a replay is captured
 * again. `win.__pixelriverMix.media` counts the elements heard this way (each once) and the ones that could not be (no
 * captureStream, or media it may not capture): the mix says what it covers.
 * A capture is not the element's own output: its stream gets an audio track only after the element's first output
 * buffer, so it joins the sound partway (all of a short one may be missed on Chromium's WaveOut or fake output), and a
 * capture can stall and leave a gap of digital silence. Chromium resamples the capture into this context (a 44.1 kHz
 * file into 48 kHz) after those cuts, and a cut rings: about 9% over a full-scale step, +0.7 dB read for a sound at
 * 0 dBFS. So each capture goes through a cut fader (an AudioWorklet, CUT_FADER) before it joins the mix: it delays the
 * capture by CUT_DELAY frames, and where it sees CUT_SILENCE frames of digital silence (before the capture's audio
 * starts, or a gap) it fades the CUT_FADE frames on either side of it, so neither the cut into the gap nor the one out
 * of it rings into the peak. AudioWorklet runs only in a secure context (https, localhost), and a page whose
 * Content-Security-Policy leaves blob: out of script-src refuses the fader's module: then no element is heard rather
 * than heard high, and `media.refused` counts the elements not measured, with why in `media.refusedWhy`.
 * Self-contained; `win` is the page's window. A second call changes nothing.
 */
export function installMixProbe(win) {
  if (win.__pixelriverMix || typeof win.AudioNode !== 'function' || typeof win.AudioDestinationNode !== 'function') return;
  const POLL_MS = 100;
  const BLOCK_S = 0.4;
  const MAX_BLOCKS = 6000;
  const CUE_POLLS = 5;
  const MAX_SOUNDS = 400;
  const t0 = win.performance.now();
  win.__pixelriverMix = { polls: 0, pollMs: POLL_MS, gaps: 0, blocks: [], peak: 0, cues: {}, media: { heard: 0, unheard: 0 } };
  win.__pixelriverSoundLog = [];
  const mix = win.__pixelriverMix;
  const sounds = win.__pixelriverSoundLog;
  const taps = [];
  const proto = win.AudioNode.prototype;
  const connect = proto.connect;
  const disconnect = proto.disconnect;
  const Offline = win.OfflineAudioContext;
  // the measuring chain of one context: a tap gain that goes on to `out` and feeds the raw and the K-weighted analysers
  const chain = (ctx, out) => {
    const tap = ctx.createGain();
    const shelf = ctx.createBiquadFilter();
    shelf.type = 'highshelf';
    shelf.frequency.value = 1500;
    shelf.gain.value = 4;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 38;
    hp.Q.value = 0.5;
    const k = ctx.createAnalyser();
    k.fftSize = 32768;
    const p = ctx.createAnalyser();
    p.fftSize = 32768;
    connect.call(tap, out);
    connect.call(tap, shelf);
    connect.call(shelf, hp);
    connect.call(hp, k);
    connect.call(tap, p);
    const t = { ctx, tap, k, p, kBuf: new Float32Array(k.fftSize), pBuf: new Float32Array(p.fftSize), last: -1 };
    taps.push(t);
    return t;
  };
  // the probe's own context, for media elements outside Web Audio (made the first time one plays)
  let own = null;
  const tapOf = (ctx) => {
    for (const t of taps) if (t.ctx === ctx) return t === own ? null : t;
    if (taps.length >= 8 || (typeof Offline === 'function' && ctx instanceof Offline)) return null;
    try {
      return chain(ctx, ctx.destination);
    } catch (e) {
      return null;
    }
  };
  const destTap = (node, dest) => {
    try {
      if (!(dest instanceof win.AudioDestinationNode) || !node || node.context !== dest.context) return null;
      const t = tapOf(dest.context);
      return t && t.tap !== node ? t : null;
    } catch (e) {
      return null;
    }
  };
  proto.connect = function (dest, ...rest) {
    const t = destTap(this, dest);
    if (!t) return connect.call(this, dest, ...rest);
    connect.call(this, t.tap, ...rest);
    return dest;
  };
  proto.disconnect = function (...args) {
    const t = args.length ? destTap(this, args[0]) : null;
    if (!t) return disconnect.apply(this, args);
    return disconnect.call(this, t.tap, ...args.slice(1));
  };
  // <audio>/<video> outside Web Audio: captured beside the element's own output, never in its place
  const media = mix.media;
  const routed = new WeakSet();
  // elements being captured now (a replay after a capture ended is captured again), and every element counted once
  const seen = new WeakSet();
  const ever = new WeakSet();
  // elements counted in media.refused (the cut fader was refused): one the game routes later leaves the count
  const refusedEls = new WeakSet();
  // the live captures: { ref, g, stream, src, fade, wait, held, done }, the element only through its WeakRef
  const heard = [];
  const Ref = typeof WeakRef === 'function' ? WeakRef : null;
  const Ctx = typeof win.AudioContext === 'function' ? win.AudioContext.__pixelriverOrig || win.AudioContext : null;
  // The cut fader (see above), in the probe's own context: each capture CUT_DELAY frames late, faded over CUT_FADE
  // frames on either side of every run of CUT_SILENCE frames of digital silence (every channel exactly 0); a capture
  // starts silent, so its first audio, the cut where it joins the sound, fades in. It ends when its capture is released.
  const CUT_DELAY = 256;
  const CUT_SILENCE = 32;
  const CUT_FADE = 96;
  const CUT_FADER = `registerProcessor('pixelriver-cut-fader', class extends AudioWorkletProcessor {
  constructor() {
    super();
    this.size = 512;
    this.buf = [new Float32Array(this.size), new Float32Array(this.size)];
    this.gain = new Float32Array(this.size);
    this.n = 0;
    this.zeros = ${CUT_SILENCE};
    this.fadeIn = -1;
    this.ended = false;
    this.port.onmessage = () => { this.ended = true; };
  }
  process(inputs, outputs) {
    if (this.ended) return false;
    const input = inputs[0] || [];
    const output = outputs[0] || [];
    const D = ${CUT_DELAY}, N = ${CUT_SILENCE}, W = ${CUT_FADE}, size = this.size;
    const frames = output.length ? output[0].length : 128;
    for (let i = 0; i < frames; i++) {
      const n = this.n, j = n % size;
      let silent = true;
      for (let c = 0; c < 2; c++) {
        const x = input[c] ? input[c][i] : 0;
        this.buf[c][j] = x;
        if (x !== 0) silent = false;
      }
      if (silent) {
        this.zeros += 1;
        this.gain[j] = 1;
        if (this.zeros === N) {
          // digital silence from frame s on: the W frames before it fade out, to 0 at the last
          const s = n - N + 1;
          for (let k = 1; k <= W && s - k >= 0 && s - k > n - D; k++) {
            const m = (s - k) % size;
            this.gain[m] = Math.min(this.gain[m], (k - 1) / W);
          }
        }
      } else {
        if (this.zeros >= N) this.fadeIn = n;
        this.zeros = 0;
        this.gain[j] = this.fadeIn >= 0 && n - this.fadeIn < W ? (n - this.fadeIn + 1) / W : 1;
      }
      const o = n - D;
      for (let c = 0; c < output.length; c++) output[c][i] = o >= 0 && c < 2 ? this.buf[c][o % size] * this.gain[o % size] : 0;
      this.n = n + 1;
    }
    return true;
  }
});`;
  const FaderNode = typeof win.AudioWorkletNode === 'function' ? win.AudioWorkletNode : null;
  // the fader's module in the probe's own context: { state: 'loading' | 'ready' | 'refused', why, ready }
  let fader = null;
  // the fader refused: no element is heard without it (its cuts would read high), and every element counted heard so
  // far was not measured either (none joined the mix before the module loaded): all of them count as refused
  const refuseAll = (f, why) => {
    f.state = 'refused';
    f.why = why;
    for (const entry of heard.splice(0)) {
      const el = entry.ref.deref();
      release(entry);
      if (el) refusedEls.add(el);
    }
    media.refused = (media.refused || 0) + media.heard;
    media.heard = 0;
    media.refusedWhy = why;
  };
  // an element played after the fader was refused: counted once as not measured
  const refuse = (el) => {
    refusedEls.add(el);
    media.refused = (media.refused || 0) + 1;
    media.refusedWhy = fader.why;
  };
  const loadFader = (ctx) => {
    const f = { state: 'loading', why: null, ready: null };
    fader = f;
    if (!FaderNode || !ctx.audioWorklet || !win.URL || typeof win.Blob !== 'function') {
      refuseAll(f, 'this page has no AudioWorklet (it runs only in a secure context: https, or a page on localhost)');
      return;
    }
    const why = (e) => `the page would not load the probe's audio worklet (${e && e.name ? e.name : 'refused'}): a Content-Security-Policy whose script-src leaves out blob: refuses it`;
    try {
      const url = win.URL.createObjectURL(new win.Blob([CUT_FADER], { type: 'text/javascript' }));
      f.ready = ctx.audioWorklet
        .addModule(url)
        .then(
          () => {
            f.state = 'ready';
          },
          (e) => refuseAll(f, why(e)),
        )
        .finally(() => win.URL.revokeObjectURL(url));
    } catch (e) {
      refuseAll(f, why(e));
    }
  };
  const ownTap = () => {
    if (own || !Ctx || taps.length >= 8) return own;
    try {
      const ctx = new Ctx();
      // the analysers are read through a silent gain to the speakers: the context runs, and adds nothing to the sound
      const mute = ctx.createGain();
      mute.gain.value = 0;
      connect.call(mute, ctx.destination);
      own = chain(ctx, mute);
      if (ctx.state !== 'running') ctx.resume().catch(() => {});
      loadFader(ctx);
    } catch (e) {
      own = null;
    }
    return own;
  };
  const volumeOf = (el) => (el.muted ? 0 : Number.isFinite(el.volume) ? el.volume : 1);
  // a capture's stream joins the probe's context through the cut fader once it has an audio track and the fader's
  // module is loaded; made apart from hear() so that no closure the stream keeps can reach the element
  const attachTo = (entry, ctx) => {
    const attach = () => {
      const el = entry.ref.deref();
      if (entry.src || entry.done || !el || routed.has(el) || !entry.stream.getAudioTracks().length) return;
      if (fader.state === 'loading') {
        if (!entry.held) {
          entry.held = true;
          fader.ready.then(() => {
            entry.held = false;
            attach();
          });
        }
        return;
      }
      if (fader.state !== 'ready') return;
      // (a capture that cannot join, its context gone, is released: the probe never throws into the game's page)
      try {
        entry.src = ctx.createMediaStreamSource(entry.stream);
        entry.fade = new FaderNode(ctx, 'pixelriver-cut-fader', { channelCount: 2, channelCountMode: 'explicit', outputChannelCount: [2] });
        connect.call(entry.src, entry.fade);
        connect.call(entry.fade, entry.g);
      } catch (e) {
        release(entry);
        return;
      }
      if (entry.wait) entry.stream.removeEventListener('addtrack', entry.wait);
      entry.wait = null;
    };
    attach();
    if (!entry.src && !entry.done) {
      entry.wait = attach;
      entry.stream.addEventListener('addtrack', attach);
    }
  };
  // a capture ends: its nodes leave the probe's context (the fader told to stop), its tracks stop, and nothing of the
  // probe's holds the element
  const release = (entry) => {
    entry.done = true;
    if (entry.wait) entry.stream.removeEventListener('addtrack', entry.wait);
    entry.wait = null;
    try {
      if (entry.src) disconnect.call(entry.src);
    } catch (e) {}
    try {
      if (entry.fade) {
        disconnect.call(entry.fade);
        entry.fade.port.postMessage(0);
      }
    } catch (e) {}
    try {
      disconnect.call(entry.g);
    } catch (e) {}
    try {
      for (const track of entry.stream.getTracks()) track.stop();
    } catch (e) {}
  };
  // spent: collected, ended, failed, or emptied (no source, not playing)
  const spent = (el) => !el || el.ended || Boolean(el.error) || (el.paused && (el.networkState === 0 || el.networkState === 3));
  const hear = (el) => {
    if (!el || seen.has(el) || routed.has(el)) return;
    seen.add(el);
    const first = !ever.has(el);
    ever.add(el);
    const t = Ref && typeof el.captureStream === 'function' ? ownTap() : null;
    if (!t) {
      if (first) media.unheard += 1;
      return;
    }
    if (fader.state === 'refused') {
      if (first) refuse(el);
      return;
    }
    try {
      const stream = el.captureStream();
      const g = t.ctx.createGain();
      g.gain.value = volumeOf(el);
      connect.call(g, t.tap);
      // the stream and its source node are kept while the capture lasts (one nothing refers to may be collected, and
      // goes silent); the element is not, so the game can drop it
      const entry = { ref: new Ref(el), g, stream, src: null, fade: null, wait: null, held: false, done: false };
      heard.push(entry);
      if (first) media.heard += 1;
      attachTo(entry, t.ctx);
    } catch (e) {
      if (first) media.unheard += 1;
    }
  };
  // an element the game routes through its own context is in the game's output already: never heard twice
  const route = (el) => {
    if (!el || typeof el !== 'object') return;
    routed.add(el);
    if (refusedEls.has(el)) {
      refusedEls.delete(el);
      media.refused -= 1;
    }
    const at = heard.findIndex((h) => h.ref.deref() === el);
    if (at < 0) return;
    release(heard[at]);
    heard.splice(at, 1);
    media.heard -= 1;
  };
  for (let p = Ctx ? Ctx.prototype : null; p; p = Object.getPrototypeOf(p)) {
    if (!Object.prototype.hasOwnProperty.call(p, 'createMediaElementSource')) continue;
    const make = p.createMediaElementSource;
    p.createMediaElementSource = function (el) {
      const node = make.call(this, el);
      route(el);
      return node;
    };
    break;
  }
  // the same routing through the node's constructor: new MediaElementAudioSourceNode(ctx, { mediaElement })
  const SourceNode = win.MediaElementAudioSourceNode;
  if (typeof SourceNode === 'function' && typeof Proxy === 'function') {
    win.MediaElementAudioSourceNode = new Proxy(SourceNode, {
      construct(target, args, newTarget) {
        const node = Reflect.construct(target, args, newTarget);
        const options = args[1];
        if (options && typeof options === 'object') route(options.mediaElement);
        return node;
      },
    });
  }
  const Media = win.HTMLMediaElement;
  if (Media && typeof Media.prototype.play === 'function') {
    const play = Media.prototype.play;
    Media.prototype.play = function (...args) {
      const r = play.apply(this, args);
      hear(this);
      return r;
    };
  }
  // an autoplay element plays without a play() call
  if (win.document) win.document.addEventListener('playing', (e) => hear(e.target), true);
  const counted = {};
  const open = {};
  const poll = () => {
    const ms = Math.round(win.performance.now() - t0);
    // named sounds started since the last read
    const sfx = win.__gameSfx;
    if (sfx && typeof sfx === 'object') {
      for (const name of Object.keys(sfx).slice(0, 500)) {
        const n = Number(sfx[name]) || 0;
        const was = counted[name] || 0;
        if (n <= was) continue;
        counted[name] = n;
        if (sounds.length < MAX_SOUNDS) sounds.push({ ms, name, n: n - was });
        const c = mix.cues[name] || (mix.cues[name] = { starts: 0, peak: 0, lufs: -Infinity });
        c.starts += n - was;
        open[name] = CUE_POLLS;
      }
    }
    // each capture at its element's volume now; a spent one ends (a replay of its element is captured again)
    for (let i = heard.length - 1; i >= 0; i--) {
      const el = heard[i].ref.deref();
      if (spent(el)) {
        release(heard[i]);
        heard.splice(i, 1);
        if (el) seen.delete(el);
      } else heard[i].g.gain.value = volumeOf(el);
    }
    const live = taps.filter((t) => t.ctx.state === 'running');
    if (live.length) {
      let energy = 0;
      let peak = 0;
      let late = false;
      for (const t of live) {
        t.k.getFloatTimeDomainData(t.kBuf);
        t.p.getFloatTimeDomainData(t.pBuf);
        const n = Math.min(t.kBuf.length, Math.round(BLOCK_S * t.ctx.sampleRate));
        let sum = 0;
        for (let i = t.kBuf.length - n; i < t.kBuf.length; i++) sum += t.kBuf[i] * t.kBuf[i];
        // the analyser hears the channels mixed down to one: a centred sound counts on both speakers (BS.1770 sums them)
        energy += (2 * sum) / n;
        // the samples since this tap's last read (the context's clock), at most what the analyser keeps
        const now = t.ctx.currentTime;
        const since = t.last < 0 ? Math.round((1.5 * POLL_MS * t.ctx.sampleRate) / 1000) : Math.ceil((now - t.last) * t.ctx.sampleRate) + 128;
        t.last = now;
        if (since > t.pBuf.length) late = true;
        const m = Math.min(t.pBuf.length, since);
        for (let i = t.pBuf.length - m; i < t.pBuf.length; i++) peak = Math.max(peak, Math.abs(t.pBuf[i]));
      }
      mix.polls += 1;
      if (late) mix.gaps += 1;
      mix.peak = Math.max(mix.peak, peak);
      const lufs = energy > 0 ? -0.691 + 10 * Math.log10(energy) : -Infinity;
      if (lufs > -70 && mix.blocks.length < MAX_BLOCKS) mix.blocks.push(Math.round(lufs * 100) / 100);
      for (const name of Object.keys(open)) {
        const c = mix.cues[name];
        c.peak = Math.max(c.peak, peak);
        if (lufs > c.lufs) c.lufs = Math.round(lufs * 100) / 100;
      }
    }
    for (const name of Object.keys(open)) {
      open[name] -= 1;
      if (open[name] <= 0) delete open[name];
    }
  };
  win.setInterval(poll, POLL_MS);
}
