export const meta = {
  "name": "done-audit",
  "description": "PixelRiver done audit (Finishing 7): 1 reader, 1 fresh auditor (behaviour and security checks first, on the production build with real input), then only when needed 1 collector and 1 more auditor for the checks it did not reach. At most 4 agents, never 2 auditors at once.",
  "whenToUse": "Once the build is feature-complete and Finishing 1-6 pass, and pixelriver audit ready says ready (the reader runs it: no auditor starts while it lists a blocker, unless \"despite\": \"<why>\"). Args: optional { \"commit\": \"<sha>\", \"minutes\": <n>, \"game\": \"<the game's absolute folder>\" (when the session runs elsewhere), \"reports\": [<the report paths you ran on the audited commit first: the behaviour run's report.json, hitch.json, the audio coverage block>], \"despite\": \"<why audit with the known blockers>\" }; a re-audit after a blocker fix: { \"recheck\": \"<the fix>\", \"checks\": [<check numbers it touches>], \"round\": <k, the re-audit number> }. When it returns, run its recordCommand (pixelriver critic record --audit ...).",
  "phases": [
    { "title": "Read", "detail": "1 low-effort agent reads the commit, pixelriver budget, pixelriver review status, pixelriver audit ready and the brief" },
    { "title": "Audit", "detail": "1 fresh auditor: checks 1-8 (behaviour and security) first, then 9-15 (records)" },
    { "title": "Collect", "detail": "only when an auditor died: 1 low-effort agent reads its notes file (the follow-up auditor's while a slot is free)" },
    { "title": "Follow-up", "detail": "only for checks not reached: 1 more fresh auditor, for those checks only" }
  ]
}

// Shipped with PixelRiver as /pixelriver:done-audit (pixelriver-build references/done-audit.md). The caps live here, not in prose:
// 1 auditor at a time, at most 1 follow-up auditor (for checks the first did not reach), at most 4 agents in all.
// The Workflow runtime forbids Date.now, Math.random and new Date(): the root adds the date to the record.

