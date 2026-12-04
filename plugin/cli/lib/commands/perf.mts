// `pixelriver perf probe [--seconds N] [--scenario <name>] [--size <size>] [--software] [--url U | --cmd "<dev cmd>" --port N | --preview [--reuse-build] | --prod]
//    [--dir <game dir>] [--out dir]`
// `pixelriver perf hitch [--scenario a,b] [--start <key>|<selector>] [--size <size>] [--rounds N] [--software]
//    [--url U | --cmd "<dev cmd>" --port N | --preview [--reuse-build] | --prod] [--dir <game dir>] [--out dir]`
//    (--start: a key name such as Enter, Space or KeyP, else a selector to click such as #play, button or text=Play)
import { formatPerf, perfProbe, PROBE_MAX_SECONDS, PROBE_MIN_SECONDS, PROBE_SECONDS } from '../perf.mts';
import { formatHitch, MAX_ROUNDS, perfHitch } from '../hitch.mts';
import { usage } from '../output.mts';
import { targetFlags } from './playtest.mts';
import type { CommandContext } from './index.mts';

/** @param ctx */
export async function run({ argv, flags, cwd, env, stderr }: CommandContext & { env?: Record<string, string | undefined> }) {
  const [sub, ...extra] = argv;
  if (sub !== 'probe' && sub !== 'hitch') usage(`pixelriver perf needs a subcommand: probe or hitch${sub ? ` (got "${sub}")` : ''}`);
  if (extra.length) usage(`pixelriver perf ${sub} takes no positional arguments (got "${String(extra[0]).slice(0, 40)}"): the game folder goes in --dir`);
  const value = (k: string) => {
    if (flags[k] === undefined || flags[k] === false) return undefined;
    if (flags[k] === true) usage(`--${k} needs a value`);
    return String(flags[k]);
  };
  if (sub === 'hitch') {
    if (flags.seconds !== undefined) usage('pixelriver perf hitch takes no --seconds: it runs until the title, Play and each hitch scenario are measured');
    const t = targetFlags(flags);
    const scenarios = (value('scenario') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    const roundsText = value('rounds');
    const rounds = roundsText === undefined ? undefined : Number(roundsText);
    if (rounds !== undefined && !(Number.isInteger(rounds) && rounds >= 1 && rounds <= MAX_ROUNDS)) usage(`--rounds takes a whole number from 1 to ${MAX_ROUNDS} (default: 1, plus a second round for the sessions whose gameplay spiked)`);
    // the default target is a playtest-mode preview build (production code with the kit), not the dev server; its wait
    // for the game's browser says so on stderr
    const report = await perfHitch({ cwd, ...t, preview: flags.preview === true ? true : undefined, scenarios, start: value('start'), size: value('size'), software: flags.software === true, ...(rounds !== undefined ? { rounds } : {}), ...(env ? { env } : {}), say: (line) => stderr?.write(`${line}\n`) });
    return { data: report, text: formatHitch(report, cwd), exitCode: report.verdict === 'green' ? 0 : 1 };
  }
  let seconds = PROBE_SECONDS;
  if (flags.seconds !== undefined && flags.seconds !== false) {
    seconds = Number(flags.seconds);
    if (flags.seconds === true || !Number.isFinite(seconds) || seconds < PROBE_MIN_SECONDS || seconds > PROBE_MAX_SECONDS) usage(`--seconds must be a number from ${PROBE_MIN_SECONDS} to ${PROBE_MAX_SECONDS} (default ${PROBE_SECONDS})`);
  }
  const target = targetFlags(flags);
  // its wait for the game's browser says so on stderr
  const report = await perfProbe({ cwd, seconds, scenario: value('scenario'), size: value('size'), software: flags.software === true, ...target, ...(env ? { env } : {}), say: (line) => stderr?.write(`${line}\n`) });
  return { data: report, text: formatPerf(report, cwd) };
}
