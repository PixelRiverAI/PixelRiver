// `pixelriver targets <review|wait|show>`: the look review (pixelriver-target-art references/look-review.md). `review`
// adds a round of items to the game's look review (../play-review.mts), writes a numbered sheet of its pictures and
// prints the link line to the review in the game's Home page (../home-link.mts): per item the owner checks it (almost
// perfect), X's it (nothing wanted) or leaves it, writes notes with marks on it, and sends the round; `wait` hands
// the agent the whole round at once, grouped by item. No window is started: a second `review` while the Home tab is
// open adds a round there and closes nothing. The rest of `pixelriver targets` is Game Targets (./game-targets.mts).
import path from 'node:path';
import { collectRepeated } from '../args.mts';
import { CliError, count, usage } from '../output.mts';
import { errorMessage, field } from '../guards.mts';
import { ownerLink } from '../home-link.mts';
import { toPosix } from '../paths.mts';
import { readSession, sessionDir } from '../play.mts';
import { handOverText, legacyPending, newestReview, openReview, parseSheetSpec, postSummary, readLooks, readSends, readSummaries, reviewHandOver, reviewImages, withReviewWriter } from '../play-review.mts';
import { ROUND_REVIEW_ID } from '../review-round.mts';
import { unattendedReason } from '../services/bakeoff.mts';
import { projectRootOf } from '../services/extend.mts';
import { pixelriverHome } from '../services/home.mts';
import { parseDuration } from '../services/pages.mts';
import { writeSheet } from '../sheet.mts';
import { findFrames, stateOf } from '../targets.mts';
import { ownerTurns } from '../turns.mts';
import { GAME_TARGET_COMMANDS, GAME_TARGET_FLAGS, plain, repeated } from './game-targets.mts';
import type { CommandContext, CommandResult } from './index.mts';

type TargetsContext = CommandContext & { env?: Record<string, string | undefined>; deps?: Record<string, any> };

/** Flags that never take a value (registered in commands/index.mts). */
export const TARGETS_BOOLEANS = Object.freeze(['browser', 'all']);
const GLOBAL_FLAGS = Object.freeze(['json', 'cwd', 'help']);
/** How long `wait` waits, unless --timeout says otherwise. */
export const REVIEW_TIMEOUT_MS = 60 * 60 * 1000;
const WAIT_POLL_MS = 500;
/** The round's place in the game's Home page. */
const REVIEW_PLACE = `/review/${ROUND_REVIEW_ID}`;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function checkFlags(flags: CommandContext['flags'], { values = [], booleans = [] }: { values?: readonly string[]; booleans?: readonly string[] }, sub: string) {
  for (const [name, value] of Object.entries(flags)) {
    if (GLOBAL_FLAGS.includes(name)) continue;
    if (booleans.includes(name)) {
      if (typeof value !== 'boolean') usage(`--${name} takes no value`);
      continue;
    }
    if (values.includes(name)) {
      if (typeof value !== 'string' || value === '') usage(`--${name} needs a value`);
      continue;
    }
    const allowed = [...values, ...booleans].map((f) => `--${f}`);
    usage(`pixelriver targets ${sub} does not take --${plain(name, 40)}${allowed.length ? ` (it takes ${allowed.join(', ')} and --json)` : ' (only --json)'}`);
  }
}

function requireProject(ctx: CommandContext) {
  const root = projectRootOf(ctx.cwd);
  if (!root) throw new CliError('this is not a PixelRiver project (no pixelriver/project.json)', 1, { error: { code: 'not-a-project', fix: 'run it inside the game project (pixelriver init creates pixelriver/project.json)' } });
  return root;
}

/** `--title <state>=<title>` (repeatable): what each state's images show, on the strip and in the hand-over. */
function titlesFrom(ctx: CommandContext) {
  const raw = Array.isArray(ctx.rawArgv) ? ctx.rawArgv : [];
  const given = collectRepeated(raw, 'title');
  if (!given.length && typeof ctx.flags.title === 'string') given.push(ctx.flags.title);
  return new Map(given.map((v) => {
    const eq = v.indexOf('=');
    if (eq < 1 || eq === v.length - 1) usage(`--title takes <state>=<title> (got "${plain(v, 60)}")`);
    return [stateKey(v.slice(0, eq)), v.slice(eq + 1)];
  }));
}
/** A state as `stateOf` spells it (lower case, dashes): `Core_Gameplay` names core-gameplay. */
const stateKey = (s: unknown) => String(s).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');

