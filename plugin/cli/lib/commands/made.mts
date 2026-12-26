// `pixelriver made <file>… --tool <name> --what "<words>" [--script <file>] [--from <file>]… [--by agent|person]`: the record of work
// no recipe run holds (its text says how to hand it in to one: `recipe run custom --file`). It writes a
// sealed one-step receipt of the `hand` step type (who did it, the tool and the words in its details, each input file
// and each output file with its content hash, when) and a provenance record of each file naming that receipt, so
// `pixelriver library`, the Workshop's Library and `recipe capture` read it as they read a command's own receipt.
//
// `--tool` takes any words, read by services/tool-source.mts (as a `custom` recipe run's `tool` input is): a capability
// on a provider card (`blender.mcp`, `codex-native-image.host`), or a provider whose card has one capability, records
// that card's licence entry for the plan in use; any other words are recorded as said, the licence not known (services
// licenses then says so).
//
// `pixelriver made <folder or "glob">… --script <file> --tool <name> --what "<words>"`: everything one script wrote, as one
// record. Each media file under the folder, or that the glob matches (* in a folder, ** across folders, ?), goes in one
// receipt with the script among what it was made from; a file something else recorded is left as it is, and said.
//
// A file `pixelriver made` recorded and that was built again since (its bytes are no longer the receipt's) is recorded
// again at its path: the new receipt takes the old one's place. Not when the old record owes its provider something (a
// credit line, or no clear commercial use) and the new --tool names another capability: that would drop the debt.
//
// `pixelriver made <file, folder or "glob">… --again`: files this command recorded that were made again since, the same
// way: each keeps the tool, the words, the script and the files its record names, in one new receipt for each old one, with
// their content as it is now, and each file recorded is named. Whoever runs it says so: that the same script wrote the
// new bytes is known to no one else (recipes/stale-records.mts, whose StaleGroup says what it takes). A file that still
// fits its record, and one whose record cannot be made anew (something else's, one `pixelriver run` wrote by itself, one
// whose script or input is gone), is left as it is, and said.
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
// never game files), a folder or glob with neither --script nor --brought (`made-folder`), a file a run, a receipt or a
// record already names and that is as it was (`made-recorded`, saying which), no `--tool` (`made-no-tool`), no `--what`
// (`made-no-what`), and --tool, --by, --script or --from with --brought (`made-brought`: nothing is known of where such a
// file came from), any of them with --again, and nothing there that --again may record (`made-again`). A `--script` or `--from` file that is not there is `made-no-file` too.
import { lstatSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { collectRepeated } from '../args.mts';
import { field } from '../guards.mts';
import { argWord, CliError, count, escapeLine, usage } from '../output.mts';
import { foldCase, toPosix } from '../paths.mts';
import { handInWords } from '../recipes/hand-in-words.mts';
import { libraryData } from '../recipes/library.mts';
import type { LibraryAsset } from '../recipes/library.mts';
import { readRun, writeStepReceipt } from '../recipes/receipts.mts';
import { staleGroups, staleLines } from '../recipes/stale-records.mts';
import type { ProviderRef, Who } from '../recipes/receipts.mts';
import { CUSTOM_RECIPE } from '../recipes/recipe-file.mts';
import { handInNeeds } from '../recipes/spend.mts';
import { HAND_STEP } from '../recipes/step-types.mts';
import { shippedMedia } from '../services/licenses.mts';
import { readAssetMeta, symlinkInChain, writeAssetMeta } from '../services/provenance.mts';
import { toolSource } from '../services/tool-source.mts';
import type { Cards, ToolSource } from '../services/tool-source.mts';
import { globRe } from '../tracks.mts';
import type { CommandContext, CommandResult } from './index.mts';
import { gameRoot } from './library.mts';

export const USAGE = 'usage: pixelriver made <file>… --tool <name> --what "<what was done>" [--script <file>] [--from <file>]… [--by agent|person], pixelriver made <folder or "glob">… --script <the script that wrote them> --tool <name> --what "<what it does>", pixelriver made <file, folder or "glob">… --again, or pixelriver made <file or folder>… --brought [--what "<words>"]';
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
/** The first `max` of a list, then what `more` says of the rest. */
const few = (list: readonly string[], max: number, more: (n: number) => string) => (list.length > max ? [...list.slice(0, max), more(list.length - max)] : [...list]);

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
    throw folderRefusal(shown);
  }
  if (!st || !st.isFile()) throw refuse(`${escapeLine(shown)} is not a file${what === 'input' ? ' (a --from input)' : ''}, so nothing is recorded`, 'made-no-file', `name ${what === 'input' ? 'each file it was made from' : 'the files that were made'} by their paths (a regular file, reached through no link)`);
  return { abs, rel, dir: false };
}

