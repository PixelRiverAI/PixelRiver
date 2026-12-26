// The broker behind `pixelriver run`: run ONE program with credentials' fields in its environment, under
// the env var names the provider card gives them (`auth.fields[].env`), and pass its stdout/stderr through the
// redactor, so the key reaches the program but never the agent's context. For vendor CLIs, Blender scripts,
// multi-step SDK scripts and keyed stdio MCP servers. A program can still write the key somewhere itself: this
// keeps it out of the output, nothing more.
//
// Enforced here, whatever the card, the project or the caller says:
//   - a keyed card must be approved and the credential must belong to it (`expectProvider`), so a cloned
//     project.json cannot hand one provider's key to another provider's program; `--app` looks up and starts
//     only programs named by seed or approved cards (a path the user recorded with `pixelriver services app-path` is
//     checked again first: a local, non-link file named like the card's program, outside the project);
//   - a key that can spend goes to no program where nobody's words let the service be paid and nobody is there to ask
//     (paid-words.mts, `paid-call-unapproved`): PixelRiver cannot see what the program sends with it;
//   - only the named credentials' fields are injected, into a copy of the env (the parent env is never changed);
//   - the program is an absolute path: a bare name is looked up on PATH only (never the current directory),
//     skipping PATH directories inside the project or its git work trees, including the main repository of a
//     linked worktree and the superproject of a submodule (a cloned repo could plant node_modules/.bin/<name>);
//     an npm `.cmd` shim runs its JS target under node; any other `.bat`/`.cmd` is refused (cmd.exe's argument
//     parsing is an injection surface); spawn is always shell:false;
//   - stdout/stderr are redacted, with an idle flush so a prompt without a newline still shows; `--tty` hands
//     the terminal over unredacted, with a warning;
//   - the exit code passes through; signals to pixelriver reach the child through its handle, never by pid (SIGTERM
//     and SIGHUP escalate to SIGKILL after KILL_AFTER_MS; Ctrl+C from a terminal is left to the terminal, see
//     runChild).
import { spawn as nodeSpawn } from 'node:child_process';
import { constants as osConstants } from 'node:os';
import path from 'node:path';
import { isatty } from 'node:tty';
import { errorCode, field, isRecord } from '../guards.mts';
import { CliError } from '../output.mts';
import { commandFor } from '../proc.mts';
import { readAppPaths } from './apppaths.mts';
import { credentialForProvider, readCredentials, resolveCredentialWithReason } from './credentials.mts';
import { detectApp as defaultDetectApp, pathLookup, untrustedRoots } from './detect.mts';
import { credentialFailure } from './http.mts';
import { canBill, paidCallError, paidWordsFor } from './paid-words.mts';
import { makeRedactor } from './redact.mts';
import { RELAY_WHERE, approveRelay, ownerApproves, relayOr } from './relay.mts';
import { inCodex } from './sandbox.mts';
import type { LoadedCard } from './cards.mts';
import type { Backends } from './credentials.mts';
import type { ChildProcess } from 'node:child_process';
import type { EventEmitter } from 'node:events';
import type { Readable } from 'node:stream';

type Env = Record<string, string | undefined>;
type Cards = { providers: Map<string, LoadedCard>; seeds?: Map<string, LoadedCard> };
type DetectOpts = NonNullable<Parameters<typeof defaultDetectApp>[1]>;
/** Where output goes: anything with `write`; one that can report an error has both `on` and `removeListener` (runChild calls both). */
type Sink = { write(chunk: unknown): unknown; once?(event: string, listener: () => void): unknown } & ({ on?: undefined; removeListener?: undefined } | ListenedSink);
/** A sink runChild listens on for 'error' (and stops listening on when the run settles). */
type ListenedSink = { on(event: string, listener: () => void): unknown; removeListener(event: string, listener: () => void): unknown };
type Redacted = ReturnType<ReturnType<typeof makeRedactor>['stream']>;
type ChildExit = { code: number | null; signal: NodeJS.Signals | null };
/** What runChild uses of the child it spawns (a ChildProcess; a test passes a stand-in). */
type SpawnedChild = Pick<ChildProcess, 'exitCode' | 'signalCode' | 'stdout' | 'stderr' | 'kill' | 'on'>;
/** The one spawn call runChild makes (node:child_process spawn by default): its three-argument form. */
type SpawnImpl = (...args: Parameters<typeof nodeSpawn>) => SpawnedChild;

