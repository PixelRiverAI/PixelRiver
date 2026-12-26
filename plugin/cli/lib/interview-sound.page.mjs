// Standalone because Home sends this function's source into the page. The brief stores one editable
// direction and the writer's own notes, so old sound fields, chat and portable briefs still round-trip.
export function interviewSound() {
  'use strict';
  const styles = [
    ['Arcade', 'bright chiptune runs', 'var(--link)'],
    ['Chill', 'mellow electric piano', 'var(--acc)'],
    ['Dream', 'floating bells and airy chords', 'var(--tgt)'],
    ['Epic', 'soaring brass and deep drums', 'var(--edt)'],
    ['Pulse', 'driving synth bass and beats', 'var(--rej-edge)'],
    ['Folk', 'sunny fingerpicked strings', 'var(--acc)'],
    ['Rock', 'crunchy guitar riffs and drums', 'var(--rej)'],
    ['Jazz', 'swinging keys and walking bass', 'var(--gold)'],
    ['Haunt', 'eerie chimes and low drones', 'var(--stream-b)'],
    ['Tropic', 'bouncing marimba and hand drums', 'var(--info)'],
    ['Space', 'rising glassy synth arpeggios', 'var(--accent-text)'],
    ['Other', '', 'var(--muted)'],
  ].map(([label, description, colour]) => ({ label, description, colour }));
  const direction = (style) => style.description ? style.label + ' · ' + style.description : '';
  // A sentence of its own, so what is typed after it reads as the next one. Older briefs have no period.
  const compose = (style, details) => !style.description ? details : direction(style) + '.' + (details ? '\n' + details : ' ');
  function read(text) {
    const preset = styles.find((s) => s.description && text.startsWith(direction(s)));
    if (!preset) return { label: 'Other', details: text };
    const details = text.slice(direction(preset).length).replace(/^\.?(?:\n|[ \t]+)?/, '');
    return { label: preset.label, details };
  }
  function choose(label, text, limit) {
    const style = styles.find((s) => s.label === label);
    if (!style) return null;
    const value = compose(style, read(text).details);
    return value.trim().length <= limit ? value : null;
  }

  // Short, local examples. Render each voice into a single clip so the playhead, peaks and audio
  // all use the same samples. Notes are MIDI pitches, with lengths and offsets in seconds.
  const rate = 22050;
  const voices = {
    chip: [0.004, 0.03, 1.2], keys: [0.009, 0.20, 2.5], bell: [0.005, 0.28, 3],
    air: [0.22, 0.45, 0.35], brass: [0.08, 0.16, 0.55], bass: [0.008, 0.08, 1.5],
    kick: [0.002, 0.09, 15], string: [0.002, 0.085, 3.1], amp: [0.008, 0.04, 1.25],
    wood: [0.003, 0.05, 7], glass: [0.025, 0.22, 1.4], drone: [0.14, 0.37, 0.2],
  };
  function render(label) {
    const { sin, exp, abs } = Math;
    const mix = new Float32Array(rate * 2.6);
    function note(voice, key, offset, length, gain = 1) {
      const [attack, release, decay] = voices[voice];
      const start = Math.floor(offset * rate);
      const count = Math.min(Math.floor(length * rate), mix.length - start);
      const omega = 2 * Math.PI * 440 * 2 ** ((key - 69) / 12);
      for (let i = 0; i < count; i++) {
        const t = i / rate, p = omega * t;
        let wave;
        switch (voice) {
          case 'chip': wave = sin(p) + 0.34 * sin(3 * p) + 0.2 * sin(5 * p); break;
          case 'keys': wave = sin(p + 0.7 * exp(-7 * t) * sin(2 * p)); break;
          case 'bell': wave = sin(p) + 0.36 * exp(-5 * t) * sin(2.71 * p) + 0.12 * sin(4.01 * p); break;
          case 'air': wave = 0.5 * (sin(p) + sin(1.005 * p)); break;
          case 'brass': wave = sin(p) + 0.51 * sin(2 * p) + 0.36 * sin(3.004 * p) + 0.14 * sin(4 * p); break;
          case 'bass': wave = sin(p) + 0.38 * sin(2 * p) + 0.18 * sin(3 * p); break;
          case 'kick': wave = sin(p + 23 * (1 - exp(-38 * t))); break;
          case 'string': wave = sin(p) + 0.42 * sin(2.001 * p) + 0.33 * exp(-6 * t) * sin(4.004 * p); break;
          case 'amp': {
            const drive = 2.4 * (sin(p) + 0.5 * sin(2.006 * p) + 0.42 * sin(3 * p));
            wave = drive / (0.7 + abs(drive));
            break;
          }
          case 'wood': wave = sin(p) + 0.54 * exp(-16 * t) * sin(3.99 * p); break;
          case 'glass': wave = sin(p + 0.88 * sin(3 * p)) + 0.4 * sin(1.007 * p); break;
          case 'drone': wave = 0.5 * (sin(p) + sin(0.982 * p)) + 0.23 * sin(2.06 * p); break;
        }
        const envelope = Math.min(1, t / attack, (count - i - 1) / (rate * release));
        mix[start + i] += wave * gain * envelope * exp(-decay * t);
      }
    }
    switch (label) {
      case 'Arcade':
        [72,76,79,84,83,79,76,79,81,77,79,76,72].forEach((n,i) => note('chip', n, i * 0.166, i === 12 ? 0.47 : 0.135));
        [48,55,47,55,41,43,48].forEach((n,i) => note('bass', n, i * 0.332, 0.3, 0.94));
        break;
      case 'Chill':
        [[41,57,60,64],[43,59,62,69],[36,55,59,64]].forEach((chord,beat) => {
          chord.forEach((n,i) => note('keys', n, 0.79 * beat + i * 0.024, 1.04, i === 0 ? 1.3 : 0.69));
        });
        note('keys', 67, 0.56, 0.57, 0.66);
        note('keys', 71, 1.38, 0.47, 0.66);
        break;
      case 'Dream':
        for (const n of [50,57,64,66]) note('air', n, 0, 2.6, 0.31);
        [74,81,86,88,85,81,78].forEach((n,i) => note('bell', n, i * 0.294, 1.42));
        break;
      case 'Epic':
        [[38,50,57,65],[34,53,58,69],[36,55,60,67],[38,57,62,74]].forEach((chord,i) => {
          const at = [0,0.62,0.93,1.37][i];
          note('kick', 33, at, 0.34, 2.5);
          for (const n of chord) note('brass', n, at, [0.59,0.32,0.41,1.21][i]);
        });
        break;
      case 'Pulse':
        for (let i = 0; i < 5; i++) note('kick', 36, i * 0.5, 0.32, 1.6);
        [40,52,40,47,36,48,38,50,40].forEach((n,i) => {
          note('bass', n, 0.11 + i * 0.25, 0.21);
          if (i % 2) note('keys', n + 19, 0.11 + i * 0.25, 0.32, 0.75);
        });
        break;
      case 'Folk':
        [[43,59,62,67],[50,57,62,66],[48,55,60,64],[43,59,62,67]].forEach((chord,beat) => {
          chord.forEach((n,i) => note('string', n, 0.575 * beat + i * 0.103, 0.67, i === 0 ? 1.2 : 0.76));
          if (beat < 3) note('string', chord[2], 0.575 * beat + 0.438, 0.35, 0.54);
        });
        break;
      case 'Rock': {
        const beats = [0,0.29,0.435,0.87,1.16,1.595,1.885,2.6];
        [40,40,43,40,45,43,40].forEach((n,i) => {
          const length = beats[i + 1] - beats[i] - 0.032;
          note('amp', n, beats[i], length, 1.1);
          note('amp', n + 7, beats[i] + 0.008, length, 0.82);
          note('amp', n + 12, beats[i] + 0.012, length, 0.58);
          if (i % 2 === 0) note('kick', 33, beats[i], 0.27, 1.15);
        });
        break;
      }
      case 'Jazz':
        [38,41,43,47,48,43].forEach((n,i) => note('bass', n, i * 0.425, 0.391, 0.91));
        [[53,60,64],[53,59,64],[52,59,62,67]].forEach((chord,i) => {
          for (const n of chord) note('keys', n, i * 0.85 + 0.28, i === 2 ? 0.6 : 0.294, 0.63);
        });
        [69,72,71,67,64].forEach((n,i) => note('keys', n, [0,0.705,0.85,1.555,1.7][i], 0.334, 0.8));
        break;
      case 'Haunt':
        note('drone', 37, 0, 2.6, 1.05);
        note('drone', 44, 0.24, 2.36, 0.66);
        [73,74,68].forEach((n,i) => {
          note('bell', n, i * 0.727, 1.07, 0.66);
          note('bell', n, i * 0.727 + 0.294, 0.99, 0.22);
        });
        break;
      case 'Tropic':
        [67,72,76,74,72,69,72,76,79,76].forEach((n,i) => {
          note('wood', n, [0,0.28,0.42,0.84,1.12,1.26,1.54,1.82,2.1,2.24][i], 0.43);
        });
        for (let i = 0; i < 4; i++) {
          note('wood', 43, i * 0.56 + 0.05, 0.44, 0.78);
          note('kick', 48, i * 0.56 + 0.25, 0.22, 0.75);
          note('wood', 55, i * 0.56 + 0.41, 0.18, 0.57);
        }
        break;
      case 'Space':
        for (const n of [45,52,59]) note('air', n, 0, 2.6, 0.57);
        for (let i = 0; i < 16; i++) {
          const n = [57,64,71,76,78,83,81,88][i % 8];
          note('glass', n, i * 0.13, 0.43, 0.63);
          note('glass', n - 12, i * 0.13 + 0.195, 0.45, 0.22);
        }
        break;
      default: throw new RangeError('This sound has no preview.');
    }
    let peak = 0, energy = 0;
    for (const v of mix) { peak = Math.max(peak, abs(v)); energy += v * v; }
    const gain = Math.min(0.73 / peak, 0.16 / Math.sqrt(energy / mix.length));
    return mix.map((v) => v * gain);
  }

  function mount({ h, ic, sv }, field) {
    const grid = h('div', { class: 'gb-cues', role: 'group', 'aria-label': 'Sound styles' });
    const message = h('small', { role: 'status', hidden: true });
    const element = h('div', { class: 'gb-sounds' }, grid, message);
    let audio, active, custom = false;
    function say(text) {
      message.hidden = !text;
      message.textContent = text;
    }
    function stop() {
      if (!active) return;
      const { source, card } = active;
      active = null;
      if (source) {
        source.onended = null;
        source.stop();
        source.disconnect();
      }
      card.playing(false);
    }
    // A delayed resume or ended event must not play over (or stop) a more recent choice.
    async function audition(card) {
      const same = active?.card === card;
      stop();
      say('');
      if (same) return;
      const session = { card, source: null };
      active = session;
      card.playing(true);
      try {
        if (!audio || audio.state === 'closed') audio = new AudioContext();
        await audio.resume();
        if (active !== session) return;
        const pcm = card.prepare();
        const buffer = audio.createBuffer(1, pcm.length, rate);
        buffer.copyToChannel(pcm, 0);
        const source = audio.createBufferSource();
        source.buffer = buffer;
        source.connect(audio.destination);
        source.onended = () => { if (active === session) stop(); };
        source.start();
        session.source = source;
      } catch {
        if (active !== session) return;
        stop();
        say('Preview unavailable. You can still choose this style.');
      }
    }
    function select(style) {
      stop();
      const value = choose(style.label, field.value, field.maxLength);
      if (value === null) {
        const over = compose(style, read(field.value).details).length - field.maxLength;
        say('Shorten your details by ' + over + (over === 1 ? ' character' : ' characters') + ' to choose ' + style.label + '.');
        return;
      }
      say('');
      custom = !style.description;
      if (value !== field.value) {
        field.value = value;
        field.dispatchEvent(new Event('input', { bubbles: true }));
      }
      sync();
      if (custom) field.focus();
    }
    function sync() {
      const { label } = read(field.value);
      for (const card of cards) {
        const match = card.label === label && Boolean(field.value || custom);
        card.pick.setAttribute('aria-pressed', String(match));
      }
    }
    function makeCard(style) {
      const { label, description, colour } = style;
      const pick = h('button', {
        class: 'gb-cue-pick', type: 'button', 'aria-label': 'Choose ' + label,
        title: description || 'Write your own sound direction', on: { click: () => select(style) },
      }, !description && ic('pen', 20), h('span', null, label, ic('check-circle', 14)));
      const tile = h('div', { class: 'gb-cue' });
      tile.style.setProperty('--cue', colour);
      grid.append(tile);
      if (!description) {
        tile.append(pick);
        return { label, pick };
      }
      const symbol = h('span');
      const wave = sv('svg', { 'aria-hidden': 'true', viewBox: '0 0 80 28', preserveAspectRatio: 'none' });
      const preview = h('button', {
        type: 'button', class: 'gb-cue-play', on: { click: () => audition(card) },
      }, symbol, wave);
      tile.append(preview, pick);
      function playing(on) {
        const title = (on ? 'Stop ' : 'Play ') + label + ' preview';
        symbol.replaceChildren(ic(on ? 'stop' : 'play', 16));
        preview.title = title;
        preview.setAttribute('aria-label', title);
        preview.classList.toggle('playing', on);
      }
      let pcm;
      function prepare() {
        if (pcm) return pcm;
        pcm = render(label);
        for (let i = 0; i < 20; i++) {
          let peak = 0;
          const end = Math.floor((i + 1) * pcm.length / 20);
          for (let j = Math.floor(i * pcm.length / 20); j < end; j++) peak = Math.max(peak, Math.abs(pcm[j]));
          const size = Math.max(2, peak * 38);
          wave.append(sv('rect', { x: 4 * i, y: (28 - size) / 2, width: 2.6, height: size, rx: 1, fill: 'currentColor' }));
        }
        return pcm;
      }
      const card = { label, pick, prepare, playing };
      playing(false);
      return card;
    }
    const cards = styles.map(makeCard);
    // Prepare one small waveform per idle turn. A click can always synthesize immediately.
    const idle = window.requestIdleCallback?.bind(window) || ((fn) => setTimeout(fn, 0));
    for (const card of cards) if (card.prepare) idle(card.prepare);
    field.addEventListener('input', () => { say(''); sync(); });
    window.addEventListener('blur', stop);
    window.addEventListener('pagehide', stop);
    document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });
    sync();
    return { element, sync, stop };
  }
  return { mount, render, styles, choose, read };
}

