// Bake-off agent judges: a decision, vision or audio-understanding model called through the card's
// `request` template and the broker (its model, when the card has `modelFrom`, picked from the vendor's model list),
// or a FRESH host session (`claude -p` / `codex exec`) on a blind packet in an OS temp folder. The working agent never
// judges: no code path here returns a verdict without one of those. Each judge runs twice, the second time in reverse
// order, and `combineRuns` turns the runs into a pick or a tie. A tie is no decision yet: the judge runs a third time
// in a third order (`thirdOrder`) before any tie-break. No vendor schema lives here: a card's `response` mapping says
// where the choice, the scores or the verdict text are, and its `modelFrom` where the model ids are.
// A session judge reads untrusted text (the brief, the direction, the candidates), so it is locked down: claude gets
// only its Read tool, which refuses reads outside its folder, and no MCP servers, hooks, plugins or CLAUDE.md, and
// anything that would ask is refused (a verdict given after a refused Read is not used); codex runs
// read-only without the user's config or command rules and with the image run's feature pins; both get an environment
// allowlist whose PATH holds no folder of the game (`sessionArgs`, `sessionEnv`).
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CODEX_LOCKDOWN_CONFIG, CODEX_SANDBOX_OFF, codexWindowsSandbox, trustedPath, unknownOption, windowsSandboxArgs } from '../image.mts';
import { CliError } from '../output.mts';
import { findCapability } from './cards.mts';
import { envRedactor } from './connect.mts';
import type { hostResolver } from './connect.mts';
import type { Backends } from './credentials.mts';
import type { brokerHttp } from './http.mts';
import { USABLE_STATES, untrustedRoots } from './detect.mts';
import type { Row } from './detect.mts';
import { defaultRun } from './keystore.mts';
import { errorCode, errorMessage, field, isInt, isRecord } from '../guards.mts';
import { appendSpend } from './ledger.mts';
import { pageFileType } from './pages.mts';
import { extractPath } from './recipes.mts';
import { AUDIO_KINDS } from '../aspect-names.mts';

export { AUDIO_KINDS };

/** Below this normalized margin the judge's pick is a tie. */
export const TIE_MARGIN = 0.1;
export const SESSION_TIMEOUT_MS = 10 * 60_000;
/** Largest JSON request a model judge sends (its images or audio are inlined as base64). */
export const MAX_JUDGE_BODY_BYTES = 32 * 1024 * 1024;
export const MAX_JUDGE_MEDIA_BYTES = 8 * 1024 * 1024;
export const MEDIA_PER_CANDIDATE = 4;
/** A blind packet path: `target.<ext>` or `<label>/(file|evidence)-<n>.<ext>`. */
export const PACKET_REL_RE = /^(?:target|[A-Z]\/(?:file|evidence)-\d{1,3})(?:\.[a-z0-9]{1,10})?$/;
const INVISIBLE_RE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

/** A run's normalized scores: per label, per criterion. */
type Scores = Record<string, Record<string, number>>;
type JudgeRun = { order: string[]; top: string | null; ranking: Array<string | null>; scores: Scores; reasons: Record<string, string>; durationMs?: number; by?: string };
/** One capability of a card, as findCapability returns it. */
type JudgeCapability = NonNullable<ReturnType<typeof findCapability>>['capability'];
type ModelJudge = { type: 'model'; id: string; row: Row; capability: JudgeCapability & { request: Record<string, unknown>; response: Record<string, unknown> } };
type SessionJudge = { type: 'session'; id: 'session' };
type Judge = ModelJudge | SessionJudge;
/** The judge a result names: a model (with its provider and model id) or a session (with its host). */
type JudgeId = { type: string; id: string; provider?: string; model?: string; host?: string };
type SessionProgram = { cmd: string; args?: string[] };
type JudgePacket = { target?: string | null; candidates: Record<string, { files: string[]; evidence: string[] }> };
type JudgeData = { aspect: string; brief: string; criteria: string[]; kind?: string | null; target?: unknown };
type SpendEntry = Parameters<typeof appendSpend>[1];
type Spender = (entry: SpendEntry) => void;
type Failure = Record<string, unknown>;
type BrokerResult = Awaited<ReturnType<typeof brokerHttp>>;
type JudgeCtx = {
  b: { data: JudgeData };
  review: { packet: JudgePacket };
  labels: Record<string, unknown>;
  root: string;
  kind: string | null;
  cards: Extract<Parameters<typeof findCapability>[0], { providers: unknown }>;
  home: string;
  env: Record<string, string | undefined>;
  backends: Backends | undefined;
  fetch?: typeof fetch;
  log: (line: string) => void;
  packetBase: string;
  direction: string | null;
  brokerHttp: typeof brokerHttp;
  runSession: typeof defaultRunSession;
  resolveHost: ReturnType<typeof hostResolver>;
  sessionTimeoutMs: number;
  judgeTimeoutMs?: number;
  maxBodyBytes?: number;
};
/** What a judge run gives back: who judged, what it cost, the runs, and the session hosts that failed first. */
type JudgeDone = { judge: JudgeId; estimate: { calls: number; cost: string | null }; runs: JudgeRun[]; hostFailures?: Failure[] };
type Verdict = Omit<JudgeDone, 'hostFailures'> & ReturnType<typeof combineRuns> & { rejudge?: { why: string; order: string[]; by?: string; outcome: string } };
/** What runAgentJudge gives: a verdict with every failure met on the way, or the failures alone (no verdict field set). */
type AgentResult = (Verdict & { failures: Failure[] }) | ({ judge: null; pick: null; failures: Failure[] } & { [K in Exclude<keyof Verdict, 'judge' | 'pick'>]?: undefined });

/** The environment a judge session gets: OS basics, network/CA settings and the host's OWN login, nothing else. */
const SESSION_ENV = Object.freeze([
  'PATH', 'PATHEXT', 'SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR', 'COMSPEC', 'HOME', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA',
  'TEMP', 'TMP', 'TMPDIR', 'USER', 'USERNAME', 'LOGNAME', 'LANG', 'TERM', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME', 'XDG_STATE_HOME', 'XDG_RUNTIME_DIR',
  'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'SSL_CERT_DIR',
  // Windows basics (non-secret): where programs live, and the machine
  'PROGRAMFILES', 'PROGRAMFILES(X86)', 'PROGRAMW6432', 'PROGRAMDATA', 'COMMONPROGRAMFILES', 'COMMONPROGRAMFILES(X86)', 'PROCESSOR_ARCHITECTURE',
  'NUMBER_OF_PROCESSORS', 'OS', 'COMPUTERNAME',
]);
const SESSION_HOST_ENV: Readonly<Record<string, readonly string[]>> = Object.freeze({
  // the host's own sign-in: an API key or OAuth token, or the Bedrock / Vertex credentials it runs on.
  // CLAUDE_CODE_GIT_BASH_PATH is configuration (where Git Bash is, on Windows), not a session variable
  claude: [
    'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_GIT_BASH_PATH',
    'AWS_PROFILE', 'AWS_REGION', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'AWS_BEARER_TOKEN_BEDROCK', 'CLOUD_ML_REGION', 'ANTHROPIC_VERTEX_PROJECT_ID', 'GOOGLE_APPLICATION_CREDENTIALS',
  ],
  codex: ['OPENAI_API_KEY', 'OPENAI_BASE_URL', 'CODEX_API_KEY', 'CODEX_HOME'],
});

