// PIXELRIVER_NO_HOST_WRITES=1: anyone may set it (an automated run does, for every process it starts)
// so PixelRiver never changes a host's configuration. While it is set, every PixelRiver command that would write a host
// config refuses with one message: `pixelriver host setup --yes` and `pixelriver statusline setup --yes` (the game's
// .claude/settings.json) and `pixelriver services connect|disconnect --apply` (claude mcp add/remove, codex mcp add/remove,
// which write ~/.claude.json, .mcp.json or $CODEX_HOME/config.toml). Their dry runs still print what they would do.
// PixelRiver installs no plugin itself. The scaffold's .claude/launch.json is a game file (how to start the dev server),
// not host configuration, so it is not covered.
import { CliError } from './output.mts';

export const NO_HOST_WRITES_VAR = 'PIXELRIVER_NO_HOST_WRITES';

/**
 * Whether PIXELRIVER_NO_HOST_WRITES is on in `env`: "1", "true" or "yes" (any case, spaces trimmed). A plain env object may
 * spell the name in any case (Windows names ignore case), so a name in another case counts when the exact one is unset.
 */
export function hostWritesOff(env: Record<string, string | undefined> = process.env) {
  const exact = env?.[NO_HOST_WRITES_VAR];
  const v = exact ?? Object.entries(env ?? {}).find(([k]) => k.toUpperCase() === NO_HOST_WRITES_VAR)?.[1];
  return typeof v === 'string' && /^(?:1|true|yes)$/i.test(v.trim());
}

/** The line a dry run adds while the flag is set: its --yes / --apply form will be refused. */
export function noHostWritesNote(command: string) {
  return `${NO_HOST_WRITES_VAR}=1 is set here (an automated run), so ${command} is refused: PixelRiver changes no host configuration while it is set.`;
}

/**
 * Throw the refusal when the flag is on: `form` is the command ("pixelriver host setup --ultracode --yes"), `what` what it
 * would have changed ("write the game's .claude/settings.json").
 */
export function refuseHostWrites(env: Record<string, string | undefined> | undefined, form: string, what: string) {
  if (!hostWritesOff(env ?? process.env)) return;
  const message = `${NO_HOST_WRITES_VAR}=1 is set (an automated run), so ${form} did not ${what}: PixelRiver changes no host configuration while it is set.`;
  throw new CliError(message, 1, {
    error: { code: 'no-host-writes', message, fix: `run it without the write flag to see the change, and leave it to the user; outside such a run, unset ${NO_HOST_WRITES_VAR} first` },
  });
}