/** How long the child's output may sit still before the redactor releases what can no longer become a secret. */
const IDLE_FLUSH_MS = 200;
/** After the child exits, how long a descendant may keep its pipes open before the streams are ended anyway. */
const CLOSE_GRACE_MS = 1000;
/** How long a child may ignore a forwarded signal before it is killed with SIGKILL (through its handle). */
const KILL_AFTER_MS = 5000;
const NAME_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;
const ENV_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const INVISIBLE_RE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

const TTY_WARNING =
  "pixelriver run: warning: --tty passes the terminal straight through, so the program's output is NOT redacted: a key it prints is visible";
const CODEX_HINT =
  'pixelriver run: note: shell commands in the Codex sandbox have no network, so a keyed call from this program may have been blocked: ' +
  'use the PixelRiver gateway MCP tool `service_http` for keyed HTTP calls, or give shell commands network access ' +
  '(sandbox_workspace_write.network_access = true in the Codex config)';

const isNonEmpty = (v: unknown): v is string => typeof v === 'string' && v !== '';
/** Text for a one-line message: invisible characters become spaces, clipped. */
const oneLine = (s: unknown, max = 120) => {
  const t = String(s ?? '').replace(INVISIBLE_RE, ' ').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

/** A broker failure: `CliError(message, exit, { error: { code, message, fix? } })`. */
function runError(code: string, message: string, { exit = 1, owner, fix, relay = false }: { exit?: number; owner?: string; fix?: string; relay?: boolean } = {}) {
  return new CliError(message, exit, { error: { code, message, ...(owner ? { owner } : {}), ...(fix ? { fix } : {}), ...(relay ? { relay: true } : {}) } });
}

const providerMap = (cards: Cards) => (cards?.providers instanceof Map ? cards.providers : new Map());

function envGet(env: Env, name: string, platform: string) {
  if (env?.[name] !== undefined) return env[name];
  if (platform !== 'win32') return undefined;
  const key = Object.keys(env ?? {}).find((k) => k.toUpperCase() === name.toUpperCase());
  return key === undefined ? undefined : env[key];
}

/** Callers may pass `{ platform, env }`: programFor reads neither (commandFor decides by the file alone). */
export function programFor(file: string, options?: { platform?: string; env?: Env }): { cmd: string; args: string[] };

// ------------------------------------------------------------------------------------- the program

/**
 * An executable file to `{ cmd, args }` for spawn with shell:false (proc.mts `commandFor`): an npm `.cmd`/`.bat` shim
 * runs its JS target under node and any other batch file is refused with code `batch-refused`, on every platform
 * (there is never a cmd.exe fallback); a `.js`/`.mjs`/`.cjs` file runs under node; anything else is spawned as it is.
 * @param file an absolute path
 */
export function programFor(file: string): { cmd: string; args: string[] } {
  return commandFor(file);
}

/** `<cmd>` to an absolute path: an explicit path resolves against `cwd`; a bare name is looked up on PATH. */
function locate(name: unknown, { cwd, platform, lookup }: { cwd: string; platform: string; lookup: (name: string) => string | null }) {
  if (!isNonEmpty(name) || name.includes('\0')) throw runError('command-invalid', 'put the program to run after --', { exit: 2, fix: 'pixelriver run --with <credential> -- <command> [args…]' });
  const P = platform === 'win32' ? path.win32 : path.posix;
  if (P.isAbsolute(name) || /[\\/]/.test(name)) return P.resolve(cwd, name);
  if (platform === 'win32' && name.includes(':')) {
    throw runError('command-invalid', 'a drive-relative program path (C:name) is ambiguous', { exit: 2, fix: 'pass an absolute path, or a bare name to look up on PATH' });
  }
  const found = lookup(name);
  if (!isNonEmpty(found)) {
    throw runError('command-not-found', `"${oneLine(name, 80)}" was not found on PATH (PATH directories inside the project are skipped: a cloned repo could plant a program there)`, {
      fix: `install it, or pass its path to run a program from inside the project (for example ./node_modules/.bin/${oneLine(name, 40)}${platform === 'win32' ? '.cmd' : ''})`,
    });
  }
  return found;
}

/**
 * `--app <id>`: the absolute path of a seed or approved card's detected program. A path the user recorded with
 * `pixelriver services app-path` ($PIXELRIVER_HOME/app-paths.json only) comes first; detectApp checks it again (`exclude`:
 * the project and its git work trees).
 */
export async function appProgram(id: unknown, { cards, env, home, projectRoot, platform, lookup, detectApp, exclude, appPathOpts }: { cards: Cards; env: Env; home: string; projectRoot: string | null; platform: string; lookup: (name: string) => string | null; detectApp: typeof defaultDetectApp; exclude: string[]; appPathOpts: DetectOpts['appPathOpts'] }) {
  if (typeof id !== 'string' || !NAME_RE.test(id)) throw runError('target-invalid', '--app takes a provider id (lowercase letters, digits and dashes)', { exit: 2, fix: 'pixelriver services status lists the apps found here' });
  const card = providerMap(cards).get(id);
  if (!isRecord(card)) throw runError('unknown-provider', `no provider card "${id}"`, { fix: 'pixelriver services list shows the cards; pixelriver services status the apps found here' });
  if (!(card.layer === 'seed' || card.review === 'approved')) {
    throw runError('unreviewed-card', `provider card "${id}" is not reviewed, so pixelriver run does not look up or start the program it names`, {
      fix: `ask the user to review and approve the card by running this ${RELAY_WHERE}: ${relayOr(() => approveRelay(id, { home, env, projectRoot }))}`,
      relay: true,
    });
  }
  const recorded = readAppPaths(home);
  const userPath = Object.hasOwn(recorded, id) ? recorded[id].path : null;
  const found = await detectApp(card, { env, platform, which: lookup, userPath, exclude, appPathOpts });
  const P = platform === 'win32' ? path.win32 : path.posix;
  if (!found?.found || !isNonEmpty(found.path) || !P.isAbsolute(found.path)) {
    throw runError('not-installed', `${oneLine(card.name ?? id, 60)} is not installed (not found on PATH, in its usual install folders or the registry)`, {
      fix: `install it, then check with \`pixelriver services status\` (\`pixelriver services show ${id}\` shows where it is looked for); if it is installed somewhere else, record where with \`pixelriver services app-path ${id} <path>\``,
    });
  }
  if (found.bundle === true) {
    throw runError('app-bundle', `${oneLine(card.name ?? id, 60)} is installed as an app bundle (a folder), which pixelriver run --app cannot start`, {
      fix: 'the user opens the app by hand',
    });
  }
  return found.path;
}

// ------------------------------------------------------------------------------------------ the keys

/** The card and credential name a `--with` entry means: a provider id (the project's choice) or a credential name. */
function credentialTarget(name: unknown, { cards, home, projectRoot }: { cards: Cards; home: string; projectRoot: string | null }) {
  if (typeof name !== 'string' || !NAME_RE.test(name)) {
    throw runError('target-invalid', '--with takes credential names or provider ids (lowercase letters, digits and dashes), comma-separated', {
      exit: 2,
      fix: 'for example `pixelriver run --with openai -- <command>` (pixelriver keys list shows the names)',
    });
  }
  const providers = providerMap(cards);
  if (providers.has(name)) return { card: providers.get(name), credential: credentialForProvider(projectRoot, name) };
  const all = readCredentials(home);
  if (Object.hasOwn(all, name)) {
    const provider = isNonEmpty(all[name]?.provider) ? all[name].provider : name;
    if (providers.has(provider)) return { card: providers.get(provider), credential: name };
    throw runError('unknown-provider', `credential "${name}" belongs to provider "${oneLine(provider, 64)}", which has no card here`, {
      fix: 'add the provider card (pixelriver services add) or remove the credential (pixelriver keys rm)',
    });
  }
  throw runError('unknown-provider', `no provider card or credential named "${name}"`, { fix: 'pass a provider id (pixelriver services status) or a credential name (pixelriver keys list)' });
}

/**
 * Every gate for one `--with` entry, reading nothing from a key store: the card, its kind, its review and its env names.
 */
function gate(name: unknown, { cards, home, env, projectRoot }: { cards: Cards; home: string; env: Env; projectRoot: string | null }): { card: LoadedCard; credential: string; fields: Array<{ name: string; env: string }> } {
  const { card, credential } = credentialTarget(name, { cards, home, projectRoot });
  const auth: Record<string, unknown> = isRecord(card.auth) ? card.auth : {};
  if (auth.kind !== 'api-key') {
    throw runError('not-keyed', `provider "${card.id}" takes no key (auth: ${oneLine(auth.kind ?? 'none', 20)}), so --with has nothing to pass`, {
      exit: 2,
      fix: `drop --with ${name} (an app runs with \`pixelriver run --app ${card.id} -- …\`)`,
    });
  }
  if (card.review !== 'approved') {
    throw runError('unreviewed-card', `provider card "${card.id}" is not reviewed, so its key is not given to programs`, {
      owner: ownerApproves(card),
      fix: `ask the user to approve the card (the page shows what it may do) by running this ${RELAY_WHERE}: ${relayOr(() => approveRelay(card.id, { home, env, projectRoot }))}`,
      relay: true,
    });
  }
  const fields = (Array.isArray(auth.fields) ? auth.fields : []).filter((f) => isRecord(f) && isNonEmpty(f.name) && isNonEmpty(f.env) && ENV_RE.test(f.env));
  if (fields.length === 0) {
    throw runError('no-env', `provider card "${card.id}" names no environment variable for its key, so pixelriver run cannot pass it to a program`, { fix: `call its API with \`pixelriver http ${card.id} …\` instead` });
  }
  // The credential must belong to this card (resolveCredentialWithReason checks it again): metadata only here.
  // A recorded credential belongs to its metadata's provider. An unrecorded one named like another card would
  // resolve as that card's implicit env credential (resolveImplicit), so it belongs to that card.
  const all = readCredentials(home);
  const recorded = Object.hasOwn(all, credential);
  const owner = recorded && isNonEmpty(all[credential]?.provider) ? all[credential].provider : credential;
  if ((recorded || providerMap(cards).has(credential)) && owner !== card.id) {
    throw credentialFailure(card, credential, {
      reason: 'provider-mismatch',
      message: `credential "${credential}" belongs to provider "${oneLine(owner, 64)}", not "${card.id}"`,
      fix: `choose a credential for ${card.id} (pixelriver/project.json services.${card.id}.credential)`,
    }, true);
  }
  return { card, credential, fields };
}

/**
 * Resolve every named credential and map its fields to the card's env names. Every entry passes its gates
 * before any credential is resolved, so one bad entry means no key store is read at all.
 */
async function injectionFor(names: string[], { cards, home, env, backends, projectRoot, platform }: { cards: Cards; home: string; env: Env; backends: Backends; projectRoot: string | null; platform: string }): Promise<{ injected: Record<string, string>; secrets: Array<{ name: string; value: string }> }> {
  const injected: Record<string, string> = {};
  const owner: Record<string, string> = {}; // env var -> credential name
  const secrets: Array<{ name: string; value: string }> = [];
  const same = (a: string, b: string) => (platform === 'win32' ? a.toUpperCase() === b.toUpperCase() : a === b);
  const gated = names.map((name) => gate(name, { cards, home, env, projectRoot }));
  for (const { card, credential } of gated) {
    const meta = readCredentials(home)[credential];
    const plan = typeof meta?.plan === 'string' ? meta.plan : null;
    if (!card.capabilities.some((c) => canBill(card, c, { plan, seeds: cards.seeds }))) continue;
    const said = paidWordsFor(projectRoot, card.id, { env, home });
    if (said.words === 'no') {
      throw paidCallError(card, said, {
        subject: `the program would get the owner's ${oneLine(card.name ?? card.id, 80)} key and could spend with it`, root: projectRoot, done: 'nothing was run',
        instead: `read, poll and download with pixelriver http ${card.id} GET <url>, which is never held, and make the rest with what costs nothing (free sources, code)`,
      });
    }
  }
  for (const { card, credential, fields } of gated) {
    const res = await resolveCredentialWithReason({ name: credential, cards, home, env, backends, expectProvider: card.id });
    if (!res.resolved) throw credentialFailure(card, credential, res, Object.hasOwn(readCredentials(home), credential), { home, env, projectRoot });
    const cred = res.resolved;
    const valueFields = Object.keys(cred.values);
    for (const field of valueFields) secrets.push({ name: valueFields.length === 1 ? cred.name : `${cred.name}.${field}`, value: cred.values[field] });
    for (const f of fields) {
      const value = cred.values[f.name];
      if (!isNonEmpty(value)) throw credentialFailure(card, cred.name, { reason: 'value-missing', field: f.name }, true, { home, env, projectRoot });
      const clash = Object.keys(injected).find((k) => same(k, f.env));
      if (clash !== undefined && injected[clash] !== value) {
        throw runError('env-conflict', `credentials "${owner[clash]}" and "${cred.name}" both set ${f.env}`, { exit: 2, fix: 'pass one credential per environment variable' });
      }
      if (clash !== undefined) continue;
      injected[f.env] = value;
      owner[f.env] = cred.name;
    }
  }
  return { injected, secrets };
}

/** Values of card field env vars that are set (named like allSecretsDetailed does), so the child cannot print those either. */
function envSecrets(cards: Cards, env: Env, platform: string) {
  const out: Array<{ name: string; value: string }> = [];
  for (const [id, card] of providerMap(cards)) {
    const fields = isRecord(card?.auth) && Array.isArray(card.auth.fields) ? card.auth.fields.filter((f: unknown) => isRecord(f) && isNonEmpty(f.env)) : [];
    for (const f of fields) {
      const value = envGet(env, f.env, platform);
      if (isNonEmpty(value)) out.push({ name: fields.length === 1 ? id : `${id}.${f.name}`, value });
    }
  }
  return out;
}

/** `{ ...env, ...injected }`; on Windows a differently cased copy of an injected name is dropped first. */
function childEnv(env: Env, injected: Record<string, string>, platform: string) {
  const out = { ...env };
  if (platform === 'win32') {
    const names = new Set(Object.keys(injected).map((k) => k.toUpperCase()));
    for (const k of Object.keys(out)) if (names.has(k.toUpperCase())) delete out[k];
  }
  return { ...out, ...injected };
}

// -------------------------------------------------------------------------------------------- the child

function exitCodeOf(code: unknown, signal: NodeJS.Signals | null) {
  if (typeof code === 'number') return code;
  const n = signal ? osConstants.signals?.[signal] : undefined;
  return typeof n === 'number' ? 128 + n : 1;
}

function spawnFailed(label: unknown, err: unknown) {
  const code = typeof errorCode(err) === 'string' ? errorCode(err) : 'error';
  const fix = code === 'ENOENT' ? 'check the program path' : code === 'EACCES' ? 'the file is not executable' : 'check the program and its arguments';
  return runError('spawn-failed', `could not start ${oneLine(label, 80)} (${code})`, { fix });
}

/**
 * Spawn the child and relay it: piped stdout/stderr through redactor streams to `stdout`/`stderr` (backpressure
 * respected), or the whole terminal with `tty`. Resolves with its exit code once its output is flushed.
 */
function runChild({ spawnImpl, cmd, args, cwd, env, tty, stdout, stderr, redactor, idleMs, signals, platform, label, killAfterMs, stdinIsTTY }: { spawnImpl: SpawnImpl; cmd: string; args: string[]; cwd: string; env: Env; tty: boolean; stdout: Sink; stderr: Sink; redactor: ReturnType<typeof makeRedactor>; idleMs: number; signals: EventEmitter; platform: string; label: string; killAfterMs: number; stdinIsTTY: boolean }) {
  return new Promise<number>((resolve, reject) => {
    let child;
    try {
      child = spawnImpl(cmd, args, { cwd, env, shell: false, stdio: tty ? 'inherit' : ['inherit', 'pipe', 'pipe'] });
    } catch (err) {
      reject(spawnFailed(label, err));
      return;
    }
    const pipes: Array<[Readable, Redacted]> = [];
    let settled = false;
    let exit: ChildExit | null = null;
    let open = 0;
    let grace: ReturnType<typeof setTimeout> | null = null;
    let killTimer: ReturnType<typeof setTimeout> | null = null;

    const running = () => child.exitCode === null && child.signalCode === null;
    // Send `sig` through the child's handle, only while it runs (then the handle and its pid are still ours).
    // Windows has no real signals (Node terminates the process for any it can send), so it gets SIGTERM there.
    // `escalate`: a child still running killAfterMs later gets SIGKILL, through the same handle. Only for the
    // signals that mean "stop now" (SIGTERM, SIGHUP, our output gone); never for SIGINT, which a child may handle
    // and keep running (a REPL cancelling a line).
    const send = (sig: NodeJS.Signals, { escalate = false }: { escalate?: boolean } = {}) => {
      if (!running()) return;
      try {
        child.kill(platform === 'win32' ? 'SIGTERM' : sig);
      } catch {
        // already gone
      }
      if (!escalate) return;
      killTimer ??= setTimeout(() => {
        if (!running()) return;
        try {
          child.kill('SIGKILL');
        } catch {
          // already gone
        }
      }, killAfterMs);
    };
    // A signal to pixelriver. After the child exited (a descendant still holds the pipes) any signal ends the pipes and
    // returns at once. Otherwise:
    //   - SIGINT: when pixelriver's stdin is a terminal, the terminal already delivered Ctrl+C to the child (same
    //     foreground process group; on Windows the same console), so it is not forwarded (a second one would
    //     double it). When stdin is not a terminal, the signal came from a parent, so it is forwarded, once.
    //   - SIGBREAK (Windows Ctrl+Break): the console already delivered it; never forwarded.
    //   - SIGTERM, SIGHUP: forwarded, then SIGKILL after killAfterMs if the child still runs.
    const onSignal = (sig: NodeJS.Signals) => {
      if (exit) return finishNow(exit);
      if (sig === 'SIGBREAK') return undefined;
      if (sig === 'SIGINT') return stdinIsTTY ? undefined : send('SIGINT');
      return send(sig, { escalate: true });
    };
    const handlers: Array<[NodeJS.Signals, () => unknown]> = (['SIGINT', 'SIGTERM', 'SIGHUP', ...(platform === 'win32' ? ['SIGBREAK' as const] : [])] satisfies NodeJS.Signals[]).map((sig) => [sig, () => onSignal(sig)]);
    for (const [sig, h] of handlers) signals?.on?.(sig, h);
    // Our own output went away (the reader closed it): nobody can see the child's output any more. Stop it, and
    // drain what is left into nothing (a paused stream would wait for a 'drain' that never comes).
    let outputDead = false;
    const outputGone = () => {
      outputDead = true;
      send('SIGTERM', { escalate: true });
      for (const [, r] of pipes) r.resume();
    };
    const sinks = [stdout, stderr].filter((s): s is Sink & ListenedSink => typeof s?.on === 'function');
    for (const s of sinks) s.on('error', outputGone);

    const settle = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(grace);
      clearTimeout(killTimer);
      for (const [sig, h] of handlers) signals?.removeListener?.(sig, h);
      for (const s of sinks) s.removeListener('error', outputGone);
      fn();
    };
    const exitCode = (e: ChildExit) => exitCodeOf(e.code, e.signal);
    const maybeDone = () => {
      const e = exit;
      if (e && open === 0) settle(() => resolve(exitCode(e)));
    };
    /** Stop reading the child's pipes and end the redactors (they flush what they hold). */
    const closePipes = () => {
      for (const [src, r] of pipes) {
        src.unpipe(r);
        src.destroy();
        if (!r.writableEnded) r.end();
      }
    };
    /** A signal after the exit: return now with the exit code. */
    const finishNow = (e: ChildExit) => {
      closePipes();
      settle(() => resolve(exitCode(e)));
    };
    // After the exit, a descendant may still hold the pipes open (no EOF ever comes): once no output has moved
    // for CLOSE_GRACE_MS, end the streams ourselves. A slow reader (paused for backpressure) is not that case.
    const endPipes = () => {
      if (pipes.some(([, r]) => r.isPaused())) return armGrace();
      closePipes();
    };
    const armGrace = () => {
      clearTimeout(grace);
      if (!settled) grace = setTimeout(endPipes, CLOSE_GRACE_MS);
    };
    if (!tty) {
      for (const [src, dest] of [[child.stdout, stdout], [child.stderr, stderr]] as const) {
        if (!src) continue;
        const r = redactor.stream({ idleMs });
        open += 1;
        src.on('error', () => {});
        r.on('error', () => {});
        src.pipe(r);
        let waiting = false;
        r.on('data', (c) => {
          if (exit) armGrace();
          if (outputDead) return;
          if (dest.write(c) === false && typeof dest.once === 'function' && !waiting) {
            waiting = true;
            r.pause();
            dest.once('drain', () => {
              waiting = false;
              r.resume();
            });
          }
        });
        r.on('end', () => {
          open -= 1;
          maybeDone();
        });
        pipes.push([src, r]);
      }
    }
    child.on('error', (err: unknown) => {
      // Only a failure to start is fatal; a kill() failure (or one after the exit) leaves the exit code to decide.
      if (exit || field(err, 'syscall') === 'kill') return;
      settle(() => reject(spawnFailed(label, err)));
    });
    child.on('exit', (code, signal) => {
      exit = { code, signal };
      armGrace();
      maybeDone();
    });
  });
}

