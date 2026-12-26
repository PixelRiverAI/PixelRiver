// The host profile: which agent host runs PixelRiver (Claude Code desktop or CLI, Codex, Copilot CLI / VS Code / cloud;
// Cursor and Gemini CLI are detected, and their cards say PixelRiver does not support them) and what it offers: effort,
// Ultracode, workflows, orchestration rungs, the task-list tool and how many agents PixelRiver keeps open at once. Host facts live in data cards (plugin/hosts/*.json); the user's agent adds or
// overrides cards in $PIXELRIVER_HOME/hosts/ with no PixelRiver update. Detection reads env and config files only: no network, no
// writes, never a secret value (env values are shown only for the names a card matches by value).
import { closeSync, fstatSync, openSync, readSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PLUGIN_ROOT } from './paths.mts';
import { PROJECT_FILE, findProjectRoot } from './project-root.mts';
import { pixelriverHome } from './services/home.mts';
import { codexConfigPath, codexHomeOpenLine, codexOpensHome } from './services/hostconfig.mts';
import { unconfirmedConsents } from './machine-record.mts';
import { errorCode, field, isInt, isRecord } from './guards.mts';

type Env = Record<string, string | undefined>;
type Card = ReturnType<typeof loadHostCards>['cards'] extends Map<string, infer C> ? C : never;
/** What the readers of a host's config need to know about this run. */
type Ctx = { env: Env; userHome: string; platform?: string; root?: string | null; managedSettings?: string[]; now?: Date };
type Config = ReturnType<typeof configSource>;
/**
 * A pattern whose `test` takes any value: RegExp.prototype.test converts its argument to text first (ToString), which
 * the card checks rely on for values read from JSON.
 */
type AnyValueTest = RegExp & { test(value: unknown): boolean };

const HOST_SCHEMA = 'pixelriver.host/1';
const WORKFLOW_STATES: readonly unknown[] = Object.freeze(['allowed', 'needs-opt-in', 'disabled', 'unavailable', 'unknown']);
/** Orchestration modes pixelriver/project.json `orchestration.mode` may record. */
export const ORCHESTRATION_MODES = Object.freeze(['workflow', 'subagents', 'single', 'auto']);
/** Config sources a card may name (`effort.config`, `settings`): each is a reader below. */
const CONFIG_READERS: readonly unknown[] = Object.freeze(['claude-settings', 'codex-config', 'copilot-settings']);
/** Version sources a card may name as `{ "reader": … }`. */
const VERSION_READERS: readonly unknown[] = Object.freeze(['codex-package']);
/**
 * The host's limit on agents open at once when its card names no number (PixelRiver keeps the lower of a card's limit and
 * `pixelriver budget`'s maxParallelAgents).
 */
export const DEFAULT_MAX_PARALLEL = 4;
/** What `pixelriver host setup --ultracode` merges into the game's .claude/settings.json. */
export const ULTRACODE_SETTINGS = Object.freeze({ ultracode: true, effortLevel: 'xhigh' });

const ID_RE: AnyValueTest = /^[a-z0-9][a-z0-9-]{0,62}$/;
const ENV_NAME_RE: AnyValueTest = /^[A-Za-z_][A-Za-z0-9_]{0,99}$/;
const TOOL_RE = /^[A-Za-z0-9_.:-]{1,120}$/;
const VERSION_RE = /^\d+\.\d+\.\d+/;
const EFFORT_RE = /^[a-z][a-z-]{1,15}$/;
const MAX_CARD_BYTES = 64 * 1024;
const MAX_CONFIG_BYTES = 4 * 1024 * 1024;
const CARD_KEYS = Object.freeze([
  'schema', 'id', 'name', 'family', 'familyDefault', 'priority', 'detect', 'version', 'checked', 'checkedAt', 'effort', 'settings',
  'workflows', 'taskList', 'hooks', 'rungs', 'maxParallelAgents', 'maxParallelBySize', 'optIn', 'preview', 'notes', 'unverified', 'sources',
  'supported',
]);

/**
 * A card's `supported`: false on a host PixelRiver does not support (its card is detection data only), true when the
 * card says so, null when it does not say.
 */
const supportOf = (card: object): boolean | null => {
  const v: unknown = Reflect.get(card, 'supported');
  return typeof v === 'boolean' ? v : null;
};

/** A subagent / spawn tool by its own name, on a host no card describes (the base name after any `mcp__server__`). */
const SPAWN_TOOL_RE = /^(agent|task|spawn_?agent|spawn_?subagent|subagent|run_?subagent|delegate_?to_?agent|launch_?agent)$/i;
/** A scripted fan-out (workflow) tool. */
const WORKFLOW_TOOL_RE = /^(workflow|run_?workflow|dynamic_?workflow)$/i;
/** A task-list (todo / plan) tool. */
const TASK_LIST_TOOL_RE = /^(update_plan|todo_?write|write_?todos|update_?todo|task_?create|manage_?todo_?list)$/i;

/** The profile's card when no card matches: run sequentially until the agent's tool list shows more. */
const UNKNOWN_CARD: Card = Object.freeze({
  id: 'unknown', name: 'an unrecognised host', family: 'unknown', priority: 0, detect: [], version: [], checked: null, effort: {},
  workflows: 'unknown', taskList: null, rungs: [{ id: 'sequential' }], maxParallelAgents: DEFAULT_MAX_PARALLEL, notes: [], layer: 'builtin',
});

const isStr = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';

// ------------------------------------------------------------------------------------------------ cards

function checkClause(errors: string[], at: string, c: unknown, { nested = false }: { nested?: boolean } = {}) {
  if (!isRecord(c)) return errors.push(`${at}: must be an object like { "env": "NAME" }`);
  for (const k of Object.keys(c)) {
    if (!['env', 'equals', 'match', ...(nested ? [] : ['and', 'weak', 'priority'])].includes(k)) errors.push(`${at}: unknown key "${k}"`);
  }
  if (!nested && c.priority !== undefined && !Number.isFinite(c.priority)) errors.push(`${at}.priority: must be a number`);
  if (!ENV_NAME_RE.test(c.env ?? '')) errors.push(`${at}.env: must be an environment variable name`);
  if (c.equals !== undefined && typeof c.equals !== 'string') errors.push(`${at}.equals: must be a string`);
  if (c.match !== undefined) {
    if (typeof c.match !== 'string' || c.match.length > 200) errors.push(`${at}.match: must be a regular expression of at most 200 characters`);
    else {
      try {
        new RegExp(c.match);
      } catch {
        errors.push(`${at}.match: is not a valid regular expression`);
      }
    }
  }
  if (!nested && c.weak !== undefined && !isBool(c.weak)) errors.push(`${at}.weak: must be true or false`);
  if (!nested && c.and !== undefined) {
    if (!Array.isArray(c.and)) errors.push(`${at}.and: must be a list of clauses`);
    else c.and.forEach((n, i) => checkClause(errors, `${at}.and[${i}]`, n, { nested: true }));
  }
  return undefined;
}

function checkTaskList(errors: string[], t: unknown) {
  if (t === null || (typeof t === 'string' && TOOL_RE.test(t))) return;
  if (!isRecord(t)) return void errors.push('taskList: must be null, a tool name or { "tool": … }');
  if (t.tool !== null && !(typeof t.tool === 'string' && TOOL_RE.test(t.tool))) errors.push('taskList.tool: must be a tool name or null');
  if (t.maxItems !== undefined && !(isInt(t.maxItems) && t.maxItems > 0)) errors.push('taskList.maxItems: must be a positive whole number');
  for (const k of ['since', 'optInSince']) if (t[k] !== undefined && !VERSION_RE.test(String(t[k]))) errors.push(`taskList.${k}: must be a version like 1.2.3`);
  if (t.config !== undefined && !isStr(t.config)) errors.push('taskList.config: must be a dotted config key');
  if (t.env !== undefined && !(isRecord(t.env) && Object.entries(t.env).every(([k, v]) => ENV_NAME_RE.test(k) && TOOL_RE.test(String(v))))) {
    errors.push('taskList.env: must map environment variable names to tool names');
  }
}

/**
 * Problems with a host card (an empty list when it is usable). Only the keys in CARD_KEYS are allowed, so a typo in an
 * extension card is reported instead of ignored.
 */
