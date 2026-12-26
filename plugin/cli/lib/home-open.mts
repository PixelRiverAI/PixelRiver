// Opening the game's Home page for the owner without their asking: when a person starts an agent session in the game
// (the SessionStart hook: hooks/session-start.mts), and again when they type `home` as their whole message (the
// UserPromptSubmit hook: hooks/prompt-submit.mts). One tab: a start opens none while a tab of the game's Home asked it
// anything in the last 150 s (home-link.mts ownerLink, listening.mts tabSeen), nor while another session of the game
// opened one in the last minute (OPENING_FILE). The tokened link goes only to the browser launch, never into a line.
import { readSync, openSync, closeSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { errorMessage } from './guards.mts';
import { ownerLink } from './home-link.mts';
import { underTest } from './machine-record.mts';
import { linkBelowScratch } from './paths.mts';
import { ensureScratch } from './services/ledger.mts';
import { openBrowser } from './services/pages.mts';
import { backgroundEndsWithRun, unattendedReason } from './unattended.mts';

type Env = Record<string, string | undefined>;

/**
 * The session starts that open Home: a new host process (`startup`) and a session taken up again (`resume`). Claude Code
 * and Codex also send `clear`, `compact` and Codex `fork`; Copilot (its hooks reference: docs.github.com/en/copilot/
 * reference/hooks-reference) sends `startup`, `resume` or `new`. A clear or a new conversation, a compaction and a fork go
 * on in a process whose start already opened Home: opening again there would fight a tab the owner closed on purpose.
 */
export const OPEN_SOURCES: ReadonlySet<string> = Object.freeze(new Set(['startup', 'resume']));

/** Why a session start opens no Home. */
export type SkipWhy = 'helper' | 'source' | 'unattended' | 'headless' | 'test' | 'no-browser' | 'setting';

/** The most of a transcript's start read for its originator. */
const TRANSCRIPT_HEAD = 4096;

/**
 * A run no person watches: Claude Code's print mode and Agent SDK runs (CLAUDE_CODE_ENTRYPOINT), and `codex exec`, whose
 * session transcript names the originator `codex_exec` on its first line.
 */
export function headlessRun(env: Env, payload: Record<string, unknown>): boolean {
  if (backgroundEndsWithRun(env)) return true;
  const file = typeof payload.transcript_path === 'string' ? payload.transcript_path : null;
  if (!file) return false;
  let fd: number | null = null;
  try {
    fd = openSync(file, 'r');
    const buf = Buffer.alloc(TRANSCRIPT_HEAD);
    const n = readSync(fd, buf, 0, TRANSCRIPT_HEAD, 0);
    return /"originator"\s*:\s*"codex_exec"/.test(buf.subarray(0, n).toString('utf8'));
  } catch {
    return false;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

/** Whether a session start opens the game's Home page, or why not. */
export function sessionOpensHome({ source, payload, env, setting, underTest: testRun }: {
  host: string; source: string | null; payload: Record<string, unknown>; env: Env; setting: boolean; underTest: boolean;
}): { open: true } | { open: false; why: SkipWhy } {
  if (payload.agent_id) return { open: false, why: 'helper' };
  if (source === null || !OPEN_SOURCES.has(source)) return { open: false, why: 'source' };
  if (unattendedReason(env)) return { open: false, why: 'unattended' };
  if (headlessRun(env, payload)) return { open: false, why: 'headless' };
  if (testRun) return { open: false, why: 'test' };
  if (env.PIXELRIVER_NO_BROWSER === '1') return { open: false, why: 'no-browser' };
  if (!setting) return { open: false, why: 'setting' };
  return { open: true };
}

/** Marks that a session start of this game is opening Home (two sessions that start together open one tab). */
export const OPENING_FILE = path.join('.pixelriver', 'home-opening.json');
/** How long that mark holds off another start's open. */
export const OPENING_MS = 60_000;
/** The most of the SessionStart hook's time the open may take; past it the session starts without Home's line. */
export const HOME_OPEN_BUDGET_MS = 4000;

export type OpenResult = { result: 'opened' } | { result: 'tab-open' } | { result: 'failed'; why: string };
/** What the open calls: home-link.mts ownerLink and services/pages.mts openBrowser, or a test's stand-ins. */
type LinkFn = (root: string, o: { env: Env; home?: string; browser: boolean; entry?: 'print-and-launch' }) => Promise<{ tokened: boolean; opened: boolean; launchUrl?: string }>;
type BrowserFn = (url: string, o: { env: Env; cwd: string }) => Promise<{ ok: boolean }>;
export type OpenDeps = { ownerLink?: LinkFn; openBrowser?: BrowserFn };

/** Another session of the game opened Home within OPENING_MS. */
function openingNow(root: string, now: Date): boolean {
  try {
    return now.getTime() - statSync(path.join(root, OPENING_FILE)).mtimeMs < OPENING_MS;
  } catch {
    return false;
  }
}

/** Record that this start opens Home now; a project that cannot be written only loses the guard. */
function markOpening(root: string, now: Date) {
  const file = path.join(root, OPENING_FILE);
  try {
    if (linkBelowScratch(file)) return;
    ensureScratch(root, { noLinks: true });
    writeFileSync(file, `${JSON.stringify({ at: now.toISOString() })}\n`);
    utimesSync(file, now, now);
  } catch {
    // a read-only project
  }
}

/**
 * Open the game's Home page for the owner. A session start (`asked: false`) opens nothing while a tab is open or another
 * session opened one in the last OPENING_MS; the owner's `home` (`asked: true`) opens a fresh entry even then, since they
 * may not find that tab. Never throws, never returns the link. With no injected `ownerLink`, a test run starts nothing.
 */
export async function openHomeForOwner(root: string, { asked, env, home, now = new Date(), deps = {} }: {
  asked: boolean; env: Env; home?: string; now?: Date; deps?: OpenDeps;
}): Promise<OpenResult> {
  if (!deps.ownerLink && underTest(env)) return { result: 'failed', why: 'a test run' };
  const link: LinkFn = deps.ownerLink ?? ownerLink;
  try {
    if (!asked) {
      if (openingNow(root, now)) return { result: 'tab-open' };
      markOpening(root, now);
      const got = await link(root, { env, ...(home ? { home } : {}), browser: true });
      if (!got.tokened) return { result: 'tab-open' };
      return got.opened ? { result: 'opened' } : { result: 'failed', why: 'the browser did not open' };
    }
    const got = await link(root, { env, ...(home ? { home } : {}), browser: true, entry: 'print-and-launch' });
    if (got.launchUrl) {
      const launch: BrowserFn = deps.openBrowser ?? openBrowser;
      const launched = await launch(got.launchUrl, { env, cwd: root });
      return launched.ok ? { result: 'opened' } : { result: 'failed', why: 'the browser did not open' };
    }
    return got.opened ? { result: 'opened' } : { result: 'failed', why: 'the browser did not open' };
  } catch (err) {
    // a message names what failed, never the link (none of ownerLink's errors carry one)
    return { result: 'failed', why: String(errorMessage(err) ?? '').replace(/https?:\/\/\S+/g, 'its address').slice(0, 200) || 'Home did not start' };
  }
}

/** What the agent is told when a session start opened Home. */
export const HOME_OPENED_CONTEXT = "PixelRiver opened the game's Home page in the owner's browser (one tab). Nothing to do: do not open it again or give its link unless they ask.";
/** What the owner sees when a session start opened Home. */
export const HOME_OPENED_LINE = 'PixelRiver: Home is open in your browser. Closed it? Ctrl+Shift+T brings it back, or type home here.';
/** What the owner sees when a session start could not open Home. */
export const homeFailedLine = (why: string) => `PixelRiver could not open Home (${why}). Type home here to try again.`;

/** The owner's whole message asks for Home: `home`, any case, with or without a full stop or "!". */
export const HOME_WORD_RE = /^\s*home\s*[.!]?\s*$/i;
export const isHomeWord = (prompt: unknown) => typeof prompt === 'string' && HOME_WORD_RE.test(prompt);
/** Why the owner's `home` never reaches the agent (the host shows it to them). */
export const HOME_ASKED_REASON = 'PixelRiver opened Home in your browser. This message did not go to your agent, so its work goes on.';

/** What the agent is told of the owner's `home` where the message reaches it (a host that cannot stop it, or a failure). */
export function homeAskedContext(r: OpenResult): string {
  if (r.result === 'failed') {
    return `The owner typed "home" to open the game's Home page; PixelRiver could not open it (${r.why}). Open it for them (pixelriver home; on Codex the studio_open tool), then carry on.`;
  }
  return 'The owner typed "home": PixelRiver opened the game\'s Home page for them. Say so in one line, then carry on.';
}
