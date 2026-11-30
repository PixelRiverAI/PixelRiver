// The correctness review's Workflow scripts and the pure rules they embed. Two scripts share one body:
// - the per-round script `pixelriver review packet` writes (.pixelriver/review/r<n>/review-workflow.js, started with scriptPath),
//   whose CONFIG is a literal with every prompt inline;
// - the shipped plugin workflow plugin/workflows/review.js (pixelriver:review), made by pluginWorkflowScript(). A Workflow
//   script cannot read files, so it starts with one agent that reads the round's workflow-input.json, checks that
//   copy against the digest the CLI wrote into it, and then points each agent at its prompt file.
// The functions marked "embedded" are copied into both scripts by their own source text (Function.prototype.toString),
// so the scripts and the CLI can never disagree: they use no imports and no outer names except each other, and
// nothing the Workflow runtime forbids (Date.now, Math.random, new Date()). Both scripts also carry CAPS as a literal
// and hold whatever config they get to it (boundCaps), so the round's size lives in code, not in an editable input.
//
// The embedded functions live in ./review-workflow.page.mjs (plain JavaScript, typed by its .page.d.mts), because
// Node blanks a .mts file's types with spaces and a typed function would ship the gaps; they are imported and
// re-exported here.
import { decideFinding, titleOverlap, dedupeFindings, similarPairs, normalizeFinding, assignIds, countFindings, planBatches, skepticBox, digestOf, readArgs, slashPath, isAbsolutePath, samePath, reviewRootOf, gameLine, quoted, checkInput, boundCaps, orchestrationProblems, resultErrors, startingResult } from './review-workflow.page.mjs';
export type { JsonInput, SkepticAnswer, ReviewFinding, ReviewCaps, ReviewConfig, StartingConfig } from './review-workflow.page.mjs';
export { decideFinding, titleOverlap, dedupeFindings, similarPairs, normalizeFinding, assignIds, countFindings, planBatches, skepticBox, digestOf, readArgs, slashPath, isAbsolutePath, samePath, reviewRootOf, gameLine, quoted, checkInput, boundCaps, orchestrationProblems, resultErrors, startingResult };

/** How a review actually ran: a workflow, subagents the root started, or one agent. */
export const ORCHESTRATION_MODES = Object.freeze(['workflow', 'subagents', 'single']);
/** What a skeptic that returned nothing (died, halted, skipped) records: never a refutation. */
export const NO_ANSWER = 'no answer: the skeptic died, was halted or was skipped (not a refutation)';
/** What a later skeptic records when an earlier one already confirmed the finding (it could not change the decision). */
export const NOT_NEEDED = 'not run: an earlier skeptic confirmed it, so it is kept either way';
/**
 * The review's sizes, written into both scripts as a literal and enforced there by `boundCaps`, so an edited input or
 * script cannot make a round larger: 3 finder lenses, 2 skeptic angles, at most `maxPerLens` findings per lens, and
 * `minAgents`..`maxAgents` agents per run (1 packet reader, 3 lenses, 1 recorder and one skeptic agent per angle need 7),
 * `defaultAgents` (the host's "under 10 agents" size guideline) unless `pixelriver review packet --max-agents` says more.
 */
export const CAPS = Object.freeze({ lenses: 3, skeptics: 2, maxPerLens: 10, minAgents: 7, maxAgents: 30, defaultAgents: 9 });
/** The default agent cap of one review run: the host's "under 10 agents" size guideline. */
export const DEFAULT_MAX_AGENTS = CAPS.defaultAgents;
/** The plugin workflow's input file in a round folder (the recheck's is RECHECK_INPUT). */
export const WORKFLOW_INPUT = 'workflow-input.json';
export const RECHECK_INPUT = 'recheck-input.json';

const EMBEDDED = [decideFinding, titleOverlap, dedupeFindings, similarPairs, normalizeFinding, assignIds, countFindings, planBatches, skepticBox, digestOf, readArgs, slashPath, isAbsolutePath, samePath, reviewRootOf, gameLine, quoted, checkInput, boundCaps, orchestrationProblems, resultErrors, startingResult];
/** The CAPS literal both scripts carry before their body. */
const CAPS_LINE = `const CAPS = ${JSON.stringify(CAPS)};`;

