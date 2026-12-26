// Running the browser pages of one capture at once, or in turns, as the machine allows.
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { windowsSystemRoot } from './proc.mts';

/** How long the process list may take before the count is left out (powershell.exe alone takes about a second). */
export const PROCESS_LIST_MS = 10_000;
/**
 * A Chromium process by its image name: Chrome, Chromium, Playwright's headless shell (with or without .exe; Linux cuts
 * a command name at 15 characters, "chrome-headless"), and macOS's helpers ("Chromium Helper (Renderer)").
 */
const CHROMIUM_IMAGE = /^(?:chrome|chromium-browser|chrome-headless(?:-shell)?|headless_shell|(?:google chrome|chromium)(?: helper.*)?)(?:\.exe)?$/i;
/** A headless shell: only browser automation (Playwright, Puppeteer) starts one, wherever it is installed. */
const HEADLESS_SHELL = /^(?:chrome-headless(?:-shell)?|headless_shell)(?:\.exe)?$/i;
/**
 * A Chromium build Playwright downloaded: its browsers folder (ms-playwright, or .local-browsers inside node_modules
 * with PLAYWRIGHT_BROWSERS_PATH=0), then a chromium* build folder (chromium-1255, chromium_headless_shell-1255).
 */
const PLAYWRIGHT_CHROMIUM = /[\\/](?:ms-playwright|\.local-browsers)[\\/]chromium[^\\/]*[\\/]/i;
/**
 * The process list on Windows (PowerShell): every process's image name and program path, a tab between them, from
 * Win32_Process (tasklist names no path). The path is empty for another account's process.
 */
export const WINDOWS_PROCESS_LIST = 'Get-CimInstance Win32_Process -ErrorAction Stop | ForEach-Object { "{0}`t{1}" -f $_.Name, $_.ExecutablePath }';

/**
 * Is this program a test browser: a Chromium image (`name`) from a Chromium build Playwright downloaded (`exe`, its
 * path), or a headless shell anywhere? The user's own Chrome, Edge or Chromium is none of them.
 */
function testChromium(name: string, exe: string): boolean {
  return CHROMIUM_IMAGE.test(name) && (HEADLESS_SHELL.test(name) || PLAYWRIGHT_CHROMIUM.test(exe));
}

/**
 * How many test-browser Chromium processes a process list names (testChromium: Playwright's Chromium and headless
 * shells, never the user's own browser). The list: on Windows WINDOWS_PROCESS_LIST's lines ("<image>\t<path>"),
 * elsewhere `ps -A -ww -o args=` (a command line per line: its program is the text before the first flag, as a macOS
 * path holds spaces). null when the text lists no process at all (an empty or foreign answer: unreadable, never "0").
 */
export function countChromium(text: string, platform: string = process.platform): number | null {
  if (platform === 'win32') {
    // a row whose path is empty keeps its tab: the line is not trimmed before it is split
    const rows = text.split(/\r?\n/).flatMap((l) => {
      const m = /^([^\t]+)\t(.*)$/.exec(l);
      return m ? [{ name: m[1].trim(), exe: m[2].trim() }] : [];
    });
    if (!rows.length) return null;
    return rows.filter((r) => testChromium(r.name, r.exe)).length;
  }
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return null;
  return lines.filter((l) => {
    const exe = l.split(/\s+-/)[0];
    return testChromium(exe.split('/').at(-1) ?? exe, exe);
  }).length;
}

/** A process list command's output, or null when it could not run, failed or took over `ms` (killed through its handle). */
type ListProcesses = (file: string, args: string[], ms: number) => Promise<string | null>;

const listProcesses: ListProcesses = (file, args, ms) =>
  new Promise((resolve) => {
    let out = '';
    let done = false;
    const finish = (v: string | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(v);
    };
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(file, args, { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    } catch {
      resolve(null);
      return;
    }
    // past its time: killed through the Node handle while it still runs (never by a bare pid)
    const timer = setTimeout(() => {
      child.kill();
      finish(null);
    }, ms);
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (d: string) => {
      if (out.length < 4_000_000) out += d;
    });
    child.on('error', () => finish(null));
    child.on('close', (code) => finish(code === 0 ? out : null));
  });

/**
 * How many test-browser Chromium processes run on the machine now (other runs' and other builds' Playwright Chromium
 * and headless shells, countChromium; never the user's own browser, which a count by image name took for load), from
 * the OS's process list (WINDOWS_PROCESS_LIST through PowerShell on Windows, ps elsewhere; spawned without a shell),
 * for a stalled capture's message ("renderer starved; 93 other headless Chromium processes running"). Best effort:
 * null when the list cannot be read in PROCESS_LIST_MS; it never throws. A caller counts after closing its own
 * browsers, so the count is the others'. On Windows powershell.exe is started by its absolute path under <SystemRoot>,
 * never by its bare name, which Windows may look up in the current folder first.
 */
