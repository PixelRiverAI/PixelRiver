export const meta = {
  "name": "asset-fanout",
  "description": "PixelRiver asset batch: 1 reader plans the families from the wiki, then one asset worker per family (at most 8 per run, disjoint files), each writing its notes file as it goes. At most 9 agents; the families left over are named for the next run.",
  "whenToUse": "When a milestone needs several asset families made in parallel. Args: { \"families\": [\"<name>\" or { \"name\", \"goal\", \"files\", \"method\", optional \"recipe\": { \"id\", \"preset\", \"variants\" } }], optional \"minutes\", \"game\" (the game's absolute folder, when the session runs elsewhere) and \"gates\" (the output of pixelriver gates --json) }; with no families, the ones the current milestone still needs. Families named in args are the whole batch; with no readable gates only families that spend nothing start.",
  "phases": [
    { "title": "Plan", "detail": "1 low-effort agent reads the wiki and returns each family's goal, method, files and pages" },
    { "title": "Make", "detail": "one asset worker per family (up to 8), at the session's effort, only its own files" }
  ]
}

// Shipped with PixelRiver as /pixelriver:asset-fanout. The caps live here, not in prose: one family per agent, at most 8 families
// per run, no two families writing the same file, never 10 agents or more. The root agent owns the game code and
// integrates what the workers made. The Workflow runtime forbids Date.now, Math.random and new Date().

const MAX_FAMILIES = 8;
const MAX_AGENTS = 9;
const DEFAULT_MINUTES = 15;
const RULES = [
  'PixelRiver rules for this job:',
  '- PixelRiver CLI: bare `pixelriver` (on PATH in the Bash tool), else in bash `node "${PIXELRIVER_HOME:-$HOME/.pixelriver}/bin/pixelriver.mjs"` (in PowerShell `node "$(if ($env:PIXELRIVER_HOME) { $env:PIXELRIVER_HOME } else { "$HOME/.pixelriver" })/bin/pixelriver.mjs"`); never a versioned plugin path.',
  '- Wiki first: run the `pixelriver wiki brief` command named below and read what it prints (if the command is unknown, read pixelriver/wiki/art/direction.md and the ## Open questions and newest entries of pixelriver/wiki/learnings.md, never all of it).',
  '- The game\'s style: `pixelriver styles show` (no id) prints it. A family drawn in code as pixel art reads `pixelriver guide pixel-kit` and the style\'s recipe when it names one (`pixelriver guide recipes/<id>`), draws with the kit in tools/pixel-kit/ (missing: say so; it starts in the game\'s dither style: K.setDitherStyle only for a departure the direction logs) and measures with `pixelriver pixel stats`; a family that is not pixel art (vector, ink, paint, 3D) measures a capture at its own size (`pixelriver guide style-recipes`); the style\'s rules win over pixel-art defaults.',
  '- Write each result to your notes file the moment you have it; when your time box ends, stop and return what you have.',
  '- Never sleep-poll and never run a foreground until/while ... sleep loop: run a command once, read its output, move on.',
  '- Delete only paths you name in full; never rm -rf a shell variable or a glob. Start no subagents or workflows.',
].join('\n');
// the planner: the same rules in one line (it reads, so it deletes nothing)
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

