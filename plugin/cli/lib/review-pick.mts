// The pick: the kind of review (./review-page.mts) in which the owner chooses one candidate of a bake-off, blind. Its
// place in the Home page is `#/review/<aspect>`. It reads the bake-off's own state (./services/bakeoff.mts): while the
// newest review of the aspect waits for the owner (`pending`) the page compares the candidates under their blind
// letters; once the bake-off is decided it shows who made what; after a tie the owner handed back it says so and names
// no maker; after a new candidate or a new bake-off closed the pick it says that the agent will ask again. A send records the pick through `pickInHome`, the same record a pick by command makes.
//
// Blind until the pick: a pending pick's data holds the blind letters, the blind file names of the review's own copies
// and whether a candidate is cleared for commercial games, and nothing else of a candidate: no label, no source id, no
// provider name, no license note (it can name the source), and no judge's id. The files are the review's blind copies,
// served by index; a decided pick shows each candidate's own first picture or sound. An index is no name for a file
// (it moves when another pick starts to wait, and means another file after the send), so a file's address also
// carries what it shows, and the page draws its pictures again when that changes. A candidate that is a recipe run
// (`run` in bakeoff.json) is named by its recipe, revision, preset and variants, with a link to its run in the
// Workshop, only once the bake-off is decided: a pending pick's data holds neither its source nor its run.
import { closeSync, openSync, readFileSync, readSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { AUDIO_KINDS } from './aspect-names.mts';
import { errorMessage, field, isRecord } from './guards.mts';
import { count } from './output.mts';
import { MAX_NOTE_ITEMS, MAX_NOTE_NAME, MAX_NOTE_TEXT } from './play.mts';
import { MARK_INK, REVIEW_TAGS, SAMPLE_GROUNDS } from './play-review.mts';
import { pngSize } from './review-kit.mts';
import { registerReviewKind } from './review-page.mts';
import { PICK_CSS, pickView } from './review-pick-view.mts';
import { PACKET_REL_RE, clean, inside } from './services/bakeoff-judges.mts';
import { MAX_PICK_NOTE, MAX_PICK_NOTES, MAX_REASON, critMean, currentBakeoff, ownDir, packetDir, pickInHome, shown10, splitPair } from './services/bakeoff.mts';
import { loadCards } from './services/cards.mts';
import { pixelriverHome } from './services/home.mts';
import type { Candidate, Decision, Live, ReviewRecord } from './services/bakeoff.mts';
import { pageFileType } from './services/pages.mts';
import { RUN_ID_RE } from './recipes/run-events.mts';
import { runPlaces } from './recipes/workshop-data.mts';
import type { RunPlace } from './recipes/workshop-data.mts';
import { MAX_PEN_POINTS } from './targets.mts';

/** A pick's files are the page's files PICK_FILE_BASE to PICK_FILE_END: the round's notes and items sit around them. */
export const PICK_FILE_BASE = 1000;
export const PICK_FILE_END = 1999;
const ASPECT_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;
const KIND_WORDS: Readonly<Record<string, string>> = Object.freeze({ 'sfx-gen': 'sound effect', 'music-gen': 'music', 'voice-tts': 'voice' });
/** A candidate file's path inside its bake-off, as bakeoff.json names it. */
const CANDIDATE_REL_RE = /^candidates\/[a-z0-9][a-z0-9.-]{0,48}\/(?:files|evidence)\/\d{1,3}\.[a-z0-9]{1,10}$/;
/** The review a pending pick shows: its packet and its blind labels are there (stateOf tests both). */
type PendingReview = ReviewRecord & { packet: NonNullable<ReviewRecord['packet']>; blind: NonNullable<ReviewRecord['blind']> };
/** A review that gave the candidates blind labels (stateOf tests them). */
type BlindReview = ReviewRecord & { blind: NonNullable<ReviewRecord['blind']> };
/** What the page shows of a bake-off (stateOf). */
type PickState =
  | { state: 'revealed'; review: BlindReview | null; own: ReviewRecord | null }
  | { state: 'pick'; review: PendingReview }
  | { state: 'tie'; review: ReviewRecord }
  | { state: 'closed'; review: null };
/** A file a bake-off's page shows (entriesOf), and its index once pickIndex gives it one. */
type Entry = { file: string; rel: string; type: ReturnType<typeof pageFileType>; role: string; label?: string | null; cand?: string; n?: number | null };
/** A bake-off the page can show (pickIndex): what it shows, its files, and the index its files start at. */
type PickView = PickState & { aspect: string; b: Live; entries: Entry[]; base?: number };
/** The game's bake-offs the page can show (pickIndex), and the makers' names once read. */
type PickIndex = { list: string[]; views: Map<string, PickView>; all: PickView[]; maker: ReturnType<typeof makerNames> | null };
type Safe = {
  <T>(f: () => T): T | null;
  <T, F>(f: () => T, fallback: F): T | F;
};
const safe: Safe = <T, F = null>(f: () => T, fallback: F | null = null): T | F | null => {
  try {
    return f();
  } catch {
    return fallback;
  }
};
/** "arena-backdrop" inside a sentence: "arena backdrop"; and with a capital first. */
const words = (aspect: unknown) => String(aspect).replace(/-/g, ' ');
const capital = (text: unknown) => `${String(text).charAt(0).toUpperCase()}${String(text).slice(1)}`;
const ordinal = (n: number) => n + (n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th');
const num01 = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
/** What the shell's note editor reads from every review's data (a pick takes none of its notes: its notes on pictures are its own). */
const SHELL = Object.freeze({ tags: REVIEW_TAGS, ink: MARK_INK, grounds: SAMPLE_GROUNDS, base: { note: 0, item: 0 }, images: [], notes: [], locked: null, limits: { text: MAX_NOTE_TEXT, name: MAX_NOTE_NAME, items: MAX_NOTE_ITEMS, penPoints: MAX_PEN_POINTS, reason: MAX_REASON } });

/**
 * The length of a WAV file in seconds from its header (the data chunk's size over the byte rate), or null. The page
 * shows it before the clip is first played (its sound elements are made on first play).
 */
function wavSeconds(file: string) {
  let fd: number | undefined;
  try {
    fd = openSync(file, 'r');
    const b = Buffer.alloc(4096);
    const n = readSync(fd, b, 0, b.length, 0);
    if (n < 12 || b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WAVE') return null;
    let rate = 0;
    for (let at = 12; at + 8 <= n;) {
      const id = b.toString('latin1', at, at + 4);
      const size = b.readUInt32LE(at + 4);
      if (id === 'fmt ' && at + 20 <= n) rate = b.readUInt32LE(at + 16); // format, channels, sample rate, then byte rate
      if (id === 'data') return rate > 0 ? Math.round((size / rate) * 1000) / 1000 : null;
      at += 8 + size + (size % 2);
    }
    return null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) safe(() => closeSync(fd!));
  }
}

/**
 * What the page shows of a bake-off: `{ state: 'pick', review }` while its newest review waits for the owner,
 * `{ state: 'revealed', review }` once it is decided (`review`: the one whose blind letters the decision was made
 * under, or null for a pick with no review), `{ state: 'tie', review }` after a tie the owner handed back,
 * `{ state: 'closed' }` when a new candidate or a new bake-off closed the pick that waited and none waits yet, else null.
 */
function stateOf(b: Live): PickState | null {
  const d = b.data;
  const latest = d.reviews.filter((r) => isRecord(r) && r.status !== 'replaced').at(-1) ?? null;
  if (d.status === 'decided' && isRecord(d.decision)) {
    const own = d.reviews.find((r) => r?.id === d.decision!.review) ?? null;
    const blind = isRecord(own?.blind?.labels) ? own : d.reviews.find((r) => r?.id === own?.basedOn && isRecord(r.blind?.labels)) ?? null;
    return { state: 'revealed', review: blind as BlindReview | null, own }; // blind labels: the isRecord tests above
  }
  if (latest?.status === 'pending' && isRecord(latest.packet) && isRecord(latest.blind?.labels)) return { state: 'pick', review: latest as PendingReview }; // the isRecord tests on this line
  if (latest?.status === 'tie' && d.status === 'tie') return { state: 'tie', review: latest };
  if (isRecord(d.closedPick)) return { state: 'closed', review: null };
  return null;
}

/**
 * The files a bake-off's page shows, in a fixed order. A pending pick: the review's blind copies only (target, then
 * each letter's files and in-game screenshots), never through a linked `blind/` and never by a path stored in
 * bakeoff.json. A decided one: each candidate's first in-game screenshot, else its first picture, else its first sound.
 */
function entriesOf(b: Live, st: NonNullable<ReturnType<typeof stateOf>>) {
  const out: Entry[] = [];
  if (st.state === 'pick') {
    const base = packetDir(b, st.review);
    if (!base || !ownDir(b.dir, 'blind')) return out;
    const add = (rel: unknown, label: string | null, role: string) => {
      if (typeof rel !== 'string' || !PACKET_REL_RE.test(rel)) return;
      const file = path.join(base, rel);
      if (inside(file, base)) out.push({ file, rel, label, role, type: pageFileType(file) });
    };
    if (st.review.packet.target) add(st.review.packet.target, null, 'target');
    for (const [label, c] of Object.entries(st.review.packet.candidates ?? {})) {
      (c.files ?? []).forEach((rel) => add(rel, label, 'file'));
      (c.evidence ?? []).forEach((rel) => add(rel, label, 'shot'));
    }
  } else if (st.state === 'revealed') {
    for (const c of b.data.candidates) {
      const all = [...(c.evidence ?? []), ...(c.files ?? [])].filter((f) => typeof f?.path === 'string' && CANDIDATE_REL_RE.test(f.path)).map((f) => ({ file: path.join(b.dir, ...f.path.split('/')), rel: f.path }));
      const typed = all.map((e) => ({ ...e, type: pageFileType(e.file) })).filter((e) => e.type && inside(e.file, b.dir));
      const e = typed.find((x) => x.type!.media === 'image') ?? typed.find((x) => x.type!.media === 'audio'); // x.type!: the filter above keeps typed entries only
      if (e) out.push({ ...e, cand: c.label, role: 'file' });
    }
  }
  return out;
}

/** The game's bake-offs the page can show, with their files at their indices, kept while no bakeoff.json changed. */
const cache = new Map<string, { stamp: string; value: PickIndex }>();
function pickIndex(root: string): PickIndex {
  const base = path.join(root, '.pixelriver', 'bakeoffs');
  const aspects = safe(() => readdirSync(base, { withFileTypes: true }).filter((d) => d.isDirectory() && ASPECT_RE.test(d.name)).map((d) => d.name).sort(), []).slice(0, 200);
  const stamp = aspects.map((a) => {
    const cur = safe(() => readFileSync(path.join(base, a, 'current'), 'utf8').trim(), '');
    const st = cur ? safe(() => statSync(path.join(base, a, cur, 'bakeoff.json'))) : null;
    return `${a}:${cur}:${st ? `${st.mtimeMs}/${st.size}` : 0}`;
  }).join('|');
  const hit = cache.get(root);
  if (hit && hit.stamp === stamp) return hit.value;
  const views: PickView[] = [];
  for (const aspect of aspects) {
    const b = safe(() => currentBakeoff(root, aspect));
    const st = b ? safe(() => stateOf(b)) : null;
    // st is null whenever b is: the line above makes it only from a b
    if (st) views.push({ aspect, b, ...st, entries: safe(() => entriesOf(b!, st), []) } as PickView);
  }
  // a pick that waits gets its indices first: its pictures are the ones somebody is looking at
  views.sort((x, y) => Number(y.state === 'pick') - Number(x.state === 'pick') || (x.aspect < y.aspect ? -1 : 1));
  const list = [];
  let at = PICK_FILE_BASE;
  for (const v of views) {
    v.base = at;
    for (const e of v.entries) {
      e.n = e.type && at <= PICK_FILE_END ? at : null;
      if (e.n !== null) list[at++] = e.file;
    }
  }
  const value = { list, views: new Map(views.map((v) => [v.aspect, v])), all: views, maker: null };
  cache.set(root, { stamp, value });
  return value;
}

/** The agent judge's view for a pending pick, or null: blind letters, scores and its reasons, never its id. */
function agentData(agent: ReviewRecord['agent'], criteria: string[], labels: string[]) {
  if (!agent) return null;
  const failed = (agent.failures ?? []).length;
  if (!agent.pick) return { ok: false, note: 'No agent judge could review these. You decide alone.' };
  const times = agent.runs?.length > 2 ? 'three times (the second time in reverse order, the third because the first two tied)' : 'twice (the second time in reverse order)';
  const third = agent.rejudge?.outcome === 'failed' ? '; a third run could not be judged' : agent.rejudge ? ', also after a third run' : '';
  const ranking = (Array.isArray(agent.ranking) ? agent.ranking : []).filter((l) => labels.includes(l));
  return {
    ok: true,
    lead: `An agent judge reviewed the candidates blind, ${times}. Scores are out of 10.`,
    pick: agent.pick,
    tie: Boolean(agent.tie),
    verdict: 'The agent judge picks',
    verdictTail: agent.rejudge ? '(its first two runs tied; a third run settled it)' : '',
    tieNote: agent.tie ? `A tie: the agent judge could not separate the top candidates (its runs disagreed, or its pick led by less than 1 point${third}). Your pick decides.` : null,
    ranking,
    scores: Object.fromEntries(ranking.map((l) => [l, { mean: num01(agent.means?.[l]), crit: criteria.map((c) => num01(critMean(agent, l, c))) }])),
    reasons: Object.fromEntries(ranking.map((l) => [l, typeof agent.reasons?.[l] === 'string' ? agent.reasons[l] : ''])),
    tieChoice: 'Request a closer comparison',
    tieSub: 'Nothing is recorded, and who made which stays hidden. Your agent makes two closer candidates and asks again.',
    failed: failed ? `${count(failed, 'judge')} could not review. Your agent has the detail.` : null,
  };
}

/**
 * What a file's address carries beside its index: the page keeps files for an hour, and an index means another file
 * once the pick is sent, a new review replaces it or another pick moves its indices. `stamp` names what is shown.
 */
const fileSrc = (v: { base?: number }, e: { n?: number | null }, stamp: string) => `f/${e.n}?v=${stamp}.${v.base}`;

/** A pending pick as the page gets it: blind letters only. */
function pickData(v: Extract<PickView, { state: 'pick' }>) {
  const { b, review, entries, aspect } = v;
  const d = b.data;
  const labels = Object.keys(review.blind.labels).sort();
  const criteria = (d.criteria ?? []).map(String);
  const media = (e: Entry) => {
    const size = e.type?.ext === '.png' ? pngSize(e.file) : null;
    const dur = e.type?.ext === '.wav' ? wavSeconds(e.file) : null;
    // e.type!: pickIndex gives an index only to a file it has a type for
    return { src: e.n !== null ? fileSrc(v, e, review.id) : null, type: e.n !== null ? e.type!.media : null, role: e.role === 'file' ? 'file' : 'shot', name: path.posix.basename(e.rel), w: size?.w ?? null, h: size?.h ?? null, dur };
  };
  const target = entries.find((e) => e.role === 'target');
  const looks = entries.some((e) => e.label && (e.type?.media === 'image' || e.type?.media === 'video'));
  const sounds = entries.some((e) => e.label && e.type?.media === 'audio');
  const agent = agentData(review.agent, criteria, labels);
  const top = splitPair(review);
  const closeups = safe(() => statSync(path.join(b.dir, 'closeups', 'closeups.json')).isFile(), false);
  return {
    ...SHELL,
    state: 'pick',
    where: `Pick the ${words(aspect)}`,
    review: review.id,
    files: `${review.id}.${v.base}`,
    key: `pixelriver-pick:${aspect}:${review.id}`,
    // the notes on pictures a send may carry (pickInHome checks them again)
    limits: { ...SHELL.limits, notes: MAX_PICK_NOTES, noteText: MAX_PICK_NOTE },
    brief: String(d.brief ?? ''),
    criteria,
    mode: (AUDIO_KINDS as readonly unknown[]).includes(d.kind) || target?.type?.media === 'audio' || (!looks && sounds) ? 'audio' : 'visual',
    kindLabel: KIND_WORDS[String(d.kind)] ?? null,
    target: target ? media(target) : null,
    // only the class of the license: its note can name the source
    candidates: labels.map((l) => ({ l, clear: Boolean(d.candidates.find((c) => c.label === review.blind.labels[l])?.commercialClear), media: entries.filter((e) => e.label === l).map(media) })),
    // a candidate is a recipe run: the pick may approve the winner's result (said once, by the send), and does whatever
    // is picked when every candidate is one (approvesAll); said for the whole bake-off, never which candidate is a run
    approves: d.candidates.some((c) => isRecord(c.run)),
    approvesAll: d.candidates.length > 0 && d.candidates.every((c) => isRecord(c.run)),
    agent,
    split: agent?.ok && agent.tie && top.length === 2 ? `The judges split between ${top.join(' and ')}.${closeups ? ' Close-ups come first among each candidate\'s pictures.' : ''}` : null,
  };
}

/** A candidate's maker in the owner's words: the service's name from its card, or the agent's own work. */
function makerNames(root: string, ctx: { env?: Record<string, string | undefined>; home?: string } | null | undefined) {
  const env = ctx?.env ?? process.env;
  const cards = safe(() => loadCards({ home: ctx?.home ?? pixelriverHome(env), projectRoot: root }));
  return (c: Candidate) => {
    if (String(c.source ?? '').startsWith('agent.') || c.provider === 'agent') return 'Your agent, in code';
    const name = safe(() => cards?.providers.get(c.provider)?.name);
    return clean(typeof name === 'string' && name.trim() ? name : c.provider ?? c.source ?? 'Unknown', 60);
  };
}

/** A candidate's license in a few words (the whole note sits under Details). */
function licenseWords(c: Candidate) {
  const l: Partial<Candidate['license']> = isRecord(c.license) ? c.license : {};
  if (l.commercial === true) return 'Yours to sell';
  const plan = typeof l.plan === 'string' && l.plan && l.plan !== '*' ? `${capital(clean(l.plan, 24))} plan` : 'Your plan';
  if (l.commercial === false) return `${plan}: not for sale`;
  return l.commercial === 'conditional' ? 'Check before you sell' : 'License unknown: check before you sell';
}

/**
 * What the reveal says above the cards when the winner is not cleared for commercial games: the plan, the license's
 * summary and its credit lines, then what to do. Where to check the terms sits under the card's Details.
 */
function licenseWarning(c: Candidate) {
  const l: Partial<Candidate['license']> = isRecord(c.license) ? c.license : {};
  const plan = typeof l.plan === 'string' && l.plan && l.plan !== '*' ? `the ${capital(clean(l.plan, 24))} plan` : 'your plan';
  const sentence = (text: unknown) => {
    const t = clean(text ?? '', 240).replace(/[.s]+$/, '');
    return t ? `${capital(t)}.` : null;
  };
  const credit = (Array.isArray(l.obligations) ? l.obligations : []).filter((o) => typeof o === 'string' && o.trim());
  const head = l.commercial === false ? `Not cleared for commercial games on ${plan}.` : l.commercial === 'conditional' ? `Cleared for commercial games on ${plan} only under conditions.` : 'Its license is unknown.';
  const next = l.commercial === false ? 'Change the plan or pick again before you sell the game.' : 'Check the terms or pick again before you sell the game.';
  return [head, sentence(l.summary), credit.length ? sentence(`Credit required: ${credit.join('; ')}`) : null, next].filter(Boolean).join(' ');
}

/**
 * A run candidate's recipe in a few words, as bakeoff.json records it (`run: { recipe: { id, revision }, preset,
 * variants }`): `sprite rev 2 · pixel-small · paint gpt-image`; null for a candidate that is no run.
 */
export function recipeWords(run: unknown): string | null {
  if (!isRecord(run) || !isRecord(run.recipe) || typeof run.recipe.id !== 'string') return null;
  const rev = typeof run.recipe.revision === 'number' ? ` rev ${run.recipe.revision}` : '';
  const preset = typeof run.preset === 'string' && run.preset ? [clean(run.preset, 40)] : [];
  const variants = isRecord(run.variants) ? Object.entries(run.variants).filter(([, v]) => typeof v === 'string').sort(([a], [b]) => (a < b ? -1 : 1)).map(([s, v]) => `${clean(s, 32)} ${clean(v, 40)}`) : [];
  return [`${clean(run.recipe.id, 64)}${rev}`, ...preset, ...variants].join(' · ');
}

/**
 * A run candidate's run in the Workshop: its address in Home (`#/workshop/thing/<thing>/run/<run>`) and its number
 * there ("Run 4"); null for a candidate that is no run, or a run this game does not have.
 */
function runPlace(places: (run: string) => RunPlace | null, run: unknown): { to: string; n: number } | null {
  const id = isRecord(run) ? run.id : null;
  if (typeof id !== 'string' || !RUN_ID_RE.test(id)) return null;
  const p = safe(() => places(id));
  return p ? { to: `#/workshop/thing/${encodeURIComponent(p.thing)}/run/${id}`, n: p.n } : null;
}

/** A decided bake-off as the page gets it: who made what, with the winner first in the heading. */
function revealData(v: Extract<PickView, { state: 'revealed' }> & { b: { data: { decision: Decision } } }, maker: ReturnType<typeof makerNames>, all: PickView[], root: string) {
  const { b, review, own, entries, aspect } = v;
  const d = b.data;
  const decision = d.decision;
  const blindOf = (label: unknown) => (review ? Object.entries(review.blind.labels).find(([, l]) => l === label)?.[0] ?? null : null);
  const agent = review?.agent?.pick ? review.agent : null;
  const winner = d.candidates.find((c) => c.label === decision.label) ?? null;
  const winBlind = decision.blind ?? blindOf(decision.label);
  const stamp = `d${(Date.parse(decision.at ?? '') || 0).toString(36)}`;
  // a run candidate's run, named as the Workshop names it (the game's runs read once, and only when one is a run)
  let places: ((run: string) => RunPlace | null) | null = null;
  const placeOf = (run: unknown) => {
    if (run === undefined) return null;
    places ??= safe((): (run: string) => RunPlace | null => runPlaces(root), () => null);
    return runPlace(places, run);
  };
  const cards = d.candidates.map((c, i) => {
    const at = placeOf(c.run);
    const l = blindOf(c.label);
    const rank = agent && l ? agent.ranking.indexOf(l) : -1;
    const e = entries.find((x) => x.cand === c.label && x.n !== null) ?? null;
    // agent! and l!: rank is -1 without both; e.type!: pickIndex gives an index only to a file it has a type for
    return {
      // the blind letter (blind: false where the pick gave none, and `l` only keys the card), and the candidate's label
      l: l ?? String(i + 1), blind: l !== null, label: clean(c.label, 40),
      maker: maker(c), win: c.label === decision.label, clear: c.commercialClear === true, lic: licenseWords(c),
      judge: rank >= 0 ? `Judge: ${ordinal(rank + 1)} · ${shown10(agent!.means?.[l!])}` : null,
      src: e ? fileSrc(v, e, stamp) : null, type: e ? e.type!.media : null,
      source: clean(c.source, 120), note: capital(clean(c.licenseNote ?? '', 400)),
      // a run candidate: its recipe, revision, preset and variants, and its run in the Workshop ("Run 4")
      recipe: recipeWords(c.run), run: at ? { to: at.to, label: `Run ${at.n}` } : null,
    };
  }).sort((x, y) => {
    const [a, b] = x.blind && y.blind ? [x.l, y.l] : [x.label, y.label];
    return a < b ? -1 : a > b ? 1 : 0;
  });
  const by = String(decision.decidedBy ?? '');
  const decided = by === 'both:agreed' ? 'Decided by you; the agent judge agreed.'
    : by === 'both:overridden' ? `Decided by you; the agent judge picked ${agent?.pick ?? 'another'}.`
      : by === 'human' ? (decision.via === 'cli' ? 'Decided by you, relayed by your agent.' : 'Decided by you.')
        : by === 'agent:decide' ? 'Decided by your agent.'
          : `Decided by the agent judge${decision.tie ? ', which settled a tie by the higher score' : ''}.`;
  const warn = winner && winner.commercialClear !== true ? licenseWarning(winner) : null;
  // how often the owner and the agent judge chose the same one, over the game's picks that had both
  const both = all.filter((x) => x.state === 'revealed' && String(x.b.data.decision?.decidedBy ?? '').startsWith('both:'));
  // decision!: the filter above kept only views whose decision says both:
  const agreed = both.filter((x) => x.b.data.decision!.decidedBy === 'both:agreed').length;
  const reason = ['human', 'both:agreed', 'both:overridden'].includes(by) && typeof own?.human?.reason === 'string' ? clean(own.human.reason, MAX_REASON) : '';
  return {
    ...SHELL,
    state: 'revealed',
    where: capital(words(aspect)),
    review: decision.review ?? null,
    decidedAt: decision.at ?? null,
    files: `${stamp}.${v.base}`,
    eyebrow: `Bake-off · ${words(aspect)} · revealed`,
    // the badge and the heading: the winner's blind letter, else its label
    winner: winBlind ?? (winner ? clean(winner.label, 40) : ''),
    title: winBlind ? `Candidate ${winBlind} wins` : `${winner ? clean(winner.label, 40) : 'One'} wins`,
    lead: `${winner ? `Made by ${maker(winner).replace(/^Your /, 'your ')}. ` : ''}${decided}`,
    warn,
    cards,
    reason: reason || null,
    tally: both.length ? `You and the agent judge have agreed on ${agreed} of ${count(both.length, 'pick')}.` : null,
  };
}

/** A pick as the page holds it (./review-page.mts reviewData): what `data` gives, with the review's kind, id and version. */
export type PickData = NonNullable<ReturnType<typeof data>> & { kind: string; id: string; version: string };

/** The review `id` (an aspect) as the page gets it (see ./review-page.mts `data`), or null when it has no such pick. */
function data(root: string, id: unknown, ctx: { env?: Record<string, string | undefined>; home?: string } | null | undefined) {
  if (typeof id !== 'string' || !ASPECT_RE.test(id)) return null;
  const index = pickIndex(root);
  const v = index.views.get(id);
  if (!v) return null;
  if (v.state === 'pick') return pickData(v);
  // the makers' names are read once for an index (it lasts while no bakeoff.json changes): a poll reads no card file
  // stateOf gives 'revealed' only for a bake-off with its decision (its isRecord test)
  if (v.state === 'revealed') return revealData(v as Parameters<typeof revealData>[0], (index.maker ??= makerNames(root, ctx)), index.all, root);
  const screen = { ...SHELL, state: v.state, where: capital(words(id)), eyebrow: `Bake-off · ${words(id)}` };
  if (v.state === 'closed') return { ...screen, review: null, title: 'This pick was closed', lead: 'Your agent changed the candidates. It will ask again.' };
  return { ...screen, review: v.review.id, title: 'Too close to call', lead: 'Your agent makes two closer candidates and asks again.' };
}

/** The picks' files by index (see `entriesOf`): a sparse list from PICK_FILE_BASE. */
const files = (root: string) => pickIndex(root).list;

/** A send of the page for a pick: the choice (a blind letter, or the tie handed back) with the owner's reason and notes on pictures. */
function onSubmit(form: URLSearchParams, root: string, ctx: { env?: Record<string, string | undefined>; home?: string } = {}) {
  const refuse = (error: string, gone = false) => ({ json: { ok: false, error, ...(gone ? { gone: true } : {}) } });
  const aspect = String(form.get('review') ?? '');
  if (!ASPECT_RE.test(aspect)) return refuse('This pick is no longer here. Go back to Home.', true);
  if (form.get('action') !== 'send') return refuse('Unknown action.');
  let out;
  try {
    out = pickInHome({ projectRoot: root, aspect, review: String(form.get('rid') ?? ''), pick: String(form.get('pick') ?? ''), reason: String(form.get('reason') ?? ''), notes: form.get('notes'), home: ctx.home, env: ctx.env ?? process.env });
  } catch (err) {
    const code = field(field(field(err, 'details'), 'error'), 'code');
    return refuse(code === 'bakeoff-not-found' ? 'This pick is no longer here. Go back to Home.' : `Your pick was not recorded (${clean(errorMessage(err) ?? 'an error', 200)}). Your agent has the detail.`, code === 'bakeoff-not-found');
  }
  if (!out.ok) return refuse(out.error, out.gone);
  cache.delete(root);
  // the answer holds the pick as it is now, so the page turns over in place
  return { json: { ok: true, state: out.state, review: data(root, aspect, ctx) } };
}

registerReviewKind('pick', { data, files, render: pickView, onSubmit, css: PICK_CSS });