/** A bake-off failure: `CliError(message, exit, { error: { code, fix? }, ...extra })`. */
export const bakeoffError = (message: string, code: string, fix?: string, exit = 1, extra = {}) => new CliError(message, exit, { error: { code, ...(fix ? { fix } : {}) }, ...extra });
const judgeFail = (message: string, code = 'bakeoff-judge-failed', fix?: string) => bakeoffError(message, code, fix);
/** One line of untrusted text: invisible characters become spaces, whitespace collapsed, clipped. */
export const clean = (v: unknown, max = 2000) => String(v ?? '').replace(INVISIBLE_RE, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const round = (n: number, d = 3) => Math.round(n * 10 ** d) / 10 ** d;
/** The mean of a list of numbers (0 for none). */
export const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
/** A value as a list: a list as is, nothing as none, anything else as one item. */
export const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null || v === '' ? [] : [v]);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const caseFold = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p);
const realOrNull = (p: string) => {
  try {
    return realpathSync.native(p);
  } catch {
    return null;
  }
};
/** Is `child` (resolved through links) strictly inside `parent`? Missing paths are not. */
export function inside(child: string, parent: string) {
  const [c, p] = [realOrNull(child), realOrNull(parent)];
  if (!c || !p) return false;
  const rel = path.relative(caseFold(p), caseFold(c));
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

// --------------------------------------------------------------------------------------------- templates

/**
 * Render a request template: a string that is exactly `{{x}}` becomes the value of x (any JSON); placeholders in a
 * longer string interpolate as text (lists joined with "; "); `{"$each": "<list var>", "template": …}` renders the
 * template once per item (an object item's fields, or `{{item}}`, plus `{{index}}`), spliced into an array; a template
 * that is itself an array splices all of its items per list item (`[label text, image]` for each candidate). An
 * unknown placeholder is a judge failure (the card's template is wrong).
 */
export function renderTemplate(tpl: unknown, vars: Record<string, unknown>, depth = 0): unknown {
  if (depth > 32) throw judgeFail('the request template nests too deeply');
  const lookup = (name: string) => {
    if (!Object.hasOwn(vars, name)) throw judgeFail(`the card's request template uses {{${name}}}, which PixelRiver does not provide`);
    return vars[name];
  };
  const asText = (v: unknown): string => (v === null || v === undefined ? '' : Array.isArray(v) ? v.map(asText).join('; ') : isRecord(v) ? JSON.stringify(v) : String(v));
  const isEach = (v: unknown): v is Record<string, unknown> & { $each: string } => isRecord(v) && typeof v.$each === 'string';
  const each = (spec: Record<string, unknown> & { $each: string }): unknown[] => {
    const items = lookup(spec.$each);
    if (!Array.isArray(items)) throw judgeFail(`{"$each": "${clean(spec.$each, 40)}"} needs a list`);
    const many = Array.isArray(spec.template);
    return items.flatMap((item, index) => {
      const one = renderTemplate(spec.template, { ...vars, ...(isRecord(item) ? item : { item }), index }, depth + 1);
      return many ? one : [one];
    });
  };
  if (typeof tpl === 'string') {
    const whole = /^\{\{\s*([A-Za-z]\w*)\s*\}\}$/.exec(tpl);
    if (whole) return structuredClone(lookup(whole[1]) ?? null);
    return tpl.replace(/\{\{\s*([A-Za-z]\w*)\s*\}\}/g, (_, name) => asText(lookup(name)));
  }
  if (Array.isArray(tpl)) return tpl.flatMap((item) => (isEach(item) ? each(item) : [renderTemplate(item, vars, depth + 1)]));
  if (isRecord(tpl)) return isEach(tpl) ? each(tpl) : Object.fromEntries(Object.entries(tpl).map(([k, v]) => [k, renderTemplate(v, vars, depth + 1)]));
  return tpl;
}

// ------------------------------------------------------------------------------------------------ the plan

const usable = (rows: unknown) => (Array.isArray(rows) ? rows : []).filter((r) => isRecord(r) && USABLE_STATES.includes(r.state));

/**
 * The judges to try, in order: `auto` = vision models (their verdict has a score per criterion and a reason per
 * candidate), then decision models (kind decision providing vision-check or choose: scores only), then a fresh
 * session; `model` = the models only; `session`; or one capability id. Only usable rows
 * whose capability carries `request` and `response` objects count. Audio kinds use `audio-understanding` models only:
 * a session cannot listen, so it never judges audio (an empty plan sends the review to the user).
 */
export function judgePlan({ agentJudge = 'auto', rows, cards, kind }: { agentJudge?: string; rows: unknown; cards: Parameters<typeof findCapability>[0]; kind: string | null }): Judge[] {
  const audio = (AUDIO_KINDS as readonly unknown[]).includes(kind);
  const model = (r): ModelJudge | null => {
    const cap = findCapability(cards, r.capability)?.capability;
    return cap && isRecord(cap.request) && isRecord(cap.response) ? { type: 'model', id: r.capability, row: r, capability: cap as ModelJudge['capability'] } : null; // request and response: the isRecord tests on this line
  };
  const ready = usable(rows);
  const decision = audio ? [] : (ready.filter((r) => r.kind === 'decision' && list(r.provides).some((p) => p === 'vision-check' || p === 'choose')).map(model).filter(Boolean) as ModelJudge[]); // filter(Boolean) drops the nulls
  const verdict = ready.filter((r) => r.kind === (audio ? 'audio-understanding' : 'vision')).map(model).filter(Boolean) as ModelJudge[]; // filter(Boolean) drops the nulls
  const session: SessionJudge[] = audio ? [] : [{ type: 'session', id: 'session' }];
  const fix = 'pixelriver services status --need decision,vision,audio-understanding shows what is ready; a capability needs request and response templates on its card';
  // a vision (or audio) judge answers with the structured verdict (a score per criterion and a reason per candidate),
  // so it goes first; a decision model (scores, no reasons) is next
  if (agentJudge === 'auto') return [...verdict, ...decision, ...session];
  if (agentJudge === 'session') {
    if (audio) throw bakeoffError('a fresh-session judge cannot listen to audio', 'bakeoff-judge-unavailable', 'leave --agent-judge out (the user reviews audio unless an audio-understanding service is ready)');
    return session;
  }
  if (agentJudge === 'model') {
    if (!decision.length && !verdict.length) throw bakeoffError('no model judge is ready (a decision, vision or audio-understanding capability with a request template)', 'bakeoff-judge-unavailable', fix);
    return [...verdict, ...decision];
  }
  const one = ready.filter((r) => r.capability === agentJudge).map(model).find(Boolean);
  if (!one) throw bakeoffError(`"${clean(agentJudge, 80)}" is not a ready capability with a judge request template`, 'bakeoff-judge-unavailable', fix);
  // an audio judge hears sound only, and a decision or vision judge sees images only
  if ((one.row.kind === 'audio-understanding') !== audio) {
    throw bakeoffError(`${one.id} is a ${one.row.kind} judge and cannot judge ${audio ? 'audio' : 'images'}`, 'bakeoff-judge-unavailable', `leave --agent-judge out, or name ${audio ? 'an audio-understanding' : 'a decision or vision'} capability`);
  }
  return [one];
}

// ------------------------------------------------------------------------------------------------- models

/** A model id a judge may send (it can end up in a URL template): no slash, no space, no control character. */
const MODEL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
/** The numbers in a model id, for ordering ids that carry no date: `gemini-3.10-flash` → [3, 10]. */
const versionOf = (id: string) => (id.match(/\d+/g) ?? []).map(Number);
function byVersion(a: string, b: string) {
  const [x, y] = [versionOf(a), versionOf(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? -1) !== (y[i] ?? -1)) return (x[i] ?? -1) - (y[i] ?? -1);
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The model a judge capability's `modelFrom` picks from a vendor's model list, so no card names a model that goes
 * stale: the entries at `items` whose id (at `id`, minus a leading `stripPrefix`) matches `match`; ids that also match
 * `avoid` count only when nothing else does; then the newest by the number at `newest` (such as `created`; an entry
 * without one counts as oldest), else by the version numbers in the id. No vendor schema here: the card says where.
 * @param json the list answer
 */
export function pickListedModel(json: unknown, spec: unknown): string {
  const where = `GET ${clean(field(spec, 'list'), 160)}`;
  const fix = `check the card's modelFrom (pixelriver services show <provider>) against what ${where} lists`;
  if (!isRecord(spec) || typeof spec.match !== 'string' || !spec.match || typeof spec.items !== 'string' || typeof spec.id !== 'string') {
    throw judgeFail("the card's modelFrom needs list, items, id and match", 'bakeoff-judge-failed', fix);
  }
  let match: RegExp;
  let avoid: RegExp | null = null;
  try {
    match = new RegExp(spec.match);
    if (typeof spec.avoid === 'string' && spec.avoid) avoid = new RegExp(spec.avoid);
  } catch (err) {
    throw judgeFail(`the card's modelFrom pattern is not a valid regular expression (${clean(errorMessage(err), 120)})`, 'bakeoff-judge-failed', fix);
  }
  const items = judgePath(json, spec.items);
  if (!Array.isArray(items)) throw judgeFail(`${where} answered with no list at "${clean(spec.items, 60)}"`, 'bakeoff-judge-failed', fix);
  const prefix = typeof spec.stripPrefix === 'string' ? spec.stripPrefix : '';
  const found = items.flatMap((item) => {
    let id = judgePath(item, spec.id);
    if (typeof id !== 'string') return [];
    if (prefix && id.startsWith(prefix)) id = id.slice(prefix.length);
    // id as string: the typeof test above (slice keeps it a string)
    return MODEL_ID_RE.test(id as string) && match.test(id as string) ? [{ id, n: num(typeof spec.newest === 'string' ? judgePath(item, spec.newest) : undefined) ?? -Infinity } as { id: string; n: number }] : [];
  });
  const preferred = avoid ? found.filter((m) => !avoid.test(m.id)) : found;
  const pool = preferred.length ? preferred : found;
  if (!pool.length) throw judgeFail(`no model listed by ${where} matches ${clean(spec.match, 80)}`, 'bakeoff-judge-failed', fix);
  return pool.reduce((best, m) => (m.n > best.n || (m.n === best.n && byVersion(m.id, best.id) > 0) ? m : best)).id;
}

// ------------------------------------------------------------------------------------------------ verdicts

/** `[key=value]`: a path segment that selects an array element by one of its fields. */
const SELECT_SEGMENT_RE = /^\[([A-Za-z_][\w-]*)=([^\]]*)\]$/;

/**
 * A value in a judge's answer at a response path (`choicePath`, `scorePaths`, `textPath`). Dot segments work as in
 * recipes' `extractPath` (an object's own key, or an array index); a `[key=value]` segment, on an array, selects the
 * first object element whose own `key` holds a string, number or boolean that reads as `value` (so a card can name an
 * answer by its question name when a vendor returns answers as an ordered list: `answers.[name=winner].choice`).
 * A value cannot hold `.` or `]`. Undefined when any segment misses.
 */
export function judgePath(obj: unknown, dotPath: unknown) {
  if (typeof dotPath !== 'string' || dotPath === '') return undefined;
  let cur = obj;
  for (const seg of dotPath.split('.')) {
    const sel = SELECT_SEGMENT_RE.exec(seg);
    if (!sel) {
      cur = extractPath(cur, seg);
    } else if (Array.isArray(cur)) {
      const [, key, want] = sel;
      cur = cur.find((el) => isRecord(el) && Object.hasOwn(el, key) && ['string', 'number', 'boolean'].includes(typeof el[key]) && String(el[key]) === want);
    } else {
      cur = undefined;
    }
    if (cur === undefined) return undefined;
  }
  return cur;
}

/** A label from a judge's answer: `B`, `candidate b`, or a 0-based position. */
function toLabel(v: unknown, order: string[]) {
  if (isInt(v)) return order[v] ?? null;
  const m = typeof v === 'string' ? /^\s*(?:candidate\s+)?([A-Za-z])\s*$/i.exec(v) : null;
  const label = m ? m[1].toUpperCase() : null;
  return label && order.includes(label) ? label : null;
}

/** A score normalized to 0..1: by `levels` (a count, or the level names) when the template gives them, else 0-10. */
function normScore(v: unknown, response: Record<string, unknown> = {}) {
  const names = Array.isArray(response.levels) ? response.levels : null;
  const n = typeof v === 'number' ? v : typeof v === 'string' && names ? names.indexOf(v) : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  if (!Number.isFinite(n) || n < 0) return undefined;
  const count = names ? names.length : isInt(response.levels) ? response.levels : 0;
  const max = count > 1 ? count - 1 : typeof response.scoreMax === 'number' && response.scoreMax > 0 ? response.scoreMax : 10;
  return Math.min(1, n / max);
}

const runMean = (scores: Scores, label: string) => avg(Object.values(scores[label] ?? {}));

/** One judge run: top pick, full ranking (missing labels appended by score), normalized scores, reasons. */
function finishRun(order: string[], top: string | null, ranking: Array<string | null> | null, scores: Scores, reasons: Record<string, string>): JudgeRun {
  const ranked = [...new Set([...(top ? [top] : []), ...(ranking ?? [])])];
  const rest = order.filter((l) => !ranked.includes(l)).sort((a, b) => runMean(scores, b) - runMean(scores, a));
  const full = [...ranked, ...rest];
  return { order, top: full[0], ranking: full, scores, reasons };
}

/** The `{ ranking, scores, reasons }` JSON of a judge's text (a fenced ```json block or surrounding text tolerated). */
export function parseVerdictText(text: unknown): Record<string, unknown> | null {
  let s = String(text ?? '').trim();
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(s);
  if (fence) s = fence[1].trim();
  const [a, b] = [s.indexOf('{'), s.lastIndexOf('}')];
  if (a >= 0 && b > a) s = s.slice(a, b + 1);
  try {
    const v = JSON.parse(s);
    return isRecord(v) ? v : null;
  } catch {
    return null;
  }
}

function verdictRun(obj: unknown, order: string[], criteria: string[]) {
  if (!isRecord(obj)) throw judgeFail('the judge did not answer with the JSON verdict { ranking, scores, reasons }');
  const ranking = [...new Set(list(obj.ranking).map((x) => toLabel(x, order)).filter(Boolean))];
  const scores: Scores = {};
  const reasons: Record<string, string> = {};
  const pickKey = (o: unknown, key: string): unknown => (isRecord(o) ? (Object.hasOwn(o, key) ? o[key] : Object.entries(o).find(([k]) => k.trim().toLowerCase() === key.toLowerCase())?.[1]) : undefined);
  order.forEach((label) => {
    const s = pickKey(obj.scores, label);
    scores[label] = {};
    criteria.forEach((c, i) => {
      const n = normScore(Array.isArray(s) ? s[i] : pickKey(s, c));
      if (n !== undefined) scores[label][c] = round(n);
    });
    const why = clean(pickKey(obj.reasons, label), 500);
    if (why) reasons[label] = why;
  });
  if (!ranking.length && !order.some((l) => Object.keys(scores[l]).length)) throw judgeFail('the judge verdict has no ranking and no scores');
  const top = ranking[0] ?? [...order].sort((x, y) => runMean(scores, y) - runMean(scores, x))[0];
  return finishRun(order, top, ranking, scores, reasons);
}

function decisionRun(json: unknown, response: Record<string, unknown>, order: string[], criteria: string[]) {
  const top = toLabel(judgePath(json, response.choicePath), order);
  if (!top) throw judgeFail('the decision response names none of the labels at its choicePath');
  const scores: Scores = {};
  const paths = response.scorePaths;
  order.forEach((label, position) => {
    scores[label] = {};
    criteria.forEach((criterion, criterionIndex) => {
      const tpl = typeof paths === 'string' ? paths : isRecord(paths) ? (paths[criterion] ?? paths['*']) : undefined;
      if (typeof tpl !== 'string') return;
      let v = judgePath(json, renderTemplate(tpl, { label, criterion, criterionIndex, position }));
      if (isRecord(v)) v = Object.hasOwn(v, label) ? v[label] : undefined;
      else if (Array.isArray(v)) v = v[position];
      const n = normScore(v, response);
      if (n !== undefined) scores[label][criterion] = round(n);
    });
  });
  return finishRun(order, top, null, scores, {});
}

/**
 * The runs of one review together: both orders, plus the third run of a re-judge. The mean per label is over criteria
 * and runs (score/10). When no label has any score, a label's mean is the share of runs that picked it; otherwise a
 * label without scores counts 0 (listed in `unscored`).
 *   - `agreed`: the label more than half of the runs ranked first (both of two, two of three), else null.
 *   - A tie: no label is agreed, or mean(agreed) − the best other mean < 0.1. With three runs it is also a tie when
 *     the runs that ranked the agreed label first all showed it in the same place (`positional`: a third run in a
 *     repeated order can echo a preference for a place, not a candidate).
 *   - A `conflict` (also a tie): every run ranked X first but another label has the higher mean (margin < 0).
 *   - `firsts` (on a tie): the labels some run ranked first, by mean. A tie's `pick` (what a tie-break keeps) is the
 *     first of them: a label no run ranked first is never the pick, and in a conflict the judge's own choice stays,
 *     never overruled by its means (runAgentJudge re-judges, then asks the next judge).
 * The ranking is by mean (then by place over the runs, then by label).
 */
export function combineRuns(runs: JudgeRun[], labels: string[]) {
  const scored = runs.some((r) => labels.some((l) => Object.keys(r.scores[l] ?? {}).length));
  const means: Record<string, number> = {};
  const unscored: string[] = [];
  for (const label of labels) {
    const values = runs.flatMap((r) => Object.values(r.scores[label] ?? {}));
    if (scored && !values.length) unscored.push(label);
    means[label] = round(values.length ? avg(values) : scored ? 0 : avg(runs.map((r) => (r.top === label ? 1 : 0))));
  }
  const place = (l: string) => runs.reduce((n, r) => n + r.ranking.indexOf(l), 0);
  const ranking = [...labels].sort((a, b) => means[b] - means[a] || place(a) - place(b) || (a < b ? -1 : 1));
  const firstIn = (l: string) => runs.filter((r) => r.top === l);
  const firsts = ranking.filter((l) => firstIn(l).length > 0);
  const unanimous = runs.every((r) => r.top === runs[0].top);
  const agreed = labels.find((l) => firstIn(l).length * 2 > runs.length) ?? null;
  const shownAt = agreed ? firstIn(agreed).filter((r) => Array.isArray(r.order)).map((r) => r.order.indexOf(agreed)) : [];
  const positional = runs.length > 2 && shownAt.length > 1 && new Set(shownAt).size === 1;
  const best = agreed ?? firsts[0];
  const margin = round(means[best] - Math.max(...labels.filter((l) => l !== best).map((l) => means[l]), 0), 6);
  const tie = !agreed || positional || margin < TIE_MARGIN;
  const conflict = unanimous && margin < 0;
  const reasons = Object.fromEntries(labels.map((l): [string, string] => [l, [...new Set(runs.map((r) => r.reasons[l]).filter(Boolean))].join(' / ')]).filter(([, v]) => v));
  return {
    pick: tie ? firsts[0] : agreed, agreed, ranking, means, margin, disagree: !unanimous, tie, ...(conflict ? { conflict: true } : {}), ...(positional ? { positional: true } : {}),
    ...(tie ? { firsts } : {}), reasons, runs, ...(unscored.length ? { unscored } : {}),
  };
}

/**
 * The order of a re-judge's third run: the forward order turned by one (B, C, …, A), so a candidate neither earlier run
 * showed first is shown first. Two candidates have no third order: the forward one is used again.
 */
export function thirdOrder(forward: string[]) {
  return forward.length > 2 ? [...forward.slice(1), forward[0]] : [...forward];
}

// ------------------------------------------------------------------------------------------- what judges see

/**
 * What every judge is told: brief, criteria, the art (or audio) direction as text, the labels in this run's order, and
 * the JSON to answer with. With a `packet` (a session), the candidates' files are named by paths relative to its cwd;
 * nothing here ever names a project or bake-off path. A model judge passes `sent`: the bake-off's kind (it may come
 * from the candidates) and whether a target was sent, so the target is mentioned only then.
 */
export function judgeInstructions(data: JudgeData, order: string[], packet: JudgePacket | null = null, direction: string | null = null, sent: { kind?: string | null; target?: boolean } | null = null) {
  const kind = sent?.kind ?? data.kind;
  const audio = (AUDIO_KINDS as readonly unknown[]).includes(kind);
  const lines = [
    'You are an independent judge for a blind bake-off: several sources each made the same part of a game, and you made none of them. Judge only what you are shown.',
    `Aspect: ${data.aspect}${kind ? ` (${kind})` : ''}`,
    `Brief: ${data.brief}`,
    'Criteria (score each from 0 to 10):',
    ...data.criteria.map((c) => `- ${c}`),
  ];
  if (direction) lines.push('', `The game's ${audio ? 'audio' : 'art'} direction${packet ? ' (also in direction.md here)' : ''}:`, direction, '');
  if (packet) {
    lines.push(packet.target ? `Target image: ${packet.target} (the look to match)` : 'Target image: none');
    lines.push('', 'Candidates, in this order (paths are relative to the current folder; open every file before you judge, and change nothing):');
    for (const label of order) {
      const c = packet.candidates[label];
      lines.push(`- ${label}: ${[c.files.length ? `files ${c.files.join(', ')}` : '', c.evidence.length ? `in-game screenshots ${c.evidence.join(', ')}` : ''].filter(Boolean).join('; ')}`);
    }
  } else if (audio) {
    lines.push(`Candidates, in the order their audio clips are given: ${order.join(', ')}. Each candidate's clips follow its label; listen to every clip before you judge.${sent?.target ? ' The target clip, given first, is the sound to match.' : ''}`);
  } else {
    lines.push(`Candidates, in the order their media are given: ${order.join(', ')}.${(sent ? sent.target : data.target) ? ' The target image shows the look to match.' : ''}`);
  }
  lines.push(
    '',
    'Answer with one JSON object and nothing else:',
    '{"ranking": ["<best label>", "<next>", "..."], "scores": {"<label>": {"<criterion>": <0-10>}}, "reasons": {"<label>": "<one or two sentences>"}}',
    `Use exactly the labels ${order.join(', ')} and the criteria as written above.`,
  );
  return lines.join('\n');
}

/**
 * The media (never paths or URLs) a model judge gets, per blind label: up to 4 images (evidence first) or, for audio
 * kinds, up to 4 audio clips, each up to 8 MB and, when the capability lists `accepts` (MIME types), of those types
 * only. Each is `{ url, data, mimeType, format }`: a data URL, the bare base64, the MIME type and the file extension
 * (`wav`, `mp3`, `png`…), so a card's template can send whichever its vendor takes. The total is checked from the file
 * sizes before anything is read.
 */
function mediaFor(base: string, packet: JudgePacket, audio: boolean, judge: ModelJudge, cap = MAX_JUDGE_BODY_BYTES) {
  const accepts = Array.isArray(judge.capability.accepts) ? judge.capability.accepts.filter((t) => typeof t === 'string').map((t) => t.toLowerCase()) : null;
  const fits = (rel: string) => {
    const t = PACKET_REL_RE.test(rel) ? pageFileType(rel) : null;
    return Boolean(t) && (audio ? t!.media === 'audio' : t!.raster === true) && (!accepts || accepts.includes(t!.type)); // t!: Boolean(t) first on this line
  };
  const sized = (rel: string) => {
    const abs = path.join(base, rel);
    const size = inside(abs, base) ? statSync(abs).size : Infinity;
    return size <= MAX_JUDGE_MEDIA_BYTES ? { abs, size } : null;
  };
  const picks: Record<string, Array<NonNullable<ReturnType<typeof sized>>>> = {};
  for (const [label, c] of Object.entries(packet.candidates)) {
    picks[label] = ([...c.evidence, ...c.files].filter(fits).map(sized).filter(Boolean) as Array<NonNullable<ReturnType<typeof sized>>>).slice(0, MEDIA_PER_CANDIDATE); // filter(Boolean) drops the nulls
    if (picks[label].length) continue;
    if (audio) {
      throw judgeFail(
        `candidate ${label} has no audio clip this judge takes (${accepts ? accepts.join(', ') : 'WAV, MP3 or OGG'}; up to 8 MB)`,
        'bakeoff-judge-failed',
        `convert its clips to a type ${judge.id} takes (for example ffmpeg -i clip.ogg clip.wav) and add the candidate again, or let the user listen: --reviewer human`,
      );
    }
    throw judgeFail(`candidate ${label} has no ${accepts ? accepts.join(', ') : 'PNG, JPEG, WebP or GIF'} image (up to 8 MB) a model can take`);
  }
  const target = packet.target && fits(packet.target) ? sized(packet.target) : null;
  if (audio && packet.target && !target && pageFileType(packet.target)?.media === 'audio') {
    // the criteria still ask how well each candidate fits the target sound: a judge that cannot hear it must not judge
    // (an image target, such as the wiki frame a bake-off without --kind got, is not for an audio judge)
    throw judgeFail(
      `the target clip is not a type this judge takes (${accepts ? accepts.join(', ') : 'WAV, MP3 or OGG'}; up to 8 MB)`,
      'bakeoff-judge-failed',
      `start the bake-off again with a target ${judge.id} takes (pixelriver bakeoff new … --target <clip.wav>), or let the user listen: --reviewer human`,
    );
  }
  const total = [...Object.values(picks).flat(), ...(target ? [target] : [])].reduce((n, m) => n + Math.ceil(m.size / 3) * 4, 0);
  if (total > cap) throw tooLarge(judge.id, total, audio, cap);
  const load = (m: { abs: string; size: number }) => {
    const t = pageFileType(m.abs)!; // !: load takes only media that passed fits, whose pageFileType is set
    const data = readFileSync(m.abs).toString('base64');
    return { url: `data:${t.type};base64,${data}`, data, mimeType: t.type, format: t.ext.slice(1) };
  };
  return { byLabel: Object.fromEntries(Object.entries(picks).map(([l, ms]) => [l, ms.map(load)])), target: target ? load(target) : null };
}

const tooLarge = (judgeId: string, bytes: number, audio: boolean, cap: number) =>
  judgeFail(
    `the request to ${judgeId} would be about ${Math.ceil(bytes / 1024 ** 2)} MiB, over the ${Math.round((cap / 1024 ** 2) * 100) / 100} MiB cap for a model judge`,
    'bakeoff-judge-too-large',
    audio ? 'use shorter audio clips (the model gets up to 4 per candidate)' : 'give each candidate fewer or smaller in-game screenshots (the model gets up to 4 per candidate), or judge with --agent-judge session',
  );

/**
 * The claude judge's lockdown (Claude Code 2.1, checked with `claude --help` and its CLI, permissions and settings
 * docs): no hooks, plugins, skills, MCP servers or CLAUDE.md (`--safe-mode`; the login and model work as usual), the
 * user's settings only (`--setting-sources user`: nothing from the folder), no MCP server from any config
 * (`--strict-mcp-config` with no `--mcp-config`), no Chrome tools (`--no-chrome`), its file tools refuse reads outside
 * its working folder in every mode, whatever the user's allow rules say (`permissions.blockReadsOutsideWorkingDirectories`
 * through `--settings`: a `true` in any settings source applies; Claude Code 2.1.257 or later), the Read tool only
 * (`--tools Read`: it opens the images; nothing that runs commands, writes, fetches or starts agents), reading its own
 * folder allowed up front, and everything else that would ask refused (`--permission-mode dontAsk`, which also
 * overrides a user's default mode; reads inside the working folder need no approval in it).
 * What stays: folders the user's own settings add (`permissions.additionalDirectories`) count as working folders, and
 * Claude Code's own files under `~/.claude` stay readable. Not `--bare`: it drops the user's login. Not `--restricted`
 * either, though it confines the file tools the same way: it loads no user settings file at all, so a login through
 * the user's settings (an `apiKeyHelper`, or provider variables in its `env`) would not sign the judge in.
 */
const CLAUDE_JUDGE_ARGS = Object.freeze([
  '--safe-mode', '--setting-sources', 'user', '--strict-mcp-config', '--no-chrome',
  '--settings', JSON.stringify({ permissions: { blockReadsOutsideWorkingDirectories: true } }),
  '--tools', 'Read', '--allowed-tools', 'Read(./**)', '--permission-mode', 'dontAsk',
]);
/** The codex judge's `-c` pins: the image run's lockdown, and no image generation (a judge only looks). */
const CODEX_JUDGE_CONFIG = Object.freeze([...CODEX_LOCKDOWN_CONFIG, 'features.image_generation=false']);

/**
 * argv after the host program for a fresh, non-persistent, locked-down judge session (prompt on stdin). claude: print
 * mode, JSON out, CLAUDE_JUDGE_ARGS. codex: the read-only sandbox, no session files, neither the user's config.toml
 * nor any command rules (`--ignore-user-config --ignore-rules`; the login in CODEX_HOME still works), CODEX_JUDGE_CONFIG,
 * and the user's Windows sandbox mode carried over (`windowsSandbox`: elevated or unelevated, else nothing), JSONL out.
 */
export function sessionArgs(host: string, { windowsSandbox = null }: { windowsSandbox?: string | null } = {}) {
  if (host === 'claude') return ['-p', '--no-session-persistence', '--output-format', 'json', ...CLAUDE_JUDGE_ARGS];
  return [
    'exec', '--skip-git-repo-check', '--ephemeral', '--ignore-user-config', '--ignore-rules', '--sandbox', 'read-only',
    ...CODEX_JUDGE_CONFIG.flatMap((c) => ['-c', c]),
    ...windowsSandboxArgs(windowsSandbox),
    '--json', '-',
  ];
}

/**
 * The environment of a judge session: an allowlist (OS and Windows basics, `LC_*`, proxy and CA settings, and the host's own login:
 * Anthropic/Claude config for claude, OpenAI/Codex for codex), names matched case-insensitively. Never `CLAUDECODE`
 * or another Claude Code session variable (they make `claude -p` refuse to nest), never `PIXELRIVER_*`, never another
 * vendor's key. PATH (any case) keeps only absolute local folders outside `exclude` (the game and its git work trees),
 * as the Codex image run's does, so nothing the session runs can come from the game.
 */
export function sessionEnv(env: Record<string, string | undefined>, host: string, { exclude = [], platform = process.platform }: { exclude?: string[]; platform?: string } = {}) {
  const allow = new Set([...SESSION_ENV, ...(SESSION_HOST_ENV[host] ?? [])]);
  return Object.fromEntries(
    Object.entries(isRecord(env) ? env : {})
      .filter(([k, v]) => typeof v === 'string' && (allow.has(k.toUpperCase()) || /^LC_[A-Z0-9_]+$/i.test(k)))
      .map(([k, v]) => (k.toUpperCase() === 'PATH' ? [k, trustedPath(v, { exclude, platform })] : [k, v])),
  );
}

/**
 * Spawn the fresh judge session: absolute program, shell:false, prompt on stdin, killed through its handle on timeout.
 * `windowsSandbox`: the user's Codex Windows sandbox mode, carried over to a codex judge.
 */
export async function defaultRunSession({ host, prompt, cwd, program, env = {}, timeoutMs = SESSION_TIMEOUT_MS, windowsSandbox = null, run = defaultRun }: { host: string; prompt: string; cwd: string; program: SessionProgram; env?: Record<string, string | undefined>; timeoutMs?: number; windowsSandbox?: string | null; run?: typeof defaultRun }) {
  if (!program || typeof program.cmd !== 'string' || !path.isAbsolute(program.cmd)) throw judgeFail(`the ${host} program must be an absolute path`);
  return run({ cmd: program.cmd, args: [...(list(program.args) as string[]), ...sessionArgs(host, { windowsSandbox })], input: prompt, cwd, env, timeoutMs }); // as string[]: program.args is string[] or undefined (SessionProgram), which list returns as is or as []
}

/** The program name a session host goes by, in an update fix. */
const HOST_PRODUCT: Readonly<Record<string, string>> = Object.freeze({ claude: 'Claude Code', codex: 'the Codex CLI' });

/**
 * A host that stopped on an option, or an option's value, it does not know (an older Claude Code or Codex than the
 * lockdown needs: `unknownOption` reads commander's and clap's errors), as a judge failure that says to update it;
 * else null.
 */
function outdatedHost(host: string, out: { stderr: string }) {
  const m = unknownOption(out?.stderr);
  if (!m) return null;
  const what = m.value ? `accept the value PixelRiver gives ${m.option}` : `know ${m.option}`;
  return judgeFail(`${host} does not ${what}, an option PixelRiver locks its judge session down with`, 'bakeoff-judge-host-outdated', `update ${HOST_PRODUCT[host] ?? host}, then run pixelriver bakeoff review again`);
}

/**
 * A claude judge that was refused a Read (`permission_denials` in its result): it could not open a candidate (a deny
 * rule or a policy of the user's), or it tried to read outside its folder. Either way its verdict is not used, and
 * the other host judges instead.
 */
function readDenied(raw: Record<string, unknown>) {
  const denied = list(raw.permission_denials).find((d): d is Record<string, unknown> => isRecord(d) && String(d.tool_name ?? '').toLowerCase() === 'read');
  if (!denied) return null;
  // the file name only (win32 splits on / and \ on any OS)
  const file = isRecord(denied.tool_input) && typeof denied.tool_input.file_path === 'string' ? ` ${clean(path.win32.basename(denied.tool_input.file_path), 80)}` : '';
  return hostError(judgeFail(
    `claude was refused a Read${file ? ` of${file}` : ''}, so its verdict is not used (it may not have seen every candidate)`,
    'bakeoff-judge-read-denied',
    "check the user's Claude Code permission settings for a rule that denies reading images in a temp folder, or judge with codex, a model (--agent-judge model) or the user (--reviewer human)",
  ));
}

/** The answer text of a session: claude's `result` field, or codex's last agent message in its JSONL. */
export function parseSessionOutput(host: string, stdout: unknown): { text: string; usd?: number; usage?: Record<string, unknown> } {
  const text = String(stdout ?? '').trim();
  const json = (s: string): unknown => {
    try {
      return JSON.parse(s);
    } catch {
      return null;
    }
  };
  if (host === 'claude') {
    const raw = json(text) ?? json(text.split(/\r?\n/).pop() ?? '');
    if (!isRecord(raw)) throw judgeFail('claude printed no result JSON');
    if (raw.is_error) throw hostError(judgeFail(`claude reported an error: ${clean(raw.result ?? raw.subtype, 200)}`));
    const denied = readDenied(raw);
    if (denied) throw denied;
    const u: Record<string, unknown> = isRecord(raw.usage) ? raw.usage : {};
    const usage = Object.fromEntries(['input_tokens', 'output_tokens'].filter((k) => num(u[k]) !== undefined).map((k) => [k, u[k]]));
    return { text: typeof raw.result === 'string' ? raw.result : '', usd: num(raw.total_cost_usd), usage: Object.keys(usage).length ? usage : undefined };
  }
  let answer: string | null = null;
  let usage: Record<string, unknown> | undefined;
  for (const ev of text.split(/\r?\n/).map(json).filter(isRecord)) {
    const item = isRecord(ev.item) ? ev.item : null;
    if (ev.type === 'item.completed' && item && (item.type === 'agent_message' || item.type === 'assistant_message') && typeof item.text === 'string') answer = item.text;
    else if (isRecord(ev.msg) && ev.msg.type === 'agent_message' && typeof ev.msg.message === 'string') answer = ev.msg.message;
    else if (ev.type === 'turn.completed' && isRecord(ev.usage)) usage = Object.fromEntries(Object.entries(ev.usage).filter(([, v]) => num(v) !== undefined));
    else if (ev.type === 'turn.failed' || ev.type === 'error') throw hostError(judgeFail(`codex reported an error: ${clean(field(ev.error, 'message') ?? ev.message, 200)}`));
  }
  if (answer === null) throw judgeFail('codex printed no final agent message');
  return { text: answer, usage };
}

/**
 * A fresh OS temp folder (outside the project) holding only blind copies named by label (`target.png`,
 * `A/file-1.png`, …) and `direction.md`: the session's cwd. Blindness is best-effort: a read-only sandbox can still
 * read the disk, but nothing in the folder or the prompt points at the project or the bake-off.
 */
function sessionPacket(base: string, packet: JudgePacket, direction: string | null, root: string) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'pixelriver-judge-'));
  try {
    if (inside(dir, root)) throw judgeFail('the OS temp folder is inside the project, so a session judge could see the bake-off', 'bakeoff-judge-failed', 'point TEMP/TMPDIR outside the project');
    const put = (rel: string) => {
      const from = typeof rel === 'string' && PACKET_REL_RE.test(rel) ? path.join(base, rel) : null;
      if (!from || !inside(from, base)) throw judgeFail('a blind packet file is missing', 'bakeoff-files-missing', 'run pixelriver bakeoff review again');
      mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      copyFileSync(from, path.join(dir, rel));
    };
    if (packet.target) put(packet.target);
    for (const c of Object.values(packet.candidates)) [...c.files, ...c.evidence].forEach(put);
    if (direction) writeFileSync(path.join(dir, 'direction.md'), `${direction}\n`);
    return dir;
  } catch (err) {
    rmSync(dir, { recursive: true, force: true });
    throw err;
  }
}

