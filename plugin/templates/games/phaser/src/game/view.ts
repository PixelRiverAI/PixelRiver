// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// Phaser and the page: a canvas at the screen's own resolution, a scene's camera fitted to it, the shake, the shaders linked
// ahead, and the way between the screen and a scene (boxOf, worldAt). Nothing here is the game's look.
// Scenes work in game units (core/scale.ts: the short side is 720). The canvas holds device pixels and the camera zooms by
// the ratio, so shapes and text stay sharp on a phone; give a text `resolution: renderZoom()`. With VIEW.pixelArt the
// canvas holds one pixel per game unit, shown at a whole number of device pixels each, never stretched by a fraction.

import Phaser from 'phaser';
import { VIEW } from '../core/constants';
import { shake } from '../core/juice';
import { getView, onViewChange, toLogical } from '../core/scale';
import type { Box } from '../ui/focus';
import { placeOf, readDrawings, SOLID, solidPart, type Drawing, type Place, type Point } from '../ui/sight';

/** The canvas's longest side in device pixels: more costs a big sharp screen its frame rate. */
const MAX_CANVAS_SIDE = 2560;

/** Canvas pixels per game unit: a scene's camera zoom. */
export function renderZoom(): number {
  const v = getView();
  return VIEW.pixelArt ? 1 : Math.max(0.25, Math.min(v.scale * v.dpr, MAX_CANVAS_SIDE / Math.max(v.w, v.h)));
}

/** What a camera that has not moved shows, in game units: 0..w by 0..h. */
export function viewSize(): { w: number; h: number } {
  const { w, h } = getView();
  return { w, h };
}

const canvasSize = (): { width: number; height: number } => {
  const { w, h } = viewSize();
  return { width: Math.max(1, Math.round(w * renderZoom())), height: Math.max(1, Math.round(h * renderZoom())) };
};
/** CSS pixels per canvas pixel, in pixel art. */
const cssZoom = (): number => getView().pixelScale / getView().dpr;

/** The canvas, for the Phaser config. */
export function canvasConfig(): Phaser.Types.Core.GameConfig {
  const { NONE, FIT, NO_CENTER, CENTER_BOTH } = Phaser.Scale;
  return {
    // several shaders link at once, and one still linking leaves its thing out for a frame or two instead of stopping the game
    render: { skipUnreadyShaders: true, pixelArt: VIEW.pixelArt },
    scale: VIEW.pixelArt ? { mode: NONE, autoCenter: NO_CENTER, zoom: cssZoom(), ...canvasSize() } : { mode: FIT, autoCenter: CENTER_BOTH, ...canvasSize() },
  };
}

/** Keep the canvas matched to the window. Once, right after new Phaser.Game(). */
export function fitCanvas(game: Phaser.Game): void {
  // ui/base.css places a pixel-art canvas on whole device pixels
  game.events.once(Phaser.Core.Events.READY, () => game.canvas.classList.toggle('pixel-canvas', VIEW.pixelArt));
  onViewChange(() => {
    const { width, height } = canvasSize();
    if (VIEW.pixelArt) game.scale.resize(width, height).setZoom(cssZoom());
    else game.scale.setGameSize(width, height);
  });
  readDrawings(() => drawingsOf(game));
}

/** The point of the world at a camera's top left corner. */
const cornerOf = (cam: Phaser.Cameras.Scene2D.Camera): { x: number; y: number } => ({ x: cam.scrollX + (cam.width - cam.displayWidth) / 2, y: cam.scrollY + (cam.height - cam.displayHeight) / 2 });

/**
 * In a scene's create(): fit its camera to the canvas, now and on every resize or turn, which keep its top left corner.
 * `onResize` hears each new size, not the first: move what stands by the edges, and set a zoom of the game's own (renderZoom() * 1.2).
 */
