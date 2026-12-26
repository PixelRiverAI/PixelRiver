// `pixelriver playtest step <session> new [--from <setup>] | "<moves>" | end` (and with only the session, where it stands;
// with nothing, the open ones): play the game a few moves at a time in a browser that stays open between calls
// (../warm-host.mts, ../play-session.mts). commands/playtest.mts hands the subcommand here.
import path from 'node:path';
import { count, usage } from '../output.mts';
import { toPosix } from '../paths.mts';
import type { Heard, TurnReport } from '../play-session.mts';
import { parseMoves } from '../play-session.mts';
import { findProjectRoot } from '../project.mts';
import { isRecord } from '../guards.mts';
import { askWarmHost, SESSION_IDLE_MIN, SESSION_NAME, STEP_DIR, WAIT_S } from '../warm-host.mts';
import type { SessionInfo, WarmTarget } from '../warm-host.mts';
import { intFlag, sizeFlag, targetFlags } from './playtest.mts';
import type { CommandContext, CommandResult } from './index.mts';

const FORMS = 'pixelriver playtest step <session> new [--from <setup>] | "<moves>" | end';
/** The flags each form takes beside the globals: a flag of `new` on a move would be silently ignored otherwise. */
const NEW_FLAGS = ['from', 'seed', 'size', 'idle', 'wait', 'url', 'cmd', 'port', 'dir', 'preview', 'reuse-build'];

