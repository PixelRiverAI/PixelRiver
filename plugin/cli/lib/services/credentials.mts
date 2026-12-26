// Credential metadata (`<home>/keys.json`) and in-process resolution. The metadata records which
// credentials exist, where each field's value lives (backend) and what state it is in. It NEVER contains
// values: values live only in the OS key store, an env var, or a secret manager command. Resolution reads
// a value into memory for the current process only, so the broker can use it and the redactor can mask it.
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { errorCode, field as fieldOf, isRecord } from '../guards.mts';
import { CliError } from '../output.mts';
import { PROJECT_FILE, readProject } from '../project.mts';
import type { LoadedCard } from './cards.mts';
import { renameWithRetry } from './fsutil.mts';
import { homePaths } from './home.mts';
import { envBackend, targetName } from './keystore.mts';

export type FieldMeta = { backend: 'os'|'env'|'command', envVar?: string, command?: string[], fingerprint?: string };
export type CredentialMeta = { provider: string, fields: Record<string, FieldMeta>, state: 'valid'|'invalid'|'unverified'|'non-discriminating',
  checkedAt?: string | null, plan?: string | null, extract?: object | null };
export type ResolvedCredential = { name: string, provider: string, values: Record<string, string>, state: string, plan: string|null, implicit: boolean };
export type FailureReason = 'not-found'|'value-missing'|'backend-unavailable'|'invalid-metadata'|'unreviewed-card'|'provider-mismatch';
export type Backends = { os?: { get(target: string): Promise<string|null> }, env?: { get(varName: string): Promise<string|null> },
  command?: { get(argv: string[]): Promise<string|null> } };

export const STATES: readonly unknown[] = Object.freeze(['valid', 'invalid', 'unverified', 'non-discriminating']);
const BACKENDS: readonly unknown[] = Object.freeze(['os', 'env', 'command']);

/**
 * Credential names and provider ids: lowercase, dot-free, the same shape as card ids. Lowercase matters:
 * Windows Credential Manager target names are case-insensitive, so `OpenAI` and `openai` would share
 * `pixelriver:<name>:key` and overwrite each other's value.
 */
const NAME_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;
/** Known values at least this long are matched as substrings (shorter ones only by equality). */
const SUBSTRING_MIN = 6;
const FIELD_NAME_RE = /^[A-Za-z_][A-Za-z0-9_-]{0,62}$/;
const ENV_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const FINGERPRINT_RE = /^[0-9a-f]{8}$/;
const META_KEYS = ['provider', 'fields', 'state', 'checkedAt', 'plan', 'extract'];
const OPTIONAL_META_KEYS = ['checkedAt', 'plan', 'extract'];
const FIELD_KEYS = ['backend', 'envVar', 'command', 'fingerprint'];
const MAX_DEPTH = 32;

type Cards = { providers: Map<string, LoadedCard> } | null | undefined;
type Env = Record<string, string | undefined>;
type CredentialResolution = { resolved: ResolvedCredential | null; reason?: FailureReason; field?: string; backend?: string; message?: string; fix?: string };
type ResolveArgs = { name: string; cards: Cards; env: Env; backends: Backends; expectProvider?: string };

const hasOwn = (o: object, k: PropertyKey) => Object.prototype.hasOwnProperty.call(o, k);
const isNonEmpty = (v: unknown): v is string => typeof v === 'string' && v !== '';

/** A CliError carrying a machine-readable code and a fix. Messages here never contain a secret value. */
function cliErr(message: string, code: string, fix: string) {
  return new CliError(message, 1, { error: { code, fix } });
}

// ------------------------------------------------------------------------------------ fingerprint

/**
 * The first 8 hex digits of SHA-256 of a value: enough to tell keys apart, useless to an attacker.
 */
