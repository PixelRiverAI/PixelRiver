// `pixelriver provenance derive <src> <dst> --processing "<what>"`, `add <file…> --source <capability> --how "<recipe>"`,
// `move <src> <dst>` and `retire <file…>`: keep the provenance records (pixelriver/provenance/, committed) true when a
// generated file is converted, trimmed, copied, moved or taken out of the game, and give a record to a file PixelRiver did
// not fetch (made in code, drawn by hand, a download from a source on a card), so `pixelriver services licenses` can
// account for every shipped file.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { CliError, count, usage } from '../output.mts';
import { PROJECT_FILE, findProjectRoot } from '../project.mts';
import { toPosix } from '../paths.mts';
import { findCapability, loadCards } from '../services/cards.mts';
import { packageSourceOf } from '../services/licenses.mts';
import { credentialForProvider, readCredentials } from '../services/credentials.mts';
import { pixelriverHome } from '../services/home.mts';
import { licenseFor } from '../services/http.mts';
import { addAssetMeta, deriveAssetMeta, moveAssetMeta, refuseShipped, retireAssets } from '../services/provenance.mts';
import type { CommandContext, CommandResult } from './index.mts';

const GLOBAL_FLAGS = Object.freeze(['json', 'cwd', 'help']);

/** The command's context: `env` and `deps` are test seams. */
type ProvenanceContext = CommandContext & { env?: Record<string, string | undefined>; deps?: Record<string, any> };

function checkFlags(flags: Record<string, string | boolean>, allowed: readonly string[], sub: string, booleans: readonly string[] = []) {
  for (const [name, value] of Object.entries(flags)) {
    if (GLOBAL_FLAGS.includes(name)) continue;
    if (booleans.includes(name)) {
      if (typeof value !== 'boolean') usage(`--${name} takes no value`);
      continue;
    }
    if (!allowed.includes(name)) usage(`pixelriver provenance ${sub} takes ${[...allowed, ...booleans].map((f) => `--${f}`).join(', ') || 'no option'} and --json`);
    if (typeof value !== 'string' || !value.trim()) usage(`--${name} needs a value`);
  }
}

function projectRoot(cwd: string) {
  const root = findProjectRoot(cwd);
  if (!existsSync(path.join(root, PROJECT_FILE))) throw new CliError('this is not a PixelRiver project (no pixelriver/project.json)', 1, { error: { code: 'not-a-project', fix: 'run it inside the game project' } });
  return root;
}

const shown = (root: string, file: string) => toPosix(path.relative(root, file));

/** The asset pages whose managed blocks a new record changed (best effort; `pixelriver wiki sync` does the rest). */
async function refreshed(root: string, env: Record<string, string | undefined> = process.env) {
  const { refreshAssetBlocks } = await import('../wiki-records.mts');
  return refreshAssetBlocks(root, env);
}
const pagesLine = (pages: string[]) => (pages.length ? `\nasset page${pages.length === 1 ? '' : 's'} updated from the records: ${pages.join(', ')}` : '');
const warningLines = (warnings: string[] | undefined) => (warnings?.length ? warnings.map((w) => `\nwarning: ${w}`).join('') : '');

async function derive(ctx: ProvenanceContext) {
  checkFlags(ctx.flags, ['processing'], 'derive', ['retire-source']);
  const [src, dst, ...extra] = ctx.argv;
  if (!src || !dst || extra.length) usage('usage: pixelriver provenance derive <src> <dst> --processing "<what was done: converted to webp, trimmed, resized to 64x64, copied>" [--retire-source]');
  if (typeof ctx.flags.processing !== 'string') usage('--processing "<what was done>" is required');
  const root = projectRoot(ctx.cwd);
  const r = deriveAssetMeta(root, path.resolve(ctx.cwd, src), path.resolve(ctx.cwd, dst), { processing: ctx.flags.processing });
  // the replaced original leaves the game (into .pixelriver/retired/, with its record); a .pixelriver/ draft stays where it is
  const retired = ctx.flags['retire-source'] === true && r.from.split('/')[0] !== '.pixelriver' ? retireAssets(root, [path.join(root, ...r.from.split('/'))]) : null;
  const pages = await refreshed(root, ctx.env);
  return {
    data: { asset: r.asset, from: r.from, record: shown(root, r.record), pages, ...(retired ? { retired: retired.files } : {}) },
    text: `recorded ${r.asset} as made from ${r.from} (${ctx.flags.processing.trim()}): ${shown(root, r.record)}${retired ? `\nretired the original: ${retired.files[0].from} → ${retired.files[0].to}${warningLines(retired.warnings)}` : ''}${pagesLine(pages)}`,
  };
}