const hhmm = (iso: string) => {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const heard = (list: Heard) => list.map((h) => (h.n > 1 ? `${h.name} x${h.n}` : h.name)).join(', ');

/** A turn as a player reads it: the pictures first, then what was heard, what went wrong, and the next command. */
export function turnText(r: TurnReport, info: SessionInfo, renderer: string | null): string {
  const what = r.moves.length ? `${count(r.frames, 'frame')} (${(r.frames / 60).toFixed(1)} s of play)` : r.from ? `at "${r.from}"` : 'at the title';
  const lines = [
    `${r.session}, turn ${r.turn}: ${what}${renderer ? `, drawn on ${renderer}` : ''}`,
    `picture: ${r.picture}${r.scale > 1 ? ` (drawn at ${r.scale}x: a point to click or tap is its pixels divided by ${r.scale})` : ''}`,
  ];
  if (r.strip) lines.push(`strip: ${r.strip} (frames ${r.stripFrames.map((f) => `+${f}`).join(', ')})`);
  if (r.moves.length) lines.push(`heard: ${heard(r.sounds) || 'nothing'}${r.events.length ? ` | game events: ${heard(r.events)}` : ''}`);
  if (r.failed) lines.push(`the move "${r.failed.move}" did not work, and those after it were not played: ${r.failed.error}`);
  for (const n of r.notes) lines.push(`note: ${n}`);
  for (const e of r.pageErrors) lines.push(`page error: ${e}`);
  lines.push(`next: pixelriver playtest step ${r.session} "<moves>", e.g. "right 30, right+space 14, wait 20" (the game stands still until then; without a move the session closes itself at ${hhmm(info.closesAt)}; "end" closes it now)`);
  return lines.join('\n');
}

/** The host's answers, checked at their edge: the host wrote them from the types it shares with this file. */
const isTurn = (v: unknown): v is { report: TurnReport; info: SessionInfo; renderer: string | null; served?: string[] } => isRecord(v) && isRecord(v.report) && isRecord(v.info);
const isInfo = (v: unknown): v is SessionInfo => isRecord(v) && typeof v.name === 'string' && typeof v.closesAt === 'string';

export async function run({ argv, flags, cwd, stderr }: CommandContext): Promise<CommandResult> {
  const [session, ...rest] = argv;
  const root = findProjectRoot(cwd);
  const waitMs = (intFlag(flags, 'wait', 5, 3600) ?? WAIT_S) * 1000;
  const ask = (request: Parameters<typeof askWarmHost>[1]) => askWarmHost(root, request, { waitMs, say: (line) => stderr.write(`${line}\n`) });
  if (session === undefined) {
    const got = await ask({ op: 'show', session: null });
    const open = isRecord(got) && Array.isArray(got.sessions) ? got.sessions.filter(isInfo) : [];
    return { data: { sessions: open }, text: open.length ? open.map((s) => `${s.name}: turn ${s.turn}${s.from ? `, from "${s.from}"` : ''}, ${s.playing ? `a move plays since ${hhmm(s.playing)}` : `closes itself at ${hhmm(s.closesAt)} without a move`}`).join('\n') : `no play session is open: ${FORMS}` };
  }
  if (!SESSION_NAME.test(session)) usage(`"${session}" is no session name: letters, digits, - and _, at most 40 (${FORMS})`);
  const word = rest.length === 1 ? rest[0] : null;
  if (word !== 'new') for (const f of NEW_FLAGS) if (f !== 'wait' && flags[f] !== undefined) usage(`--${f} goes with "new": pixelriver playtest step ${session} new --${f} …`);
  if (!rest.length) {
    const got = await ask({ op: 'show', session });
    if (!isInfo(got)) return { data: { session, open: false }, text: `no session "${session}" is open: pixelriver playtest step ${session} new`, exitCode: 1 };
    // a move still under way: the last turn below is the one before it
    const playing = got.playing ? `${session} still plays a move, since ${hhmm(got.playing)} (pixelriver playtest step ${session} end cuts it short)` : null;
    return { data: got, text: [playing, got.last ? turnText(got.last, got, null) : playing ? null : `${session} is open`].filter(Boolean).join('\n') };
  }
  if (word === 'end') {
    const got = await ask({ op: 'end', session });
    const left = isRecord(got) && Array.isArray(got.left) ? got.left.map(String) : [];
    const was = isRecord(got) && got.ended === true;
    const dir = toPosix(path.join(STEP_DIR, session));
    return { data: got ?? { ended: false, left }, text: was ? `${session} ended after turn ${isRecord(got) ? Number(got.turns) : 0}: its pictures stay in ${dir}/${left.length ? ` (still open: ${left.join(', ')})` : isRecord(got) && got.browserClosed === true ? '; the browser is closed' : ''}` : `no session "${session}" was open` };
  }
  let got: unknown;
  if (word === 'new') {
    const t = targetFlags(flags);
    if (t.prod) usage('--prod serves the build without the playtest kit, and a session needs the kit: use --preview for a frozen build');
    const named = t.url !== undefined || t.cmd !== undefined || t.dir !== undefined || t.port !== undefined || t.preview || t.reuseBuild;
    const target: WarmTarget = { url: t.url ?? null, dir: t.dir === undefined ? null : path.resolve(cwd, t.dir), cmd: t.cmd ?? null, port: t.port ?? null, preview: t.preview, reuseBuild: t.reuseBuild };
    const from = flags.from === undefined ? null : typeof flags.from === 'string' && flags.from ? flags.from : usage('--from needs the name of a setup the game declares');
    got = await ask({ op: 'open', session, from, seed: intFlag(flags, 'seed', 0, 4294967295) ?? 1, size: sizeFlag(flags) ?? null, idleMin: intFlag(flags, 'idle', 1, 240) ?? SESSION_IDLE_MIN, target: named ? target : null });
  } else {
    const moves = rest.join(' ');
    parseMoves(moves); // a wrong move is a usage error here, before a session is asked
    got = await ask({ op: 'move', session, moves });
    if (got === null) return { data: { session, open: false }, text: `no session "${session}" is open (one closes itself without a move): pixelriver playtest step ${session} new`, exitCode: 1 };
  }
  if (!isTurn(got)) throw new Error('the warm browser answered with no turn');
  for (const n of got.served ?? []) stderr.write(`note: ${n}\n`);
  return { data: got, text: turnText(got.report, got.info, got.renderer), exitCode: got.report.failed ? 1 : 0 };
}