/** Tag an error with a fact about its attempt, once (not enumerable: messages and output are unchanged). */
function tag(err: unknown, name: string, value: unknown) {
  if (err && typeof err === 'object' && field(err, name) === undefined) Object.defineProperty(err, name, { value, enumerable: false, configurable: true });
  return err;
}
/** Tag an error with the outcome of the attempt that threw it. */
const withOutcome = (err: unknown, outcome: string) => tag(err, 'judgeOutcome', outcome);
/** The host's own error (claude `is_error`, codex `turn.failed`/`error`): it did not get to judge (e.g. "Failed to authenticate"). */
const hostError = (err: unknown) => tag(err, 'hostError', true);

/** A judge failure as recorded in `review.agent.failures`. */
function failureOf(err: unknown, judge: string, extra: Failure = {}) {
  const fix = field(field(field(err, 'details'), 'error'), 'fix');
  return {
    judge,
    ...(field(err, 'judgeHost') ? { host: field(err, 'judgeHost') } : {}),
    code: field(field(field(err, 'details'), 'error'), 'code') ?? errorCode(err) ?? 'error',
    ...(field(err, 'judgeOutcome') ? { outcome: field(err, 'judgeOutcome') } : {}),
    error: clean(errorMessage(err), 300),
    ...(typeof fix === 'string' && fix ? { fix: clean(fix, 300) } : {}),
    ...extra,
  };
}