export function fingerprint(value: string): string {
  if (!isNonEmpty(value)) throw cliErr('a fingerprint needs a non-empty value', 'credentials-invalid-value', 'pass the key value as a string');
  return createHash('sha256').update(value, 'utf8').digest('hex').slice(0, 8);
}

// ------------------------------------------------------------------------------------- read / write

/**
 * All credential metadata. A missing file gives `{}`. Invalid JSON, or a file of the wrong shape, throws a
 * CliError with a fix; the parser message is never echoed (it quotes the file).
 */
export function readCredentials(home: string): Record<string, CredentialMeta> {
  const file = homePaths(home).credentialsFile;
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (err) {
    if (errorCode(err) === 'ENOENT') return {};
    throw cliErr(`keys.json could not be read (${errorCode(err) || 'error'})`, 'credentials-unreadable', `check the permissions of ${file}`);
  }
  const fix = `fix the JSON by hand, or delete ${file} (key values stay in their key store; register them again with \`pixelriver keys add\` or \`pixelriver keys source\`)`;
  let data;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw cliErr(`keys.json is not valid JSON (${file})`, 'credentials-invalid', fix);
  }
  if (!isRecord(data)) throw cliErr('keys.json must be a JSON object of credential name to metadata', 'credentials-invalid', fix);
  for (const [name, meta] of Object.entries(data)) {
    if (!isRecord(meta)) throw cliErr(`keys.json entry "${name}" must be an object`, 'credentials-invalid', fix);
  }
  // only the shape of each entry as an object is checked here, not its fields: they are read defensively by the callers
  return data as Record<string, CredentialMeta>;
}

/**
 * Throw if any string (value or key) anywhere in `node` contains one of `wanted` (a known value of at least
 * 6 characters is matched as a substring, so `--token=<value>` or `Bearer <value>` is caught; a shorter one
 * only by equality). The message names no value.
 * @param wanted non-empty strings
 */
function assertNoValues(node: unknown, wanted: string[], depth = 0) {
  if (wanted.length === 0) return;
  const leaks = (str: string) => wanted.some((v) => (v.length >= SUBSTRING_MIN ? str.includes(v) : str === v));
  const refuse = () =>
    cliErr(
      'refusing to write keys.json: it would contain a secret value (metadata holds names and states only)',
      'credentials-contain-value',
      'store values only in the key store (`pixelriver keys add`); never put one in metadata',
    );
  if (typeof node === 'string') {
    if (leaks(node)) throw refuse();
    return;
  }
  if (typeof node !== 'object' || node === null) return;
  if (depth > MAX_DEPTH) throw cliErr('credentials metadata is nested too deeply', 'credentials-invalid', 'metadata is a flat record per credential');
  if (Array.isArray(node)) {
    for (const item of node) assertNoValues(item, wanted, depth + 1);
    return;
  }
  for (const [key, item] of Object.entries(node)) {
    if (leaks(key)) throw refuse();
    assertNoValues(item, wanted, depth + 1);
  }
}

/**
 * Write all credential metadata atomically (a temp file in the same directory, then rename; mode 0600
 * where the platform supports it). No fsync and no lock: a crash can lose the last write, and two processes
 * updating different credentials at once can lose one update (the user then sees "not connected" and adds the
 * key again; the value in the key store is not lost). When `opts.knownValues` lists secret values (every caller that
 * has the values in hand passes them), any string value or object key in `data` that contains one of them (see
 * assertNoValues) makes the write fail before touching the file.
 */
export function writeCredentials(home: string, data: Record<string, CredentialMeta>, { knownValues = [] }: { knownValues?: string[] } = {}) {
  if (!isRecord(data)) throw cliErr('credentials metadata must be an object of credential name to metadata', 'credentials-invalid', 'pass an object keyed by credential name');
  assertNoValues(data, [...new Set((knownValues ?? []).filter(isNonEmpty))]);
  const file = homePaths(home).credentialsFile;
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
    renameWithRetry(tmp, file);
  } catch (err) {
    try {
      rmSync(tmp, { force: true });
    } catch {
      // best effort
    }
    throw cliErr(`keys.json could not be written (${errorCode(err) || 'error'})`, 'credentials-unwritable', `check that ${path.dirname(file)} is writable`);
  }
}

