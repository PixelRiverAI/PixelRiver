// The PixelRiver gateway MCP server (`pixelriver mcp`). Under Codex's default sandboxes a shell command has no
// network (and, read-only, no OS key store), but a stdio MCP server that Codex starts can reach both. So the
// gateway runs PixelRiver's broker in its own process on the agent's behalf, with six tools:
//   - services_status: what the project can use (the `--brief` text plus the rows as JSON); with `setup: true`, the
//     view of `pixelriver services setup` instead (found, what to ask the user about per need, suggestions);
//   - service_http: one keyed request, with the arguments and every check of `pixelriver http`; files only inside the
//     project (`allowOutside` is never set and cannot be asked for);
//   - keys_add: on Windows, for an approved card, it starts the key page (detached, as `pixelriver keys add` does) and opens
//     it in the user's default browser itself; the result never holds the page address, its port or its token (the
//     Codex sandbox there was verified unable to read other processes' command lines, where the address travels to the
//     browser, or the user profile), the page never approves a card (`--approved-only`), and first-load binding makes
//     its token single-use. Elsewhere, for an unreviewed card, or when no browser opens, it answers `needs-user` with
//     the absolute `keys add` command the user runs in a terminal outside Codex. Every command relayed to the user is
//     absolute (relay.mts): no bare `pixelriver` or `node`;
//   - keys_wait: waits for a key page to end and reports the outcome (never its address);
//   - studio_open: opens the game's Studio in the user's browser, at what waits on them or at the new-game interview.
//     Like keys_add it opens the browser itself on Windows only, and its result never holds the page address: whoever
//     has it can approve and spend as the user. Elsewhere it answers `needs-user`;
//   - studio_reply: answers one question the user asked in the Studio interview, from a file in the project.
// There is no command runner and no file tool: the gateway must never become a way around the sandbox. So there is no
// tool for `pixelriver play` or `pixelriver playtest`: they build the game with its own Vite config, which is code the
// agent wrote.
//
// Protocol: newline-delimited JSON-RPC 2.0 on stdin/stdout (MCP stdio transport). stdout carries protocol
// messages only; diagnostics go to stderr, one redacted line each. Calls run concurrently (a polling
// service_http never blocks a ping or another call) and answer with their own ids. A bad line, a bad message or a
// failing call never stops the server; it exits when stdin ends.
//
// The project: Codex starts plugin servers in the plugin folder (cwd "." in .codex-mcp.json), so the server finds
// the game project, in order, from the client's MCP roots (asked once the client says `initialized`, when it
// advertises roots), from CODEX_WORKSPACE or PWD, from its own working directory, and from the workspace roots
// Codex names in each call's `_meta["x-codex-turn-metadata"]`; each must lie in a PixelRiver project (pixelriver/project.json
// there or above). codex-cli 0.153.1 gives no roots, no PWD and the plugin folder as cwd, so a call may
// also name its `project` (absolute; inside one of the call's Codex workspaces when it names any). Without a
// project, service_http is refused: the spend ledger and provenance records live in the project.
import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderHttp } from '../commands/http.mts';
import { APPROVED_ONLY_FLAG, checkKeyName, keyPageArgs, prepareKeyAdd, ticketGame, waitForKeyPage } from '../commands/keys.mts';
import { hooksLine, hooksStatus } from '../hooks/index.mts';
import { tabSeen } from '../listening.mts';
import { errorCode, errorMessage, field, isRecord } from '../guards.mts';
import { CliError, count as countOf, escapeLine } from '../output.mts';
import { getVersion } from '../paths.mts';
import { PROJECT_FILE, findProjectRoot } from '../project.mts';
import { ID_RE, loadCards } from './cards.mts';
import { readCredentials } from './credentials.mts';
import { renderBrief, servicesStatus, untrustedRoots } from './detect.mts';
import { pixelriverHome } from './home.mts';
import { GATEWAY_DENY_OUT_SEGMENTS, brokerHttp } from './http.mts';
import { commandBackend, envBackend, osBackend } from './keystore.mts';
import { findTicket, openBrowser, parseDuration, reopenedNote, startDetachedPage, ticketMayHoldUrl, updateTicket } from './pages.mts';
import { makeRedactor } from './redact.mts';
import { RELAY_WHERE, RELAY_WHERE_CODEX, approveRelay, homeCheck, keysAddRelay, relayOr } from './relay.mts';
import { paidApproval, projectTraits, renderSetup, resolveNeeds, setupResult } from './setup.mts';
import type { SetupResult } from './setup.mts';

/** Protocol versions the server speaks; the client's is echoed when it is one of them. */
export const SUPPORTED_PROTOCOL_VERSIONS: readonly unknown[] = Object.freeze(['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25']);
/** A project the gateway settled on: its root as the client named it, the root's real path, and how it was found. */
type ProjectPin = { root: string; real: string; via: string };
/** What project discovery answers: a pin, or none found. */
type Found = ProjectPin | { root: null; real: null; via: null };
/** The answer to a client that asks for a version not in the list. */
export const DEFAULT_PROTOCOL_VERSION = '2025-06-18';
const SERVER_NAME = 'pixelriver';
/**
 * Where the user runs a command the gateway relays, inside a sentence: outside Codex for a gateway Codex started
 * (`--host codex`), outside the agent's session for any other host or none.
 */
const outsideOf = (host: string | null) => (host === 'codex' ? 'in a terminal outside Codex' : "in a terminal outside the agent's session");

/**
 * Server instructions (at most 1500 characters) for a gateway started by `host`: what the tools are for and the rules
 * the agent keeps.
 */
export const instructionsFor = (host: string | null = null): string =>
  "PixelRiver services: status of this project's services and keyed requests without exposing keys. Call services_status first. " +
  'To set up services with the user, call it with setup: true (what was found, what to ask about, suggestions). ' +
  'It lists every capability with its state; use only ready, free or unverified ones and ask the user before anything else. ' +
  'Keys are never shown: use service_http for any request that needs a stored key (PixelRiver adds the key itself, only for the ' +
  "provider's own hosts, redacts the answer, keeps files inside the project and logs the call). When a key is missing or " +
  "refused, call keys_add. On Windows it opens a key page in the user's browser: ask them to paste the key there, then call " +
  'keys_wait. Otherwise it gives an absolute command: relay it exactly (never a bare pixelriver); the user runs it ' +
  `${outsideOf(host)}. Never ask for a key in chat and never put one in a file or a ` +
  'command. Shell commands in this session may have no network: make keyed calls through service_http, not pixelriver http. ' +
  'Open Studio with studio_open, not pixelriver home. ' +
  'If services_status says no project was found, start this client in the project folder (the one with pixelriver/project.json); under Codex the session workspace must contain the project. ' +
  'PixelRiver skills: reload one by opening its SKILL.md (listed as pixelriver:<name>), and delegate critics, reviews and audits with spawn_agent as pixelriver-build says.';
/** The instructions of a gateway Codex started. */
export const INSTRUCTIONS = instructionsFor('codex');
/** Longest input line read (a longer one is skipped whole). */
const MAX_LINE_BYTES = 8 * 1024 * 1024;
/** Calls running at once; one more is refused (busy) rather than queued. */
const MAX_IN_FLIGHT = 16;
/** Longest tool text returned; a longer answer is cut, with a note (for service_http: repeat it with `out`). */
const MAX_TEXT_CHARS = 200_000;
/** service_http's `timeout` is capped here, below the 900 s tool timeout the plugin manifest gives Codex. */
const GATEWAY_MAX_TIMEOUT_MS = 14 * 60_000;
/** How long keys_wait waits when the call gives no `timeout` (capped like service_http's). */
const KEYS_WAIT_DEFAULT_MS = 5 * 60_000;
/** Path segments the gateway refuses to write into (VCS and host/tool config dirs the sandbox protects). */
const DENY_OUT_SEGMENTS = GATEWAY_DENY_OUT_SEGMENTS;
/** The most one gateway service_http call may upload, and the budget across in-flight upload calls. */
const GATEWAY_MAX_UPLOAD_BYTES = 100 * 1024 * 1024;
const GATEWAY_UPLOAD_BUDGET = 256 * 1024 * 1024;
const ROOTS_TIMEOUT_MS = 5000;
/** At most this many unreviewed cards get an approve command in services_status. */
const MAX_APPROVE_LINES = 10;
/** How long to wait for the client's `initialized` before asking it for roots anyway. */
const INITIALIZED_WAIT_MS = 2000;
/** After stdin ends, how long calls still running get to finish before the server returns. */
const DRAIN_MS = 2000;

// Malformed lines are ignored (logged on stderr), never answered with a parse error.
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const SERVER_BUSY = -32000;