/** Session hosts in the order they are tried. */
const SESSION_HOSTS = Object.freeze(['claude', 'codex']);

/**
 * Run one judge in both orders (A..N, then reversed), or, for a re-judge, in the `orders` given (runs numbered from
 * `first` of `of`; `model` reuses the model the judge already discovered, `hosts` the session host that judged). Model
 * runs go one after the other through the broker; session runs go at once, each in its own temp packet. Every attempt
 * leaves one spend-ledger line: the broker's for a call the vendor answered (the broker says so with `spendLogged` on
 * its result or error), otherwise this module's, with `usage.outcome` (ok, timeout, error, failed, invalid) and
 * `usage.durationMs`. A call the broker refused before any request left the machine (`notSent`) is not a call: it is
 * recorded in bakeoff.json only, with outcome `refused`. Throws when any run fails; the error carries that attempt's
 * outcome (non-enumerable `judgeOutcome`).
 */
async function runJudge(judge: Judge, ctx: JudgeCtx, opts: { orders?: string[][]; first?: number; of?: number; model?: string; hosts?: readonly string[] } = {}): Promise<JudgeDone> {
  const { b, review, labels, root, log, packetBase } = ctx;
  const forward = Object.keys(labels);
  const orders = opts.orders ?? [forward, [...forward].reverse()];
  const [first, of] = [opts.first ?? 1, opts.of ?? 2];
  const rejudge = first > 1;
  const audio = (AUDIO_KINDS as readonly unknown[]).includes(ctx.kind);
  const criteria = b.data.criteria;
  const redact = envRedactor({ env: ctx.env, cards: ctx.cards }).redact;
  const spend: Spender = (entry) => {
    try {
      appendSpend(root, entry, { redact });
    } catch {
      // the ledger is bookkeeping: the verdict stands
    }
  };
  if (judge.type === 'model') {
    const cost = isRecord(judge.capability.cost) && typeof judge.capability.cost.note === 'string' ? clean(judge.capability.cost.note, 160) : null;
    const discover = isRecord(judge.capability.modelFrom) && !(typeof opts.model === 'string' && opts.model);
    const calls = `${orders.length} call${orders.length === 1 ? '' : 's'}${discover ? ' and 1 model-list GET' : ''}`;
    log(`bake-off ${b.data.aspect}: ${rejudge ? `judging once more with ${judge.id}: ${calls}` : `judging with ${judge.id}: ${calls}, 1 more call if the two orders tie`} (${cost ? `cost: ${cost}` : 'the card lists no cost'})`);
    const cardCap = judge.capability.maxRequestBytes;
    const cap = Math.min(ctx.maxBodyBytes ?? MAX_JUDGE_BODY_BYTES, typeof cardCap === 'number' && Number.isSafeInteger(cardCap) && cardCap > 0 ? cardCap : Infinity);
    // every candidate's media first: a clip or image this judge cannot take fails before any call
    const media = mediaFor(packetBase, review.packet, audio, judge, cap);
    const model = discover ? await discoverModel(judge, ctx, spend) : isRecord(judge.capability.modelFrom) ? opts.model : null;
    const { request, response } = judge.capability;
    const runs: JudgeRun[] = [];
    for (const [i, order] of orders.entries()) {
      const candidates = order.map((label, position) => {
        const m = media.byLabel[label];
        return audio ? { label, position, image: null, images: [], audio: m[0].url, clips: m } : { label, position, image: m[0].url, images: m.map((x) => x.url), audio: null, clips: [] };
      });
      // `targets` holds the target (image or clip) once, or nothing: `{"$each": "targets", …}` adds it only when there is one
      const targets = media.target ? [audio ? { ...media.target, image: null, audio: media.target.url } : { image: media.target.url }] : [];
      const vars = {
        aspect: b.data.aspect, kind: ctx.kind, brief: b.data.brief, criteria, labels: order, images: candidates.map((c) => c.image), target: media.target?.url ?? null, targets, candidates,
        direction: ctx.direction ?? '', instructions: judgeInstructions(b.data, order, null, ctx.direction, { kind: ctx.kind, target: Boolean(media.target) }), ...(model ? { model } : {}),
      };
      const url = renderTemplate(request.url, vars);
      if (typeof url !== 'string' || !url) throw judgeFail(`the card's request template for ${judge.id} has no url`);
      // as object: a record template renders to an object or a list (the isRecord test on the line below)
      const headers = isRecord(request.headers) ? Object.fromEntries(Object.entries(renderTemplate(request.headers, vars) as object).map(([k, v]) => [k, String(v)])) : undefined;
      const body = request.body === undefined ? undefined : renderTemplate(request.body, vars);
      const bodyBytes = body === undefined ? 0 : Buffer.byteLength(JSON.stringify(body) ?? '');
      if (bodyBytes > cap) throw tooLarge(judge.id, bodyBytes, audio, cap);
      const method = typeof request.method === 'string' ? request.method.toUpperCase() : 'POST';
      const purpose = `bake-off ${b.data.aspect}: judge run ${first + i} of ${of} (order ${order.join('')})`;
      const started = Date.now();
      await judgeCall(judge, ctx, { method, url, body, headers, purpose }, spend, (res) => {
        if (typeof response.choicePath === 'string') runs.push(decisionRun(res.json, response, order, criteria));
        else if (typeof response.textPath === 'string') runs.push(verdictRun(parseVerdictText(judgePath(res.json, response.textPath)), order, criteria));
        else throw judgeFail(`the card's response mapping for ${judge.id} has neither choicePath nor textPath`);
        runs.at(-1)!.durationMs = Date.now() - started; // each branch above pushed a run or threw
      });
    }
    return { judge: { type: 'model', id: judge.id, provider: judge.row.provider, ...(model ? { model } : {}) }, estimate: { calls: orders.length, cost }, runs };
  }

  return runSessionJudge(ctx, { orders, first, of, criteria, spend, redact, hosts: opts.hosts ?? SESSION_HOSTS });
}

