export const meta = {
  "name": "critic-round",
  "description": "PixelRiver critic round (Finishing 4) on the packet pixelriver critic packet wrote: 1 reader, 1-3 fresh critics (criticsPerRound), then only when needed 1 collector and 1 critic for unscored dimensions. At most 6 agents.",
  "whenToUse": "After `pixelriver critic packet --round <n>` wrote .pixelriver/critic/r<n>/. Args: { \"packet\": \"<the absolute path of .pixelriver/critic/r<n>>\", \"round\": <n> } (a relative packet is found in the game's folder; \"game\": \"<the game's absolute folder>\" names it when the session runs elsewhere), optional \"critics\" (lowers criticsPerRound), \"minutes\", \"focus\" (dimension ids this round's changes target) and \"scope\" (the only dimensions to score; default: packet.json window.extra.dims, the scoped extra round). When it returns, run its recordCommand (pixelriver critic record --round <n> ...).",
  "phases": [
    { "title": "Read", "detail": "1 low-effort agent checks the packet and reads pixelriver budget" },
    { "title": "Critique", "detail": "criticsPerRound fresh critics (1-3), each with its own scores file" },
    { "title": "Collect", "detail": "only when a critic died: 1 low-effort agent reads its scores file" },
    { "title": "Fill", "detail": "only when a dimension in scope has no score: 1 more critic, for those dimensions only" }
  ]
}

// Shipped with PixelRiver as /pixelriver:critic-round (pixelriver-build references/critic-round.md). The caps live here, not in
// prose: at most 3 critics per round, at most 1 more critic for unscored dimensions, at most 6 agents in all.
// The Workflow runtime forbids Date.now, Math.random and new Date() (a resumed run replays the same agents).

