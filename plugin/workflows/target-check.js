export const meta = {
  "name": "target-check",
  "description": "PixelRiver target check on the packet pixelriver targets packet wrote: 1 reader, 1-3 fresh scorers (the targets split by category), then only when needed 1 collector, and 1 recorder that writes the merged scores file. At most 6 agents.",
  "whenToUse": "After `pixelriver targets packet` wrote .pixelriver/targets/check-<n>/ (at the end of a milestone, or at Finishing). Args: { \"packet\": \"<the absolute path of .pixelriver/targets/check-<n>>\" } (a relative packet is found in the game's folder; \"game\": \"<the game's absolute folder>\" names it when the session runs elsewhere), optional \"scorers\" (1-3), \"minutes\" and \"scope\" (milestone, finishing or other; default: the packet's). When it returns, run its recordCommand (pixelriver targets score <file> --by \"target-check workflow\" --scope <scope>).",
  "phases": [
    { "title": "Read", "detail": "1 low-effort agent checks the packet, lists its targets and reads pixelriver budget" },
    { "title": "Score", "detail": "1-3 fresh scorers, the targets split by category, each with its own scores file" },
    { "title": "Collect", "detail": "only when a scorer died: 1 low-effort agent reads its scores file" },
    { "title": "Merge", "detail": "the scores merged here; 1 low-effort recorder writes scores.json" }
  ]
}

// Shipped with PixelRiver as /pixelriver:target-check (pixelriver-target-art references/game-targets.md section 8). The caps live here,
// not in prose: at most 3 scorers, 1 collector and 1 recorder, at most 6 agents in all. A workflow script writes no
// files, so the merged list goes to scores.json through the recorder, and the root records it with pixelriver targets score.
// The Workflow runtime forbids Date.now, Math.random and new Date() (a resumed run replays the same agents).