export function validateHostCard(card: unknown): string[] {
  const errors: string[] = [];
  if (!isRecord(card)) return ['card: must be a JSON object'];
  for (const k of Object.keys(card)) if (!CARD_KEYS.includes(k)) errors.push(`${k}: unknown key (allowed: ${CARD_KEYS.join(', ')})`);
  if (card.schema !== undefined && card.schema !== HOST_SCHEMA) errors.push(`schema: must be "${HOST_SCHEMA}"`);
  if (!ID_RE.test(card.id ?? '')) errors.push('id: must be lowercase letters, digits and hyphens');
  if (!isStr(card.name) || card.name.length > 120) errors.push('name: must be a short text');
  if (card.family !== undefined && !ID_RE.test(card.family)) errors.push('family: must be lowercase letters, digits and hyphens');
  if (card.familyDefault !== undefined && !isBool(card.familyDefault)) errors.push('familyDefault: must be true or false');
  if (card.priority !== undefined && !Number.isFinite(card.priority)) errors.push('priority: must be a number (higher is checked first)');
  if (!Array.isArray(card.detect)) errors.push('detect: must be a list of clauses like { "env": "NAME" }');
  else card.detect.forEach((c, i) => checkClause(errors, `detect[${i}]`, c));
  if (card.version !== undefined) {
    if (!Array.isArray(card.version)) errors.push('version: must be a list');
    else {
      card.version.forEach((v, i) => {
        if (isRecord(v) && v.reader !== undefined) {
          if (!VERSION_READERS.includes(v.reader)) errors.push(`version[${i}].reader: must be one of ${VERSION_READERS.join(', ')}`);
        } else checkClause(errors, `version[${i}]`, v, { nested: true });
      });
    }
  }
  if (card.checked !== undefined && card.checked !== null && !VERSION_RE.test(String(card.checked))) errors.push('checked: must be a version like 1.2.3, or null');
  if (card.effort !== undefined) {
    const e = card.effort;
    if (!isRecord(e)) errors.push('effort: must be an object');
    else {
      if (e.env !== undefined && !(Array.isArray(e.env) && e.env.every((n) => ENV_NAME_RE.test(n)))) errors.push('effort.env: must be a list of environment variable names');
      if (e.config !== undefined && !CONFIG_READERS.includes(e.config)) errors.push(`effort.config: must be one of ${CONFIG_READERS.join(', ')}`);
      if (e.measured !== undefined && !isStr(e.measured) && !(Array.isArray(e.measured) && e.measured.length > 0 && e.measured.every(isStr))) errors.push('effort.measured: must be a text or a list of texts');
      for (const k of ['measuredNote', 'change']) if (e[k] !== undefined && !isStr(e[k])) errors.push(`effort.${k}: must be a text`);
    }
  }
  if (card.settings !== undefined && !CONFIG_READERS.includes(card.settings)) errors.push(`settings: must be one of ${CONFIG_READERS.join(', ')}`);
  if (card.workflows !== undefined && !WORKFLOW_STATES.includes(card.workflows)) errors.push(`workflows: must be one of ${WORKFLOW_STATES.join(', ')}`);
  if (card.taskList !== undefined) checkTaskList(errors, card.taskList);
  if (card.hooks !== undefined && !(isRecord(card.hooks) && isStr(card.hooks.config) && isBool(card.hooks.default))) errors.push('hooks: must be { "config": "<dotted key>", "default": true|false }');
  if (card.rungs !== undefined) {
    if (!Array.isArray(card.rungs) || card.rungs.length === 0) errors.push('rungs: must be a non-empty list, strongest first');
    else {
      card.rungs.forEach((r, i) => {
        if (!isRecord(r) || !ID_RE.test(r.id ?? '')) return void errors.push(`rungs[${i}].id: must be lowercase letters, digits and hyphens`);
        if (r.tools !== undefined && !(Array.isArray(r.tools) && r.tools.every((t) => TOOL_RE.test(t)))) errors.push(`rungs[${i}].tools: must be a list of tool names`);
        if (r.optIn !== undefined && !(['user', 'none'] as readonly unknown[]).includes(r.optIn)) errors.push(`rungs[${i}].optIn: must be "user" or "none"`);
      });
    }
  }
  if (card.maxParallelAgents !== undefined && !(isInt(card.maxParallelAgents) && card.maxParallelAgents >= 1 && card.maxParallelAgents <= 64)) {
    errors.push('maxParallelAgents: must be a whole number from 1 to 64');
  }
  if (card.maxParallelBySize !== undefined && !(isRecord(card.maxParallelBySize) && Object.values(card.maxParallelBySize).every((n) => isInt(n) && n >= 1 && n <= 64))) {
    errors.push('maxParallelBySize: must map size names to whole numbers from 1 to 64');
  }
  for (const k of ['notes', 'unverified', 'sources']) if (card[k] !== undefined && !(Array.isArray(card[k]) && card[k].every(isStr))) errors.push(`${k}: must be a list of texts`);
  if (card.optIn !== undefined && !isStr(card.optIn)) errors.push('optIn: must be a text');
  if (card.preview !== undefined && !(isStr(card.preview) || (isRecord(card.preview) && isStr(card.preview.how)))) errors.push('preview: must be a sentence, or { "how": "<sentence>" }: how to show the running game in this host');
  if (typeof card === 'object' && card !== null && 'supported' in card && card.supported !== undefined && typeof card.supported !== 'boolean') {
    errors.push('supported: must be true or false (false: PixelRiver does not support this host)');
  }
  return errors;
}

/** The card with its defaults filled in (family = id, sequential only, the default parallel cap). */
function withDefaults(card: Card): Card {
  return {
    family: card.id,
    priority: 50,
    version: [],
    checked: null,
    effort: {},
    workflows: 'unknown',
    taskList: null,
    rungs: [{ id: 'sequential' }],
    maxParallelAgents: DEFAULT_MAX_PARALLEL,
    notes: [],
    ...card,
  };
}

