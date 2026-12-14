// `pixelriver recipe capture <asset> [--as <id>] [--json]`: a draft recipe from the hand steps that made an asset
// (../recipes/capture.mts walks the receipts back and drafts it), written to the game's pixelriver/recipes/<id>/ (the id
// by default from the kind words of the custom run that made it, else from the asset's name). It never writes over a folder that is there (nor one that differs only by case),
// through a link, or a file over the size limit, and a write that fails part way removes what it wrote. Then it checks
// the draft and prints its strip (recipe show), what it could not capture, the one edit that makes it reusable, the
// check types whose input its result meets, that its prompts are published with the game, and what to run next.
import { existsSync, lstatSync, mkdirSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isRecord } from '../guards.mts';
import { CliError, count, escapeLine, usage } from '../output.mts';
import { linkOnTheWay, toPosix } from '../paths.mts';
import { draftRecipe, captureId, kindId, readCaptureSource, walkBack, walkKind } from '../recipes/capture.mts';
import { checkRecipe } from '../recipes/check.mts';
import { hashFile } from '../recipes/hash.mts';
import { stepType } from '../recipes/step-types.mts';
import { GAME_RECIPES_DIR, isRecipeId, loadRecipe, MAX_RECIPE_FILE_BYTES, MAX_RECIPE_ID, personalRecipesDir } from '../recipes/recipe-file.mts';
import { gameRoot } from './library.mts';
import { notRunnable } from './recipe.mts';

const USAGE = 'usage: pixelriver recipe capture <asset> [--as <id>] [--json]';
const e = (v: unknown) => escapeLine(v);
const refuse = (message: string, code: string, fix: string) => new CliError(message, 1, { error: { code, fix } });

/** The asset as a project path: a regular file inside the game, or a refusal. */
function assetOf(root: string, cwd: string, word: string): { rel: string; abs: string } {
  const abs = path.resolve(cwd, word);
  const rel = path.relative(root, abs);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw refuse(`${e(word.slice(0, 120))} is not inside the game`, 'capture-outside', 'name an asset inside the game folder');
  let file = false;
  try {
    file = lstatSync(abs).isFile();
  } catch {
    file = false;
  }
  if (!file) throw refuse(`${e(toPosix(rel))} is no file`, 'capture-no-file', 'name the asset file itself (pixelriver library lists the game\'s assets)');
  return { rel: toPosix(rel), abs };
}