/** The shared body after ORCH, CONFIG and the embedded rules: plain JS for the Workflow runtime. */
const BODY = String.raw`// the caps live in code: whatever the config says, a round runs 3 lenses, 2 skeptic angles and at most CAPS.maxAgents agents
const CAPPED = boundCaps(CONFIG, CAPS);
if (CAPPED.problem) {
  log(CAPPED.problem + ': nothing ran; make the packet again with pixelriver review packet (never edit its files or scripts)');
  return { ran: false, problem: CAPPED.problem };
}
const C = CAPPED.config;
// the result's shape is checked before any reviewer starts: one this run could not record (a recheck of a result whose
// notes are one string, a range that is no commit) stops it now, not at pixelriver review log after the whole review
const SHAPE = resultErrors(startingResult(C, ORCH.preAgents), C.round);
if (SHAPE.length) {
  const why = 'the result this review would write does not have the result shape (' + SHAPE.slice(0, 3).join('; ') + (SHAPE.length > 3 ? '; ' + (SHAPE.length - 3) + ' more' : '') + ')';
  log(why + ': nothing ran; make the packet again with pixelriver review packet' + (C.recheck ? ' --round ' + C.round + ' --recheck after fixing result.json (pixelriver review log --round ' + C.round + ' --check lists what is wrong)' : ''));
  return { ran: false, problem: why };
}
const RANK = { major: 0, medium: 1, minor: 2 };
const FINDINGS_SCHEMA = {
  type: 'object',
  properties: {
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          severity: { type: 'string', enum: ['major', 'medium', 'minor'] },
          file: { type: 'string' },
          line: { type: 'integer' },
          title: { type: 'string' },
          scenario: { type: 'string' },
          evidence: { type: 'string' },
        },
        required: ['severity', 'file', 'line', 'title', 'scenario', 'evidence'],
      },
    },
  },
  required: ['findings'],
};
const VERDICTS_SCHEMA = {
  type: 'object',
  properties: {
    verdicts: {
      type: 'array',
      items: {
        type: 'object',
        properties: { id: { type: 'string' }, verdict: { type: 'string', enum: ['confirmed', 'refuted'] }, reason: { type: 'string' } },
        required: ['id', 'verdict', 'reason'],
      },
    },
  },
  required: ['verdicts'],
};
const RECORD_SCHEMA = {
  type: 'object',
  properties: { written: { type: 'boolean' }, path: { type: 'string' }, problem: { type: 'string' } },
  required: ['written', 'path'],
};
const clipReason = (s) => {
  const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  return t.length > 600 ? t.slice(0, 597) + '...' : t;
};
// every agent goes through start(), so the count the result records is the count that ran. Each role asks for its
// plugin agent type (pixelriver:review-lens, pixelriver:skeptic, pixelriver:recorder). A host without that type ("agent type '<t>' not
// found") runs the default agent in the same slot, and every later call does too; a type the user's permission rules
// deny is never swapped for an agent with more tools: nothing runs (its lens or check gives no answer, so nothing is
// dropped: an unanswered check leaves a finding unverified, kept) and later calls for that type start nothing. Any other
// failure (a spent budget, a host error) is noted with its reason and gives no answer, so the run still returns its result.
let started = ORCH.preAgents;
let fallbackReason = null;
const denied = {};
const failed = {};
const start = async (prompt, opts) => {
  if (opts.agentType && denied[opts.agentType]) return null;
  started += 1;
  const o = Object.assign({}, opts);
  if (fallbackReason) delete o.agentType;
  const fail = (err) => {
    failed[opts.label] = clipReason(err && err.message ? err.message : err).slice(0, 200);
    note('"' + opts.label + '" failed: ' + failed[opts.label]);
    return null;
  };
  try {
    return await agent(prompt, o);
  } catch (e) {
    const raw = String(e && e.message ? e.message : e);
    if (o.agentType && /denied by permission rule|denied by the current permission settings/i.test(raw)) {
      started -= 1;
      if (!denied[o.agentType]) note('plugin agent ' + o.agentType + ' is denied by your permission settings (' + clipReason(raw).slice(0, 200) + '): not run; allow Agent(' + o.agentType + '), then pixelriver review packet --round ' + C.round + ' --recheck runs what gave no answer');
      denied[o.agentType] = true;
      return null;
    }
    if (o.agentType && /agent type '[^']+' not found|unknown agent type|no agent named/i.test(raw)) {
      if (!fallbackReason) note('plugin agent type ' + o.agentType + ' not found here: the default agent runs instead');
      fallbackReason = 'plugin agent type ' + o.agentType + ' not found: the default agent ran instead';
      delete o.agentType;
      try {
        return await agent(prompt, o);
      } catch (e2) {
        return fail(e2);
      }
    }
    return fail(e);
  }
};
// every lens, skeptic and recorder is told the game's absolute folder first: workflow agents start in the session's
// folder (the plugin workflow's checked root, else the round's own config.root)
const GAME_ROOT = slashPath(ORCH.root || C.root);
const GAME_LINE = isAbsolutePath(GAME_ROOT) ? gameLine(GAME_ROOT) + '\n\n' : '';
// an inline prompt (the per-round script), or the prompt file the CLI wrote (the plugin workflow)
const promptOf = (x, tail) => GAME_LINE + (typeof x.prompt === 'string' ? x.prompt : 'Your instructions are in the file ' + x.promptFile + ': read the whole file first, then follow it exactly.' + (tail ? ' ' + tail : ''));
const decisive = (s) => Boolean(s && (s.verdict === 'confirmed' || s.verdict === 'refuted'));

const previous = C.recheck ? C.recheck.findings.map((f) => ({ ...f, skeptics: (f.skeptics || []).slice() })) : [];
const lensesToRun = C.recheck ? C.lenses.filter((l) => C.recheck.lensesToRun.includes(l.id)) : C.lenses;
const lensReport = C.recheck ? (C.recheck.lenses || []).filter((l) => !C.recheck.lensesToRun.includes(l.id)) : [];
// a recheck keeps the earlier notes (a list: SHAPE checked it), except those about what it runs again: the lenses it
// re-runs (their own notes and their failed "find: <title>" call) and every failed skeptic or recorder call
const staleNote = (n) => {
  const s = String(n);
  if (lensesToRun.some((l) => s.includes('"' + l.title + '"') || s.indexOf('"find: ' + l.title + '" failed: ') === 0)) return true;
  return s.indexOf('"record result.json" failed: ') === 0 || (s.indexOf('"skeptic ') === 0 && s.includes('" failed: '));
};
const notes = C.recheck ? (Array.isArray(C.recheck.notes) ? C.recheck.notes : []).filter((n) => !staleNote(n)) : [];
const note = (text) => {
  notes.push(text);
  log(text);
};
CAPPED.clamped.forEach(note);
const K = C.skeptics.length;
// the agent cap: the finders and the recorder are fixed; the skeptics share what is left, at least one per angle
const skepticRoom = Math.max(K, C.maxAgents - started - lensesToRun.length - 1);

phase('Find');
if (lensesToRun.length) log('Round ' + C.round + ': ' + lensesToRun.length + ' read-only finder lens(es) over ' + C.range.from.slice(0, 7) + '..' + C.range.to.slice(0, 7) + '; at most ' + (started + lensesToRun.length + skepticRoom + 1) + ' agents in all');
const answers = await parallel(lensesToRun.map((l) => () => start(promptOf(l, C.readOnly), { label: 'find: ' + l.title, phase: 'Find', schema: FINDINGS_SCHEMA, agentType: 'pixelriver:review-lens' })));
const candidates = [];
answers.forEach((answer, i) => {
  const l = lensesToRun[i];
  if (!answer || !Array.isArray(answer.findings)) {
    lensReport.push({ id: l.id, status: 'died', findings: 0 });
    note('finder lens "' + l.title + '" returned nothing (died or halted): its part of the checklist is not covered; pixelriver review packet --round ' + C.round + ' --recheck runs it again');
    return;
  }
  // normalizeFinding fills what a finder left empty, so only a finding with nothing to say is dropped (and said)
  const raw = answer.findings.map((f) => normalizeFinding(f, l.id));
  const blank = raw.filter((f) => !f.title);
  if (blank.length) note('finder lens "' + l.title + '": ' + blank.length + ' finding(s) with no title and no scenario: dropped (' + blank.map((f) => f.file + (f.line ? ':' + f.line : '')).join(', ') + ')');
  const list = raw.filter((f) => f.title).sort((a, b) => RANK[a.severity] - RANK[b.severity]);
  if (list.length > C.maxPerLens) note('finder lens "' + l.title + '": kept the ' + C.maxPerLens + ' most severe of ' + list.length + ' findings (' + (list.length - C.maxPerLens) + ' dropped)');
  const taken = list.slice(0, C.maxPerLens);
  lensReport.push({ id: l.id, status: 'ok', findings: taken.length });
  candidates.push(...taken);
});
const merged = dedupeFindings(candidates, previous);
if (merged.duplicates) log(merged.duplicates + ' duplicate finding(s) merged');
const fresh = assignIds(merged.unique, C.round, previous).map((f) => ({ ...f, skeptics: [] }));
const all = [...previous, ...fresh];
for (const [a, b] of similarPairs(all)) {
  if (fresh.some((f) => f.id === a || f.id === b)) note(a + ' and ' + b + ' are in the same file with similar titles: check whether they are one bug before fixing both (nothing was merged)');
}

phase('Verify');
// Skeptic k runs only for findings still undecided, in the slots with no verdict yet (a recheck re-runs the dead ones).
// A confirmation keeps a finding whatever a later skeptic says, so skipping the later skeptic changes no decision.
// Several findings share one skeptic agent, so the round fits the agent cap and every finding is still checked.
const shown = (f) => ({ id: f.id, severity: f.severity, file: f.file, line: f.line, title: f.title, scenario: f.scenario, evidence: f.evidence });
const batchBox = (n) => skepticBox(n, C.skepticMinutes, C.minutes);
const idsText = (batch) => (batch.length <= 4 ? batch.map((f) => f.id).join(' ') : batch.slice(0, 3).map((f) => f.id).join(' ') + ' +' + (batch.length - 3));
let skepticAgents = 0;
for (let k = 0; k < K; k += 1) {
  const todo = all.filter((f) => decideFinding(f.skeptics) === 'unverified' && !decisive(f.skeptics[k]));
  if (!todo.length) continue;
  const room = Math.max(1, skepticRoom - skepticAgents - (K - k - 1));
  const batches = planBatches(todo, room);
  log('skeptic ' + (k + 1) + ' (' + C.skeptics[k].id + '): ' + todo.length + ' finding(s) in ' + batches.length + ' agent(s); each tries to refute them');
  const replies = await parallel(batches.map((batch, b) => () => start(
    promptOf(C.skeptics[k], C.readOnly) +
      '\n\nYour notes file (partial results): ' + C.notesDir + '/skeptic-' + (k + 1) + '-' + (b + 1) + '.md: append each verdict there as you reach it.' +
      '\nTime box: about ' + batchBox(batch.length) + ' minute(s) for these ' + batch.length + ' finding(s); answer with what you have when it ends.' +
      '\n\nThe finding(s) to check, each on its own: answer one verdict per id; leave out an id you did not check (it stays unverified, never a refutation):\n' + JSON.stringify(batch.map(shown), null, 2),
    { label: 'skeptic ' + (k + 1) + ': ' + idsText(batch), phase: 'Verify', schema: VERDICTS_SCHEMA, agentType: 'pixelriver:skeptic' },
  )));
  skepticAgents += batches.length;
  batches.forEach((batch, b) => {
    const got = new Map();
    for (const v of replies[b] && Array.isArray(replies[b].verdicts) ? replies[b].verdicts : []) {
      const id = String((v && v.id) || '').trim().toLowerCase();
      if (id && !got.has(id) && decisive(v)) got.set(id, v);
    }
    for (const f of batch) {
      const v = got.get(String(f.id).toLowerCase());
      f.skeptics[k] = v ? { verdict: v.verdict, reason: clipReason(v.reason) } : { verdict: 'unverified', reason: C.noAnswer };
    }
  });
}
for (const f of all) {
  const decided = decideFinding(f.skeptics) !== 'unverified';
  for (let k = 0; k < K; k += 1) if (!f.skeptics[k]) f.skeptics[k] = { verdict: 'unverified', reason: decided ? C.notNeeded : C.noAnswer };
  f.status = decideFinding(f.skeptics);
}
const order = C.lenses.map((l) => l.id);
const before = C.recheck && C.recheck.orchestration && Number.isInteger(C.recheck.orchestration.agents) ? C.recheck.orchestration.agents : 0;
const result = {
  round: C.round,
  range: { from: C.range.from, to: C.range.to },
  findings: all.map((f) => Object.assign({ id: f.id, severity: f.severity, file: f.file, line: f.line, title: f.title, scenario: f.scenario, evidence: f.evidence, status: f.status, skeptics: f.skeptics }, f.lens ? { lens: f.lens } : {})),
  counts: countFindings(all),
  lenses: lensReport.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id)),
  notes,
  // the recorder below is the last agent
  orchestration: { mode: 'workflow', agents: before + started + 1, fallbackReason },
};
if (result.counts.unverified) log(result.counts.unverified + ' finding(s) unverified (a skeptic gave no answer): treat them as kept, or run pixelriver review packet --round ' + C.round + ' --recheck');

phase('Record');
// checked again before the recorder writes it: a result pixelriver review log would refuse is returned, never written
const BAD = resultErrors(result, C.round);
if (BAD.length) {
  log('the review result does not have the result shape (' + BAD.slice(0, 3).join('; ') + '): result.json was not written; save the JSON this workflow returns after fixing it, then pixelriver review log --round ' + C.round);
  return Object.assign({}, result, { problem: 'result shape: ' + BAD.join('; ') });
}
// effort 'low' on the call too: the default agent that stands in for a missing pixelriver:recorder type runs at low as well
// a recorder call that fails (a spent budget, a host error) loses nothing: the result is returned for the root to save
const recorded = await start(promptOf(C.recorder) + '\n\n<<<RESULT_JSON\n' + JSON.stringify(result, null, 2) + '\nRESULT_JSON>>>', { label: 'record result.json', phase: 'Record', schema: RECORD_SCHEMA, effort: 'low', agentType: 'pixelriver:recorder' });
const recordError = failed['record result.json'] || null;
// the count above includes the recorder; a denied recorder never started
result.orchestration.agents = before + started;
if (!recorded || !recorded.written) log('result.json was not written' + (recordError ? ' (the recorder failed: ' + recordError + ')' : recorded && recorded.problem ? ' (' + clipReason(recorded.problem).slice(0, 200) + ')' : '') + ': save the JSON this workflow returns to ' + C.resultPath + ' yourself (or pass its output file to pixelriver review log --round ' + C.round + ' --from <file>), then run pixelriver review log --round ' + C.round);
else log(result.counts.kept + ' kept, ' + result.counts.refuted + ' refuted, ' + result.counts.unverified + ' unverified (' + result.orchestration.agents + ' agents); next: pixelriver review log --round ' + C.round);
return result;
`;