/** A small text file (at most `max` bytes, checked on the open descriptor), without a BOM: `{ text }` or `{ error }`. Never throws. */
function readTextCapped(file: string, max: number): { text: string; error?: undefined } | { error: 'missing' | 'not a regular file' | `larger than ${number} bytes` | `could not be read (${string})`; text?: undefined } {
  let fd: number | undefined;
  try {
    fd = openSync(file, 'r');
    const st = fstatSync(fd);
    if (!st.isFile()) return { error: 'not a regular file' };
    if (st.size > max) return { error: `larger than ${max} bytes` };
    const buf = Buffer.alloc(st.size);
    let n = 0;
    while (n < st.size) {
      const got = readSync(fd, buf, n, st.size - n, n);
      if (got === 0) break;
      n += got;
    }
    const text = buf.subarray(0, n).toString('utf8');
    return { text: text.charCodeAt(0) === 0xfeff ? text.slice(1) : text };
  } catch (err) {
    return { error: errorCode(err) === 'ENOENT' || errorCode(err) === 'ENOTDIR' ? 'missing' : `could not be read (${errorCode(err) ?? 'error'})` };
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** A small JSON file: `{ value }` or `{ error }`. Never throws. */
function readJsonCapped(file: string, max: number): { value?: unknown; error?: string } {
  const read = readTextCapped(file, max);
  if (read.error) return read;
  try {
    return { value: JSON.parse(read.text) };
  } catch {
    return { error: 'not valid JSON' };
  }
}

function jsonFiles(dir: string) {
  try {
    return readdirSync(dir).filter((n) => n.endsWith('.json')).sort().map((n) => path.join(dir, n));
  } catch {
    return [];
  }
}

/**
 * The host cards: PixelRiver's own (`<plugin>/hosts/*.json`) and the user's (`$PIXELRIVER_HOME/hosts/*.json`). A user card whose id
 * matches one of PixelRiver's replaces the keys it sets; a new id adds a host (it needs at least id, name and detect). A card
 * that does not validate is skipped and listed in `errors`, so one bad extension never hides the others.
 */
export function loadHostCards({ pluginRoot = PLUGIN_ROOT, home = pixelriverHome() }: { pluginRoot?: string; home?: string } = {}): { cards: Map<string, Record<string, any>>; errors: { file: string; errors: string[] }[] } {
  // read by any id a card file gives (Map.get and has take any key)
  const cards: Map<string, Card> & ReadonlyMap<unknown, Card> = new Map<string, Card>();
  const errors: { file: string; errors: string[] }[] = [];
  for (const [layer, dir] of [['seed', path.join(pluginRoot, 'hosts')], ['user', path.join(home, 'hosts')]]) {
    for (const file of jsonFiles(dir)) {
      const read = readJsonCapped(file, MAX_CARD_BYTES);
      if (read.error) {
        errors.push({ file, errors: [read.error] });
        continue;
      }
      const raw = read.value;
      const base = layer === 'user' && isRecord(raw) && cards.get(raw.id)?.layer === 'seed' ? cards.get(raw.id) : null;
      const { layer: _l, file: _f, overrides: _o, ...seedKeys } = base ?? {};
      // base is set only when isRecord(raw) held on the line above
      const card = base ? { ...seedKeys, ...(raw as Record<string, unknown>) } : raw;
      const problems = validateHostCard(card);
      if (problems.length) {
        errors.push({ file, errors: problems });
        continue;
      }
      // no problems: validateHostCard found a record (Card's values stay any: their checks are not types)
      if (!base && cards.has((card as Card).id)) {
        errors.push({ file, errors: [`id "${(card as Card).id}" is already defined by ${cards.get((card as Card).id)!.file}`] });
        continue;
      }
      cards.set((card as Card).id, { ...withDefaults(card as Card), layer, file, ...(base ? { overrides: base.file } : {}) });
    }
  }
  return { cards, errors };
}

// ------------------------------------------------------------------------------------------------ env and detection

/** The trimmed value of an env variable (exact name, else matched case-insensitively), or ''. */
function envValue(env: Env | undefined, name: string) {
  if (!env) return '';
  let v = env[name];
  if (v === undefined) {
    const key = Object.keys(env).find((k) => k.toUpperCase() === name.toUpperCase());
    v = key === undefined ? undefined : env[key];
  }
  return typeof v === 'string' ? v.trim() : '';
}

/**
 * The Claude Code plugin option `workflows` (userConfig, exported to hooks as CLAUDE_PLUGIN_OPTION_WORKFLOWS): true or
 * false as the user set it (true/false, 1/0, yes/no and on/off are read); unset in a Claude Code plugin process
 * (CLAUDE_PLUGIN_ROOT set), the manifest's default, on; elsewhere null. Claude Code lists a defaulted option as "not set"
 * (a shell install says so too); its docs call a default the value used when the user provides nothing.
 */
export function workflowsOption(env: Record<string, string | undefined> = process.env) {
  const v = envValue(env, 'CLAUDE_PLUGIN_OPTION_WORKFLOWS').toLowerCase();
  if (/^(?:true|1|yes|on)$/.test(v)) return true;
  if (/^(?:false|0|no|off)$/.test(v)) return false;
  return v === '' && envValue(env, 'CLAUDE_PLUGIN_ROOT') ? WORKFLOWS_DEFAULT : null;
}
/** The `workflows` option's default in plugin/.claude-plugin/plugin.json. */
export const WORKFLOWS_DEFAULT = true;

/** A variable that turns something on: set, and not 0 / false / no / off. */
function truthy(value: string) {
  return value !== '' && !/^(0|false|no|off)$/i.test(value);
}

/** An env value safe to print: word characters, dots and hyphens only, at most 40 characters. */
function shown(value: unknown) {
  return String(value).replace(/[^\w.-]/g, '').slice(0, 40);
}

function clauseHolds(env: Env, c: Card) {
  const v = envValue(env, c.env);
  if (!v) return false;
  if (c.equals !== undefined && v !== c.equals) return false;
  if (c.match !== undefined && !new RegExp(c.match).test(v)) return false;
  return true;
}

function entryHolds(env: Env, entry: Card) {
  // a clause's and-list holds objects: checkClause checks each one of a loaded card (host.mts:84, 104)
  return clauseHolds(env, entry) && ((entry.and as Card[] | undefined) ?? []).every((c) => clauseHolds(env, c));
}

/** What matched, for the profile: names, plus the value for a clause that compares it. */
function describeEntry(env: Env, entry: Card) {
  return [entry, ...(entry.and ?? [])].map((c) => (c.equals !== undefined || c.match !== undefined ? `${c.env}=${shown(envValue(env, c.env))}` : c.env)).join(' + ');
}

/**
 * The card for this environment: the strong clause that holds with the highest priority (the clause's own `priority`,
 * else its card's), else the best weak clause (a marker any editor terminal carries), else none. `hint` (a card id or
 * family, as hooks pass `--host`) limits the search to that host and falls back to its family's default card.
 * `strongOnly` leaves the weak clauses out.
 */
function pickCard(cards: Map<string, Card>, env: Env, hint: string | null, { strongOnly = false }: { strongOnly?: boolean } = {}): { card: Record<string, any>; via: string; weak: boolean } | null {
  const all = [...cards.values()].sort((a, b) => a.id.localeCompare(b.id));
  const h = typeof hint === 'string' ? hint.trim().toLowerCase() : '';
  const hinted = h ? all.filter((c) => c.id === h || c.family === h) : [];
  const list = hinted.length ? hinted : all;
  for (const weak of strongOnly ? [false] : [false, true]) {
    let best: { card: Card; entry: Card; priority: number } | null = null;
    for (const card of list) {
      for (const entry of card.detect) {
        if (Boolean(entry.weak) !== weak || !entryHolds(env, entry)) continue;
        const priority = entry.priority ?? card.priority;
        if (!best || priority > best.priority) best = { card, entry, priority };
      }
    }
    if (best) return { card: best.card, via: describeEntry(env, best.entry), weak };
  }
  if (hinted.length) return { card: hinted.find((c) => c.familyDefault) ?? hinted[0], via: `--host ${shown(h)}`, weak: false };
  return null;
}

/**
 * Only the card detectHost would pick, without reading any host config (the hook dispatcher runs this on every event):
 * `{ host, family, via, weak }`, or null when no card matches. The same rule as detectHost: `hint` limits the search
 * to that card id or family; `strongOnly` ignores the weak markers (an editor terminal's TERM_PROGRAM, AI_AGENT).
 */
export function detectHostCard({ env = process.env, hint = null, home, cards, strongOnly = false }: {
  env?: Record<string, string | undefined>; hint?: string | null; home?: string; cards?: Map<string, any> | any[];
  strongOnly?: boolean;
} = {}): { host: string; family: string; via: string; weak: boolean } | null {
  const map = cards
    ? new Map((cards instanceof Map ? [...cards.values()] : cards).map((c) => [c.id, withDefaults(c)]))
    : loadHostCards({ home: home ?? pixelriverHome(env) }).cards;
  const pick = pickCard(map, env, hint, { strongOnly });
  return pick ? { host: pick.card.id, family: pick.card.family, via: pick.via, weak: pick.weak } : null;
}

// ------------------------------------------------------------------------------------------------ versions

/**
 * -1, 0 or 1 comparing the leading major.minor.patch of two versions; null when either has none.
 */
export function compareVersions(a: string | null | undefined, b: string | null | undefined) {
  const pa = VERSION_RE.exec(String(a ?? ''))?.[0].split('.').map(Number);
  const pb = VERSION_RE.exec(String(b ?? ''))?.[0].split('.').map(Number);
  if (!pa || !pb) return null;
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  return 0;
}

/** The version in a Codex npm package root (`package.json` of @openai/codex), or null. */
function codexPackageVersion(root: string) {
  if (!root || !path.isAbsolute(root)) return null;
  const read = readJsonCapped(path.join(root, 'package.json'), MAX_CARD_BYTES);
  const v = field(read.value, 'name') === '@openai/codex' ? field(read.value, 'version') : null;
  return typeof v === 'string' && VERSION_RE.test(v) ? v : null;
}

function readVersion(card: Card, env: Env) {
  for (const src of card.version ?? []) {
    if (src.reader === 'codex-package') {
      const v = codexPackageVersion(envValue(env, 'CODEX_MANAGED_PACKAGE_ROOT'));
      if (v) return v;
      continue;
    }
    const value = envValue(env, src.env);
    if (!value) continue;
    if (src.match === undefined) {
      if (/^[\w.+-]{1,40}$/.test(value)) return value;
      continue;
    }
    const m = new RegExp(src.match).exec(value);
    if (m) return shown(m.length > 1 ? m.slice(1).filter((g) => g !== undefined).join('.') : m[0]) || null;
  }
  return null;
}

// ------------------------------------------------------------------------------------------------ config files

/**
 * The Claude Code settings files, highest precedence first: managed settings, the project's .claude/settings.local.json
 * and .claude/settings.json, then the user's settings.json ($CLAUDE_CONFIG_DIR when absolute, else ~/.claude).
 *   `managed`: the managed-settings files to read (default: the platform's documented locations)
 */
export function claudeSettingsFiles({ env = process.env, userHome = os.homedir(), root = null, platform = process.platform, managed }: { env?: Record<string, string | undefined>; userHome?: string; root?: string | null; platform?: string; managed?: string[] } = {}): { scope: 'managed' | 'local' | 'project' | 'user'; file: string; label: string }[] {
  const managedFiles = managed ?? (platform === 'win32'
    ? [path.join(envValue(env, 'ProgramFiles') || 'C:\\Program Files', 'ClaudeCode', 'managed-settings.json'), path.join(envValue(env, 'ProgramData') || 'C:\\ProgramData', 'ClaudeCode', 'managed-settings.json')]
    : platform === 'darwin' ? ['/Library/Application Support/ClaudeCode/managed-settings.json'] : ['/etc/claude-code/managed-settings.json']);
  const configDir = envValue(env, 'CLAUDE_CONFIG_DIR');
  const userDir = configDir && path.isAbsolute(configDir) ? configDir : path.join(userHome, '.claude');
  return [
    ...managedFiles.map((file) => ({ scope: 'managed' as const, file, label: 'managed settings' })),
    ...(root
      ? [
          { scope: 'local' as const, file: path.join(root, '.claude', 'settings.local.json'), label: '.claude/settings.local.json' },
          { scope: 'project' as const, file: path.join(root, '.claude', 'settings.json'), label: '.claude/settings.json' },
        ]
      : []),
    { scope: 'user' as const, file: path.join(userDir, 'settings.json'), label: configDir && path.isAbsolute(configDir) ? '$CLAUDE_CONFIG_DIR/settings.json' : '~/.claude/settings.json' },
  ];
}

/**
 * The settings files that exist and parse, highest precedence first, each with its data; `broken`: the labels of the
 * files that exist but are not valid JSON (their keys are not read, which the profile says).
 */
function readClaudeLayers(opts: Parameters<typeof claudeSettingsFiles>[0]) {
  const read = claudeSettingsFiles(opts).map((f) => {
    const r = readJsonCapped(f.file, MAX_CONFIG_BYTES);
    return { ...f, data: r.value, invalid: r.error === 'not valid JSON' };
  });
  return { layers: read.filter((f) => isRecord(f.data)), broken: read.filter((f) => f.invalid).map((f) => f.label) };
}

/** The first layer (highest precedence) whose `key` passes `test`: `{ value, from }`, or null. */
function firstSetting(layers: Array<{ data: Record<string, unknown>; label: string }>, key: string, test: (v: unknown) => boolean) {
  for (const l of layers) if (test(l.data[key])) return { value: l.data[key], from: l.label };
  return null;
}

const BARE = /^[A-Za-z0-9_-]+$/;

/** One TOML key path (`a.b."c d"`) to its segments joined by dots, or null when it is not a simple key. */
function tomlKey(text: string) {
  const parts: string[] = [];
  for (const seg of text.split(/\s*\.\s*(?=(?:[^"']|"[^"]*"|'[^']*')*$)/)) {
    const s = seg.trim();
    if (BARE.test(s)) parts.push(s);
    else if (/^"[^"\\]*"$/.test(s) || /^'[^']*'$/.test(s)) parts.push(s.slice(1, -1));
    else return null;
  }
  return parts.length ? parts.join('.') : null;
}

/** A TOML scalar (string, boolean, number), or undefined for anything else. */
function tomlScalar(text: string) {
  const t = text.trim();
  let m;
  // a quoted string first: a " #" inside it is text, not a comment
  if ((m = /^"((?:[^"\\]|\\.)*)"\s*(?:#.*)?$/.exec(t))) return m[1].replace(/\\(["\\])/g, '$1');
  if ((m = /^'([^']*)'\s*(?:#.*)?$/.exec(t))) return m[1];
  const v = t.replace(/\s*#.*$/, '').trim();
  if (v === 'true' || v === 'false') return v === 'true';
  if (/^[+-]?\d+(\.\d+)?$/.test(v)) return Number(v);
  return undefined;
}

/** Opening minus closing brackets and braces on a TOML line, outside quoted strings and comments. */
function bracketDepth(line: string) {
  const bare = line.replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, '""').replace(/#.*$/, '');
  return (bare.match(/[[{]/g) ?? []).length - (bare.match(/[\]}]/g) ?? []).length;
}

/**
 * The simple scalar keys of a TOML text, by dotted path (`features.hooks`, `tools.update_plan.enabled`,
 * `model_reasoning_effort`). A line scan, not a TOML parser: arrays, inline tables, multi-line strings and arrays of
 * tables are skipped (their contents are never taken for keys). Never throws.
 */
export function tomlScalars(text: string): Map<string, string | number | boolean> {
  const out = new Map<string, string | number | boolean>();
  let table: string | null = '';
  let closeWith: string | null = null; // an open multi-line string's delimiter
  let depth = 0; // an open multi-line array or inline table
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    if (closeWith) {
      if (raw.includes(closeWith)) closeWith = null;
      continue;
    }
    if (depth > 0) {
      depth += bracketDepth(raw);
      continue;
    }
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('[[')) {
      table = null; // an array of tables: its keys are not read
      continue;
    }
    const header = /^\[([^[\]]+)\]\s*(?:#.*)?$/.exec(line);
    if (header) {
      table = tomlKey(header[1]);
      continue;
    }
    const eq = /^((?:[A-Za-z0-9_-]+|"[^"]*"|'[^']*')(?:\s*\.\s*(?:[A-Za-z0-9_-]+|"[^"]*"|'[^']*'))*)\s*=\s*(.*)$/.exec(line);
    if (!eq) continue;
    const value = eq[2];
    const triple = /^("""|''')/.exec(value)?.[1];
    if (triple) {
      if (!value.slice(3).includes(triple)) closeWith = triple;
      continue;
    }
    if (value.startsWith('[') || value.startsWith('{')) {
      depth = bracketDepth(value);
      continue;
    }
    const key = tomlKey(eq[1]);
    const scalar = tomlScalar(value);
    if (table === null || key === null || scalar === undefined) continue;
    const full = table ? `${table}.${key}` : key;
    if (!out.has(full)) out.set(full, scalar);
  }
  return out;
}

/** Codex's config.toml as scalars (empty when missing or unreadable), with the file it came from. */
function readCodexConfig({ env, userHome }: Pick<Ctx, 'env' | 'userHome'>) {
  const file = codexConfigPath({ env, userHome });
  return { file, values: tomlScalars(readTextCapped(file, MAX_CONFIG_BYTES).text ?? '') };
}

/**
 * Copilot CLI's user settings files that parse ($COPILOT_HOME when absolute, else ~/.copilot): settings.json first
 * (Copilot moves settings there from config.json), then config.json (not yet migrated). A key is read from the first
 * file that sets it, so a settings.json holding only other keys never hides config.json.
 */
function readCopilotSettings({ env, userHome }: Pick<Ctx, 'env' | 'userHome'>) {
  const dir = envValue(env, 'COPILOT_HOME');
  const home = dir && path.isAbsolute(dir) ? dir : path.join(userHome, '.copilot');
  return ['settings.json', 'config.json']
    .map((name) => ({ file: path.join(home, name), label: `${dir && path.isAbsolute(dir) ? '$COPILOT_HOME' : '~/.copilot'}/${name}`, data: readJsonCapped(path.join(home, name), MAX_CONFIG_BYTES).value }))
    .filter((f) => isRecord(f.data));
}

/** A dotted key in a JSON object (`a.b.c`), or undefined. */
function dotted(obj: unknown, key: string) {
  return key.split('.').reduce((o: unknown, k) => (isRecord(o) ? o[k] : undefined), obj);
}

/**
 * The card's config source, read once on first use: `get(key)` returns `{ value, from }` or null (a Claude key from the
 * highest-precedence settings file that sets it); `layers()` the Claude settings files read; `codexFile()` the
 * config.toml path.
 * @param reader one of CONFIG_READERS
 */
function configSource(reader: string | undefined, ctx: Ctx): { get: (key: string) => { value: any; from: string } | null; layers: () => any[]; broken: () => string[]; codexFile: () => string | null } {
  let cache: { layers?: ReturnType<typeof readClaudeLayers>['layers']; broken?: string[]; codex?: ReturnType<typeof readCodexConfig>; copilot?: ReturnType<typeof readCopilotSettings> } | undefined;
  const load = () => {
    if (cache !== undefined) return cache;
    if (reader === 'claude-settings') cache = readClaudeLayers({ env: ctx.env, userHome: ctx.userHome, root: ctx.root, platform: ctx.platform, managed: ctx.managedSettings });
    else if (reader === 'codex-config') cache = { codex: readCodexConfig(ctx) };
    else if (reader === 'copilot-settings') cache = { copilot: readCopilotSettings(ctx) };
    else cache = {};
    return cache;
  };
  return {
    get(key: string) {
      const c = load();
      if (c.layers) return firstSetting(c.layers.map((l) => ({ ...l, data: { [key]: dotted(l.data, key) } })), key, (v) => v !== undefined);
      if (c.codex) return c.codex.values.has(key) ? { value: c.codex.values.get(key), from: 'config.toml' } : null;
      if (c.copilot) {
        const hit = c.copilot.find((f) => dotted(f.data, key) !== undefined);
        return hit ? { value: dotted(hit.data, key), from: hit.label } : null;
      }
      return null;
    },
    layers: () => load().layers ?? [],
    broken: () => load().broken ?? [],
    codexFile: () => load().codex?.file ?? null,
  };
}

// ------------------------------------------------------------------------------------------------ profile parts

/** The effort levels PixelRiver builds were measured at on a card (`effort.measured`: one level or a list). */
function measuredLevels(card: Card): string[] {
  const m: unknown = card.effort?.measured;
  return typeof m === 'string' ? [m] : Array.isArray(m) ? m.filter((v): v is string => typeof v === 'string') : [];
}

function readEffort(card: Card, ctx: Ctx, config: Config) {
  for (const name of card.effort?.env ?? []) {
    const v = envValue(ctx.env, name).toLowerCase();
    if (EFFORT_RE.test(v)) return { effort: v, effortSource: /** @type {const} */ ('env'), effortFrom: name };
  }
  const reader = card.effort?.config;
  if (!reader) return { effort: null, effortSource: null, effortFrom: null };
  const src = reader === card.settings ? config : configSource(reader, ctx);
  const isEffort = (v: unknown) => typeof v === 'string' && EFFORT_RE.test(v.trim().toLowerCase());
  const keys = reader === 'codex-config' ? codexEffortKeys(src) : ['effortLevel'];
  for (const key of keys) {
    const hit = src.get(key);
    if (hit && isEffort(hit.value)) return { effort: hit.value.trim().toLowerCase(), effortSource: /** @type {const} */ ('config'), effortFrom: hit.from };
  }
  return { effort: null, effortSource: null, effortFrom: null };
}

/** Codex's effort keys, the active profile's first (`profile = "x"` → `profiles.x.model_reasoning_effort`). */
function codexEffortKeys(src: Config) {
  const profile = src.get('profile')?.value;
  return [...(typeof profile === 'string' && BARE.test(profile) ? [`profiles.${profile}.model_reasoning_effort`] : []), 'model_reasoning_effort'];
}

/**
 * project.json `orchestration` (mode, consent, at), or null. A consent the user has not confirmed on this machine (a
 * cloned or copied project.json carries it: machine-record.mts) is no consent here: `consent` is null and
 * `notConfirmed` true.
 */
function readOrchestration(root: string | null, { env }: { env: Record<string, string | undefined> }) {
  if (!root) return null;
  const read = readJsonCapped(path.join(root, PROJECT_FILE), MAX_CONFIG_BYTES);
  const project: unknown = 'value' in read ? read.value : null;
  const o: unknown = typeof project === 'object' && project !== null && 'orchestration' in project ? project.orchestration : null;
  if (typeof o !== 'object' || o === null || Array.isArray(o)) return null;
  const field = (k: string): unknown => (k in o ? Reflect.get(o, k) : undefined);
  const [mode, consent, at] = [field('mode'), field('consent'), field('at')];
  // the confirmations live in the home `env` names, as computeProgress reads them
  const notConfirmed = unconfirmedConsents(root, project, { env }).includes('orchestration.consent');
  return {
    mode: typeof mode === 'string' && ORCHESTRATION_MODES.includes(mode) ? mode : null,
    consent: typeof consent === 'string' && consent.trim() !== '' && !notConfirmed ? consent.replace(/\s+/g, ' ').trim() : null,
    at: typeof at === 'string' && at.trim() !== '' ? at : null,
    notConfirmed,
  };
}

const pad2 = (n: number) => String(n).padStart(2, '0');

/**
 * When the user answered, in local time: "22:41" today, else "2026-10-23 22:41"; null when `at` is not a time.
 */
export function answeredAt(at: string | null, now: Date = new Date()) {
  const d = at ? new Date(at) : null;
  if (!d || Number.isNaN(d.getTime())) return null;
  const day = (x: Date) => `${x.getFullYear()}-${pad2(x.getMonth() + 1)}-${pad2(x.getDate())}`;
  const time = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  return day(d) === day(now) ? time : `${day(d)} ${time}`;
}

/**
 * Whether workflows run here, why, and what decided it (`workflowsBy`: env, settings, ultracode, consent, card): off by
 * CLAUDE_CODE_DISABLE_WORKFLOWS or a settings file, allowed by an ultracode key or the user's recorded consent, else the
 * card's state (Claude: needs opt-in).
 */
function readWorkflows(card: Card, ctx: Ctx, config: Config, ultracode: ReturnType<typeof readUltracode>, orchestration: ReturnType<typeof readOrchestration>) {
  const result = (workflows: string, workflowsBy: string, workflowsWhy: string | null, extra: { consentAt?: string | null } = {}) => ({ workflows, workflowsBy, workflowsWhy, consentAt: null, ...extra });
  if (card.settings === 'claude-settings') {
    if (truthy(envValue(ctx.env, 'CLAUDE_CODE_DISABLE_WORKFLOWS'))) return result('disabled', 'env', 'CLAUDE_CODE_DISABLE_WORKFLOWS is set');
    // each key from the highest-precedence file that sets it, as Claude Code resolves a setting
    const disable = firstSetting(config.layers(), 'disableWorkflows', isBool);
    if (disable?.value === true) return result('disabled', 'settings', `disableWorkflows: true in ${disable.from}`);
    const enable = firstSetting(config.layers(), 'enableWorkflows', isBool);
    if (enable?.value === false) return result('disabled', 'settings', `enableWorkflows: false in ${enable.from}`);
  }
  if (card.workflows === 'unavailable') return result('unavailable', 'card', `${card.name} has no workflow tool`);
  if (ultracode.ultracode === true) {
    return result('allowed', 'ultracode', `ultracode: true in ${ultracode.ultracodeFrom} (Claude Code plans workflows only when dynamic workflows are enabled for the account and the model supports xhigh effort)`);
  }
  if (orchestration?.consent && orchestration.mode !== 'single' && orchestration.mode !== 'subagents') {
    const when = answeredAt(orchestration.at, ctx.now);
    const words = orchestration.consent.length > 60 ? `${orchestration.consent.slice(0, 57)}...` : orchestration.consent;
    return result('allowed', 'consent', `the user's answer${when ? ` at ${when}` : ''}: "${words}" (pixelriver/project.json orchestration.consent)`, { consentAt: when });
  }
  if (card.workflows === 'needs-opt-in') {
    const pref = workflowsOption(ctx.env) === true ? '; the plugin option workflows is on (whether that counts as opt-in is unverified)' : '';
    const elsewhere = orchestration?.notConfirmed ? ' (pixelriver/project.json names a consent the user has not given on this machine)' : '';
    return result('needs-opt-in', 'card', `no recorded consent${elsewhere} and no Ultracode setting here: ${WORKFLOWS_BY_WORDS}${pref}`);
  }
  return result(card.workflows, 'card', null);
}

function readUltracode(card: Card, config: Config) {
  if (card.settings !== 'claude-settings') return { ultracode: null, ultracodeFrom: null };
  const hit = firstSetting(config.layers(), 'ultracode', isBool);
  return hit ? { ultracode: hit.value, ultracodeFrom: hit.from } : { ultracode: null, ultracodeFrom: null };
}

/** `[tools.update_plan] enabled = true` for the dotted key `tools.update_plan.enabled`. */
function tomlHint(key: string) {
  const i = key.lastIndexOf('.');
  return i < 0 ? `${key} = true` : `[${key.slice(0, i)}] ${key.slice(i + 1)} = true`;
}

function readTaskList(card: Card, ctx: Ctx, config: Config, version: string | null) {
  const t = card.taskList;
  if (t === null || t === undefined) return { taskList: null, taskListMax: null, taskListWhy: null };
  if (typeof t === 'string') return { taskList: t, taskListMax: null, taskListWhy: null };
  const max = t.maxItems ?? null;
  for (const [name, tool] of Object.entries(t.env ?? {})) {
    if (truthy(envValue(ctx.env, name))) return { taskList: tool, taskListMax: max, taskListWhy: `${name} is set` };
  }
  if (!t.tool) {
    const [name, tool] = Object.entries(t.env ?? {})[0] ?? [];
    return { taskList: null, taskListMax: null, taskListWhy: name ? `${tool} is off by default (${name}=1 turns it on)` : null };
  }
  // null (an unreadable version) compares as 0, as it did
  if (t.since && version && (compareVersions(version, t.since) ?? 0) < 0) return { taskList: null, taskListMax: null, taskListWhy: `${t.tool} was not seen before ${t.since}` };
  if (t.config) {
    const hit = config.get(t.config);
    if (hit?.value === true) return { taskList: t.tool, taskListMax: max, taskListWhy: `${t.config} = true in ${hit.from}` };
    // null (an unreadable version) compares as 0, as it did
    if (hit?.value === false || !t.optInSince || !version || (compareVersions(version, t.optInSince) ?? 0) >= 0) {
      return { taskList: null, taskListMax: null, taskListWhy: `${t.tool} is opt-in: ${tomlHint(t.config)} in ${hit?.from ?? 'config.toml'}` };
    }
  }
  return { taskList: t.tool, taskListMax: max, taskListWhy: null };
}

/**
 * How many agents the host allows open at once (its limit: PixelRiver keeps the lower of it and `pixelriver budget`'s
 * maxParallelAgents): the card's number, or the one Claude's workflowSizeGuideline names in a settings file, capped by
 * Codex's agents thread limit. `maxParallelPro`: while workflowSizeGuideline is unset and the card's number is
 * the medium one, the smaller number a Claude Pro plan gets (Claude Code defaults the key to medium, or small on Pro
 * plans, and the plan is not readable here); else null.
 */
function readMaxParallel(card: Card, config: Config) {
  let n = card.maxParallelAgents ?? DEFAULT_MAX_PARALLEL;
  let why = null;
  let pro = null;
  if (card.maxParallelBySize && card.settings === 'claude-settings') {
    const g = firstSetting(config.layers(), 'workflowSizeGuideline', (v: unknown) => typeof v === 'string' && Number.isInteger(card.maxParallelBySize[v]));
    const { small, medium } = card.maxParallelBySize;
    if (g) {
      n = card.maxParallelBySize[g.value as string]; // the test given to firstSetting above passes strings only
      why = `workflowSizeGuideline ${g.value} in ${g.from}`;
    } else if (n === medium && Number.isInteger(small) && small < n) {
      pro = small;
      why = `workflowSizeGuideline unset: ${n} assumes the medium default; Pro plans default to small (${small})`;
    }
  }
  if (card.settings === 'codex-config') {
    const hit = config.get('agents.max_concurrent_threads_per_session') ?? config.get('agents.max_threads');
    if (hit && Number.isInteger(hit.value) && hit.value >= 1 && hit.value < n) {
      n = hit.value;
      why = `the agents thread limit in ${hit.from}`;
    }
  }
  return { maxParallelAgents: n, maxParallelWhy: why, maxParallelPro: pro };
}

function readHostConfig(card: Card, config: Config) {
  if (!card.hooks) return null;
  const hit = config.get(card.hooks.config) ?? (card.hooks.config === 'features.hooks' ? config.get('features.codex_hooks') : null);
  const out: { hooks: { on: boolean; source: string }; file?: string | null } = { hooks: isBool(hit?.value) ? { on: hit.value, source: 'config' } : { on: card.hooks.default, source: 'default' } };
  if (card.settings === 'codex-config') out.file = config.codexFile();
  return out;
}

// ------------------------------------------------------------------------------------------------ tools and rungs

/** Tool names from a list or a comma/space separated text; null when none were given. */
export function normalizeTools(tools: unknown) {
  if (tools === null || tools === undefined || tools === false) return null;
  const list = Array.isArray(tools) ? tools : String(tools).split(/[\s,]+/);
  return [...new Set(list.map((t) => String(t).trim()).filter((t) => TOOL_RE.test(t)))].slice(0, 400);
}

/** A tool's own name: the part after `mcp__<server>__`, if any. */
const baseName = (tool: string) => tool.split('__').pop()!; // split always returns at least one element

/** The first listed tool named in `names` (case-insensitive, by base name), else the first matching `re`. */
function findTool(tools: string[], names: string[] | null | undefined, re?: RegExp) {
  const wanted = new Set((names ?? []).map((n) => n.toLowerCase()));
  return tools.find((t) => wanted.has(t.toLowerCase()) || wanted.has(baseName(t).toLowerCase())) ?? (re ? tools.find((t) => re.test(baseName(t))) : undefined) ?? null;
}

/**
 * The orchestration rung to use (the agent's own tool list first, the host's name second). With a tool list: a
 * workflow tool when workflows are allowed, else a spawn/subagent/task tool, else a workflow tool after asking (it needs
 * consent), else sequential. Without one: the card's ladder, skipping a rung that needs opt-in until workflows are
 * allowed. `orchestration.mode` single keeps it sequential; subagents never picks a workflow.
 */
export function orchestrationRung(profile: { card?: Record<string, any>; workflows?: string; mode?: string | null }, toolNames: string[] | string | null = null): { rung: string; tool: string | null; needsConsent: boolean; source: 'tools' | 'card' | 'project'; workflowTool?: string } {
  const card = profile?.card ?? UNKNOWN_CARD;
  const workflows = profile?.workflows ?? 'unknown';
  const mode = profile?.mode ?? null;
  if (mode === 'single') return { rung: 'sequential', tool: null, needsConsent: false, source: 'project' };
  const tools = normalizeTools(toolNames);
  // a card's rungs are objects: validateHostCard checks each (host.mts:165), the defaults are (host.mts:75, 196)
  const rungTools = (id: string) => (card.rungs as Card[] | undefined)?.find((r) => r.id === id)?.tools ?? [];
  if (tools) {
    const wf = mode === 'subagents' || workflows === 'disabled' ? null : findTool(tools, rungTools('workflow'), WORKFLOW_TOOL_RE);
    const sp = findTool(tools, rungTools('subagents'), SPAWN_TOOL_RE);
    if (wf && workflows === 'allowed') return { rung: 'workflow', tool: wf, needsConsent: false, source: 'tools' };
    if (sp) return { rung: 'subagents', tool: sp, needsConsent: false, source: 'tools', ...(wf ? { workflowTool: wf } : {}) };
    if (wf) return { rung: 'workflow', tool: wf, needsConsent: true, source: 'tools' };
    return { rung: 'sequential', tool: null, needsConsent: false, source: 'tools' };
  }
  for (const r of card.rungs ?? []) {
    if (r.optIn === 'user' && (workflows !== 'allowed' || mode === 'subagents')) continue;
    return { rung: r.id, tool: r.tools?.[0] ?? null, needsConsent: false, source: 'card' };
  }
  return { rung: 'sequential', tool: null, needsConsent: false, source: 'card' };
}

/**
 * The rungs on offer: the card's ladder, or (with a tool list) the ones its tools show, always ending sequential. The
 * workflow rung is left out while workflows are disabled or unavailable: no opt-in can bring it back.
 */
function rungsFor(card: Card, tools: string[] | null, workflows: string) {
  const off = workflows === 'disabled' || workflows === 'unavailable';
  // a card's rungs are objects: validateHostCard checks each (host.mts:165), the defaults are (host.mts:75, 196)
  if (!tools) return ((card.rungs as Card[] | undefined) ?? [{ id: 'sequential' }]).map((r) => r.id).filter((id) => !(off && id === 'workflow'));
  const rungTools = (id: string) => (card.rungs as Card[] | undefined)?.find((r) => r.id === id)?.tools ?? [];
  const out: string[] = [];
  if (!off && findTool(tools, rungTools('workflow'), WORKFLOW_TOOL_RE)) out.push('workflow');
  if (findTool(tools, rungTools('subagents'), SPAWN_TOOL_RE)) out.push('subagents');
  return [...out, 'sequential'];
}

// ------------------------------------------------------------------------------------------------ the profile

/**
 * The host profile. Reads env, the host card, the host's own config (Claude settings files, Codex's
 * config.toml, Copilot's settings) and pixelriver/project.json `orchestration`. Never throws on a missing or unreadable file.
 * `host` is a card id, an open set (PixelRiver's cards also include copilot-cloud, and a user card adds its own id): branch on
 * `family` (claude, codex, copilot, cursor, gemini or unknown for PixelRiver's cards; a new card's own id otherwise).
 *   `tools`: the agent's own tool names (they decide the rung and the task list); `hint`: a card id or family (a hook's
 *   --host); `home`: the PixelRiver home for extension cards; `userHome`: where ~/.claude, ~/.codex and ~/.copilot are;
 *   `managedSettings`: Claude managed-settings files to read (tests pass []); `now`: for the consent's "at 22:41".
 */
export function detectHost({ env = process.env, tools = null, cwd = process.cwd(), root, home, userHome = os.homedir(), platform = process.platform, hint = null, cards, managedSettings, now = new Date() }: {
  env?: Record<string, string | undefined>; tools?: string[] | string | null; cwd?: string; root?: string | null;
  home?: string; userHome?: string; platform?: string; hint?: string | null; cards?: Map<string, any> | any[];
  managedSettings?: string[]; now?: Date;
} = {}) {
  const loaded = cards
    ? { cards: new Map((cards instanceof Map ? [...cards.values()] : cards).map((c) => [c.id, withDefaults(c)])), errors: [] }
    : loadHostCards({ home: home ?? pixelriverHome(env) });
  const pick = pickCard(loaded.cards, env, hint);
  const card = pick?.card ?? UNKNOWN_CARD;
  const projectRoot = root === undefined ? findProjectRoot(cwd) : root;
  const ctx = { env, userHome, platform, root: projectRoot, managedSettings, now };
  const config = configSource(card.settings, ctx);
  const toolList = normalizeTools(tools);
  const version = readVersion(card, env);
  const ultracode = readUltracode(card, config);
  const orchestration = readOrchestration(projectRoot, { env });
  const task = readTaskList(card, ctx, config, version);
  const workflows = readWorkflows(card, ctx, config, ultracode, orchestration);
  if (toolList) {
    const listed = findTool(toolList, task.taskList ? [task.taskList] : [], TASK_LIST_TOOL_RE);
    Object.assign(task, listed === task.taskList ? {} : { taskList: listed, taskListMax: null, taskListWhy: listed ? 'from your tool list' : 'no task-list tool in your tool list' });
    const wf = workflows.workflows === 'unavailable' ? findTool(toolList, [], WORKFLOW_TOOL_RE) : null;
    if (wf) Object.assign(workflows, { workflows: 'unknown', workflowsBy: 'tools', workflowsWhy: `your tool list shows ${wf}, which the ${card.id} card does not describe: ask before using it` });
  }
  const h = typeof hint === 'string' ? hint.trim().toLowerCase() : '';
  const hintIgnored = h && ![...loaded.cards.values()].some((c) => c.id === h || c.family === h) ? h : null;
  const aiAgent = envValue(env, 'AI_AGENT');
  const profile = {
    host: card.id,
    name: card.name,
    family: card.family,
    via: pick?.via ?? (aiAgent ? `AI_AGENT=${shown(aiAgent)}` : null),
    weak: pick?.weak ?? false,
    version,
    checked: card.checked ?? null,
    versionStatus: versionStatus(version, card.checked),
    supported: supportOf(card),
    ...readEffort(card, ctx, config),
    measuredEffort: measuredLevels(card),
    effortNote: null,
    ...ultracode,
    ...workflows,
    mode: orchestration?.mode ?? null,
    ...task,
    rungs: rungsFor(card, toolList, workflows.workflows),
    rung: null as ReturnType<typeof orchestrationRung> | null,
    ...readMaxParallel(card, config),
    hostConfig: readHostConfig(card, config),
    tools: toolList,
    unverified: card.unverified ?? [],
    card: { ...card },
    ...(loaded.errors.length ? { cardErrors: loaded.errors } : {}),
    ...(config.broken().length ? { settingsErrors: config.broken() } : {}),
    ...(hintIgnored ? { hintIgnored: shown(hintIgnored) } : {}),
  };
  // a session at a measured level (Claude: xhigh or high) is not nudged; any other level, or an unreadable one, hears the note
  if (profile.effort && card.effort?.measuredNote && !profile.measuredEffort.includes(profile.effort)) profile.effortNote = card.effort.measuredNote;
  if (!profile.effort && card.effort?.measuredNote) profile.effortNote = card.effort.measuredNote;
  profile.rung = orchestrationRung(profile, toolList);
  return profile;
}

/** 'same' | 'newer' | 'older' than the version PixelRiver was checked on, or null. */
function versionStatus(version: string | null, checked: string | null | undefined) {
  const c = compareVersions(version, checked);
  return c === null ? null : c === 0 ? 'same' : c > 0 ? 'newer' : 'older';
}

/** "0.153.1 (PixelRiver checked 0.153.1)" / "(newer than the 0.153.1 PixelRiver checked)" / "" when unknown. */
function versionText(version: string | null, checked: string | null | undefined, status: string | null) {
  if (!version) return '';
  if (!checked || !status) return ` ${version}`;
  if (status === 'same') return ` ${version} (PixelRiver checked ${checked})`;
  return ` ${version} (${status} than the ${checked} PixelRiver checked)`;
}

/**
 * The profile as one line (`pixelriver capabilities --host`): host and version (and that PixelRiver does not support it,
 * when its card says so), effort, Ultracode (Claude), workflows, the rungs and the pick, the task-list tool, hooks (Codex)
 * and parallel agents. A field the card marks unverified ends in "?".
 */
export function profileLine(p: ReturnType<typeof detectHost>) {
  const q = (field: string) => (p.unverified?.includes(field) ? '?' : '');
  const parts: string[] = [];
  const host = p.host === 'unknown' ? `unknown${p.via ? ` (${p.via})` : ''}` : p.weak ? `${p.host}? (guessed from ${p.via})` : `${p.host}${q('detect')}`;
  const unsupported = p.supported === false ? ' (PixelRiver does not support this host)' : '';
  parts.push(`host: ${host}${versionText(p.version, p.checked, p.versionStatus)}${unsupported}`);
  const effort = p.effort ? `${p.effort} (${p.effortFrom})` : 'unknown';
  parts.push(`effort: ${effort}${p.effortNote ? `; ${p.effortNote}` : ''}`);
  if (p.card?.settings === 'claude-settings') parts.push(`ultracode: ${p.ultracode === null ? 'unknown (a session toggle shows only as the "Ultracode is on" reminder)' : `${p.ultracode} (${p.ultracodeFrom})`}`);
  parts.push(`workflows: ${p.workflows === 'needs-opt-in' ? WORKFLOWS_BY_WORDS : p.workflows}`);
  const r = p.rung;
  const pick = r ? `${r.rung}${r.tool ? ` via ${r.tool}` : ''}${r.needsConsent ? ' after the user agrees' : ''}` : 'sequential';
  const hint = !p.tools && p.host === 'unknown' ? ' (pass --tools <your tool names> to pick from your tool list)' : '';
  parts.push(`rungs: ${p.rungs.join(' > ')}${q('rungs')}; pick: ${pick}${hint}`);
  parts.push(`task list: ${p.taskList ? `${p.taskList}${q('taskList')}${p.taskListMax ? ` (${p.taskListMax} items max)` : ''}` : `none${p.taskListWhy ? ` (${p.taskListWhy})` : ''}`}`);
  if (p.hostConfig?.hooks) parts.push(`hooks: ${p.hostConfig.hooks.on ? 'on' : 'off'}${p.hostConfig.hooks.source === 'default' ? ' (default)' : ''}`);
  parts.push(`parallel agents: ${p.maxParallelAgents}${p.maxParallelPro ? ` (${p.maxParallelPro} on a Pro plan: workflowSizeGuideline is unset)` : ''}`);
  return parts.join('; ');
}

/**
 * Workflows on Claude Code while no setting and no recorded answer decides: the host's own Workflow tool asks for the
 * opt-in, and only the session sees the user's words and the "Ultracode is on" reminder, so the line gives the conclusion
 * and what brings it about.
 */
const WORKFLOWS_BY_WORDS = `allowed when the user's words ask for them or the "Ultracode is on" reminder is in your context; ordinary helpers (subagents): always allowed`;

/**
 * The effort and workflows line the session-start hook and `pixelriver status` print, for example
 * `effort medium (PixelRiver builds were measured at xhigh + Ultracode and at high); workflows: allowed by your answer at
 * 22:41`.
 */
export function effortLine(p: ReturnType<typeof detectHost>) {
  const parts = [`effort ${p.effort ?? 'unknown'}${p.effortNote ? ` (${p.effortNote})` : ''}`];
  if (p.card?.settings === 'claude-settings' && p.ultracode !== null) parts.push(`ultracode ${p.ultracode ? 'on' : 'off'} (${p.ultracodeFrom})`);
  const why: Record<string, string> = {
    consent: `allowed by your answer${p.consentAt ? ` at ${p.consentAt}` : ''}`,
    ultracode: `allowed (ultracode in ${p.ultracodeFrom})`,
  };
  const workflows = p.workflows === 'allowed'
    ? why[p.workflowsBy] ?? 'allowed'
    : p.workflows === 'disabled' ? `off (${p.workflowsWhy})` : p.workflows === 'needs-opt-in' ? WORKFLOWS_BY_WORDS : p.workflows;
  parts.push(`workflows: ${workflows}`);
  return parts.join('; ');
}

// ------------------------------------------------------------------------------------------------ Codex CLI check

/** `codex --version` without a shell (5 s at most; a timeout kills it through its own handle): "0.153.1", or null. */
async function runCodexVersion(cmd: string, args: string[], env: Env) {
  try {
    const { runProcess } = await import('./proc.mts');
    const r = await runProcess({ cmd, args: [...args, '--version'], env, timeoutMs: 5000 });
    return /^codex(?:-cli)?\s+v?(\d+\.\d+\.\d+)/m.exec(r.stdout ?? '')?.[1] ?? null;
  } catch {
    return null;
  }
}

/**
 * The installed Codex CLI for `pixelriver capabilities`: its version against the one PixelRiver was checked on, and whether
 * hooks (`features.hooks`) and the plan tool (`tools.update_plan.enabled`) are on in its config.toml. null when no
 * codex is found (CODEX_BIN, else PATH outside the project, as `pixelriver image` finds it). The version comes from the npm
 * package next to it when there is one, else from `codex --version` (only a program named codex, never one inside the
 * game folder).
 */
export async function codexCliInfo({ env = process.env, cwd = process.cwd(), lookup, userHome = os.homedir(), home, resolve, runVersion = runCodexVersion }: {
  env?: Record<string, string | undefined>; cwd?: string; lookup?: (name: string) => string | null;
  userHome?: string; home?: string; resolve?: (opts: object) => { cmd: string; args: string[] } | null;
  runVersion?: (cmd: string, args: string[], env: Env) => Promise<string | null> | string | null;
} = {}) {
  let program = null;
  try {
    const resolver = resolve ?? (await import('./image.mts')).resolveCodex;
    program = resolver({ env, cwd, ...(lookup ? { which: lookup } : {}) });
  } catch {
    program = null; // a relative CODEX_BIN or one inside the game folder: not run, not reported
  }
  if (!program) return null;
  const card = loadHostCards({ home: home ?? pixelriverHome(env) }).cards.get('codex') ?? withDefaults({ id: 'codex', name: 'Codex', detect: [] });
  const entry = program.args?.[0] ?? program.cmd;
  let version = codexPackageVersion(envValue(env, 'CODEX_MANAGED_PACKAGE_ROOT'));
  let from = version ? 'CODEX_MANAGED_PACKAGE_ROOT' : null;
  if (!version && /(^|[\\/])codex\.js$/i.test(entry)) {
    version = codexPackageVersion(path.dirname(path.dirname(entry)));
    from = version ? 'package.json' : null;
  }
  if (!version && /(^|[\\/])codex(\.exe)?$/i.test(entry)) {
    const layout = readJsonCapped(path.join(path.dirname(path.dirname(entry)), 'codex-package.json'), MAX_CARD_BYTES).value;
    const v = field(layout, 'version');
    version = typeof v === 'string' && VERSION_RE.test(v) ? v : null;
    from = version ? 'codex-package.json' : null;
    if (!version) {
      version = (await runVersion(program.cmd, program.args ?? [], env)) ?? null;
      from = version ? 'codex --version' : null;
    }
  }
  const config = configSource('codex-config', { env, userHome });
  const setting = (key: string, fallback: boolean) => {
    const hit = config.get(key);
    return isBool(hit?.value) ? { on: hit.value, source: 'config' } : { on: fallback, source: 'default' };
  };
  const optInSince = card.taskList?.optInSince;
  // null (an unreadable version) compares as 0, as it did
  const planDefault = !optInSince || !version ? false : (compareVersions(version, optInSince) ?? 0) < 0;
  const hooks = config.get('features.hooks') ? setting('features.hooks', true) : setting('features.codex_hooks', card.hooks?.default ?? true);
  return {
    version,
    versionFrom: from,
    checked: card.checked ?? null,
    versionStatus: versionStatus(version, card.checked),
    hooks,
    updatePlan: setting('tools.update_plan.enabled', planDefault),
    configFile: config.codexFile(),
    homeOpen: codexOpensHome(home ?? pixelriverHome(env), { env, userHome }),
  };
}

/**
 * The Codex line of `pixelriver capabilities`: version against the checked one, hooks and update_plan, each with the next step.
 */
export function codexCliLine(c: NonNullable<Awaited<ReturnType<typeof codexCliInfo>>>) {
  const version = c.version
    ? `${c.version}${c.versionStatus === 'same' ? ` (PixelRiver checked ${c.checked})` : c.versionStatus === 'older' ? ` (older than the ${c.checked} PixelRiver checked: codex update)` : c.versionStatus === 'newer' ? ` (newer than the ${c.checked} PixelRiver checked)` : ''}`
    : 'version unknown (codex --version)';
  const hooks = c.hooks.on
    ? `on (${c.hooks.source === 'default' ? 'Codex default; ' : ''}PixelRiver's hooks run once you trust them in /hooks)`
    : 'off (features.hooks = false in config.toml: PixelRiver\'s session hooks do not run)';
  const plan = c.updatePlan.on ? 'on' : 'off (opt in: [tools.update_plan] enabled = true in config.toml)';
  return `codex cli: ${version}; hooks: ${hooks}; update_plan: ${plan}${c.homeOpen ? `\n${codexHomeOpenLine(c.homeOpen)}` : ''}`;
}

// ------------------------------------------------------------------------------------------------ settings merge

/**
 * Merge `keys` into a JSON settings text, leaving every other key's value as it is. `text` null: a new file.
 * The indent, line endings, BOM and final newline of the old text are kept.
 */
export function mergeSettingsKeys(text: string | null, keys: Record<string, unknown>): { ok: true; output: string; changes: { key: string; from: unknown; to: unknown }[] } | { ok: false; error: string } {
  let data: Record<string, unknown> = {};
  const bom = typeof text === 'string' && text.charCodeAt(0) === 0xfeff;
  const body = typeof text === 'string' ? (bom ? text.slice(1) : text) : null;
  if (body !== null && body.trim() !== '') {
    try {
      data = JSON.parse(body);
    } catch {
      return { ok: false, error: 'is not valid JSON' };
    }
    if (!isRecord(data)) return { ok: false, error: 'does not hold a JSON object' };
  }
  const changes = Object.entries(keys)
    .filter(([k, v]) => JSON.stringify(data[k]) !== JSON.stringify(v))
    .map(([k, v]) => ({ key: k, from: data[k], to: v }));
  const indent = /^\{\r?\n([ \t]+)\S/.exec(body ?? '')?.[1] ?? '  ';
  const eol = body?.includes('\r\n') ? '\r\n' : '\n';
  const finalNewline = body === null || body.trim() === '' || /\r?\n$/.test(body);
  const json = JSON.stringify({ ...data, ...keys }, null, indent).replace(/\n/g, eol);
  return { ok: true, output: `${bom ? '\uFEFF' : ''}${json}${finalNewline ? eol : ''}`, changes };
}

/**
 * The settings files above the project's .claude/settings.json (managed settings, then .claude/settings.local.json)
 * that set one of `keys` to a different value. Claude Code reads a key from the highest-precedence file that sets it,
 * so for these keys a write to .claude/settings.json has no effect.
 * @param opts `managed`: the managed-settings files (default: the platform's)
 */
export function overridingSettings({ root, keys, env = process.env, userHome = os.homedir(), platform = process.platform, managed }: {
    root: string; keys: Record<string, unknown>; env?: Record<string, string | undefined>; userHome?: string;
    platform?: string; managed?: string[];
  }): { key: string; value: unknown; scope: 'managed' | 'local'; from: string; file: string }[] {
  const above = claudeSettingsFiles({ env, userHome, root, platform, managed })
    .filter((f): f is typeof f & { scope: 'managed' | 'local' } => f.scope === 'managed' || f.scope === 'local')
    .map((f) => ({ ...f, data: readJsonCapped(f.file, MAX_CONFIG_BYTES).value }))
    .filter((f): f is typeof f & { data: Record<string, unknown> } => isRecord(f.data));
  const out = [];
  for (const [key, want] of Object.entries(keys)) {
    const hit = above.find((l) => l.data[key] !== undefined);
    if (hit && JSON.stringify(hit.data[key]) !== JSON.stringify(want)) out.push({ key, value: hit.data[key], scope: hit.scope, from: hit.label, file: hit.file });
  }
  return out;
}
