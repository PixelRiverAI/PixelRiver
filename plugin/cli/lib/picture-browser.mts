// The browser for pictures a judge, a player or the builder looks at (the critic, targets and scene packets, `pixelriver
// look`, `pixelriver playtest step`): on the machine's graphics card when it has one, so they see the light, water and
// materials a player sees, else on SwiftShader; and what is said when such a picture shows no game. The scenario gate
// keeps its own renderer rules (gpu-check.mts, playtest.mts launchOptions): its frames must repeat between machines.
import { readFileSync } from 'node:fs';
import { errorMessage } from './guards.mts';
import { GPU_LAUNCH_TIMEOUT_MS, gpuCheckMode, MIN_DETAIL } from './gpu-check.mts';
import { loaderText } from './kit-driver.mts';
import { CliError, count } from './output.mts';
import { probeRenderer } from './page-watch.mts';
import type { RendererInfo } from './page-watch.mts';
import { gpuWanted, launchWebgl } from './playtest.mts';
import { analyzeFrame, decodePng, frameDetail } from './png.mts';
import type { ResolvedPlaywright } from './resolve-playwright.mts';
import { rendererInfo } from './scene-store.mts';
import type { Browser } from 'playwright';

type Env = Record<string, string | undefined>;

/**
 * Whether pictures are drawn on the graphics card: by default yes, and PIXELRIVER_PLAYTEST_GPU says otherwise (0: never; 1:
 * yes). Under node --test no, so a test's pictures are the same on every machine, unless the variable asks.
 */
export const wantsCard = (env: Env = process.env) => gpuWanted(env) || (gpuCheckMode(env) === 'auto' && gpuCheckMode(process.env) !== 'test');

/** The renderer's name as a sheet, a brief and a line say it: "GPU (NVIDIA GeForce RTX 4070, D3D11)", "SwiftShader (software)". */
export const rendererName = (r: RendererInfo | null | undefined): string => rendererInfo(r)?.label ?? 'renderer unknown';

/** A launched browser with the renderer it draws on; `note` says why a machine that was asked for its card draws in software. */
export type PictureBrowser = { browser: Browser; renderer: RendererInfo; note: string | null };

const firstLine = (err: unknown) => String(errorMessage(err) ?? err).split('\n')[0].slice(0, 160);

/**
 * Launch it: on the graphics card (wantsCard, or `gpu`), its renderer read; a machine without one, or whose card's launch
 * fails, gets the SwiftShader launch instead, never a slow software driver that calls itself a GPU. `dir`: the game
 * folder `pw` was resolved for (playtest.mts launchError says how to install a missing browser).
 */
export async function launchForPictures(pw: ResolvedPlaywright, { dir = null, env = process.env, gpu = wantsCard(env) }: { dir?: string | null; env?: Env; gpu?: boolean } = {}): Promise<PictureBrowser> {
  let note: string | null = null;
  if (gpu) {
    let browser: Browser | null = null;
    try {
      browser = await launchWebgl(pw.chromium, { gpu: true, timeout: GPU_LAUNCH_TIMEOUT_MS }, { pw, dir });
      const renderer = await probeRenderer(browser);
      if (renderer.software === false) return { browser, renderer, note };
      note = `no graphics card to draw on (the GPU launch ${renderer.webgl ? `gave ${renderer.webgl.slice(0, 80)}` : 'has no WebGL'}): drawn in software`;
    } catch (err) {
      note = `the browser did not start on the graphics card (${firstLine(err)}): drawn in software`;
    }
    await browser?.close().catch(() => {});
  }
  const browser = await launchWebgl(pw.chromium, { gpu: false }, { pw, dir });
  return { browser, renderer: await probeRenderer(browser), note };
}

/** The graphics card pictures would be drawn on here, or null (none, not asked for, or no browser to ask). */
export async function graphicsCard(pw: ResolvedPlaywright | null, { dir = null, env = process.env }: { dir?: string | null; env?: Env } = {}): Promise<RendererInfo | null> {
  if (!pw || !wantsCard(env)) return null;
  try {
    const b = await launchForPictures(pw, { dir, env, gpu: true });
    await b.browser.close().catch(() => {});
    return b.renderer.software === false ? b.renderer : null;
  } catch {
    return null; // the run that needs the browser says why it does not start
  }
}

