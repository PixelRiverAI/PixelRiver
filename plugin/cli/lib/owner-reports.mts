// The owner's play reports: an owner who played the build and said what was wrong with it
// ("when I load the game I get a large black square", "the character animation looks strange") has judged it, even
// when nobody ran the core-loop checkpoint. Those words reach pixelriver/sources/brief.md as request blocks, as relays from
// another session (the prompt hook, `pixelriver wiki capture`) or as answers (brief-blocks.mts). The Owner lane counts them:
// "owner played: N reports (latest <time>), no checkpoint verdict yet: ask for one" instead of "not judged yet". Only a
// real verdict (verdicts.mts) decides met or open.
// A report is a block, recorded once the core loop is built (log.md names M1 done, or M1 has a ticked task), whose
// owner words describe a problem seen in the game (reportLike). A relay counts only the owner's words it quotes, and a
// long pasted message only its quoted spans, so a session prompt that repeats an owner report is not a second report.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { briefBlocks } from './brief-blocks.mts';
import { BRIEF_FILE } from './wiki.mts';

/** How a problem reads: a look, feel or state word after a verb that says what the owner saw ("looks strange", "is broken"). */
const PROBLEM_ADJ = String.raw`(?:strange|weird|wrong|off|bad|awful|terrible|broken|janky|distorted|stretched|ugly|cheap|messed\s+up|odd|glitchy|choppy|laggy|stiff|buggy|frozen|stuck|jittery|blurry|invisible)`;
/** A problem noun counts only as what something is, has, causes or shows, ending its phrase ("there are bugs in the jump", "causes major hitching"), never as a name ("the glitch boss", "bug enemies", "a freeze ray"). */
const PROBLEM_NOUN = String.raw`(?:bugs?|glitch\w*|stutter\w*|hitch\w*|jank\w*|flicker\w*|crash\w*|freez\w*|lag\w*)(?=\s*(?:$|[.,;:!)]|(?:when|whenever|in|on|with|after|and|at|every|during|while|if|since|because|from|for|so|all|again)\b))`;
/**
 * Words that report a problem the owner saw in the game, each in an observation frame (a game-design noun such as a
 * bug enemy, a freeze ray or a glitch boss is no report): a look or feel word after a verb, a negated look/feel/work, a
 * can't, a black or blank square or screen, "sucks", a problem noun as what something is, has, causes or shows, and
 * the game or a part of it that crashed, froze, stutters or flickers.
 */
const PROBLEM_RE = new RegExp([
  String.raw`(?:\b(?:looks?|looked|feels?|felt|seems?|seemed|sounds?|sounded|reads?|moves?|moved|plays?|played|is|are|was|were|gets?|got|runs?|ran)|'s|'re)\s+(?:\w+\s+){0,3}${PROBLEM_ADJ}\b`,
  String.raw`\b(?:does|did|is|was|are)\s*n'?o?t\s+(?:look|feel|seem|sound|work|load|play|move)\b|\bdoesn'?t\s+(?:look|feel|seem|sound|work|load|play|move)\b|\bdoesnt\s+(?:look|feel|seem|sound|work|load|play|move)\b`,
  String.raw`\b(?:can'?t|cannot|won'?t)\s+(?:see|jump|move|shoot|play|load|start|hear|read|tell)\b`,
  String.raw`\b(?:black|blank|grey|gray|white|pink)\s+(?:/\s*\w+\s+)?(?:square|screen|frame|box|rectangle)\b`,
  String.raw`\bsucks?\b`,
  String.raw`\b(?:is|are|was|were|keeps?|kept|gets?|got|getting|has|have|had|causes?|caused|causing|there'?s|there\s+(?:is|are|was|were)|i\s+(?:see|saw|get|got|notice\w*|hit|found|ran\s+into))\s+(?:\w+\s+){0,3}${PROBLEM_NOUN}`,
  String.raw`\b(?:it|game|this|that|everything|screen|page|tab|browser|player|camera|character)\s+(?:\w+\s+)?(?:crash(?:ed|es)|froze|freezes|glitch(?:ed|es)|stutter(?:s|ed)|hitch(?:es|ed)|flicker(?:s|ed)|lags|lagged)\b`,
  String.raw`\b(?:keeps?|kept)\s+(?:crashing|freezing|glitching|stuttering|hitching|flickering|lagging)\b`,
].join('|'), 'i');
/** A sentence that starts by asking for work rather than reporting what the owner saw ("Make sure we…", "Please add…"). */
const ASK_RE = /^(?:please\s+|pls\s+|can you\s+|could you\s+|would you\s+)?(?:make sure|make|add|change|fix|remove|use|give|try|let|turn|set|put|show|hide|move|replace|tell|keep|stop|start|run|go|do|launch|build|write|send|check)\b/i;
/** The clauses after an ask's own ("fix it, the jump feels wrong": "the jump feels wrong"). */
const afterAsk = (s: string) => s.split(/[,;:–—]|\s-\s|\bbecause\b|\bsince\b/i).slice(1).join(' ');
/** The longest owner text read whole: a longer one (a pasted session prompt) is read only for its quoted spans. */
export const LONG_TEXT = 600;

