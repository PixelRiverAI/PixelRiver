// Wiki lint rules for the owner's judgment (a lint module: wiki.mts loads it and calls lintRules). The owner judges
// the core loop before bulk art and paid generation, two rejections of an area reset its design, and nothing the owner
// rejected is called done. The verdicts live in verdicts.md (verdicts.mts).
//   - core-loop-unjudged (a gate rule): past M1 (its tasks closed) with an art or content task ticked in a later
//     milestone, or paid generation recorded after M1 closed, and no core-loop verdict (a `skipped` verdict counts: it
//     records "not judged by you"); at Finishing, any game without one. Hands-off (pixelriver/project.json handsOff, or an
//     unattended run) is a note, never a wait: the final note says the owner has not played the core loop;
//   - verdict-reset-needed: an area with 2 rejections since its last accepted verdict or reset: its polish and tuning
//     tasks wait for the design reset (pixelriver wiki verdict --reset). An error at any stage;
//   - done-with-rejection (Finishing): an area whose last verdict is rejected;
//   - verdict-unknown (note): a Verdicts row whose verdict is none of accepted, rejected, mixed, skipped, reset.
// Warnings while building; errors at Finishing (verdict-reset-needed at any stage).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { FINISHING_ID, claimOf, loggedClosed, planOutline } from './progress.mts';
import { CORE_LOOP, RESET, RESET_AFTER, VERDICTS, VERDICTS_PAGE, areaState, handsOffReason, parseVerdicts, verdictAreas } from './verdicts.mts';
import { readSpend } from './services/ledger.mts';
import { count as countOf } from './output.mts';

/** A task that makes art or content: what the core-loop checkpoint holds back until the owner has played the loop. */
const ART_TASK_RE = /\b(?:art|sprites?|spritesheets?|models?|3d|textures?|animations?|rigs?|tiles?|tilesets?|backgrounds?|portraits?|icons?|music|soundtrack|sound effects|sfx|audio|voices?|vfx|particles|levels?|content|enemy (?:types|roster)|bosses|cutscenes?|assets?)\b/i;
/** A milestone after M1 written as a label ("M3: hero model", "m4/hero", a task id "m5"): a colon, a slash or the end follows it. */
const MILESTONE_LABEL_RE = /\bm(?:[2-9]|[1-9]\d)(?=\s*[:/]|\s*$)/i;
/** Every "M<n>" word in a text ("M3 hero model", "m3-hero", "boss music (M4)"). */
const MILESTONE_WORD_RE = /\bm(\d{1,3})\b/gi;

/**
 * Does a ledger line's purpose or task id name a milestone after M1: as a label, or as an "M<n>" word whose number is
 * one of the plan's milestones? In a five-milestone plan "M3 hero model" does and "M16 rifle sprite" (a name) does not.
 * @param planned the plan's milestone numbers
 */
function namesLaterMilestone(text: string, planned: Set<number>) {
  if (MILESTONE_LABEL_RE.test(text)) return true;
  for (const m of text.matchAll(MILESTONE_WORD_RE)) {
    const n = Number(m[1]);
    if (n > 1 && planned.has(n)) return true;
  }
  return false;
}

/** A page's text from the lint context (the whole file or its body: both read the same here), or null. */
function textOf(ctx: Parameters<typeof lintRules>[0], rel: string) {
  try {
    const p = ctx.readPage?.(rel);
    if (p && typeof p.text === 'string') return p.text;
  } catch {
    // fall through to the file
  }
  try {
    return ctx.wikiDir ? readFileSync(path.join(ctx.wikiDir, rel), 'utf8') : null;
  } catch {
    return null;
  }
}

/** The day log.md first says M1 is done ("## 2026-10-26" above "M1 done"), or null. */
function m1ClosedDay(logText: unknown) {
  let day = null;
  let found = null;
  for (const line of String(logText ?? '').split(/\r?\n/)) {
    const d = /^##\s+(\d{4}-\d{2}-\d{2})\b/.exec(line);
    if (d) day = d[1];
    else if (day && loggedClosed(line).has(1) && (found === null || day < found)) found = day;
  }
  return found;
}

/**
 * Paid generation after M1: ledger lines with a cost (usd or credits above 0) dated after the day log.md closed M1, or
 * whose purpose or task id names a later milestone (namesLaterMilestone over the plan's milestone numbers). Their count.
 */
function paidAfterM1(root: string | null | undefined, closedDay: string | null, planned: Set<number>) {
  let n = 0;
  for (const e of root ? readSpend(root) : []) {
    const cost = Number(e.usd) > 0 || Number(e.credits) > 0;
    if (!cost) continue;
    const later = (closedDay && typeof e.at === 'string' && e.at.slice(0, 10) > closedDay) || [e.purpose, e.taskId].some((s) => typeof s === 'string' && namesLaterMilestone(s, planned));
    if (later) n += 1;
  }
  return n;
}