/**
 * The plugin workflow's start: read the round's input with one agent, check it, then run the shared body. The agent
 * starts in the session's folder, which need not be the game's: an absolute "game" or packet from args names the game
 * (an absolute packet is kept exactly), else the reader reports the game's absolute folder (the one holding
 * pixelriver/project.json) and the round folder, and a relative packet is resolved inside it. With no absolute game folder,
 * or an input made in another game, nothing runs.
 */
const PLUGIN_LOAD = String.raw`const ORCH = { preAgents: 1, root: null };
const A = readArgs(args);
const INPUT_NAME = A.recheck ? 'recheck-input.json' : 'workflow-input.json';
const LOAD_SCHEMA = {
  type: 'object',
  properties: { found: { type: 'boolean' }, root: { type: 'string' }, packet: { type: 'string' }, file: { type: 'string' }, input: { type: 'object' }, hasResult: { type: 'boolean' }, problem: { type: 'string' } },
  required: ['found', 'root', 'packet'],
};
// the game's folder: an absolute "game" or packet from args, kept as given (forward slashes); else the reader finds it
// from the session's folder, and a relative packet is resolved inside it, never in the session's folder
const askedAbsPacket = isAbsolutePath(A.packet) ? slashPath(A.packet) : null;
const knownRoot = (isAbsolutePath(A.game) ? slashPath(A.game) : null) || reviewRootOf(askedAbsPacket) || null;
const inGame = (r, rel) => (r.endsWith('/') ? r : r + '/') + slashPath(rel).replace(/^(?:\.\/)+/, '').replace(/^\/+/, '');
const underRoot = (r, p) => {
  const a = slashPath(r).toLowerCase().replace(/\/$/, '');
  const b = slashPath(p).toLowerCase();
  return b === a || b.startsWith(a + '/');
};
const folder = askedAbsPacket
  ? 'the folder ' + askedAbsPacket + ' (when that names a file, the folder it is in)'
  : A.packet
    ? 'the folder ' + (knownRoot ? inGame(knownRoot, A.packet) : A.packet + ' inside the game\'s folder') + ' (when that names a file, the folder it is in)'
    : A.round
      ? 'the folder ' + (knownRoot ? inGame(knownRoot, '.pixelriver/review/r' + A.round) : '.pixelriver/review/r' + A.round + ' of the game\'s folder')
      : 'the newest folder .pixelriver/review/r<N> (highest N) of the game\'s folder' + (knownRoot ? ' (' + knownRoot + ')' : '') + ' that has ' + INPUT_NAME + (A.recheck ? '' : ' and no result.json');
const findRoot = (from) => 'root: the game\'s folder, the one that holds pixelriver/project.json: run pixelriver project show --json' + (from ? ' --cwd ' + quoted(from) : '') + ' once and report its "root" (an absolute path, forward slashes). Never search other folders for a PixelRiver project or another .pixelriver folder: with no project there, root is "" and problem says "no PixelRiver project in ' + (from || 'the current folder') + '".';
phase('Load');
const loaded = await agent([
  'Read one file and answer with what is in it. READ-ONLY: never edit, create, move or delete a file, and run nothing but file reads, folder listings' + (knownRoot ? '' : ' and the one pixelriver command below') + '.',
  knownRoot ? gameLine(knownRoot) : '',
  knownRoot ? 'root: ' + knownRoot + ' (given).' : findRoot(askedAbsPacket || A.game) + ' Then cd to it.',
  'The file: ' + INPUT_NAME + ' in ' + folder + '. Look only inside the game\'s folder.',
  'Answer found: true, root: the game\'s folder, packet: the folder that holds the file, file: its path (root, packet and file as absolute paths with forward slashes), and input: the JSON object in it exactly as written: every key and value, each string character for character (no reformatting, nothing added or left out). The workflow checks your copy against the digest inside it.',
  'Also answer hasResult: true when that folder has a file named result.json, else false.',
  'When there is no such file, answer found: false, root and packet as far as you know them ("" otherwise), and problem: where you looked.',
].filter(Boolean).join('\n'), { label: 'read the packet', phase: 'Load', schema: LOAD_SCHEMA, effort: 'low' });
const root = knownRoot || (loaded && isAbsolutePath(loaded.root) ? slashPath(loaded.root) : null);
const ARGS_HINT = '{"packet": "<the absolute path of its .pixelriver/review/rN folder>", "round": N' + (A.recheck ? ', "recheck": true' : '') + '}';
let problem = !loaded || !loaded.found || !loaded.input ? 'no ' + INPUT_NAME + ' was read from ' + folder + (loaded && loaded.problem ? ' (' + loaded.problem + ')' : '') : checkInput(loaded.input, A);
let next = 'make the packet with pixelriver review packet' + (A.recheck ? ' --round <n> --recheck' : '') + ', then start the script it wrote with scriptPath, or this workflow with args ' + ARGS_HINT;
// no agent runs without the game's absolute folder: one started in the session's folder would review another game
if (!problem && !root) {
  problem = 'the reader found no game folder' + (loaded.problem ? ' (' + loaded.problem + ')' : '') + ' and no absolute packet or game folder was given';
  next = 'start this workflow with args ' + ARGS_HINT + ' (or add "game": "<the game\'s absolute folder>")';
}
// the input names the game it was made in (its prompt files, notes and result.json are there): it must be this one
if (!problem && !samePath(loaded.input.root, root)) {
  problem = 'the packet input was made in the game at ' + slashPath(loaded.input.root) + ', not in ' + root + ' (the game this run reviews)';
  next = 'in the game at ' + root + ', make the packet with pixelriver review packet' + (A.recheck ? ' --round <n> --recheck' : '') + ', then start this workflow with args ' + ARGS_HINT;
}
// a full review of a round that has its result would overwrite the verdicts: only a recheck rewrites result.json
if (!problem && !A.recheck && loaded.hasResult === true) {
  const R = loaded.input.round;
  problem = 'round ' + R + ' already has result.json, and a full review would overwrite its verdicts';
  next = 'log it with pixelriver review log --round ' + R + '; to re-run only what gave no answer: pixelriver review packet --round ' + R + ' --recheck, then its recheck-workflow.js with scriptPath, or this workflow with args {"packet": "<the absolute path of the round folder>", "round": ' + R + ', "recheck": true}';
}
if (problem) {
  log(problem + ': nothing ran; ' + next);
  return { ran: false, problem, root };
}
ORCH.root = root;
// the round folder: an absolute packet from args as given; else the reader's when it is inside the game; else the
// relative packet, or the input's round, inside the game
const PACKET = askedAbsPacket || (isAbsolutePath(loaded.packet) && underRoot(root, loaded.packet) ? slashPath(loaded.packet) : null) || inGame(root, A.packet || '.pixelriver/review/r' + loaded.input.round);
log('round ' + loaded.input.round + ' of the game at ' + root + ' (packet ' + PACKET + ')');
const CONFIG = loaded.input;
`;