export function fitView(scene: Phaser.Scene, onResize?: (w: number, h: number) => void): void {
  const cam = scene.cameras.main;
  const fit = (): void => {
    const corner = cornerOf(cam);
    cam.setSize(scene.scale.width, scene.scale.height).setZoom(renderZoom());
    cam.setScroll(corner.x - (cam.width - cam.displayWidth) / 2, corner.y - (cam.height - cam.displayHeight) / 2);
  };
  const resized = (): void => {
    fit();
    const { w, h } = viewSize();
    onResize?.(w, h);
  };
  fit();
  scene.scale.on(Phaser.Scale.Events.RESIZE, resized);
  scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => scene.scale.off(Phaser.Scale.Events.RESIZE, resized));
}

/**
 * In the create() of a scene that shakes (core/juice.ts): its camera draws the offset last, so neither a camera that
 * follows nor one at its bounds swallows it, and nothing that reads the scroll ever sees it.
 */
export function shakeView(scene: Phaser.Scene): void {
  const cam = scene.cameras.main;
  const effect = cam.shakeEffect;
  const own = effect.preRender.bind(effect); // Phaser's cam.shake() still works
  effect.preRender = () => {
    own();
    const { x, y, angle } = shake.offset;
    // pixel art moves by whole pixels and never turns
    if (VIEW.pixelArt) cam.matrixExternal.translate(Math.round(x), Math.round(y));
    else cam.matrixExternal.translate(cam.width / 2 + x * cam.zoom, cam.height / 2 + y * cam.zoom).rotate(angle).translate(-cam.width / 2, -cam.height / 2);
  };
}

/**
 * In create(), behind the loading text: draw one invisible batch of every size. Phaser links a shader for each number of
 * textures that meet in one batch, up to 16, the first time they do: 12 to 40 ms each on a fast graphics card, in play.
 */
export function warmBatches(scene: Phaser.Scene): void {
  const { renderer, textures } = scene.game;
  const most = renderer instanceof Phaser.Renderer.WebGL.WebGLRenderer ? renderer.renderNodes.maxParallelTextureUnits : 0;
  for (let n = 1; n <= most; n++) {
    if (!textures.exists(`warm${n}`)) textures.createCanvas(`warm${n}`, 1, 1);
    // another blend mode ends the batch before
    for (let i = 1; i <= n; i++) scene.add.image(0, 0, `warm${i}`).setBlendMode(n % 2 ? Phaser.BlendModes.ADD : Phaser.BlendModes.NORMAL);
  }
}

/** The shaders asked for so far, and whether one of them is still linking. */
export function shaders(game: Phaser.Game): { count: number; linking: boolean } {
  const all = game.renderer instanceof Phaser.Renderer.WebGL.WebGLRenderer ? game.renderer.glProgramWrappers : [];
  return { count: all.length, linking: all.some((p) => p.compiling) };
}

/** Anything with bounds: a sprite, an image, a text, a container, a zone laid over a Graphics (which has none). */
type Bounded = Phaser.GameObjects.GameObject & Pick<Phaser.GameObjects.Zone, 'visible' | 'scrollFactorX' | 'scrollFactorY'> & { getBounds(): Phaser.Geom.Rectangle };

/** The camera that draws a thing: a scene may have one for the world and one for what stays put. */
function cameraOf(thing: Phaser.GameObjects.GameObject): Phaser.Cameras.Scene2D.Camera {
  let whole = thing;
  while (whole.parentContainer) whole = whole.parentContainer;
  const { cameras, main } = thing.scene.cameras;
  return cameras.find((cam) => cam.visible && !(whole.cameraFilter & cam.id)) ?? main;
}

