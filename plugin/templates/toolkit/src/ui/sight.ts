// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// What a player could not read, press or reach on a screen, by where things stand; ui/menu.ts asks in dev and playtest
// builds. Words lie over each other where a player sees both; they run into a thing where they end on its plate and not on
// their own; they leave the screen by how far they reach past it; a thing is cut off by its card, lies under another, or no
// direction finds it. Only a ground (a card, a plate) hides what is under it. Words are measured, on the page and on a 2D
// canvas (readDrawings), as they show; those in a texture of a 3D scene nothing here can read. It judges no look.

import { getView, orientationLock } from '../core/scale';
import { unreached, type Box, type Dir } from './focus';

export interface Point {
  x: number;
  y: number;
}

/** Where something is on the window, in CSS pixels. */
export interface Place extends Box {
  /** Its outline, where it is not the whole upright box: a turned sign, an arrow. The box is the one around it. */
  corners?: readonly Point[];
  /** How far its lines are turned, in radians. */
  turn?: number;
}

/** A box that cuts off what runs past it. `scrolls`: the player can bring that back. */
type Frame = Place & { scrolls: boolean };

/** A thing on the screen: where a press on it lands, and where its words stand. */
export interface Seen {
  name: string;
  /** Null for what is only looked at. */
  target: Place | null;
  /** For what is only looked at, all of it. Null where nobody says. */
  words: Place | null;
  /** What the words say, where that was read. */
  text?: string;
  /** What the words stand on (a plate, a coloured ground), where that was measured: often more than takes the press. */
  sign?: Place | null;
  /** Text that stands by itself, on no thing. */
  loose?: boolean;
  /** Such text of the game's scene (a number that flies up, a name over a head): it is held only against a thing's own words. */
  scenery?: boolean;
  /** The element that shows it. None for what the canvas shows: the page lies over that. */
  el?: Pick<Element, 'contains'>;
  /** Which of the drawings its words are. */
  at?: number;
  frames?: readonly Frame[];
}

/** What the game draws on its canvas, in the order it draws it: words, or a picture (no `text`). */
export interface Drawing {
  /** Null where nobody can say how far it reaches. */
  box: Place | null;
  text?: string;
  /** The part of a picture that is filled, for words to stand on. None or null where nobody can say. */
  ground?(): Place | null;
  /** What is under it shows all the same: an outline, a tint. */
  clear?: boolean;
}

let drawings: () => readonly Drawing[] = () => [];
/** The stack's own file (src/game/) says how to read what stands on its canvas now. */
export const readDrawings = (read: () => readonly Drawing[]): void => {
  if (import.meta.env.DEV || import.meta.env.MODE === 'playtest') drawings = read;
};

/** What lets no more than a quarter through hides what is under it. */
export const SOLID = 0.75;
/** How much a CSS colour covers, 0 to 1; a gradient or a pattern counts as all. */
export function alphaOf(colour: unknown): number {
  const [, rgba, other] = (typeof colour === 'string' && /^rgba\(.*, (.+)\)$|\/ (.+)\)$/.exec(colour)) || [];
  return Number(rgba ?? other ?? 1);
}

const NOWHERE: Box = { x: 0, y: 0, w: 0, h: 0 };
const solids = new WeakMap<object, Map<string, Box>>();
/**
 * The ground a picture gives, in shares of the part that is drawn (`from`: its x, y, width and height), from a small copy of
 * it: most have an empty edge, and words that reach into that touch nothing. Null where the page cannot look into it.
 */
export function solidPart(image: Exclude<CanvasImageSource, VideoFrame>, from: readonly [number, number, number, number]): Box | null {
  const known = solids.get(image) ?? new Map<string, Box>();
  const had = known.get(from.join());
  if (had) return had;
  const side = 64;
  const [xs, ys]: [number[], number[]] = [[], []];
  const ctx = Object.assign(document.createElement('canvas'), { width: side, height: side }).getContext('2d');
  try {
    ctx?.drawImage(image, ...from, 0, 0, side, side);
    ctx?.getImageData(0, 0, side, side).data.forEach((alpha, i) => {
      if (i % 4 !== 3 || alpha < 128) return;
      xs.push(((i - 3) / 4) % side);
      ys.push(Math.floor(i / 4 / side));
    });
  } catch {
    return null; // drawn on the graphics card alone, or from another site: a page may not look into it
  }
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  const [w, h] = [Math.max(...xs) + 1 - x, Math.max(...ys) + 1 - y];
  if (xs.length <= 0.5 * w * h) return NOWHERE; // a frame, a vignette, or not drawn yet: no ground
  const art = { x: x / side, y: y / side, w: w / side, h: h / side };
  solids.set(image, known.set(from.join(), art));
  return art;
}