const sentencesOf = (t: unknown) => String(t ?? '').replace(/\r\n?/g, '\n').split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
/** Quoted spans ("…", “…”) of a text. */
const quoted = (t: unknown) => [...String(t ?? '').matchAll(/["“]([^"”\n]{12,600})["”]/g)].map((m) => m[1]);

/**
 * The sentences of `text` that report a problem the owner saw: not a question, and a sentence that starts with an ask
 * only when a clause after the ask reports ("fix it, the jump feels wrong"; never "fix any bugs you find").
 */
export function reportSentences(text: string): string[] {
  return sentencesOf(text).filter((s) => !/\?\s*$/.test(s) && PROBLEM_RE.test(ASK_RE.test(s) ? afterAsk(s) : s));
}

/** Does the text read as an owner's play report? */
export const reportLike = (text: string) => reportSentences(text).length > 0;

/** One report's text for comparing: lower case, words only. */
const key = (s: string) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** The owner's words a block carries: a relay's (or relayed request's) quoted owner words, else its own words. */
function ownerTexts(b: ReturnType<typeof briefBlocks>[number]) {
  if (b.kind === 'verdict') return [];
  if (b.ownerWords?.length) return b.ownerWords;
  if (b.kind !== 'request') return [];
  return b.texts.flatMap((t) => (t.length > LONG_TEXT ? quoted(t) : [t]));
}

/** The time a block's stamp names, in epoch ms (local time, as brief.md writes it), or null. */
function stampMs(stamp: unknown) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(String(stamp ?? ''));
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0)).getTime() : null;
}

/**
 * The owner's play reports in brief.md: `{ count, latest, reports: [{ time, heading, words }] }`, oldest first. Each
 * block counts once, and a block whose report sentences all repeat an earlier report is not counted again. `since`
 * (epoch ms): only blocks stamped at or after it count (the core loop's build); null counts every stamped block.
 */
export function ownerReports(root: string, { since = null, text = null }: { since?: number | null; text?: string | null } = {}) {
  let raw = text;
  if (raw === null) {
    try {
      raw = readFileSync(path.join(root, ...BRIEF_FILE.split('/')), 'utf8');
    } catch {
      return { count: 0, latest: null, reports: [] };
    }
  }
  const seen = new Set();
  const reports = [];
  for (const b of briefBlocks(raw)) {
    const at = stampMs(b.time);
    if (at === null || (since !== null && at < since)) continue;
    const found = ownerTexts(b).flatMap(reportSentences);
    const fresh = found.filter((s) => !seen.has(key(s)));
    for (const s of found) seen.add(key(s));
    if (!fresh.length) continue;
    reports.push({ time: b.time, heading: b.heading, words: fresh[0] });
  }
  return { count: reports.length, latest: reports.at(-1)?.time ?? null, reports };
}

/**
 * When the core loop was built, for counting reports: the start of the day log.md says M1 was done, else (M1 has a
 * ticked task, the build is playable) null (count every stamped block), else undefined (nothing built: no reports).
 */
export function coreLoopSince({ m1Ticked, m1DoneDay = null }: { m1Ticked: boolean; m1DoneDay?: string | null }) {
  if (m1DoneDay) return stampMs(m1DoneDay);
  return m1Ticked ? null : undefined;
}

/**
 * The Owner lane with the owner's play reports: while the core loop has no verdict (and the build is not hands-off),
 * "core-loop not judged yet" becomes "owner played: N reports (latest <time>), no checkpoint verdict yet: ask for one".
 * The lane stays open; a real verdict decides it.
 * @param lane verdicts.mts ownerLane's answer
 */
export function withOwnerReports(lane: { met: boolean | null; text: string; areas: any[] }, r: ReturnType<typeof ownerReports>, { handsOff = null }: { handsOff?: string | null } = {}) {
  const core = lane.areas?.[0];
  if (!r?.count || handsOff || !core || core.state !== 'unjudged') return lane;
  const said = `owner played: ${r.count} report${r.count === 1 ? '' : 's'} in pixelriver/sources/brief.md (latest ${r.latest}), no checkpoint verdict yet: ask for one (pixelriver play --checkpoint core-loop, or pixelriver wiki verdict --on core-loop)`;
  const text = /core-loop (?:redesigned, )?not judged yet/.test(lane.text) ? lane.text.replace(/core-loop (?:redesigned, )?not judged yet/, said) : `${said}; ${lane.text}`;
  return { ...lane, met: false, text, reports: r.count };
}

/** The local date log.md says M1 was done ("M1 done", "M1-M3 done" under a "## YYYY-MM-DD" heading), or null. */
export function m1DoneDay(logText: unknown) {
  let day = null;
  let found = null;
  for (const l of String(logText ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    const h = /^##\s+(\d{4}-\d{2}-\d{2})\b/.exec(l);
    if (h) {
      day = h[1];
      continue;
    }
    // log.md is newest first: the last match is the oldest
    if (day && /\bM1\b(?:\s*(?:[-–—]|to|through|,|and|&)\s*M\d{1,2})*\s*(?:(?:is|are|now)\s+)?(?:done|closed|complete(?:d)?|finished)\b(?!(?:\s+|-)audit\b)/i.test(l)) found = day;
  }
  return found;
}

/**
 * The owner's reports since the core loop was built, for the Owner lane (computeLanes): none before M1 has a ticked
 * task. Never throws.
 */
export function reportsFor(root: string, { outline = null, logText = '' }: { outline?: { milestones: Array<{ n: number; items: Array<{ ticked: boolean }> }> } | null; logText?: string } = {}) {
  try {
    const m1 = outline?.milestones?.find((m) => m.n === 1) ?? outline?.milestones?.[0] ?? null;
    const since = coreLoopSince({ m1Ticked: Boolean(m1?.items?.some((it) => it.ticked)), m1DoneDay: m1DoneDay(logText) });
    return since === undefined ? { count: 0, latest: null, reports: [] } : ownerReports(root, { since });
  } catch {
    return { count: 0, latest: null, reports: [] };
  }
}