// a family's recipe: the asset recipe its aspect runs (pixelriver/project.json aspects.<aspect>.recipe, or the one the
// Look breakdown's Decision names), with the preset and the variant of each step it names; none when the aspect has none
const RECIPE_ITEM = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    preset: { type: 'string' },
    variants: { type: 'object', additionalProperties: { type: 'string' } },
  },
  required: ['id'],
};
const FAMILY_ITEM = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    goal: { type: 'string' },
    method: { type: 'string' },
    recipe: RECIPE_ITEM,
    files: { type: 'array', items: { type: 'string' } },
    pages: { type: 'array', items: { type: 'string' } },
    targets: { type: 'array', items: { type: 'string' } },
  },
  required: ['name', 'goal', 'method', 'files', 'pages', 'targets'],
};
const PLAN_SCHEMA = {
  type: 'object',
  properties: { root: { type: 'string' }, families: { type: 'array', items: FAMILY_ITEM }, agentMinutes: { type: 'integer' }, problem: { type: 'string' }, gates: { type: 'string' } },
  required: ['root', 'families', 'agentMinutes', 'problem'],
};
const WORKER_SCHEMA = {
  type: 'object',
  properties: {
    family: { type: 'string' },
    status: { type: 'string', enum: ['done', 'partial', 'failed'] },
    files: { type: 'array', items: { type: 'string' } },
    assetPage: { type: 'string' },
    problems: { type: 'array', items: { type: 'string' } },
    learning: { type: 'string' },
    wiki: { type: 'string' },
    // the recipe runs left waiting on the owner (a pick, an approval, a paid call to resend): never started again
    runs: {
      type: 'array',
      items: {
        type: 'object',
        properties: { run: { type: 'string' }, thing: { type: 'string' }, waits: { type: 'string' }, link: { type: 'string' } },
        required: ['run', 'thing', 'waits', 'link'],
      },
    },
  },
  required: ['family', 'status', 'files', 'assetPage', 'problems', 'learning', 'wiki', 'runs'],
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
// a family's name is its art aspect's, the same string as a bake-off's slug and a recipe run's --aspect (at most 63)
const slug = (/** @type {unknown} */ s) => String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 63);
const relPath = (/** @type {unknown} */ p) => String(p == null ? '' : p).trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
const list = (/** @type {unknown} */ v) => (Array.isArray(v) ? v : []).map((x) => clip(x, 200)).filter(Boolean);
const isObject = (/** @type {unknown} */ v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// a recipe, preset, step or variant id as the CLI writes them (lower-case letters, digits and dashes): each goes into
// the worker's command line, so nothing else is passed on
const RECIPE_WORD = /^[a-z][a-z0-9-]{0,62}$/;
/** @typedef {{ id: string, preset: string | null, variants: [string, string][] }} FamilyRecipe */
/**
 * A family's recipe ({ id, preset, variants }, or its id alone) as a command line can carry it: null when it names
 * none (no id), { problem } when it names one that is not that shape. Variants are [step, variant] pairs, steps sorted.
 * @returns {FamilyRecipe | { problem: string } | null}
 */
function readRecipe(/** @type {unknown} */ raw) {
  const r = typeof raw === 'string' ? { id: raw } : raw;
  if (r == null) return null;
  if (!isObject(r)) return { problem: 'its recipe is not { "id", "preset", "variants" }' };
  const o = /** @type {Record<string, unknown>} */ (r);
  const id = str(o.id);
  if (!id) return null;
  if (!RECIPE_WORD.test(id)) return { problem: 'its recipe "' + clip(id, 60) + '" is not a recipe id' };
  const preset = str(o.preset);
  if (preset && !RECIPE_WORD.test(preset)) return { problem: 'its preset "' + clip(preset, 60) + '" is not a preset name' };
  if (o.variants != null && !isObject(o.variants) && !(Array.isArray(o.variants) && !o.variants.length)) return { problem: 'its variants are not a map of step to variant' };
  /** @type {[string, string][]} */ const variants = [];
  for (const [step, v] of Object.entries(isObject(o.variants) ? /** @type {Record<string, unknown>} */ (o.variants) : {})) {
    const variant = str(v);
    if (!RECIPE_WORD.test(step) || !variant || !RECIPE_WORD.test(variant)) return { problem: 'its variant ' + clip(step, 40) + '=' + clip(v, 40) + ' is not a step and a variant id' };
    variants.push([step, variant]);
  }
  variants.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return { id, preset, variants };
}
/** The run command a family's recipe starts each file with: the recipe, its aspect (the family's name), preset and variants. */
const runCommand = (/** @type {string} */ name, /** @type {FamilyRecipe} */ r) => 'pixelriver recipe run ' + r.id + ' --aspect ' + name + (r.preset ? ' --preset ' + r.preset : '') + r.variants.map(([s, v]) => ' --variant ' + s + '=' + v).join('');
/**
 * The runs a worker left waiting on the owner, as it returned them: each with its run id (the rest clipped). At most 20.
 * @returns {{ run: string, thing: string, waits: string, link: string }[]}
 */
function waitingRuns(/** @type {unknown} */ raw) {
  /** @type {{ run: string, thing: string, waits: string, link: string }[]} */ const out = [];
  for (const x of Array.isArray(raw) ? raw : []) {
    if (!isObject(x)) continue;
    const o = /** @type {Record<string, unknown>} */ (x);
    const run = str(o.run);
    if (run && out.length < 20) out.push({ run: clip(run, 60), thing: clip(o.thing, 120), waits: clip(o.waits, 120), link: clip(o.link, 300) });
  }
  return out;
}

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
 * A planned path as a project-relative path with '.' and '..' resolved, or null when it is empty, absolute (a drive,
 * a leading / or ~, any ':') or climbs out of the project: a worker owns only paths inside the project.
 */
function projectPath(/** @type {unknown} */ p) {
  const s = String(p == null ? '' : p).trim().replace(/\\/g, '/');
  if (!s || /^[/~]/.test(s) || s.includes(':')) return null;
  /** @type {string[]} */ const out = [];
  for (const seg of s.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg !== '..') out.push(seg);
    else if (out.length) out.pop();
    else return null;
  }
  return out.length ? out.join('/') : null;
}
// paths compare lower-cased: Windows and macOS file systems ignore case, so Src/ is src/
const pathKey = (/** @type {string} */ p) => p.toLowerCase();
const inSrc = (/** @type {string} */ p) => pathKey(p) === 'src' || pathKey(p).startsWith('src/');
/** Whether two owned paths overlap: the same file, or one inside the other's folder. */
const overlaps = (/** @type {string} */ a, /** @type {string} */ b) => {
  const x = pathKey(a);
  const y = pathKey(b);
  return x === y || x.startsWith(y + '/') || y.startsWith(x + '/');
};
// a method the wiki has not decided: empty, or a placeholder word (the method is chosen at art-planning time)
const PLACEHOLDER_METHOD = /^(?:undecided|undetermined|not decided|no method|none|tbd|tba|to be decided|n\/a|na|unknown|pending|\?+|-+)(?![\w/])/i;
const undecidedMethod = (/** @type {string} */ m) => !str(m) || PLACEHOLDER_METHOD.test(m.trim());
// the gates before production spend (cli/lib/gates.mts familyGo, kept in step: a workflow script imports nothing). Bulk
// art waits for the owner's core-loop verdict (open as a stand-in when hands-off); a 3D model family waits for an
// accepted art trial, and while none covers it one family per run goes as the representative.
// only clear no-spend phrasings (a canvas, svg, css or shader game still spends), never with a generation word
const NO_SPEND_METHOD = /\b(?:made|drawn|written) in code\b|\breference only\b|\bprocedural(?:ly)?\b|\bcode[- ]art\b|\bcode-drawn\b/i;
const GENERATION_METHOD = /\bgenerat|\bimage[- ]models?\b|\bapis?\b|\bprompt|-to-3d\b|-to-model\b/i;
const MODEL_METHOD = /\b3d\b|\b3-d\b|-to-3d\b|-to-model\b|\b3d[- ]?(?:models?|gen)|\.glb\b|\bglb\b|\bgltf\b|\brigg(?:ed|ing)\b|\bskinned\b|\bmesh(?:es)?\b|\bimported model\b|\brigged and animated model\b|\btextured production model\b/i;
const noSpendMethod = (/** @type {string} */ m) => NO_SPEND_METHOD.test(m) && !GENERATION_METHOD.test(m) && !MODEL_METHOD.test(m);
const trialSlug = (/** @type {unknown} */ s) => String(s == null ? '' : s).toLowerCase().replace(/[`*_]/g, '').replace(/\([^)]*\)/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
/**
 * `pixelriver gates --json` as the planner copied it, or null when it is missing or not that shape.
 * @returns {{ coreLoop: { state: string, why: string }, trials: { slug: string, covers: string[], state: string | null }[] } | null}
 */
function readGates(/** @type {unknown} */ raw) {
  let g = null;
  try {
    g = typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch {
    return null;
  }
  if (!g || typeof g !== 'object' || !g.coreLoop || typeof g.coreLoop.state !== 'string') return null;
  const trials = g.trials;
  return { coreLoop: { state: g.coreLoop.state, why: str(g.coreLoop.why) || g.coreLoop.state }, trials: Array.isArray(trials) ? trials.filter((x) => x && typeof x === 'object').map((x) => ({ slug: trialSlug(x.slug || x.family), covers: list(x.covers).map(trialSlug), state: str(x.state) })) : [] };
}
/** Whether a family may be made now: { go: 'yes'|'trial'|'no', why }. */
function familyGo(/** @type {Family} */ family, /** @type {NonNullable<ReturnType<typeof readGates>>} */ gates) {
  const method = str(family.method);
  if (noSpendMethod(String(method))) return { go: 'yes', why: 'no bulk spend' };
  const f = trialSlug(family.name);
  const named = (/** @type {string} */ s) => s && (s === f || ('-' + f + '-').includes('-' + s + '-') || ('-' + s + '-').includes('-' + f + '-'));
  const trial = gates.trials.find((x) => named(x.slug)) || gates.trials.find((x) => x.covers.some(named));
  // the art trial never waits for the core-loop verdict: only bulk does
  if (gates.coreLoop.state !== 'open') {
    if (trial && trial.state === 'accepted') return { go: 'no', why: gates.coreLoop.why + '; the art trial is done, so the rest is bulk and waits' };
    if (gates.coreLoop.state === 'rejected' || (trial && trial.state === 'rejected')) return { go: 'no', why: trial && trial.state === 'rejected' ? 'art trial "' + trial.slug + '" was rejected: remake the representative and accept it before the rest' : gates.coreLoop.why };
    return { go: 'trial', why: gates.coreLoop.why + '; until then only the art trial goes ahead (its bake-offs and one representative), bulk waits' };
  }
  if (!MODEL_METHOD.test(String(method))) return { go: 'yes', why: 'not a 3D model family' };
  if (trial && trial.state === 'accepted') return { go: 'yes', why: 'art trial "' + trial.slug + '" accepted' };
  if (trial && trial.state === 'rejected') return { go: 'no', why: 'art trial "' + trial.slug + '" was rejected: remake the representative and accept it before the rest' };
  return { go: 'trial', why: trial ? 'art trial "' + trial.slug + '" is still pending' : 'no art trial covers it yet' };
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
const askedRaw = Array.isArray(A.families) ? A.families : typeof A.families === 'string' ? A.families.split(/[\s,]+/) : Array.isArray(A._) ? A._ : [];
// each family as asked is a non-null object (the typeof test) or the { name } made here; its fields are not checked
const asked = /** @type {Record<string, unknown>[]} */ (askedRaw.map((f) => (f && typeof f === 'object' ? f : { name: String(f) }))).filter((f) => slug(f.name));
const askedMinutes = int(A.minutes, 1, 240);
// the game's folder: an absolute one from args is kept as given; else the planner finds it (workflow agents start in
// the session's folder, which need not be the game's)
const gameArg = str(A.game) || str(A.root) || null;
const knownRoot = isAbsolute(gameArg) ? slashed(gameArg) : null;
const tilde = tildePath(gameArg);
if (tilde) return { root: null, families: [], relaunch: asked.map((f) => slug(f.name)), dropped: [], undecided: [], conflicts: [], waiting: [], minutes: askedMinutes || DEFAULT_MINUTES, error: 'no asset worker ran: the game folder ' + tilde + '.', orchestration: orch(), notes, next: 'Run /pixelriver:asset-fanout with { "game": "<the game\'s absolute folder>", "families": ' + JSON.stringify(asked.map((f) => slug(f.name))) + ' }.' };

phase('Plan');
const plan = await spawn(
  [
    READER_RULES,
    knownRoot ? gameLine(knownRoot) : '',
    'Read-only: plan a PixelRiver asset batch from the wiki. Change nothing; this job needs no wiki brief.',
    knownRoot ? 'root: ' + knownRoot + ' (given).' : findRoot(gameArg) + ' Then cd to it; read and run everything below there.',
    asked.length ? 'The families asked for (keep their names and anything they already say):\n' + JSON.stringify(asked, null, 2) : 'No families were named: take the asset families the current milestone still needs (`pixelriver status` names it; pixelriver/wiki/plan.md lists its tasks), at most 12.',
    'For each family read pixelriver/wiki/art/direction.md (or audio/direction.md for sound): its "## Look breakdown" entry gives the method (the Decision and Winner) and the target frames (pixelriver/wiki/art/targets/). Return:',
    '- name: the art aspect\'s name, the same string as its Look breakdown entry (### <aspect>) and its key under "aspects" in pixelriver/project.json (lower-case letters, digits and dashes); goal: what the family must look or sound like and where the game uses it;',
    '- method: the method the wiki decided (never a new one; "undecided" when the breakdown has none);',
    '- recipe, only when the aspect has one: { id, preset, variants } from "aspects".<name>."recipe" in pixelriver/project.json, else the asset recipe its Decision names (`pixelriver recipe list`; a 3D model whose Decision names object-3d or character-3d has that one; one that says made by hand has none); preset left out when none is named, variants a map of step to variant ({} when none);',
    '- files: the project-relative paths to make (or one folder, e.g. public/assets/<family>/), never under src/;',
    '- pages: the wiki pages the worker needs (its asset page under pixelriver/wiki/assets/, the direction page); targets: target-frame paths.',
    'Run `pixelriver gates --json` once and return its whole output, unchanged, as the string gates.',
    'Run `pixelriver budget --json` once: agentMinutes is budget.caps.agentMinutes. problem: anything that stops the batch (no art direction yet, an undecided method), else an empty string.',
    'Return root as an absolute path with forward slashes, and files relative to it.',
  ].filter(Boolean).join('\n'),
  { label: 'plan the families', phase: 'Plan', schema: PLAN_SCHEMA, effort: 'low' },
);
const root = knownRoot || (plan && isAbsolute(plan.root) ? slashed(plan.root) : null);
// a suggested follow-up run names the game's folder, so one started from another session's folder plans this game
const runArgs = (/** @type {string} */ fams) => '{ "families": ' + fams + ', "game": ' + JSON.stringify(root) + ' }';
// no worker starts without the game's absolute folder: one started in the session's folder would write another game's files
if (!root) {
  const names = asked.map((f) => slug(f.name));
  return { root: null, families: [], relaunch: names, dropped: [], undecided: [], conflicts: [], waiting: [], minutes: askedMinutes || DEFAULT_MINUTES, error: 'no asset worker ran: ' + (plan ? 'the planner found no game folder' + (str(plan.problem) ? ' (' + clip(plan.problem, 200) + ')' : '') : 'the planner returned nothing') + ' and no absolute game folder was given.', orchestration: orch(), notes, next: 'Run /pixelriver:asset-fanout with { "game": "<the game\'s absolute folder>", "families": ' + JSON.stringify(names) + ' }.' };
}

/** @typedef {{ name: string, unplanned?: boolean, goal: string, method: string, recipe: FamilyRecipe | { problem: string } | null, files: string[], pages: string[], targets: string[] }} Family */
/** A family as asked, with no plan: its method is the one args gave, so with none it is undecided and does not start. */
const asAsked = (/** @type {(typeof asked)[number]} */ f) => ({ name: slug(f.name), unplanned: true, goal: clip(f.goal, 600), method: clip(f.method, 200), recipe: readRecipe(f.recipe), files: list(f.files), pages: list(f.pages), targets: list(f.targets) });
/** @type {Family[]} */ let families = [];
const planFamilies = plan && plan.families;
if (plan && Array.isArray(planFamilies)) {
  families = planFamilies.map((f) => ({ name: slug(f.name), goal: clip(f.goal, 600), method: clip(f.method, 200), recipe: readRecipe(f.recipe), files: list(f.files), pages: list(f.pages), targets: list(f.targets) }));
  // families named in args are the batch: the planner fills them in, it adds none
  if (asked.length) {
    const want = asked.map((f) => slug(f.name));
    const extra = families.filter((f) => !want.includes(f.name)).map((f) => f.name);
    if (extra.length) note('the planner added families that were not asked for: ' + extra.join(', ') + ': not started');
    families = families.filter((f) => want.includes(f.name));
    const left = asked.filter((f) => !families.some((x) => x.name === slug(f.name)));
    if (left.length) note('the planner left out ' + left.map((f) => slug(f.name)).join(', ') + ': one starts only with a "method" of its own in args');
    families = families.concat(left.map(asAsked));
  }
} else {
  note('the planner returned nothing: a family starts only with a "method" of its own in args');
  families = asked.map(asAsked);
}
if (plan && str(plan.problem)) note('planner: ' + clip(plan.problem, 300));
const minutes = askedMinutes || (plan && int(plan.agentMinutes, 1, 240)) || DEFAULT_MINUTES;

// one family per agent, no family twice, and disjoint files: a path two families claim stays with the first one
/** @type {string[]} */ const seen = [];
const conflicts = [];
/** @type {{ family: string, path: string }[]} */ const owned = [];
const ready = [];
const undecided = [];
for (const f of families) {
  if (!f.name || seen.includes(f.name)) continue;
  seen.push(f.name);
  if (undecidedMethod(f.method)) {
    // the method is chosen at art-planning time, never by a worker mid-build
    undecided.push(f.name);
    if (f.unplanned) note('family "' + f.name + '": the planner gave no method for it and args give none' + (str(f.method) ? ' ("' + f.method + '")' : '') + ': not started (run it again, or pass its "method" from the Look breakdown)');
    else note('family "' + f.name + '": no method in the Look breakdown yet' + (str(f.method) ? ' ("' + f.method + '")' : '') + ': not started (settle it with pixelriver-target-art first)');
    continue;
  }
  if (f.recipe && 'problem' in f.recipe) {
    // a recipe named wrong is never dropped for improvised work: the family waits until it names one a run can take
    undecided.push(f.name);
    note('family "' + f.name + '": ' + f.recipe.problem + ': not started (name it as `pixelriver recipe list` and `pixelriver recipe show <id>` do)');
    continue;
  }
  const planned = f.files.length ? f.files : ['public/assets/' + f.name];
  const outside = planned.filter((p) => !projectPath(p));
  if (outside.length) note('family "' + f.name + '": ' + outside.join(', ') + ' left out (not a project-relative path inside the project)');
  /** @type {string[]} */ const paths = [];
  // filter(Boolean) drops every null projectPath() gives (it never gives '')
  for (const p of /** @type {string[]} */ (planned.map(projectPath).filter(Boolean))) if (!paths.some((q) => pathKey(q) === pathKey(p))) paths.push(p);
  const srcPaths = paths.filter(inSrc);
  if (srcPaths.length) note('family "' + f.name + '": ' + srcPaths.join(', ') + ' left out (src/ belongs to the root agent)');
  const clash = paths.filter((p) => !inSrc(p) && owned.some((o) => overlaps(o.path, p)));
  for (const p of clash) conflicts.push({ family: f.name, path: p, ownedBy: /** @type {{ family: string, path: string }} */ (owned.find((o) => overlaps(o.path, p))).family });
  f.files = paths.filter((p) => !inSrc(p) && !clash.includes(p));
  if (!f.files.length) {
    note('family "' + f.name + '" has no file of its own left: not started');
    continue;
  }
  for (const p of f.files) owned.push({ family: f.name, path: p });
  ready.push(f);
}
if (conflicts.length) note(conflicts.length + ' path(s) claimed by two families stay with the first: ' + conflicts.map((c) => c.path + ' (' + c.ownedBy + ', not ' + c.family + ')').join('; '));
// the gates: bulk art waits for the core-loop verdict, 3D families for an accepted art trial (one representative a run).
// args "gates" (the output of `pixelriver gates --json`) wins over the planner's copy; with neither, only families that
// spend nothing go: a gate that cannot be read holds the spend back
if (A.gates != null && !readGates(A.gates)) note('args "gates" is not the output of `pixelriver gates --json`: left out');
const gates = readGates(A.gates) || readGates(plan && plan.gates);
// the families that wait: at a gate (no worker started), or on the owner's answer to the recipe runs a worker left (runs)
/** @type {{ family: string, why: string, runs?: ReturnType<typeof waitingRuns> }[]} */ const waiting = [];
let going = ready;
if (!gates) {
  const why = 'the gates are unknown (the planner returned no readable `pixelriver gates --json`): run it in the game and pass its output as "gates"';
  going = ready.filter((f) => {
    if (noSpendMethod(String(str(f.method)))) return true;
    waiting.push({ family: f.name, why });
    return false;
  });
  if (waiting.length) note(waiting.length + ' family(ies) wait: ' + why);
} else {
  /** @type {string | null} */ let representative = null;
  going = ready.filter((f) => {
    const g = familyGo(f, gates);
    if (g.go === 'no' || (g.go === 'trial' && representative)) {
      waiting.push({ family: f.name, why: g.go === 'no' ? g.why : 'one art-trial representative per run (' + representative + ' goes first): ' + g.why });
      return false;
    }
    if (g.go === 'trial') {
      representative = f.name;
      note('family "' + f.name + '" goes as the art-trial representative (' + g.why + '): accept it on art/direction.md ## Art trial (pixelriver-target-art references/art-trial.md) before the rest');
    }
    return true;
  });
  if (waiting.length) note(waiting.length + ' family(ies) wait at a gate: ' + waiting.map((w) => w.family + ' (' + w.why + ')').join('; '));
}
const batch = going.slice(0, Math.min(MAX_FAMILIES, MAX_AGENTS - started));
const dropped = going.slice(batch.length).map((f) => f.name);
if (dropped.length) note(dropped.length + ' family(ies) over the ' + MAX_FAMILIES + '-per-run cap, for the next run: ' + dropped.join(', '));
if (!batch.length) return { root, families: [], relaunch: [], dropped, undecided, conflicts, waiting, minutes, orchestration: orch(), notes, next: waiting.length ? 'Nothing to make yet: ' + waiting[0].why + '. Then run /pixelriver:asset-fanout with ' + runArgs(JSON.stringify(waiting.map((w) => w.family))) + '.' : 'No family to make: name the families (/pixelriver:asset-fanout with ' + runArgs('[...]') + ') or settle the Look breakdown first.' };
const notesOf = (/** @type {Family} */ f) => inGame(root, '.pixelriver/notes/asset-' + f.name + '.md');
/** The recipe a family runs, or null for none (a family whose recipe is named wrong never starts). */
const recipeOf = (/** @type {Family} */ f) => (f.recipe && !('problem' in f.recipe) ? f.recipe : null);
/** A 3D model family: a 3D method or recipe (MODEL_METHOD, the gate's own test), or a method or files naming Meshy, Tripo, a 3d-gen source or .glb files. */
const is3d = (/** @type {Family} */ f) => MODEL_METHOD.test(f.method + ' ' + (recipeOf(f)?.id ?? '')) || /meshy|tripo|3d-gen|\.glb\b/i.test([f.method].concat(f.files).join(' '));
// the generated-model rules (pixelriver-services references/3d-models.md): workers load no skills, so the prompt says them
const MODEL_RULES = '3D models no recipe makes (the make step of a custom run): first read pixelriver-services references/3d-models.md (your agent definition gives its path) and copy the card\'s example request (pixelriver services show meshy, or tripo) with the game\'s face budget set at generation; no local decimation, normal resets or lossy normal maps. Keep each raw download in .pixelriver/models/<name>-raw.glb, ship it with pixelriver model optimize <raw.glb> --out <shipped.glb> (that --out under .pixelriver/ too: the custom run\'s step hands it in and the run ships it, never a copy you place in the game), and run pixelriver model check on the shipped .glb files before you report (its errors go in problems).';
// a 3D family with a recipe (object-3d, character-3d): the run fits, optimizes, checks and shoots the model itself
const RECIPE_MODEL_RULES = '3D by recipe: the run fits, optimizes and checks the model and shoots it for approval: never pixelriver http or pixelriver model optimize by hand beside it. Its Meshy, Tripo and Blender ways are candidates, not proven by a live run yet: what a run of one did that its step did not expect goes in problems. A production run waits for the aspect\'s art trial (pixelriver gates): until it is accepted, make only the representative, one --trial run.';

/** One worker's prompt: its family, the files it owns, its notes file and its box. */
function workerPrompt(/** @type {Family} */ f) {
  const recipe = recipeOf(f);
  // every file the family ships is made by a recipe run: the aspect's recipe, else one that fits, else custom (one agent
  // step, any tool), whose run recipe capture turns into the game's own recipe for the rest
  const first = recipe
    ? 'Recipe (the aspect\'s; never improvise its files with pixelriver image or pixelriver http instead): make each file with a run of it, `' + runCommand(f.name, recipe) + ' --input <name>=<value>… --trial|--production --out <result>=<path>` (`pixelriver recipe show ' + recipe.id + (recipe.preset ? ' --preset ' + recipe.preset : '') + '` lists its inputs and results; pixelriver guide asset-recipes says the rest; --trial for an art-trial representative or a first piece, --production once the gates are open).'
    : 'Every file you ship is made by a recipe run. No recipe is named for this family: first look for one that makes it by its method (`pixelriver recipe list --makes <kind>`, then `pixelriver recipe show <id>`) and run it with --aspect ' + f.name + '. None fits: make the files with the tool the method names, as drafts in one folder under .pixelriver/drafts/, each named for its part (pixelriver image or pixelriver http --out, pixelriver sprite, pixelriver fl render for music, a connected app such as Blender, your own code), and hand the folder in as one run of custom: `pixelriver recipe run custom --aspect ' + f.name + ' --name "<what>" --file file=<folder> --out "part=<folder in the game>/{item}.png" --input brief="<what>" --input kind="<kind of thing>" --input tool=<the capability that makes it> --how "<tool and what you did>"` (one --how per step, in order; one file alone: --file file=<path> --out asset=<path>; tool: a card\'s capability such as blender.mcp, fl-studio.cli or agent.code-2d, else words, which leave the licence not known). A tool that can spend (a paid API or plan credits: openai.image-gen for pixelriver image with a key, elevenlabs.sfx-gen, meshy.3d-gen-mcp) makes it a paid run: add --trial (the aspect\'s representative or a first piece) or --production (once pixelriver gates says the core loop is open; a 3D model also needs its aspect\'s art trial accepted). Where a recipe makes that kind of thing with that tool (sprite and animated-sprite paint with openai.image-gen; object-3d and character-3d make 3D models with Meshy or Tripo, and any paid 3D maker counts), the run is refused (recipe-fits): run that recipe; only when it cannot make what the method asks, add --input why="<the recipe you read and what it lacks>" (the owner reads it in the run) and name the reason in learning. Every part waits for one approval: `pixelriver recipe approve <run> --all --by agent --why "<what you checked>"` where the game\'s rule lets you. Sound and music have no shipped recipe and go this way.';
  const make = [
    first,
    'Before starting a run, check this aspect\'s open runs with `pixelriver recipe status` (an earlier worker may have left some): continue one that is open with `pixelriver recipe advance <run>`, and start a run only for a thing no open run makes.',
    'Start the runs in batches of at most 4 runs: follow each with `pixelriver recipe status <run>` and `pixelriver recipe advance <run>` (agent work: make it, then pixelriver recipe submit; a pick or an approval the game\'s rules give you: --by agent --why), and check what the batch made against the target before the next (pixelriver sheet for a contact sheet, pixelriver zoom for pixels and edges up close, pixelriver compare).',
    'Never pick or approve for the owner and never wait on a page: a run that waits on the owner (a pick, an approval, a paid call to resend) stays as it is, and no second run starts for its thing. Go on with the rest, then return status partial with each such run in runs: its id, the thing, what it waits for, and the link `pixelriver recipe status <run> --json` gives as home.url ("" when it gives none).',
    'A file a run shipped already has its provenance record and committed receipt: no pixelriver provenance add or derive for it.',
  ];
  return [
    RULES,
    '',
    gameLine(root),
    'Make one asset family for this PixelRiver game: "' + f.name + '". You own only these paths (plus your notes file and the family asset page): ' + f.files.join(', ') + '.',
    'Goal: ' + (f.goal || '(read the wiki pages below)'),
    'Method (from the Look breakdown; do not pick a new one): ' + (f.method || '(read the wiki)'),
    f.targets.length ? 'Target frames: ' + f.targets.join(', ') : '',
    'A plain result that meets the list is not finished: open each result beside the target frame, both full size, name its weakest part and improve it before you report.',
    ...make,
    'Spend only what the owner allowed: a tool that costs money or their credits runs only when `pixelriver project show` has services.paid approved or an allowance for that service with room left. An order to build is no such yes. Else make the family with what costs nothing, or return status partial and say what the paid tool would add.',
    is3d(f) ? (recipe ? RECIPE_MODEL_RULES : MODEL_RULES) : '',
    'Then write the asset page under pixelriver/wiki/assets/: a new page starts from pixelriver wiki new assets/<family>.md --type Asset --title "<Family>" --description "<one line>" (a page written from nothing has no frontmatter), then fill Files, Source, Prompt or recipe, License, Integration ("pending: the root integrates"), and run pixelriver wiki lint --rule type-missing before you report.',
    'Never edit src/, another family\'s files or a design page; a needed code change goes in problems.',
    'Notes file: ' + notesOf(f) + ' (after each batch: done, left, problems).',
    'Wiki brief: `pixelriver wiki brief ' + (f.pages.length ? f.pages.join(' ') : 'art') + ' --for assets`.',
    'Time box: ' + minutes + ' minutes.',
    'Return the family, its status, the files made, the asset page, problems, runs (each recipe run left waiting on the owner; [] when none), and one Learning line and one Wiki line (pages you changed); record a real learning with `pixelriver wiki learn`.',
  ].filter(Boolean).join('\n');
}

phase('Make');
log(batch.length + ' asset family(ies), one worker each, ' + minutes + ' min: ' + batch.map((f) => f.name).join(', '));
const made = await pipeline(batch, (f) => spawn(workerPrompt(f), { label: 'family: ' + f.name, phase: 'Make', schema: WORKER_SCHEMA, agentType: 'pixelriver:asset-worker' }));
if (denied['pixelriver:asset-worker']) {
  const names = batch.map((f) => f.name);
  return { root, families: [], relaunch: names, dropped, undecided, conflicts, waiting, minutes, error: 'no asset worker ran: your permission settings deny the plugin agent pixelriver:asset-worker (' + denied['pixelriver:asset-worker'] + ').', orchestration: orch(), notes, next: 'Allow Agent(pixelriver:asset-worker), then run /pixelriver:asset-fanout with ' + runArgs(JSON.stringify(names.concat(dropped))) + '.' };
}
const results = batch.map((f, i) => {
  const r = made[i];
  if (!r) return { name: f.name, status: 'died', files: [], assetPage: '', problems: ['the worker returned nothing (died or halted): read ' + notesOf(f) + '; it may have left recipe runs open: check the aspect\'s open runs with pixelriver recipe status before starting a run, and continue one that is open (pixelriver recipe advance <run>)'], learning: '', wiki: '', runs: waitingRuns(null) };
  const runs = waitingRuns(r.runs);
  const status = ['done', 'partial', 'failed'].includes(r.status) ? r.status : 'partial';
  // a family with runs waiting on the owner is not done, whatever its worker said
  return { name: f.name, status: runs.length && status === 'done' ? 'partial' : status, files: list(r.files).map(relPath), assetPage: clip(r.assetPage, 200), problems: list(r.problems), learning: clip(r.learning, 300), wiki: clip(r.wiki, 300), runs };
});
// a family whose recipe runs wait on the owner waits for their answer: started again, it would start (and pay for) new
// runs of the same things, so it is never relaunched; its runs go on with pixelriver recipe advance once the owner answers
const onOwner = results.filter((r) => r.runs.length);
for (const r of onOwner) waiting.push({ family: r.name, why: 'waits on the owner: ' + r.runs.map((x) => 'run ' + x.run + (x.thing ? ' (' + x.thing + ')' : '') + (x.waits ? ', ' + x.waits : '') + (x.link ? ', ' + x.link : '')).join('; '), runs: r.runs });
if (onOwner.length) note('waiting on the owner: ' + onOwner.map((r) => r.name).join(', ') + ': not relaunched (a new worker would start and pay for its runs again)');
const relaunch = results.filter((r) => r.status !== 'done' && !r.runs.length).map((r) => r.name);
if (relaunch.length) note('not done: ' + relaunch.join(', ') + ': relaunch only these (their notes files say what is left)');
const gateWaits = waiting.filter((w) => !w.runs);

return {
  root,
  families: results,
  relaunch,
  dropped,
  undecided,
  conflicts,
  waiting,
  minutes,
  orchestration: orch(),
  notes,
  next: 'In the game at ' + root + ': integrate the finished families in the game code (the root owns src/), then pixelriver services licenses and a capture.' + (onOwner.length ? ' WAITING on the owner: ' + onOwner.map((r) => r.name + ' (' + r.runs.map((x) => 'run ' + x.run + (x.waits ? ': ' + x.waits : '')).join(', ') + ')').join('; ') + ': the owner answers each (a pick or an approval in Home, at the run\'s link or the one pixelriver turn prints; a paid call to resend, in chat); hear it with pixelriver turn wait, then pixelriver recipe advance <run> for each; never start these families again for those things.' : '') + (relaunch.concat(dropped).length ? ' Next run: /pixelriver:asset-fanout with ' + runArgs(JSON.stringify(relaunch.concat(dropped))) + '.' : '') + (gateWaits.length ? ' Waiting at a gate: ' + gateWaits.map((w) => w.family).join(', ') + ' (' + gateWaits[0].why + ').' : ''),
};