export const gameSound = interviewSound().mount;

export const SOUND_CSS = `
.gb-sounds{container:gb-sounds / inline-size}
.gb-cues{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:10px}
.gb-cue{display:flex;flex-direction:column;min-width:0;border:1px solid var(--line);border-radius:var(--r-lg);background:linear-gradient(color-mix(in srgb,var(--cue) 10%,transparent),transparent),var(--surface-1)}
.gb-cue:has([aria-pressed=true]){border-color:var(--accent-line);box-shadow:inset 0 0 0 1px var(--accent-line);background-color:var(--accent-soft)}
.gb-cue button{display:flex;justify-content:center;align-items:center;gap:6px;min-width:0;padding:6px 8px;color:var(--text);border:0;border-radius:inherit;background:transparent;cursor:pointer;font:600 var(--fs-ui)/1.25 var(--font-ui)}
.gb-cue button:hover{background:var(--accent-soft)}
.gb-cue .gb-cue-play{position:relative;min-height:56px;padding:10px;border-radius:var(--r-lg) var(--r-lg) 0 0;color:color-mix(in srgb,var(--cue) 78%,var(--text))}
.gb-cue-play>span{display:grid;place-items:center;border-radius:50%;width:24px;height:24px;background:var(--surface-1);flex:none}
.gb-cue-play>svg{width:100%;height:28px;min-width:0}
.gb-cue-play.playing{background:var(--accent-soft)}
.gb-cue-play.playing>span{background:var(--accent);color:var(--accent-ink)}
@media(prefers-reduced-motion:no-preference){
  .gb-cue-play.playing::after{content:'';position:absolute;bottom:0;inset-inline:0;height:2px;background:currentColor;transform-origin:left;animation:gb-audition 2.6s linear}
  @keyframes gb-audition{from{transform:scaleX(0)}}
}
.gb-cue-pick{flex:1;min-height:40px;flex-direction:column}
.gb-cue .gb-cue-play+.gb-cue-pick{border-top:1px solid var(--line);border-radius:0 0 var(--r-lg) var(--r-lg)}
.gb-cue-pick span{display:flex;align-items:center;justify-content:center;gap:4px}
.gb-cue-pick span svg{display:none;color:var(--accent-text)}
.gb-cue-pick[aria-pressed=true] span svg{display:block}
.gb-sounds small{margin-top:8px}
@container gb-sounds (max-width:645px){.gb-cues{gap:6px}.gb-cue button{padding:6px}.gb-cue .gb-cue-play{min-height:44px;gap:4px}}
@container gb-sounds (max-width:540px){.gb-cues{grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}}
@container gb-sounds (max-width:306px){.gb-cues{grid-template-columns:repeat(2,minmax(0,1fr))}}
`;
