// A scene's recorded stop: once a scene's stop rule is met, the user is asked whether to move
// on; once the answer is recorded the scene is stopped, and `pixelriver scene status`, `scene show`, the Look: and Scenes:
// lines of `pixelriver status` say "stopped (decision <where>)" instead of asking again. The answer counts from any of the
// places a build records it, newest evidence first, each only when it is recorded after the round that met the rule
// (the text that set the rule is the rule, not the stop: "stop rule" itself and conditions such as "stop when …",
// "move on once …", "only if" are not stop words):
// - the scene's own record: a scene close with --why/--by, or its `decision` (scene-pass.mts closeScene);
// - Game Targets: a `pixelriver targets decide` stop decision made after a pass that scored this scene's own targets;
// - a wiki decision page (under decisions/) that names the scene (its id or title as words) in a
//   sentence with stop or move-on words, timed by when it was decided (pixelriver_from, the brief block it came from), else
//   when it was written; a page dated by its file name alone counts only from the day after the met round;
// - a log.md Decision line with the same, above the met round's own "Scene <id> r<n>" line (log.md is newest first),
//   or under a later date heading;
// - a commit the log names after that date whose message names the scene with stop or move-on words (one git call per
//   commit, at most MAX_COMMITS; skipped with `git: false`; a game in a subfolder of a repository counts).
// Reading only. Callers ask only once the stop rule is met (scene-record.mts stopVerdict).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { localDate } from './dates.mts';
import { normalizeText, parseFrontmatter } from './frontmatter.mts';
import { readTargets } from './game-targets.mts';
import type { TargetDecision } from './game-targets.mts';
import { readProject } from './project.mts';
import { passFloor } from './scene-store.mts';
import { gitCall, wikiRootFor } from './wiki.mts';
import type { stopVerdict } from './scene-record.mts';

/** Words that stop a pass or move on from it ("the stop rule is met, the pass moves on", "stopped at r10", "wind down"); not "non-stop". */
export const STOP_WORDS_RE = /(?<![\w-])(?:stop(?:s|ped|ping)?\b|move[sd]?\s+on\b|moving\s+on\b|winds?\s+down\b|wound\s+down\b|pass(?:es)?\s+(?:ends?|ended|is\s+done)\b|clos(?:e|ed|es|ing)\s+(?:the\s+)?(?:look\s+)?(?:pass|scene)\b)/i;
/**
 * The words of a rule, not a stop: "stop rule" itself, and a stop or move-on under a condition ("stop when …", "move on
 * once …", "stop the scene when …", "only if"). stopSentence puts SCENE_MARK in place of the scene's name first, and
 * only here is it read as the thing stopped: "stop cave-halls when …" is a rule too, while "close cave-halls gaps" is
 * no "close scene".
 */
const SCENE_MARK = 'thatscene';
const RULE_WORDS_RE = /\bstop[\s-]+rules?\b|\b(?:stop(?:s|ping)?|move[sd]?\s+on|moving\s+on|winds?\s+down|clos(?:e|es|ing))(?:\s+(?:the\s+)?(?:look\s+)?(?:pass|scene|thatscene)){0,2}\s+(?:only\s+)?(?:when|once|if|after|unless|until|as\s+soon\s+as)\b|\bonly\s+if\b/gi;
/** A stop rule said to be met ("stop rule met", "met its stop rule"): a stop; "stop rule not met" is none. */
const RULE_MET_RE = /\bstop[\s-]+rules?\s+(?:is\s+|was\s+|now\s+)?(?:met|fired|reached)\b|\bmet\s+(?:its|the|their|our)\s+(?:own\s+)?stop[\s-]+rules?\b/i;
const STOP_WORDS_ALL_RE = new RegExp(STOP_WORDS_RE.source, 'gi');
/**
 * A negator that governs a stop word, with at most two words between them ("not to stop", "do not move on", "didn't
 * stop", "rather than moving on"). A word starts with a letter or digit, so a dash or other punctuation ends the
 * reach, and so do so/and/then/but ("no gain - stopped", "not improving so stop here").
 */
