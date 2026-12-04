// Wiki lint rules for the feel contract (a lint module: wiki.mts loads it and calls lintRules). design/feel.md
// `## Contract` holds the core loop's outcomes as numbers; pixelriver scenario run measures them into .pixelriver/feel/latest.json.
//   - feel-contract-empty: M1 is closed (or the game is at Finishing) and design/feel.md is missing or its contract has
//     no rows;
//   - feel-miss: a row that latest.json measured outside its target (judged again when the target changed since);
//     a warning while building too;
//   - feel-unmeasured (Finishing only): a measurable row with no measurement (no events for it, or no latest.json);
//   - feel-target-invalid: a Target outside the grammar (1-3, <= 1.5 s, >= 70%, 2 s ± 0.5, < 400 ms), or one whose
//     unit does not fit its metric (a measured row that could not be judged for that reason);
//   - feel-metric-unknown (a note, never an error: the metric words are a seed list);
//   - bot-proof-reachability (a warning): a scenario whose `proves` names fun, feel, difficulty or balance was played
//     only by bots whose proof label is reachability or baseline (latest.json bots).
// No rule asks for a particular metric: a puzzle or racing game's contract of gap, rate and count rows is complete.
// Warnings while building; errors at Finishing, except in an onboarded game (warnings).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { FEEL_LATEST, FEEL_PAGE, judge, METRIC_SHAPES, parseContract, parseMetric, parseTarget } from './feel.mts';
import type { checkContract } from './feel.mts';
import { planOutline } from './progress.mts';

/** A `proves` that claims more than reachability: fun, feel, difficulty, balance (and their kin). */
const EXPERIENCE_CLAIM_RE = /\b(fun|feel\w*|difficult\w*|balanc\w*|challeng\w*|fair\w*)\b/i;
const LATEST = FEEL_LATEST.split(path.sep).join('/');
const PRESET_HINT = 'pixelriver feel init --preset <genre> (pixelriver-new-game references/genre-content.md, Feel presets)';

/** A page from ctx.readPage as lint's page shape (null when missing). */
function pageOf(ctx: Parameters<typeof lintRules>[0], rel: string) {
  let p = null;
  try {
    p = ctx.readPage?.(rel) ?? null;
  } catch {
    p = null;
  }
  if (!p || typeof p.text !== 'string') return null;
  const bodyLine = Number.isInteger(p.bodyLine) && p.bodyLine > 0 ? p.bodyLine : 1;
  const body = typeof p.body === 'string' ? p.body : p.text.split('\n').slice(bodyLine - 1).join('\n');
  return { path: rel, text: p.text, body, data: p.frontmatter ?? p.data ?? {}, bodyLine, error: null };
}

/** Is M1 closed (every task closed), or has a later milestone a closed task? */
function m1ClosedOrLaterWork(plan: Parameters<typeof planOutline>[0]) {
  const outline = planOutline(plan);
  const m1 = outline.milestones.find((m) => m.n === 1);
  return Boolean((m1 && m1.open === 0) || outline.milestones.some((m) => m.n >= 2 && m.done > 0));
}

