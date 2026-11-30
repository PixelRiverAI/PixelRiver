// `pixelriver bakeoff closeups <aspect> [--target-crop <png>] [--use-size <px>] [--script <file.json> --shot <name>
//   [--game-crop x,y,w,h] [--url U | --preview]] [--three-dir <dir>] [--gpu] [--rejudge [--reviewer …]]`: in-scene
// close-ups of a 3D bake-off's candidates (../services/bakeoff-closeups.mts), put first in each candidate's evidence;
// --rejudge then judges once more with them, and a tie that survives gets the owner's one page (closeups/tie.md).
// Also `ensureCloseups`, which `pixelriver bakeoff review` runs before judging a 3D bake-off whose close-ups do not cover every
// candidate's present model (made again after a candidate is added or replaced; all or none attached).
import { readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { count, usage } from '../output.mts';
import { errorMessage } from '../guards.mts';
import type { CommandContext } from './index.mts';
import { decodePng } from '../png.mts';
import { PLAYWRIGHT_INSTALL_STEPS, resolvePlaywright } from '../resolve-playwright.mts';
import { cropFrame } from '../sprite.mts';
import { attachCloseups, closeupPlan, closeupsCurrent, detachCloseups, is3d, makeCloseups, renderTurntables, scriptFor, writeTiePage } from '../services/bakeoff-closeups.mts';
import { currentBakeoff, fileReader, requireProject, saveBakeoff } from '../services/bakeoff.mts';
import { bakeoffError as fail } from '../services/bakeoff-judges.mts';
import { pixelriverHome } from '../services/home.mts';
import { projectRootOf } from '../services/extend.mts';
import type { JudgeAgain } from './bakeoff.mts';

/** What ensureCloseups reads of a context: the review's own call and the tests pass no more than this. */
type EnsureCtx = Pick<CommandContext, 'cwd'> & { flags?: CommandContext['flags']; env?: Record<string, string | undefined>; deps?: { renderCloseups?: ReturnType<typeof renderer>; resolvePlaywright?: typeof resolvePlaywright } };
type Ctx = CommandContext & EnsureCtx;

const VALUES = ['target-crop', 'use-size', 'script', 'shot', 'game-crop', 'three-dir', 'url', 'reviewer', 'agent-judge', 'seed'];
const BOOLEANS = ['gpu', 'rejudge', 'preview', 'browser'];

/**
 * The close-up flags as values: `--use-size` a whole number of pixels (16-1024), `--game-crop` four numbers x,y,w,h,
 * all fractions of the shot (each at most 1) or, when any value is above 1, all whole pixels. A bad value is a usage
 * error naming the flag.
 */
export function closeupFlags(f: Record<string, string | boolean>) {
  let useSize: number | null = null;
  if (f['use-size'] !== undefined) {
    useSize = Number(f['use-size']);
    if (!Number.isInteger(useSize) || useSize < 16 || useSize > 1024) usage('--use-size takes a whole number of pixels from 16 to 1024');
  }
  let gameCrop: number[] | null = null;
  if (typeof f['game-crop'] === 'string') {
    gameCrop = f['game-crop'].split(',').map((v) => (v.trim() === '' ? NaN : Number(v)));
    const pixels = gameCrop.some((v) => v > 1);
    if (gameCrop.length !== 4 || gameCrop.some((v) => !Number.isFinite(v) || v < 0 || (pixels && !Number.isInteger(v))) || !(gameCrop[2] > 0 && gameCrop[3] > 0)) usage('--game-crop takes x,y,w,h: four numbers, all fractions of the shot (0-1) or all whole pixels, with a width and height above 0');
  }
  return { useSize, gameCrop };
}

/**
 * A --game-crop box in pixels of `img`: fractions when every value is at most 1, else pixels. A box that reaches past
 * the shot's right or bottom edge is a usage error naming the shot's size.
 */
export function cropBox(gameCrop: number[], img: ReturnType<typeof decodePng>) {
  const fractions = gameCrop.every((v) => v <= 1);
  const [x, y, w, h] = gameCrop.map((v, i) => Math.round(fractions ? v * (i % 2 ? img.height : img.width) : v));
  const box = { x, y, width: Math.max(1, w), height: Math.max(1, h) };
  if (box.x + box.width > img.width || box.y + box.height > img.height) {
    usage(`--game-crop ${gameCrop.join(',')} reaches past the shot (${img.width}x${img.height} px): x+w and y+h must stay inside it`);
  }
  return box;
}

/** The renderer for a plan: a turntable in a browser, or the game's own scripted shot per candidate. */
function renderer({ root, cwd, env, gpu, shot, gameCrop, target, findPlaywright = resolvePlaywright }: {
  root: string; cwd: string; env: Record<string, string | undefined>; gpu: boolean; shot: string | null; gameCrop: number[] | null;
  target: { url: string | null; preview: boolean }; findPlaywright?: typeof resolvePlaywright;
}): Parameters<typeof makeCloseups>[2]['render'] {
  return async (candidates, plan, rig, useSize) => {
    const pw = findPlaywright(root);
    if (!pw) throw fail('Playwright is not resolvable from the game, so no close-ups can be rendered', 'closeups-no-playwright', PLAYWRIGHT_INSTALL_STEPS);
    const { launchWebgl } = await import('../playtest.mts');
    const browser = await launchWebgl(pw.chromium, gpu ? { gpu: true } : {}, { pw, dir: root });
    try {
      if (plan.method === 'turntable') return await renderTurntables(browser, { threeDir: plan.three.dir, candidates, rig, useSize });
      // scripted: the game's own scene, one page load per candidate, the shot cropped to the part (--game-crop)
      const { resolveKitTarget, runScript, servesFiles } = await import('../kit-driver.mts');
      const { parseJsonText, parseScript } = await import('../scenario-spec.mts');
      const raw = parseJsonText(readFileSync(path.resolve(root, plan.script), 'utf8'), plan.script);
      const kit = await resolveKitTarget({ cwd, url: target.url, preview: target.preview, env });
      const out: Awaited<ReturnType<ReturnType<typeof renderer>>> = {};
      try {
        for (const c of candidates) {
          const file = `/${path.relative(root, c.model).split(path.sep).join('/')}`;
          const script = parseScript(scriptFor(raw, { label: c.label, file }));
          const name = shot ?? script.steps.find((s) => s.kind === 'screenshot')?.name;
          // the run's own output is scratch: only the decoded shot is kept (in the strip), so the folder goes after
          const outDir = path.join(path.dirname(c.model), '..', 'closeup-run');
          let img = null;
          try {
            const run = await runScript(browser, kit.url, script, { outDir, seed: script.seed ?? 1, staticBuild: servesFiles(kit), audio: false, at: { shot: name, onShot: () => ({}) } });
            const shotFile = run?.steps?.find((s) => s.file && path.basename(s.file).startsWith(name))?.file;
            if (shotFile) img = decodePng(readFileSync(shotFile));
          } finally {
            try {
              rmSync(outDir, { recursive: true, force: true });
            } catch {
              // a held file leaves scratch behind; the next run replaces it
            }
          }
          if (!img) continue;
          if (gameCrop) img = cropFrame(img, cropBox(gameCrop, img));
          out[c.label] = { renders: [{ angle: null, img }] };
        }
      } finally {
        await kit.stop().catch(() => {});
      }
      return out;
    } finally {
      await browser.close().catch(() => {});
    }
  };
}

/**
 * Make and attach the close-ups of a 3D bake-off; null (with why) when it is not 3D or no method fits. Never throws
 * when `quiet` (the review's own call): a failure becomes the note.
 */
export async function ensureCloseups(ctx: EnsureCtx, aspect: string, { quiet = false, force = false }: { quiet?: boolean; force?: boolean } = {}) {
  const root = requireProject(projectRootOf(ctx.cwd));
  const env = ctx.env ?? process.env;
  const f = ctx.flags ?? {};
  let b: ReturnType<typeof currentBakeoff> = null;
  let wasCurrent = false;
  // close-ups that no longer cover every candidate's present model come out, so the judge sees like with like
  const detach = () => {
    try {
      return b ? detachCloseups(b, (x) => saveBakeoff(x, pixelriverHome(env))).length : 0;
    } catch {
      return 0;
    }
  };
  try {
    b = currentBakeoff(root, aspect);
    if (!b || !is3d(b.data)) return { made: null, note: null };
    wasCurrent = closeupsCurrent(b);
    // made again whenever a candidate was added, replaced or re-made since (closeupsCurrent), not once per bake-off
    if (!force && wasCurrent) return { made: null, note: null };
    const plan = closeupPlan(root, b, { script: typeof f.script === 'string' ? f.script : null, threeDir: typeof f['three-dir'] === 'string' ? path.resolve(ctx.cwd, f['three-dir']) : null });
    if (!plan.method) {
      const n = wasCurrent ? 0 : detach();
      return { made: null, note: `no in-scene close-ups: ${plan.why}${n ? `; the close-ups of ${count(n, 'candidate')} were taken out (they no longer covered every candidate)` : ''}` };
    }
    const { useSize, gameCrop } = closeupFlags(f);
    // --target-crop is read like every other file the bake-off takes: inside the project, relative to the cwd
    const crop = typeof f['target-crop'] === 'string' ? fileReader(root, pixelriverHome(env), env, ctx.cwd)(f['target-crop']).real : null;
    const made = await makeCloseups(root, b, {
      crop,
      useSize,
      script: plan.method === 'scripted' ? plan.script : null,
      threeDir: plan.three?.dir ?? null,
      render: ctx.deps?.renderCloseups ?? renderer({ root, cwd: ctx.cwd, env, gpu: f.gpu === true, shot: typeof f.shot === 'string' ? f.shot : null, gameCrop, target: { url: typeof f.url === 'string' ? f.url : null, preview: f.preview === true }, ...(ctx.deps?.resolvePlaywright ? { findPlaywright: ctx.deps.resolvePlaywright } : {}) }),
    });
    const home = pixelriverHome(env);
    attachCloseups(b, made.files, (x) => saveBakeoff(x, home));
    return { made, note: null };
  } catch (err) {
    // close-ups that still cover every candidate's present model stay when a forced remake fails
    const n = wasCurrent ? 0 : detach();
    if (!quiet) throw err;
    return { made: null, note: `no in-scene close-ups: ${String(errorMessage(err) ?? err).split('\n')[0]}${n ? `; the older close-ups of ${count(n, 'candidate')} were taken out` : ''}` };
  }
}

/** `pixelriver bakeoff closeups <aspect>`; `review` is commands/bakeoff.mts's review subcommand (for --rejudge). */
export async function closeups(ctx: Ctx, { review }: { review: JudgeAgain }) {
  for (const [k, v] of Object.entries(ctx.flags)) {
    if (['json', 'cwd', 'help'].includes(k)) continue;
    if (BOOLEANS.includes(k)) continue;
    if (!VALUES.includes(k) || typeof v !== 'string') usage(`pixelriver bakeoff closeups takes ${[...VALUES, ...BOOLEANS].map((x) => `--${x}`).join(', ')}`);
  }
  const [aspect, ...extra] = ctx.argv;
  if (!aspect || extra.length) usage('usage: pixelriver bakeoff closeups <aspect> [--target-crop <png>] [--use-size <px>] [--script <file.json> --shot <name> [--game-crop x,y,w,h]] [--three-dir <dir>] [--gpu] [--rejudge]');
  const root = requireProject(projectRootOf(ctx.cwd));
  const current = currentBakeoff(root, aspect);
  if (!current) throw fail(`no bake-off for "${aspect}"`, 'bakeoff-not-found', 'pixelriver bakeoff show <aspect> names the aspects with a bake-off');
  if (!is3d(current.data)) throw fail(`the bake-off for "${aspect}" judges no 3D models: close-ups are for model candidates`, 'closeups-not-3d');
  const r = await ensureCloseups(ctx, aspect, { force: true });
  if (!r.made) throw fail(r.note ?? `no in-scene close-ups were made for "${aspect}"`, 'closeups-no-method');
  const m = r.made;
  const rel = (f: string) => path.relative(root, f).split(path.sep).join('/');
  const lines = [
    `${aspect}: in-scene close-ups by ${m.method} (${m.why})`,
    `beside: ${m.crop} (${m.cropBy}); use size ${m.useSize} px (${m.useSizeWhy}); light rig from the crop: key ${m.rig.key} x${m.rig.keyIntensity}, fill ${m.rig.fill}, ground ${m.rig.ground}, background ${m.rig.background}`,
    `strips (first in each candidate's evidence now): ${Object.entries(m.files).map(([k, f]) => `${k} ${rel(f)}`).join(', ')}; every candidate: ${rel(m.sheet)}`,
    'Look at the sheet yourself before judging anything on it.',
  ];
  if (!ctx.flags.rejudge) {
    lines.push(`re-judge with them: pixelriver bakeoff closeups ${aspect} --rejudge`);
    return { data: m, text: lines.join('\n') };
  }
  const b = currentBakeoff(root, aspect);
  // the bake-off is there: line 175 throws without one, and ensureCloseups above only saves it again
  const last = (b!.data.reviews ?? []).at(-1);
  const reviewer = typeof ctx.flags.reviewer === 'string' ? ctx.flags.reviewer : last?.reviewer?.requested ?? 'auto';
  const flags = { reviewer, ...(ctx.flags.browser === false ? { browser: false } : {}), ...Object.fromEntries(['agent-judge', 'seed'].filter((k) => typeof ctx.flags[k] === 'string').map((k) => [k, ctx.flags[k]])) };
  const rv = await review({ ...ctx, argv: [aspect], flags });
  lines.push('', `re-judged with the close-ups (reviewer ${reviewer}):`, rv.text);
  const after = currentBakeoff(root, aspect);
  // the bake-off is there: line 175 throws without one, and the review above only saves it again
  const now = (after!.data.reviews ?? []).at(-1);
  if (now?.agent?.tie && now.status === 'pending') {
    // after.data was read above, so after is set here
    const page = writeTiePage(after!, now, m);
    lines.push(`still a tie: the owner decides. Their one page: ${rel(page.md)} (${page.png ? rel(page.png) : 'no sheet'}); pixelriver status lists it until a pick is recorded`);
  }
  return { data: { closeups: m, review: rv.data }, text: lines.join('\n'), exitCode: rv.exitCode ?? 0 };
}