const NEGATED_RE = /(?:\b(?:not|never|no|without|cannot|rather\s+than|instead\s+of|refus(?:e|es|ed|ing)\s+to)|n['’]t)(?:\s+(?!(?:so|and|then|but)(?![\p{L}\p{N}_'’-]))[\p{L}\p{N}][\p{L}\p{N}_'’-]*){0,2}\s+$/iu;
/**
 * Does a sentence say a stop? Not when it sets a rule for one, asks about one ("Should we stop?") or says not to ("do
 * not move on yet"); a stop rule said to be met is always one.
 */
export function saysStop(s: unknown) {
  const text = String(s ?? '').trim();
  if (text.endsWith('?')) return false;
  if (RULE_MET_RE.test(text)) return true;
  const rest = text.replace(RULE_WORDS_RE, ' ');
  for (const m of rest.matchAll(STOP_WORDS_ALL_RE)) if (!NEGATED_RE.test(rest.slice(0, m.index))) return true;
  return false;
}
/** The most commits the log names whose messages are read (one git call each). */
export const MAX_COMMITS = 4;
const MAX_PAGES = 400;

/** The regex that finds the scene named in text: its id as words ("cave halls", "cave-halls") and its title; two letters or more ("ui"). */
export function sceneNameRe(id: unknown, title: unknown = null) {
  const names = [...new Set([String(id ?? ''), String(title ?? '')].map((s) => s.trim().toLowerCase()).filter((s) => s.length >= 2))];
  if (!names.length) return null;
  const alt = names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[\s-]+/g, '[\\s-]+')).join('|');
  return new RegExp(`(?<![\\w-])(?:${alt})(?![\\w-])`, 'i');
}

/** The sentences of a text (split at . ; ! ? and line breaks, a decimal point kept). */
const sentences = (text: unknown) => String(text ?? '').split(/;\s+|(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);

/** Does one sentence of `text` name the scene (or its stop rule) with stop or move-on words? The sentence, or null. */
export function stopSentence(text: unknown, nameRe: RegExp | null) {
  if (!nameRe) return null;
  const every = new RegExp(nameRe.source, 'gi');
  for (const s of sentences(text)) if (nameRe.test(s) && saysStop(s.replace(every, SCENE_MARK))) return s;
  return null;
}

const isTime = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v));
const clip = (s: unknown, n: number) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/** The newest scored round of the scene's current pass (a reopen starts over: scene-store.mts passFloor): `{ n, time }`, or null. */
function metRound(scene: Parameters<typeof stopDecision>[2]) {
  let best = null;
  const floor = passFloor(scene);
  for (const r of scene?.rounds ?? []) {
    if (typeof r?.mean !== 'number' || !isTime(r.at) || !(r.n > floor)) continue;
    const time = Date.parse(r.at);
    if (!best || time > best.time) best = { n: r.n, time };
  }
  return best;
}

/**
 * A decision page's time: `{ time, day }`. When it was decided (pixelriver_from: the brief block it was written from),
 * else when it was written (generated.at), else only the day its file name starts with (`day` set, `time` that day's
 * end), or null.
 */
function pageTime(data: ReturnType<typeof parseFrontmatter>['data'], name: string) {
  if (isTime(data?.pixelriver_from)) return { time: Date.parse(data.pixelriver_from), day: null };
  const g = data?.generated?.at;
  if (isTime(g)) return { time: Date.parse(g), day: null };
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(name);
  return m ? { time: Date.parse(`${m[1]}T23:59:59`), day: m[1] } : null;
}

/**
 * The wiki's decision pages, decisions/*.md: `{ rel, time, title, body }`. At most MAX_PAGES, the newest by file name
 * (decision pages start with their date).
 */