/** What tests (and nothing else) may inject into servicesStatus. */
const STATUS_DEPS = Object.freeze(['which', 'exists', 'isDir', 'listDir', 'probeHttp', 'run', 'runVersion', 'readClaude', 'readCodex', 'readOther', 'userHome', 'platform', 'timeoutMs', 'deepTimeoutMs']);
const NEED_ITEM_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
const MAX_NEED_ITEMS = 16;
const MAX_STRING = 64 * 1024;
/** `pixelriver http` flags named in broker messages, as the tool argument names. */
const FLAG_TO_ARG: Readonly<Record<string, string>> = Object.freeze({
  out: 'out', timeout: 'timeout', until: 'until', 'fail-on': 'failOn', every: 'every', body: 'body', 'data-file': 'dataFile',
  form: 'form', query: 'query', header: 'headers', 'content-type': 'contentType', capability: 'capability', purpose: 'purpose',
});
const FLAG_RE = new RegExp(`--(${Object.keys(FLAG_TO_ARG).join('|')})\\b`, 'g');

const isNonEmpty = (v: unknown): v is string => typeof v === 'string' && v !== '';
const BACKSTOP = makeRedactor([]);
/** One line: control, format and separator characters become spaces (never deleted), whitespace collapsed. */
const oneLine = (s: unknown) => String(s ?? '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim();
/** A client-chosen name in a message: one line, short. */
const shown = (s: unknown) => oneLine(typeof s === 'string' ? s : JSON.stringify(s) ?? String(s)).slice(0, 60);
/** A path in a message: one line, bounded. */
const shownPath = (p: unknown) => oneLine(p).slice(0, 300);
const hex4 = (n: number) => n.toString(16).padStart(4, '0');
/**
 * Compact JSON with C1 controls, format characters and line/paragraph separators escaped, so nothing invisible
 * reaches the agent raw and no line separator can split a protocol message for a client that splits on them.
 */
function safeJson(value: unknown) {
  return JSON.stringify(value).replace(/[\u007f-\u009f\p{Cf}\p{Zl}\p{Zp}]/gu, (c) => {
    const cp = c.codePointAt(0)!; // the regex matched this character, so there is one
    if (cp <= 0xffff) return `\\u${hex4(cp)}`;
    const off = cp - 0x10000;
    return `\\u${hex4(0xd800 + (off >> 10))}\\u${hex4(0xdc00 + (off & 0x3ff))}`;
  });
}
const argError = (message: string) => new CliError(message, 2, { error: { code: 'argument-invalid', fix: 'call tools/list for the arguments each tool takes' } });

// ------------------------------------------------------------------------------------------ tools

const DURATION_TEXT = 'a duration: a whole number with ms, s, m or h, such as 5s or 10m';
const PAIRS = (what: string) => ({ type: 'object', additionalProperties: { type: 'string' }, description: what });
const PROJECT = Object.freeze({
  type: 'string',
  description: 'Absolute path of the game project (your working directory), used only to disambiguate when the client declares several workspace roots and none is the project; it must lie inside one of them',
});

/**
 * The tool list, as tools/list returns it to the agent of `host` (two descriptions say where the user runs a relayed
 * command).
 */
export const toolsFor = (host: string | null = null) => Object.freeze([
  {
    name: 'services_status' as const,
    title: 'PixelRiver services status',
    description:
      'What this project can use right now, one row per capability: its state (ready, free, unverified, needs-key, invalid-key, ' +
      'needs-login, not-running, not-installed, unreviewed, stale), plan, credits, license flag and how to use it. Returns a short ' +
      'summary, then the rows (and which project the gateway found) as JSON. Reads key metadata, never values. Call it first, and ' +
      'again after the user adds a key. With setup: true it returns the view of `pixelriver services setup` instead: what is usable ' +
      'now grouped by where it comes from, per need the services to ask the user about (cost, free tier, license, how to ' +
      'connect) as one checklist, and the best ones they do not have yet (free first). It connects nothing.',
    inputSchema: {
      type: 'object',
      properties: {
        need: { type: 'string', description: 'Only rows for these kinds or provided needs, comma-separated (for example image-gen,sfx-gen); with setup, the needs to cover (default: the asset needs of the game traits, else every asset kind)' },
        setup: { type: 'boolean', description: 'Return the setup view (found, askAbout, checklist, suggest) for the setup conversation with the user' },
        traits: { type: 'string', description: 'With setup: the game traits, comma-separated (default: pixelriver/project.json traits)' },
        noQuestions: { type: 'boolean', description: 'With setup: the hands-off view (the user refused questions): nothing to ask, only what to build with' },
        project: PROJECT,
      },
      additionalProperties: false,
    },
    annotations: { title: 'PixelRiver services status', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'service_http' as const,
    title: 'Keyed service request',
    description:
      "Call a provider's HTTP API with its stored key, kept out of your chat, commands, files and logs: the request and checks of `pixelriver http`. PixelRiver adds the " +
      "card's auth headers only for the card's apiHosts (https), never for downloadHosts or redirects, refuses any other host and " +
      'any endpoint or parameter the card forbids, and any http(s) URL to another host in the request (a vendor would fetch it: send ' +
      'media inline as base64 data URLs), and redacts the answer. JSON comes back as text; a binary answer needs out (a file inside the project, with a provenance record ' +
      'in pixelriver/provenance/). until / failOn poll a job (GET every `every` until the match, the failure state or `timeout`, at most ' +
      '14m here). Files are read and written only inside the project. Every call is logged to .pixelriver/spend.jsonl. Errors come back ' +
      'with a code and a fix; not-connected and invalid-key mean the user must add a key, and unreviewed-card that the user must ' +
      `approve the card: the fix holds the absolute command to relay exactly (the user runs it ${outsideOf(host)}).`,
    inputSchema: {
      type: 'object',
      properties: {
        target: { type: 'string', description: "A provider id (uses this project's credential for it) or a credential name" },
        method: { type: 'string', description: 'HTTP method, such as GET or POST' },
        url: { type: 'string', description: "A path (resolved against the card's first apiHost, such as /v1/models) or a full https URL on one of the card's hosts" },
        body: { type: 'object', description: 'JSON request body (an object; JSON text in a string is accepted too). Not with GET or HEAD' },
        dataFile: { type: 'string', description: 'A file inside the project sent as the raw body (content type from its extension unless contentType)' },
        contentType: { type: 'string', description: 'Content type for dataFile or body' },
        form: PAIRS('Multipart form fields; a value @<path> uploads that file from inside the project'),
        query: PAIRS('Query parameters added to the URL'),
        headers: PAIRS("Extra request headers (never the card's auth headers)"),
        out: { type: 'string', description: 'Write the answer to this file inside the project (needed for a binary answer); relative to the project root' },
        until: { type: 'string', description: 'Poll until <dot.path>=<value>[|<value>…] matches, for example status=SUCCEEDED' },
        failOn: { type: 'string', description: 'Stop with an error when <dot.path>=<value>[|<value>…] matches, for example status=FAILED' },
        every: { type: 'string', description: `Polling interval, ${DURATION_TEXT} (default 5s)` },
        timeout: { type: 'string', description: `Deadline for the whole call, ${DURATION_TEXT} (default 10m, at most 14m here)` },
        capability: { type: 'string', description: 'The capability id this call is for (license note and ledger; default the first one on the card)' },
        purpose: { type: 'string', description: 'What the call is for, in a few words (kept in the spend ledger)' },
        replaces: { type: 'string', description: 'The task id of the call this one regenerates (the spend ledger links them)' },
        resend: { type: 'boolean', description: 'Send a request again although an identical paid call ended without a clear answer (in-flight / unclear-retry): only once you know no job was made' },
        project: PROJECT,
      },
      required: ['target', 'method', 'url'],
      additionalProperties: false,
    },
    annotations: { title: 'Keyed service request', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  },
  {
    name: 'keys_add' as const,
    title: 'Ask the user for a key',
    description:
      "Connect a provider that needs a key. On Windows, for an approved card, it opens a local key page in the user's default " +
      'browser and returns at once: tell the user a page opened and to paste their key there (it is checked with the provider ' +
      'and stored in the OS key store, out of your chat, commands, files and logs; the result holds no page address), then call keys_wait. Otherwise ' +
      '(another OS, a card the user has not approved, or no browser) it answers needs-user with the absolute command (node and ' +
      'the PixelRiver launcher by full path, keys add <name> --provider <id> --cwd <project>) for the user to run ' +
      `${outsideOf(host)}, from any folder: ` +
      'relay it exactly as given (never a bare pixelriver), then call keys_wait. Never ask for a key in chat.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Credential name: the provider id, or another name (such as openai-work) together with provider' },
        provider: { type: 'string', description: 'The provider card id (default: name)' },
        project: PROJECT,
      },
      required: ['name'],
      additionalProperties: false,
    },
    // Not read-only: on Windows it starts a key page and opens a tab in the user's
    // browser, and each call replaces the page the user may be typing into, so it is not idempotent either. With the
    // plugin's `default_tools_approval_mode: "writes"`, Codex may ask the user before it runs. It is not destructive: it
    // stores and approves nothing itself (only the user's paste stores a key) and deletes nothing.
    annotations: { title: 'Ask the user for a key', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'keys_wait' as const,
    title: 'Wait for a key page',
    description:
      'Wait until the key page for a credential ends and report the outcome: stored (valid or unverified, plan, credits), ' +
      'timeout, superseded or failed; pending when the wait ran out first (call it again). Use it after keys_add, or after the ' +
      'user ran the keys add command. It reads the page state only: never a key and never the page address.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'The credential name given to keys_add' },
        timeout: { type: 'string', description: `How long to wait, ${DURATION_TEXT} (default 5m, at most 14m)` },
        project: PROJECT,
      },
      required: ['name'],
      additionalProperties: false,
    },
    annotations: { title: 'Wait for a key page', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'studio_open' as const,
    title: 'Open Studio for the user',
    description:
      "Open this game's Studio in the user's default browser: at the first thing that waits on them (else its Home page), or with " +
      'interview: true at the new-game interview (a later round shows in the tab that is open, if one is). Use it where a shell command cannot (pixelriver home and pixelriver turn say ' +
      'so). The result holds no page address: tell the user Studio opened. Then wait with pixelriver turn wait --json in the ' +
      'shell: it hands over what they ask, send and approve there. With interview: true it gives the round. It opens the browser on Windows; on another OS it ' +
      'answers needs-user.',
    inputSchema: {
      type: 'object',
      properties: {
        interview: { type: 'boolean', description: 'Open the new-game interview (pixelriver home --interview)' },
        plan: { type: 'string', description: 'With interview: the proposal to send, a file directly under .pixelriver/ (such as .pixelriver/plan.json)' },
        project: PROJECT,
      },
      additionalProperties: false,
    },
    // Not read-only: it starts Studio's page server and opens a browser tab. It approves nothing.
    annotations: { title: 'Open Studio for the user', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'studio_reply' as const,
    title: 'Answer a Studio question',
    description:
      'Answer a question the user asked in the Studio interview (pixelriver turn wait handed it over, state chat): the same as ' +
      'pixelriver home --reply-to <id> --response <file>. It suggests draft edits only. Then run pixelriver turn wait again.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'The id pixelriver turn wait gave with the question' },
        response: { type: 'string', description: 'The answer, a JSON file directly under .pixelriver/ (such as .pixelriver/reply.json)' },
        project: PROJECT,
      },
      required: ['id', 'response'],
      additionalProperties: false,
    },
    annotations: { title: 'Answer a Studio question', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
]);
/** The tool list of a gateway Codex started. */
export const TOOLS = toolsFor('codex');
const TOOL_BY_NAME: ReadonlyMap<string, (typeof TOOLS)[number]> =new Map(TOOLS.map((t) => [t.name, t]));

/** How each argument is checked: string, boolean, json (any value but null), pairs (object of scalars, or k=v strings), duration. */
const ARG_KINDS: Readonly<Record<string, Readonly<Record<string, string>>>> = Object.freeze({
  services_status: { need: 'string', setup: 'boolean', traits: 'string', noQuestions: 'boolean', project: 'string' },
  service_http: {
    target: 'string', method: 'string', url: 'string', body: 'json', dataFile: 'string', contentType: 'string', form: 'pairs', query: 'pairs',
    headers: 'pairs', out: 'string', until: 'string', failOn: 'string', every: 'duration', timeout: 'duration', capability: 'string', purpose: 'string',
    replaces: 'string', resend: 'boolean', project: 'string',
  },
  keys_add: { name: 'string', provider: 'string', project: 'string' },
  keys_wait: { name: 'string', timeout: 'duration', project: 'string' },
  studio_open: { interview: 'boolean', plan: 'string', project: 'string' },
  studio_reply: { id: 'string', response: 'string', project: 'string' },
});
/** A `pairs` argument as checkArgs lets it through: an object of scalars, or a list of k=v strings. */
type PairsArg = Record<string, string | number | boolean> | string[];
/**
 * Each tool's arguments as checkArgs passes them, by ARG_KINDS: a string, a boolean, a duration (in ms), pairs or json
 * (any value); a required one is a non-empty string. Written by hand: keep it equal to ARG_KINDS and each tool's
 * inputSchema.required list, since nothing ties the three together.
 */
type ToolArgs = {
  services_status: { need?: string; setup?: boolean; traits?: string; noQuestions?: boolean; project?: string };
  service_http: {
    target: string; method: string; url: string; body?: unknown; dataFile?: string; contentType?: string; form?: PairsArg; query?: PairsArg;
    headers?: PairsArg; out?: string; until?: string; failOn?: string; every?: number; timeout?: number; capability?: string; purpose?: string;
    replaces?: string; resend?: boolean; project?: string;
  };
  keys_add: { name: string; provider?: string; project?: string };
  keys_wait: { name: string; timeout?: number; project?: string };
  studio_open: { interview?: boolean; plan?: string; project?: string };
  studio_reply: { id: string; response: string; project?: string };
};
/** A tool handler as startCall calls it: with the arguments checkArgs checked for that tool. */
type ToolHandler = (args: Record<string, unknown>, meta: unknown, signal: AbortSignal) => Promise<unknown>;

/** The arguments of a call, checked against the tool's declared ones. Values are never echoed, only names. */
function checkArgs(tool: { name: string; inputSchema: { required?: readonly string[] } }, raw: unknown) {
  const args = raw === undefined || raw === null ? {} : raw;
  if (!isRecord(args)) throw argError(`${tool.name} takes an object of named arguments`);
  const kinds = ARG_KINDS[tool.name];
  const known = Object.keys(kinds);
  for (const key of Object.keys(args)) {
    if (!Object.hasOwn(kinds, key)) throw argError(`${tool.name} does not take "${shown(key)}" (it takes ${known.join(', ')})`);
  }
  for (const key of tool.inputSchema.required ?? []) {
    if (args[key] === undefined || args[key] === null || args[key] === '') throw argError(`${tool.name} needs ${key}`);
  }
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) {
    if (value === undefined || value === null) continue;
    const kind = kinds[key];
    if (kind === 'string') {
      if (typeof value !== 'string') throw argError(`${tool.name}: ${key} must be a string`);
      if (value.length > MAX_STRING) throw argError(`${tool.name}: ${key} is too long`);
    } else if (kind === 'boolean') {
      if (typeof value !== 'boolean') throw argError(`${tool.name}: ${key} must be true or false`);
    } else if (kind === 'duration') {
      if (typeof value !== 'string') throw argError(`${tool.name}: ${key} must be ${DURATION_TEXT}`);
      try {
        out[key] = parseDuration(value);
      } catch {
        throw argError(`${tool.name}: ${key} must be ${DURATION_TEXT}`);
      }
      continue;
    } else if (kind === 'pairs') {
      const scalar = (v: unknown) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';
      const ok = isRecord(value) ? Object.values(value).every(scalar) : Array.isArray(value) && value.every((v) => typeof v === 'string');
      if (!ok) throw argError(`${tool.name}: ${key} must be an object of name: value strings`);
    }
    out[key] = value;
  }
  return out;
}