/** Under this share of samples off the commonest colour a picture is one flat colour: a game of one small square on a plain ground has twenty times it. */
const FLAT_SHARE = 0.0002;
const FLAT_DETAIL = 0.001;

/** Whether a picture is blank: one flat colour, nothing on it. */
export function isBlank(frame: Parameters<typeof analyzeFrame>[0]): boolean {
  return analyzeFrame(frame).differingFraction <= FLAT_SHARE && frameDetail(frame, null).detail <= FLAT_DETAIL;
}

/** What is wrong with a picture; `empty`: it shows no game for sure (blank, a loader still up), else it only looks empty. */
export type Fault = { why: string; empty: boolean };

/**
 * What is wrong with a picture meant to show the game: a loader that was still up, or a page that did not say whether one
 * was (`loader`: kit-driver.mts loaderOn's words), blank, or almost
 * empty (99% of it one colour and hardly an edge: a line of boot text, or a very plain game); null for a good one.
 */
export function pictureFault(file: string, loader: string | null | undefined = null): Fault | null {
  if (loader) return { why: loaderText(loader), empty: true };
  try {
    const frame = decodePng(readFileSync(file));
    if (isBlank(frame)) return { why: 'is blank (one flat colour)', empty: true };
    return !analyzeFrame(frame).nonBlank && frameDetail(frame, null).detail < MIN_DETAIL ? { why: 'is almost empty (99% of it is one colour)', empty: false } : null;
  } catch (err) {
    return { why: `cannot be read (${firstLine(err)})`, empty: true };
  }
}

/** A key picture of a packet: its name, its size, the group it stands in (the title, the timed play shots, one key state) and its fault. */
export type KeyPicture = { name: string; size: string; group: string; fault: Fault | null };

/**
 * What the key pictures say: `refused`, the groups none of whose pictures shows the game at a size (a judge would score
 * an empty title or state), and `warned`, the other faulty ones: an empty picture in a group that has a good one (a fade
 * or a loading screen between two moments of play is a moment of the game), and an almost empty one, unless they all
 * are (a plain game looks like that).
 */
export function judgeKeyPictures(list: readonly KeyPicture[]): { refused: string[]; warned: string[] } {
  const groups = new Map<string, KeyPicture[]>();
  for (const p of list) groups.set(`${p.group}\n${p.size}`, [...(groups.get(`${p.group}\n${p.size}`) ?? []), p]);
  const refused: string[] = [];
  const warned: string[] = [];
  const plain = list.every((p) => p.fault !== null && !p.fault.empty);
  for (const pics of groups.values()) {
    const lost = pics.every((p) => p.fault?.empty === true);
    for (const p of pics) if (p.fault && !(plain && !p.fault.empty)) (lost ? refused : warned).push(`${p.name} at ${p.size} ${p.fault.why}`);
  }
  return { refused, warned };
}

/**
 * The refusal of a packet whose key pictures show no game: which, why, where they are to look at, and what to do. No
 * packet file is written, so no judge scores them.
 */
export function noGameRefusal(what: string, refused: readonly string[], { where, renderer, leaveOut }: { where: string; renderer: string; leaveOut: string }): CliError {
  const shown = refused.slice(0, 6).join('; ');
  return new CliError(
    `${what} refused, no judge gets it: ${count(refused.length, 'key picture')} show${refused.length === 1 ? 's' : ''} no game: ${shown}${refused.length > 6 ? `; +${refused.length - 6} more` : ''} (drawn on ${renderer}; the pictures are in ${where})`,
    1,
    { error: { code: 'pictures-blank', fix: `see one with pixelriver look <setup>; a loader still up: call the kit's setReady(true) only once the files a first frame needs are loaded, and take the loader off the page; blank on the graphics card but not in software (PIXELRIVER_PLAYTEST_GPU=0): a shader that gives NaN there, fix it first; ${leaveOut}; then make the packet again` } },
  );
}
