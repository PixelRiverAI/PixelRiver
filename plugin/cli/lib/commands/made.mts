// `pixelriver made <file>… --tool <name> --what "<words>" [--from <file>]… [--by agent|person]`: the record of work
// PixelRiver could not see (Blender driven through its MCP, a host's own image tool, a file written by hand). It writes a
// sealed one-step receipt of the `hand` step type (who did it, the tool and the words in its details, each input file
// and each output file with its content hash, when) and a provenance record of each file naming that receipt, so
// `pixelriver library`, the Workshop's Library and `recipe capture` read it as they read a command's own receipt.
//
// `--tool` takes any words, read by services/tool-source.mts (as a `custom` recipe run's `tool` input is): a capability
// on a provider card (`blender.mcp`, `codex-native-image.host`), or a provider whose card has one capability, records
// that card's licence entry for the plan in use; any other words are recorded as said, the licence not known (services
// licenses then says so).
//
// `pixelriver made <file or folder>… --brought [--what "<words>"]`: files that were in the game before PixelRiver tracked
// them (an onboarded game, one made with an older PixelRiver). Each media file named, or under a folder named (one
// already recorded there is left as it is, and said), is recorded in one hand receipt as brought in: its origin, who made
// it and its licence not known (provider `brought`, the owner's to answer), the words kept when given.
//
// A file whose record `pixelriver run` wrote by itself (its hand receipt marked `auto`: the program ran while the file
// appeared) is recorded again: the new receipt takes its place and the record names it. Every other record refuses.
// Each path is recorded with its name as it is on disk (a path typed in another letter case, or with backslashes,
// records the real name).
//
// Refused, before anything is written: no file (`made-no-file`, also for a file that is not there), a file outside the
// game (`made-outside`: outside the project, or under `.pixelriver/` or `pixelriver/`, which hold scratch and records,
// never game files), a folder without --brought (`made-folder`), a file a run, a receipt or a record already names
// (`made-recorded`, saying which), no `--tool` (`made-no-tool`), no `--what` (`made-no-what`), and --tool, --by or --from
// with --brought (`made-brought`: nothing is known of where such a file came from). A `--from` file that is not there is
// `made-no-file` too.
import { lstatSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { collectRepeated } from '../args.mts';
import { argWord, CliError, count, escapeLine, usage } from '../output.mts';
import { foldCase, toPosix } from '../paths.mts';
import { libraryData } from '../recipes/library.mts';
import type { LibraryAsset } from '../recipes/library.mts';
import { readRun, writeStepReceipt } from '../recipes/receipts.mts';
import type { ProviderRef, Who } from '../recipes/receipts.mts';
import { CUSTOM_RECIPE } from '../recipes/recipe-file.mts';
import { HAND_STEP } from '../recipes/step-types.mts';
import { shippedMedia } from '../services/licenses.mts';
import { readAssetMeta, symlinkInChain, writeAssetMeta } from '../services/provenance.mts';
import { toolSource } from '../services/tool-source.mts';
import type { Cards, ToolSource } from '../services/tool-source.mts';
import type { CommandContext, CommandResult } from './index.mts';
import { gameRoot } from './library.mts';

export const USAGE = 'usage: pixelriver made <file>… --tool <name> --what "<what was done>" [--from <file>]… [--by agent|person], or pixelriver made <file or folder>… --brought [--what "<words>"]';
/** The longest `--tool` and `--what`, in characters. */
const MAX_TOOL = 120;
const MAX_WHAT = 2000;
/** The provider of a record of a file brought into the game, whose origin is not known. */
export const BROUGHT = 'brought';

type MadeContext = CommandContext & { env?: Record<string, string | undefined>; deps?: { cards?: Cards; now?: Date } };

const refuse = (message: string, code: string, fix: string) => new CliError(message, 1, { error: { code, fix } });
/** A flag's words on one line, or null when not given (a flag given twice keeps its last value, as the parser does). */
const words = (v: string | boolean | undefined): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const oneLine = (s: string) => !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(s);

/**
 * A project-relative path with each part named as it is on disk (`PUBLIC/Sprites/HERO.PNG` is `public/sprites/hero.png`
 * where the file system ignores case): the exact name when a folder holds it, else the one name that differs only in
 * case. A part no folder holds stays as given.
 */
export function onDiskRel(root: string, rel: string): string {
  const out: string[] = [];
  for (const part of rel.split('/')) {
    let names: string[] = [];
    try {
      names = readdirSync(path.join(root, ...out));
    } catch {
      names = [];
    }
    const folded = names.filter((n) => n.toLowerCase() === part.toLowerCase());
    out.push(names.includes(part) ? part : folded.length === 1 ? folded[0] : part);
  }
  return out.join('/');
}

/**
 * A file (or, `folder`, a folder) a command line names, as the project sees it, or a refusal: there, a regular file (or
 * a folder), reached through no link, its path as it is on disk.
 */
function placeOf(root: string, cwd: string, given: string, what: 'file' | 'input', folder = false): { abs: string; rel: string | null; dir: boolean } {
  const typed = path.resolve(cwd, given);
  const raw = path.relative(root, typed);
  const inside = raw !== '' && !raw.startsWith('..') && !path.isAbsolute(raw);
  const rel = inside ? onDiskRel(root, toPosix(raw)) : null;
  const abs = rel !== null ? path.join(root, ...rel.split('/')) : typed;
  const shown = rel ?? path.basename(typed);
  let st;
  try {
    st = rel !== null && symlinkInChain(root, rel.split('/')) !== null ? null : lstatSync(abs);
  } catch {
    st = null;
  }
  if (st?.isDirectory() && rel !== null && what === 'file') {
    if (folder) return { abs, rel, dir: true };
    throw refuse(`${escapeLine(shown)} is a folder, so nothing is recorded: pixelriver made names the files that were made`, 'made-folder', `name each file (pixelriver made <file>… --tool <name> --what "<words>"); files that were in the game before PixelRiver tracked them are recorded a folder at a time: pixelriver made ${argWord(shown)} --brought`);
  }
  if (!st || !st.isFile()) throw refuse(`${escapeLine(shown)} is not a file${what === 'input' ? ' (a --from input)' : ''}, so nothing is recorded`, 'made-no-file', `name ${what === 'input' ? 'each file it was made from' : 'the files that were made'} by their paths (a regular file, reached through no link)`);
  return { abs, rel, dir: false };
}

/**
 * The hand receipt `pixelriver run` wrote by itself for a file (marked `auto` in its details), when the file's record
 * names it: `pixelriver made` may record that file again, its new receipt taking that one's place. Null for any other
 * record.
 */
export function autoRecord(root: string, asset: LibraryAsset): string | null {
  const newest = asset.receipts[0];
  if (!newest || newest.type !== HAND_STEP || newest.recipe) return null;
  const rec = readAssetMeta(root, asset.path);
  const link = rec && typeof rec.receipt === 'object' && rec.receipt !== null && 'run' in rec.receipt ? rec.receipt.run : null;
  if (link !== newest.id) return null;
  const fin = readRun(root, newest.id)?.events.find((e) => e.type === 'step-finished');
  const details = fin?.details;
  return typeof details === 'object' && details !== null && 'auto' in details && details.auto === true ? newest.id : null;
}

/** What a hand receipt records besides its files: see recordHand. */
export type HandSpec = {
  outs: ReadonlyArray<{ abs: string; rel: string }>; froms: ReadonlyArray<{ abs: string }>;
  /** The tool's words (null for a brought file); `source`, when given, is what they name (else read with toolSource). */
  tool: string | null; source?: ToolSource | null;
  what: string; by: Exclude<Who, 'cli'>; env: Record<string, string | undefined>; cards?: Cards; now: Date;
  /** The provider whose key the program ran with (`run --with`), named when its capability cannot be told. */
  provider?: string | null;
  /** In the game before PixelRiver tracked it: origin, maker and licence not known. */
  brought?: boolean;
  /** Written by `pixelriver run` itself, for the files that appeared while its program ran. */
  auto?: boolean;
  /** The `auto` receipts this one takes the place of. */
  replaces?: readonly string[];
};

/**
 * Writes the record of hand work: one sealed receipt of the `hand` step (the files read and written, the tool and the
 * words in its details, `auto` when `pixelriver run` wrote it, `brought` for a file of unknown origin) and a provenance
 * record of each written file naming it. The record's provider is the card the tool names (with its licence), else the
 * provider whose key a program ran with, else `brought` for a brought file, else who did it (licence not known).
 * `run --app` and `run --with` record what their program wrote through it too. The caller has checked the files (in the
 * game, regular, none recorded but by an `auto` receipt it names in `replaces`).
 */
export function recordHand(root: string, spec: HandSpec) {
  const { outs, froms, tool, what, by, env, now, brought = false, auto = false, replaces = [] } = spec;
  const source = spec.source !== undefined ? spec.source : brought || tool === null ? null : toolSource(root, tool, env, spec.cards);
  const id = source?.provider ?? spec.provider ?? (brought ? BROUGHT : by);
  // the receipt's provider: the card the tool names, else the provider or who did it (no licence: not known)
  const provider: Partial<ProviderRef> = source ? { id: source.provider, capability: source.capability, model: null, plan: source.plan, ...(source.license ? { license: source.license } : {}) } : { id, capability: null, model: null };
  const receipt = writeStepReceipt(root, {
    type: HAND_STEP,
    who: by,
    options: {},
    inputs: froms.map((f) => ({ name: 'from', file: f.abs })),
    outputs: outs.map((o) => ({ name: 'file', file: o.abs })),
    provider,
    details: { tool, what, ...(brought ? { brought: true } : {}), ...(auto ? { auto: true } : {}), ...(replaces.length ? { replaces: [...replaces] } : {}) },
    startedAt: now,
    finishedAt: now,
  }, { now });
  const records: string[] = [];
  outs.forEach((o, i) => {
    const out = receipt.outputs[i];
    records.push(toPosix(path.relative(root, writeAssetMeta(root, o.rel, {
      provider: id,
      ...(source ? { capability: source.capability, ...(source.plan ? { plan: source.plan } : {}), ...(source.license ? { license: source.license } : {}) } : {}),
      request: { method: null, url: null, summary: brought ? { how: what, by: 'not known', origin: 'not known' } : { how: what, ...(tool !== null ? { tool } : {}), by } },
      receipt: { run: receipt.run, step: receipt.step, output: out.name, ...(out.index !== undefined ? { index: out.index } : {}), digest: receipt.digest },
    }, { now }))));
  });
  return { receipt, records, source };
}

/** A file in the game: not outside the project, not under `.pixelriver/` or `pixelriver/`; else the refusal. */
function inGame(p: { abs: string; rel: string | null }): string {
  const top = p.rel?.split('/')[0].toLowerCase();
  if (p.rel !== null && top !== '.pixelriver' && top !== 'pixelriver') return p.rel;
  throw refuse(`${escapeLine(p.rel ?? path.basename(p.abs))} is not in the game (${p.rel === null ? 'it is outside the project' : `${top}/ holds ${top === 'pixelriver' ? 'records' : 'scratch'}, never game files`}), so nothing is recorded`, 'made-outside', 'move the file to where the game loads it (public/…, src/assets/…), then record it there');
}

/** The refusal of a file something records already, saying which and what to do instead. */
function recordedRefusal(a: LibraryAsset): CliError {
  const newest = a.receipts[0];
  const which = newest?.recipe ? `run ${newest.id} of recipe ${newest.recipe}` : newest ? `receipt ${newest.id} (${newest.type ?? 'a command'})` : `its provenance record (${a.record?.provider ?? 'a record'}${a.record?.capability ? ` ${a.record.capability}` : ''})`;
  return refuse(`${escapeLine(a.path)} is recorded already by ${which}, so pixelriver made does not record it again`, 'made-recorded', `pixelriver receipt show ${argWord(a.path)} shows how it was made; a new version of it made by hand: write it to a new path and record it with --from ${argWord(a.path)}${newest?.recipe ? `; a re-make of the run's result: pixelriver recipe fork ${newest.id} --at <step>` : ''}`);
}

export async function run(ctx: MadeContext): Promise<CommandResult> {
  const env = ctx.env ?? process.env;
  const raw = Array.isArray(ctx.rawArgv) ? ctx.rawArgv : [];
  const brought = ctx.flags.brought === true;
  if (!ctx.argv.length) throw refuse('no file was named, so nothing is recorded', 'made-no-file', `name the files that were made: ${USAGE.replace('usage: ', '')}`);
  const froms = collectRepeated(raw, 'from');
  if (brought && (ctx.flags.tool !== undefined || ctx.flags.by !== undefined || froms.length)) throw refuse(`--brought records files whose origin is not known, so ${ctx.flags.tool !== undefined ? '--tool' : ctx.flags.by !== undefined ? '--by' : '--from'} is not taken with it, and nothing is recorded`, 'made-brought', 'files that were in the game before PixelRiver tracked them: pixelriver made <file or folder>… --brought [--what "<words>"]; work just done: pixelriver made <file>… --tool <name> --what "<words>"');
  const by = ctx.flags.by === undefined ? 'agent' : ctx.flags.by;
  if (by !== 'agent' && by !== 'person') usage(`--by is agent or person (who made the files). ${USAGE}`);
  const tool = brought ? null : words(ctx.flags.tool);
  if (!brought && (tool === null || tool.length > MAX_TOOL || !oneLine(tool))) throw refuse(tool === null ? 'no --tool says what made the files, so nothing is recorded' : `--tool is one line of at most ${MAX_TOOL} characters`, 'made-no-tool', '--tool <name>: a capability on a card (blender.mcp, codex-native-image.host), an app, or your own words (hand-written script); files that were in the game before PixelRiver tracked them: --brought');
  const said = words(ctx.flags.what);
  if ((!brought && said === null) || (said !== null && (said.length > MAX_WHAT || !oneLine(said)))) throw refuse(said === null ? 'no --what says what was done, so nothing is recorded' : `--what is one line of at most ${MAX_WHAT} characters`, 'made-no-what', '--what "<what was done, so another agent could do it again>"');
  const what = said ?? 'in the game before PixelRiver tracked it: where it came from is not known';
  const root = gameRoot(ctx.cwd);
  const now = ctx.deps?.now ?? new Date();

  // the files: each in the game, each a regular file (with --brought, a folder's media files), none named twice
  const named: Array<{ abs: string; rel: string }> = [];
  const found: Array<{ abs: string; rel: string }> = [];
  for (const f of ctx.argv) {
    const p = placeOf(root, ctx.cwd, f, 'file', brought);
    const rel = inGame(p);
    if (p.dir) for (const m of shippedMedia(root, [rel])) found.push({ abs: path.join(root, ...m.split('/')), rel: m });
    else named.push({ abs: p.abs, rel });
  }
  const outs: Array<{ abs: string; rel: string }> = [];
  for (const o of [...named, ...found]) if (!outs.some((x) => foldCase(x.rel) === foldCase(o.rel))) outs.push(o);
  // a file something names already: its record or receipt says how it was made; a record `pixelriver run` wrote by
  // itself is taken over; a file a folder holds that is recorded is left as it is (and said)
  const lib = libraryData(root, { only: { paths: outs.map((o) => o.rel) } });
  const replaces = new Set<string>();
  const left: string[] = [];
  for (const a of lib.assets) {
    const auto = autoRecord(root, a);
    if (auto !== null) {
      replaces.add(auto);
      continue;
    }
    const places = [a.path, ...a.movedFrom].map((p) => foldCase(p));
    if (named.some((n) => places.includes(foldCase(n.rel)))) throw recordedRefusal(a);
    left.push(...places);
  }
  const todo = outs.filter((o) => !left.includes(foldCase(o.rel)));
  const kept = lib.assets.filter((a) => left.includes(foldCase(a.path))).map((a) => a.path);
  if (!todo.length) throw refuse(`${found.length ? 'every media file under the folders named is recorded already' : 'no media file is under the folders named'}, so nothing is recorded`, 'made-no-file', 'pixelriver audit receipts lists the files with no record');
  const inputs = froms.map((f) => placeOf(root, ctx.cwd, f, 'input'));
  const { receipt, records, source } = recordHand(root, { outs: todo, froms: inputs, tool, what, by, env, cards: ctx.deps?.cards, now, brought, replaces: [...replaces] });
  const first = todo[0].rel;
  const licence = brought ? 'not known: where each file came from is not recorded (pixelriver services licenses lists them for the owner to answer)'
    : source ? `${source.capability}: its licence is its card's${source.plan ? ` for the ${source.plan} plan` : ''}`
    : `"${escapeLine(tool)}" is no capability on a provider card, so its licence is not known (pixelriver services licenses says so; name a capability, such as blender.mcp, where one made it)`;
  const text = [
    brought
      ? `recorded ${count(todo.length, 'file')} as brought into the game (origin, maker and licence not known): receipt ${receipt.run}`
      : `recorded ${count(todo.length, 'file')} as made by ${by === 'agent' ? 'the agent' : 'the person'} with ${escapeLine(tool)}${inputs.length ? ` from ${inputs.map((f) => escapeLine(f.rel ?? path.basename(f.abs))).join(', ')}` : ''}: receipt ${receipt.run}`,
    ...records.map((r) => `  ${r}`),
    ...(replaces.size ? [`in place of what pixelriver run recorded by itself (receipt ${[...replaces].join(', ')})`] : []),
    ...(kept.length ? [`left as recorded already: ${kept.slice(0, 5).join(', ')}${kept.length > 5 ? ` and ${kept.length - 5} more` : ''}`] : []),
    `licence: ${licence}`,
    brought
      ? `next: a file made again is made through a recipe run (pixelriver recipe list; none fits: pixelriver recipe run ${CUSTOM_RECIPE})`
      : `next: pixelriver recipe capture ${argWord(first)} drafts a recipe of the game from this work, so the next asset of this kind runs it; or make the next one through the ${CUSTOM_RECIPE} recipe (pixelriver recipe run ${CUSTOM_RECIPE} --input brief="<what>" --input kind="<kind of thing>" --input tool="<tool>" --out asset=<path>)`,
  ].join('\n');
  return {
    data: { run: receipt.run, digest: receipt.digest, by: brought ? null : by, brought, tool, what, licence: source ? { provider: source.provider, capability: source.capability } : null, files: todo.map((o) => o.rel), left: kept, replaces: [...replaces], from: inputs.map((f) => f.rel ?? path.basename(f.abs)), records },
    text,
  };
}