const MAX_AGENTS = 4;
const DEFAULT_MINUTES = 15;
const BEHAVIOUR = [1, 2, 3, 4, 5, 6, 7, 8];
/** @type {[number, string, string][]} */ const CHECKS = [
  [1, 'URL values', 'every URL-parameter read is dev-only and nothing user-controlled reaches innerHTML: pixelriver ship-check is clean (no kit, and no "pixelriver" in dist/ but the credit), and a {"goto": {"query": ...}} dev override changes nothing on the production build'],
  [2, 'Every sound plays, at sane levels', 'each shipped audio file starts at least once in a real-input run (report audioCoverage.neverStarted empty; cite tech/verification.md "## Audio coverage"), music starts after the first gesture, and pixelriver audio levels flags no file (a game whose sound is made in code has no file to level: the mix at the speakers it reports has no peak flag, and every named sound started)'],
  [3, 'Settings survive a reload', 'change volume, mute and every toggle with real input, then storage, reload, storage and a screenshot: the values read back the same'],
  [4, 'Music resumes', 'after pause and resume (audio.music.resumedAfterPause: true) and after the tab is hidden and shown'],
  [5, 'One input, one action', 'blur, then one Enter (and Space, and a tap on phone) on the title, on pause and on game over: each does exactly one thing'],
  [6, 'A full run', 'Start to an ending with real input on desktop and on the phone size of the orientation pixelriver/project.json records: no softlock, crash, console or page error or failed request, and every mode behind the menu starts and ends'],
  [7, 'Asked for and the hook', 'each design/scope.md "## Asked for" item, every player-facing item of the requests in pixelriver/sources/brief.md and the "## Signature hook" are visible in the main mode, read literally'],
  [8, 'Ship checks', 'pixelriver playtest . --sizes auto passes (its asset and animation warnings fail the check), the credits screenshot shows the PixelRiver badge under Tools and pixelriver ship-check --finishing has no credit-missing error (or ship.credit records a license exception the owner gave in writing), a pixel-art game has a whole-number pixel scale at every size, pixelriver scan has no hit, pixelriver services licenses has no blocker and no shipped media without provenance'],
  [9, 'Evidence', 'ticked items in plan.md, polish/juice.md and the gameplay checklist cite files that exist and show the claimed effect (spot-check at least 10 visible effects); the scenario event captures (sheets/scenario-events.png) are judged against pixelriver-polish references/catalog.md §14 HUD and §18 Layout, and the words on them and on the title and end screens against its §22 Words (placeholder or starter text a player can reach fails; two names for one thing is reported); the automation-branch and kit-edited warnings of pixelriver ship-check and every ship.* waiver in the waiver list it ends with are reported (only waivers that silence an error are counted, ship.credit among them; more than five is a known gap)'],
  [10, 'Asset pages', 'every project.json aspect and shipped generated file has an assets/ page with Files, Source, Prompt or recipe, License and Integration'],
  [11, 'Critic log and difficulty', 'polish/juice.md "## Critic pass" follows references/critic-round.md, and design/progression.md "## Difficulty curve" has measured bot outcomes inside their targets (re-run one band)'],
  [12, 'Look', 'art/direction.md "## Look breakdown" has a true Look, Methods, Decision, Winner and Still differs per art aspect; "## Target match" was re-measured after each change on the gradeable axes, scale included, and a gap above about 30% on density or composition is an open item or a known gap the user accepted; with Game Targets (a lock in pixelriver/targets/game-targets.json) pixelriver targets check is complete instead, its scores from a fresh scorer with evidence (re-check three low important ones)'],
  [13, 'Wiki', 'pixelriver wiki lint --finishing has 0 errors, generated.at times are real, and every code-path-missing and tuning-drift finding is listed'],
  [14, 'Correctness review', 'pixelriver review status: a review covers the game files up to the audited commit, and every kept or unverified finding is fixed with a regression scenario'],
  [15, 'The editor', 'a game with the playtest kit (one without it, "playtest kit: n/a": n/a): pixelriver editor prints what it declares to the PixelRiver Editor, and a game that declares nothing at all (no knobs, entity types, readouts or labelled actions: the owner\'s Tweaks tab is empty) fails as a blocker (an onboarded game\'s, mode "existing", as a record failure); every feel row of design/feel.md and design/controls.md is a knob read where it is used (pixelriver wiki lint --finishing has no feel-not-knob finding, or the row says "not a knob: <why>"), each kind of thing the game places is an entity type with its items (or "entity types: n/a: <why>" on tech/verification.md), the numbers worth watching are readouts and the test actions carry a label, and a committed scenario with "editor" steps passes: these partial gaps are record failures'],
];
const RULES = [
  'PixelRiver rules for this job:',
  '- PixelRiver CLI: bare `pixelriver` (on PATH in the Bash tool), else in bash `node "${PIXELRIVER_HOME:-$HOME/.pixelriver}/bin/pixelriver.mjs"` (in PowerShell `node "$(if ($env:PIXELRIVER_HOME) { $env:PIXELRIVER_HOME } else { "$HOME/.pixelriver" })/bin/pixelriver.mjs"`); never a versioned plugin path.',
  '- Wiki first: run the `pixelriver wiki brief` command named below and read what it prints (if the command is unknown, read the ## Open questions and newest entries of pixelriver/wiki/learnings.md, never all of it, then pixelriver/wiki/design/scope.md and pixelriver/sources/brief.md).',
  '- Write each result to your notes file the moment you have it; when your time box ends, stop and return what you have.',
  '- Never sleep-poll and never run a foreground until/while ... sleep loop: run a command once, read its output, move on.',
  '- Run a long command (a playtest, a playtest script, perf hitch) in the foreground with a timeout that fits inside your time box (the Bash tool\'s timeout, up to 10 minutes), never in the background: a command you start in the background never wakes you, so you would stop waiting and your checks would never be written. Never end your turn while a command of yours still runs.',
  '- Delete only paths you name in full; never rm -rf a shell variable or a glob. Start no subagents or workflows.',
].join('\n');
// the reader and the collector: the same rules in one line (they read, so they delete nothing)
const READER_RULES = 'PixelRiver rules: bare `pixelriver` (on PATH in the Bash tool), else in bash `node "${PIXELRIVER_HOME:-$HOME/.pixelriver}/bin/pixelriver.mjs"` (in PowerShell `node "$(if ($env:PIXELRIVER_HOME) { $env:PIXELRIVER_HOME } else { "$HOME/.pixelriver" })/bin/pixelriver.mjs"`), never a versioned plugin path. Run each command once and read its output: never sleep-poll and never run a foreground until/while ... sleep loop. Delete nothing (never rm -rf a shell variable or a glob). Start no subagents or workflows.';