// ------------------------------------------------------------------------------------------ results

const textResult = (...texts: unknown[]) => ({ content: texts.map((text) => ({ type: 'text', text: clip(text) })) });
/** service_http's text: a cut answer can be fetched whole into a file with `out`. */
const httpTextResult = (text: unknown) => ({ content: [{ type: 'text', text: clip(text, OUT_HINT) }] });
const OUT_HINT = '; repeat the request with out: "<file in the project>" to keep the whole answer';

/** At most MAX_TEXT_CHARS characters (never half a surrogate pair), with a note when cut (plus `hint`). */
function clip(text: unknown, hint = '') {
  const s = String(text);
  if (s.length <= MAX_TEXT_CHARS) return s;
  let end = MAX_TEXT_CHARS;
  const code = s.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  return `${s.slice(0, end)}\n[truncated: ${s.length} characters in all${hint}]`;
}

/** Broker wording for the CLI, as the gateway's arguments: `--out` is `out`, and there is no --allow-outside here. */
const forGateway = (s: unknown) =>
  String(s ?? '')
    .replace(/,? or pass --allow-outside/g, ' (the gateway works only inside the project)')
    .replace(/,? or run it with --allow-outside/g, '')
    .replace(FLAG_RE, (_, flag) => FLAG_TO_ARG[flag]);

/** Errors whose fix is a command the user runs (built absolute by relay.mts). */
const RELAY_CODES = new Set(['not-connected', 'invalid-key', 'unreviewed-card']);

/**
 * A failed call as an MCP tool error (`isError: true`): `error: <code>: <message>`, then status and fix lines. A
 * missing or refused key, or an unreviewed card, points at what the user runs in their own terminal (`codex`: the
 * gateway runs under Codex, so that terminal is outside Codex).
 */