/** The shipped plugin workflow's meta: a pure literal (the Workflow runtime reads it without running the script). */
const PLUGIN_META = {
  name: 'review',
  description: 'PixelRiver correctness review of a packet from pixelriver review packet (args: {"packet": "<the absolute path of .pixelriver/review/rN>", "round": N}; "game": "<the game\'s absolute folder>" when the session runs elsewhere): 1 packet reader, 3 read-only finder lenses, skeptics with several findings per agent (skeptic 2 only where skeptic 1 did not confirm; kept unless both refute it), 1 recorder: at most 9 agents unless the packet allows more (never more than 30); writes result.json',
  whenToUse: 'After pixelriver review packet, as an alternative to starting its review-workflow.js with scriptPath; read-only except result.json and each agent\'s notes file',
  phases: [
    { title: 'Load', detail: 'one agent reads the round\'s workflow-input.json (recheck-input.json for a recheck) in the game\'s folder and reports that folder; its copy must match the digest' },
    { title: 'Find', detail: '3 read-only finder lenses over the diff' },
    { title: 'Verify', detail: 'skeptics try to refute each finding, several findings per agent; skeptic 2 only where skeptic 1 did not confirm' },
    { title: 'Record', detail: 'write .pixelriver/review/rN/result.json' },
  ],
};