// ------------------------------------------------------------------------------ set / remove entries

function checkName(name: unknown) {
  if (typeof name !== 'string' || !NAME_RE.test(name)) {
    throw cliErr('a credential name is lowercase letters, digits and dashes (up to 63 characters, starting with a letter or digit), like a provider id', 'credentials-invalid-name', 'for example `openai` or `openai-work`');
  }
}

function checkFieldMeta(field: string, rec: unknown) {
  const at = `field "${field}"`;
  if (!FIELD_NAME_RE.test(field) || field === '__proto__') throw cliErr(`invalid credential field name "${field}"`, 'credentials-invalid', 'field names come from the provider card (auth.fields[].name)');
  if (!isRecord(rec)) throw cliErr(`${at} metadata must be an object`, 'credentials-invalid', 'use { backend, envVar?, command?, fingerprint? }');
  const extra = Object.keys(rec).filter((k) => !FIELD_KEYS.includes(k));
  if (extra.length) throw cliErr(`${at} metadata has unknown keys (${extra.join(', ')}); only ${FIELD_KEYS.join(', ')} are allowed`, 'credentials-invalid', 'metadata never holds values');
  if (!BACKENDS.includes(rec.backend)) throw cliErr(`${at}: backend must be one of ${BACKENDS.join(', ')}`, 'credentials-invalid', 'use os, env or command');
  if (rec.envVar !== undefined && !(typeof rec.envVar === 'string' && ENV_RE.test(rec.envVar))) throw cliErr(`${at}: envVar must be an environment variable name`, 'credentials-invalid', 'for example OPENAI_API_KEY');
  if (rec.backend === 'command' && !(Array.isArray(rec.command) && rec.command.length > 0 && rec.command.every(isNonEmpty))) {
    throw cliErr(`${at}: a command source needs a non-empty argv array of strings`, 'credentials-invalid', 'pixelriver keys source <name> --provider <id> --command <argv…>');
  }
  if (rec.command !== undefined && rec.backend !== 'command') throw cliErr(`${at}: command is only valid with the command backend`, 'credentials-invalid', 'remove the command');
  if (rec.fingerprint !== undefined && !(typeof rec.fingerprint === 'string' && FINGERPRINT_RE.test(rec.fingerprint))) {
    throw cliErr(`${at}: fingerprint must be 8 hex digits`, 'credentials-invalid', 'use fingerprint(value)');
  }
}

function checkPatch(patch: unknown) {
  if (!isRecord(patch)) throw cliErr('a credential metadata patch must be an object', 'credentials-invalid', 'pass { provider?, fields?, state?, checkedAt?, plan?, extract? }');
  const extra = Object.keys(patch).filter((k) => !META_KEYS.includes(k));
  if (extra.length) throw cliErr(`credential metadata has unknown keys (${extra.join(', ')}); only ${META_KEYS.join(', ')} are allowed`, 'credentials-invalid', 'metadata never holds values');
  if (patch.provider !== undefined && !(typeof patch.provider === 'string' && NAME_RE.test(patch.provider))) throw cliErr('provider must be a provider id (lowercase letters, digits and dashes)', 'credentials-invalid', 'for example `openai`');
  if (patch.state !== undefined && !STATES.includes(patch.state)) throw cliErr(`state must be one of ${STATES.join(', ')}`, 'credentials-invalid', 'use valid, invalid, unverified or non-discriminating');
  if (patch.checkedAt != null && typeof patch.checkedAt !== 'string') throw cliErr('checkedAt must be a timestamp string', 'credentials-invalid', 'use an ISO date-time');
  if (patch.plan != null && typeof patch.plan !== 'string') throw cliErr('plan must be a string', 'credentials-invalid', 'use the plan label from the check');
  if (patch.extract != null && !isRecord(patch.extract)) throw cliErr('extract must be an object', 'credentials-invalid', 'use the object the check extracted');
  if (patch.fields !== undefined) {
    if (!isRecord(patch.fields)) throw cliErr('fields must be an object of field name to source', 'credentials-invalid', 'use { key: { backend: "os" } }');
    for (const [field, rec] of Object.entries(patch.fields)) checkFieldMeta(field, rec);
  }
}