const MAX_CRITICS = 3;
const MAX_AGENTS = 6;
const DEFAULT_CRITICS = 2;
// the dimensions only play shows: a critic plays the game with real input before it scores them (agents/critic.md)
const PLAY_DIMENSIONS = ['coreLoop', 'controlsFeel', 'challengePacing'];
const DEFAULT_MINUTES = 15;
const DIMENSIONS = ['coreLoop', 'controlsFeel', 'challengePacing', 'contentVariety', 'progressionGoals', 'completeness', 'graphicsArt', 'effectsJuice', 'audio', 'uiUx', 'stabilityPerf', 'briefFidelity', 'mobileReadiness'];
const DISPLAY = ['Core loop', 'Controls & feel', 'Challenge & pacing', 'Content & variety', 'Progression & goals', 'Completeness', 'Graphics & art', 'Effects & juice', 'Audio', 'UI & UX', 'Stability & performance', 'Brief fidelity', 'Mobile readiness'];
const RULES = [
  'PixelRiver rules for this job:',
  '- PixelRiver CLI: bare `pixelriver` (on PATH in the Bash tool), else in bash `node "${PIXELRIVER_HOME:-$HOME/.pixelriver}/bin/pixelriver.mjs"` (in PowerShell `node "$(if ($env:PIXELRIVER_HOME) { $env:PIXELRIVER_HOME } else { "$HOME/.pixelriver" })/bin/pixelriver.mjs"`); never a versioned plugin path.',
  '- Wiki first: run the `pixelriver wiki brief` command named below and read what it prints (if the command is unknown, read the ## Open questions and newest entries of pixelriver/wiki/learnings.md, never all of it, then pixelriver/wiki/design/scope.md).',
  '- Write each result to your notes file the moment you have it; when your time box ends, stop and return what you have.',
  '- Never sleep-poll and never run a foreground until/while ... sleep loop: run a command once, read its output, move on.',
  '- Run every command in the foreground, a long one (a playtest, a build) too, with a timeout that ends inside your box: nothing wakes you when a command of yours ends in the background. Never end your turn while a command of yours runs.',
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


const SCORE_ITEM = {
  type: 'object',
  properties: { dimension: { type: 'string' }, score: { type: 'number' }, flaw: { type: 'string' }, evidence: { type: 'string' } },
  required: ['dimension', 'score', 'flaw', 'evidence'],
};
const READ_SCHEMA = {
  type: 'object',
  properties: {
    root: { type: 'string' },
    packet: { type: 'string' },
    round: { type: 'integer' },
    ready: { type: 'boolean' },
    problem: { type: 'string' },
    criticsPerRound: { type: 'integer' },
    agentMinutes: { type: 'integer' },
    sheets: { type: 'integer' },
    scope: { type: 'array', items: { type: 'string' } },
  },
  required: ['root', 'packet', 'round', 'ready', 'problem', 'criticsPerRound', 'agentMinutes', 'sheets', 'scope'],
};
// the handoff (0.4): how far the critic got (the furthest point, the ending seen or not), the top fun issue, the top bug
const DEPTH = {
  type: 'object',
  properties: { furthest: { type: 'string' }, endingSeen: { type: 'boolean' } },
  required: ['furthest', 'endingSeen'],
};
const CRITIC_SCHEMA = {
  type: 'object',
  properties: { scores: { type: 'array', items: SCORE_ITEM }, firstChange: { type: 'string' }, depth: DEPTH, topFun: { type: 'string' }, topBug: { type: 'string' }, ownRun: { type: 'string' } },
  required: ['scores', 'firstChange', 'depth', 'topFun', 'topBug'],
};
const COLLECT_SCHEMA = {
  type: 'object',
  properties: {
    files: {
      type: 'array',
      items: { type: 'object', properties: { critic: { type: 'integer' }, scores: { type: 'array', items: SCORE_ITEM }, depth: DEPTH, topFun: { type: 'string' }, topBug: { type: 'string' }, ownRun: { type: 'string' } }, required: ['critic', 'scores'] },
    },
  },
  required: ['files'],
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

/**
 * An "Own run:" clause that names no run: it opens with none, nothing, n/a or skipped, is a bare "no", or opens with
 * "no run", "no live run", "no playtest" (NO_RUN_START), or says so anywhere with a verb: "I did not run a playtest of
 * my own", "didn't get to play", "never played", "made no run", "not run" (NO_RUN_ANY). A "no run…" later in the
 * clause is the run's own words ("5-minute run with no run-time errors"). The same two as lib/critic-packet.mts.
 */
const NO_RUN_START = /^(?:(?:none|nothing|nil|n\/a|skipped)\b|no$|no\s+(?:own\s+|live\s+|real\s+)?(?:run|play|playtest|playthrough)s?(?![-\w]))/i;
const NO_RUN_ANY = /\b(?:did|could|would)\s*n[o']?t\s+(?:get\s+to\s+|have\s+time\s+to\s+)?(?:play|run|do\s+an?\s+(?:own\s+)?run)\b|\b(?:unable|was\s*n[o']?t\s+able|no\s+time)\s+to\s+(?:play|run)\b|\bnever\s+(?:played|got\s+to\s+play|ran\s+(?:a|my|one|it|the\s+game)\b)|\bnot\s+(?:run|played)\b|\b(?:made|had|did|played|ran)\s+no\s+(?:own\s+|live\s+|real\s+)?(?:run|play|playtest|playthrough)s?(?![-\w])/i;

/**
 * Did an "Own run:" name a run that was played? Read from its first clause (up to a ;, a comma, a colon, a bracket, a
 * dash or a full stop) with quotes, backticks and emphasis taken out, so "none" in quotes, (none) and "I did not run a
 * playtest of my own" are no run, and a bracketed aside ("two runs (no run reached the boss)") is not the first clause
 * (playedOwnRun in lib/critic-packet.mts).
 */
function playedOwnRun(run = '') {
  if (typeof run !== 'string') return false;
  const bare = run.replace(/["'`*_‘’“”]/g, '');
  const clause = bare.split(/[;,:–—()[\]{}<>]|\.(?:\s|$)|\s-\s/).map((c) => c.replace(/\s+/g, ' ').trim()).find((c) => /\w/.test(c));
  return clause !== undefined && !NO_RUN_START.test(clause) && !NO_RUN_ANY.test(clause);
}

/**
 * A critic's handoff, cleaned: { furthest, endingSeen (true, false or null), topFun, topBug, ownRun (null: none) }, or
 * null with none of them. With no run of its own, an ending it calls seen was a packet capture, whose end states are
 * injected setups: not seen.
 */
function cleanHandoff(a) {
  if (!a) return null;
  const d = a.depth && typeof a.depth === 'object' ? a.depth : null;
  const furthest = str(d && d.furthest);
  const run = str(a.ownRun);
  const ownRun = run && playedOwnRun(run) ? clip(run, 300) : null;
  const seen = d && typeof d.endingSeen === 'boolean' ? d.endingSeen : null;
  const out = { furthest: furthest ? clip(furthest, 200) : null, endingSeen: seen === true && !ownRun ? false : seen, topFun: str(a.topFun) ? clip(a.topFun, 300) : null, topBug: str(a.topBug) ? clip(a.topBug, 300) : null, ownRun };
  return out.furthest || out.topFun || out.topBug ? out : null;
}

/** A dimension id from a critic's id or display name, or null. */
function dimensionId(/** @type {unknown} */ name) {
  const k = String(name == null ? '' : name).toLowerCase().replace(/[^a-z0-9]/g, '');
  for (let i = 0; i < DIMENSIONS.length; i += 1) {
    if (k === DIMENSIONS[i].toLowerCase() || k === DISPLAY[i].toLowerCase().replace(/[^a-z0-9]/g, '')) return DIMENSIONS[i];
  }
  return null;
}

/** A critic's scores, kept only when the dimension is known and the score is 0-10 (rounded to a half). */
function cleanScores(/** @type {unknown} */ list) {
  /** @type {{ dimension: string, score: number, flaw: string, evidence: string }[]} */ const out = [];
  for (const s of Array.isArray(list) ? list : []) {
    const id = dimensionId(s && s.dimension);
    const v = Number(s && s.score);
    if (!id || !Number.isFinite(v) || v < 0 || v > 10 || out.some((o) => o.dimension === id)) continue;
    out.push({ dimension: id, score: Math.round(v * 2) / 2, flaw: clip(s.flaw, 300), evidence: clip(s.evidence, 300) });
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
const pos = Array.isArray(A._) ? A._ : [];
const askedPacket = str(A.packet) || str(A.dir) || pos.find((t) => /critic[\\/]+r\d+/.test(t)) || null;
const roundIn = int(A.round, 1, 99) || int(pos.find((t) => /^\d+$/.test(t)), 1, 99) || (askedPacket && int((/r(\d+)[\\/]*$/.exec(askedPacket) || [])[1], 1, 99)) || null;
const askedCritics = int(A.critics, 1, 99);
const askedMinutes = int(A.minutes, 1, 240);
const focus = (Array.isArray(A.focus) ? A.focus : String(A.focus || '').split(/[\s,]+/)).map(dimensionId).filter(Boolean);
/** Dimension ids from a list or a comma/space-separated string, unknown names dropped, in rubric order. */
const dimsOf = (/** @type {unknown} */ v) => {
  const ids = (Array.isArray(v) ? v : String(v || '').split(/[\s,]+/)).map(dimensionId).filter(Boolean);
  return DIMENSIONS.filter((d) => ids.includes(d));
};
const askedScope = dimsOf(A.scope);
// an absolute packet or game folder from args is kept as given (forward slashes); a relative one is resolved by the
// reader against the game's folder, never against the session's (workflow agents start there)
const askedAbsPacket = isAbsolute(askedPacket) ? slashed(askedPacket) : null;
const gameArg = str(A.game) || str(A.root) || null;
const rootOfPacket = (/** @type {unknown} */ p) => {
  const m = /^(.*?)\/\.pixelriver\/critic\/r\d+$/i.exec(slashed(p));
  return m ? slashed(m[1] || '/') : null;
};
const knownRoot = (isAbsolute(gameArg) ? slashed(gameArg) : null) || (askedAbsPacket && rootOfPacket(askedAbsPacket)) || null;
const ROUND_ARGS = '{ "packet": "<the absolute path of .pixelriver/critic/r<n>>", "round": <n> }';
const tilde = tildePath(askedPacket) || tildePath(gameArg);
if (tilde) return { round: roundIn, error: tilde + ': run /pixelriver:critic-round with ' + ROUND_ARGS, orchestration: orch(), notes };

phase('Read');
const facts = await spawn(
  [
    READER_RULES,
    knownRoot ? gameLine(knownRoot) : '',
    'Read-only: find the critic packet for this PixelRiver critic round and report facts. Change nothing; this job needs no wiki brief.',
    'Asked for: packet ' + (askedPacket || '(not given)') + ', round ' + (roundIn || '(not given)') + (gameArg ? ', game ' + gameArg : '') + '.',
    '1. ' + (knownRoot ? 'root: ' + knownRoot + ' (given).' : findRoot(askedAbsPacket || gameArg) + ' Then cd to it.'),
    '2. The packet is the folder asked for (a relative one is inside the game\'s folder); with none, <root>/.pixelriver/critic/r<round>/; with no round either, the highest-numbered <root>/.pixelriver/critic/r<n>/ that holds brief.md. Look only inside the game\'s folder.',
    '3. ready is true only when <packet>/brief.md and <packet>/packet.json both exist; else problem says which is missing. Count the PNG files in <packet>/sheets/.',
    '4. Run `pixelriver budget --json` once in the game\'s folder and read budget.caps.criticsPerRound and budget.caps.agentMinutes (with no budget set, use the values that command prints).',
    '5. scope: the dimension ids in <packet>/packet.json window.extra.dims (the scoped extra round after the round cap); an empty list when it has none.',
    'Return root and packet as absolute paths with forward slashes.',
  ].filter(Boolean).join('\n'),
  { label: 'read the packet', phase: 'Read', schema: READ_SCHEMA, effort: 'low' },
);
let round = roundIn;
let budgetCritics = DEFAULT_CRITICS;
let budgetMinutes = DEFAULT_MINUTES;
const root = knownRoot || (facts && isAbsolute(facts.root) ? slashed(facts.root) : null);
if (facts) {
  if (!facts.ready) {
    return { round: facts.round || round, root, packet: askedAbsPacket || str(facts.packet) || askedPacket, error: 'no packet to critique: ' + clip(facts.problem, 300) + '. Run pixelriver critic packet --round <n> first, then /pixelriver:critic-round again.', orchestration: orch(), notes };
  }
  // the round asked for (or named by the packet) stands; the reader's fills in when none was
  round = round || int(facts.round, 1, 99);
  const c = int(facts.criticsPerRound, 1, 99);
  budgetCritics = c ? Math.min(c, MAX_CRITICS) : DEFAULT_CRITICS;
  budgetMinutes = int(facts.agentMinutes, 1, 240) || DEFAULT_MINUTES;
} else if (!askedPacket || !round) {
  return { error: 'the reader returned nothing and no packet and round were given: run /pixelriver:critic-round with ' + ROUND_ARGS, orchestration: orch(), notes };
} else if (root) {
  note('the reader returned nothing: using the given packet ' + askedPacket + ', ' + DEFAULT_CRITICS + ' critics and ' + DEFAULT_MINUTES + ' minutes');
}
// no critic runs without the game's absolute folder: one started in the session's folder would judge another game
if (!root) {
  return { round, packet: askedAbsPacket || askedPacket, error: (facts ? 'the reader found no game folder' + (str(facts.problem) ? ' (' + clip(facts.problem, 200) + ')' : '') : 'the reader returned nothing') + ' and no absolute packet or game folder was given: run /pixelriver:critic-round with ' + ROUND_ARGS + ' (or add "game": "<the game\'s absolute folder>")', orchestration: orch(), notes };
}
// the packet: an absolute one from args as given; else the reader's absolute one inside the game (it resolved the
// relative one it was asked for); else the relative one from args, or the reader's, inside the game
let packet = askedAbsPacket;
if (!packet && facts && str(facts.packet) && isAbsolute(facts.packet)) {
  if (underRoot(root, facts.packet)) packet = slashed(facts.packet);
  else note('the reader named a packet outside the game\'s folder (' + clip(facts.packet, 200) + '): not used');
}
if (!packet && askedPacket) packet = inGame(root, askedPacket);
if (!packet && facts && str(facts.packet) && !isAbsolute(facts.packet)) packet = inGame(root, facts.packet);
// a reader may say ready with an empty packet path: the round names the folder
if (!packet && round) packet = inGame(root, '.pixelriver/critic/r' + round);
if (!packet) return { root, error: 'no packet folder and no round number: run /pixelriver:critic-round with ' + ROUND_ARGS, orchestration: orch(), notes };
if (!round) round = int((/r(\d+)$/.exec(packet) || [])[1], 1, 99);
if (!round) return { root, packet, error: 'no round number: run /pixelriver:critic-round with ' + ROUND_ARGS, orchestration: orch(), notes };
// a packet folder r<n> is round n: a different round asked for would record these scores under the wrong round
const packetRound = int((/\/r(\d+)$/.exec(packet) || [])[1], 1, 99);
if (packetRound && packetRound !== round) return { root, packet, round, error: 'round ' + round + ' was asked for, but the packet ' + packet + ' is round ' + packetRound + ': run /pixelriver:critic-round with ' + ROUND_ARGS, orchestration: orch(), notes };

let critics = budgetCritics;
if (askedCritics && askedCritics < critics) critics = askedCritics;
if (askedCritics && askedCritics > critics) {
  note('asked for ' + askedCritics + ' critics; ' + (critics >= MAX_CRITICS ? MAX_CRITICS + ' per round is the most this workflow runs' : 'pixelriver budget allows ' + critics + ' per round (budget.caps.criticsPerRound raises it, up to ' + MAX_CRITICS + ')'));
}
critics = Math.max(1, Math.min(MAX_CRITICS, critics));
const minutes = askedMinutes || budgetMinutes;
// the scoped extra round after the round cap scores only the dimensions below the bar (critic-round.md section 3):
// args "scope" first, else the packet's window.extra.dims; no critic, not even the Fill one, scores outside it
const packetScope = dimsOf(facts && facts.scope);
const scope = askedScope.length ? askedScope : packetScope;
// the packet's own scope: pixelriver critic record writes the "Scoped round:" line from packet.json, so only that round
// logs its dimensions alone; a scope from args alone (a feature, boss or screen) is logged with all 13 (both lists are
// in rubric order)
const recordedScope = scope.length > 0 && scope.join() === packetScope.join();
const inScope = scope.length ? scope : DIMENSIONS;
if (scope.length) note('scoped round: only ' + scope.join(', ') + ' are scored; the other dimensions keep their last scores');
const dimList = inScope.map((d) => d + ' (' + DISPLAY[DIMENSIONS.indexOf(d)] + ')').join(', ');
const scopeLine = scope.length ? 'This is the scoped extra round after the round cap: score only the dimensions above (the ones below the bar); the others keep their last scores.' : '';
// a lone critic writes scores.md (references/critic-round.md, the critic agent's default); with more, each its own
const scoresFile = (/** @type {number} */ k) => packet + (critics === 1 && k === 1 ? '/scores.md' : '/scores-' + k + '.md');
// the steps file of a critic's own run (agents/critic.md: the one file besides its scores it writes)
const playFile = (k = 1) => packet + '/play-' + k + '.json';

/**
 * One critic's prompt: the packet, the dimensions it scores, its own scores file and its box.
 * @param {number} k
 * @param {number} of
 * @param {string} dims
 * @param {string} [extra]
 */
function criticPrompt(k, of, dims, extra) {
  // the dimensions only play shows that this critic scores (a scoped round may have none)
  const playIn = PLAY_DIMENSIONS.filter((d) => new RegExp('\\b' + d + '\\b').test(dims));
  return [
    RULES,
    '',
    gameLine(root),
    'You are critic ' + k + (of ? ' of ' + of : '') + ' for critic round ' + round + ' of this PixelRiver game, in a fresh context: you did not build it.',
    'Packet: ' + packet + '/ (brief.md is the brief and the 13 dimensions word for word; packet.json, sheets/, compare/). Follow brief.md.',
    'Score these dimensions, 0-10 in halves, each with its single biggest flaw and the capture or state value that shows it (8 or more needs a capture): ' + dims + '.',
    focus.length ? "This round's changes target: " + focus.join(', ') + '. Say for each whether the change shows; what no capture shows is not absent: read the code it names, or play it and compare two of your screenshots with `pixelriver diff <a.png> <b.png>`, before you mark it not addressed.' : '',
    scopeLine,
    extra || '',
    'Your notes file is ' + scoresFile(k) + (/\/scores\.md$/.test(scoresFile(k)) ? '' : ' (not scores.md: other critics write beside you)') + ': one row per dimension, | id | score | biggest flaw | evidence |, written the moment you have each score.',
    'Wiki brief: `pixelriver wiki brief art design --for review`.',
    'Time box: ' + minutes + ' minutes.',
    'Play it first' + (playIn.length ? ', before you score ' + playIn.join(', ') : '') + ': one run of your own from Start with real input, a few minutes long, in the foreground: `pixelriver playtest script ' + playFile(k) + ' --preview --reuse-build`, its steps file written to ' + playFile(k) + ' (the one file besides your notes file you may write) and starting with "resume", then the game\'s bot ({"bot": "<id>"}, the ids its definePlaytest declares) or held keys ({"keys": {"down": ["ArrowRight"], "frames": 120}}), with screenshot steps along the way; no inject (a setup is no play). Lay two of its screenshots side by side with `pixelriver diff <a.png> <b.png>`. Score ' + (playIn.length ? 'those dimensions' : 'what the stills cannot show') + ' from that run; the packet\'s stills and key states cannot show play.',
    'End your notes file with your handoff, four lines: "Depth: <the furthest point you reached (level, wave, area or boss) and how it ended>; ending: seen | not seen" (seen only when a run reached it: an end screen seen only in a key state or scenario capture is an injected setup, "ending: not seen (injected)"), "Top fun issue: <the one thing that most stops it being fun>", "Top bug: <the worst bug you hit, with its capture or state value, or none found>", "Own run: <the command you played with, how long it ran and what it reached, or none>", then "Elapsed: <minutes used> of ' + minutes + ' min".',
    'Return every score (dimension id, score, flaw, evidence), the one change you would make first, and the handoff: depth { furthest, endingSeen }, topFun, topBug, ownRun.',
  ].filter(Boolean).join('\n');
}

phase('Critique');
log('Round ' + round + ': ' + critics + ' fresh critic(s), ' + minutes + ' min each, on ' + packet);
const answers = await parallel(
  Array.from({ length: critics }, (_, i) => () => spawn(criticPrompt(i + 1, critics, dimList), { label: 'critic ' + (i + 1), phase: 'Critique', schema: CRITIC_SCHEMA, agentType: 'pixelriver:critic' })),
);
if (denied['pixelriver:critic']) {
  return { round, packet, error: 'no critic ran: your permission settings deny the plugin agent pixelriver:critic (' + denied['pixelriver:critic'] + '). Allow Agent(pixelriver:critic), then run /pixelriver:critic-round again.', orchestration: orch(), notes };
}
const inScopeOnly = (/** @type {ReturnType<typeof cleanScores>} */ list) => list.filter((s) => inScope.includes(s.dimension));
const reports = answers.map((a, i) => ({ critic: i + 1, status: a ? 'ok' : 'died', scores: a ? inScopeOnly(cleanScores(a.scores)) : [], firstChange: a ? clip(a.firstChange, 400) : '', handoff: cleanHandoff(a) }));

const dead = reports.filter((r) => r.status === 'died');
if (dead.length) {
  phase('Collect');
  note(dead.length + ' critic(s) returned nothing (died or halted): reading their scores files');
  const got = await spawn(
    [
      READER_RULES,
      gameLine(root),
      'Read-only and mechanical: read these critic scores files and return every scored row exactly as written, and the handoff lines when a file has them (Depth: … ending: seen | not seen as depth { furthest, endingSeen }; Top fun issue as topFun; Top bug as topBug; Own run as ownRun). Change nothing; this job needs no wiki brief.',
      ...dead.map((r) => '- critic ' + r.critic + ': ' + scoresFile(r.critic)),
      'A missing file means that critic scored nothing: return it with no scores.',
    ].join('\n'),
    { label: 'collect scores files', phase: 'Collect', schema: COLLECT_SCHEMA, effort: 'low' },
  );
  for (const f of (got && Array.isArray(got.files) ? got.files : [])) {
    const r = dead.find((d) => d.critic === f.critic);
    if (!r) continue;
    r.scores = inScopeOnly(cleanScores(f.scores));
    r.handoff = r.handoff || cleanHandoff(f);
    if (r.scores.length) r.status = 'partial (from its scores file)';
  }
}
for (const r of reports) if (r.status === 'ok' && r.scores.length < inScope.length) r.status = 'partial';

const scoredBy = (/** @type {string} */ id) => reports.flatMap((r) => r.scores.filter((s) => s.dimension === id).map((s) => Object.assign({ critic: r.critic }, s)));
const unscored = inScope.filter((d) => !scoredBy(d).length);
if (unscored.length) {
  phase('Fill');
  const k = critics + 1;
  note(unscored.length + ' dimension(s) no critic scored (' + unscored.join(', ') + '): one more fresh critic for those only');
  const fill = await spawn(criticPrompt(k, 0, unscored.join(', '), 'Score only these dimensions; the other critics covered the rest.'), { label: 'critic ' + k + ' (unscored only)', phase: 'Fill', schema: CRITIC_SCHEMA, agentType: 'pixelriver:critic' });
  reports.push({ critic: k, status: fill ? 'ok (unscored dimensions only)' : 'died', scores: fill ? cleanScores(fill.scores).filter((s) => unscored.includes(s.dimension)) : [], firstChange: fill ? clip(fill.firstChange, 400) : '', handoff: cleanHandoff(fill) });
}

const dimensions = DIMENSIONS.map((id, i) => {
  const scores = scoredBy(id);
  // outside a scoped round's scope: not scored this round, it keeps its last score
  if (!inScope.includes(id)) return { id, name: DISPLAY[i], scores, low: null, high: null, suggested: null, disagree: false, kept: true };
  if (!scores.length) return { id, name: DISPLAY[i], scores, low: null, high: null, suggested: null, disagree: false };
  const vals = scores.map((s) => s.score);
  const low = Math.min.apply(null, vals);
  const high = Math.max.apply(null, vals);
  const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
  // critic-round.md section 3: take the lower score where critics disagree by more than 1 (and say why)
  return { id, name: DISPLAY[i], scores, low, high, suggested: high - low > 1 ? low : Math.round(mean * 2) / 2, disagree: high - low > 1 };
});
const stillUnscored = dimensions.filter((d) => d.suggested === null && !d.kept).map((d) => d.id);
if (stillUnscored.length) note('still unscored: ' + stillUnscored.join(', ') + ': score them in a fresh critic, or log why in the round');
// how far each critic got: scores from a critic who never reached the ending say less about completeness and pacing
const handoff = reports.filter((r) => r.handoff).map((r) => Object.assign({ critic: r.critic }, r.handoff));
const noHandoff = reports.filter((r) => r.status !== 'died' && !r.handoff).map((r) => r.critic);
if (noHandoff.length) note('critic(s) ' + noHandoff.join(', ') + ' gave no handoff (depth, top fun issue, top bug): log the round with what the others said, and say it is missing');
// a critic that did not play scored the play dimensions from stills: said, never silent
const noRun = reports.filter((r) => r.status !== 'died' && r.handoff && !r.handoff.ownRun && r.scores.some((s) => PLAY_DIMENSIONS.includes(s.dimension))).map((r) => r.critic);
if (noRun.length) note('critic(s) ' + noRun.join(', ') + ' played no run of their own: their ' + PLAY_DIMENSIONS.join(', ') + ' come from stills, and an ending they saw only in the packet counts as not seen; give those dimensions to a fresh critic that plays first, or say so in the round');
const split = dimensions.filter((d) => d.disagree).map((d) => d.id);
if (split.length) note('critics disagree by more than 1 on ' + split.join(', ') + ': the lower score is suggested; say why in the round');

// How the root records this run (K7): it runs this once the workflow returns (a workflow script writes no files).
// --cwd: the session's folder need not be the game's.
const recordCommand = 'pixelriver critic record --round ' + round + ' --mode workflow --agents ' + started + (fallbackReason ? ' --fallback "' + fallbackReason.replace(/"/g, "'") + '"' : '') + ' --cwd ' + quoted(root);
return {
  round,
  root,
  packet,
  minutes,
  scope,
  critics: reports,
  dimensions,
  unscored: stillUnscored,
  firstChanges: reports.filter((r) => r.firstChange).map((r) => 'critic ' + r.critic + ': ' + r.firstChange),
  handoff,
  orchestration: orch(),
  recordCommand,
  notes,
  // the scoped extra round (the packet's scope) logs only its own dimensions: the others are read from the rounds
  // before it, so a row copied in would read as scored this round. pixelriver critic record writes that line from
  // packet.json alone, so lint and the floor read a round scoped by args by its 13 rows: the others keep their last
  // scores
  next: 'In the game at ' + root + ': log round ' + round + ' in pixelriver/wiki/polish/juice.md "## Critic pass" (references/critic-round.md section 3: ' + (recordedScope ? 'only the scoped dimensions, ' + scope.join(', ') + ', and no rows for the others: lint, the floor and pixelriver status read them from the rounds before, and pixelriver critic record writes the "Scoped round:" line' : scope.length ? 'all 13 dimensions, the ones outside this scope (' + scope.join(', ') + ') with their last scores' : 'all 13 dimensions') + ', the lower score where critics disagree by more than 1, and why; the "Rated commit:" line and the handoff table: each critic\'s depth, top fun issue and top bug), then run pixelriver critic scores --round ' + round + ', ' + recordCommand + ' and pixelriver wiki lint.',
};