/** The open look review, or a refusal that says how to start one. */
function openSession(root: string) {
  const s = newestReview(root, { open: true });
  if (!s) throw new CliError('there is no open look review', 1, { error: { code: 'targets-review-missing', fix: 'start one: pixelriver targets review <file|state=file>… --scope "<what this round is about>"' } });
  return s;
}

/** Has the review ended, and how (by the player or the agent)? null while it is open. `home` is not read: the session says it. */
export function reviewEnded(home: unknown, root: string, id: string) {
  const session = readSession(root, id);
  if (!session) return 'agent';
  return session.ended ? (field(session.ended, 'by') === 'agent' ? 'agent' : 'player') : null;
}

/** `<state>=<path>` or `<path>`: the state a file shows (given, else its name without numbers) and its absolute path. */
function stateAndPath(cwd: string, arg: string) {
  const m = /^([a-z0-9][a-z0-9-]{0,62})=(.+)$/.exec(arg);
  const file = path.resolve(cwd, m ? m[2] : arg);
  return { state: m ? m[1] : stateOf(file), file };
}

/**
 * The items a round shows: positionals (any kind a look review shows, by extension), `--sheet <file>=<cols>x<rows>[@<fps>]`
 * or `--sheet <file>=<atlas.json>` (a sprite sheet as an animation), `--frames <folder>[@<fps>]` (numbered frames as an
 * animation); `--all`: the drafts in .pixelriver/drafts/images/. A file named twice is one item (its --sheet wins).
 */
function roundItems(ctx: CommandContext, root: string) {
  const out = new Map();
  // Windows and macOS file systems ignore case by default: two spellings of one file are one item
  const key = (file: string) => (process.platform === 'win32' || process.platform === 'darwin' ? file.toLowerCase() : file);
  for (const arg of ctx.argv) {
    const { state, file } = stateAndPath(ctx.cwd, arg);
    if (!out.has(key(file))) out.set(key(file), { state, source: file });
  }
  for (const v of repeated(ctx, 'sheet')) {
    const eq = v.lastIndexOf('=');
    if (eq < 1 || eq === v.length - 1) usage(`--sheet takes <file>=<cols>x<rows>[@<fps>] or <file>=<atlas.json> (got "${plain(v, 60)}")`);
    const { state, file } = stateAndPath(ctx.cwd, v.slice(0, eq));
    const sheet = parseSheetSpec(v.slice(eq + 1));
    out.set(key(file), { state, source: file, sheet: sheet.atlas ? { atlas: path.resolve(ctx.cwd, sheet.atlas) } : sheet });
  }
  for (const v of repeated(ctx, 'frames')) {
    const m = /^(.+?)(?:@(\d{1,3}(?:\.\d{1,2})?))?$/.exec(v);
    if (!m) usage('--frames needs a frame folder, optionally followed by @<fps>.');
    const fps = m[2] ? Number(m[2]) : null;
    if (fps !== null && (fps <= 0 || fps > 120)) usage(`--frames: frames per second are 1-120 (got ${fps})`);
    const { state, file } = stateAndPath(ctx.cwd, m[1].replace(/[\\/]+$/, ''));
    out.set(key(file), { state, source: file, frames: { fps } });
  }
  if (ctx.flags.all === true) for (const f of findFrames(root, { all: true })) if (!out.has(key(f.file))) out.set(key(f.file), { state: f.state, source: f.file });
  return [...out.values()];
}

/** "3 images, 1 animation and 1 model": a round's items by kind. */
function kindCounts(items: Array<{ kind?: string }>) {
  const counts = new Map();
  for (const im of items) counts.set(im.kind ?? 'image', (counts.get(im.kind ?? 'image') ?? 0) + 1);
  const word = (k: string) => (k === 'audio' || k === 'video' || k === 'text' ? `${k} file` : k);
  const parts = [...counts].map(([k, n]) => `${n} ${word(k)}${n === 1 ? '' : 's'}`);
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0] ?? '0 items';
}