/**
 * One call of a model judge through the broker; `read(res)` turns the answer into the judge's result (and throws
 * when it cannot). Every attempt leaves one spend-ledger line: the broker's for a call the vendor answered, otherwise
 * one written here with `usage.outcome` (ok, timeout, error, invalid); a call the broker refused before sending
 * (`notSent`) is no call (outcome `refused`, not in the ledger). A failure carries its outcome (`judgeOutcome`).
 */
async function judgeCall<T>(judge: ModelJudge, ctx: JudgeCtx, { method, url, body, headers, purpose }: { method: string; url: string; body?: unknown; headers?: Record<string, string>; purpose: string }, spend: Spender, read: (res: BrokerResult) => T): Promise<T> {
  const { b, root } = ctx;
  const started = Date.now();
  let outcome = 'error';
  let logged = false;
  try {
    const res = await ctx.brokerHttp({
      target: judge.row.provider, method, url, ...(body !== undefined ? { body } : {}), ...(headers ? { headers } : {}), capability: judge.id, purpose,
      projectRoot: root, cwd: root, cards: ctx.cards, home: ctx.home, env: ctx.env, backends: ctx.backends, ...(ctx.fetch ? { fetch: ctx.fetch } : {}), ...(ctx.judgeTimeoutMs ? { timeout: ctx.judgeTimeoutMs } : {}),
    });
    logged = res?.spendLogged === true;
    outcome = 'invalid';
    const out = read(res);
    outcome = 'ok';
    return out;
  } catch (err) {
    if (field(field(field(err, 'details'), 'error'), 'code') === 'timeout') outcome = 'timeout';
    if (field(err, 'notSent') === true) outcome = 'refused';
    logged ||= field(err, 'spendLogged') === true;
    if (field(field(field(err, 'details'), 'error'), 'code') === 'network-blocked') {
      // a sandbox (Codex) refused the connection: say how to judge anyway
      throw withOutcome(bakeoffError(clean(errorMessage(err), 300), 'network-blocked', `run pixelriver bakeoff review ${b.data.aspect} with sandbox escalation (the model judge needs the network), or judge without it: --agent-judge session or --reviewer human`), outcome);
    }
    throw withOutcome(err, outcome);
  } finally {
    // a call the vendor answered is already in the ledger (the broker wrote it); a refused one is no call at all
    // (bakeoff.json keeps it); any other attempt is written here
    if (!logged && outcome !== 'refused') {
      let pathname: string | undefined;
      try {
        pathname = new URL(url, 'https://judge.invalid').pathname;
      } catch {
        pathname = undefined;
      }
      spend({ provider: judge.row.provider, capability: judge.id, method, path: pathname, usage: { outcome, durationMs: Date.now() - started }, purpose });
    }
  }
}