// ------------------------------------------------- the game's folder (the same block in every PixelRiver workflow)
// Workflow agents start in the session's folder, which need not be the game's: a relative .pixelriver/... there is another
// game's. So the reader reports the game's absolute folder, and every agent is told it.
/** Whether a path is absolute: a drive (D:/ or D:\), or a leading / or \ (POSIX, UNC). */
const isAbsolute = (/** @type {unknown} */ p) => typeof p === 'string' && /^(?:[A-Za-z]:[\\/]|[\\/])/.test(p.trim());
/** A path with forward slashes and no trailing slash (a drive root keeps its slash: D:/). */
const slashed = (/** @type {unknown} */ p) => {
  const s = String(p == null ? '' : p).trim().replace(/\\/g, '/').replace(/\/+$/, '');
  return !s || /^[A-Za-z]:$/.test(s) ? s + '/' : s;
};
/** A project-relative path inside the game's absolute folder. */
const inGame = (/** @type {string} */ root, /** @type {unknown} */ rel) => (root.endsWith('/') ? root : root + '/') + String(rel == null ? '' : rel).trim().replace(/\\/g, '/').replace(/^(?:\.\/)+/, '').replace(/^\/+/, '').replace(/\/+$/, '');
/** Whether an absolute path is the game's folder or inside it (case-insensitive: Windows and macOS ignore case). */
const underRoot = (/** @type {string} */ root, /** @type {unknown} */ p) => {
  const r = slashed(root).toLowerCase().replace(/\/$/, '');
  const x = slashed(p).toLowerCase();
  return x === r || x.startsWith(r + '/');
};
/** The line every agent of the run gets: the game's absolute folder, and no other game. */
const gameLine = (/** @type {string | null} */ root) => 'The game is at ' + root + ': cd there first, and never search for another .pixelriver folder (one anywhere else is another game).';
/** What is wrong with a folder from args that starts with ~ (nothing here expands it), or null. */
const tildePath = (/** @type {unknown} */ p) => (typeof p === 'string' && /^~/.test(p.trim()) ? p.trim() + ' starts with ~, which nothing here expands: give the absolute path' : null);
/** A path as one shell word for bash and PowerShell: in double quotes, or in single quotes when it holds $, a backtick, " or \ (which double quotes would expand or end). */
const quoted = (/** @type {string} */ s) => (/[$`"\\]/.test(s) && !s.includes("'") ? "'" + s + "'" : '"' + s + '"');
/** The reader's step for the game's folder when no absolute one was given: the PixelRiver project at `from`, never a search. */
const findRoot = (/** @type {string | null} */ from) => 'root: the game\'s folder, the one that holds pixelriver/project.json: run `pixelriver project show --json' + (from ? ' --cwd ' + quoted(from) : '') + '` once and report its "root" (an absolute path, forward slashes). Never search other folders for a PixelRiver project or another .pixelriver folder: with no project there, root is "" and problem says "no PixelRiver project in ' + (from || 'the current folder') + '".';


const CHECK_ITEM = {
  type: 'object',
  properties: {
    id: { type: 'integer' },
    result: { type: 'string', enum: ['pass', 'fail', 'not reached'] },
    blocker: { type: 'boolean' },
    where: { type: 'string' },
    what: { type: 'string' },
    ran: { type: 'string' },
  },
  required: ['id', 'result', 'blocker', 'where', 'what', 'ran'],
};
const READ_SCHEMA = {
  type: 'object',
  properties: {
    root: { type: 'string' },
    commit: { type: 'string' },
    agentMinutes: { type: 'integer' },
    pastBudget: { type: 'boolean' },
    reviewStatus: { type: 'string' },
    openFindings: { type: 'integer' },
    requests: { type: 'boolean' },
    behaviourScript: { type: 'boolean' },
    ready: { type: 'boolean' },
    problem: { type: 'string' },
    knownBlockers: { type: 'string' },
  },
  required: ['root', 'commit', 'agentMinutes', 'pastBudget', 'reviewStatus', 'openFindings', 'requests', 'behaviourScript', 'ready', 'problem', 'knownBlockers'],
};
const AUDIT_SCHEMA = {
  type: 'object',
  properties: { checks: { type: 'array', items: CHECK_ITEM }, knownGaps: { type: 'array', items: { type: 'string' } } },
  required: ['checks', 'knownGaps'],
};

/** @type {string[]} */ const notes = [];
const note = (/** @type {string} */ text) => {
  notes.push(text);
  log(text);
};
const clip = (/** @type {unknown} */ s, /** @type {number} */ n) => {
  const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 3) + '...' : t;
};
const str = (/** @type {unknown} */ v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const int = (/** @type {unknown} */ v, /** @type {number} */ min, /** @type {number} */ max) => {
  const n = typeof v === 'string' && /^\s*\d+\s*$/.test(v) ? Number(v) : v;
  return typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max ? n : null;
};

/**
 * The Workflow args as an object. An object is used as is. A string that holds JSON (typed after the slash command,
 * or a stringified object) is parsed first; a Windows path typed with single backslashes is kept in the path keys
 * (packet, dir, game, root). A JSON array, or an array with anything but strings, is the positional list `_`. A string
 * with a slash and no --flag is one path, spaces and all, plus a bare number after it. Any other string or array of
 * strings is read as `--key value` pairs plus positional words.
 * @param {unknown} a
 * @returns {Record<string, unknown>}
 */
function readArgs(a) {
  if (typeof a === 'string' && /^\s*[[{]/.test(a)) {
    const parse = (/** @type {string} */ s) => {
      try {
        return { v: JSON.parse(s) };
      } catch {
        return null;
      }
    };
    let got = parse(a);
    // text that is not JSON as typed may be JSON with a Windows path's single backslashes (\Games)
    if (!got && a.includes('\\')) got = parse(a.replace(/\\(?!")/g, '\\\\'));
    else if (got && got.v && typeof got.v === 'object' && !Array.isArray(got.v)) {
      // in a path, a control character came from a backslash meant as a folder separator (\temp, \r2)
      /** @type {Record<string, string>} */ const letter = { '\b': 'b', '\f': 'f', '\n': 'n', '\r': 'r', '\t': 't' };
      for (const k of ['packet', 'dir', 'game', 'root']) {
        if (typeof got.v[k] === 'string') got.v[k] = got.v[k].replace(/[\b\f\n\r\t]/g, (c) => '\\' + letter[c]);
      }
    }
    // not JSON after all: read it as words below
    if (got) a = got.v;
  }
  if (a && typeof a === 'object' && !Array.isArray(a)) return /** @type {Record<string, unknown>} */ (a);
  if (Array.isArray(a) && !a.every((t) => typeof t === 'string')) return { _: a };
  if (typeof a === 'string' && /[\\/]/.test(a) && !/(?:^|\s)--?[A-Za-z]/.test(a)) {
    // a bare number after the path is a word of its own (a round)
    const m = /^(.*\S)\s+(\d+)$/.exec(a.trim());
    const one = (/** @type {string} */ s) => s.trim().replace(/^"(.*)"$/, '$1');
    return { _: m ? [one(m[1]), m[2]] : [one(a)] };
  }
  const toks = Array.isArray(a) ? a : String(a == null ? '' : a).split(/\s+/).filter(Boolean);
  /** @type {Record<string, unknown> & { _: unknown[] }} */ const out = { _: [] };
  for (let i = 0; i < toks.length; i += 1) {
    const m = /^--?([A-Za-z][\w-]*)(?:=(.*))?$/.exec(toks[i]);
    if (!m) out._.push(toks[i]);
    else if (m[2] != null) out[m[1]] = m[2];
    else if (i + 1 < toks.length && !/^--?[A-Za-z]/.test(toks[i + 1])) out[m[1]] = toks[(i += 1)];
    else out[m[1]] = 'true';
  }
  return out;
}

// The open correctness-review findings (kept or unverified) `pixelriver review status` showed the reader; null when unknown.
let openFindings = /** @type {number | null} */ (null);
const REVIEW_CHECK = 14;
const EDITOR_CHECK = 15;
// Whether `pixelriver audit ready` (the reader's knownBlockers) listed check 15: the game declares nothing to the editor.
let editorEmpty = false;
/**
 * Whether a failed check blocks done: every behaviour or security check (1-8), check 14 for an open kept or unverified
 * finding (done-audit.md: a blocker, never a known gap), and check 15 for a game that declares nothing to the
 * PixelRiver Editor (an empty Tweaks tab, as a missing mode would be). Check 14 failed only for game files changed since
 * the last covered review, and check 15 failed for a partial gap (a feel row still a constant, a type without items),
 * are record failures: the auditor says so (blocker false), and the reader saw no open finding and no check 15 blocker.
 */
const blocks = (/** @type {number} */ id, /** @type {unknown} */ auditorBlocker) => BEHAVIOUR.includes(id) || (id === REVIEW_CHECK && (auditorBlocker === true || openFindings !== 0)) || (id === EDITOR_CHECK && (auditorBlocker === true || editorEmpty));

/** @typedef {{ id: number, result: string, blocker: boolean, where: string, what: string, ran: string }} Check */
/** An auditor's checks, by id (1-15, CHECKS), one per id (the first kept), texts clipped. */
function cleanChecks(/** @type {unknown} */ list) {
  /** @type {Check[]} */ const out = [];
  for (const c of Array.isArray(list) ? list : []) {
    const id = int(c && c.id, 1, CHECKS.length);
    if (!id || out.some((o) => o.id === id)) continue;
    const result = ['pass', 'fail', 'not reached'].includes(c.result) ? c.result : 'not reached';
    out.push({ id, result, blocker: result === 'fail' && blocks(id, c.blocker), where: clip(c.where, 240), what: clip(c.what, 400), ran: clip(c.ran, 240) });
  }
  return out;
}

let started = 0;
let fallbackReason = /** @type {string | null} */ (null);
/** @type {Record<string, string>} */ const denied = {};
/** The K7 orchestration record of this run. */
const orch = () => ({ mode: 'workflow', agents: started, fallbackReason });
/**
 * agent() under the run's agent cap. A plugin agent type the host does not have ("agent type '<t>' not found") falls
 * back to the default workflow agent in the same slot. One the user's permission rules deny is never swapped for an
 * agent with more tools: nothing runs, the slot is freed, and later calls for that type start nothing.
 * @param {string} prompt
 * @param {WorkflowAgentOptions} opts
 */
async function spawn(prompt, opts) {
  if (opts.agentType && denied[opts.agentType]) return null;
  if (started >= MAX_AGENTS) {
    note('agent cap ' + MAX_AGENTS + ' reached: "' + opts.label + '" not started');
    return null;
  }
  started += 1;
  const o = Object.assign({}, opts);
  if (fallbackReason) delete o.agentType;
  try {
    return await agent(prompt, o);
  } catch (e) {
    const raw = String(e && e.message ? e.message : e);
    const msg = clip(raw, 200);
    if (o.agentType && /denied by permission rule|denied by the current permission settings/i.test(raw)) {
      started -= 1;
      if (!denied[o.agentType]) note('plugin agent ' + o.agentType + ' is denied by your permission settings (' + msg + '): not run');
      denied[o.agentType] = msg;
      return null;
    }
    if (o.agentType && /agent type '[^']+' not found|unknown agent type|no agent named/i.test(raw)) {
      // the host has no such agent type, so nothing ran: the same slot runs the default workflow agent
      if (!fallbackReason) note('plugin agent type ' + o.agentType + ' not found here (' + msg + '): the default workflow agent runs instead');
      fallbackReason = 'plugin agent type ' + o.agentType + ' not found: the default workflow agent ran instead';
      delete o.agentType;
      try {
        return await agent(prompt, o);
      } catch (e2) {
        note('"' + opts.label + '" failed: ' + clip(e2 && e2.message ? e2.message : e2, 200));
        return null;
      }
    }
    note('"' + opts.label + '" failed: ' + msg);
    return null;
  }
}

const A = readArgs(args);
const recheck = str(A.recheck);
// filter(Boolean) drops every null int() gives (it never gives 0)
const scope = /** @type {number[]} */ ((Array.isArray(A.checks) ? A.checks : String(A.checks || '').split(/[\s,]+/)).map((c) => int(c, 1, CHECKS.length)).filter(Boolean));
const askedMinutes = int(A.minutes, 1, 240);
// a re-audit's number k for its record (`pixelriver critic record --audit --round <k>`): args "round" (or "reaudit")
const reauditNo = int(A.round, 1, 99) || int(A.reaudit, 1, 99);
// the game's folder: an absolute one from args is kept as given; else the reader finds it (workflow agents start in the
// session's folder, which need not be the game's)
const gameArg = str(A.game) || str(A.root) || null;
// the reports the lead ran on the audited commit before the audit (done-audit.md "Before the auditor starts"): the
// behaviour run, perf hitch, audio coverage. The auditor reads them instead of spending its box on the runs
const reportArgs = Array.isArray(A.reports) ? A.reports : String(A.reports || '').split(/[\n,]+/);
const reports = reportArgs.map(str).filter(Boolean).slice(0, 12);
// the lead's reason to audit despite the blockers pixelriver audit ready lists (one it cannot fix here: no GPU)
const despite = str(A.despite);
const knownRoot = isAbsolute(gameArg) ? slashed(gameArg) : null;
const tilde = tildePath(gameArg);
if (tilde) return { commit: str(A.commit) || null, root: null, recheck: recheck || null, error: 'no done audit now: the game folder ' + tilde + '.', auditors: 0, orchestration: orch(), notes, next: 'Run /pixelriver:done-audit with { "game": "<the game\'s absolute folder>" } (plus the args you gave).' };
let root = knownRoot;
/**
 * How the root records this run (K7): it runs this once the workflow returns (a workflow script writes no files). A
 * re-audit with no number given is the first (1); --cwd: the session's folder need not be the game's.
 */
const recordCommand = () => 'pixelriver critic record --audit' + (recheck ? ' --round ' + (reauditNo || 1) + ' --checks ' + wanted.join(',') : '') + ' --mode workflow --agents ' + started + (fallbackReason ? ' --fallback "' + fallbackReason.replace(/"/g, "'") + '"' : '') + (root ? ' --cwd ' + quoted(root) : '');

phase('Read');
const facts = await spawn(
  [
    READER_RULES,
    knownRoot ? gameLine(knownRoot) : '',
    'Read-only: report facts for a PixelRiver done audit. Change nothing; this job needs no wiki brief.',
    '1. ' + (knownRoot ? 'root: ' + knownRoot + ' (given).' : findRoot(gameArg) + ' Then cd to it; run every command below there.'),
    '2. commit: `git rev-parse --short HEAD`' + (str(A.commit) ? ' (asked for: ' + str(A.commit) + '; say in problem if HEAD differs)' : '') + '.',
    '3. Run `pixelriver budget --json` once: agentMinutes is budget.caps.agentMinutes; pastBudget is budget.clock.past (false with no clock).',
    '4. reviewStatus: the output of `pixelriver review status`, cut to its first 1200 characters. openFindings: the open findings it counts on its first line ("<n> open (<k> kept, <u> unverified)"), 0 when it says there is no correctness review yet.',
    '5. requests: whether pixelriver/sources/brief.md exists; behaviourScript: whether pixelriver/audit/behaviour.json exists.',
    '6. ready: false when the audit cannot start now: no PixelRiver project there (no pixelriver/project.json), its "stage" is not finishing or done (the done audit is Finishing 7: it starts once the stage is finishing), or uncommitted changes under src/ or public/ (`git status --porcelain -- src public` prints anything). Else true.',
    '7. problem: when ready is false, which of those it is; else anything worth knowing (HEAD differs from the asked commit), or an empty string.',
    '8. knownBlockers: run `pixelriver audit ready` once (it reads the newest hitch report, the pictures ticked items cite, the audio coverage and what the game declares to the editor; it changes nothing): its lines that start with "- check", joined with " | ", cut to 1500 characters; an empty string when its first line says "audit ready: yes" (or the command is unknown here).',
    'Return root as an absolute path with forward slashes.',
  ].filter(Boolean).join('\n'),
  { label: 'read the audit facts', phase: 'Read', schema: READ_SCHEMA, effort: 'low' },
);
if (!root && facts && isAbsolute(facts.root)) root = slashed(facts.root);
if (facts && facts.ready === false) {
  // like critic-round's packet check: no auditor (the costliest agent) runs on a tree that is not the audited commit
  const why = clip(facts.problem, 300) || 'the reader found the project not ready';
  return { commit: str(facts.commit) || str(A.commit) || null, root, recheck: recheck || null, error: 'no done audit now: ' + why + '.', auditors: 0, orchestration: orch(), notes, next: 'Fix what the problem names, then run /pixelriver:done-audit again: commit the changes under src/ and public/; at a stage before finishing, set it first (pixelriver project set stage=finishing; under a time budget it waits for the quality floor, and the time before it goes to the lowest critic dimensions); or pass "game": "<the game\'s absolute folder>".' };
}
// no auditor runs without the game's absolute folder: one started in the session's folder would audit another game
if (!root) {
  return { commit: str(A.commit) || null, root: null, recheck: recheck || null, error: 'no done audit now: ' + (facts ? 'the reader found no game folder' + (str(facts.problem) ? ' (' + clip(facts.problem, 200) + ')' : '') : 'the reader returned nothing') + ' and no absolute game folder was given.', auditors: 0, orchestration: orch(), notes, next: 'Run /pixelriver:done-audit with { "game": "<the game\'s absolute folder>" } (plus the args you gave).' };
}
// blockers PixelRiver already knows (a red or stale hitch report, a stale cited picture, sounds unproven on the current
// source, nothing declared to the editor): an auditor would only fail their checks, so none starts unless the lead gave
// a reason to audit anyway
const knownBlockers = facts ? clip(facts.knownBlockers, 1500) : '';
// "- check 15 (The editor): …" among them: the game declares nothing to the editor, so a failed 15 blocks
editorEmpty = /(?:^|\|\s*)- check 15\b/.test(knownBlockers);
if (knownBlockers && !despite) {
  return { commit: str(facts.commit) || str(A.commit) || null, root, recheck: recheck || null, error: 'no done audit now: PixelRiver already knows blockers the auditor would fail: ' + knownBlockers + '.', auditors: 0, orchestration: orch(), notes, next: 'In the game at ' + root + ': fix each blocker (pixelriver audit ready lists them with what to do; a NOT green hitch report fails check 8 and is never a known gap), run pixelriver audit ready until it says ready, then run /pixelriver:done-audit again. For a blocker that cannot be fixed here (no GPU for the hitch check), run it with "despite": "<why>": the auditor gets the list.' };
}
if (knownBlockers) note('auditing despite the known blockers (' + clip(despite, 200) + '): ' + clip(knownBlockers, 400));
if (!facts) note('the reader returned nothing: the auditor finds the commit and the budget itself (' + DEFAULT_MINUTES + ' minutes)');
if (facts && str(facts.problem)) note('reader: ' + clip(facts.problem, 300));
openFindings = facts ? int(facts.openFindings, 0, 9999) : null;
const commit = (facts && str(facts.commit)) || str(A.commit) || '(HEAD when the audit starts)';
const minutes = askedMinutes || (facts && int(facts.agentMinutes, 1, 240)) || DEFAULT_MINUTES;
const wanted = recheck ? (scope.length ? scope : BEHAVIOUR) : CHECKS.map((c) => c[0]);
const notesFile = inGame(root, recheck ? '.pixelriver/audit/reaudit-' + (/^[0-9a-f]{4,40}$/i.test(commit) ? commit.slice(0, 12) : 'head') + '.md' : '.pixelriver/audit/notes.md');
// the follow-up auditor writes a file of its own: the first auditor's notes stay as they are
const followNotesFile = notesFile.replace(/\.md$/, '-2.md');
const checkLines = (/** @type {number[]} */ ids) => CHECKS.filter((c) => ids.includes(c[0])).map((c) => c[0] + '. ' + c[1] + ': ' + c[2]).join('\n');

/**
 * The auditor's prompt: done-audit.md's brief, the checks it runs, its notes file and its box.
 * @param {number[]} ids
 * @param {string} [extra]
 * @param {string} [file]
 */
function auditPrompt(ids, extra, file) {
  return [
    RULES,
    '',
    gameLine(root),
    'Audit this PixelRiver game for done. You did not build it; assume nothing. Run the behaviour and security checks first, on the production build with real input, then the record checks. Run each check, open every file you cite, and answer per check: pass, or fail with the file and line, what is wrong and whether it is a blocker.',
    'Audited commit: ' + commit + '. Build nothing and edit no game file.',
    facts && facts.requests ? "The user's requests, word for word: pixelriver/sources/brief.md (an item is changed or dropped only by the user's own words there)." : '',
    reports.length
      ? "The lead ran these before you started, for the audited commit: " + clip(reports.join('; '), 1200) + ". First check that each one is of that commit: its time against the commit's time (git log -1 --format=%cI <the audited commit>), hitch.json's \"commit\" and \"dirty\", the audio coverage block's \"at commit\" line. One that is older than the commit, names another commit or says uncommitted game changes is not evidence: run that check yourself. Then read the ones that hold (open the screenshots a report names) and judge the checks they cover from them, running a check yourself only for what they miss."
      : facts && facts.behaviourScript ? 'No behaviour run was handed to you: run pixelriver/audit/behaviour.json first: `pixelriver playtest script pixelriver/audit/behaviour.json --prod --sizes auto --audio-coverage` (desktop plus the phone sizes of the orientation pixelriver/project.json records), adding the end screens and modes. It can take several minutes (on a software renderer, minutes per size): start it at once, in the foreground with a timeout inside your box, and write the record checks after it.' : '',
    knownBlockers ? 'Known blockers pixelriver audit ready listed before you started (the lead runs the audit anyway: ' + clip(despite, 200) + '): ' + knownBlockers + '. Confirm each on the audited commit and fail its check while it stands.' : '',
    facts && str(facts.reviewStatus) ? 'pixelriver review status (check its open findings; do not repeat the review):\n' + clip(facts.reviewStatus, 1200) : '',
    recheck ? 'This is a re-audit of one fixed blocker: ' + clip(recheck, 400) + '. Check that fix and only the checks below.' : '',
    extra || '',
    'The checks (full text: the pixelriver-build skill, references/done-audit.md):',
    checkLines(ids),
    'Blockers: any failed check 1-8, an open kept or unverified finding under 14, and under 15 a game that declares nothing to the PixelRiver Editor (not an onboarded one; blocker true under 15 only then); checks 9-13, the partial gaps of 15 (a feel row still a constant, a type without items, no editor scenario), and game files changed since the last covered review under 14, never block.',
    'Your notes file is ' + (file || notesFile) + ': start it with "Audited commit: ' + commit + '" and add each check the moment it is done: - <n> <name>: pass|fail|not reached — <where> — <what> — ran: <command or report path>.',
    'Wiki brief: `pixelriver wiki brief design tech --for review`.',
    'Time box: ' + minutes + ' minutes, measured, never guessed: run `date +%s` first and note it, run it again before you skip a check or stop, and stop only when (now - start) / 60 reaches the box. A check you did not reach then is "not reached". End your notes with "Elapsed: <minutes> of ' + minutes + ' min".',
    'Return every check (id, result, blocker, where, what, ran) and any known gaps.',
  ].filter(Boolean).join('\n');
}

let auditors = 0;
/** spawn() for an auditor, counted only when one starts (not at the cap, not denied). */
async function runAuditor(/** @type {string} */ prompt, /** @type {WorkflowAgentOptions} */ opts) {
  const before = started;
  const out = await spawn(prompt, opts);
  if (started > before) auditors += 1;
  return out;
}

phase('Audit');
log('Done audit of ' + commit + ': 1 fresh auditor, ' + minutes + ' min, checks ' + wanted.join(', '));
const first = await runAuditor(auditPrompt(wanted), { label: recheck ? 're-audit' : 'auditor', phase: 'Audit', schema: AUDIT_SCHEMA, agentType: 'pixelriver:auditor' });
if (denied['pixelriver:auditor']) {
  return { commit, recheck: recheck || null, error: 'no auditor ran: your permission settings deny the plugin agent pixelriver:auditor (' + denied['pixelriver:auditor'] + ').', auditors, orchestration: orch(), notes, next: 'Allow Agent(pixelriver:auditor), then run /pixelriver:done-audit again.' };
}
let checks = first ? cleanChecks(first.checks) : [];
const firstGaps = first && first.knownGaps;
let knownGaps = first && Array.isArray(firstGaps) ? firstGaps.map((g) => clip(g, 300)).filter(Boolean) : [];

/** The checks an auditor that returned nothing wrote in its notes file, read back by one low-effort reader. */
async function collectNotes(/** @type {string} */ file, /** @type {string} */ label) {
  phase('Collect');
  const got = await spawn(
    [
      READER_RULES,
      gameLine(root),
      'Read-only and mechanical: read ' + file + ' and return each check line in it as a check (id, result, blocker, where, what, ran), exactly as written. Change nothing; this job needs no wiki brief.',
      'A check with no line is not in the list. A missing file means no check was done: return an empty list.',
    ].join('\n'),
    { label, phase: 'Collect', schema: AUDIT_SCHEMA, effort: 'low' },
  );
  return got ? cleanChecks(got.checks) : [];
}

if (!first) {
  note('the auditor returned nothing (died or halted): reading ' + notesFile);
  checks = await collectNotes(notesFile, 'collect the audit notes');
}

const resultOf = (/** @type {number} */ id) => checks.find((c) => c.id === id);
const unreached = wanted.filter((id) => !resultOf(id) || /** @type {Check} */ (resultOf(id)).result === 'not reached');
// done-audit.md: every check not reached goes to one more auditor, for those only (a pass needs every check run, and
// pixelriver critic record --audit refuses a pass while one is not reached), under a time budget too. Past the budget
// (budget-mode.md, Past the budget) the record checks are the builder's, in their short form: no auditor for them
const pastBudget = !!(facts && facts.pastBudget);
const mustReach = (/** @type {number} */ id) => BEHAVIOUR.includes(id) || (id === REVIEW_CHECK && openFindings !== 0) || (id === EDITOR_CHECK && editorEmpty);
const follow = unreached.filter((id) => !pastBudget || mustReach(id));
const builderRuns = unreached.filter((id) => !follow.includes(id));
if (builderRuns.length) note('past the budget: record checks ' + builderRuns.join(', ') + ' not reached are yours to run in their short form (no auditor for them)');
if (follow.length) {
  phase('Follow-up');
  note('checks not reached: ' + follow.join(', ') + ': one more fresh auditor, for those only');
  const more = await runAuditor(auditPrompt(follow, 'An earlier auditor did the other checks (its notes: ' + notesFile + '); do only these.', followNotesFile), { label: 'auditor 2 (unreached checks)', phase: 'Follow-up', schema: AUDIT_SCHEMA, agentType: 'pixelriver:auditor' });
  let followChecks = more ? cleanChecks(more.checks) : [];
  if (!more && started < MAX_AGENTS) {
    note('auditor 2 returned nothing (died or halted): reading ' + followNotesFile);
    followChecks = await collectNotes(followNotesFile, 'collect auditor 2\'s notes');
  } else if (!more) {
    // at the agent cap nothing can read its notes back: they stay "not reached", and the root reads the file
    note('auditor 2 returned nothing (died or halted): checks ' + follow.join(', ') + ' stay "not reached"; ' + followNotesFile + ' holds what it reached');
  }
  for (const c of followChecks) {
    if (!follow.includes(c.id)) continue;
    checks = checks.filter((x) => x.id !== c.id).concat([c]);
  }
  const moreGaps = more && more.knownGaps;
  if (more && Array.isArray(moreGaps)) knownGaps = knownGaps.concat(moreGaps.map((g) => clip(g, 300)).filter(Boolean));
}

checks = wanted.map((id) => resultOf(id) || { id, result: 'not reached', blocker: false, where: '', what: '', ran: '' }).sort((a, b) => a.id - b.id);
const blockers = checks.filter((c) => c.blocker);
const missing = checks.filter((c) => c.result === 'not reached').map((c) => c.id);
const recordFails = checks.filter((c) => c.result === 'fail' && !c.blocker);
const result = blockers.length ? 'fail' : missing.length ? 'incomplete' : 'pass';
/** A blocker as the Result line names it: check 14 says it is an open finding, check 15 that nothing is declared. */
const blockerName = (/** @type {Check} */ c) => c.id + ' ' + CHECKS[c.id - 1][1] + (c.id === REVIEW_CHECK ? ' (an open kept or unverified finding)' : c.id === EDITOR_CHECK ? ' (the game declares nothing to the PixelRiver Editor)' : '');
const resultLine = result === 'pass' ? 'Result: pass' : 'Result: fail (' + (blockers.length ? 'blockers: ' + blockers.map(blockerName).join('; ') : 'checks not reached: ' + missing.join(', ')) + ')';
const record = [
  ...checks.map((c) => '- ' + c.id + ' ' + CHECKS[c.id - 1][1] + ': ' + c.result + (c.what ? ' — ' + c.what : '') + (c.where ? ' (' + c.where + ')' : '') + (c.ran ? ' — ran: ' + c.ran : '')),
  'Audited commit: ' + commit,
  'Known gaps: ' + (knownGaps.length ? knownGaps.join('; ') : 'none'),
  resultLine,
];

let next;
if (result === 'pass') next = 'In the game at ' + root + ': write the record under pixelriver/wiki/tech/verification.md "## Done audit" (add the date and who ran it; fix or list the record failures; under check 13 every code-path-missing and tuning-drift finding), then pixelriver wiki lint --finishing.';
else if (result === 'fail') next = 'Fix each blocker' + (blockers.some((c) => c.id === REVIEW_CHECK) ? ' (check 14: fix each open finding with a regression scenario, or close it as pixelriver review status says)' : '') + (blockers.some((c) => c.id === EDITOR_CHECK) ? ' (check 15: declare the feel values as knobs, each placed kind as an entity type with its items, readouts and labelled test actions, as pixelriver audit ready says)' : '') + ', then re-audit only that fix: /pixelriver:done-audit with { "recheck": "<the fix>", "checks": [<the checks it touches>], "round": <k, the re-audit number>, "game": "' + root + '" } (at most auditReruns re-audits, pixelriver budget).';
else next = 'Checks ' + missing.join(', ') + ' were not reached: the audit is incomplete, never a pass. Run them yourself (add a line per check to ' + notesFile + ': - <n> <name>: pass|fail — <where> — <what>' + (builderRuns.length ? '; past the budget, record checks ' + builderRuns.join(', ') + ' in their short form, pixelriver-build references/budget-mode.md' : '') + ') or in one more fresh auditor before writing "Result: pass"; until then the record ends "' + resultLine + '"' + (follow.length ? ' (what the follow-up auditor reached is in ' + followNotesFile + ')' : '') + '.';
const recordCmd = recordCommand();
next += ' Then record how the audit ran: ' + recordCmd + (recheck && !reauditNo ? ' (no "round" was given, so --round 1: put this re-audit\'s number there if it is not the first)' : '') + '.';

return { commit, root, minutes, recheck: recheck || null, result, checks, blockers: blockers.map((c) => c.id), recordFailures: recordFails.map((c) => c.id), knownGaps, record, auditors, orchestration: orch(), recordCommand: recordCmd, notes, next };