/** The refusal of a folder or a glob that says neither which script wrote it nor that it was brought. */
const folderRefusal = (shown: string) => refuse(`${escapeLine(shown)} is more than one file and nothing says what wrote them, so nothing is recorded`, 'made-folder', `everything one script wrote is one record: pixelriver made ${argWord(shown)} --script <the script> --tool <name> --what "<what it does>"; work done by hand names each file; files that were in the game before PixelRiver tracked them: pixelriver made ${argWord(shown)} --brought`);

/** The hand receipt a file's own record names, when it is the file's newest: its run, its details and the record. Null for any other record. */
function handRecord(root: string, asset: LibraryAsset): { id: string; details: unknown; record: unknown } | null {
  const newest = asset.receipts[0];
  if (!newest || newest.type !== HAND_STEP || newest.recipe) return null;
  const record = readAssetMeta(root, asset.path);
  if (field(field(record, 'receipt'), 'run') !== newest.id) return null;
  return { id: newest.id, details: readRun(root, newest.id)?.events.find((e) => e.type === 'step-finished')?.details, record };
}

/**
 * The hand receipt `pixelriver run` wrote by itself for a file (marked `auto` in its details), when the file's record
 * names it: `pixelriver made` may record that file again, its new receipt taking that one's place. Null for any other
 * record.
 */
export function autoRecord(root: string, asset: LibraryAsset): string | null {
  const hand = handRecord(root, asset);
  return hand && field(hand.details, 'auto') === true ? hand.id : null;
}

/**
 * The receipt an earlier `pixelriver made` wrote for a file that was built again since, which the new receipt takes the
 * place of (`id`). `owes`: it stays instead, since its card asks something of the game and `capability` (what the new
 * --tool names) is another one. Null for a file as it was, a brought one and any other record.
 */
function rebuiltRecord(root: string, asset: LibraryAsset, capability: string | null): { id: string; owes: string | null } | null {
  if (asset.matches !== 'changed' || asset.state !== 'in the game') return null;
  const hand = handRecord(root, asset);
  if (!hand || field(hand.details, 'brought') === true) return null;
  const license = field(hand.record, 'license');
  const owed = field(license, 'obligations');
  const before = field(hand.record, 'capability');
  const free = !license || (field(license, 'commercial') === true && !(Array.isArray(owed) && owed.length));
  return { id: hand.id, owes: free || before === capability ? null : String(before) };
}

