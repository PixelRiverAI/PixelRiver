// `pixelriver host [--tools <names>] [--host <id|family>] [--json]` (the host profile, as `pixelriver capabilities --host`) and
// `pixelriver host setup --ultracode [--yes]` (Ultracode and xhigh for this game, written only after the user's yes).
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import os from 'node:os';
import { FRESH_JUDGE } from '../generation-core.mts';
import path from 'node:path';
import { ULTRACODE_SETTINGS, claudeSettingsFiles, detectHost, mergeSettingsKeys, normalizeTools, overridingSettings, profileLine } from '../host.mts';
import { hostWritesOff, noHostWritesNote, refuseHostWrites } from '../host-writes.mts';
import { CliError, usage } from '../output.mts';
import { PROJECT_FILE, findProjectRoot } from '../project.mts';
import { errorCode, errorMessage } from '../guards.mts';
import { writeFileAtomic } from '../services/fsutil.mts';
import type { CommandContext } from './index.mts';

/** Flags any form of `pixelriver host` accepts besides its own. */
const GLOBAL_FLAGS = ['json', 'cwd', 'help'];

function checkFlags(flags: Record<string, string | boolean>, allowed: readonly string[], form: string) {
  const extra = Object.keys(flags).filter((k) => !allowed.includes(k) && !GLOBAL_FLAGS.includes(k));
  if (extra.length) usage(`${form} does not take --${extra.join(', --')}`);
}

/**
 * The host profile as a command result: one line of text, the profile (plus `line`) as data.
 * @param form the command form, for messages
 */
export function hostProfileResult({ cwd, env, flags }: { cwd: string; env?: Record<string, string | undefined>; flags: Record<string, string | boolean> }, form: string) {
  if (flags.tools === true || flags.tools === '') usage(`${form} --tools needs your tool names, comma-separated (for example --tools Agent,Workflow,TaskCreate)`);
  const hint = typeof flags.host === 'string' ? flags.host : null;
  const profile = detectHost({ cwd, ...(env ? { env } : {}), tools: normalizeTools(flags.tools ?? null), hint });
  const line = profileLine(profile);
  const notes = [
    ...(profile.hintIgnored ? [`--host ${profile.hintIgnored} names no host card (plugin/hosts or ~/.pixelriver/hosts): detected from the environment instead`] : []),
    ...(profile.cardErrors ?? []).map((e) => `host card skipped: ${e.file}: ${e.errors.join('; ')}`),
    ...(profile.settingsErrors ?? []).map((label) => `settings file skipped: ${label} is not valid JSON, so none of its keys (ultracode, effortLevel, workflows) were read: fix it`),
  ];
  return { data: { line, ...profile, judging: FRESH_JUDGE }, text: [line, ...notes].join('\n') };
}

/**
 * A path's real location as a comparison key, case folded (Windows and macOS paths ignore case; elsewhere a false
 * match only refuses a write); a missing path resolved.
 */
function realKey(p: string) {
  let real;
  try {
    real = realpathSync.native(p);
  } catch {
    real = path.resolve(p);
  }
  return real.toLowerCase();
}

/**
 * Is `dir` (a game's .claude folder) the user's own Claude Code folder: ~/.claude or $CLAUDE_CONFIG_DIR, compared by
 * real path (a game in the home folder, or a config folder reached through a link)? A missing `dir` is compared as its
 * parent's real path plus its name.
 */
function isUserClaudeDir(dir: string, env: Record<string, string | undefined>) {
  // a missing folder is keyed as its parent's real path plus its name, on both sides (a home reached through a link)
  const key = (p: string) => (existsSync(p) ? realKey(p) : path.join(realKey(path.dirname(p)), path.basename(p).toLowerCase()));
  const target = key(dir);
  const userDir = path.dirname(claudeSettingsFiles({ env, root: null, managed: [], userHome: os.homedir() }).find((f) => f.scope === 'user')!.file);
  return [path.join(os.homedir(), '.claude'), userDir].some((d) => key(d) === target);
}