/**
 * The numbered sheet of a round: its pictures that are PNG files, each under its item number (the number the owner
 * can answer with in chat). Written into the review's session; null when the round has no PNG, or `{ error }` when
 * one could not be read.
 */
function roundSheet(root: string, session: NonNullable<ReturnType<typeof readSession>>, round: unknown, added: ReturnType<typeof openReview>['images']) {
  const dir = sessionDir(root, session.id);
  const pngs = added.filter((im) => (im.kind ?? 'image') === 'image' && /\.png$/i.test(im.file ?? ''));
  if (!pngs.length) return null;
  const out = path.join(dir, `round-${round}-sheet.png`);
  try {
    // the filter above kept only items whose file ends in .png
    writeSheet({ out, files: pngs.map((im) => path.join(dir, im.file!)), labels: pngs.map((im) => `${im.n}  R${round}`) });
  } catch (err) {
    return { error: plain(errorMessage(err) ?? String(err), 200) };
  }
  return { file: toPosix(path.relative(root, out)), items: pngs.map((im) => im.n) };
}

/** "5 items", "1 item": a round's items in one word, whatever their kinds. */
const itemCount = (n: number) => `${n} ${n === 1 ? 'item' : 'items'}`;

async function review(ctx: TargetsContext) {
  checkFlags(ctx.flags, { values: ['timeout', 'title', 'scope', 'sheet', 'frames'], booleans: TARGETS_BOOLEANS }, 'review');
  const root = requireProject(ctx);
  const env = ctx.env ?? process.env;
  const deps = ctx.deps ?? {};
  const nobody = unattendedReason(env);
  if (nobody) throw new CliError(`an unattended run (${nobody}) has nobody to mark a round`, 1, { error: { code: 'targets-unattended', fix: 'choose the images yourself with fresh judges (references/target-frame-judging.md), then lock them (pixelriver targets lock)' } });
  // positionals: files of any kind a look review shows, or <state>=<file> to name the state one shows; --sheet and
  // --frames name animations; none: the open review's link again
  const items = roundItems(ctx, root);
  const titles = titlesFrom(ctx);
  let session;
  let round;
  let added: ReturnType<typeof openReview>['images'] = [];
  let warnings: string[] = [];
  if (!items.length) {
    session = openSession(root);
    round = field(session.review.rounds, 'length') ?? 0;
  } else {
    ({ session, round, images: added, warnings = [] } = openReview(root, { files: items.map((f) => ({ ...f, title: titles.get(f.state) ?? null })), scope: typeof ctx.flags.scope === 'string' ? ctx.flags.scope : null }));
  }
  const images = reviewImages(root, session.id);
  const inRound = images.filter((im) => im.round === round);
  const sheet = added.length ? roundSheet(root, session, round, added) : null;
  const home = pixelriverHome(env);
  // the link is to the review in the game's Home page: the plain address while a tab is open (it shows the round),
  // else a link from a new Home, opened in the browser
  const link = await (deps.ownerLink ?? ownerLink)(root, { to: REVIEW_PLACE, home, env, browser: ctx.flags.browser !== false, deps });
  const row = (await ownerTurns(root, { home, env })).find((r) => r.kind === 'mark') ?? null;
  const label = `Your turn: ${row ? row.title[0].toLowerCase() + row.title.slice(1) : 'mark the target images'}`;
  const linkLine = `**[${label}](${link.url})**`;
  const text = [
    added.length ? `round ${round} added: ${itemCount(added.length)} · review ${ROUND_REVIEW_ID}` : `round ${round}: ${itemCount(inRound.length)} · review ${ROUND_REVIEW_ID}`,
    ...warnings.map((w) => `warn ${w}`),
    ...(ctx.flags.timeout !== undefined ? ['warn --timeout no longer applies to review: the round stays in Home until it is sent or the look is locked'] : []),
    ...(sheet?.file ? [`sheet: ${sheet.file} (numbered: attach it where your host shows images)`,
      `Round ${round} · ${added.filter(im => sheet.items.includes(im.n)).map(im => `${im.n}. ${plain(im.title || im.state || path.basename(im.source))}`).join(' · ')}`,
      `For a chat reply, keep the round and item number together, e.g. “Round ${round}, item ${sheet.items[0]}”.`,
    ] : sheet?.error ? [`warn the numbered sheet was not made: ${sheet.error}`] : []),
    'next: pixelriver turn wait (in the background)',
    'link line (the last line of your message, alone, bold):',
    linkLine,
  ].join('\n');
  const data = {
    session: session.id, round, scope: session.review.scope, review: ROUND_REVIEW_ID, url: link.url, linkLine, images: images.length,
    added: added.map((im) => ({ n: im.n, kind: im.kind ?? 'image', state: im.state, title: im.title, source: im.source })),
    sheet: sheet?.file ?? null, browser: link.opened ? 'opened' : link.tokened ? 'not-opened' : 'tab-open', next: 'pixelriver turn wait',
  };
  return { data, text };
}

