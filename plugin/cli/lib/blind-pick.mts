// `pixelriver critic pick`: is this build better than the last one kept? A fresh judge sees the same moments of both builds
// as shuffled pairs (A and B, a new shuffle for each pair) and picks one of each, without being told which is newer.
// Nothing is filmed here: it pairs the captures two packets already hold (critic r<n>/shots, target check-<n>/captures)
// by their file names. The judge's folder is .pixelriver/critic/pick-<k>/ (judge.md, pairs/); which letter is which
// build stays outside it, in .pixelriver/critic/pick-keys/<k>.json, until the answers are read. Still pictures show the
// look and never the play, so the pick is an extra check for a late pass, never the only one.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomInt } from 'node:crypto';
import path from 'node:path';
import { ensureLocalDir } from './build-cache.mts';
import { isoDateTime } from './dates.mts';
import { FRESH_JUDGE } from './generation-core.mts';
import { field, isRecord } from './guards.mts';
import { CliError, count } from './output.mts';
import { linkBelowScratch, toPosix } from './paths.mts';
import { rendererInfo, rendererOfCapture } from './scene-store.mts';
import { blindLabels, seededRng } from './services/bakeoff.mts';

const CRITIC_DIR = path.join('.pixelriver', 'critic');
/** Pairs one judge sees at most, spread over the moments both builds have. */
export const MAX_PAIRS = 8;
/** The judge's answers, in its own folder. */
const ANSWERS = 'answers.json';

type Side = 'old' | 'new';
type Letter = 'A' | 'B';
type Build = { dir: string; commit: string | null; renderer: string | null };
type Pair = { n: number; moment: string } & Record<Letter, Side>;
type PickKey = { at: string; seed: number; old: Build; new: Build; pairs: Pair[]; result?: PickResult };
export type PickResult = { winner: Side | 'tie'; new: number; old: number; tie: number; pairs: Array<{ n: number; moment: string; pick: Side | 'tie'; why: string }> };

const fail = (message: string, code: string, fix: string) => new CliError(message, 1, { error: { code, fix } });
const rel = (root: string, p: string) => toPosix(path.relative(root, p)) || '.';

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

/** A build's packet folder: `r2` (a critic packet), `check-3` (a target check) or a folder of captures. */
function buildFolder(root: string, cwd: string, given: string, flag: string): string {
  const dir = /^r\d{1,2}$/.test(given) ? path.join(root, CRITIC_DIR, given)
    : /^check-\d{1,3}$/.test(given) ? path.join(root, '.pixelriver', 'targets', given)
      : path.resolve(cwd, given);
  if (!existsSync(dir)) throw fail(`${flag} ${given}: no such folder (${rel(root, dir)})`, 'pick-folder', 'name a critic packet (r2), a target check (check-3) or a folder of captures');
  return dir;
}

/** A build folder's captures by file name: its shots/ or captures/, else itself; motion strips left out. */
function capturesOf(dir: string): Map<string, string> {
  const from = [path.join(dir, 'shots'), path.join(dir, 'captures'), dir].find((d) => existsSync(d))!; // the caller checked dir
  const names = readdirSync(from).filter((n) => /\.png$/i.test(n) && !/^motion-/i.test(n)).sort();
  return new Map(names.map((n) => [n, path.join(from, n)]));
}

/** The folder a target check copied its captures from (its packet's `captures.dir`), while that folder still holds one of them; else null. */
function filmedIn(root: string, packet: unknown, captures: Map<string, string>): string | null {
  const from = field(field(packet, 'captures'), 'dir');
  const dir = typeof from === 'string' && from ? path.resolve(root, from) : null;
  const first = captures.values().next();
  if (dir === null || first.done || !existsSync(dir)) return null;
  const picture = readFileSync(first.value);
  return [...capturesOf(dir).values()].some((f) => readFileSync(f).equals(picture)) ? dir : null;
}

/**
 * What drew a build's captures: as its packet says it (a target check made before its packets held it says it by name
 * only), else the packet they were copied from (filmedIn), else the report of the run they are from
 * (rendererOfCapture); null when nothing does.
 */