/** What a hand receipt records besides its files: see recordHand. */
export type HandSpec = {
  outs: ReadonlyArray<{ abs: string; rel: string }>; froms: ReadonlyArray<{ abs: string }>;
  /** The tool's words (null for a brought file); `source`, when given, is what they name (else read with toolSource). */
  tool: string | null; source?: ToolSource | null;
  /** The script that wrote the files, as the project names it (it is among `froms` too). */
  script?: string | null;
  what: string; by: Exclude<Who, 'cli'>; env: Record<string, string | undefined>; cards?: Cards; now: Date;
  /** The provider whose key the program ran with (`run --with`), named when its capability cannot be told. */
  provider?: string | null;
  /** In the game before PixelRiver tracked it: origin, maker and licence not known. */
  brought?: boolean;
  /** Written by `pixelriver run` itself, for the files that appeared while its program ran. */
  auto?: boolean;
  /** Made again since as the receipt it takes the place of says (`--again`). */
  again?: boolean;
  /** The `auto` receipts, and the receipts of files built again since, this one takes the place of. */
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
  const { outs, froms, tool, what, by, env, now, script = null, brought = false, auto = false, again = false, replaces = [] } = spec;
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
    details: { tool, what, ...(script !== null ? { script } : {}), ...(brought ? { brought: true } : {}), ...(auto ? { auto: true } : {}), ...(again ? { again: true } : {}), ...(replaces.length ? { replaces: [...replaces] } : {}) },
    startedAt: now,
    finishedAt: now,
  }, { now });
  const records: string[] = [];
  outs.forEach((o, i) => {
    const out = receipt.outputs[i];
    records.push(toPosix(path.relative(root, writeAssetMeta(root, o.rel, {
      provider: id,
      ...(source ? { capability: source.capability, ...(source.plan ? { plan: source.plan } : {}), ...(source.license ? { license: source.license } : {}) } : {}),
      request: { method: null, url: null, summary: brought ? { how: what, by: 'not known', origin: 'not known' } : { how: what, ...(tool !== null ? { tool } : {}), ...(script !== null ? { script } : {}), by } },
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

/** The refusal of a rebuilt file whose earlier record still owes its provider something the new tool would not. */
const owedRefusal = (a: LibraryAsset, id: string, owes: string, tool: string) => refuse(`${escapeLine(a.path)} was built again, but its record (receipt ${id}) says ${owes} made it and that licence asks something of the game, which a record of ${escapeLine(tool)} would drop`, 'made-recorded', `still made from that work: the same --tool ${owes}; made anew without it: write it to a new path and record that one`);

/** Characters that make a command-line word a glob. */
const GLOB_RE = /[*?]/;
/** The media files in the game a glob names (* in a folder, ** across folders, ? one character). */
function globbed(root: string, cwd: string, given: string): string[] {
  const rel = toPosix(path.relative(root, path.resolve(cwd, given)));
  const parts = rel.split('/');
  const base = parts.slice(0, parts.findIndex((p) => GLOB_RE.test(p))).join('/');
  inGame({ abs: path.join(root, base), rel: !base || base.startsWith('..') || path.isAbsolute(base) ? null : base });
  const re = globRe(rel);
  return shippedMedia(root, [onDiskRel(root, base)]).filter((f) => re.test(f));
}

/** The files a command line names: each file, and the media files of each folder or glob; none twice. */
function filesNamed(root: string, cwd: string, argv: readonly string[]): string[] {
  const out = argv.flatMap((f) => {
    if (GLOB_RE.test(f)) return globbed(root, cwd, f);
    const p = placeOf(root, cwd, f, 'file', true);
    const rel = inGame(p);
    return p.dir ? shippedMedia(root, [rel]) : [rel];
  });
  return out.filter((f, i) => out.findIndex((x) => foldCase(x) === foldCase(f)) === i);
}

/** `--again`: the files recorded here before and made again since, recorded as their records say they are made. */
function again(ctx: MadeContext, env: Record<string, string | undefined>, froms: readonly string[]): CommandResult {
  const given = ['tool', 'by', 'script', 'what', 'brought'].find((k) => ctx.flags[k] !== undefined) ?? (froms.length ? 'from' : null);
  if (given !== null) throw refuse(`--again records files as their records say they were made, so --${given} is not taken with it, and nothing is recorded`, 'made-again', 'made another way: pixelriver made <file>… --tool <name> --what "<words>"');
  const root = gameRoot(ctx.cwd);
  const now = ctx.deps?.now ?? new Date();
  const files = filesNamed(root, ctx.cwd, ctx.argv);
  const groups = staleGroups(root, libraryData(root, { only: { paths: files } }).assets);
  const left = groups.filter((g) => !g.again);
  const done = groups.flatMap(({ again: takes, work, files: them, run }) => {
    if (!takes || work === null || work.tool === null) return [];
    const at = (rel: string) => ({ abs: path.join(root, ...rel.split('/')), rel });
    const { receipt } = recordHand(root, { outs: them.map(at), froms: work.from.flatMap((f) => (f.path !== null ? [{ abs: at(f.path).abs }] : [])), script: work.script, tool: work.tool, what: work.what, by: work.by, env, cards: ctx.deps?.cards, now, again: true, replaces: [run] });
    return [{ run: receipt.run, replaces: run, tool: work.tool, script: work.script, files: them }];
  });
  if (!done.length) throw refuse(left.length ? `no record there can be made again as it is (${few(left.flatMap((g) => g.files), 3, (n) => `${n} more`).join(', ')}), so nothing is recorded` : 'every record there still fits its file, so nothing is recorded', 'made-again', left.length ? staleLines(left).join('; ') : 'pixelriver audit receipts lists each file and its record');
  const n = done.reduce((k, d) => k + d.files.length, 0);
  return {
    data: { again: done, files: done.flatMap((d) => d.files), left: left.flatMap((g) => g.files) },
    text: [
      `recorded ${count(n, 'file')} as made again the same way, each as its record says:`,
      ...few(done.map((d) => `  ${few(d.files, 40, (k) => `${k} more`).map(escapeLine).join(', ')}: ${escapeLine(d.tool)}${d.script ? `, script ${escapeLine(d.script)}` : ''}: receipt ${d.run} in place of ${d.replaces}`), 12, (k) => `  and ${k} more`),
      ...(left.length ? ['left:', ...staleLines(left).map((l) => `  ${l}`)] : []),
      'next: git add pixelriver/provenance pixelriver/receipts, so the records go with the files',
    ].join('\n'),
  };
}

export async function run(ctx: MadeContext): Promise<CommandResult> {
  const env = ctx.env ?? process.env;
  const raw = Array.isArray(ctx.rawArgv) ? ctx.rawArgv : [];
  const brought = ctx.flags.brought === true;
  if (!ctx.argv.length) throw refuse('no file was named, so nothing is recorded', 'made-no-file', `name the files that were made: ${USAGE.replace('usage: ', '')}`);
  const froms = collectRepeated(raw, 'from');
  if (ctx.flags.again === true) return again(ctx, env, froms);
  const madeBy = ['tool', 'by', 'script'].find((k) => ctx.flags[k] !== undefined) ?? (froms.length ? 'from' : null);
  if (brought && madeBy !== null) throw refuse(`--brought records files whose origin is not known, so --${madeBy} is not taken with it, and nothing is recorded`, 'made-brought', 'files that were in the game before PixelRiver tracked them: pixelriver made <file or folder>… --brought [--what "<words>"]; work just done: pixelriver made <file>… --tool <name> --what "<words>"');
  const by = ctx.flags.by === undefined ? 'agent' : ctx.flags.by;
  if (by !== 'agent' && by !== 'person') usage(`--by is agent or person (who made the files). ${USAGE}`);
  const tool = brought ? null : words(ctx.flags.tool);
  if (!brought && (tool === null || tool.length > MAX_TOOL || !oneLine(tool))) throw refuse(tool === null ? 'no --tool says what made the files, so nothing is recorded' : `--tool is one line of at most ${MAX_TOOL} characters`, 'made-no-tool', '--tool <name>: a capability on a card (blender.mcp, codex-native-image.host), an app, or your own words (hand-written script); files that were in the game before PixelRiver tracked them: --brought');
  const said = words(ctx.flags.what);
  if ((!brought && said === null) || (said !== null && (said.length > MAX_WHAT || !oneLine(said)))) throw refuse(said === null ? 'no --what says what was done, so nothing is recorded' : `--what is one line of at most ${MAX_WHAT} characters`, 'made-no-what', '--what "<what was done, so another agent could do it again>"');
  const what = said ?? 'in the game before PixelRiver tracked it: where it came from is not known';
  if (ctx.flags.script === true) usage(`--script needs the script's file. ${USAGE}`);
  const root = gameRoot(ctx.cwd);
  const now = ctx.deps?.now ?? new Date();
  const scriptAt = words(ctx.flags.script);
  const script = scriptAt === null ? null : placeOf(root, ctx.cwd, scriptAt, 'input');
  // a folder or a glob is one record when one script wrote it all, or when its files were brought
  const many = brought || script !== null;

  // the files: each in the game, each a regular file (of a folder or a glob, its media files), none named twice
  const named: Array<{ abs: string; rel: string }> = [];
  const found: Array<{ abs: string; rel: string }> = [];
  const foundAt = (rel: string) => found.push({ abs: path.join(root, ...rel.split('/')), rel });
  for (const f of ctx.argv) {
    if (GLOB_RE.test(f)) {
      if (!many) throw folderRefusal(f);
      globbed(root, ctx.cwd, f).forEach(foundAt);
      continue;
    }
    const p = placeOf(root, ctx.cwd, f, 'file', many);
    const rel = inGame(p);
    if (p.dir) shippedMedia(root, [rel]).forEach(foundAt);
    else named.push({ abs: p.abs, rel });
  }
  const source = tool === null ? null : toolSource(root, tool, env, ctx.deps?.cards);
  const outs: Array<{ abs: string; rel: string }> = [];
  for (const o of [...named, ...found]) if (!outs.some((x) => foldCase(x.rel) === foldCase(o.rel))) outs.push(o);
  // a file something names already: its record or receipt says how it was made; a record `pixelriver run` wrote by
  // itself, and this command's own of a file built again since, are taken over; a file a folder or a glob holds that is
  // recorded otherwise is left as it is (and said)
  const lib = libraryData(root, { only: { paths: outs.map((o) => o.rel) } });
  const autos = new Set<string>();
  const rebuilt = new Set<string>();
  let builtAgain = 0;
  const left: string[] = [];
  for (const a of lib.assets) {
    const auto = autoRecord(root, a);
    if (auto !== null) {
      autos.add(auto);
      continue;
    }
    const again = brought ? null : rebuiltRecord(root, a, source?.capability ?? null);
    if (again && again.owes === null) {
      rebuilt.add(again.id);
      builtAgain += 1;
      continue;
    }
    const places = [a.path, ...a.movedFrom].map((p) => foldCase(p));
    if (named.some((n) => places.includes(foldCase(n.rel)))) throw again ? owedRefusal(a, again.id, String(again.owes), String(tool)) : recordedRefusal(a);
    left.push(...places);
  }
  const replaces = [...autos, ...rebuilt];
  const todo = outs.filter((o) => !left.includes(foldCase(o.rel)));
  const recorded = lib.assets.filter((a) => left.includes(foldCase(a.path)));
  const kept = recorded.map((a) => a.path);
  // left though its bytes changed: its record is another command's, or its licence still asks something (rebuiltRecord)
  const stale = recorded.filter((a) => a.matches === 'changed').map((a) => a.path);
  const changed = stale.length ? `${count(stale.length, 'file')} left there changed since the record was made, which is another command's or names a licence that still holds (${few(stale, 3, (n) => `${n} more`).join(', ')})` : null;
  if (!todo.length) throw refuse(`${found.length ? `every media file there is recorded already${changed ? `, though ${changed}` : ''}` : 'no media file is there'}, so nothing is recorded`, 'made-no-file', 'pixelriver audit receipts lists the files with no record');
  const inputs = froms.map((f) => placeOf(root, ctx.cwd, f, 'input'));
  const shown = (p: { abs: string; rel: string | null }) => p.rel ?? path.basename(p.abs);
  const { receipt, records } = recordHand(root, { outs: todo, froms: script ? [script, ...inputs] : inputs, script: script ? shown(script) : null, tool, source, what, by, env, now, brought, replaces });
  const licence = brought ? 'not known: where each file came from is not recorded (pixelriver services licenses lists them for the owner to answer)'
    : source ? `${source.capability}: its licence is its card's${source.plan ? ` for the ${source.plan} plan` : ''}`
    : `"${escapeLine(tool)}" is no capability on a provider card, so its licence is not known (pixelriver services licenses says so; name a capability, such as blender.mcp, where one made it)`;
  const text = [
    brought
      ? `recorded ${count(todo.length, 'file')} as brought into the game (origin, maker and licence not known): receipt ${receipt.run}`
      : `recorded ${count(todo.length, 'file')} as made by ${by === 'agent' ? 'the agent' : 'the person'} with ${escapeLine(tool)}${script ? ` (script ${escapeLine(shown(script))})` : ''}${inputs.length ? ` from ${inputs.map((f) => escapeLine(shown(f))).join(', ')}` : ''}: receipt ${receipt.run}`,
    ...few(records.map((r) => `  ${r}`), 8, (n) => `  and ${n} more in pixelriver/provenance/`),
    ...(rebuilt.size ? [`${count(builtAgain, 'file')} built again since: there this receipt takes the place of ${few([...rebuilt], 3, (n) => `${n} more`).join(', ')}`] : []),
    ...(autos.size ? [`in place of what pixelriver run recorded by itself (receipt ${[...autos].join(', ')})`] : []),
    ...(kept.length ? [`left as recorded already: ${few(kept, 5, (n) => `${n} more`).join(', ')}`] : []),
    ...(changed ? [`warning: ${changed}: pixelriver receipt show <file> says which; make it again there, or write the new one to a new path`] : []),
    `licence: ${licence}`,
    brought
      ? `next: a file made again is made through a recipe run (pixelriver recipe list; none fits: pixelriver recipe run ${CUSTOM_RECIPE})`
      : `next: ${handInWords(todo.map((o) => o.rel), { tool: source?.capability, needs: handInNeeds(root, source?.capability ?? null, env) })}`,
  ].join('\n');
  return {
    data: { run: receipt.run, digest: receipt.digest, by: brought ? null : by, brought, tool, what, licence: source ? { provider: source.provider, capability: source.capability } : null, files: todo.map((o) => o.rel), left: kept, replaces, ...(script ? { script: shown(script) } : {}), from: inputs.map(shown), records },
    text,
  };
}