function decisionPages(wikiRoot: string) {
  const out: { rel: string; time: number | null; day: string | null; title: string; body: string }[] = [];
  const take = (rel: string) => {
    try {
      const parsed = parseFrontmatter(normalizeText(readFileSync(path.join(wikiRoot, rel), 'utf8')));
      const t = pageTime(parsed.data, path.posix.basename(rel));
      out.push({ rel, time: t?.time ?? null, day: t?.day ?? null, title: String(parsed.data?.title ?? ''), body: parsed.body });
    } catch {
      // an unreadable page is no decision
    }
  };
  try {
    const names = readdirSync(path.join(wikiRoot, 'decisions'), { withFileTypes: true }).filter((e) => e.isFile() && e.name.endsWith('.md') && e.name !== 'index.md').map((e) => e.name);
    for (const name of names.sort().reverse().slice(0, MAX_PAGES)) take(`decisions/${name}`);
  } catch {
    // no decisions folder
  }
  return out;
}

/**
 * The start of a round's log.md line as `pixelriver scene record` writes it: "Scene <id> r<n>:", or for rounds imported
 * together "Scene <id>: rounds r<first>-r<n> imported".
 */
export const roundLogHead = (id: string, n: number, first: number | null = null) => (first === null ? `Scene ${id} r${n}:` : `Scene ${id}: rounds r${first}-r${n} imported`);
/** The matcher of roundLogHead for round `n` (either form), at the start of a log line's text. */
export function roundLogRe(id: string, n: number) {
  const esc = String(id).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^Scene ${esc}(?: r${Number(n)}:|: rounds r\\d+-r${Number(n)} imported\\b)`);
}

/** log.md's lines with the local date heading they sit under, in file order (newest first): `{ day, kind, text }`. */
function logLines(wikiRoot: string) {
  let text = '';
  try {
    text = normalizeText(readFileSync(path.join(wikiRoot, 'log.md'), 'utf8'));
  } catch {
    return [];
  }
  const out = [];
  let day = null;
  for (const l of text.split('\n')) {
    const h = /^##\s+(\d{4}-\d{2}-\d{2})\b/.exec(l);
    if (h) {
      day = h[1];
      continue;
    }
    const m = /^\s*[-*]\s+(?:\*\*|__)?([A-Za-z]+)(?:\*\*|__)?\s*:\s*(.+)$/.exec(l);
    if (m && day) out.push({ day, kind: m[1].toLowerCase(), text: m[2] });
  }
  return out;
}

/** A commit's message, or null (no git, an unknown commit). */
function commitMessage(root: string, sha: string) {
  return gitCall(root, ['log', '-1', '--format=%B', sha], { timeout: 3000 });
}

/**
 * Where a scene's stop is recorded, or null: `{ by, ref, at, words }`. `ref` is what the lines print after "decision"
 * (a page path, "scene close …", "targets decide …", "log.md 2026-11-02", "commit abc1234"); `words` the sentence found.
 */
export function stopDecision(root: string, id: string, scene: Record<string, any>, { git = true, wikiRoot = null }: { git?: boolean; wikiRoot?: string | null } = {}) {
  if (scene?.closed && (scene.closed.why || scene.closed.how === 'decision')) {
    return { by: 'scene', ref: `scene close ${String(scene.closed.at ?? '').slice(0, 10)}${scene.closed.by ? ` by ${scene.closed.by}` : ''}`, at: scene.closed.at ?? null, words: scene.closed.why ?? null };
  }
  if (scene?.decision && scene.decision.choice === 'stop') return { by: 'scene', ref: `scene decision ${String(scene.decision.at ?? '').slice(0, 10)}${scene.decision.by ? ` by ${scene.decision.by}` : ''}`, at: scene.decision.at ?? null, words: scene.decision.why ?? null };
  const met = metRound(scene);
  if (!met) return null;
  const since = met.time;
  const t = readTargets(root);
  // a game-wide stop decision counts for this scene only after a pass that scored the scene's own targets
  const passes = t.ok && Array.isArray(t.data?.passes) ? t.data.passes : [];
  const own = (t.ok ? t.data?.targets ?? [] : []).filter((x) => x?.subject === id);
  const scoredIn = (d: TargetDecision) => {
    const pass = passes.filter((p) => isTime(p?.at) && Date.parse(p.at) <= Date.parse(d.at)).at(-1);
    return Boolean(pass) && own.some((x) => x.scores?.some((sc) => sc.pass === pass!.n));
  };
  const dec = (t.ok ? t.data?.decisions ?? [] : []).filter((d) => d?.choice === 'stop' && isTime(d.at) && Date.parse(d.at) >= since && scoredIn(d)).at(-1);
  if (dec) return { by: 'targets', ref: `targets decide ${String(dec.at).slice(0, 16).replace('T', ' ')}`, at: dec.at, words: dec.why ?? null };
  let wr = wikiRoot;
  if (!wr) {
    let project = null;
    try {
      project = readProject(root);
    } catch {
      project = null;
    }
    wr = wikiRootFor(root, project);
  }
  if (!existsSync(wr)) return null;
  const re = sceneNameRe(id, scene.title);
  // the met round's local calendar date (log.md's headings are local dates)
  const day = localDate(new Date(since));
  // a page timed only by its file name's day counts from the day after the met round (that day's time is unknown)
  const pages = decisionPages(wr).filter((p): p is typeof p & { time: number } => p.time !== null && (p.day ? p.day > day : p.time >= since)).sort((a, b) => b.time - a.time);
  for (const p of pages) {
    const s = stopSentence(`${p.title}\n${p.body}`, re);
    if (s) return { by: 'page', ref: p.rel, at: new Date(p.time).toISOString(), words: clip(s, 160) };
  }
  // newest first: on the met day, only the lines above the met round's own "Scene <id> r<n>" line count
  const all = logLines(wr);
  const roundRe = roundLogRe(id, met.n);
  const ownLine = all.findIndex((l) => l.day === day && roundRe.test(l.text));
  const log = all.filter((l, i) => l.day > day || (l.day === day && (ownLine < 0 || i < ownLine)));
  for (const l of log) {
    if (l.kind !== 'decision') continue;
    const s = stopSentence(l.text, re);
    if (s) return { by: 'log', ref: `log.md ${l.day}`, at: l.day, words: clip(s, 160) };
  }
  if (!git) return null;
  // a short sha can be all digits or all letters (one in 27 is all digits): those are read after the ones that mix both
  const words = [...new Set(log.flatMap((l) => [...l.text.matchAll(/\b([0-9a-f]{7,40})\b/g)].map((m) => m[1])))];
  const mixed = (x: string) => /[a-f]/.test(x) && /\d/.test(x);
  const shas = [...words.filter(mixed), ...words.filter((x) => !mixed(x))].slice(0, MAX_COMMITS);
  for (const sha of shas) {
    const s = stopSentence(commitMessage(root, sha), re);
    if (s) return { by: 'commit', ref: `commit ${sha.slice(0, 7)}`, at: null, words: clip(s, 160) };
  }
  return null;
}

/** "stopped (decision decisions/x.md)": the words the scene lines print for a recorded stop. */
export const stoppedText = (d: NonNullable<ReturnType<typeof stopDecision>>) => `stopped (decision ${d.ref})`;
/** What closes a stopped scene, so it leaves the open lists: the decision recorded on the scene. */
export const closeStoppedCommand = (id: string, d: NonNullable<ReturnType<typeof stopDecision>>) => `pixelriver scene close ${id} --why "stopped: decision ${d.ref}" --by user|agent`;

/**
 * The stop line of `pixelriver scene status <scene>`: stopVerdict's line, or once the stop is recorded "stopped (decision
 * <where>): <the rule, met>" with what closes it. Never throws.
 */
export function stopLineOf(root: string, id: string, scene: Parameters<typeof stopDecision>[2], verdict: ReturnType<typeof stopVerdict>) {
  if (!verdict?.met || scene?.closed) return verdict?.line ?? '';
  let d = null;
  try {
    d = stopDecision(root, id, scene);
  } catch {
    d = null;
  }
  if (!d) return verdict.line;
  const rule = verdict.line.replace(/\.\s*Tell the user and ask whether to move on.*$/, '').replace(/^stop rule met/, 'its stop rule is met');
  return `${stoppedText(d)}${d.words ? `: "${clip(d.words, 140)}"` : ''}; ${rule}; ${closeStoppedCommand(id, d)} records it on the scene`;
}