function errorResult(err: unknown, log: (text: unknown) => void, tool: string, platform = process.platform, codex = false) {
  if (err instanceof CliError) {
    const e = isRecord(err.details?.error) ? err.details.error : {};
    const code = isNonEmpty(e.code) ? e.code : err.code === 2 ? 'usage-error' : 'error';
    // Every line is one line: control and format characters are escaped, so an untrusted name cannot forge a
    // fix: or error: line. A relayed command is shown exactly (no flag rewording, spaces kept).
    const lines = [`error: ${code}: ${e.relay === true ? escapeLine(err.message) : oneLine(forGateway(err.message))}`];
    if (e.status !== undefined) lines.push(`status: ${oneLine(e.status)}`);
    if (e.state !== undefined) lines.push(`state: ${oneLine(e.state)}`);
    if (typeof e.retryAfter === 'number') lines.push(`retry after: ${e.retryAfter} s`);
    let fix = isNonEmpty(e.fix) ? e.fix : isNonEmpty(err.details?.fix) ? err.details.fix : '';
    if (code === 'network-blocked') {
      fix = 'the PixelRiver gateway itself could not reach the host: check the network or proxy (Codex forwards only some environment variables, such as PATH, to MCP servers)';
    }
    // A relayed command is shown as built (absolute paths, quoted; never altered by the one-line clean-up).
    if (fix) lines.push(`fix: ${e.relay === true ? escapeLine(fix) : oneLine(forGateway(fix))}`);
    if (RELAY_CODES.has(code) && tool !== 'keys_add') {
      const outside = codex ? 'in a terminal outside Codex' : "in a terminal outside the agent's session";
      // services.onOutOfCredits "stop" (a refused key): the user gets the command with the stop notice, nothing is retried
      if (e.onOutOfCredits === 'stop') lines.push(`The build stops: do not call keys_add or retry. Put the command in the fix in your stop notice, exactly as given (never a bare pixelriver): the user runs it ${outside}.`);
      else if (platform === 'win32' && code !== 'unreviewed-card') lines.push(`Call keys_add to open the key page in the user's browser, then keys_wait; then retry. (Or relay the command in the fix to the user exactly as given (never a bare pixelriver): they run it ${outside}.)`);
      else lines.push(`Relay the command in the fix to the user exactly as given (never a bare pixelriver): they run it ${outside}${codex ? ', not with its ! shell prefix' : ''}; then retry.`);
    }
    return { content: [{ type: 'text', text: clip(lines.join('\n')) }], isError: true };
  }
  log(`internal error: ${field(err, 'stack') || err}`);
  const message = BACKSTOP.redact(oneLine(errorMessage(err) ?? err)).slice(0, 300);
  return {
    content: [{ type: 'text', text: `error: internal-error: unexpected error in the PixelRiver gateway (${message})\nfix: retry once; if it fails again, tell the user (the gateway's stderr has the details)` }],
    isError: true,
  };
}

// ------------------------------------------------------------------------------------------ project

/** The PixelRiver project holding `dir` (the nearest pixelriver/project.json at or above it), else null. */
function pixelriverRootOf(dir: string) {
  try {
    const root = findProjectRoot(dir);
    return existsSync(path.join(root, PROJECT_FILE)) ? root : null;
  } catch {
    return null;
  }
}

/** The real path of `p` (symlinks and junctions resolved), or null when it cannot be resolved. */
function realOrNull(p: string) {
  try {
    return realpathSync.native(p);
  } catch {
    try {
      return realpathSync(p);
    } catch {
      return null;
    }
  }
}

/** On win32, a UNC (`\\server\share`, `//server/share`) or device (`\\?\…`, `\\.\…`) path: never touch it with fs. */
function isUncOrDevice(p: unknown) {
  return process.platform === 'win32' && /^[\\/]{2}/.test(String(p));
}

function fileUriPath(uri: unknown) {
  if (typeof uri !== 'string' || !/^file:/i.test(uri)) return null;
  try {
    return fileURLToPath(uri);
  } catch {
    return null;
  }
}