async function move(ctx: ProvenanceContext) {
  checkFlags(ctx.flags, [], 'move');
  const [src, dst, ...extra] = ctx.argv;
  if (!src || !dst || extra.length) usage('usage: pixelriver provenance move <src> <dst>');
  const root = projectRoot(ctx.cwd);
  const r = moveAssetMeta(root, path.resolve(ctx.cwd, src), path.resolve(ctx.cwd, dst));
  const pages = await refreshed(root, ctx.env);
  return {
    data: { from: r.from, to: r.to, record: r.record ? shown(root, r.record) : null, pages, warnings: r.warnings },
    text: `moved ${r.from} → ${r.to}${r.record ? ` with its record (${shown(root, r.record)})` : ' (it had no provenance record)'}${warningLines(r.warnings)}${pagesLine(pages)}`,
  };
}

async function retire(ctx: ProvenanceContext) {
  checkFlags(ctx.flags, [], 'retire');
  if (!ctx.argv.length) usage('usage: pixelriver provenance retire <file…>');
  const root = projectRoot(ctx.cwd);
  const r = retireAssets(root, ctx.argv.map((f: string) => path.resolve(ctx.cwd, f)));
  const pages = await refreshed(root, ctx.env);
  return { data: { ...r, pages }, text: `retired ${count(r.files.length, 'file')} into ${r.dir}/ (git-ignored; each record is kept next to its file):\n${r.files.map((f) => `  ${f.from}${f.record ? '' : ' (no record)'}`).join('\n')}${warningLines(r.warnings)}${pagesLine(pages)}` };
}

/** Edit distance (insertions, deletions, substitutions) of two short strings, for a near-match suggestion. */
function distance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur.push(Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
    prev = cur;
  }
  return prev[b.length];
}

/**
 * The capability `--source` names: a capability id, or a provider id whose card has exactly one capability (the
 * `services status` HOW column prints provider ids: `fontsource` is `fontsource.fonts`). Anything else is refused,
 * naming the provider's capabilities or the nearest capability id.
 */
export function resolveSource(cards: Parameters<typeof findCapability>[0], source: string): ReturnType<typeof findCapability> & {} {
  const found = findCapability(cards, source);
  if (found) return found;
  const list: unknown[] = cards instanceof Map ? [...cards.values()] : Array.isArray(cards) ? cards : cards.providers instanceof Map ? [...cards.providers.values()] : [];
  const caps: Array<{ provider: string; id: string }> = [];
  for (const p of list) {
    if (p === null || typeof p !== 'object' || !('id' in p) || typeof p.id !== 'string') continue;
    const capsOf = 'capabilities' in p && Array.isArray(p.capabilities) ? p.capabilities : [];
    for (const c of capsOf) if (c !== null && typeof c === 'object' && 'id' in c && typeof c.id === 'string') caps.push({ provider: p.id, id: c.id });
  }
  const own = caps.filter((c) => c.provider === source);
  if (own.length === 1) {
    const one = findCapability(cards, own[0].id);
    if (one) return one;
  }
  const said = String(source).slice(0, 80);
  if (own.length > 1) {
    throw new CliError(`"${said}" is a provider with ${own.length} capabilities: name one with --source`, 1, { error: { code: 'ambiguous-source', fix: `pass one of ${own.map((c) => c.id).join(', ')}` } });
  }
  const near = caps.map((c) => ({ ...c, d: Math.min(distance(source.toLowerCase(), c.id.toLowerCase()), distance(source.toLowerCase(), c.provider.toLowerCase())) })).sort((a, b) => a.d - b.d || a.id.localeCompare(b.id))[0];
  const hint = near && near.d <= Math.max(3, Math.floor(source.length / 2)) ? `did you mean ${near.id}? ` : '';
  throw new CliError(`no provider card has the capability "${said}"`, 1, { error: { code: 'unknown-source', fix: `${hint}pixelriver services list shows the cards; agent.code-2d, agent.procedural-sfx, … are your own code-made work` } });
}