// --- where things stand ----------------------------------------------------------------------------------------

const cornersOf = ({ x, y, w, h, corners }: Place): readonly Point[] => corners ?? [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
const spun = (points: readonly Point[], by: number): Point[] => points.map(({ x, y }) => ({ x: x * Math.cos(by) - y * Math.sin(by), y: x * Math.sin(by) + y * Math.cos(by) }));
const middle = ({ x, y, w, h }: Box): Point => ({ x: x + w / 2, y: y + h / 2 });
/** What an outline holds; its sign says which way round it runs. */
const held = (points: readonly Point[]): number => points.reduce((sum, p, i) => sum + p.x * points[(i + 1) % points.length].y - points[(i + 1) % points.length].x * p.y, 0) / 2;

function around(points: readonly Point[]): Box {
  const [xs, ys] = [points.map((p) => p.x), points.map((p) => p.y)];
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/** The place inside an outline that has no inward corner. `turn`: how far its lines are turned, in radians. */
export function placeOf(corners: readonly Point[], turn = 0): Place {
  const box = around(corners);
  return Math.abs(Math.sin(turn)) < 0.01 && Math.abs(held(corners)) >= 0.98 * box.w * box.h ? box : { ...box, corners, turn };
}

/** The smallest box around these points whose lines are turned that far. */
const turnedAround = (points: readonly Point[], turn: number): Place => placeOf(spun(cornersOf(around(spun(points, -turn))), turn), turn);

/** The turned thing that an upright box was drawn around. Null near a half right angle, where many fit it. */
function insideOf(box: Box, turn: number): Place | null {
  const [c, s] = [Math.abs(Math.cos(turn)), Math.abs(Math.sin(turn))];
  if (s < 0.01) return box;
  const k = c * c - s * s;
  const [w, h] = [(box.w * c - box.h * s) / k, (box.h * c - box.w * s) / k];
  if (Math.abs(k) < 0.2 || w <= 0 || h <= 0) return null;
  const at = middle(box);
  return placeOf(spun(cornersOf({ x: -w / 2, y: -h / 2, w, h }), turn).map(({ x, y }) => ({ x: x + at.x, y: y + at.y })), turn);
}

/** The part of `a` that lies in `b`; null where they share nothing. */
export function part(a: Place, b: Place): Place | null {
  const [x, y] = [Math.max(a.x, b.x), Math.max(a.y, b.y)];
  const [w, h] = [Math.min(a.x + a.w, b.x + b.w) - x, Math.min(a.y + a.h, b.y + b.h) - y];
  if (!(w > 0 && h > 0)) return null;
  if (!a.corners && !b.corners) return { x, y, w, h };
  const edges = cornersOf(b);
  const way = Math.sign(held(edges));
  // each edge of `b` cuts off what lies outside it
  const rest = edges.reduce<readonly Point[]>((left, p, i) => {
    const q = edges[(i + 1) % edges.length];
    const inside = (at: Point): number => way * ((q.x - p.x) * (at.y - p.y) - (q.y - p.y) * (at.x - p.x));
    return left.flatMap((at, k) => {
      const next = left[(k + 1) % left.length];
      const [here, there] = [inside(at), inside(next)];
      const share = here / (here - there);
      return [...(here >= 0 ? [at] : []), ...(here * there < 0 ? [{ x: at.x + (next.x - at.x) * share, y: at.y + (next.y - at.y) * share }] : [])];
    });
  }, cornersOf(a));
  return Math.abs(held(rest)) > 0 ? placeOf(rest, a.turn) : null;
}

const area = (p: Place | null): number => (p?.corners ? Math.abs(held(p.corners)) : p ? p.w * p.h : 0);
const common = (a: Place, b: Place): number => area(part(a, b));
/** How wide and high it is along its own lines. */
const size = (p: Place): Box => (p.corners ? around(spun(p.corners, -(p.turn ?? 0))) : p);
const holds = (p: Place, { x, y }: Point): boolean => part({ x: x - 0.5, y: y - 0.5, w: 1, h: 1 }, p) !== null;
const short = (text: string): string => text.trim().replace(/\s+/g, ' ').slice(0, 24);
const homeOf = (t: Seen): Place => t.target ?? t.words ?? NOWHERE;
/** A plate lies mostly on its thing; a card reaches far past each of the things on it. */
const isPlateOf = (t: Seen, place: Place): boolean => common(place, homeOf(t)) > 0.5 * area(place);

// --- what shows ------------------------------------------------------------------------------------------------

/** Something that hides what is under it. */
interface Ground {
  place: Place;
  /** Whether it is that thing's own. */
  of(t: Seen): boolean;
  /** 1 where it lies over that thing, -1 under it, 0 where nobody can say. */
  side(t: Seen): number;
}

/** The grounds at a point, the top one first. `onPage`: the page's elements there, the top one first; they all lie over the canvas. */
export const groundsOf = (drawn: readonly Drawing[], onPage: (at: Point) => readonly { el: Element; place: Place; solid: boolean }[]) => (at: Point): Ground[] => [
  // (the page finds an element at words that run out of it too, where it has no ground)
  ...onPage(at).flatMap(({ el, place, solid }, i, page): Ground[] =>
    solid && holds(place, at) ? [{ place, of: (t) => Boolean(t.el?.contains(el)), side: (t) => (page.slice(0, i + 1).some((x) => t.el?.contains(x.el)) ? -1 : 1) }] : []),
  ...drawn.flatMap((d, k): Ground[] => {
    const place = d.text !== undefined || d.clear || (d.box && !holds(d.box, at)) ? null : d.ground?.();
    return place && holds(place, at) ? [{ place, of: (t) => isPlateOf(t, place), side: (t) => (t.el ? -1 : Math.sign(k - (t.at ?? k))) }] : [];
  }).reverse(),
];

/**
 * The things of a screen and the words on the canvas. Words go to the smallest thing that holds their middle and shows
 * nothing of its own on the page, with the last plate drawn under them as its sign. A drawing that nobody knows the reach
 * of hides words on no thing, and words that lie under later ones of the same thing (a score, a card and a button's name).
 */
export function withDrawings(drawn: readonly Drawing[], things: readonly Seen[]): Seen[] {
  const open = things.filter((t) => !t.el).sort((a, b) => area(homeOf(a)) - area(homeOf(b)));
  const owners = drawn.map(({ box, text }) => (box && text ? open.find((t) => holds(homeOf(t), middle(box))) : undefined));
  const named = new Set<Seen>();
  const words = drawn.flatMap(({ box, text }, at): Seen[] => {
    if (!box || !text) return [];
    const on = owners[at];
    const veil = drawn.findIndex((d, k) => k > at && d.text === undefined && !d.clear && (!d.box || part(d.box, box)) && !d.ground?.());
    if (veil > 0 && (!on || drawn.some((d, k) => k > veil && owners[k] === on && shared(box, d.box, 0.25)))) return [];
    if (!on) return [{ name: `"${short(text)}"`, target: null, words: box, loose: true, scenery: true, at }];
    named.add(on);
    const under = drawn.slice(0, at).flatMap((d) => (d.text === undefined && d.box && part(d.box, box) && d.ground?.()) || []);
    const sign = under.reverse().find((p) => common(p, box) > 0.5 * area(box) && isPlateOf(on, p));
    // the box of a turned thing is the upright one around it
    return [{ ...on, target: on.target && insideOf(on.target, box.turn ?? 0), words: box, text: short(text), sign, at }];
  });
  return [...things.filter((t) => !named.has(t)), ...words];
}

// --- what is wrong ---------------------------------------------------------------------------------------------

/** What words share with a place, if it is more than a touch: half a line high (a line is taller than its letters), and that much of one wide. */
function shared(words: Place, place: Place | null, wide: number): Place | null {
  const both = place && part(words, place);
  if (!both) return null;
  const line = Math.min(size(words).h, size(place).h);
  return size(both).h >= 0.5 * line && size(both).w > wide * line ? both : null;
}
const by = (both: Place): string => `by ${Math.round(size(both).w)}x${Math.round(size(both).h)} px`;
/** The boxes that cut a thing's middle off. */
const cutsOf = ({ target, frames = [] }: Seen): readonly Frame[] => frames.filter((f) => target && !holds(f, middle(target)));

/** What is wrong, a line each: the two things and how far one is over the other. `room`: the window without its notches. */
export function crowded(all: readonly Seen[], room: Box, groundsAt: (at: Point) => readonly Ground[]): string[] {
  const out = new Map<string, { line: string; much: number }>();
  // the same words drawn more than once (a shadow, an outline in eight steps) are one fault, by the most that any of them reach
  const tell = (what: string, amount = '', of = '', much = 0): void => {
    if (much > (out.get(what + of)?.much ?? -1)) out.set(what + of, { line: `${what}${amount}${of}`, much });
  };
  const said = ({ name, target, text, loose }: Seen): string => (loose ? `the words ${name}` : text ? `the words "${text}" of ${name}` : target ? `the words of ${name}` : name);
  // (what fills the window over all of the things is light: a tint, a vignette)
  const groundsOver = (at: Place, ...of: Seen[]): Ground[] => groundsAt(middle(at)).filter((g) => common(g.place, room) < 0.9 * area(room) || of.some((t) => g.side(t) < 0));
  const isHidden = (grounds: readonly Ground[], ...of: Seen[]): boolean => grounds.some((g) => of.some((t) => g.side(t) > 0));

  const things = all.filter((t) => !cutsOf(t).length);
  for (const t of all) if (!things.includes(t) && !cutsOf(t).some((f) => f.scrolls)) tell(`its card cuts off ${t.name}: nobody can see or press it`);
  things.forEach((a, i) => {
    const words = a.words;
    if (!words) return void (a.target && !holds(room, middle(a.target)) && tell(`outside the safe area: ${a.name}`));
    const others = things.filter((b) => b.name !== a.name && !(a.scenery && b.scenery)); // (the same words twice are one text and its shadow)
    const met = others.filter((b) => {
      const both = shared(words, b.words, 0.25);
      if (!both || isHidden(groundsOver(both, a, b), a, b)) return false;
      if (things.indexOf(b) > i) tell('over each other ', by(both), `: ${said(a)}, ${said(b)}`, area(both));
      return true;
    }).map((b) => b.name);
    if (a.scenery) return;
    const past = Math.round(Math.max(room.x - words.x, room.y - words.y, words.x + words.w - room.x - room.w, words.y + words.h - room.y - room.h));
    if (past > 1 && !isHidden(groundsOver(words, a), a)) tell('outside the safe area ', `by ${past} px`, `: ${said(a)}`, past);
    if (!a.target && !a.loose && a.text === undefined) return; // a picture: nobody says where its words stand
    for (const b of others) {
      // where nobody measured its plate, what takes the press for it counts (but for a zone to press anywhere in), less strictly
      const place = b.sign ?? (a.target && b.target && area(b.target) < area(room) / 4 ? b.target : null);
      const both = shared(words, place, b.sign ? 0.2 : 0.6);
      // (a mark on a button and a row on a board belong where they lie)
      if (!place || !both || holds(place, middle(homeOf(a))) || met.includes(b.name)) continue;
      const here = groundsOver(both, a, b);
      // (its own plate may lie there on top of the other)
      if (!here.find((g) => g.of(a) || g.of(b))?.of(a) && !isHidden(here.filter((g) => !g.of(b)), a, b)) tell(`${said(a)} run into ${b.name} `, by(both), '', area(both));
    }
  });
  return [...out.values()].map(({ line }) => line);
}

// --- what the page shows ----------------------------------------------------------------------------------------

const boxOf = (el: Element): Box => {
  const r = el.getBoundingClientRect();
  return { x: r.x, y: r.y, w: r.width, h: r.height };
};

/** How far the page turns an element, in radians. */
function turnOf(el: Element): number {
  let turn = 0;
  for (let at: Element | null = el; at; at = at.parentElement) {
    const { transform, rotate } = getComputedStyle(at);
    const { a, b } = new DOMMatrixReadOnly(transform);
    turn += Math.atan2(b, a) + ((parseFloat(rotate) || 0) * Math.PI) / 180;
  }
  return turn;
}

const placeOn = (el: Element): Place => insideOf(boxOf(el), turnOf(el)) ?? boxOf(el);

/** The boxes that cut off what of an element runs past them, itself the first; one as large as the window is the window's edge. */
function framesOf(el: Element, host: HTMLElement): Frame[] {
  const out: Frame[] = [];
  for (let at: Element | null = el; at && at !== host;) {
    const { overflow, position } = getComputedStyle(at);
    const more = at.scrollHeight > at.clientHeight + 1 || at.scrollWidth > at.clientWidth + 1;
    if (overflow !== 'visible' && area(boxOf(at)) < innerWidth * innerHeight) out.push({ ...placeOn(at), scrolls: more && /auto|scroll/.test(overflow) });
    // (what is placed freely is cut off only by what it is placed in)
    at = at instanceof HTMLElement && /absolute|fixed/.test(position) ? at.offsetParent : at.parentElement;
  }
  return out;
}

/** What lies over most of a thing, or over its middle, and takes the presses meant for it; null while it can be pressed. */
function coveredBy(el: HTMLElement, host: HTMLElement): Element | null {
  const r = el.getBoundingClientRect();
  const own = (x: Element): boolean => el.contains(x);
  // what has the press at nine points of its box, the middle one first; undefined where a turned or a round thing leaves the box empty.
  // What is no part of the interface (the playtest window's own bar) covers nothing
  const taken = [0.5, 0.15, 0.85].flatMap((v) => [0.5, 0.15, 0.85].map((u) => {
    const stack = document.elementsFromPoint(r.x + r.width * u, r.y + r.height * v);
    if (!stack.some(own)) return undefined;
    return own(stack[0]) || !host.contains(stack[0]) || stack[0].contains(el) ? null : stack[0];
  })).filter((top, i) => i === 0 || top !== undefined);
  const zone = r.width * r.height > (innerWidth * innerHeight) / 4; // a press anywhere, a stick's zone: small things may lie on it
  const lost = taken.flatMap((top) => top ?? []);
  return (zone ? null : taken[0]) ?? (lost.length > taken.length / 2 ? lost[0] : null);
}

/** Whether an element is seen as a box: it has a ground or an edge of its own. */
function isShaped(el: Element): boolean {
  const s = getComputedStyle(el);
  return s.backgroundImage !== 'none' || s.borderImageSource !== 'none' || alphaOf(s.backgroundColor) > 0 || (s.borderLeftStyle !== 'none' && parseFloat(s.borderLeftWidth) > 0);
}
/** Whether it hides what is under it, itself or by what its style adds before and after it. */
const isSolid = (el: Element): boolean =>
  el.matches('img, canvas, video') || el instanceof SVGGeometryElement || el instanceof SVGImageElement ||
  [null, '::before', '::after'].map((which) => getComputedStyle(el, which)).some((s, i) => (!i || !/^(none|normal)$/.test(s.content)) && (s.backgroundImage !== 'none' || alphaOf(s.backgroundColor) >= SOLID));

/** The words the page's own elements show: a place for each thing that holds some, and for each text that stands by itself. */
function textIn(parts: readonly HTMLElement[], things: readonly HTMLElement[], host: HTMLElement): Map<HTMLElement, Place> {
  const found = new Map<HTMLElement, { turn: number; points: Point[] }>();
  const range = document.createRange();
  for (const one of parts) {
    const walk = document.createTreeWalker(one, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const holder = node.parentElement;
      // what lies under a button in a list that scrolls comes out again, and text for a screen reader alone is one pixel large
      if (!node.textContent?.trim() || !holder || holder.closest('[data-scroll]') || holder.clientWidth === 1) continue;
      const { webkitTextFillColor: ink, backgroundClip } = getComputedStyle(holder);
      if (!holder.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) || (alphaOf(ink) === 0 && backgroundClip !== 'text')) continue;
      const key = things.find((el) => el.contains(holder)) ?? holder;
      const [turn, frames] = [turnOf(holder), framesOf(holder, host)];
      range.selectNodeContents(node);
      for (const { x, y, width: w, height: h } of range.getClientRects()) {
        const line = w && h ? frames.reduce<Place | null>((left, frame) => left && part(left, frame), insideOf({ x, y, w, h }, turn)) : null;
        if (!line) continue;
        const had = found.get(key);
        found.set(key, { turn, ...had, points: [...(had?.points ?? []), ...cornersOf(line)] });
      }
    }
  }
  // a word set apart inside a text is part of it
  for (const el of found.keys()) if ([...found.keys()].some((outer) => outer !== el && outer.contains(el))) found.delete(el);
  return new Map([...found].map(([el, { turn, points }]) => [el, turnedAround(points, turn)]));
}

/** The screen that is on, as ui/menu.ts knows it. */
interface Look {
  host: HTMLElement;
  screen: string;
  parts: readonly HTMLElement[];
  /** What takes the focus, what has it first, and where a direction leads from one. */
  items: readonly HTMLElement[];
  start: HTMLElement | null;
  step(from: number, dir: Dir): number;
  /** Where the words of a drawn thing stand, when the game says so. */
  wordsOf(el: HTMLElement): Box | null;
  idOf(el: HTMLElement): string;
}

const TAKES_PRESS = '[data-touch], [data-action], [data-setting], [data-rebind]';

/** What is wrong on it now, a line each. */
export function faultsOn({ host, screen, parts, items, start, step, wordsOf, idOf }: Look): string[] {
  const out: string[] = [];
  const lock = orientationLock();
  if (lock !== 'any' && !host.querySelector('[data-rotate]:not([data-rotate="plain"])')) out.push(`the view is locked to ${lock} and no element has data-rotate: a phone held the other way shows a plain line`);
  if (host.querySelector('[data-rotate]:not([hidden])')) return out; // it covers all else
  const inside = (selector: string): HTMLElement[] => parts.flatMap((p) => [...(p.matches(selector) ? [p] : []), ...p.querySelectorAll<HTMLElement>(selector)]);
  const shows = (el: Element): boolean => el.getClientRects().length > 0;
  if (screen !== 'play' && !items.length && inside(TAKES_PRESS).length) out.push('nothing to press is in sight');
  const hasId = (el: Element): el is HTMLElement => 'dataset' in el; // a drawing's elements too
  const nameOf = (el: Element): string => (hasId(el) && idOf(el)) || el.getAttribute('aria-label') || 'an element without a name';
  const pressed = screen === 'play' ? inside(TAKES_PRESS).filter(shows) : items;
  const text = textIn(parts, pressed, host);
  const seen = pressed.map((el): Seen => {
    const [target, words] = [insideOf(boxOf(el), turnOf(el)), text.get(el)];
    return {
      name: nameOf(el),
      target,
      frames: framesOf(el, host),
      ...(words ? { words, text: short(el.textContent ?? '') } : { words: wordsOf(el) }),
      ...(isShaped(el) ? { sign: target } : {}),
      // one that shows nothing is laid over what the canvas shows; a touch control lies over the game's world
      ...(words || el.dataset.touch !== undefined || el.closest('[data-scroll]') || [el, ...el.querySelectorAll('*')].some(isSolid) ? { el } : {}),
    };
  });
  // (what a list has scrolled away comes back, and then all of it stands elsewhere)
  if (start && !seen.some((t) => cutsOf(t).some((f) => f.scrolls))) {
    const lost = unreached(items.map(boxOf), items.indexOf(start), step);
    if (lost.length) out.push(`no direction reaches ${lost.map((i) => idOf(items[i])).join(', ')}: name a neighbour (up, down, left or right in menu.over(), data-up and so on)`);
  }
  pressed.forEach((el, i) => {
    const over = cutsOf(seen[i]).length ? null : coveredBy(el, host);
    if (over) out.push(`${nameOf(over.closest(TAKES_PRESS) ?? over)} covers ${nameOf(el)} ${by(part(boxOf(over), boxOf(el)) ?? boxOf(over))}`);
  });
  for (const el of inside('[data-drawn] > [role="img"]').filter(shows)) seen.push({ name: nameOf(el), target: null, words: wordsOf(el) ?? boxOf(el) });
  for (const [el, words] of text) if (!pressed.includes(el)) seen.push({ name: `"${short(el.textContent ?? '')}"`, target: null, words, loose: true, el });
  const [drawn, { safe }] = [drawings(), getView()];
  // what lets presses through is seen all the same: for this one look every element answers
  const every = new CSSStyleSheet();
  every.replaceSync('* { pointer-events: auto !important; }');
  document.adoptedStyleSheets.push(every);
  try {
    const onPage = ({ x, y }: Point) => document.elementsFromPoint(x, y).filter((el) => host.contains(el) && el.checkVisibility({ checkOpacity: true })).map((el) => ({ el, place: placeOn(el), solid: isSolid(el) }));
    // in play the world moves under the readouts: its words are nobody's
    const looked = withDrawings(drawn, seen).filter((t) => !(t.scenery && screen === 'play'));
    return [...out, ...crowded(looked, { x: safe.left, y: safe.top, w: innerWidth - safe.left - safe.right, h: innerHeight - safe.top - safe.bottom }, groundsOf(drawn, onPage))];
  } finally {
    document.adoptedStyleSheets.pop();
  }
}