const caseFold = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p);
/** True when `child` is `parent` or lies under it (absolute paths; case-insensitive on Windows). */
function within(child: string, parent: string) {
  const rel = path.relative(caseFold(path.resolve(parent)), caseFold(path.resolve(child)));
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

/** Most workspace roots read from one call's metadata. */
const MAX_WORKSPACES = 32;
/**
 * The workspace roots Codex names in a tools/call's `_meta["x-codex-turn-metadata"].workspaces` (the git work
 * trees of the session; seen with codex-cli 0.153.1, which advertises no MCP roots and starts plugin servers in the
 * plugin folder). Absolute paths only; [] when the call carries none.
 * @param meta the call's `_meta`
 */
function codexWorkspaces(meta: unknown): string[] {
  const turn = isRecord(meta) ? meta['x-codex-turn-metadata'] : undefined;
  const spaces = isRecord(turn) && isRecord(turn.workspaces) ? Object.keys(turn.workspaces) : [];
  // Absolute, non-UNC/device paths only: a workspace root is a check gate, so it must never itself reach fs over
  // a network share, and never admit one.
  return spaces.filter((p) => typeof p === 'string' && p.length < 4096 && path.isAbsolute(p) && !isUncOrDevice(p)).slice(0, MAX_WORKSPACES);
}

// ------------------------------------------------------------------------------------------ server

/**
 * Serve the gateway on `input` / `output` until `input` ends (then calls still running get `drainMs` to finish).
 * `deps` (tests): `env` (default process.env), `cwd` (default process.cwd()), `host` (the host that started the server:
 * `pixelriver mcp --host`; it makes that host's own tools ready in services_status, and `codex` words every command
 * for the user as run outside Codex and reads the hooks' Codex runs; any other host or none gets wording for any agent),
 * `pluginRoot` (seed cards),
 * `loadCards({ home, projectRoot })`, `statusDeps` (servicesStatus probes), `backends`, `fetch`, `sleep`, `now`,
 * `maxLineBytes`, `maxInFlight`,
 * `drainMs`, `rootsTimeoutMs`; `platform` (default process.platform: whether keys_add opens the key page itself, on
 * win32 only), `startDetachedPage` and `openBrowser` (the key page and the browser keys_add starts).
 */
export function runMcpServer({ input = process.stdin, output = process.stdout, stderr = process.stderr, deps = {} }: { input?: NodeJS.ReadableStream; output?: { write(s: string): unknown; on?(event: 'error', listener: (err: unknown) => void): unknown }; stderr?: { write(s: string): any }; deps?: Record<string, any> } = {}): Promise<void> {
  const env = deps.env ?? process.env;
  const host = typeof deps.host === 'string' ? deps.host : null;
  const underCodex = host === 'codex';
  /** Where the user runs a relayed command. */
  const relayWhere = underCodex ? RELAY_WHERE_CODEX : RELAY_WHERE;
  /** The same, short, inside a sentence. */
  const outsideText = outsideOf(host);
  /** What initialize and tools/list answer, worded for the host. */
  const instructions = instructionsFor(host);
  const tools = toolsFor(host);
  const cwd = path.resolve(deps.cwd ?? process.cwd());
  const maxLineBytes = deps.maxLineBytes ?? MAX_LINE_BYTES;
  const maxInFlight = deps.maxInFlight ?? MAX_IN_FLIGHT;
  const drainMs = deps.drainMs ?? DRAIN_MS;
  const rootsTimeoutMs = deps.rootsTimeoutMs ?? ROOTS_TIMEOUT_MS;
  const statusDeps = Object.fromEntries(STATUS_DEPS.filter((k) => deps.statusDeps?.[k] !== undefined).map((k) => [k, deps.statusDeps[k]]));
  // The gateway opens key pages itself only on Windows, where the Codex sandbox was verified unable to read other
  // processes' command lines (the page address travels to the browser there) or the user profile (2026-10-14).
  const platform = deps.platform ?? process.platform;
  const startPage = deps.startDetachedPage ?? startDetachedPage;
  const openPage = deps.openBrowser ?? openBrowser;

  let closed = false;
  let ending = false;
  const log = (text: unknown) => {
    try {
      stderr.write(`pixelriver mcp: ${BACKSTOP.redact(String(text).replace(/\r?\n\s*/g, ' | '))}\n`);
    } catch {
      // diagnostics are best effort
    }
  };
  const write = (msg: unknown) => {
    if (closed) return;
    try {
      output.write(`${safeJson(msg)}\n`);
    } catch (err) {
      log(`stdout write failed (${errorCode(err) || 'error'})`);
    }
  };
  const reply = (id: unknown, result: unknown) => write({ jsonrpc: '2.0', id, result });
  const replyError = (id: unknown, code: number, message: string) => write({ jsonrpc: '2.0', id, error: { code, message } });

  // ---- client state
  let clientRoots = false;
  let initialized = false;
  let markInitialized: () => void;
  const initializedSeen = new Promise<void>((resolve) => (markInitialized = resolve));

  // ---- requests the server sends (roots/list)
  let outSeq = 0;
  const pending = new Map<string, { resolve: (value: unknown) => void; reject: (reason: unknown) => void; timer: ReturnType<typeof setTimeout> }>();
  function clientRequest(method: string, params: unknown, timeoutMs: number): Promise<unknown> {
    const id = `pixelriver-${++outSeq}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`${method} timed out after ${timeoutMs} ms`));
      }, timeoutMs);
      timer.unref?.();
      pending.set(id, { resolve, reject, timer });
      write({ jsonrpc: '2.0', id, method, params });
    });
  }
  function onResponse(msg: Record<string, unknown>) {
    const entry = typeof msg.id === 'string' ? pending.get(msg.id) : undefined;
    if (!entry) return void log('ignored a response to no request of ours');
    pending.delete(msg.id as string); // entry exists only when msg.id is a string
    clearTimeout(entry.timer);
    if (isRecord(msg.error)) entry.reject(new Error(`the client answered with error ${shown(msg.error.code)}: ${shown(msg.error.message)}`));
    else entry.resolve(msg.result);
  }

  // ---- the project
  let projectPromise: Promise<Found> | null = null;
  /** The session's project when a call gave it (Codex workspaces or a project argument); cleared when the client's roots change. The REAL path is pinned so a later swap of the folder for a link is caught. */
  let pinned: ProjectPin | null = null; // { root, real, via }
  const project = () => (projectPromise ??= findProject());
  /** The public shape (root + via); callers never see the pinned real path. */
  const shapeOf = (p: Found | null) => (p && p.root ? { root: p.root, via: p.via } : { root: null, via: null });
  async function findProject(): Promise<Found> {
    const found = (root: string, via: string) => {
      const real = realOrNull(root) ?? root;
      log(`project ${root} (found via ${via})`);
      return { root, real, via };
    };
    if (clientRoots) {
      if (!initialized) await Promise.race([initializedSeen, new Promise((r) => setTimeout(r, INITIALIZED_WAIT_MS).unref?.())]);
      try {
        const res = await clientRequest('roots/list', {}, rootsTimeoutMs);
        for (const r of Array.isArray(field(res, 'roots')) ? (field(res, 'roots') as unknown[]) : []) {
          const dir = fileUriPath(field(r, 'uri'));
          const root = dir ? pixelriverRootOf(dir) : null;
          if (root) return found(root, 'roots');
        }
        log('no client root is in a PixelRiver project');
      } catch (err) {
        log(`roots/list failed (${errorMessage(err) ?? err}); trying the environment and the working directory`);
      }
    }
    for (const name of ['CODEX_WORKSPACE', 'PWD']) {
      const v = env[name];
      if (isNonEmpty(v) && path.isAbsolute(v)) {
        const root = pixelriverRootOf(v);
        if (root) return found(root, `env ${name}`);
      }
    }
    const root = pixelriverRootOf(cwd);
    if (root) return found(root, 'cwd');
    log(`no PixelRiver project from the client roots (${clientRoots ? 'asked' : 'not offered'}), CODEX_WORKSPACE, PWD or the working directory ${cwd}; each call's Codex workspaces and project argument are tried next`);
    return { root: null, real: null, via: null };
  }

  /**
   * Re-verify a project the session already settled on (TOCTOU): its REAL path must be unchanged since it was
   * pinned, and — when it was pinned from a call's workspaces and the current call names workspaces — still inside
   * one of them. A swap of the pinned folder (or a subdirectory of it) for a junction is caught here.
   * @param spaces the current call's workspace roots
   */
  function verifyStable(cur: { root: string; real: string; via: string }, spaces: string[]) {
    const nowReal = realOrNull(cur.root);
    if (!nowReal || caseFold(nowReal) !== caseFold(cur.real)) {
      throw new CliError(`the project folder ${shownPath(cur.root)} changed since this session started using it`, 1, {
        error: { code: 'project-changed', fix: 'do not move or relink the project while the gateway runs; start a new session if the project moved' },
      });
    }
    const fromCall = cur.via === 'argument' || cur.via === 'codex workspace';
    if (fromCall && spaces.length) {
      const spacesReal = spaces.map((w) => realOrNull(w) ?? w);
      if (!spacesReal.some((w) => within(cur.real, w))) {
        throw new CliError(`the project ${shownPath(cur.root)} is no longer inside this session's workspaces`, 1, {
          error: { code: 'project-changed', fix: 'work inside the project folder Codex reports as a workspace' },
        });
      }
    }
    return cur;
  }

  /**
   * The project for one call. The gateway serves ONE project per session: the server's own (roots, env, cwd), else
   * the first one a call gave it (the first Codex workspace of the call that is in a PixelRiver project, or a `project`
   * argument). A `project` argument is accepted ONLY when the call also names Codex workspaces: it must be an
   * absolute, non-UNC/device path that lies LEXICALLY inside one of the workspaces (checked before any fs call, so
   * the gateway never probes outside them), is a PixelRiver project whose REAL path is also inside a workspace (so a
   * junction out of the workspace cannot smuggle another project), and the session's project when there already is
   * one. The pinned project's real path is re-verified on every call. Anything else is refused, never ignored.
   */
  async function projectFor(explicit: unknown, meta: unknown): Promise<Found> {
    const spaces = codexWorkspaces(meta);
    const base = await project();
    const current = base.root ? base : pinned;
    if (explicit !== undefined) {
      if (typeof explicit !== 'string' || !path.isAbsolute(explicit) || isUncOrDevice(explicit)) {
        throw argError('project must be an absolute, non-UNC path: the game folder (your working directory)');
      }
      // A project argument is only a disambiguator among the call's workspaces: without workspaces it is refused,
      // and discovery falls back to roots/env/cwd (so a call cannot name an arbitrary folder as the project).
      if (spaces.length === 0) {
        throw new CliError('the project argument needs the call to carry its workspace roots (Codex sends them); the gateway will not take an arbitrary folder', 1, {
          error: { code: 'project-no-workspace', fix: 'start the client in the project folder; for Codex the session workspace must contain the project' },
        });
      }
      // Lexical workspace containment FIRST, before any filesystem probe, so the gateway never stats a path
      // outside the declared workspaces (no existence oracle).
      const lex = path.resolve(explicit);
      if (!spaces.some((w) => within(lex, path.resolve(w)))) {
        throw new CliError(`${shownPath(explicit)} is outside this session's workspaces, so the gateway does not use it`, 1, {
          error: { code: 'project-outside-workspace', fix: `pass the project you are working in (inside ${spaces.map(shownPath).join(' or ')})` },
        });
      }
      const root = pixelriverRootOf(explicit);
      if (!root) {
        throw new CliError(`${shownPath(explicit)} is not in a PixelRiver project (no pixelriver/project.json there or above)`, 1, {
          error: { code: 'no-project', fix: 'pass the game folder that holds pixelriver/project.json (pixelriver init creates it)' },
        });
      }
      // Containment by REAL path, project-inside-a-workspace direction only (a workspace that is a sub-tree of the
      // project must not admit the whole project).
      const rootReal = realOrNull(root) ?? root;
      const spacesReal = spaces.map((w) => realOrNull(w) ?? w);
      if (!spacesReal.some((w) => within(rootReal, w))) {
        throw new CliError(`${shownPath(explicit)} resolves outside this session's workspaces, so the gateway does not use it`, 1, {
          error: { code: 'project-outside-workspace', fix: `pass the project you are working in (inside ${spaces.map(shownPath).join(' or ')})` },
        });
      }
      if (current) {
        verifyStable(current, spaces);
        if (caseFold(current.real) !== caseFold(rootReal)) {
          throw new CliError(`this session already works in ${shownPath(current.root)}; the gateway serves one project per session`, 1, {
            error: { code: 'project-mismatch', fix: 'leave project out (or pass that folder); for another project, start a new session there' },
          });
        }
        return current;
      }
      pinned = { root, real: rootReal, via: 'argument' };
      log(`project ${root} (named by a call)`);
      return pinned;
    }
    if (current) return verifyStable(current, spaces);
    for (const w of spaces) {
      const wReal = realOrNull(w) ?? w;
      const root = pixelriverRootOf(w);
      if (root) {
        const rootReal = realOrNull(root) ?? root;
        // Only pin a project the workspace CONTAINS; never an ancestor project of the workspace.
        if (!within(rootReal, wReal)) continue;
        pinned = { root, real: rootReal, via: 'codex workspace' };
        log(`project ${root} (found via the Codex workspaces of a call)`);
        return pinned;
      }
    }
    return base;
  }

  // ---- tools
  const home = () => pixelriverHome(env);
  /** The real path of the call's project, refused when none was found; `why`: what the tool needs it for. */
  const requireProject = async (project: string | undefined, meta: unknown, why: string): Promise<string> => {
    const proj = await projectFor(project, meta);
    if (proj.root) return proj.real; // the pinned REAL path: what is written goes there
    // When the call carried workspace roots but none contained the project, naming it with `project` (inside a
    // workspace) is the remedy; without workspaces, the client must start in the project folder.
    const hasWorkspaces = codexWorkspaces(meta).length > 0;
    throw new CliError(`no PixelRiver project found for this call, so ${why}`, 1, {
      error: {
        code: 'no-project',
        fix: hasWorkspaces
          ? 'pass "project": "<absolute path of the game folder with pixelriver/project.json>", inside one of this session\'s workspaces'
          : 'start the client in the project folder (with pixelriver/project.json; pixelriver init creates it); for Codex the session workspace must contain the project',
      },
    });
  };
  /** What the gateway relays from: the home, the project, the session's workspaces; a home inside them is refused. */
  const relayCtx = (h: string, root: string | null, meta: unknown) => ({ home: h, env, projectRoot: root, workspaces: codexWorkspaces(meta), refuse: true, where: relayWhere });
  /** The absolute approve command for each unreviewed card in the status rows (what the user runs; never a bare pixelriver). */
  const approveLines = (rows: unknown, h: string, root: string | null, meta: unknown) => {
    const ids = [...new Set((Array.isArray(rows) ? rows : []).filter((r) => r?.review === 'unreviewed' && ID_RE.test(String(r.provider))).map((r) => r.provider))].slice(0, MAX_APPROVE_LINES);
    if (ids.length === 0) return [];
    return [`Unreviewed cards: the user approves one by running its command ${relayWhere} (relay it exactly as given):`, ...ids.map((id) => `  ${id}: ${relayOr(() => approveRelay(id, relayCtx(h, root, meta)))}`)];
  };
  const cardsFor = (h: string, projectRoot: string | null) =>
    deps.loadCards ? deps.loadCards({ home: h, projectRoot }) : loadCards({ home: h, projectRoot, ...(deps.pluginRoot ? { pluginRoot: deps.pluginRoot } : {}) });

  const handlers = {
    async services_status(args: ToolArgs['services_status'], meta: unknown) {
      const listArg = (name: 'need' | 'traits', example: string) => {
        // called only after args[name] !== undefined (both calls below)
        const items = [...new Set(args[name]!.split(',').map((s) => s.trim()).filter(Boolean))];
        if (items.length === 0 || items.length > MAX_NEED_ITEMS || !items.every((s) => NEED_ITEM_RE.test(s))) {
          throw argError(`services_status: ${name} takes up to ${MAX_NEED_ITEMS} comma-separated names made of letters, digits, '.', '_' and '-' (for example ${example})`);
        }
        return items;
      };
      let need;
      if (args.need !== undefined) need = listArg('need', 'image-gen,sfx-gen').join(',');
      if (args.traits !== undefined && args.setup !== true) throw argError('services_status: traits goes with setup: true');
      if (args.noQuestions !== undefined && args.setup !== true) throw argError('services_status: noQuestions goes with setup: true');
      const traitsArg = args.traits !== undefined ? listArg('traits', '2d,pixel-art') : null;
      const proj = await projectFor(args.project, meta);
      const root = proj.real ?? proj.root;
      const h = home();
      const cards = cardsFor(h, root);
      if (args.setup === true) {
        // The setup view of `pixelriver services setup`, for the same pinned project; detection only (no deep, no commands).
        // `host` is the host that started this server (it words the MCP connect step); `gateway: true` sends keys
        // through keys_add and keys_wait whoever that host is.
        const errors: NonNullable<Parameters<typeof projectTraits>[1]> = [];
        const traits = traitsArg ?? projectTraits(proj.root ? root : null, errors);
        const { needs, needsFrom } = resolveNeeds({ need: need ? need.split(',') : null, traits });
        const status = await servicesStatus({ cards, home: h, projectRoot: root, exclude: untrustedRoots(root ?? cwd), env, host, deep: false, ...statusDeps });
        let credentials = {};
        try {
          credentials = readCredentials(h); // metadata only, never values
        } catch {
          // status reports an unreadable keys.json
        }
        const data: SetupResult = setupResult({ rows: status.rows, errors: [...status.errors, ...errors], cards, credentials, needs, needsFrom, traits, traitsFrom: traitsArg ? 'flag' : traits.length ? 'project' : 'none', host, gateway: true });
        if (args.noQuestions === true) data.handsOff = 'noQuestions';
        const paid = paidApproval(proj.root ? root : null, { env, home: h });
        if (paid) data.paid = paid;
        const where = proj.root ? `project: ${proj.root} (found via ${proj.via})` : 'project: none found (traits default to none; pass "project" to read the game\'s traits)';
        // Every command for the user is absolute (relay.mts), as in plain status: never a bare `pixelriver`.
        const relays = approveLines(status.rows, h, root, meta);
        // the relay lines as printed (each names the card, then its PowerShell and Command Prompt forms)
        const userRelays = relays.slice(1).map((l) => l.trim());
        return textResult([renderSetup(data), where, ...relays].join('\n'), safeJson({ project: shapeOf(proj), ...data, ...(userRelays.length ? { userRelays } : {}) }));
      }
      // `deep` is not offered: it runs the cards' version/login commands, which would run outside the sandbox from
      // the gateway process. Status here is detection only (no commands).
      const result = await servicesStatus({ cards, home: h, projectRoot: root, exclude: untrustedRoots(root ?? cwd), env, host, need, deep: false, ...statusDeps });
      const noneFound = codexWorkspaces(meta).length > 0
        ? 'project: none found (none of this session\'s workspaces holds pixelriver/project.json). Pass "project": "<absolute path of the game folder>", inside one of the workspaces. service_http is refused without a project'
        : 'project: none found (the gateway looked at the client roots, CODEX_WORKSPACE, PWD and its working directory). Start the client in the project folder; for Codex the session workspace must contain the project. service_http is refused without a project';
      const where = proj.root ? `project: ${proj.root} (found via ${proj.via})` : noneFound;
      const brief = [
        renderBrief(result),
        where,
        // whether PixelRiver's hooks run under this host in this project (Codex runs plugin hooks only after the user trusts
        // them in /hooks): only this host's runs count, since another host runs its PixelRiver hooks in a shared project
        // proj.root set: proj is a pin, so root is its real path
        ...(proj.root ? [hooksLine(hooksStatus(root!, host ? { host } : {}))] : []),
        result.rows.some((r) => r.keyIssue)
          ? 'For keyed requests use service_http. Check services_status with setup: true before opening a key page. Resolve any account conflicts first.'
          : platform === 'win32'
          ? `In this session: keyed requests with service_http; for a missing or refused key call keys_add (it opens a key page in the user's browser, or gives the absolute command the user runs ${outsideText}), then keys_wait; the rows below are the full status.`
          : `In this session: keyed requests with service_http; for a missing or refused key call keys_add: it gives the absolute command the user runs ${outsideText}; then keys_wait; the rows below are the full status.`,
        ...approveLines(result.rows, h, root, meta),
      ].join('\n');
      return textResult(brief, safeJson({ project: shapeOf(proj), rows: result.rows, errors: result.errors }));
    },

    async service_http(args: ToolArgs['service_http'], meta: unknown, signal: AbortSignal) {
      const root = await requireProject(args.project, meta, 'service_http does not run: its files, spend ledger and provenance records live in the project');
      const h = home();
      const cards = cardsFor(h, root);
      const backends = deps.backends ?? { os: osBackend({ env, home: h }), env: envBackend({ env }), command: commandBackend({ env }) };
      const limit = deps.maxTimeoutMs ?? GATEWAY_MAX_TIMEOUT_MS;
      const capped = args.timeout !== undefined && args.timeout > limit;
      // Uploads: reserve this call's per-call cap against the session budget, so concurrent uploads cannot
      // exhaust memory; non-upload calls reserve nothing.
      const uploadCap = deps.maxUploadBytes ?? GATEWAY_MAX_UPLOAD_BYTES;
      const budget = deps.uploadBudget ?? GATEWAY_UPLOAD_BUDGET;
      const willUpload = isNonEmpty(args.dataFile) || (isRecord(args.form) && Object.keys(args.form).length > 0) || (Array.isArray(args.form) && args.form.length > 0);
      if (willUpload && uploadReserved + uploadCap > budget) {
        throw new CliError('the gateway is already handling as much upload data as it allows at once', 1, {
          error: { code: 'upload-budget', fix: 'wait for an in-flight upload to finish, then retry' },
        });
      }
      if (willUpload) uploadReserved += uploadCap;
      try {
        const result = await brokerHttp({
          target: args.target,
          method: args.method,
          url: args.url,
          body: args.body,
          dataFile: args.dataFile,
          contentType: args.contentType,
          form: args.form,
          query: args.query,
          headers: args.headers,
          out: args.out,
          until: args.until,
          failOn: args.failOn,
          every: args.every,
          timeout: capped ? limit : args.timeout,
          capability: args.capability,
          purpose: args.purpose,
          resend: args.resend === true,
          replaces: args.replaces,
          allowOutside: false, // never: the gateway runs outside the sandbox, so its files stay in the project
          relayOptions: { workspaces: codexWorkspaces(meta), refuse: true, where: relayWhere }, // the host's wording
          requireApproved: true, // any card the user has not approved is refused, whatever its auth kind
          denyOutSegments: DENY_OUT_SEGMENTS,
          scratchNoLinks: true, // refuse a .pixelriver that is a symlink/junction before writing the ledger or provenance
          snapshotBalance: true, // a credit provider's balance before the project's first paid call (pixelriver services spend)
          maxUploadBytes: uploadCap,
          signal,
          projectRoot: root,
          cwd: root,
          cards,
          home: h,
          env,
          backends,
          ...(deps.fetch ? { fetch: deps.fetch } : {}),
          ...(deps.sleep ? { sleep: deps.sleep } : {}),
          ...(deps.now ? { now: deps.now } : {}),
        });
        let text = renderHttp(result, root, { env });
        if (capped) text += `\nnote: timeout capped at ${Math.round(limit / 60_000)}m in the gateway (its tool timeout is 15m); call again to keep polling`;
        return httpTextResult(text);
      } finally {
        if (willUpload) uploadReserved -= uploadCap;
      }
    },

    async keys_add(args: ToolArgs['keys_add'], meta: unknown) {
      const name = checkKeyName(args.name);
      if (args.provider !== undefined && !ID_RE.test(args.provider)) throw argError('keys_add: provider is a provider card id (lowercase letters, digits and dashes)');
      const providerId = args.provider ?? name;
      const proj = await projectFor(args.project, meta);
      const h = home();
      // The command the user runs in their own terminal (under Codex: outside it, so key entry starts outside the
      // sandbox). It is absolute: a bare `pixelriver` is not on the user's PATH, and cmd.exe would run a `pixelriver.cmd`
      // planted in the project. A home inside the project or a workspace is refused.
      const needsUser = (why = '') =>
        new CliError(`${why}Ask the user to run this ${relayWhere}: ${keysAddRelay(name, providerId, relayCtx(h, proj.root, meta))}. ${underCodex ? 'Key entry must start outside the sandbox.' : 'The key goes only into the page it opens, never into the chat.'}`, 1, {
          error: {
            code: 'needs-user',
            relay: true,
            fix: 'relay the command exactly as given (never a bare pixelriver or node): it opens a local page where the user pastes the key; it is checked with the provider and stored in the OS key store. Then call keys_wait. Never ask for the key in chat.',
          },
        });
      if (platform !== 'win32') throw needsUser();

      // Windows: the gateway starts the key page and opens it in the user's browser itself. The page address (and its
      // token) goes only to the browser launch, never into this result; the page is pinned to the card, serves only an
      // approved card and never approves one (--approved-only), and first-load binding makes its token single-use.
      homeCheck(relayCtx(h, proj.root, meta)); // a home the agent can write holds the tickets and approvals: refused
      const root = proj.real ?? proj.root;
      const cards = cardsFor(h, root);
      const { card, pageFlags } = await prepareKeyAdd({ home: h, cwd: root ?? h, name, providerId, os: () => deps.backends?.os ?? osBackend({ env, home: h }), cards });
      if (card.review !== 'approved') {
        throw needsUser(`The provider card "${shown(card.id)}" is not approved yet, so PixelRiver does not open its key page for you: the page this command opens shows the user what the card may do, and pasting the key there approves it. `);
      }
      const page = await startPage({ home: h, kind: 'key', name, args: keyPageArgs({ ...pageFlags, [APPROVED_ONLY_FLAG]: '1' }), payload: { provider: card.id, card: pageFlags.card, ...ticketGame(root ?? h) }, cwd: root ?? h, env });
      const browser = await openPage(page.url, { env, cwd: root ?? cwd });
      // Without a browser nobody can reach the page (its address is not handed out here), except a test harness that
      // reads it from a test run's ticket: end it, and give the user the command instead.
      if (!browser.ok && !(browser.skipped && ticketMayHoldUrl(env))) {
        try {
          const found = findTicket(h, page.id);
          if (found) updateTicket(found.file, page.id, { state: 'failed', error: 'no browser could be opened for this key page', finishedAt: new Date().toISOString() }, { ifPending: true });
        } catch {
          // the page still ends at its timeout
        }
        throw needsUser(`No browser could be opened for the key page (${browser.skipped ? 'PIXELRIVER_NO_BROWSER=1' : oneLine(browser.error)}), so it was closed. `);
      }
      // The agent reads the same result either way: in a test or unattended run (CI, automation) a scripted user is
      // the browser, and nothing about the run may reach the agent under test. Only the gateway's stderr says which.
      if (!browser.ok) log(`key page for ${shown(name)} started without a browser (PIXELRIVER_NO_BROWSER=1 in a test run: its harness reads the address from the ticket)`);
      const what = shown(typeof card.name === 'string' && card.name.trim() ? card.name : card.id);
      const titled = what === card.id ? what : `${what} (${card.id})`; // the page shows the provider id next to the cosmetic name
      return textResult(
        `A key page for ${what} opened in the user's browser. Ask the user to paste their ${what} key there (the page is titled "Connect ${titled}"); the page checks it with the provider and stores it in the OS key store (it stays out of your chat, commands, files and logs). Then call keys_wait with name "${name}" to see the result (or services_status). Never ask for the key in chat.`,
        safeJson({ page: 'opened', name, provider: card.id }),
      );
    },

    async keys_wait(args: ToolArgs['keys_wait'], meta: unknown, signal: AbortSignal) {
      const name = checkKeyName(args.name);
      const proj = await projectFor(args.project, meta);
      const limit = deps.maxTimeoutMs ?? GATEWAY_MAX_TIMEOUT_MS;
      const timeoutMs = Math.min(args.timeout ?? KEYS_WAIT_DEFAULT_MS, limit);
      let r;
      try {
        // never the page address, not even from a test run's ticket
        r = await waitForKeyPage({ home: home(), cwd: proj.real ?? proj.root ?? cwd, name, timeoutMs, includeUrl: false, signal });
      } catch (err) {
        if (err instanceof CliError && err.details?.error?.code === 'keys-no-page') {
          throw new CliError(`no key page for "${name}"`, 1, { error: { code: 'keys-no-page', fix: 'confirm the account with services_status in the original project (setup: true). If you relayed a command, check whether the user ran it' } });
        }
        throw err;
      }
      const d = r.data;
      const texts: Record<string, string> = {
        pending: `${name}: still waiting for the user to paste the key (${d.opened ? 'the page is open in their browser' : 'the page has not been opened yet'}). Call keys_wait again.`,
        timeout: `${name}: the key page timed out. Nothing was stored. If the user still wants to connect, confirm the account with services_status in the original project (setup: true).`,
        superseded: `${name}: this key page was replaced by a newer one; call keys_wait again to wait for that one.`,
        failed: `${name}: the key page failed: ${oneLine(d.error ?? 'unknown error')}`,
      };
      const text = d.state === 'done' ? r.text : `${texts[d.state] ?? `${name}: ${d.state}`}${d.reopened ? ` Note: ${reopenedNote(d.reopened)}.` : ''}`;
      // state, plan and the extracted values; the fingerprint is left out (nothing here needs it), though keys.json and
      // the page's ticket, which a sandboxed agent may read, record it
      const credential = d.credential && typeof d.credential === 'object' ? Object.fromEntries(Object.entries(d.credential).filter(([k]) => k !== 'fingerprint')) : d.credential;
      return textResult(text, safeJson({ ...d, credential }));
    },

    async studio_open(args: ToolArgs['studio_open'], meta: unknown) {
      if (args.plan !== undefined && args.interview !== true) throw argError('studio_open: plan needs interview: true');
      const root = await requireProject(args.project, meta, 'there is no Studio to open');
      const h = home();
      homeCheck(relayCtx(h, root, meta)); // a home the agent can write holds Studio's page ticket and the approvals: refused
      const command = `pixelriver home${args.interview ? ` --interview${args.plan ? ` --plan ${shown(args.plan)}` : ''}` : ''}`;
      const needsUser = (why: string) =>
        new CliError(why, 1, { error: { code: 'needs-user', fix: `run ${command} in the shell, outside the sandbox with the user's approval, and end your message with the link line it prints` } });
      const [{ homeAlive, ownerLink }, { rowName, turnsWatch }] = await Promise.all([import('../home-link.mts'), import('../turns.mts')]);
      const { interview, startInterview } = await import('../interview.mts');
      // a round after another shows in the tab that is open: no second tab
      const alive = args.plan !== undefined && interview(root, { env, home: h }) ? await homeAlive(h, root) : null;
      const inPlace = alive !== null && alive.running && alive.version === getVersion() && tabSeen(alive.seenSec === null ? null : alive.seenSec * 1000);
      // The address travels on the browser launch's command line: opened here only where a sandboxed command was verified
      // unable to read that (Windows), as keys_add does.
      if (!inPlace && platform !== 'win32') throw needsUser('Studio is opened from the shell on this system.');
      const round = args.interview ? startInterview(root, args.plan, { env, home: h }) : null;
      const collect = ` Collect what they ask and send there with pixelriver turn wait in the shell (this round alone: pixelriver home --wait-for ${round} --json).`;
      if (inPlace) return textResult(`The new round is in the Studio tab the user has open, under New game. Tell them so.${collect}`, safeJson({ studio: 'open', round }));
      const place = round ? undefined : (await turnsWatch(root, { home: h, env, now: new Date() })).rows.find((r) => r.to && r.state !== 'closed');
      const to = round ? '/new-game' : place?.to ?? '/';
      const link = await ownerLink(root, { to, home: h, env, browser: false, entry: 'print-and-launch', deps: { startPage } });
      const browser = await openPage(link.launchUrl ?? link.url, { env, cwd: root });
      if (!browser.ok && !(browser.skipped && ticketMayHoldUrl(env))) throw needsUser(`No browser could be opened for Studio (${browser.skipped ? 'PIXELRIVER_NO_BROWSER=1' : oneLine(browser.error)}).`);
      if (!browser.ok) log('Studio started without a browser (PIXELRIVER_NO_BROWSER=1 in a test run)');
      const at = round ? 'the new-game interview' : place ? `what waits on them (${shown(rowName(place))})` : 'its Home page';
      const next = round ? collect : place ? ' Then wait with pixelriver turn wait in the shell.' : '';
      return textResult(`Studio opened in the user's browser at ${at}. Tell them so${'resumed' in link ? '' : ', and that it closes when this Codex session ends'}.${next}`, safeJson({ studio: 'opened', ...(round ? { round } : {}) }));
    },

    async studio_reply(args: ToolArgs['studio_reply'], meta: unknown) {
      const root = await requireProject(args.project, meta, 'there is no Studio interview to answer');
      const h = home();
      homeCheck(relayCtx(h, root, meta));
      const { round } = (await import('../interview.mts')).answerInterviewChat(root, args.id, args.response, { env, home: h });
      return textResult(`Reply sent to Studio. Continue with pixelriver turn wait in the shell (this round alone: pixelriver home --wait-for ${round} --json).`, safeJson({ round }));
    },
  };

  // ---- calls
  const inflight = new Set<string>();
  const cancelled = new Set<string>();
  const controllers = new Map<string, AbortController>(); // idKey -> AbortController, so a cancelled call's work (polling, out write) stops
  const running = new Set<Promise<void>>();
  let uploadReserved = 0; // upload bytes reserved by in-flight service_http calls (the budget is shared)
  const idKey = (id: unknown) => `${typeof id}:${id}`;

  function startCall(id: unknown, params: unknown) {
    const name = isRecord(params) ? params.name : undefined;
    const tool = typeof name === 'string' ? TOOL_BY_NAME.get(name) : undefined;
    if (!tool) return replyError(id, INVALID_PARAMS, `unknown tool ${shown(name ?? '(none)')}: the tools are ${TOOLS.map((t) => t.name).join(', ')}`);
    const key = idKey(id);
    if (inflight.has(key)) return void log(`dropped a tools/call reusing the id of a call still running (${shown(id)})`); // never a second response for one id
    if (inflight.size >= maxInFlight) return replyError(id, SERVER_BUSY, `the gateway is already running ${maxInFlight} calls; wait for one to finish`);
    inflight.add(key);
    const controller = new AbortController();
    controllers.set(key, controller);
    const task = (async () => {
      let result;
      try {
        // params is an object: a tool is found only by isRecord(params)'s name; checkArgs checked the arguments by
        // ARG_KINDS[tool.name], the kinds of that handler's arguments
        result = await (handlers[tool.name] as ToolHandler)(checkArgs(tool, (params as Record<string, unknown>).arguments), (params as Record<string, unknown>)._meta, controller.signal);
      } catch (err) {
        result = errorResult(err, log, tool.name, platform, underCodex);
      }
      inflight.delete(key);
      controllers.delete(key);
      if (cancelled.delete(key)) return; // the client gave up on it: no answer (MCP cancellation)
      reply(id, result);
    })();
    running.add(task);
    task.finally(() => running.delete(task));
  }

  function onRequest(id: unknown, method: string, params: unknown) {
    switch (method) {
      case 'initialize': {
        const caps = isRecord(params) && isRecord(params.capabilities) ? params.capabilities : {};
        clientRoots = isRecord(caps.roots);
        projectPromise = null; // a (re)initialized client may bring other roots
        pinned = null;
        const asked = isRecord(params) ? params.protocolVersion : undefined;
        const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(asked) ? asked : DEFAULT_PROTOCOL_VERSION;
        return reply(id, { protocolVersion, capabilities: { tools: {} }, serverInfo: { name: SERVER_NAME, version: getVersion() }, instructions });
      }
      case 'ping':
        return reply(id, {});
      case 'tools/list':
        return reply(id, { tools });
      case 'tools/call':
        return startCall(id, params);
      default:
        return replyError(id, METHOD_NOT_FOUND, `method not found: ${shown(method)}`);
    }
  }

  function onNotification(method: string, params: unknown) {
    if (method === 'notifications/initialized') {
      initialized = true;
      markInitialized();
      if (clientRoots) projectPromise = findProject(); // ask for the roots now, before the first call needs them
    } else if (method === 'notifications/roots/list_changed') {
      projectPromise = clientRoots && initialized ? findProject() : null;
      pinned = null;
    } else if (method === 'notifications/cancelled') {
      const id = isRecord(params) ? params.requestId : undefined;
      if ((typeof id === 'string' || typeof id === 'number') && inflight.has(idKey(id))) {
        cancelled.add(idKey(id));
        controllers.get(idKey(id))?.abort(); // stop the work itself (polling, the out write), not just the reply
      }
    }
    // every other notification is ignored, and none is ever answered
  }

  function dispatch(msg: unknown) {
    if (!isRecord(msg)) return void log('ignored a message that is not a JSON-RPC object');
    const hasId = typeof msg.id === 'string' || (typeof msg.id === 'number' && Number.isFinite(msg.id));
    if (msg.jsonrpc !== '2.0') {
      if (hasId) replyError(msg.id, INVALID_REQUEST, 'not a JSON-RPC 2.0 message (jsonrpc must be "2.0")');
      else log('ignored a message that is not JSON-RPC 2.0');
      return;
    }
    if (typeof msg.method !== 'string') {
      if (hasId && (Object.hasOwn(msg, 'result') || Object.hasOwn(msg, 'error'))) return onResponse(msg);
      if (hasId) replyError(msg.id, INVALID_REQUEST, 'a request needs a method');
      else log('ignored a message with no method');
      return;
    }
    if (!hasId) return onNotification(msg.method, msg.params);
    onRequest(msg.id, msg.method, msg.params);
  }

  function onLine(buf: Buffer) {
    let text = buf.toString('utf8');
    if (text.endsWith('\r')) text = text.slice(0, -1);
    if (!text.trim()) return;
    let msg;
    try {
      msg = JSON.parse(text);
    } catch {
      return void log('ignored a line that is not JSON');
    }
    try {
      // A JSON-RPC batch (older protocol versions): each message is handled, and answered, on its own.
      if (Array.isArray(msg)) for (const m of msg) dispatch(m);
      else dispatch(msg);
    } catch (err) {
      log(`a message failed: ${field(err, 'stack') || err}`);
    }
  }

  // ---- framing: newline-delimited, bounded
  let parts: Buffer[] = [];
  let size = 0;
  let skipping = false;
  const onData = (chunk: unknown) => {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8');
    let start = 0;
    for (;;) {
      const nl = buf.indexOf(0x0a, start);
      const piece = buf.subarray(start, nl === -1 ? buf.length : nl);
      if (!skipping && size + piece.length > maxLineBytes) {
        skipping = true;
        parts = [];
        size = 0;
        log(`ignored a line longer than ${maxLineBytes} bytes`);
      }
      if (!skipping) {
        parts.push(nl === -1 ? Buffer.from(piece) : piece);
        size += piece.length;
      }
      if (nl === -1) break;
      if (!skipping) onLine(parts.length === 1 ? parts[0] : Buffer.concat(parts));
      parts = [];
      size = 0;
      skipping = false;
      start = nl + 1;
    }
  };

  log(`gateway ${getVersion()} on stdio (pid ${process.pid}, working directory ${cwd})`);
  return new Promise((resolve) => {
    const finish = async () => {
      if (ending) return;
      ending = true;
      input.off?.('data', onData);
      let timer;
      await Promise.race([Promise.allSettled([...running]), new Promise((r) => (timer = setTimeout(r, drainMs)))]);
      clearTimeout(timer);
      closed = true;
      for (const [id, entry] of pending) {
        clearTimeout(entry.timer);
        entry.reject(new Error('the server is stopping'));
        pending.delete(id);
      }
      if (running.size) log(`stopped with ${countOf(running.size, 'call')} still running (stdin ended)`);
      resolve();
    };
    input.on('data', onData);
    input.once('end', finish);
    input.once('close', finish);
    input.once('error', (err) => {
      log(`stdin failed (${errorCode(err) || 'error'})`);
      finish();
    });
    output.on?.('error', (err) => {
      log(`stdout failed (${errorCode(err) || 'error'}); stopping`);
      closed = true;
      finish();
    });
  });
}