/**
 * Block until the player sends the round (or the review ends), polling the review's hand-over in its session store.
 * Shared with `pixelriver play wait` on a review session. `home` is accepted and not read.
 */
export async function waitForReview(root: string, id: string, { home, timeoutMs = REVIEW_TIMEOUT_MS }: { home: unknown; timeoutMs?: number }): Promise<{ data: Record<string, any>; text: string; exitCode?: number }> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const sent = reviewHandOver(root, id);
    if (sent) return { data: sent, text: handOverText(sent) };
    const how = reviewEnded(home, root, id);
    if (how) {
      const left = reviewHandOver(root, id, { ended: true });
      if (!left) return { data: { session: id, state: 'ended', how, images: [] }, text: `Look review ${id} is gone (${how}): start a new one with pixelriver targets review <files…>.`, exitCode: 1 };
      return { data: { ...left, how }, text: `${handOverText(left)}\nThe review ended (${how}): a new round starts a new review (pixelriver targets review <files…>).`, exitCode: left.images.some((im) => im.mark || im.notes.length) ? 0 : 1 };
    }
    if (Date.now() >= deadline) return { data: { session: id, state: 'pending', images: [] }, text: `Look review ${id}: no new send to collect. To keep waiting, run pixelriver play wait --session ${id}.`, exitCode: 1 };
    await sleep(Math.min(WAIT_POLL_MS, Math.max(1, deadline - Date.now())));
  }
}

async function wait(ctx: TargetsContext) {
  checkFlags(ctx.flags, { values: ['timeout'] }, 'wait');
  if (ctx.argv.length) usage('pixelriver targets wait takes no arguments (it follows the open look review)');
  const root = requireProject(ctx);
  const session = newestReview(root, { open: true }) ?? newestReview(root);
  if (!session) throw new CliError('there is no look review yet', 1, { error: { code: 'targets-review-missing', fix: 'start one: pixelriver targets review <file|state=file>…' } });
  return waitForReview(root, session.id, { home: pixelriverHome(ctx.env ?? process.env), timeoutMs: ctx.flags.timeout === undefined ? REVIEW_TIMEOUT_MS : parseDuration(ctx.flags.timeout) });
}

async function show(ctx: TargetsContext) {
  checkFlags(ctx.flags, {}, 'show');
  if (ctx.argv.length) usage('pixelriver targets show takes no arguments');
  const root = requireProject(ctx);
  const session = newestReview(root, { open: true }) ?? newestReview(root);
  if (!session) throw new CliError('there is no look review yet', 1, { error: { code: 'targets-review-missing', fix: 'start one: pixelriver targets review <file|state=file>…' } });
  const images = reviewImages(root, session.id);
  const looks = readLooks(root, session.id);
  const sends = readSends(root, session.id);
  const summaries = readSummaries(root, session.id);
  const lines = [`Look review "${session.review.scope}" (session ${session.id}${session.ended ? ', ended' : ''}): ${count(session.review.rounds.length, 'round')}, ${count(images.length, 'image')}, ${count(sends.length, 'send')}.`];
  for (const im of images) lines.push(`  ${im.n}  round ${im.round}  ${im.kind ?? 'image'}  ${im.title ?? im.state ?? ''}  ${looks[im.n]?.mark ?? '—'}  ${im.source}`);
  for (const s of summaries) lines.push(`Round ${s.r} summary: ${plain(s.text, 160)}`);
  lines.push(legacyPending(sends) ? 'Older feedback needs owner confirmation. Ask the owner to check it in Studio or confirm on a new review.' :
    sends.some((s) => !s.delivered) ? 'A send is waiting. Use pixelriver targets wait for the sent version.' : 'No pending sends. The marks above are current.');
  return { data: { session: session.id, scope: session.review.scope, rounds: session.review.rounds, images, looks, sends, summaries }, text: lines.join('\n') };
}