/**
 * The model a judge uses, from its card's `modelFrom`: one GET of the vendor's model list through the broker (with
 * the card's key, logged like any call), then `pickListedModel`. Once per review, before the two runs.
 */
async function discoverModel(judge: ModelJudge, ctx: JudgeCtx, spend: Spender) {
  const spec = judge.capability.modelFrom;
  if (!isRecord(spec) || typeof spec.list !== 'string' || !spec.list) throw judgeFail(`the card's modelFrom for ${judge.id} has no list URL`, 'bakeoff-judge-failed', 'add modelFrom.list: the GET that lists the models (such as /v1/models)');
  const model = await judgeCall(judge, ctx, { method: 'GET', url: spec.list, purpose: `bake-off ${ctx.b.data.aspect}: judge model discovery for ${judge.id}` }, spend, (res) => pickListedModel(res?.json, spec));
  ctx.log(`bake-off ${ctx.b.data.aspect}: ${judge.id} uses the model ${model} (the newest GET ${clean(spec.list, 120)} lists for ${clean(spec.match, 60)})`);
  return model;
}

/**
 * The session judge: two fresh sessions of one host at once, each in its own OS temp packet; never this agent's own
 * context, never the project folder. claude is tried first. When it cannot start or sign in (its process fails to run,
 * it exits non-zero without a verdict, or it reports `is_error`, such as "Failed to authenticate"), codex judges
 * instead when it is installed. A timeout, or a verdict that parses but is bad, is a judge failure, never a fallback.
 * The failed host attempt is returned in `hostFailures` (on the result, or on the error when no host could judge).
 * A re-judge passes one order and the host that judged first in `hosts`. On Windows, codex without Codex's Windows
 * sandbox is not used at all (as when it is not installed): its read-only sandbox would not hold. When no host judged,
 * that is said with its fix (a `codex-windows-sandbox-missing` host failure, or the fix of `bakeoff-no-session-host`).
 */