/**
 * Refuse to write through a link: a .claude folder that is a symbolic link or junction (or not a folder), or a
 * .claude/settings.json that is a link (or not a file), could put the write into the user's own settings, as
 * scaffold.mts writeLaunchConfig refuses a linked .claude.
 */
function refuseLinkedSettings(root: string, command: string) {
  const fix = 'replace the link with a real .claude folder and settings.json in the game, or add the keys to the right settings file by hand';
  for (const [p, label, kind] of [[path.join(root, '.claude'), '.claude', 'folder'], [path.join(root, '.claude', 'settings.json'), '.claude/settings.json', 'file']]) {
    let st = null;
    try {
      st = lstatSync(p);
    } catch {
      return; // missing: nothing below it to follow either
    }
    const wrong = st.isSymbolicLink() ? 'a link (a symbolic link or junction)' : (kind === 'folder' ? !st.isDirectory() : !st.isFile()) ? `not a ${kind}` : null;
    if (wrong) {
      throw new CliError(`${label} in ${root} is ${wrong}, so ${command} did not write through it: it could lead to your own Claude Code settings.`, 1, {
        error: { code: 'linked-settings', fix },
      });
    }
  }
}

const show = (v: unknown) => (v === undefined ? '(unset)' : JSON.stringify(v));

/**
 * One line per key a higher-precedence settings file sets to another value: the file, the value and how to change it.
 * @param rel the project settings file, for messages
 * @param [command] the command that writes `rel`, for messages
 */
function overrideLines(overrides: ReturnType<typeof overridingSettings>, rel: string, command: string = 'pixelriver host setup') {
  return overrides.map((o) => (o.scope === 'managed'
    ? `managed settings (${o.file}) set "${o.key}": ${show(o.value)}, which wins over every other settings file: only whoever manages this machine can change it.`
    : `${o.from} sets "${o.key}": ${show(o.value)}, which wins over ${rel}: change or remove it there (${command} writes only ${rel}).`));
}

/**
 * The merge of `keys` into the game's .claude/settings.json, checked but not written: refused outside an
 * PixelRiver game folder, for the user's own Claude Code settings file (a game in the home folder, or ~/.claude or
 * $CLAUDE_CONFIG_DIR reached by its real path), through a .claude folder or settings.json that is a link, and for a
 * file that is not a JSON object; every other key keeps its value. `writeProjectSettings` writes it.
 * @param form the command, for messages ("pixelriver host setup --ultracode")
 */
export function planProjectSettings(ctx: { cwd: string; env?: Record<string, string | undefined> }, keys: Record<string, unknown>, form: string): { root: string; file: string; rel: string; merged: { output: string; changes: { key: string; from: unknown; to: unknown }[] }; overriddenBy: ReturnType<typeof overridingSettings>; overrides: string[] } {
  const root = findProjectRoot(ctx.cwd);
  if (!existsSync(path.join(root, PROJECT_FILE))) {
    throw new CliError(`${form} works in a PixelRiver game folder (no ${PROJECT_FILE} here or above ${ctx.cwd}).`, 1, {
      error: { code: 'not-a-project', fix: 'run it in the game folder (pixelriver init creates pixelriver/project.json)' },
    });
  }
  const file = path.join(root, '.claude', 'settings.json');
  const env = ctx.env ?? process.env;
  refuseLinkedSettings(root, form.split(' --')[0]);
  if (isUserClaudeDir(path.dirname(file), env)) {
    throw new CliError(`${file} is your own Claude Code settings file, not a game's: ${form.split(' --')[0]} writes only project settings.`, 1, {
      error: { code: 'user-settings', fix: 'run it in the game folder, not in your home folder' },
    });
  }
  let text = null;
  if (existsSync(file)) {
    try {
      text = readFileSync(file, 'utf8');
    } catch (err) {
      throw new CliError(`${file} could not be read (${errorCode(err) ?? errorMessage(err)}).`, 1);
    }
  }
  const merged = mergeSettingsKeys(text, keys);
  if (!merged.ok) {
    throw new CliError(`.claude/settings.json ${merged.error}, so ${form.split(' --')[0]} did not change it.`, 1, {
      error: { code: 'settings-invalid', fix: `fix ${file} by hand, then run ${form} again` },
    });
  }
  const rel = '.claude/settings.json';
  const overriddenBy = overridingSettings({ root, keys, env });
  return { root, file, rel, merged, overriddenBy, overrides: overrideLines(overriddenBy, rel, form.split(' --')[0]) };
}