export function lintRules(ctx: {
    root?: string | null; wikiDir?: string; project?: Record<string, any> | null; finishing?: boolean;
    readPage?: (rel: string) => ({ text: string } | null); env?: Record<string, string | undefined>;
  }): Array<{ path: string; line?: number; rule: string; message: string; severity: 'error' | 'warning' | 'note'; gate?: boolean }> {
  const project = ctx?.project ?? null;
  const atFinishing = ctx.finishing === true ? 'error' : 'warning';
  const out: ReturnType<typeof lintRules> = [];
  const verdicts = parseVerdicts(textOf(ctx, VERDICTS_PAGE) ?? '');

  for (const v of verdicts) {
    if (VERDICTS.includes(v.verdict) || v.verdict === RESET) continue;
    out.push({ path: VERDICTS_PAGE, line: v.line, rule: 'verdict-unknown', severity: 'note', message: `the ${v.area} row's verdict "${v.verdict}" is none of ${[...VERDICTS, RESET].join(', ')}: it counts as no verdict; record the owner's verdict again with pixelriver wiki verdict` });
  }

  for (const area of verdictAreas(verdicts)) {
    const s = areaState(verdicts, area);
    if (s.rejections >= RESET_AFTER) {
      out.push({
        path: VERDICTS_PAGE,
        line: s.last?.line,
        rule: 'verdict-reset-needed',
        severity: 'error',
        message: `the owner rejected ${area} ${s.rejections} times since its last accepted verdict or reset: polish and tuning tasks for it wait. Reset the design: re-run the feel interview with the owner (their reference games), rewrite the contract, rebuild the loop, then pixelriver wiki verdict --reset --on ${area} --follow-up "<what changed>"; particles or more tuning of the same loop are no answer`,
      });
    }
    if (ctx.finishing === true && s.state === 'rejected' && s.rejections < RESET_AFTER) {
      out.push({
        path: VERDICTS_PAGE,
        line: s.last?.line,
        rule: 'done-with-rejection',
        severity: atFinishing,
        gate: true,
        message: `the owner's last verdict on ${area} is rejected ("${String(s.last?.words ?? '').replace(/\s+/g, ' ').slice(0, 80)}"): it is not done. Change what they named and offer pixelriver play --checkpoint ${area} again, or record their newer words (pixelriver wiki verdict … --verdict accepted|mixed|skipped)`,
      });
    }
  }

  const core = areaState(verdicts, CORE_LOOP);
  // a game finished before the checkpoint existed: its core loop is past judging before art (nothing once done)
  if (core.state === 'unjudged') {
    // the second read gives the text the first one just found (the same page, read again on the same line)
    const outline = planOutline(textOf(ctx, 'plan.md') ? { text: textOf(ctx, 'plan.md')! } : null);
    const m1 = outline.milestones.find((m) => m.n === 1);
    const pastM1 = Boolean(m1 && m1.open === 0 && outline.milestones.some((m) => m.n > 1));
    const art = pastM1 ? outline.items.filter((it) => it.ticked && it.milestone && it.milestone !== 'M1' && it.milestone !== FINISHING_ID && ART_TASK_RE.test(claimOf(it.text))) : [];
    let paid = 0;
    if (pastM1) {
      try {
        paid = paidAfterM1(ctx.root, m1ClosedDay(textOf(ctx, 'log.md')), new Set(outline.milestones.map((m) => m.n)));
      } catch {
        paid = 0;
      }
    }
    const due = ctx.finishing === true || art.length > 0 || paid > 0;
    if (due) {
      const nobody = handsOffReason(project, ctx.env ?? process.env);
      const why = ctx.finishing === true && !art.length && !paid ? 'at Finishing' : [art.length ? `${countOf(art.length, 'art or content task')} ticked after M1 (first: "${claimOf(art[0].text).slice(0, 70)}")` : null, paid ? `${countOf(paid, 'paid generation call')} after M1` : null].filter(Boolean).join(' and ');
      if (nobody) {
        out.push({ path: VERDICTS_PAGE, rule: 'core-loop-unjudged', severity: 'note', message: `the owner has not judged the core loop (${why}); ${nobody} never waits for them: the measured feel stands in, and pixelriver status and the final note say "not judged by you"` });
      } else {
        out.push({
          path: VERDICTS_PAGE,
          rule: 'core-loop-unjudged',
          severity: atFinishing,
          gate: true,
          message: `no core-loop verdict from the owner (${why}): the M1 checkpoint asks them before bulk art and paid generation. Open pixelriver play --checkpoint core-loop --setup <a 30-90 s representative fight or run>, then record their answer (pixelriver play wait records it; in chat: pixelriver wiki verdict "<their words>" --on core-loop --verdict accepted|rejected|mixed); when they decline, --verdict skipped records "not judged by you". Code work never waits for it`,
        });
      }
    }
  }
  return out;
}