/** The way from a scene's world to the page, as that camera sees it. */
function toPage(thing: Bounded): (at: Point) => Point {
  const cam = cameraOf(thing);
  const v = getView();
  const k = v.scale / renderZoom();
  const corner = cornerOf(cam);
  const { a, b } = cam.getViewMatrix(true); // without the shake
  const turn = Math.atan2(b, a);
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  return ({ x, y }) => {
    const across = (x + cam.scrollX * (1 - thing.scrollFactorX) - corner.x) * cam.zoom - cam.width / 2;
    const down = (y + cam.scrollY * (1 - thing.scrollFactorY) - corner.y) * cam.zoom - cam.height / 2;
    return { x: v.left + (cam.x + cam.width / 2 + across * cos - down * sin) * k, y: v.top + (cam.y + cam.height / 2 + across * sin + down * cos) * k };
  };
}

/** Where a thing in a scene is on the screen now, in CSS pixels, for menu.over(); null while it is hidden or gone. */
export function boxOf(thing: Bounded): Box | null {
  if (!thing.scene?.sys.isVisible()) return null; // a destroyed thing has no scene
  for (let p: { visible?: boolean; parentContainer?: Phaser.GameObjects.Container } | undefined = thing; p; p = p.parentContainer) if (!p.visible) return null;
  const { left, right, top, bottom } = thing.getBounds();
  const { x, y, w, h } = placeOf([{ x: left, y: top }, { x: right, y: top }, { x: right, y: bottom }, { x: left, y: bottom }].map(toPage(thing)));
  return { x, y, w, h };
}

/** What has corners of its own. */
type Cornered = Bounded & Pick<Phaser.GameObjects.Zone, 'getTopLeft' | 'getTopRight' | 'getBottomLeft'>;
const hasCorners = (thing: Phaser.GameObjects.GameObject): thing is Cornered => 'getTopLeft' in thing && 'scrollFactorX' in thing;

/** Where a part of a thing (in shares of it) stands on the page, turned as it is. */
function standsAt(thing: Cornered, { x, y, w, h }: Box = { x: 0, y: 0, w: 1, h: 1 }): Place {
  const corner = (): Phaser.Math.Vector2 => new Phaser.Math.Vector2();
  const [a, b, c] = [thing.getTopLeft(corner(), true), thing.getTopRight(corner(), true), thing.getBottomLeft(corner(), true)];
  const at = ([[x, y], [x + w, y], [x + w, y + h], [x, y + h]] as const).map(([u, v]) => ({ x: a.x + (b.x - a.x) * u + (c.x - a.x) * v, y: a.y + (b.y - a.y) * u + (c.y - a.y) * v })).map(toPage(thing));
  return placeOf(at, Math.atan2(at[1].y - at[0].y, at[1].x - at[0].x));
}

/** The share of a text's box its words fill: less its padding and the room a fixed size leaves beside and below them. */
function wordsIn(text: Phaser.GameObjects.Text): Box {
  const { left = 0, right = 0, top = 0, bottom = 0 } = text.padding;
  const { align, rtl, strokeThickness } = text.style;
  const lines = text.getWrappedText();
  const room = text.width - left - right;
  const wide = Math.min(room, Math.max(...lines.map((line) => text.context.measureText(line).width + text.letterSpacing * line.length)));
  const high = Math.min(text.height - top - bottom, lines.length * (text.getTextMetrics().fontSize + strokeThickness + text.lineSpacing) - text.lineSpacing);
  const beside = (room - wide) * (rtl ? 1 : { center: 0.5, right: 1 }[align] ?? 0);
  return { x: (left + beside) / text.width, y: top / text.height, w: wide / text.width, h: high / text.height };
}

/** Where a picture's art stands in its box: less the edge an atlas cut off, and the empty one it kept. Null where that cannot be seen. */
function artOf(thing: Phaser.GameObjects.Image | Phaser.GameObjects.Sprite | Phaser.GameObjects.NineSlice): Place | null {
  const { frame } = thing;
  const art = frame.source.image && solidPart(frame.source.image, [frame.cutX, frame.cutY, frame.cutWidth, frame.cutHeight]);
  if (!art) return null;
  // (the edge of a plate in nine parts is not stretched)
  const [left, top] = [frame.x + art.x * frame.width, frame.y + art.y * frame.height];
  const [right, bottom] = [frame.realWidth - left - art.w * frame.width, frame.realHeight - top - art.h * frame.height];
  const [flipX, flipY] = 'flipX' in thing ? [thing.flipX, thing.flipY] : [false, false];
  return standsAt(thing, {
    x: (flipX ? right : left) / thing.width,
    y: (flipY ? bottom : top) / thing.height,
    w: 1 - (left + right) / thing.width,
    h: 1 - (top + bottom) / thing.height,
  });
}