function drawnOn(root: string, dir: string, packet: unknown, captures: Map<string, string>): string | null {
  const from = filmedIn(root, packet, captures);
  const said = [
    field(packet, 'renderer'), field(field(packet, 'captures'), 'renderer'), field(readJson(path.join(dir, 'report.json')), 'renderer'),
    ...(from ? [field(readJson(path.join(from, 'packet.json')), 'renderer')] : []),
  ];
  const first = captures.values().next();
  const software = said.map((r) => field(r, 'software')).find((s) => typeof s === 'boolean')
    ?? (said.map((r) => rendererInfo(r)).find((r) => r !== null) ?? (first.done ? null : rendererOfCapture(root, first.value)?.renderer))?.software;
  if (typeof software === 'boolean') return software ? 'in software' : 'on a graphics card';
  return said.some((r) => isRecord(r) && r.webgl === null) ? 'in a browser without WebGL' : null;
}

/** What a packet says of its build: the commit it was filmed from (critic packet: `git`, target check: `commit`) and what drew it. */
function buildOf(root: string, dir: string, captures: Map<string, string>): Build {
  const p = readJson(path.join(dir, 'packet.json'));
  const commit = field(field(p, 'git'), 'commit') ?? field(field(p, 'commit'), 'commit');
  return { dir: rel(root, dir), commit: typeof commit === 'string' ? commit.slice(0, 7) : null, renderer: drawnOn(root, dir, p, captures) };
}

/** At most `max` items spread evenly over a list, its first and last kept. */
function spread<T>(list: T[], max: number): T[] {
  if (list.length <= max) return list;
  return Array.from({ length: max }, (_, i) => list[Math.round((i * (list.length - 1)) / (max - 1))]);
}

const judgeText = (pairs: Pair[]) => [
  '# Blind pick',
  '',
  FRESH_JUDGE.instructions,
  '',
  `Two builds of one game were filmed at the same ${count(pairs.length, 'moment')}. Each pair in \`pairs/\` shows one moment, \`A\` and \`B\`; the letters are shuffled anew for every pair, so A is not one build. Nobody tells you which build is newer, and you never look it up: open only this folder.`,
  '',
  'For each pair open both pictures at full size and pick the one that belongs to the better-looking game a player would rather be in: richer surfaces and light, depth, life, a clear subject, readable words and controls. A picture that is only busier or brighter is not better. Say `tie` only when you cannot tell them apart in quality.',
  '',
  ...pairs.map((p) => `- pair ${p.n}: ${p.moment} (\`pairs/${pairFile(p.n, 'A')}\`, \`pairs/${pairFile(p.n, 'B')}\`)`),
  '',
  `Write \`${ANSWERS}\` in this folder, one entry per pair: \`[{ "pair": 1, "pick": "A", "why": "<the one thing that decided it>" }, …]\` (\`pick\`: "A", "B" or "tie"). Return the same list.`,
  '',
].join('\n');

const pairFile = (n: number, letter: Letter) => `${String(n).padStart(2, '0')}-${letter}.png`;

/**
 * Pair the captures of two builds and write the judge's folder. Refused unless both say they were drawn on the same
 * renderer (the judge would pick the renderer, not the build) and when the builds share no moment that differs.
 * @param moments words a capture's name must hold (any of them); none: every shared moment
 */