/**
 * `summary` also shows in the open review, as the first card of its notes. A review that has ended keeps it too (it is
 * the answer to the round the owner sent, which the start of a new game reads: game-start.mts), shown nowhere.
 * @returns whether an open review shows it
 */
const postToWindow = (root: string, { r, text, replyTo }: { r: number; text: string; replyTo?: string }) => {
  const open = newestReview(root, { open: true });
  const s = open ?? newestReview(root);
  if (!s) return false;
  postSummary(root, s.id, { r: Math.min(r, s.review.rounds.length || r), text, replyTo });
  return Boolean(open) && readSummaries(root, s.id).at(-1)?.r === r;
};

/** A Game Targets subcommand (./game-targets.mts), with its flags checked and the project found. */
const gameTargets = (sub: string) => async (ctx: TargetsContext) => {
  checkFlags(ctx.flags, { values: GAME_TARGET_FLAGS[sub] }, sub);
  const root = requireProject(ctx);
  const run = (context: TargetsContext) => GAME_TARGET_COMMANDS[sub](context, root, sub === 'summary' ? { post: postToWindow } : undefined);
  const reply = ctx.flags['reply-to'];
  if (sub !== 'summary') return run(ctx);
  return withReviewWriter(root, () => {
    const current = newestReview(root, { open: true });
    const wrong = () => new CliError('This summary no longer matches the feedback waiting in Studio.', 1, { error: {
      code: 'targets-summary-stale', fix: 'Keep the summary file. Check pixelriver turn and confirm which round you are answering.',
    } });
    if (reply === undefined) {
      const session = current ?? newestReview(root);
      const explicit = ctx.flags.round !== undefined;
      const round = Number(ctx.flags.round);
      if (session && explicit && round > session.review.rounds.length) throw wrong();
      // A chat decision can still name a round with no Send. Never let an old
      // command or the wiki's automatic number answer a different approval.
      if (current && readSends(root, current.id).some(s => s.round && (!explicit || s.round === round))) {
        throw new CliError('Use the receipt for this review summary.', 1, { error: {
          code: 'targets-summary-receipt', fix: 'Use --reply-to from the latest pickup for that round. For a different round answered in chat, specify --round.',
        } });
      }
      return run(ctx);
    }
    if (!current) throw wrong();
    const sends = readSends(root, current.id);
    const found = sends.find(row => current.id + '/' + row.k === reply);
    if (!found?.round || !found.delivered || (ctx.flags.round !== undefined && Number(ctx.flags.round) !== found.round)
      || sends.some(s => s.round === found.round && s.k > found.k)) throw wrong();
    return run({ ...ctx, flags: { ...ctx.flags, round: String(found.round) } });
  });
};

const SUBCOMMANDS: Readonly<Record<string, (ctx: TargetsContext) => Promise<CommandResult & { text: string }>>> = { review, wait, show, ...Object.fromEntries(Object.keys(GAME_TARGET_COMMANDS).map((sub) => [sub, gameTargets(sub)])) };

/** @param ctx */
export async function run(ctx: TargetsContext) {
  const [sub, ...rest] = ctx.argv;
  const fn = Object.hasOwn(SUBCOMMANDS, sub ?? '') ? SUBCOMMANDS[sub] : null;
  if (!fn) usage(`Unknown or missing targets subcommand "${plain(sub ?? '', 40)}" (expected: ${Object.keys(SUBCOMMANDS).join(', ')})`);
  return fn({ ...ctx, argv: rest });
}