/** Whether something cuts parts of a thing away (a mask, a crop, a camera that shows a part of the canvas), so that nobody here can say what of it shows. */
function isCut(thing: Phaser.GameObjects.GameObject): boolean {
  const { mask, isCropped, filters } = thing as { mask?: unknown; isCropped?: boolean; filters?: Phaser.Types.GameObjects.FiltersInternalExternal | null };
  const { width, height } = cameraOf(thing);
  const { scale } = thing.scene;
  return Boolean(mask) || isCropped === true || width < scale.width || height < scale.height || [filters?.internal, filters?.external].some((list) => list?.list.some((filter) => filter instanceof Phaser.Filters.Mask));
}

/**
 * What the scenes draw now, in the order they draw it, for ui/sight.ts, which holds the words against each other and against
 * what they stand on. A Graphics says nothing of its size: there the thing's menu.over() box stands for it.
 */
function drawingsOf(game: Phaser.Game): Drawing[] {
  const { BitmapText, Container, Graphics, Image, Layer, NineSlice, Particles, Rectangle, Shape, Sprite, Text, Zone } = Phaser.GameObjects;
  const out: Drawing[] = [];
  const add = (thing: Phaser.GameObjects.GameObject, seen: number, cut: boolean): void => {
    if (thing instanceof Zone || thing instanceof Particles.ParticleEmitter) return;
    const alpha = 'alpha' in thing && typeof thing.alpha === 'number' ? seen * thing.alpha : seen;
    if (('visible' in thing && !thing.visible) || alpha < 0.5) return; // a shade, a glow, or on its way out
    const cutHere = cut || isCut(thing);
    if (thing instanceof Container || thing instanceof Layer) return thing.getAll().forEach((inner) => add(inner, alpha, cutHere));
    const isText = thing instanceof Text || thing instanceof BitmapText;
    if (cutHere || thing instanceof Graphics || !hasCorners(thing)) return isText ? undefined : void out.push({ box: null });
    const box = standsAt(thing);
    const filled = thing instanceof Shape ? Number(thing.isFilled) * thing.fillAlpha : 1;
    const clear = alpha * filled < SOLID || ('blendMode' in thing && Number(thing.blendMode) > Phaser.BlendModes.NORMAL);
    if (thing instanceof Image || thing instanceof Sprite || thing instanceof NineSlice) return void out.push({ box, ground: () => artOf(thing), clear });
    // (a round or a jagged shape does not fill its box)
    if (!isText) return void out.push({ box, ground: () => (thing instanceof Shape && !(thing instanceof Rectangle) ? null : box), clear });
    if (thing instanceof Text && thing.style.backgroundColor) out.push({ box, ground: () => box });
    if (thing.text.trim()) out.push({ box: thing instanceof Text ? standsAt(thing, wordsIn(thing)) : box, text: thing.text });
  };
  for (const scene of game.scene.scenes) {
    if (!scene.sys.isVisible()) continue;
    scene.children.depthSort();
    scene.children.list.forEach((thing) => add(thing, 1, false));
  }
  return out;
}

/** The point of a scene's world under a point of the window (input.pointer, or what input.onPointer gives). */
export function worldAt(scene: Phaser.Scene, clientX: number, clientY: number): { x: number; y: number } {
  const cam = scene.cameras.main;
  const { x, y } = toLogical(clientX, clientY);
  const corner = cornerOf(cam);
  const k = renderZoom() / cam.zoom;
  return { x: corner.x + x * k, y: corner.y + y * k };
}