async function add(ctx: ProvenanceContext) {
  checkFlags(ctx.flags, ['source', 'how'], 'add');
  const files = ctx.argv;
  if (!files.length || typeof ctx.flags.source !== 'string' || typeof ctx.flags.how !== 'string') {
    usage('usage: pixelriver provenance add <file…> --source <capability-id, e.g. agent.code-2d> --how "<how it was made: the script or function, or where it was downloaded>"');
  }
  const root = projectRoot(ctx.cwd);
  const env = ctx.env ?? process.env;
  const home = pixelriverHome(env);
  const cards = ctx.deps?.cards ?? loadCards({ home, projectRoot: root });
  const found = resolveSource(cards, ctx.flags.source);
  let plan;
  try {
    plan = readCredentials(home)[credentialForProvider(root, found.provider.id)]?.plan;
  } catch {
    plan = undefined;
  }
  const lic = licenseFor(found.capability, typeof plan === 'string' ? plan : null);
  const records = [];
  // a build file an npm font package made (dist/assets/<font>-<hash>.woff2) is recorded at its package file: the build
  // copy is git-ignored and renamed by every build, the package file is what the game ships from
  const redirected: string[] = [];
  const targets = [...new Set<string>(files.map((f: string) => {
    const abs = path.resolve(ctx.cwd, f);
    const src = packageSourceOf(root, shown(root, abs));
    if (!src) return abs;
    redirected.push(`${shown(root, abs)} → ${src}`);
    return path.join(root, ...src.split('/'));
  }))];
  // a file a recipe run shipped is recorded by it: refused before any file is recorded
  for (const abs of targets) refuseShipped(root, abs);
  for (const abs of targets) {
    try {
      records.push(shown(root, addAssetMeta(root, abs, {
        provider: found.provider.id,
        capability: found.capability.id,
        plan: typeof plan === 'string' ? plan : undefined,
        license: lic ? { commercial: lic.commercial, summary: lic.summary, obligations: lic.obligations, source: lic.source, checked: lic.checked, plan: lic.plan, planKnown: lic.planKnown } : undefined,
        how: ctx.flags.how,
        byHand: true,
      })));
    } catch (err) {
      // the files before this one are recorded: say which, so the run is not repeated blind
      if (records.length && err instanceof CliError) err.message += ` (already recorded: ${records.join(', ')})`;
      throw err;
    }
  }
  const pages = await refreshed(root, ctx.env);
  const moved = redirected.length ? `\nbuild files recorded at their package source (it covers every build): ${redirected.join('; ')}` : '';
  return { data: { source: found.capability.id, records, redirected, pages }, text: `recorded ${count(records.length, 'file')} as ${found.capability.id}:\n${records.map((r) => `  ${r}`).join('\n')}${moved}${pagesLine(pages)}` };
}

const SUBCOMMANDS: Record<string, (ctx: ProvenanceContext) => Promise<CommandResult>> = { derive, add, move, retire };

/** @param ctx */
export async function run(ctx: ProvenanceContext) {
  const [sub, ...rest] = ctx.argv;
  const fn = Object.hasOwn(SUBCOMMANDS, sub ?? '') ? SUBCOMMANDS[sub] : null;
  if (!fn) usage(`Unknown or missing provenance subcommand "${String(sub ?? '').slice(0, 40)}" (expected: ${Object.keys(SUBCOMMANDS).join(', ')})`);
  return fn({ ...ctx, argv: rest });
}
