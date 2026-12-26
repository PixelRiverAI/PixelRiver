import type { API, Field, Frame, Game, Hit, InspectionView, Movement } from './player-sdk/types.mts';
import type { Brush } from './player-sdk/canvas.mts';
import type { LevelLayer } from './player-sdk/level.mts';
import { box, clamp, halo, oval, poly, tau } from './player-sdk/canvas.mts';
import { clipFrame } from './player-sdk/clips.mts';
import { createSounds } from './player-sdk/sound.mts';
import { alongWay, readWay } from './player-sdk/ways.mts';
import { guide, newLevel, settings } from './objects.mts';
import { badgeURL, styleText } from './presentation.mts';

type Spot = { x: number; y: number };
type View = Spot & { w: number; h: number };
const ink = '#241a3c', night = '#1f3a4d';
const solid = 'TSW', high = 'T'; // Trees, stones and ponds stop a walk. Only trees stop a leap.
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Pim catches fallen stars until his wish is granted. All places are in squares of the level. */
export default function create(api: API): Game {
  const things = new Map(structuredClone(settings).map(o => [o.id, o]));
  const level = newLevel();
  // Read a setting where it is used, and every change counts at once. The run goes on.
  function field(path: string): Field {
    const [id, key] = path.split('/');
    const found = things.get(id)?.fields[key];
    if (!found) throw Error('Unknown setting ' + path);
    return found;
  }
  const num = (path: string) => Number(field(path).value);
  const text = (path: string) => String(field(path).value);

  // Progress. snapshot() saves this and nothing else, never a setting.
  const start = (): Spot => ({ x: num('hero/x') + .5, y: num('hero/y') + .5 });
  const fresh = () => ({ collected: 0, hero: start(), flown: 0, back: {} as Record<string, number> });
  let run = fresh();
  const granted = () => run.collected >= num('finish/goal');

  // What is lost with a pause does not matter.
  let heading: Spot = { x: 1, y: 0 }, walked = 0, safe = 0, clock = 0;
  let target: Spot | undefined, look: InspectionView | null = null;
  let leaping: { from: Spot; to: Spot; time: number; seconds: number } | undefined;
  let shine: (Spot & { age: number }) | undefined;
  // Seconds of play since a second screen last asked for levelMenu(). It starts a second short of 3, so no letter
  // flashes up before the first question can come.
  let unasked = 2;
  // Seconds of play the app has kept the menu for itself, below 0 while it does not. An app that hands the menu back
  // leaves levelMenuVisible on for a moment at each question (0.75 s at most), which must not make the letters blink.
  let kept = -1;
  function halt() { target = leaping = shine = undefined; safe = 0; }

  // ---------------------------------------------------------------- the level

  const seen = (layer?: LevelLayer) => !!layer && layer.enabled && layer.visible;
  const stars = () => level.sprites.filter(s => s.enabled && seen(level.layers.find(l => l.id === s.layer)));
  const waiting = () => stars().filter(s => !(run.back[s.id] > 0));
  const middle = ({ x, y }: Spot): Spot => ({ x: x + .5, y: y + .5 });
  const apart = (a: Spot, b: Spot) => Math.hypot(a.x - b.x, a.y - b.y);

  // Near the edge, but never off the level.
  const inside = ({ x, y }: Spot): Spot => ({ x: clamp(x, .3, level.width - .3), y: clamp(y, .3, level.height - .3) });
  function blocked({ x, y }: Spot, codes = solid) {
    if (x < .3 || y < .3 || x > level.width - .3 || y > level.height - .3) return true;
    // A layer that passes at a speed of its own is scenery.
    return level.layers.some(layer => seen(layer) && layer.scroll === 100 && [-.3, .3].some(dx => [-.3, .3].some(dy =>
      codes.includes(level.tile(layer.id, Math.floor(x + dx), Math.floor(y + dy))))));
  }
  /** The closest place to stand. A player can point at a tree as well. */
  function room(spot: Spot): Spot {
    const near = inside(spot);
    if (!blocked(near)) return near;
    const squares = Array.from({ length: level.width * level.height }, (_, i) =>
      middle({ x: i % level.width, y: Math.floor(i / level.width) }));
    return squares.filter(each => !blocked(each)).sort((a, b) => apart(a, near) - apart(b, near))[0] ?? near;
  }
  function moth(flown = run.flown): Spot {
    const [x, y] = alongWay(readWay(text('moth/way')), flown);
    return { x: num('moth/x') + .5 + x, y: num('moth/y') + .5 + y };
  }

  // ---------------------------------------------------------------- the rules

  function walk(dt: number) {
    const { hero } = run, { x: across, y: down } = api.input;
    let go: Spot = { x: across, y: down };
    if (across || down) target = undefined;
    else if (target) go = { x: target.x - hero.x, y: target.y - hero.y };
    const far = Math.hypot(go.x, go.y);
    if (far < .06) { target = undefined; walked = 0; return; }
    heading = { x: go.x / far, y: go.y / far };
    const step = Math.min(target ? far : 1, num('hero/speed') * dt * (target ? 1 : Math.min(1, far)));
    // Somebody who stands in the way of a new tree can still walk out of it.
    const free = (spot: Spot) => !blocked(spot) || blocked(hero);
    const { x, y } = hero, to = inside({ x: x + heading.x * step, y: y + heading.y * step });
    if (free({ x: to.x, y })) hero.x = to.x;
    if (free({ x: hero.x, y: to.y })) hero.y = to.y;
    const moved = Math.hypot(hero.x - x, hero.y - y);
    walked += dt;
    // A finger has no button for a leap, so a tapped way over a pond leaps by itself.
    if (target && moved < step * .2 && !leap()) target = undefined;
  }

  // A leap ends on the last free spot of its way, so nobody lands in a pond.
  function leap() {
    const { hero } = run;
    let most = num('hero/leap');
    const star = waiting().map(middle).sort((a, b) => apart(a, hero) - apart(b, hero))[0];
    if (star && !target && !api.input.x && !api.input.y && apart(star, hero) <= most) {
      most = apart(star, hero);
      if (most > .1) heading = { x: (star.x - hero.x) / most, y: (star.y - hero.y) / most };
    }
    let to: Spot | undefined;
    for (let d = .25; d <= most + .01; d += .25) {
      const spot = { x: hero.x + heading.x * d, y: hero.y + heading.y * d };
      if (blocked(spot, high)) break;
      if (!blocked(spot)) to = spot;
    }
    if (!to || apart(to, hero) < .5) return false;
    leaping = { from: { ...hero }, to, time: 0, seconds: .2 + apart(to, hero) * .08 };
    return true;
  }

  function play(dt: number) {
    if (leaping) {
      const { from, to, seconds } = leaping;
      const part = Math.min(1, (leaping.time += dt) / seconds);
      run.hero = { x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part };
      if (part === 1) leaping = undefined;
    } else if (!api.input.pressed('primary') || !leap()) walk(dt);

    for (const id of Object.keys(run.back)) if ((run.back[id] -= dt) <= 0) delete run.back[id];
    for (const star of waiting()) if (apart(middle(star), run.hero) < .7) {
      run.back[star.id] = num('finish/again');
      run.collected++;
      shine = { ...middle(star), age: 0 };
      say(granted() ? 'granted' : 'caught');
      if (granted()) halt();
      api.changed();
      return;
    }

    run.flown += num('moth/speed') * dt;
    safe = Math.max(0, safe - dt);
    const touch = text('finish/touch');
    if (touch === 'nothing' || leaping || safe || apart(moth(), run.hero) > .7) return;
    if (touch === 'star') run.collected = Math.max(0, run.collected - 1);
    else { halt(); run.hero = start(); }
    safe = 2;
    api.changed();
  }

  function again() { run = fresh(); halt(); draw(); api.changed(); }

  // ---------------------------------------------------------------- sounds

  // Drawn without the output of the game, so that an editor hears them while it is muted.
  const tunes = new Map([['caught', [880, 1320]], ['granted', [523, 659, 784, 1047]]]);
  function compose(notes: number[]) {
    const offline = new OfflineAudioContext(1, 48000 * (notes.length * .09 + .4), 48000);
    notes.forEach((pitch, i) => {
      const note = offline.createOscillator(), gain = offline.createGain(), at = i * .09;
      note.type = 'triangle';
      note.frequency.value = pitch;
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(.4, at + .01);
      gain.gain.exponentialRampToValueAtTime(.001, at + .38);
      note.connect(gain).connect(offline.destination);
      note.start(at);
    });
    return offline.startRendering();
  }
  const sounds = createSounds(api), own = new Map<string, AudioBuffer>();
  for (const [id, notes] of tunes) void compose(notes).then(buffer => own.set(id, buffer));
  function say(id: string) {
    sounds.play({ url: text(id + '/file'), buffer: own.get(id), loudness: num(id + '/loudness'),
      pitch: num(id + '/pitch'), start: num(id + '/start'), end: num(id + '/end') });
  }

  // ---------------------------------------------------------------- pictures

  const pictures = new Map<string, HTMLImageElement>();
  /** The art a player chose, as soon as it is there. Until then, and without any, the game draws its own. */
  function picture(path: string) {
    if (!path) return;
    let image = pictures.get(path);
    if (!image) {
      image = new Image();
      image.onload = () => draw();
      image.src = path;
      pictures.set(path, image);
    }
    return image.complete && image.naturalWidth ? image : undefined;
  }

  // Everything below draws around 0,0 with a square of the level as the unit.
  function drawHero(c: Brush, seconds: number, lift = 0) {
    const frames = num('hero/walkFrames');
    const frame = clipFrame(seconds, { frames, speed: num('hero/walkSpeed'), loop: loop(text('hero/walkLoop')), hold: text('hero/walkHold') });
    const side = heading.x < -.1 ? -1 : 1, strip = picture(text('hero/walk'));
    oval(c, 0, .42, .32 - lift * .1, .1, '#0f1c2e80');
    c.save();
    c.translate(0, -lift);
    c.scale(side, 1);
    if (strip) {
      const size = strip.naturalHeight;
      const at = Math.min(frame, Math.floor(strip.naturalWidth / size) - 1);
      c.drawImage(strip, Math.max(0, at) * size, 0, size, size, -.6, -.75, 1.2, 1.2);
    } else {
      const swing = seconds ? Math.sin(tau * frame / frames) * .11 : 0;
      oval(c, -.13 + swing, .39, .11, .07, ink);
      oval(c, .13 - swing, .39, .11, .07, ink);
      halo(c, .42, .06, .55, '#ffd98a', .5);
      poly(c, [[.2, -.02], [.42, -.1]], ink, .05);
      box(c, .34, -.1, .16, .22, .05, '#ffe9a8');
      const coat = text('hero/color');
      poly(c, [[-.2, -.24], [-.34, -.6], [.16, -.34]], coat);
      box(c, -.31, -.36, .62, .74, .28, coat);
      oval(c, .06, -.08, .22, .19, '#ffe6cf');
      oval(c, .02, -.08, .032, .055, ink);
      oval(c, .17, -.08, .032, .055, ink);
    }
    c.restore();
  }
  function drawMoth(c: Brush, seconds: number) {
    const flap = .72 + Math.sin(seconds * 14) * .28, wings = text('moth/color');
    oval(c, 0, .5, .26, .07, '#0f1c2e66');
    for (const side of [-1, 1]) {
      c.save();
      c.scale(side * flap, 1);
      oval(c, .3, -.12, .3, .22, wings, -.5);
      oval(c, .24, .16, .2, .15, wings, .5);
      oval(c, .34, -.14, .09, .09, '#ffffff66');
      c.restore();
    }
    oval(c, 0, 0, .1, .27, ink);
    oval(c, -.05, -.16, .035, .045, '#ffe08a');
    oval(c, .05, -.16, .035, .045, '#ffe08a');
  }
  function drawStar(c: Brush, seconds: number) {
    const image = picture(text('star/image')), light = text('star/color');
    halo(c, 0, 0, .85, light, .4);
    c.save();
    c.translate(0, Math.sin(seconds * 2.4) * .04);
    if (image) {
      const scale = .9 / Math.max(image.naturalWidth, image.naturalHeight);
      c.drawImage(image, -image.naturalWidth * scale / 2, -image.naturalHeight * scale / 2, image.naturalWidth * scale, image.naturalHeight * scale);
    } else {
      const points = (size: number, y: number) => Array.from({ length: 10 }, (_, i) =>
        [Math.sin(tau * i / 10) * size * (i % 2 ? .5 : 1), y - Math.cos(tau * i / 10) * size * (i % 2 ? .5 : 1)]);
      poly(c, points(.42, .05), '#b5652f');
      poly(c, points(.42, 0), light);
      oval(c, -.09, 0, .035, .055, ink);
      oval(c, .09, 0, .035, .055, ink);
    }
    c.restore();
  }
  /** One square. `near` says whether the square beside it is of the same kind, so that a pond has round corners. */
  function drawTile(c: Brush, code: string, near: (dx: number, dy: number) => boolean) {
    const patch = (color: string) => {
      const corner = (dx: number, dy: number) => near(dx, 0) || near(0, dy) ? 0 : .4;
      c.fillStyle = color;
      c.beginPath();
      c.roundRect(-.5, -.5, 1.01, 1.01, [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)]);
      c.fill();
    };
    if (code === 'P') patch('#7a74a6');
    if (code === 'W') {
      patch('#4e8fcb');
      if (!near(0, -1)) box(c, -.4, -.5, .8, .1, .05, '#a9dcf5');
      oval(c, .1, .12, .18, .035, '#8cc4ec');
    }
    if (code === 'F') for (const [x, y, color] of [[-.25, .1, '#f2a6c0'], [.2, -.16, '#ffe6a0'], [.12, .28, '#f2a6c0']] as const) {
      poly(c, [[x, y], [x, y + .16]], '#3f7a5e', .05);
      oval(c, x, y, .1, .09, color);
      oval(c, x, y, .035, .035, '#fff6d8');
    }
    if (code === 'T') {
      oval(c, 0, .42, .42, .12, '#0f1c2e66');
      box(c, -.08, .1, .16, .34, .05, '#6b4a4a');
      oval(c, 0, -.1, .47, .44, '#24594f');
      oval(c, -.03, -.17, .4, .34, '#2f7a6b');
      oval(c, -.14, -.28, .14, .1, '#58a88d');
    }
    if (code === 'S') {
      oval(c, 0, .32, .42, .12, '#0f1c2e66');
      box(c, -.4, -.22, .8, .56, .24, '#7d79a3');
      box(c, -.4, -.26, .8, .46, .22, '#a9a6c9');
      oval(c, -.14, -.12, .13, .06, '#cfcde4');
    }
  }

  /** Paint one part of the level over the whole canvas. At rest everybody stands at his start place. */
  function paint(c: Brush, view: View, { layer, without = [], rest = false }: { layer?: string; without?: readonly string[]; rest?: boolean }) {
    const time = rest ? 0 : clock, at = (spot: Spot, art: () => void) => { c.save(); c.translate(spot.x, spot.y); art(); c.restore(); };
    if (!layer) {
      c.fillStyle = '#10182e';
      c.fillRect(view.x, view.y, view.w, view.h);
      box(c, 0, 0, level.width, level.height, 0, night);
      for (let x = Math.max(0, Math.floor(view.x)); x < Math.min(level.width, view.x + view.w); x++) {
        const y = x * 5 % 7 + .6;
        for (const row of [y, y + 7]) poly(c, [[x + .2, row - .1], [x + .3, row], [x + .42, row - .16]], '#2f5563', .04);
      }
    }
    for (const each of level.layers) {
      if (layer ? each.id !== layer : !seen(each)) continue;
      c.save();
      c.globalAlpha = 1 - each.seeThrough / 100;
      // Below 100 per cent the squares lag behind the camera. The stars stay where they can be caught.
      const lag = rest ? 0 : 1 - each.scroll / 100, left = view.x * (1 - lag), top = view.y * (1 - lag);
      c.translate(view.x * lag, view.y * lag);
      for (let y = Math.max(0, Math.floor(top)); y < Math.min(level.height, top + view.h); y++)
        for (let x = Math.max(0, Math.floor(left)); x < Math.min(level.width, left + view.w); x++) {
          const code = each.rows[y][x];
          if (code !== '.') at(middle({ x, y }), () => drawTile(c, code, (dx, dy) => each.rows[y + dy]?.[x + dx] === code));
        }
      c.translate(-view.x * lag, -view.y * lag);
      for (const star of level.sprites)
        if (star.enabled && star.layer === each.id && !without.includes(star.id) && (rest || !(run.back[star.id] > 0)))
          at(middle(star), () => drawStar(c, time + star.x));
      c.restore();
    }
    if (layer) return;
    if (!without.includes('moth')) at(moth(rest ? 0 : run.flown), () => drawMoth(c, time));
    if (rest) { if (!without.includes('hero')) at(start(), () => drawHero(c, 0)); return; }
    const lift = leaping ? Math.sin(Math.PI * leaping.time / leaping.seconds) * .8 : 0;
    if (!safe || clock % .3 < .2) at(run.hero, () => drawHero(c, walked, lift));
    if (shine) { c.globalAlpha = 1 - shine.age; halo(c, shine.x, shine.y, .6 + shine.age * 1.4, '#fff3bd', .9); c.globalAlpha = 1; }
  }

  // ---------------------------------------------------------------- the screen

  const style = document.createElement('style');
  style.textContent = styleText;
  document.head.append(style);
  const canvas = document.createElement('canvas');
  canvas.ariaLabel = 'A meadow at night. Pim walks to the place you tap.';
  const brush = canvas.getContext('2d');
  if (!brush) throw Error('No canvas');
  const c = brush;
  const progress = document.createElement('output');
  const hint = document.createElement('div');
  const button = (name: string, act: () => void) => {
    const made = document.createElement('button');
    made.textContent = name;
    made.onclick = act;
    return made;
  };
  const credits = button('Credits', toggleCredits);
  credits.className = 'credits';
  const badge = document.createElement('img');
  badge.className = 'badge';
  badge.alt = 'Made with PixelRiver';
  badge.src = badgeURL;
  badge.hidden = true;
  // The game's own editor. A pointer or a controller proposes one edit. Only apply() changes the goal.
  const editor = document.createElement('section');
  editor.ariaLabel = 'Wish editor';
  editor.hidden = true;
  const count = document.createElement('output');
  const less = button('−', () => adjust(-1)), more = button('+', () => adjust(1));
  less.ariaLabel = 'Fewer stars';
  more.ariaLabel = 'More stars';
  editor.append(less, count, more);
  api.root.append(canvas, progress, hint, credits, badge, editor);
  api.input.use('actions');

  function adjust(delta: number) {
    const { value, min = 0, max = 0 } = field('finish/goal'), goal = Number(value) + delta;
    if (goal >= min && goal <= max) api.propose('finish', { goal });
  }
  function toggleCredits() {
    badge.hidden = !badge.hidden;
    credits.textContent = badge.hidden ? 'Credits' : 'Close';
  }

  /** What the player sees, or what somebody looks at in the editor. */
  function view(inspected = look): View {
    const { width, height } = api.frame;
    const size = Math.max(Math.min(width, height) / 7.5, width / level.width, height / level.height) * (inspected?.zoom ?? 1);
    const w = Math.max(1, width) / size, h = Math.max(1, height) / size;
    if (inspected) return { x: inspected.x - w / 2, y: inspected.y - h / 2, w, h };
    return { x: clamp(run.hero.x - w / 2, 0, level.width - w), y: clamp(run.hero.y - h / 2, 0, level.height - h), w, h };
  }
  function resize({ width, height, quality }: Frame) {
    canvas.width = Math.max(1, Math.round(width * quality.renderDpr));
    canvas.height = Math.max(1, Math.round(height * quality.renderDpr));
    draw();
  }
  function stretch(to: Brush, { x, y, w, h }: View) {
    const across = to.canvas.width / w, down = to.canvas.height / h;
    to.setTransform(across, 0, 0, down, -x * across, -y * down);
    to.lineCap = 'round';
  }
  /** Whether the letters of the buttons (A, B) belong on this screen. A player app with a second screen explains the
   * buttons there and asks for levelMenu() again and again: no letters. With one screen nobody asks, and an app that
   * keeps the menu leaves levelMenuVisible on. Then these letters are all there is. */
  const lettersHere = () => unasked >= 3 || kept >= .8;
  function draw() {
    const part = view();
    stretch(c, part);
    paint(c, part, {});
    const goal = num('finish/goal'), { min, max } = field('finish/goal');
    progress.textContent = !editor.hidden ? 'Set your goal' : granted() ? 'Wish granted!' : run.collected + ' / ' + goal;
    count.textContent = goal + ' stars';
    less.disabled = goal === min;
    more.disabled = goal === max;
    const touch = api.input.source === 'touch';
    hint.textContent = granted() ? (touch ? 'Tap to wish again' : api.input.label('primary') + ' to wish again')
      : touch ? 'Tap a star' : api.input.label('primary') + ' to leap';
    hint.hidden = !editor.hidden || !touch && !lettersHere();
  }
  function point(e: PointerEvent): Spot {
    const { x, y, w, h } = view();
    return { x: x + e.clientX / api.frame.width * w, y: y + e.clientY / api.frame.height * h };
  }
  canvas.onpointerdown = e => { if (granted()) again(); else if (badge.hidden) target = point(e); };
  canvas.onpointermove = e => { if (e.buttons && target) target = point(e); };
  canvas.onpointercancel = () => { target = undefined; };
  resize(api.frame);

  // ---------------------------------------------------------------- for the editor

  /** Where something stands and how large it is, in squares. */
  function area(id: string, rest = false): View | undefined {
    const star = stars().find(s => s.id === id);
    const spot = id === 'hero' ? (rest ? start() : run.hero) : id === 'moth' ? moth(rest ? 0 : run.flown) : star && middle(star);
    return spot && { x: spot.x - .5, y: spot.y - .5, w: 1, h: 1 };
  }
  function onto(id: string, part: View, width: number, height: number, rest = false): Hit | undefined {
    const found = area(id, rest);
    if (!found) return;
    const across = width / part.w, down = height / part.h;
    return { id, x: (found.x - part.x) * across, y: (found.y - part.y) * down, w: found.w * across, h: found.h * down };
  }
  const bounds = (id: string) => onto(id, view(), api.frame.width, api.frame.height);
  // Front first.
  const everybody = () => ['hero', 'moth', ...stars().map(s => s.id).reverse()];

  return {
    tick(dt) {
      unasked += dt;
      kept = !api.frame.levelMenuVisible ? -1 : kept < 0 ? 0 : kept + dt;
      if (api.input.pressed('secondary')) toggleCredits();
      if (!badge.hidden) return;
      clock = api.frame.reducedMotion ? 0 : clock + dt;
      if (shine && (shine.age += dt * 2.5) >= 1) shine = undefined;
      if (!granted()) play(dt);
      else if (api.input.pressed('primary')) again();
      draw();
    },
    resize,
    mode: () => draw(),
    editor(open) {
      editor.hidden = !open;
      credits.hidden = open;
      if (!badge.hidden) toggleCredits();
      draw();
    },
    editorTick() {
      const [direction] = api.input.direction;
      if (direction) adjust(direction);
    },

    // The second screen's menu once the wish is granted. Undefined in play, and asked for all the same.
    levelMenu() {
      unasked = 0;
      return granted() ? { id: 'granted', title: 'Wish granted!', selected: 'again', choices: [{ id: 'again', label: 'Wish again' }] } : undefined;
    },
    levelChoice() { again(); },

    guide: () => guide,
    objects() {
      const { x, y, w, h } = view();
      return [...things.values(), ...level.objects(api.mode === 'edit' ? { left: -x / w, top: -y / h, dx: 1 / w, dy: 1 / h } : undefined)];
    },
    validateEdit(id, { way }) {
      if (id === 'moth' && way && !readWay(String(way)).length) throw Error('Draw the way with up to 24 points.');
    },
    apply(id, changes) {
      if (!level.apply(id, changes)) for (const [key, value] of Object.entries(changes)) field(id + '/' + key).value = value;
      draw();
    },
    tool(tool, id) {
      if (id !== 'finish' || tool !== 'double') throw Error('Unknown tool');
      const goal = num('finish/goal') * 2;
      if (goal > (field('finish/goal').max ?? 0)) throw Error('A wish holds at most twelve stars.');
      return { goal };
    },

    bounds,
    pick(x, y) {
      return everybody().flatMap(id => bounds(id) ?? []).filter(hit => x >= hit.x && x <= hit.x + hit.w && y >= hit.y && y <= hit.y + hit.h);
    },
    viewBounds: () => ({ ...view(null), worldWidth: level.width, worldHeight: level.height }),
    inspectCamera(to) { look = to; draw(); },
    focusView(id) {
      const found = area(id);
      return found && { ...middle(found), zoom: 1.6 };
    },
    hiddenLevelSprites: () => Object.keys(run.back),
    drawLevel(context, part, { layer, without = [] }) {
      stretch(context, part);
      paint(context, part, { layer, without, rest: true });
      return everybody().filter(id => !without.includes(id) && (!layer || level.sprites.some(s => s.id === id && s.layer === layer)))
        .flatMap(id => onto(id, part, context.canvas.width, context.canvas.height, true) ?? []);
    },
    drawObjectPreview(id, context) {
      const art = id === 'hero' ? drawHero : id === 'moth' ? drawMoth : id === 'star' || id.startsWith('star-') ? drawStar : undefined;
      if (!art) return false;
      context.translate(48, 50);
      context.scale(72, 72);
      art(context, 0);
      return true;
    },
    drawTilePreview(_, code, context) {
      context.translate(48, 48);
      context.scale(96, 96);
      drawTile(context, code, () => false);
      return true;
    },
    movement(id): Movement | undefined {
      if (id === 'moth') return { points: readWay(text('moth/way')).map(([x, y]) => [num('moth/x') + .5 + x, num('moth/y') + .5 + y]) };
      if (id !== 'hero') return;
      const { x, y } = start(), far = num('hero/leap');
      return { points: Array.from({ length: 13 }, (_, i) => [x + far * i / 12, y - Math.sin(Math.PI * i / 12) * .8]),
        handles: [{ at: 12, path: 'hero/leap', axis: 'x', per: 1 }] };
    },
    soundWave: async id => {
      const notes = tunes.get(id);
      return notes && compose(notes);
    },
    progress() {
      const goal = num('finish/goal'), left = goal - run.collected;
      return left <= 0 ? { text: 'Wish granted', share: 1 }
        : { text: run.collected + ' of ' + goal + ' stars', next: left === 1 ? 'One more star' : left + ' more stars', share: run.collected / goal };
    },
    workshop: () => ({
      readouts: [{ label: 'Stars collected', value: run.collected, id: 'finish', field: 'goal', min: 0, max: num('finish/goal') }],
      actions: [{ id: 'here', label: 'Start here' }, { id: 'last', label: 'One star to go' }],
    }),
    tryAction(id, spot) {
      halt();
      if (id === 'here') run.hero = spot ? room(spot) : start();
      if (id === 'last') run.collected = num('finish/goal') - 1;
      draw();
    },

    snapshot: () => structuredClone(run),
    // Every save of this game has to open again. Refuse only what snapshot() can never have written.
    restore(state) {
      const number = (v: unknown, most: number, least = 0) => {
        if (typeof v !== 'number' || !(v >= least && v <= most)) throw Error('Invalid save');
        return v;
      };
      if (!record(state) || !record(state.hero) || !record(state.back)) throw Error('Invalid save');
      run = {
        collected: number(state.collected, 1e6), flown: number(state.flown, 1e9),
        hero: inside({ x: number(state.hero.x, 1e6, -1e6), y: number(state.hero.y, 1e6, -1e6) }),
        back: Object.fromEntries(Object.entries(state.back).map(([id, seconds]) => [id, number(seconds, 60)])),
      };
      halt();
      draw();
    },
    restart: again,
    mute(muted) { if (muted) sounds.stop(); },
    dispose() { sounds.clear(); style.remove(); api.root.replaceChildren(); },
  };
}

const loop = (said: string) => said === 'bounce' || said === 'once' ? said : 'loop';