async function runSessionJudge(ctx: JudgeCtx, { orders, first = 1, of = 2, criteria, spend, redact, hosts = SESSION_HOSTS }: { orders: string[][]; first?: number; of?: number; criteria: string[]; spend: Spender; redact: (text: string) => string; hosts?: readonly string[] }): Promise<JudgeDone> {
  const { b, log } = ctx;
  const misses: string[] = [];
  const hostFailures: Failure[] = [];
  let last: unknown = null;
  let sandboxOff = false;
  for (const host of [...new Set([...hosts, ...SESSION_HOSTS])]) {
    let program: ReturnType<JudgeCtx['resolveHost']>;
    try {
      program = ctx.resolveHost(host);
    } catch (err) {
      misses.push(clean(errorMessage(err), 160));
      continue;
    }
    let windowsSandbox: string | null = null;
    if (host === 'codex') {
      const sandbox = codexWindowsSandbox(ctx.env);
      if (sandbox.needed && !sandbox.mode) {
        misses.push(`codex: ${CODEX_SANDBOX_OFF}`);
        sandboxOff = true;
        continue;
      }
      windowsSandbox = sandbox.mode;
    }
    if (last) {
      hostFailures.push(failureOf(last, 'session', { fallback: host }));
      log(`bake-off ${b.data.aspect}: ${field(last, 'judgeHost')} could not start or sign in (${clean(errorMessage(last), 160)}); judging with ${host} instead`);
    }
    log(
      orders.length === 1
        ? `bake-off ${b.data.aspect}: judging once more with a fresh ${host} session (order ${orders[0].join('')}; cost: your ${host} usage; this can take minutes)`
        : `bake-off ${b.data.aspect}: judging with ${orders.length} fresh ${host} sessions at once, 1 more if the two orders tie (cost: your ${host} usage; this can take minutes)`,
    );
    try {
      const runs = await sessionRuns(host, program, ctx, { orders, first, of, criteria, spend, redact, windowsSandbox });
      return { judge: { type: 'session', id: 'session', host }, estimate: { calls: orders.length, cost: `${host} usage` }, runs, hostFailures };
    } catch (err) {
      tag(err, 'judgeHost', host);
      if (!field(err, 'hostFailure')) throw tag(err, 'hostFailures', hostFailures);
      last = err;
    }
  }
  if (last) {
    // codex was skipped for its sandbox: say so, with the fix that lets it judge next time
    if (sandboxOff) hostFailures.push({ judge: 'session', host: 'codex', code: 'codex-windows-sandbox-missing', error: clean(`codex did not judge: ${CODEX_SANDBOX_OFF}`, 300), fix: JUDGE_SANDBOX_FIX });
    throw tag(last, 'hostFailures', hostFailures);
  }
  throw judgeFail(`no fresh-session judge: ${misses.join('; ')}`, 'bakeoff-no-session-host', sandboxOff ? JUDGE_SANDBOX_FIX : undefined);
}

/** How to let a codex judge run on Windows. */
const JUDGE_SANDBOX_FIX = 'turn on Codex\'s Windows sandbox ([windows] sandbox = "elevated" or "unelevated" in ~/.codex/config.toml; see OpenAI\'s Codex docs for Windows) so codex can judge';

/**
 * The orders with one host, at once. Throws the first failure; it is a host failure only when every failed run was one.
 * A host that does not know a lockdown option fails as `bakeoff-judge-host-outdated` (a host failure: the next host judges).
 */