export function makePick(root: string, { cwd = root, oldBuild, newBuild, moments = [], seed = randomInt(2 ** 31), now = new Date() }: { cwd?: string; oldBuild: string; newBuild: string; moments?: string[]; seed?: number; now?: Date }) {
  const [oldDir, newDir] = [buildFolder(root, cwd, oldBuild, '--old'), buildFolder(root, cwd, newBuild, '--new')];
  const [a, b] = [capturesOf(oldDir), capturesOf(newDir)];
  const [was, is] = [buildOf(root, oldDir, a), buildOf(root, newDir, b)];
  if (!was.renderer || was.renderer !== is.renderer) {
    const silent = [was, is].filter((x) => !x.renderer).map((x) => x.dir);
    const why = silent.length ? `nothing says what drew the pictures in ${silent.join(' and ')}` : `the old build was drawn ${was.renderer} and the new one ${is.renderer}`;
    throw fail(`${why}: a judge would pick the renderer, not the build`, 'pick-renderers', 'film both builds on one renderer with the same command (a critic or targets packet, or a playtest run, which all record it; the old build from a checkout of its commit) and name those folders, or decide by the target check instead');
  }
  const shared = [...b.keys()].filter((n) => a.has(n) && (!moments.length || moments.some((m) => n.toLowerCase().includes(m.toLowerCase()))));
  const differ = shared.filter((n) => !readFileSync(a.get(n)!).equals(readFileSync(b.get(n)!)));
  if (!differ.length) throw fail(shared.length ? `the ${count(shared.length, 'moment')} both builds were filmed at are the same pictures: nothing to pick from` : `${was.dir} and ${is.dir} share no capture name${moments.length ? ` with ${moments.join(' or ')} in it` : ''}: there is no moment to compare`, 'pick-no-pairs', 'film both builds the same way (pixelriver critic packet or pixelriver targets packet with the same setups and sizes), then pair those two folders');
  const base = path.join(root, CRITIC_DIR);
  const keys = path.join(base, 'pick-keys');
  if (linkBelowScratch(path.join(keys, 'x'))) throw fail('.pixelriver/critic goes through a symbolic link or junction, so nothing is written through it', 'pick-link', 'remove the link, then run the command again');
  ensureLocalDir(root);
  mkdirSync(keys, { recursive: true });
  const taken = readdirSync(keys).flatMap((n) => /^(\d+)\.json$/.exec(n)?.[1] ?? []).map(Number);
  const k = Math.max(0, ...taken) + 1;
  const dir = path.join(base, `pick-${k}`);
  mkdirSync(path.join(dir, 'pairs'), { recursive: true });
  const rng = seededRng(seed);
  const pairs = spread(differ, MAX_PAIRS).map((name, i): Pair => {
    const letters = blindLabels(['old', 'new'], rng) as Record<Letter, Side>; // two labels in, so A and B out
    for (const letter of ['A', 'B'] as const) copyFileSync((letters[letter] === 'old' ? a : b).get(name)!, path.join(dir, 'pairs', pairFile(i + 1, letter)));
    return { n: i + 1, moment: name.replace(/\.png$/i, ''), A: letters.A, B: letters.B };
  });
  writeFileSync(path.join(dir, 'judge.md'), judgeText(pairs));
  const key: PickKey = { at: isoDateTime(now), seed, old: was, new: is, pairs };
  writeFileSync(path.join(keys, `${k}.json`), `${JSON.stringify(key, null, 2)}\n`);
  return { pick: k, dir: rel(root, dir), pairs: pairs.length, shared: shared.length, same: shared.length - differ.length, old: was, new: is };
}

/** The judge's answers as `pair → { pick, why }`, or a refusal that names what is missing or wrong. */
function readAnswers(file: string, shown: string, pairs: Pair[]): Map<number, { pick: Letter | 'tie'; why: string }> {
  const data = readJson(file);
  if (!Array.isArray(data)) throw fail(`${shown} ${existsSync(file) ? 'does not hold a JSON list' : 'is not there: the judge has not answered yet'}`, 'pick-answers', 'the judge writes [{ "pair": 1, "pick": "A", "why": "…" }, …] there, one entry per pair (judge.md says so)');
  const out = new Map<number, { pick: Letter | 'tie'; why: string }>();
  for (const x of data) {
    const pick = isRecord(x) ? String(x.pick ?? '').trim() : '';
    const n = isRecord(x) ? Number(x.pair) : NaN;
    if (!pairs.some((p) => p.n === n) || !/^(?:A|B|tie)$/i.test(pick)) throw fail(`${shown}: ${JSON.stringify(x)?.slice(0, 120)} is no answer to a pair`, 'pick-answers', 'each entry names a pair of judge.md and picks "A", "B" or "tie"');
    out.set(n, { pick: /^tie$/i.test(pick) ? 'tie' : pick.toUpperCase() === 'A' ? 'A' : 'B', why: isRecord(x) && typeof x.why === 'string' ? x.why.replace(/\s+/g, ' ').trim().slice(0, 300) : '' });
  }
  const missing = pairs.filter((p) => !out.has(p.n)).map((p) => p.n);
  if (missing.length) throw fail(`${shown} has no answer for pair ${missing.join(', ')}`, 'pick-answers', 'the judge answers every pair ("tie" when it cannot tell)');
  return out;
}