export async function chromiumProcesses({ platform = process.platform, run = listProcesses, ms = PROCESS_LIST_MS, env = process.env }: { platform?: string; run?: ListProcesses; ms?: number; env?: Record<string, string | undefined> } = {}): Promise<number | null> {
  try {
    const out = platform === 'win32'
      ? await run(path.win32.join(windowsSystemRoot(env), 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(WINDOWS_PROCESS_LIST, 'utf16le').toString('base64')], ms)
      : await run('ps', ['-A', '-ww', '-o', 'args='], ms);
    return out === null ? null : countChromium(out, platform);
  } catch {
    return null;
  }
}

/**
 * "93 other headless Chromium processes running" (the test browsers chromiumProcesses counts), or '' when the count is
 * unknown.
 */
export function chromiumCountText(n: number | null | undefined): string {
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 0) return '';
  return `${n} other headless Chromium process${n === 1 ? '' : 'es'} running`;
}

/** "; 93 other headless Chromium processes running" for a stalled capture's message, or '' when the count is unknown. */
export function chromiumText(n: number | null | undefined): string {
  const counted = chromiumCountText(n);
  return counted ? `; ${counted}` : '';
}

/**
 * The machine's room for browser pages at once, from its logical CPUs alone: no limit on a machine with 4 or more, one
 * at a time on a smaller one. On a 2-thread Windows runner a phone session and the two smoke paths at once starved each
 * other and the CLI itself (a 50 ms frame decode took 12-16 s, a page read 15 s): the playtest took 183 s where its
 * first session alone took 9 s. The scenario gate and the bot sweep cap it themselves (4); a capture uses capturePages.
 */
export function pagesAtOnce(cpus: number = os.availableParallelism()): number {
  return cpus >= 4 ? Infinity : 1;
}

/** From this share of the CPU in use by other programs on, the machine is busy: a run that only ran out of time there proves nothing. */
export const BUSY_SHARE = 0.5;

/**
 * The share of the machine's CPU in use over `ms` (0 to 1), from the counters the OS keeps per logical CPU (os.cpus);
 * null when they do not move or cannot be read. Asked while nothing of the caller's own runs (between two scenarios
 * run alone), it is what the other programs on the machine use.
 */
export async function cpuInUse(ms = 1000, { cpus = os.cpus, sleep = (n: number) => new Promise<void>((r) => setTimeout(r, n)) }: { cpus?: () => ReadonlyArray<{ times: Record<string, number> }>; sleep?: (ms: number) => Promise<unknown> } = {}): Promise<number | null> {
  const read = () => cpus().reduce((sum, c) => {
    const all = Object.values(c.times).reduce((n, t) => n + t, 0);
    return { all: sum.all + all, idle: sum.idle + c.times.idle };
  }, { all: 0, idle: 0 });
  const before = read();
  await sleep(ms);
  const after = read();
  const all = after.all - before.all;
  if (!(all > 0)) return null;
  return Math.min(1, Math.max(0, 1 - (after.idle - before.idle) / all));
}

/** The most pages one capture (a playtest's other sizes and smoke paths, a critic packet's sizes) drives at once. */
export const MAX_CAPTURE_PAGES = 2;
/** A first session whose captures took longer than this on average runs the rest in turns. */
export const SLOW_CAPTURE_AVG_MS = 1000;
/** A first session with one capture longer than this runs the rest in turns. */
export const SLOW_CAPTURE_MAX_MS = 3000;

/**
 * How many browser pages one capture drives at once: one on a machine with fewer than 4 logical CPUs, one when the
 * session that ran first measured slow captures (`measured`: its average and longest capture, in ms: over
 * SLOW_CAPTURE_AVG_MS on average or SLOW_CAPTURE_MAX_MS once, a busy machine or a heavy page on SwiftShader), else
 * MAX_CAPTURE_PAGES. The CPU count alone was not enough: with about 100 headless Chrome processes from other builds on
 * a 32-thread machine, four phone pages at once could not deliver a screenshot in 30 s, while each passed alone.
 */
export function capturePages(measured: { avgMs?: number | null; maxMs?: number | null } | null = null, cpus: number = os.availableParallelism()): number {
  if (pagesAtOnce(cpus) === 1) return 1;
  if ((measured?.avgMs ?? 0) > SLOW_CAPTURE_AVG_MS || (measured?.maxMs ?? 0) > SLOW_CAPTURE_MAX_MS) return 1;
  return MAX_CAPTURE_PAGES;
}

/** Run `tasks` (async functions) with at most `limit` at once; the results come in task order. */
export async function pool<T>(tasks: Array<() => Promise<T>>, limit: number): Promise<T[]> {
  const results: T[] = new Array(tasks.length);
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) {
      const i = next++;
      results[i] = await tasks[i]();
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, tasks.length)) }, worker));
  return results;
}