async function sessionRuns(host: string, program: SessionProgram, ctx: JudgeCtx, { orders, first, of, criteria, spend, redact, windowsSandbox = null }: { orders: string[][]; first: number; of: number; criteria: string[]; spend: Spender; redact: (text: string) => string; windowsSandbox?: string | null }): Promise<JudgeRun[]> {
  const { b, review, root, packetBase } = ctx;
  const env = sessionEnv(ctx.env, host, { exclude: untrustedRoots(root) });
  const runOne = async (order: string[], i: number) => {
    const purpose = `bake-off ${b.data.aspect}: session judge run ${first + i} of ${of} (order ${order.join('')})`;
    const cwd = sessionPacket(packetBase, review.packet, ctx.direction, root);
    const started = Date.now();
    let out: Awaited<ReturnType<typeof defaultRunSession>> | null = null;
    let parsed: ReturnType<typeof parseSessionOutput> | null = null;
    let outcome = 'error';
    let hostFailure = false; // it never got to judge: it could not start, or could not sign in
    try {
      try {
        out = await ctx.runSession({ host, prompt: judgeInstructions(b.data, order, review.packet, ctx.direction), cwd, program, env, timeoutMs: ctx.sessionTimeoutMs, windowsSandbox });
      } catch (err) {
        if (errorCode(err) === 'ETIMEDOUT') outcome = 'timeout';
        else hostFailure = true;
        throw judgeFail(`${host} ${outcome === 'timeout' ? `timed out after ${Math.round(ctx.sessionTimeoutMs / 1000)} s and was stopped` : `could not run (${clean(errorCode(err) ?? errorMessage(err), 80)})`}`);
      }
      const code = out?.code;
      outcome = code === 0 ? 'invalid' : 'failed';
      const outdated = code !== 0 ? outdatedHost(host, out) : null;
      if (outdated) {
        hostFailure = true;
        throw outdated;
      }
      try {
        parsed = parseSessionOutput(host, redact(String(out?.stdout ?? '')));
      } catch (err) {
        if (code !== 0 || field(err, 'hostError')) hostFailure = true;
        throw err;
      }
      const verdict = parseVerdictText(parsed.text);
      if (code !== 0) {
        if (!verdict) hostFailure = true; // a non-zero exit with no verdict: it did not get to judge
        throw judgeFail(`${host} exited with code ${code}`);
      }
      const run = verdictRun(verdict, order, criteria);
      outcome = 'ok';
      return { ...run, durationMs: Date.now() - started };
    } catch (err) {
      if (hostFailure) tag(err, 'hostFailure', true);
      throw withOutcome(err, outcome);
    } finally {
      spend({ provider: host, capability: 'bakeoff-session-judge', method: 'SESSION', status: typeof out?.code === 'number' ? out.code : undefined, usd: parsed?.usd, usage: { outcome, durationMs: Date.now() - started, ...(parsed?.usage ?? {}) }, purpose });
      try {
        rmSync(cwd, { recursive: true, force: true, maxRetries: 3 });
      } catch {
        // best effort: an OS temp folder
      }
    }
  };
  const settled = await Promise.allSettled(orders.map(runOne));
  const failed = settled.filter((s) => s.status === 'rejected').map((s) => s.reason);
  if (failed.length) throw failed.every((e) => field(e, 'hostFailure')) ? failed[0] : failed.find((e) => !field(e, 'hostFailure'));
  return settled.map((s) => (s as PromiseFulfilledResult<JudgeRun>).value); // none rejected: the throw above
}

/** Why the first two runs are a tie, in words (for the log; `rejudge.why` keeps the key). */
const TIE_WHY = Object.freeze({
  conflict: (v: Verdict) => `it chose ${v.agreed} in both orders but scored ${v.ranking[0]} higher`,
  disagree: (v: Verdict) => `its two orders ranked different candidates first (${v.runs.map((r) => r.top).join(' vs ')})`,
  margin: (v: Verdict) => `its pick ${v.agreed} led by ${round(v.margin * 10, 2)} of 10, under ${TIE_MARGIN * 10}`,
});

/** Who gave a run, when not the judge of the verdict: a capability id, or `session (<host>)`. */
const runBy = (judge: JudgeId) => (judge.type === 'session' ? `session (${judge.host})` : judge.id);

/**
 * A tie is no decision yet: one more run, in the third order (`thirdOrder`), by the judge that tied (its model and its
 * session host again), or, when that judge cannot run, by the next judge of the plan (a run by another judge carries
 * `by`). The three runs are combined again (`combineRuns`). Returns the verdict with `rejudge: { why, order, by?,
 * outcome }`: `settled` (the third run separated them), `tie` (still a tie: a tie-break or the user decides) or
 * `failed` (no judge could give the third run; the two-run verdict stands). Every attempt is logged like the first two
 * (the spend ledger; a failed one also in failures, marked `rejudge`); `estimate.calls` counts the third run only when it
 * judged, and `estimate.cost` stays the first judge's per-call estimate even when another judge gave the third run.
 */
async function rejudge(judges: Judge[], verdict: Verdict, ctx: JudgeCtx, failures: Failure[]): Promise<Verdict> {
  const labels = Object.keys(ctx.labels);
  const order = thirdOrder(labels);
  const why = verdict.conflict ? 'conflict' : verdict.disagree ? 'disagree' : 'margin';
  const [own] = judges;
  ctx.log?.(`bake-off ${ctx.b.data.aspect}: ${own.id} tied: ${TIE_WHY[why](verdict)}; judging once more in order ${order.join('')} before any tie-break`);
  for (const judge of judges) {
    const same = judge === own;
    try {
      const again = await runJudge(judge, ctx, { orders: [order], first: 3, of: 3, ...(same ? { model: verdict.judge.model, hosts: verdict.judge.host ? [verdict.judge.host] : undefined } : {}) });
      failures.push(...(again.hostFailures ?? []));
      const other = !same || (again.judge.host ?? null) !== (verdict.judge.host ?? null);
      const run = other ? { ...again.runs[0], by: runBy(again.judge) } : again.runs[0];
      const combined = combineRuns([...verdict.runs, run], labels);
      return {
        judge: verdict.judge, estimate: { ...verdict.estimate, calls: (verdict.estimate?.calls ?? 2) + 1 }, ...combined,
        rejudge: { why, order, ...(other ? { by: runBy(again.judge) } : {}), outcome: combined.tie ? 'tie' : 'settled' },
      };
    } catch (err) {
      failures.push(...((field(err, 'hostFailures') as Failure[] | undefined) ?? []), failureOf(err, judge.id, { rejudge: true })); // as Failure[]: only tag() in runJudge sets hostFailures, always to a Failure[] (lines 881, 888)
    }
  }
  return { ...verdict, rejudge: { why, order, outcome: 'failed' } };
}

/**
 * Try each judge of the plan until one gives both runs; a tie is re-judged once (`rejudge`) before it is returned.
 * Returns `review.agent`: `{ judge, estimate, runs, pick, tie, firsts, rejudge, … , failures }`, or `{ judge: null,
 * pick: null, failures }` when none could. A conflict that survives the re-judge hands over to the next judge; with
 * none to settle it, the conflicted verdict is returned (a tie whose pick is the judge's own choice). A session host
 * that could not start or sign in is a failure of its own (with `host` and the `fallback` host that judged next).
 */
export async function runAgentJudge(plan: Judge[], ctx: JudgeCtx): Promise<AgentResult> {
  const failures: Failure[] = [];
  const labels = Object.keys(ctx.labels);
  let fallback: Verdict | null = null; // a verdict whose choice and scores disagree, kept when no other judge settles it
  for (const [index, judge] of plan.entries()) {
    try {
      const { hostFailures = [], ...done } = await runJudge(judge, ctx);
      failures.push(...hostFailures);
      let verdict: Verdict = { ...done, ...combineRuns(done.runs, labels) };
      if (verdict.tie) verdict = await rejudge(plan.slice(index), verdict, ctx, failures);
      if (!verdict.conflict) return { ...verdict, failures };
      const again = verdict.rejudge?.outcome === 'failed' ? ', and no third run could be judged' : ', also in a third run';
      failures.push({ judge: judge.id, code: 'bakeoff-judge-conflict', error: clean(`its choice (${verdict.agreed}) and its scores (${verdict.ranking[0]} higher by ${round(-verdict.margin)}) disagree${again}`, 300) });
      fallback ??= verdict;
    } catch (err) {
      failures.push(...((field(err, 'hostFailures') as Failure[] | undefined) ?? []), failureOf(err, judge.id)); // as Failure[]: only tag() in runJudge sets hostFailures, always to a Failure[] (lines 881, 888)
    }
  }
  if (fallback) return { ...fallback, failures };
  return { judge: null, pick: null, failures };
}