function readLatest(root: string) {
  try {
    return JSON.parse(readFileSync(path.join(root, ...LATEST.split('/')), 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

export function lintRules(ctx: {
    root?: string; project?: Record<string, any> | null; finishing?: boolean; stage?: string;
    readPage?: (rel: string) => any;
  }): Array<{ path: string; line?: number; rule: string; message: string; severity: 'error' | 'warning' | 'note' }> {
  const project = ctx?.project ?? null;
  const finishing = Boolean(ctx.finishing) || ctx.stage === 'finishing';
  const strict = finishing && project?.mode !== 'existing';
  const severity = strict ? 'error' : 'warning';
  const out: ReturnType<typeof lintRules> = [];
  const feel = pageOf(ctx, FEEL_PAGE);
  const rows = feel ? parseContract(feel.text) : [];

  if (!rows.length && (finishing || m1ClosedOrLaterWork(pageOf(ctx, 'plan.md')))) {
    out.push({
      path: FEEL_PAGE,
      rule: 'feel-contract-empty',
      severity,
      message: `${feel ? 'design/feel.md ## Contract has no rows' : 'no feel contract (design/feel.md)'} and M1 is closed: agree the core loop's feel as numbers before production art and polish (hits or seconds to clear a pack, the player's share of kills, how often something happens): ${PRESET_HINT} writes the page with the genre's start values; fill the rows with the owner. A game without combat uses gap, rate and count over its own events`,
    });
  }

  const latest = readLatest(ctx.root ?? '.');
  // latest.json is checkFeel's own output: Array.isArray proves only that rows is an array, not each row's fields (the
  // filter checks metric; the rest is read as checkContract wrote it)
  const measured = new Map((Array.isArray(latest?.rows) ? (latest.rows as ReturnType<typeof checkContract>) : []).filter((r) => r && typeof r.metric === 'string').map((r) => [r.metric, r] as const));
  for (const row of rows) {
    const metric = parseMetric(row.metric);
    if (metric.unknown !== undefined || metric.error) {
      out.push({ path: FEEL_PAGE, line: row.line, rule: 'feel-metric-unknown', severity: 'note', message: `${metric.error ?? `unknown metric "${metric.unknown}"`}: this row is not measured (the seed metrics: ${METRIC_SHAPES.join('; ')}); a new word is fine when you measure it yourself and say how in its Why` });
      continue;
    }
    if (!parseTarget(row.target)) {
      out.push({ path: FEEL_PAGE, line: row.line, rule: 'feel-target-invalid', severity, message: `target "${row.target}" of ${row.metric} is not in the target grammar (1-3, <= 1.5 s, >= 70%, 2 s ± 0.5, < 400 ms): write a number, a range or a bound with its unit` });
      continue;
    }
    const m = measured.get(row.metric);
    const value = m && m.measured !== null && m.measured !== undefined ? m.measured : null;
    // a motion row whose window timed out misses with no value (never a fabricated one): a miss all the same
    if (value === null && m?.kind === 'miss' && m.target === row.target) {
      out.push({ path: FEEL_PAGE, line: row.line, rule: 'feel-miss', severity, message: `${row.metric} missed in ${LATEST}${latest?.at ? ` (${latest.at})` : ''}: ${m.note ?? 'a measurement window failed'}` });
      continue;
    }
    if (value === null) {
      if (!finishing) continue;
      const why = !latest ? `no ${LATEST} yet: run pixelriver scenario run, then pixelriver feel check` : m?.note ?? `not in ${LATEST} (the contract changed since the last run: run pixelriver feel check)`;
      out.push({ path: FEEL_PAGE, line: row.line, rule: 'feel-unmeasured', severity, message: `${row.metric} has no measurement (${why}): a scenario whose bot plays that part of the loop measures it; or take the row out with the owner's agreement` });
      continue;
    }
    // value is non-null only when m is (its line above), so m is a stored row from here on
    const same = m!.target === row.target;
    const pass = same ? m!.pass : judge(value, m!.unit ?? '', row.target, row.metric);
    // measured but not judged: the target's unit does not fit the metric (the stored row says so, or judging it again does)
    if (pass === null && (same ? m!.kind === 'unit' : true)) {
      out.push({ path: FEEL_PAGE, line: row.line, rule: 'feel-target-invalid', severity, message: `target "${row.target}" of ${row.metric} cannot be judged${same && m!.note ? ` (${m!.note})` : ": its unit does not fit the metric"}: write the target in the metric's unit (a time in ms or s, a share in %, a motion distance in its signal's wu, px or deg, anything else a plain number), then run pixelriver feel check` });
      continue;
    }
    if (pass !== false) continue;
    const unit = m!.unit === '%' ? '%' : m!.unit ? ` ${m!.unit}` : '';
    const gave: unknown = m && typeof m === 'object' && 'scenarios' in m ? m.scenarios : null;
    const names = Array.isArray(gave) ? gave.filter((s): s is string => typeof s === 'string') : [];
    const from = names.length ? ` on ${names.join(', ')}` : '';
    out.push({
      path: FEEL_PAGE,
      line: row.line,
      rule: 'feel-miss',
      severity,
      message: `${row.metric} measured ${value}${unit}${from} (target ${row.target}${same ? '' : `; measured when the target was ${m!.target}`}) in ${LATEST}${latest?.at ? ` (${latest.at})` : ''}: tune the knobs on ## Tuning (live in the play window's Tune, then their defaults in defineKnobs) toward the target and re-run the scenarios, or agree a new target with the owner and say why in the row; when those scenarios do not play that part as a player does, name the ones that do after the metric ("<metric> in <scenario>")`,
    });
  }

  // a fun / feel / difficulty / balance claim proven only by bots that play as no person can
  const byScenario = new Map();
  for (const b of Array.isArray(latest?.bots) ? latest.bots : []) {
    if (!b || typeof b.scenario !== 'string' || typeof b.proves !== 'string' || !EXPERIENCE_CLAIM_RE.test(b.proves)) continue;
    const s = byScenario.get(b.scenario) ?? { proves: b.proves, file: b.file ?? null, bots: [] };
    const label = `${b.id} (${b.proof})`;
    if (!s.bots.includes(label)) s.bots.push(label);
    if (b.proof === 'experience') s.experience = true;
    byScenario.set(b.scenario, s);
  }
  for (const [name, s] of byScenario) {
    if (s.experience) continue;
    out.push({
      path: s.file ?? FEEL_PAGE,
      rule: 'bot-proof-reachability',
      severity: 'warning',
      message: `scenario "${name}" proves "${s.proves}" but only ${s.bots.join(', ')} played it: a reachability run (all characters, perfect aim, full information or reactions under 150 ms) shows a goal can be reached, never that it is fun, fair or hard enough; add a run with an experience bot (one character, reactionMs 150 or more, aim assist or none, screen information: the novice), or prove reachability only`,
    });
  }
  return out;
}