/**
 * Create or update one credential's metadata and write the file. A new credential starts as
 * `{ provider: <name>, fields: {}, state: 'unverified' }`. Patch keys replace the stored ones, except
 * `fields`, which merges per field name (a field entry is replaced whole). `undefined` is ignored; `null`
 * clears checkedAt/plan/extract. Unknown keys are refused so a value can never slip in under a new key.
 * @param [opts] passed to writeCredentials
 * @returns the stored entry
 */
export function setCredentialMeta(home: string, name: string, patch: Partial<CredentialMeta>, opts?: { knownValues?: string[] }): CredentialMeta {
  checkName(name);
  checkPatch(patch);
  const all = readCredentials(home);
  const existing: Partial<CredentialMeta> = hasOwn(all, name) ? all[name] : {};
  const next: CredentialMeta & Record<string, unknown> = { provider: name, fields: {}, state: 'unverified', ...existing };
  for (const [key, value] of Object.entries(patch)) {
    if (key === 'fields' || value === undefined) continue;
    if (value === null && OPTIONAL_META_KEYS.includes(key)) delete next[key];
    else next[key] = value;
  }
  next.fields = { ...(isRecord(existing.fields) ? existing.fields : {}), ...(patch.fields ?? {}) };
  writeCredentials(home, { ...all, [name]: next }, opts);
  return next;
}

/**
 * Remove one credential's metadata. It does not touch the key store (the caller deletes stored values).
 * @returns whether the credential existed
 */
export function removeCredentialMeta(home: string, name: string): boolean {
  const all = readCredentials(home);
  if (typeof name !== 'string' || !hasOwn(all, name)) return false;
  const { [name]: _removed, ...rest } = all;
  writeCredentials(home, rest);
  return true;
}

// -------------------------------------------------------------------------------------- resolution

/** What a backend error may reveal: only CliErrors (the key store's own, scrubbed messages), never raw ones. */
function safeFailure(err: unknown) {
  if (!(err instanceof CliError)) return {};
  const fix = err.details?.error?.fix;
  return { message: err.message, ...(typeof fix === 'string' ? { fix } : {}) };
}

function cardFields(cards: Cards, provider: string): unknown[] {
  const card = cards?.providers?.get?.(provider);
  return Array.isArray(card?.auth?.fields) ? card.auth.fields : [];
}

/**
 * Read one recorded field from its backend.
 */