/**
 * The per-round Workflow script: `export const meta = {…}` first (a pure JSON literal), then ORCH and CONFIG (the
 * round, the range, the prompts the CLI wrote), the embedded rules and the shared body. Run it with `scriptPath`.
 */
export function workflowScript({ meta, config, version = '' }: { meta: Record<string, unknown>; config: Record<string, unknown>; version?: string }) {
  return [
    `export const meta = ${JSON.stringify(meta, null, 2)}`,
    `// Made by \`pixelriver review packet\`${version ? ` (PixelRiver ${version})` : ''}: a read-only correctness review. Do not edit it: make it again with`,
    '// pixelriver review packet. Every agent it starts is read-only, except the recorder, which writes result.json only, and',
    '// each agent\'s own notes file.',
    '',
    'const ORCH = { preAgents: 0 };',
    `const CONFIG = ${JSON.stringify(config, null, 2)};`,
    CAPS_LINE,
    '',
    ...EMBEDDED.map((fn) => `${fn.toString()}\n`),
    BODY,
  ].join('\n');
}

/**
 * The shipped plugin workflow, plugin/workflows/review.js: the same embedded rules and body as `workflowScript`, after
 * a start that reads the round's workflow-input.json (or recheck-input.json) with one agent. No version or path in
 * it, so it changes only when the review's logic does (a test keeps the file equal to this text).
 */
export function pluginWorkflowScript() {
  return [
    `export const meta = ${JSON.stringify(PLUGIN_META, null, 2)}`,
    '// The PixelRiver correctness review as a plugin workflow (pixelriver:review). Made from plugin/cli/lib/review-workflow.mts by',
    '// pluginWorkflowScript(): do not edit it by hand. Every agent is read-only, except the recorder, which writes',
    '// result.json only, and each agent\'s own notes file. A Workflow script cannot read files, so the first agent reads',
    '// the round\'s input (written by pixelriver review packet) and the copy must match the digest in it.',
    '',
    ...EMBEDDED.map((fn) => `${fn.toString()}\n`),
    CAPS_LINE,
    PLUGIN_LOAD,
    BODY,
  ].join('\n');
}