export async function capture(cwd: string, words: string[], asFlag: string | boolean | undefined, env: Readonly<Record<string, string | undefined>> = process.env): Promise<{ data: Record<string, unknown>; text: string }> {
  if (words.length !== 1) usage(`pixelriver recipe capture takes one asset. ${USAGE}`);
  if (asFlag === true || asFlag === '') usage(`--as takes the new recipe's id. ${USAGE}`);
  const root = gameRoot(cwd);
  const asset = assetOf(root, cwd, words[0]);
  // a shipped recipe's id, the person's own or the game's own is never taken unasked: the default gets -captured, and
  // --as a shipped or a personal one is refused (the capture would take its place for this game)
  const personal = personalRecipesDir(env);
  const shipped = (x: string) => loadRecipe(x, { root: null }) !== null;
  const theirs = (x: string) => loadRecipe(x, { root: null, personal })?.source === 'personal';
  const taken = (x: string) => shipped(x) || loadRecipe(x, { root, personal }) !== null;
  // with no --as, a custom run's kind words name the recipe (the asset's name else): it makes more of that kind
  const source = readCaptureSource(root);
  const early = typeof asFlag === 'string' ? null : walkBack(source, asset.rel, hashFile(asset.abs).hash);
  const kind = early ? walkKind(early) : null;
  const id = typeof asFlag === 'string' ? asFlag : kind !== null ? kindId(kind, taken) : captureId(asset.rel, taken);
  if (typeof asFlag === 'string' && isRecipeId(id) && shipped(id)) throw refuse(`${id} is a recipe shipped with PixelRiver, and a capture under its id would take its place for this game`, 'capture-shadows', `capture under another id (--as ${id}-captured), or make the game's own copy of the shipped one to change it: pixelriver recipe copy ${id}`);
  if (typeof asFlag === 'string' && isRecipeId(id) && theirs(id)) throw refuse(`${id} is a recipe of your own, and a capture under its id would take its place for this game`, 'capture-shadows', `capture under another id (--as ${id}-captured)`);
  if (!isRecipeId(id)) usage(`"${e(id.slice(0, 60))}" is not a recipe id (lower-case letters, digits and hyphens, starting with a letter, at most ${MAX_RECIPE_ID}, and no reserved name): pass --as <id>. ${USAGE}`);
  const rel = `${toPosix(GAME_RECIPES_DIR)}/${id}`;
  const recipesDir = path.join(root, GAME_RECIPES_DIR);
  let siblings: string[] = [];
  try {
    siblings = readdirSync(recipesDir);
  } catch {
    siblings = [];
  }
  const there = siblings.find((n) => n.toLowerCase() === id.toLowerCase());
  if (there) throw refuse(`${toPosix(GAME_RECIPES_DIR)}/${e(there)}/ is there already, and a capture never writes over a folder`, 'recipe-exists', `capture it under another id: pixelriver recipe capture ${e(words[0])} --as <new id>`);

  const walk = early ?? walkBack(source, asset.rel, hashFile(asset.abs).hash);
  const draft = draftRecipe(walk, { id, asset: asset.rel, root });
  const files = Object.entries(draft.files).map(([name, text]) => ({ rel: name, text }));
  for (const f of files) {
    const link = linkOnTheWay(root, `${rel}/${f.rel}`);
    if (link) throw refuse(`${e(link)} is a symbolic link or junction, and a capture never writes through one`, 'recipe-link', `put a real folder at ${e(link)}, or capture under another id`);
    if (Buffer.byteLength(f.text) > MAX_RECIPE_FILE_BYTES) throw refuse(`${rel}/${f.rel} would be ${Buffer.byteLength(f.text)} bytes, more than the ${MAX_RECIPE_FILE_BYTES} a recipe file may have`, 'recipe-too-large', 'capture an asset made by fewer or shorter steps, or write the recipe by hand');
  }
  const target = path.join(recipesDir, id);
  const written: string[] = [];
  const made: string[] = [];
  try {
    mkdirSync(recipesDir, { recursive: true });
    // the folder is made here, never found: one that appeared meanwhile is not written into
    mkdirSync(target);
    made.push(target);
    for (const f of files) {
      const abs = path.join(target, ...f.rel.split('/'));
      if (!existsSync(path.dirname(abs))) {
        mkdirSync(path.dirname(abs));
        made.push(path.dirname(abs));
      }
      writeFileSync(abs, f.text, { flag: 'wx' });
      written.push(abs);
    }
  } catch (err) {
    for (const abs of written) {
      try {
        unlinkSync(abs);
      } catch {
        // already gone
      }
    }
    for (const dir of made.reverse()) {
      try {
        rmdirSync(dir);
      } catch {
        // not empty or gone
      }
    }
    throw refuse(`the capture to ${rel}/ stopped part way (${err instanceof Error ? err.message : String(err)}); what it had written is removed`, 'recipe-capture-failed', 'check the folder can be written and is not there, then capture again');
  }

  const folder = loadRecipe(id, { root, personal });
  const checked = folder ? checkRecipe(folder, { find: (x) => loadRecipe(x, { root, personal }) }) : null;
  const cannot = checked?.recipe ? notRunnable(checked.recipe) : [];
  const shown: unknown = await (await import('./recipe.mts')).run({ argv: ['show', id], rawArgv: ['show', id], flags: {}, cwd: root, json: false, stdout: { write: () => true }, stderr: { write: () => true }, env: { ...env } });
  const said = isRecord(shown) ? shown.text : undefined;
  const strip = typeof said === 'string' ? said : '';
  const r = draft.report;
  const data = {
    id, dir: rel, asset: asset.rel, files: files.map((f) => `${rel}/${f.rel}`), receipts: r.receipts, steps: r.steps,
    ok: checked?.ok ?? false, problems: checked?.problems ?? [], notRunnable: cannot,
    said: r.said, leftOut: r.leftOut, resolved: r.resolved, removed: r.removed, reusable: r.reusable, checks: r.checks,
  };
  const lines = [
    `captured ${asset.rel} as recipe ${id} in ${rel}/: ${count(r.steps.length, 'step')} from ${count(r.receipts.length, 'receipt')}; it is a draft, not proven yet`,
    '',
    strip,
    '',
    ...(checked && !checked.ok ? checked.problems.map((p) => `problem: ${e(p.code)}: ${e(p.message)} (fix: ${e(p.fix)})`) : []),
    ...cannot.map((c) => `warning: step ${c.step} runs ${c.type}, a step type this version of PixelRiver cannot run yet`),
    ...[...r.said, ...r.resolved, ...r.leftOut].map((x) => `not captured as it was: ${e(x)}`),
    ...r.removed.map((x) => `removed from ${x.file}: ${x.kind}, now ${x.placeholder}: write what belongs there (or delete it) before the draft passes recipe check`),
    ...(r.reusable ? [`to make it reusable: ${r.reusable}`] : []),
    r.checks.length ? `a check its result can take: ${r.checks.join(', ')} (a check run by hand leaves no receipt, so none was captured: add one to the draft)` : 'no check type takes its result as it is',
    'its prompts and values are published with the game (pixelriver/recipes/ is committed)',
    `next: pixelriver recipe check ${id}, then pixelriver recipe run ${id}${r.steps.some((x) => x.type !== null && stepType(x.type)?.paid) ? ' --trial' : ''} to prove it`,
    // what the removal does not look for, said once, last
    'Names of people, hosts and projects are not looked for: read the prompts before you commit them.',
  ];
  return { data, text: lines.join('\n') };
}