async function readField({ credential, provider, field, rec, cards, env, backends }: { credential: string; provider: string; field: string; rec: unknown; cards: Cards; env: Env; backends: Backends }): Promise<{ value: string } | { reason: FailureReason; backend?: string; message?: string; fix?: string }> {
  if (!isRecord(rec) || !BACKENDS.includes(rec.backend)) return { reason: 'invalid-metadata', message: `field "${field}" has no usable backend recorded` };
  const backend = rec.backend as FieldMeta['backend']; // BACKENDS.includes above proves it
  let call;
  if (backend === 'os') {
    if (typeof backends?.os?.get !== 'function') return { reason: 'backend-unavailable', backend, message: 'the OS key store backend is not available' };
    call = () => backends.os!.get(targetName(credential, field));
  } else if (backend === 'env') {
    // Without a recorded envVar the card field's env name is used; that card may be unreviewed, but the broker
    // refuses an unreviewed keyed card before it resolves anything, so such a value is never sent.
    const varName = rec.envVar ?? fieldOf(cardFields(cards, provider).find((f) => fieldOf(f, 'name') === field), 'env');
    if (!isNonEmpty(varName)) return { reason: 'invalid-metadata', backend, message: `field "${field}" records an env source without a variable name` };
    const envB = backends?.env ?? envBackend({ env });
    call = () => envB.get(varName);
  } else {
    if (!Array.isArray(rec.command) || rec.command.length === 0 || !rec.command.every(isNonEmpty)) {
      return { reason: 'invalid-metadata', backend, message: `field "${field}" records a command source without an argv` };
    }
    if (typeof backends?.command?.get !== 'function') return { reason: 'backend-unavailable', backend, message: 'the command backend is not available' };
    call = () => backends.command!.get(rec.command as string[]); // the every(isNonEmpty) check above proves it
  }
  try {
    const value = await call();
    return isNonEmpty(value) ? { value } : { reason: 'value-missing', backend };
  } catch (err) {
    return { reason: 'backend-unavailable', backend, ...safeFailure(err) };
  }
}

/** True when the caller named the provider it is about to call and `provider` is a different one. */
const mismatched = (expectProvider: string | undefined, provider: string) => expectProvider !== undefined && expectProvider !== provider;

function providerMismatch(name: string, provider: string, expectProvider: string | undefined): CredentialResolution {
  return {
    resolved: null,
    reason: 'provider-mismatch',
    message: `credential "${name}" belongs to provider "${provider}", not "${expectProvider}"`,
    fix: `choose a credential for ${expectProvider} (pixelriver/project.json services.${expectProvider}.credential)`,
  };
}

async function resolveRecorded(all: Record<string, CredentialMeta>, { name, cards, env, backends, expectProvider }: ResolveArgs): Promise<CredentialResolution> {
  const meta = all[name];
  const provider = isNonEmpty(meta.provider) ? meta.provider : name;
  if (mismatched(expectProvider, provider)) return providerMismatch(name, provider, expectProvider);
  const recorded = isRecord(meta.fields) ? Object.entries(meta.fields) : [];
  if (recorded.length === 0) return { resolved: null, reason: 'invalid-metadata', message: 'the credential records no fields' };
  const reads = await Promise.all(recorded.map(([field, rec]) => readField({ credential: name, provider, field, rec, cards, env, backends })));
  const values: Record<string, string> = {};
  for (let i = 0; i < recorded.length; i++) {
    const read = reads[i];
    if (!('value' in read)) return { resolved: null, ...read, field: recorded[i][0] };
    values[recorded[i][0]] = read.value;
  }
  return {
    resolved: {
      name,
      provider,
      values,
      state: STATES.includes(meta.state) ? meta.state : 'unverified',
      plan: typeof meta.plan === 'string' ? meta.plan : null,
      implicit: false,
    },
  };
}

/**
 * The env vars named by a provider card's fields, read through the env backend.
 * `values` holds the fields that are set; `missing` the names of those declaring an env var that is unset
 * or empty, in card order.
 */
async function readCardEnv(cards: Cards, provider: string, env: Env, backends: Backends): Promise<{ values: Record<string, string>; missing: string[] }> {
  const envB = backends?.env ?? envBackend({ env });
  const fields = cardFields(cards, provider).filter((f): f is Record<string, unknown> & { name: string; env: string } => isRecord(f) && isNonEmpty(f.name) && isNonEmpty(f.env));
  const found = await Promise.all(
    fields.map(async (f): Promise<[string, string | null]> => {
      try {
        return [f.name, await envB.get(f.env)];
      } catch {
        return [f.name, null];
      }
    }),
  );
  return {
    values: Object.fromEntries(found.filter(([, value]) => isNonEmpty(value))) as Record<string, string>, // the filter keeps non-empty strings only
    missing: found.filter(([, value]) => !isNonEmpty(value)).map(([field]) => field),
  };
}