/** What brokerRun takes (see its comment). */
type BrokerRunOptions = {
  withCreds?: string[]; app?: string | null; tty?: boolean; cmd?: string; args?: string[]; cwd?: string;
  projectRoot?: string | null; cards: Cards; home: string; env?: Env;
  backends?: Backends; detectApp?: typeof defaultDetectApp; spawn?: SpawnImpl;
  stdout?: Sink; stderr?: Sink; platform?: string; exclude?: string[];
  idleMs?: number; signals?: EventEmitter; killAfterMs?: number; stdinIsTTY?: boolean; appPathOpts?: DetectOpts['appPathOpts'];
};

// ------------------------------------------------------------------------------------------ brokerRun

/**
 * Run one program with the named credentials in its environment and its output redacted.
 *
 * `withCreds`: credential names or provider ids (a provider id uses the project's choice of credential, as
 * `pixelriver http` does). Each field is injected under its card field's `env` name; the child gets
 * `{ ...env, ...injected }` and `env` itself is never modified. `app`: a provider id whose detected program
 * (`detectApp`) replaces `cmd`; `args` then go to it. `cmd`: a bare name (looked up on PATH, skipping `exclude`,
 * default `untrustedRoots(cwd)`) or a path (resolved against `cwd`). `tty`: inherit stdio, no redaction, a
 * warning on `stderr`. `stdout`/`stderr`: where the redacted output goes (anything with `write`). `signals`:
 * the emitter whose signals reach the child (default `process`): SIGTERM/SIGHUP are forwarded and escalate to
 * SIGKILL after `killAfterMs`; SIGINT is forwarded (once, no escalation) only when stdin is not a terminal
 * (`stdinIsTTY`, default `isatty(0)`), since a terminal already delivered Ctrl+C to the child; Windows SIGBREAK
 * is never forwarded; a signal after the child exited returns at once. `spawn` and `detectApp` are injectable. Under Codex a failing keyed run adds
 * one hint line about the sandbox network.
 *
 * Throws `CliError(message, 1|2, { error: { code, message, fix? } })` with code `nothing-to-inject`,
 * `target-invalid`, `unknown-provider`, `not-keyed`, `unreviewed-card`, `no-env`, `not-connected`,
 * `provider-mismatch`, `paid-call-unapproved`, `credential-unavailable`, `env-conflict`, `not-installed`, `app-bundle`,
 * `command-invalid`, `command-not-found`, `batch-refused` or `spawn-failed`; nothing is read from a key store before the
 * program is found and every gate has passed.
 * @returns the child's exit code (128 + n when a signal ended it)
 */