/** Write a planned .claude/settings.json (atomic: a temporary file renamed over it). */
export function writeProjectSettings(file: string, output: string) {
  writeFileAtomic(file, output);
}

/** `pixelriver host setup --ultracode [--yes]`: print the merge, or with --yes write it. */
function setup(ctx: CommandContext & { env?: Record<string, string | undefined> }, rest: string[]) {
  const form = 'pixelriver host setup';
  checkFlags(ctx.flags, ['ultracode', 'yes'], form);
  if (rest.length) usage(`${form} takes no arguments (use --ultracode, and --yes once the user agreed)`);
  if (ctx.flags.ultracode !== true) usage(`${form} needs --ultracode: it writes {"ultracode": true, "effortLevel": "xhigh"} into the game's .claude/settings.json`);
  const env = ctx.env ?? process.env;
  if (ctx.flags.yes === true) refuseHostWrites(env, `${form} --ultracode --yes`, "write the game's .claude/settings.json");
  const { root, file, rel, merged, overriddenBy, overrides } = planProjectSettings(ctx, ULTRACODE_SETTINGS, `${form} --ultracode`);
  const steps = 'Without the file: turn Ultracode on in /effort (or start with claude --effort ultracode); in the desktop app use the Effort menu (Ctrl+Shift+E).';
  const caveat = 'Claude Code reads ultracode from any settings file (https://code.claude.com/docs/en/settings-reference). It plans workflows only when dynamic workflows are enabled for the account and the model supports xhigh effort. Since Claude Code v2.1.284 ultracode does not set the effort level, so effortLevel sets xhigh; in project settings it applies to every model. The next session in this folder shows "Ultracode is on" when it applies.';
  const data = { file, wrote: false, changes: merged.changes, keys: { ...ULTRACODE_SETTINGS }, overriddenBy };
  if (!merged.changes.length) {
    return { data, text: [`${rel} already has "ultracode": true and "effortLevel": "xhigh": nothing to write.`, ...overrides, caveat].join('\n') };
  }
  const changeLines = merged.changes.map((c) => `  ${c.key}: ${show(c.from)} -> ${show(c.to)}`);
  if (ctx.flags.yes !== true) {
    return {
      data: { ...data, command: `${form} --ultracode --yes`, ...(hostWritesOff(env) ? { noHostWrites: noHostWritesNote(`${form} --ultracode --yes`) } : {}) },
      text: [
        `would write ${rel} in ${root} (only these keys; every other key keeps its value):`,
        ...changeLines,
        ...overrides,
        `Only after the user says yes to Ultracode for this game: ${form} --ultracode --yes`,
        ...(hostWritesOff(env) ? [noHostWritesNote(`${form} --ultracode --yes`)] : []),
        steps,
        caveat,
      ].join('\n'),
    };
  }
  writeProjectSettings(file, merged.output);
  return {
    data: { ...data, wrote: true },
    text: [
      `wrote ${rel} in ${root} (every other key kept its value):`,
      ...changeLines,
      ...(overrides.length ? overrides : ['Start a new Claude Code session in this folder for it to take effect.']),
      caveat,
    ].join('\n'),
  };
}

/** @param ctx */
export async function run(ctx: CommandContext & { env?: Record<string, string | undefined> }) {
  const [sub, ...rest] = ctx.argv;
  if (sub === 'setup') return setup(ctx, rest);
  if (sub !== undefined) usage(`pixelriver host has no subcommand "${sub}": use pixelriver host (the profile) or pixelriver host setup --ultracode`);
  checkFlags(ctx.flags, ['tools', 'host'], 'pixelriver host');
  return hostProfileResult(ctx, 'pixelriver host');
}