/**
 * The implicit env credential of a provider card: all-or-nothing (every field that declares an env var must
 * be set), and only for an approved card, because a card from a cloned repo could otherwise name any env var
 * (such as OPENAI_API_KEY) and have it resolved. Nothing is read from `env` for an unreviewed card.
 */
async function resolveImplicit({ name, cards, env, backends, expectProvider }: ResolveArgs): Promise<CredentialResolution> {
  const card = cards?.providers?.get?.(name);
  if (!card || !cardFields(cards, name).some((f) => isRecord(f) && isNonEmpty(f.env))) return { resolved: null, reason: 'not-found' };
  if (mismatched(expectProvider, name)) return providerMismatch(name, name, expectProvider);
  if (card.review !== 'approved') {
    return {
      resolved: null,
      reason: 'unreviewed-card',
      message: `provider card "${name}" is not reviewed, so its environment variables are not used`,
      fix: `review the card, then run \`pixelriver services approve ${name}\``,
    };
  }
  const { values, missing } = await readCardEnv(cards, name, env, backends);
  if (missing.length > 0) return { resolved: null, reason: 'value-missing', backend: 'env', field: missing[0] };
  return { resolved: { name, provider: name, values, state: 'unverified', plan: null, implicit: true } };
}

function resolveFrom(all: Record<string, CredentialMeta>, args: ResolveArgs): Promise<CredentialResolution> {
  if (typeof args.name !== 'string' || !args.name) return Promise.resolve({ resolved: null, reason: 'not-found' });
  return hasOwn(all, args.name) ? resolveRecorded(all, args) : resolveImplicit(args);
}

/**
 * Resolve one credential to its values, in memory only, and say why when it cannot be. Never throws for a backend
 * problem. The recorded backend of each field decides where a value comes from. With no metadata for `name`, an
 * approved provider card of that id whose field env vars are ALL set gives an implicit, unverified credential built
 * from those fields.
 * `reason`: `not-found` (no metadata, and no provider card of that id declaring env vars), `value-missing` (the
 * backend answered "nothing there", or an implicit credential has an unset field: `field` names the first),
 * `backend-unavailable` (the backend failed or is not provided), `invalid-metadata`, `unreviewed-card` (implicit
 * resolution is refused for a card whose `review` is not `approved`), `provider-mismatch` (see `expectProvider`).
 * `field`/`backend`/`message`/`fix` say where; a `message` is built from names only, or is a key store's own
 * scrubbed CliError message.
 *
 * `expectProvider`: **the broker (and anything that sends a credential to a provider) MUST pass the id of the
 * card it is about to call.** When given and the credential's provider differs, nothing is read and the result is
 * `provider-mismatch`. Without it a cloned repo's `pixelriver/project.json` (`services.meshy.credential: "openai"`)
 * could route the OpenAI key to Meshy's hosts.
 */
export async function resolveCredentialWithReason({ name, cards, home, env = process.env, backends = {}, expectProvider }: { name: string; cards: { providers: Map<string, any> }; home: string; env?: Record<string, string | undefined>; backends: Backends; expectProvider?: string }): Promise<CredentialResolution> {
  return resolveFrom(readCredentials(home), { name, cards, env, backends, expectProvider });
}

/**
 * `backends` that read each value once, for one piece of work that needs the same key again and again (a provider's job
 * looked at every few seconds): every read of the OS key store starts a program, and one that times out would stop the
 * job. The values stay in this object, in memory, for as long as the caller keeps it. A read that failed or found
 * nothing is not kept; `drop` forgets the rest (the provider refused the key, so the next read asks the store again).
 */