export async function brokerRun({
  withCreds = [], app = null, tty = false, cmd, args = [], cwd = process.cwd(), projectRoot = null, cards, home, env = process.env,
  backends = {}, detectApp = defaultDetectApp, spawn = nodeSpawn, stdout = process.stdout, stderr = process.stderr,
  platform = process.platform, exclude, idleMs = IDLE_FLUSH_MS, signals = process, killAfterMs = KILL_AFTER_MS, stdinIsTTY = isatty(0),
  appPathOpts = {},
  // the empty default has no cards or home, and never reads them: with no withCreds and no app, the nothing-to-inject
  // throw just below (services/run.mts:480) ends the call first
}: BrokerRunOptions = {} as BrokerRunOptions): Promise<number> {
  const names = [...new Set(Array.isArray(withCreds) ? withCreds : [withCreds])];
  const appId = app === undefined || app === null || app === '' ? null : app;
  if (names.length === 0 && appId === null) {
    throw runError('nothing-to-inject', 'pixelriver run needs --with <credential> (keys for the program) or --app <id> (a detected app)', {
      exit: 2,
      fix: 'pixelriver run --with <credential> -- <command> [args…], or pixelriver run --app <id> -- [args…]',
    });
  }
  if (!Array.isArray(args) || !args.every((a) => typeof a === 'string')) throw runError('command-invalid', 'program arguments must be strings', { exit: 2 });

  // 1. The program, before any key is read.
  const untrusted = exclude ?? untrustedRoots(cwd);
  const lookup = pathLookup({ env, platform, exclude: untrusted });
  const file = appId !== null ? await appProgram(appId, { cards, env, home, projectRoot, platform, lookup, detectApp, exclude: untrusted, appPathOpts }) : locate(cmd, { cwd, platform, lookup });
  const program = programFor(file);

  // 2. The keys, for their own cards only.
  const { injected, secrets } = await injectionFor(names, { cards, home, env, backends, projectRoot, platform });
  const redactor = makeRedactor([...secrets, ...envSecrets(cards, env, platform)]);

  // 3. Run it.
  if (tty) stderr.write(`${TTY_WARNING}\n`);
  const code = await runChild({
    spawnImpl: spawn,
    cmd: program.cmd,
    args: [...program.args, ...args],
    cwd,
    env: childEnv(env, injected, platform),
    tty: tty === true,
    stdout,
    stderr,
    redactor,
    idleMs,
    signals,
    platform,
    label: (platform === 'win32' ? path.win32 : path.posix).basename(file),
    killAfterMs,
    stdinIsTTY: stdinIsTTY === true,
  });
  if (code !== 0 && names.length > 0 && inCodex(env)) stderr.write(`${CODEX_HINT}\n`);
  return code;
}