/** Read the judge's answers for pick `k`, say which build each pair went to, and keep the result with the key. */
export function pickResult(root: string, k: number): { pick: number; result: PickResult; builds: Record<Side, Build> } {
  const file = path.join(root, CRITIC_DIR, 'pick-keys', `${k}.json`);
  const key = readJson(file) as PickKey | null; // written by makePick
  if (!key || !Array.isArray(key.pairs)) throw fail(`there is no pick ${k} (${rel(root, file)})`, 'pick-unknown', 'pixelriver critic pick --old <build> --new <build> makes one');
  const answersAt = path.join(root, CRITIC_DIR, `pick-${k}`, ANSWERS);
  const answers = readAnswers(answersAt, rel(root, answersAt), key.pairs);
  const pairs = key.pairs.map((p) => {
    const a = answers.get(p.n)!; // readAnswers refused a list with a pair missing
    return { n: p.n, moment: p.moment, pick: a.pick === 'tie' ? 'tie' as const : p[a.pick], why: a.why };
  });
  const won = (s: Side | 'tie') => pairs.filter((p) => p.pick === s).length;
  const result: PickResult = { winner: won('new') > won('old') ? 'new' : won('old') > won('new') ? 'old' : 'tie', new: won('new'), old: won('old'), tie: won('tie'), pairs };
  writeFileSync(file, `${JSON.stringify({ ...key, result }, null, 2)}\n`);
  return { pick: k, result, builds: { old: key.old, new: key.new } };
}

/** What to do with a pick, per winner. */
const NEXT = Object.freeze({
  new: 'keep this build: it is the one the next pass is compared with. Fix what the lost pairs name',
  old: 'this pass made the look worse: take back what the lost pairs name, or go back to the old build, before anything else',
  tie: 'a player would not see this pass: stop look work here, or change the approach instead of tuning further',
});

export function formatPick({ pick, result: r, builds }: ReturnType<typeof pickResult>): string {
  const of = (b: Build) => `${b.dir}${b.commit ? ` at ${b.commit}` : ''}`;
  const head = r.winner === 'tie' ? 'neither build wins' : `the ${r.winner} build wins`;
  return [
    `blind pick ${pick}: ${head}: new ${r.new}, old ${r.old}, tie ${r.tie} of ${count(r.pairs.length, 'pair')}`,
    `next: ${NEXT[r.winner]}`,
    `old: ${of(builds.old)}; new: ${of(builds.new)}`,
    ...r.pairs.map((p) => `  ${p.moment}: ${p.pick}${p.why ? ` (${p.why})` : ''}`),
    'Still pictures only: how the game plays, its pacing and its bugs need players and critics.',
  ].join('\n');
}

export function formatPickMade(m: ReturnType<typeof makePick>): string {
  return [
    `blind pick ${m.pick}: ${count(m.pairs, 'shuffled pair')} in ${m.dir}/ for one fresh judge that did not build the game${m.same ? ` (${count(m.same, 'moment')} the same in both builds, left out)` : ''}`,
    `next: start the judge with "Read ${m.dir}/judge.md and do what it says. Open nothing else in the game folder.", then pixelriver critic pick --result ${m.pick}`,
    `old: ${m.old.dir}; new: ${m.new.dir}. Never tell the judge which is which.`,
  ].join('\n');
}