export function readOnce(backends: Backends = {}): { backends: Backends; drop: () => void } {
  const kept = new Map<string, Promise<string | null>>();
  const once = (key: string, read: () => Promise<string | null>) => {
    const had = kept.get(key);
    if (had) return had;
    const forget = () => {
      if (kept.get(key) === got) kept.delete(key);
    };
    const got = read();
    kept.set(key, got);
    got.then((v) => (isNonEmpty(v) ? undefined : forget()), forget);
    return got;
  };
  const { os, command } = backends;
  return {
    backends: {
      ...backends,
      ...(os ? { os: { get: (target) => once(`os ${target}`, () => os.get(target)) } } : {}),
      ...(command ? { command: { get: (argv) => once(`command ${JSON.stringify(argv)}`, () => command.get(argv)) } } : {}),
    },
    drop: () => kept.clear(),
  };
}

// ------------------------------------------------------------------------------ project choice

/**
 * The credential a project uses for a provider: `pixelriver/project.json` `services[providerId].credential`, else
 * the provider id. No project, or no matching entry, gives the provider id. A project.json that exists but
 * is not valid JSON is an error (silently using another credential could bill the wrong account).
 */
export function credentialForProvider(projectRoot: string | null | undefined, providerId: string): string {
  if (typeof projectRoot !== 'string' || !projectRoot) return providerId;
  if (!existsSync(path.join(projectRoot, PROJECT_FILE))) return providerId;
  let project;
  try {
    project = readProject(projectRoot);
  } catch {
    throw cliErr(`${PROJECT_FILE} is not valid JSON`, 'project-invalid', 'fix it by hand or restore it from git');
  }
  const services = isRecord(project) ? project.services : undefined;
  const entry = isRecord(services) && hasOwn(services, providerId) ? services[providerId] : undefined;
  return isRecord(entry) && isNonEmpty(entry.credential) ? entry.credential : providerId;
}

// ---------------------------------------------------------------------------------- all secrets

/**
 * Every secret value this machine can resolve right now, for the redactor and the scanner (`secrets`): each recorded
 * credential, plus the value of every card field env var that is set (even when a credential is recorded, so a
 * differing env value is masked too). Identical values appear once, under the first name. Names: the credential (or
 * provider) name for a one-field credential, else `<name>.<field>`. A corrupt keys.json throws, so callers fail closed.
 * `unreadable` names the recorded credentials that could not be read (a locked key store, an env var that is not set
 * in this shell, a secret manager that failed): a scanner must say that it did not look for those.
 * Known limitation: `unreadable` names the credentials but not why (`resolveCredentialWithReason` says why for one).
 */
export async function allSecretsDetailed({ cards, home, env = process.env, backends = {} }: { cards: { providers: Map<string, any> }; home: string; env?: Record<string, string | undefined>; backends: Backends }): Promise<{ secrets: Array<{ name: string; value: string }>; unreadable: string[] }> {
  const all = readCredentials(home);
  const out: Array<{ name: string; value: string }> = [];
  const unreadable: string[] = [];
  const seen = new Set();
  const add = (name: string, value: unknown) => {
    if (!isNonEmpty(value) || seen.has(value)) return;
    seen.add(value);
    out.push({ name, value });
  };

  const names = Object.keys(all);
  const recorded = await Promise.all(names.map((name) => resolveFrom(all, { name, cards, env, backends })));
  recorded.forEach(({ resolved }, i) => {
    if (!resolved) {
      unreadable.push(names[i]);
      return;
    }
    const fields = Object.keys(resolved.values);
    for (const field of fields) add(fields.length === 1 ? resolved.name : `${resolved.name}.${field}`, resolved.values[field]);
  });

  const providers = [...(cards?.providers?.keys?.() ?? [])];
  const implicit = await Promise.all(providers.map(async (id) => (await readCardEnv(cards, id, env, backends)).values));
  providers.forEach((id, i) => {
    const total = cardFields(cards, id).length;
    for (const [field, value] of Object.entries(implicit[i])) add(total === 1 ? id : `${id}.${field}`, value);
  });
  return { secrets: out, unreadable };
}
