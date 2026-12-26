// Is a person present? A leaf module (no imports), so the status line and the gates read it without loading service code.

/**
 * Why no human is present, or null: `PIXELRIVER_UNATTENDED=1` (an unattended run: CI, automation) or `CI=true`.
 */
export function unattendedReason(env: Record<string, string | undefined> = process.env): string | null {
  if (env?.PIXELRIVER_UNATTENDED === '1') return 'PIXELRIVER_UNATTENDED=1';
  if (env?.CI === 'true') return 'CI=true';
  return null;
}

/**
 * Claude Code's print mode (`claude -p`) and Agent SDK runs, by CLAUDE_CODE_ENTRYPOINT (sdk-cli, sdk-ts, sdk-py). Two
 * limits stop a dev server started there as a background command before the owner plays: each background command has
 * a deadline (10 minutes by default in a print run: a measured build's server was stopped at it), and the background
 * shells end with the run (print mode waits for them at most CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS). Interactive Claude
 * Code may stop a background command at a longer deadline too (30 minutes by default where it applies; not verified),
 * so the interactive start says to check the URL before any restart, and the note's Where line names the command.
 * A stop may leave the server holding its port (Windows), so a restart while the URL answers fails.
 */
const RUN_BOUND_ENTRYPOINTS = new Set(['sdk-cli', 'sdk-ts', 'sdk-py']);

/** Whether this run's background shells end with it (RUN_BOUND_ENTRYPOINTS). */
export function backgroundEndsWithRun(env: Record<string, string | undefined>): boolean {
  const entry = env.CLAUDE_CODE_ENTRYPOINT;
  return typeof entry === 'string' && RUN_BOUND_ENTRYPOINTS.has(entry.trim());
}