const MAX_SCORERS = 3;
const MAX_AGENTS = 6;
const DEFAULT_MINUTES = 15;
/** Targets one scorer takes before a second (then a third) starts, when "scorers" is not given. */
const TARGETS_PER_SCORER = 15;
const SCOPES = ['milestone', 'finishing', 'other'];
// kept in step with cli/lib/game-targets.mts (SCORE_EVIDENCE, ID_RE): a workflow script imports nothing
const EVIDENCE_KINDS = ['capture', 'scenario', 'unit', 'browser', 'boot', 'device', 'owner', 'compare', 'image', 'perf'];
const EVIDENCE_RE = new RegExp('^(' + EVIDENCE_KINDS.join('|') + '):\\S+');
const ID_RE = /^GT-[a-z0-9]+(-[a-z0-9]+)*-\d{2,3}$/;
const RULES = [
  'PixelRiver rules for this job:',
  '- PixelRiver CLI: bare `pixelriver` (on PATH in the Bash tool), else in bash `node "${PIXELRIVER_HOME:-$HOME/.pixelriver}/bin/pixelriver.mjs"` (in PowerShell `node "$(if ($env:PIXELRIVER_HOME) { $env:PIXELRIVER_HOME } else { "$HOME/.pixelriver" })/bin/pixelriver.mjs"`); never a versioned plugin path.',
  '- Wiki first: run the `pixelriver wiki brief` command named below and read what it prints (if the command is unknown, read the ## Open questions and newest entries of pixelriver/wiki/learnings.md, never all of it, then pixelriver/wiki/art/direction.md).',
  '- Write each result to your notes file the moment you have it; when your time box ends, stop and return what you have.',
  '- Never sleep-poll and never run a foreground until/while ... sleep loop: run a command once, read its output, move on.',
  '- Run every command in the foreground, a long one (a playtest, a build) too, with a timeout that ends inside your box: nothing wakes you when a command of yours ends in the background. Never end your turn while a command of yours runs.',
  '- Delete only paths you name in full; never rm -rf a shell variable or a glob. Start no subagents or workflows.',
].join('\n');
// the reader, the collector and the recorder: the same rules in one line (they delete nothing)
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
  properties: { id: { type: 'string' }, score: { type: 'number' }, evidence: { type: 'array', items: { type: 'string' } }, gap: { type: 'string' }, techniques: { type: 'object' } },
  required: ['id', 'score', 'evidence', 'gap'],
};
const READ_SCHEMA = {
  type: 'object',
  properties: {
    root: { type: 'string' },
    packet: { type: 'string' },
    ready: { type: 'boolean' },
    problem: { type: 'string' },
    scope: { type: 'string' },
    total: { type: 'integer' },
    rescoreOf: { type: 'integer' },
    criticsPerRound: { type: 'integer' },
    agentMinutes: { type: 'integer' },
    targets: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, category: { type: 'string' } }, required: ['id', 'category'] } },
  },
  required: ['root', 'packet', 'ready', 'problem', 'scope', 'total', 'rescoreOf', 'criticsPerRound', 'agentMinutes', 'targets'],
};
const SCORER_SCHEMA = {
  type: 'object',
  properties: { scores: { type: 'array', items: SCORE_ITEM } },
  required: ['scores'],
};
const COLLECT_SCHEMA = {
  type: 'object',
  properties: {
    files: { type: 'array', items: { type: 'object', properties: { scorer: { type: 'integer' }, scores: { type: 'array', items: SCORE_ITEM } }, required: ['scorer', 'scores'] } },
  },
  required: ['files'],
};
const RECORD_SCHEMA = {
  type: 'object',
  properties: { written: { type: 'boolean' }, path: { type: 'string' }, problem: { type: 'string' } },
  required: ['written', 'path'],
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

/** A category name as a slug ("UI and HUD" -> "ui-and-hud"), "other" when there is none. */
const categoryOf = (/** @type {unknown} */ v) => String(v == null ? '' : v).trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'other';

/** @typedef {{ id: string, category: string }} Target */
/**
 * The targets split by category into at most k balanced groups: a category larger than a fair share (targets / k) is
 * cut into pieces of that size, then each piece goes, largest first, to the group with the fewest targets so far (the
 * earlier group on a tie). Deterministic: the same packet always gives the same groups.
 */
function splitByCategory(/** @type {Target[]} */ list, /** @type {number} */ k) {
  const share = Math.max(1, Math.ceil(list.length / k));
  /** @type {{ name: string, ids: string[] }[]} */ const cats = [];
  for (const t of list) {
    let c = cats.find((x) => x.name === t.category);
    if (!c) {
      c = { name: t.category, ids: [] };
      cats.push(c);
    }
    c.ids.push(t.id);
  }
  /** @type {{ name: string, ids: string[] }[]} */ const pieces = [];
  for (const c of cats) for (let i = 0; i < c.ids.length; i += share) pieces.push({ name: c.name, ids: c.ids.slice(i, i + share) });
  pieces.sort((a, b) => b.ids.length - a.ids.length);
  /** @type {{ categories: string[], ids: string[] }[]} */ const groups = Array.from({ length: k }, () => ({ categories: [], ids: [] }));
  for (const p of pieces) {
    let g = groups[0];
    for (const x of groups) if (x.ids.length < g.ids.length) g = x;
    g.ids.push(...p.ids);
    if (!g.categories.includes(p.name)) g.categories.push(p.name);
  }
  return groups.filter((g) => g.ids.length);
}

/** @typedef {{ id: string, score: number, evidence: string[], gap?: string, techniques?: Record<string, string> }} Score */
/**
 * A scorer's scores as `pixelriver targets score` takes them: a known id once, a score 0.0-10.0 (one decimal), at least one
 * typed evidence entry, and a gap line below 10. `bad` names what was dropped and why.
 */
function cleanScores(/** @type {unknown} */ list) {
  /** @type {Score[]} */ const scores = [];
  /** @type {string[]} */ const bad = [];
  for (const s of Array.isArray(list) ? list : []) {
    const id = str(s && s.id);
    if (!id || !ID_RE.test(id) || scores.some((o) => o.id === id)) continue;
    const v = Number(s.score);
    const ev = s.evidence;
    const raw = Array.isArray(ev) ? ev : typeof ev === 'string' ? [ev] : [];
    const evidence = raw.map((e) => String(e == null ? '' : e).trim()).filter((e) => EVIDENCE_RE.test(e)).slice(0, 8);
    const score = Number.isFinite(v) ? Math.round(v * 10) / 10 : NaN;
    const gap = clip(s.gap, 300);
    if (!Number.isFinite(score) || score < 0 || score > 10) bad.push(id + ' (the score is not 0-10)');
    else if (!evidence.length) bad.push(id + ' (no typed evidence: ' + EVIDENCE_KINDS.map((k) => k + ':').join(' ') + ')');
    else if (score < 10 && !gap) bad.push(id + ' (below 10 with no gap line)');
    else {
      /** @type {Score} */ const o = score < 10 ? { id, score, evidence, gap } : { id, score, evidence };
      // a hero target's technique statuses (the brief's hero line): pixelriver targets score caps the score by them
      const t = cleanTechniques(s.techniques);
      if (t) o.techniques = t;
      scores.push(o);
    }
  }
  return { scores, bad };
}

/** A hero target's technique statuses as a scorer gave them: { "<technique>": "<status>" } (or a list of { name, status }), else null. */
function cleanTechniques(/** @type {unknown} */ v) {
  const pairs = Array.isArray(v) ? v.map((x) => [x && (x.name || x.technique), x && x.status]) : v && typeof v === 'object' ? Object.entries(v) : [];
  /** @type {Record<string, string>} */ const out = {};
  for (const [k, st] of pairs.slice(0, 12)) {
    const name = str(k);
    const status = str(st);
    if (name && status) out[clip(name, 80)] = clip(status, 20);
  }
  return Object.keys(out).length ? out : null;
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
const askedPacket = str(A.packet) || str(A.dir) || pos.find((t) => /targets[\\/]+check-\d+/.test(t)) || null;
const askedScorers = int(A.scorers, 1, 99);
const askedMinutes = int(A.minutes, 1, 240);
const scopeOf = (/** @type {unknown} */ v) => {
  const s = String(v == null ? '' : v).trim().toLowerCase();
  return SCOPES.includes(s) ? s : null;
};
const askedScope = scopeOf(A.scope);
// an absolute packet or game folder from args is kept as given (forward slashes); a relative one is resolved by the
// reader against the game's folder, never against the session's (workflow agents start there)
const askedAbsPacket = isAbsolute(askedPacket) ? slashed(askedPacket) : null;
const gameArg = str(A.game) || str(A.root) || null;
const rootOfPacket = (/** @type {unknown} */ p) => {
  const m = /^(.*?)\/\.pixelriver\/targets\/check-\d+$/i.exec(slashed(p));
  return m ? slashed(m[1] || '/') : null;
};
const knownRoot = (isAbsolute(gameArg) ? slashed(gameArg) : null) || (askedAbsPacket && rootOfPacket(askedAbsPacket)) || null;
const PACKET_ARGS = '{ "packet": "<the absolute path of .pixelriver/targets/check-<n>>" }';
const tilde = tildePath(askedPacket) || tildePath(gameArg);
if (tilde) return { error: tilde + ': run /pixelriver:target-check with ' + PACKET_ARGS, orchestration: orch(), notes };

phase('Read');
const facts = await spawn(
  [
    READER_RULES,
    knownRoot ? gameLine(knownRoot) : '',
    'Read-only: find the target-check packet for this PixelRiver game and report facts. Change nothing; this job needs no wiki brief.',
    'Asked for: packet ' + (askedPacket || '(not given)') + (gameArg ? ', game ' + gameArg : '') + '.',
    '1. ' + (knownRoot ? 'root: ' + knownRoot + ' (given).' : findRoot(askedAbsPacket || gameArg) + ' Then cd to it.'),
    '2. The packet is the folder asked for (a relative one is inside the game\'s folder); with none, the highest-numbered <root>/.pixelriver/targets/check-<n>/ that holds brief.md. Look only inside the game\'s folder.',
    '3. ready is true only when <packet>/brief.md, <packet>/packet.json and <packet>/targets.json all exist; else problem says which is missing.',
    '4. targets: every entry of <packet>/targets.json as { id, category }, in file order, none left out. From <packet>/packet.json: scope ("scope"), total ("counts.targets") and rescoreOf ("rescoreOf"; 0 when it is null).',
    '5. Run `pixelriver budget --json` once in the game\'s folder and read budget.caps.criticsPerRound and budget.caps.agentMinutes (with no budget set, use the values that command prints).',
    'Return root and packet as absolute paths with forward slashes.',
  ].filter(Boolean).join('\n'),
  { label: 'read the packet', phase: 'Read', schema: READ_SCHEMA, effort: 'low' },
);
let scorerCap = MAX_SCORERS;
let budgetMinutes = DEFAULT_MINUTES;
const root = knownRoot || (facts && isAbsolute(facts.root) ? slashed(facts.root) : null);
if (facts) {
  if (!facts.ready) {
    return { root, packet: askedAbsPacket || str(facts.packet) || askedPacket, error: 'no packet to score: ' + clip(facts.problem, 300) + '. Run pixelriver targets packet first, then /pixelriver:target-check again.', orchestration: orch(), notes };
  }
  const c = int(facts.criticsPerRound, 1, 99);
  if (c) scorerCap = Math.min(c, MAX_SCORERS);
  budgetMinutes = int(facts.agentMinutes, 1, 240) || DEFAULT_MINUTES;
} else if (!askedPacket) {
  return { error: 'the reader returned nothing and no packet was given: run /pixelriver:target-check with ' + PACKET_ARGS, orchestration: orch(), notes };
} else if (root) {
  note('the reader returned nothing: using the given packet ' + askedPacket + ', 1 scorer for every target in its targets.json and ' + DEFAULT_MINUTES + ' minutes');
}
// no scorer runs without the game's absolute folder: one started in the session's folder would judge another game
if (!root) {
  return { packet: askedAbsPacket || askedPacket, error: (facts ? 'the reader found no game folder' + (str(facts.problem) ? ' (' + clip(facts.problem, 200) + ')' : '') : 'the reader returned nothing') + ' and no absolute packet or game folder was given: run /pixelriver:target-check with ' + PACKET_ARGS + ' (or add "game": "<the game\'s absolute folder>")', orchestration: orch(), notes };
}
// the packet: an absolute one from args as given; else the reader's absolute one inside the game (it resolved the
// relative one it was asked for); else the relative one from args, or the reader's, inside the game
let packet = askedAbsPacket;
// the last folder name of a packet path (check-<n>), lower-cased (split always returns at least one part, so pop()
// returns a string)
const packetName = (/** @type {unknown} */ p) => /** @type {string} */ (slashed(p).replace(/\/+$/, '').split('/').pop()).toLowerCase();
if (!packet && facts && str(facts.packet) && isAbsolute(facts.packet)) {
  if (!underRoot(root, facts.packet)) note('the reader named a packet outside the game\'s folder (' + clip(facts.packet, 200) + '): not used');
  else if (askedPacket && packetName(facts.packet) !== packetName(askedPacket)) note('the reader named another packet (' + clip(facts.packet, 200) + ') than the one asked for (' + askedPacket + '): the one asked for is scored');
  else packet = slashed(facts.packet);
}
if (!packet && askedPacket) packet = inGame(root, askedPacket);
if (!packet && facts && str(facts.packet) && !isAbsolute(facts.packet)) packet = inGame(root, facts.packet);
if (!packet) return { root, error: 'no packet folder: run /pixelriver:target-check with ' + PACKET_ARGS, orchestration: orch(), notes };

// the targets the reader listed (each id once); with no reader, one scorer takes every target in targets.json
/** @type {Record<string, boolean>} */ const known = {};
/** @type {Target[]} */ const targets = [];
for (const t of facts && Array.isArray(facts.targets) ? facts.targets : []) {
  const id = str(t && t.id);
  if (!id || !ID_RE.test(id) || known[id]) continue;
  known[id] = true;
  targets.push({ id, category: categoryOf(t.category) });
}
const listed = targets.length > 0;
if (facts && !listed) return { root, packet, error: 'the packet lists no targets (targets.json is empty or was not read): run pixelriver targets packet again, then /pixelriver:target-check', orchestration: orch(), notes };
// the low-effort reader's list is checked against packet.json counts.targets: when it is shorter, one scorer also reads
// targets.json itself and scores every target not on the list, so a cut list never leaves targets unscored unseen
const total = facts ? int(facts.total, 1, 100000) : null;
const short = listed && total !== null && total > targets.length;
if (total !== null && total < targets.length) note('the reader listed ' + targets.length + ' targets but packet.json counts ' + total + ': scoring the listed ones');
const rescoreOf = facts ? int(facts.rescoreOf, 1, 100000) : null;

const scope = askedScope || scopeOf(facts && facts.scope) || 'other';
if (!askedScope && !scopeOf(facts && facts.scope)) note('no scope in the packet or args: recording as "other" (add "scope": "milestone" or "finishing")');
let scorers = askedScorers || (listed ? Math.ceil(targets.length / TARGETS_PER_SCORER) : 1);
if (scorers > scorerCap) {
  if (askedScorers) note('asked for ' + askedScorers + ' scorers; ' + (scorerCap >= MAX_SCORERS ? MAX_SCORERS + ' is the most this workflow runs' : 'pixelriver budget allows ' + scorerCap + ' at once (budget.caps.criticsPerRound raises it, up to ' + MAX_SCORERS + ')'));
  scorers = scorerCap;
}
scorers = Math.max(1, Math.min(MAX_SCORERS, scorers, listed ? targets.length : 1));
const minutes = askedMinutes || budgetMinutes;
const groups = listed ? splitByCategory(targets, scorers) : [null];
// with a short list, the scorer with the fewest targets also takes the ones the reader did not list
let restScorer = 0;
if (short) {
  // short is only true when listed (target-check.js:385), so groups is splitByCategory's list (target-check.js:398),
  // which holds no null
  for (let i = 1; i < groups.length; i += 1) if (/** @type {ReturnType<typeof splitByCategory>} */ (groups)[i].ids.length < /** @type {ReturnType<typeof splitByCategory>} */ (groups)[restScorer].ids.length) restScorer = i;
  note('the reader listed ' + targets.length + ' of the packet\'s ' + total + ' targets: scorer ' + (restScorer + 1) + ' also scores every target in targets.json not on the list');
}
// each scorer writes its own file; the merged list goes to scores.json
const scoresFile = (/** @type {number} */ k) => packet + '/scores-' + k + '.json';
const mergedFile = packet + '/scores.json';

/** One scorer's prompt: the packet, the targets it scores, its own scores file and its box. */
function scorerPrompt(/** @type {number} */ k, /** @type {number} */ of, /** @type {ReturnType<typeof splitByCategory>[number] | null} */ group) {
  return [
    RULES,
    '',
    gameLine(root),
    'You are target scorer ' + k + ' of ' + of + ' for this PixelRiver game\'s target check, in a fresh context: you did not build it. Judge only what the target images, the captures and the running game show.',
    'Packet: ' + packet + '/ (brief.md: how to score, the 0.0-10.0 scale, typed evidence and gap lines; targets.json: the targets; images/, captures/, compare/, and motion/ when the critic packet took strips). Follow brief.md. A target that moves (flicker, a cycle, a flash) is never scored from one still: judge it in motion/, or lay two or more frames of your own side by side with `pixelriver diff <a.png> <b.png>` (there is no other diff command).',
    group ? 'Score only these ' + group.ids.length + ' targets (' + group.categories.join(', ') + '): ' + group.ids.join(', ') + '.' + (of > 1 ? ' Other scorers take the rest.' : '') : 'Score every target in targets.json.',
    short && k === restScorer + 1 ? 'The packet holds ' + total + ' targets but only ' + targets.length + ' were listed: read targets.json yourself and also score every target in it that is not one of these: ' + targets.map((t) => t.id).join(', ') + '.' : '',
    'Your notes file is ' + scoresFile(k) + ' (not scores.json: the merged list goes there): a JSON list exactly as `pixelriver targets score` reads it, [{ "id": "GT-...", "score": 7.5, "evidence": ["compare:..."], "gap": "what is still off" }], rewritten whole after each score so it always parses.',
    'Wiki brief: `pixelriver wiki brief art --for review`.',
    'Time box: ' + minutes + ' minutes.',
    'Return every score: id, score (0.0-10.0, one decimal), evidence (a list of typed entries), gap (one line; empty only at 10), and for a HERO target (brief.md lists its techniques and caps) techniques: { "<technique>": "present|partial|absent" }.',
  ].filter(Boolean).join('\n');
}

phase('Score');
log('Target check: ' + groups.length + ' fresh scorer(s), ' + minutes + ' min each, ' + (listed ? targets.length + ' targets' : 'every target') + ', on ' + packet);
const answers = await parallel(
  groups.map((g, i) => () => spawn(scorerPrompt(i + 1, groups.length, g), { label: 'scorer ' + (i + 1), phase: 'Score', schema: SCORER_SCHEMA, agentType: 'pixelriver:target-scorer' })),
);
if (denied['pixelriver:target-scorer']) {
  return { root, packet, error: 'no scorer ran: your permission settings deny the plugin agent pixelriver:target-scorer (' + denied['pixelriver:target-scorer'] + '). Allow Agent(pixelriver:target-scorer), then run /pixelriver:target-check again.', orchestration: orch(), notes };
}
const dropped = [];
const reports = answers.map((a, i) => {
  const c = a ? cleanScores(a.scores) : { scores: [], bad: [] };
  dropped.push(...c.bad.map((b) => 'scorer ' + (i + 1) + ': ' + b));
  return { scorer: i + 1, status: a ? 'ok' : 'died', ids: groups[i] ? groups[i].ids : null, categories: groups[i] ? groups[i].categories : [], file: scoresFile(i + 1), scores: c.scores };
});

const dead = reports.filter((r) => r.status === 'died');
if (dead.length) {
  phase('Collect');
  note(dead.length + ' scorer(s) returned nothing (died or halted): reading their scores files');
  const got = await spawn(
    [
      READER_RULES,
      gameLine(root),
      'Read-only and mechanical: read these target-check scores files (each a JSON list of { id, score, evidence, gap }) and return every entry exactly as written. Change nothing; this job needs no wiki brief.',
      ...dead.map((r) => '- scorer ' + r.scorer + ': ' + r.file),
      'A missing or unreadable file means that scorer scored nothing: return it with no scores.',
    ].join('\n'),
    { label: 'collect scores files', phase: 'Collect', schema: COLLECT_SCHEMA, effort: 'low' },
  );
  for (const f of (got && Array.isArray(got.files) ? got.files : [])) {
    const r = dead.find((d) => d.scorer === f.scorer);
    if (!r) continue;
    const c = cleanScores(f.scores);
    dropped.push(...c.bad.map((b) => 'scorer ' + r.scorer + ' (its file): ' + b));
    r.scores = c.scores;
    if (r.scores.length) r.status = 'partial (from its scores file)';
  }
}
if (dropped.length) note('scores dropped (pixelriver targets score would refuse them): ' + clip(dropped.join('; '), 600));

// Merge: each scorer's own targets first, then a score another scorer gave a target still unscored; a target that is
// not in the packet is left out. With a short list, the scorer that read targets.json itself may add unlisted ids, at
// most as many as the list missed.
const extraRoom = short ? total - targets.length : 0;
let extras = 0;
const inPacket = (/** @type {string} */ id, /** @type {(typeof reports)[number]} */ r) => !listed || Boolean(known[id]) || (short && r.scorer === restScorer + 1 && (extras < extraRoom || Boolean(byId[id])));
/** @type {Record<string, Score>} */ const byId = {};
/** @type {string[]} */ const order = [];
/** @type {string[]} */ const outside = [];
for (const pass of [true, false]) {
  for (const r of reports) {
    for (const s of r.scores) {
      if (!inPacket(s.id, r)) {
        if (pass && !outside.includes(s.id)) outside.push(s.id);
        continue;
      }
      if (byId[s.id] || (pass && r.ids && !r.ids.includes(s.id) && !(short && !known[s.id]))) continue;
      byId[s.id] = s;
      order.push(s.id);
      if (listed && !known[s.id]) extras += 1;
    }
  }
}
if (outside.length) note('scores for targets not in this packet left out: ' + outside.join(', '));
for (const r of reports) if (r.status === 'ok' && r.ids && r.ids.some((id) => !byId[id])) r.status = 'partial';
const merged = (listed ? [...targets.map((t) => t.id), ...order.filter((id) => !known[id])] : order).filter((id) => byId[id]).map((id) => byId[id]);
const missing = listed ? targets.filter((t) => !byId[t.id]).map((t) => t.id) : [];
// targets the reader did not list and nobody scored: their ids are unknown here (pixelriver targets check names them)
const unlisted = short ? Math.max(0, total - targets.length - order.filter((id) => !known[id]).length) : 0;
if (unlisted) note(unlisted + ' target(s) of the packet were not listed and got no score: pixelriver targets check names the unscored ones');
const scorerRows = reports.map((r) => ({ scorer: r.scorer, status: r.status, categories: r.categories, targets: r.ids ? r.ids.length : null, scored: r.scores.length, file: r.file }));
// a rescore packet (pixelriver targets packet --rescore) joins the pass that missed its targets: --pass <n>
const recordCommand = 'pixelriver targets score ' + quoted(mergedFile) + ' --by "target-check workflow" --scope ' + scope + (rescoreOf ? ' --pass ' + rescoreOf : '') + ' --cwd ' + quoted(root);
if (rescoreOf) note('this packet rescores targets pass ' + rescoreOf + ' missed: the scores join pass ' + rescoreOf + ' (--pass ' + rescoreOf + ')');
const rescore = missing.length ? 'pixelriver targets packet --ids ' + missing.join(',') + ' --scope ' + scope + ' --rescore ' + (rescoreOf || 'latest') + ' and /pixelriver:target-check on it' : '';
if (!merged.length) {
  return { root, packet, scope, minutes, rescoreOf, scoresFile: null, written: false, recordCommand: null, missing, unlisted, scores: [], scorers: scorerRows, orchestration: orch(), notes, error: 'no scorer returned a usable score: nothing to record. Run /pixelriver:target-check again (or ' + (rescore || 'pixelriver targets packet again') + ').' };
}

phase('Merge');
const recorded = await spawn(
  [
    READER_RULES,
    gameLine(root),
    'Mechanical: write the text between <<<SCORES_JSON and SCORES_JSON>>> to ' + mergedFile + ' byte for byte (no edits, no reformatting), and write nothing else. It is a JSON list, the form pixelriver targets score reads, not one object: check that it parses as a list whose every item has id, score and evidence; if it does not, write nothing and return written: false with the problem. Then read the file back once and check that it parses.',
    'Return { "written": true, "path": "' + mergedFile + '" }, or written: false with the problem.',
    '',
    '<<<SCORES_JSON',
    JSON.stringify(merged, null, 2),
    'SCORES_JSON>>>',
  ].join('\n'),
  { label: 'write scores.json', phase: 'Merge', schema: RECORD_SCHEMA, effort: 'low', agentType: 'pixelriver:recorder' },
);
const written = Boolean(recorded && recorded.written === true);
if (!written) note('the recorder did not write ' + mergedFile + (recorded && str(recorded.problem) ? ' (' + clip(recorded.problem, 200) + ')' : '') + ': write `scores` from this result there (a JSON list), then run the recordCommand');
if (missing.length) note(missing.length + ' target(s) have no usable score: ' + missing.join(', '));

return {
  root,
  packet,
  scope,
  minutes,
  rescoreOf,
  scoresFile: mergedFile,
  written,
  recordCommand,
  missing,
  unlisted,
  scores: merged,
  scorers: scorerRows,
  orchestration: orch(),
  notes,
  next: 'In the game at ' + root + ': ' + (written ? '' : 'write `scores` to ' + mergedFile + ' (a JSON list), then ') + 'run ' + recordCommand + ', then pixelriver targets check' + (missing.length ? '; the ' + missing.length + ' unscored target(s) still need a score: ' + rescore : '') + (unlisted ? '; ' + unlisted + ' unlisted target(s) got no score: pixelriver targets check names them, then pixelriver targets packet --ids <them> --scope ' + scope + ' --rescore ' + (rescoreOf || 'latest') : '') + '.',
};
