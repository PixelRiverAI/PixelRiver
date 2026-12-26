// `pixelriver project [show]` and `pixelriver project set <key>=<value> [...] [--reason "user: <words>"] [--user-approved "<words>"]`
import { existsSync } from 'node:fs';
import path from 'node:path';
import { PROJECT_FILE, findProjectRoot, readProject, setProject } from '../project.mts';
import { consentValues, grantedProject, grants, recordConfirmations, recordPick, touchesConsent } from '../machine-record.mts';
import { modelChoices, modelPlan } from '../model-plan.mts';
import { userApproval } from '../budget.mts';
import { criticLastAt, doneAuditGapsAt } from '../wiki.mts';
import { handsOffReason } from '../verdicts.mts';
import { fail, usage } from '../output.mts';
import { errorCode, errorMessage, field, isRecord } from '../guards.mts';
import { toPosix } from '../paths.mts';
import { hitchName } from '../hitch-report.mts';
import type { HitchFound } from '../hitch-report.mts';
import type { CommandContext } from './index.mts';

/**
 * The step after `stage=building`, last in its output: the build loop is the pixelriver-build skill, and an agent that
 * came from the interview (a hands-off one-shot above all) may not have loaded it.
 */
const BUILD_NEXT = "next: load the pixelriver-build skill with your host's skill tool (Codex: open its SKILL.md), unless it is loaded, and follow it";

/**
 * The step after `stage=finishing` under a 2-hour budget (milestone.mts closeNeedsPlaytest): no milestone close ran a
 * production playtest, so Finishing 3's is the first, and what pixelriver audit ready and done-audit check 8 read.
 */
const FINISHING_PLAYTEST_NEXT = "next: Finishing 3's pixelriver playtest . --sizes auto --sheet --audio-coverage on the final code, alone, never beside the critic packet (no milestone close ran one under this 2-hour budget; pixelriver audit ready and done-audit check 8 read it)";

/** @param ctx */
export async function run({ argv, cwd, flags = {}, env = process.env }: CommandContext & { env?: Record<string, string | undefined> }) {
  const [sub = 'show', ...rest] = argv;
  const root = findProjectRoot(cwd);
  if (sub === 'show') {
    const project = attempt(() => readProject(root));
    // who approves the art and who picks among a recipe run's takes: two choices, each said with what decides it
    const { approvalWords } = await import('../recipes/approval.mts');
    const { pickWho, PICK_SETTING_WORDS } = await import('../recipes/choices.mts');
    const art = { approves: approvalWords(root, env), picks: pickWho(root, env).words };
    return { data: { root, project, art }, text: [JSON.stringify(project, null, 2), `who approves the art: ${art.approves}`, `who picks among a recipe run's takes: ${art.picks} (${PICK_SETTING_WORDS})`].join('\n') };
  }
  if (sub === 'set') {
    if (rest.length === 0) usage('pixelriver project set needs at least one <key>=<value>');
    const words = (name: string, example: string) => {
      const v = flags[name];
      if (v === undefined) return null;
      if (typeof v !== 'string' || !v.trim()) usage(`--${name} needs the words, e.g. --${name} ${example}`);
      return v;
    };
    const reason = words('reason', '"user: <the user\'s words>"');
    const userApproved = words('user-approved', '"<the user\'s words>"');

    // the done gate's playtest part reads the newest playtest report, and its review part `pixelriver review
    // status`: loaded only when a stage is set
    const setsStage = rest.some((a) => /^\s*stage\s*=/.test(a));
    const playtest = setsStage ? await import('../playtest.mts') : null;
    const review = setsStage ? await import('../review.mts') : null;
    const runsLib = setsStage ? await import('../scenario-runs.mts') : null;
    const hitchLib = setsStage ? await import('../hitch.mts') : null;
    // the start of a new game: stage=building out of the interview is held to what the start still owes the owner, and
    // an order to build (build=ordered) needs a start that has not been made
    const gameStart = setsStage || rest.some((a) => /^\s*build\s*=/.test(a)) ? await import('../game-start.mts') : null;
    const studio = setsStage ? await import('../game-brief.mts') : null;
    const rounds = setsStage ? await import('../interview.mts') : null;
    const startCheckOf = gameStart ? (dir: string, before: Record<string, unknown>) => {
      const check = gameStart.startCheck(dir, before, { env, round: rounds?.startRound(dir, { env }) ?? null });
      if (!check || check.refusal || !studio) return check;
      const brief = studio.gameBrief(dir);
      const models = brief.editable && modelChoices(brief.fields);
      const ui = brief.editable && studio.uiChoices(brief.fields);
      return models || ui ? { ...check, record: { ...check.record, ...(models ? { modelChoices: models } : {}), ...(ui ? { uiChoices: ui } : {}) } } : check;
    } : null;
    // playtest!, runsLib!, review!: each is loaded whenever setsStage is true, the only case that makes this closure
    const doneCheckOf = setsStage ? (dir: string) => {
      const hit = joinDoneChecks([playtestDoneCheck(dir, playtest!), scenarioGpuDoneCheck(dir, runsLib!), scenarioPictureDoneCheck(dir, runsLib!), reviewDoneCheck(dir, review!, env), hitchDoneCheck(dir, hitchLib), auditDoneCheck(dir, env)]);
      const open = uncomparedNote(dir, runsLib!);
      return hit && open ? { ...hit, message: `${hit.message} Besides, ${open}` } : hit;
    } : null;
    // a `style` set by hand is checked against the style atlas (loaded only then): its id a style's, its name that style's
    const styles = rest.some((a) => /^\s*style\s*[.=]/.test(a)) ? await import('../styles.mts') : null;
    const styleName = styles ? (id: string) => styles.styleById(id)?.name ?? null : null;
    // a running budget clock cut short, and a done gate's blocker, take the user's own words (--user-approved "…" or
    // --reason "user: …"); --force alone overrides neither
    let result;
    try {
      result = attempt(() => setProject(root, rest, { reason, userApproved, criticLastOf: criticLastAt, doneCheckOf, styleName, startCheckOf }));
    } catch (err) {
      // --force against a refusal (exit 1, "<what> refused: …") is the M gate's "--force use"; a usage error is not
      if (flags.force === true && isRefusal(err)) await forceSignal(root, rest);
      throw err;
    }
    const { project, changed, notes = [] } = result;
    // the user's yes to a hands-off build, keep-going, paid calls, an allowance or workflows, kept on this machine:
    // a project.json value of that kind counts only where this command recorded it (machine-record.mts)
    const said = userApproval({ reason, userApproved }).words;
    notes.push(...confirmConsents(root, rest, project, env, said));
    if (rest.some((a) => /^\s*services(\.imageProvider)?\s*=/.test(a))) notes.push(...(await keepPicturesPick(root, project, env, said)));
    // a dollar budget on a service that prices its calls in credits, with no dollar price of one on its card, counts
    // none of them (each is sent with a warning): said here too, where the budget is set
    const budgeted = rest.flatMap((a) => /^\s*services\.([^.=\s]+)[.=]/.exec(a)?.[1] ?? []);
    if (budgeted.length) notes.push(...(await uncountedBudgets(root, project, budgeted, env)));
    if (changed.includes('stage') && project.stage === 'done') notes.push(...[uncomparedNote(root, runsLib!)].flatMap((n) => n ?? []), ...(await atDone(root, env)));
    // the default for where object menus show: the owner's own choice in the Play window, if any, still wins there
    if (rest.some((a) => /^\s*play(\.objectMenu)?\s*=/.test(a))) {
      const { readPlayPrefs } = await import('../play.mts');
      const own = readPlayPrefs(root).objectMenu;
      if (own) notes.push(`the owner chose "${own.value}" in the Play window on this computer: theirs wins there; yours is the default`);
    }
    if (changed.includes('stage') && project.stage === 'building') {
      const models = modelPlan(field(field(field(project, 'start'), 'build'), 'modelChoices'));
      if (models) notes.push(`${models.quality} · ${models.costs}. ${models.guidance}`);
      const ui = studio?.uiPlan(field(field(field(project, 'start'), 'build'), 'uiChoices'));
      if (ui) notes.push([ui.mode, ui.visibility, ui.interface?.direction, ui.guide].filter(Boolean).join(' · '));
      notes.push(BUILD_NEXT);
    }
    if (changed.includes('stage') && project.stage === 'finishing' && !(await import('./milestone.mts')).closeNeedsPlaytest(project)) notes.push(FINISHING_PLAYTEST_NEXT);
    const text = [changed.length ? `updated pixelriver/project.json: ${changed.join(', ')}` : 'pixelriver/project.json unchanged', ...notes].join('\n');
    return { data: { root, project, changed, notes }, text };
  }
  return usage(`Unknown subcommand "project ${sub}" (expected: show, set)`);
}

/**
 * The warnings for the dollar budgets (`services.<id>.allowance` in mode budget, with `usd` and no `credits`) of the
 * named services whose cards price their calls in credits and state no dollar price of a credit: such a budget counts
 * none of their calls, so it stops none of them.
 */
async function uncountedBudgets(root: string, project: unknown, ids: string[], env: Record<string, string | undefined>) {
  const { loadCards } = await import('../services/cards.mts');
  const { creditUsd, pricesInCredits } = await import('../services/pricing.mts');
  const { pixelriverHome } = await import('../services/home.mts');
  const { providers } = loadCards({ home: pixelriverHome(env), projectRoot: root });
  return [...new Set(ids)].flatMap((id) => {
    const allowance = field(field(field(project, 'services'), id), 'allowance');
    if (!isRecord(allowance) || allowance.mode !== 'budget' || typeof allowance.usd !== 'number' || typeof allowance.credits === 'number') return [];
    const card = providers.get(id);
    if (!card || !pricesInCredits(card) || creditUsd(card) !== null) return [];
    return [`warning: ${id} prices its calls in credits and its card states no dollar price of a credit, so the dollar budget counts none of them: each is sent with a warning, and the budget stops none. Set it in credits: pixelriver project set services.${id}.allowance.credits=<the amount> --user-approved "<their words>"`];
  });
}

/**
 * Record on this machine the consent values (machine-record.mts CONSENT_KEYS, each provider's allowance) that the
 * assignments set or clear, as the project now holds them: an assignment names a consent key when it is that key, a
 * key inside it (services.meshy.allowance.mode) or an object that holds it (services, orchestration). `control` and
 * `handsOff` move together (project.mts controlInStep), so either names both. Setting a value the project already has
 * records it too: that is how the user's yes to a value a cloned project carries is given. Only a value that grants
 * something is said to be a yes. `words`: the user's own, kept with it. Never fails the command.
 * @returns notes
 */
function confirmConsents(root: string, assignments: string[], project: Record<string, unknown>, env: Record<string, string | undefined>, words: string | null): string[] {
  const keys = assignments.map((a) => a.slice(0, a.indexOf('=')).trim()).filter(Boolean);
  if (keys.some((k) => k === 'control' || k === 'handsOff')) keys.push('control', 'handsOff');
  try {
    const r = recordConfirmations(root, project, (consent) => touchesConsent(keys, consent), { env, words });
    if (!r) return [];
    const values = consentValues(project);
    const yes = r.recorded.filter((k) => grants(k, values.get(k)));
    if (!yes.length && !r.removed.length) return [];
    const parts = [];
    if (yes.length) parts.push(`${yes.join(', ')} recorded as the user's yes for this folder`);
    if (r.removed.length) parts.push(`${r.removed.join(', ')} no longer recorded`);
    return [`on this machine: ${parts.join('; ')} (a copy of this project elsewhere asks again)`];
  } catch (err) {
    return [`warning: the user's yes was not recorded on this machine (${err instanceof Error ? err.message : String(err)}), so a hands-off build, keep-going, paid approval, allowance or workflow consent this command set grants nothing here yet: run the same pixelriver project set again where it can write the PixelRiver home (a sandboxed shell needs its approval for that one command)`];
  }
}

/**
 * Keep the user's choice of what makes this game's pictures on this machine (services.imageProvider), where it lets their
 * OpenAI key, or a Codex that bills one, be paid for pictures (services/paid-words.mts). In a build that goes on without
 * asking it is their choice only with their words. Never fails the command.
 * @returns notes
 */
async function keepPicturesPick(root: string, project: Record<string, unknown>, env: Record<string, string | undefined>, words: string | null): Promise<string[]> {
  const pick = field(project.services, 'imageProvider');
  if (typeof pick !== 'string') return [];
  const { PICTURES_KEY, goesUnasked } = await import('../services/paid-words.mts');
  const why = words ? null : goesUnasked(project, env);
  if (why) return pick === 'openai' ? [`${PICTURES_KEY}=openai is set, not said by the user: ${why === 'ordered' ? 'in a build they ordered' : why === 'unattended' ? 'in an unattended run' : 'in a hands-off build'} their key pays for a picture only once it is recorded with their words: pixelriver project set ${PICTURES_KEY}=openai --user-approved "<their words>"`] : [];
  try {
    recordPick(root, PICTURES_KEY, pick, { env });
    return [];
  } catch (err) {
    return [`warning: the user's choice of what makes the pictures was not kept on this machine (${errorMessage(err)}), so by itself it lets no paid picture go: run the same pixelriver project set again where it can write the PixelRiver home`];
  }
}

/** A refusal of `pixelriver project set` (exit 1, "<what> refused: …"), not a usage error (exit 2) or another failure. */
const isRefusal = (err: unknown) => errorCode(err) === 1 && /^\S+ refused:/.test(String(errorMessage(err) ?? ''));

/**
 * Record a `--force` use of `pixelriver project set` against a refusal: the next M gate commit prints it among the
 * milestone's signals ("1 --force use"). --force alone overrides no refusal (a done gate's blocker or a cut clock
 * needs the user's words, which write budget.approvals for the clock), so the refused attempt
 * is what is counted (`refused: true`). A --force on a set that needed no override, and a usage error, are not
 * signals. Only inside a PixelRiver project; best effort, never fails the command.
 */
async function forceSignal(root: string, assignments: string[]) {
  try {
    if (!existsSync(path.join(root, PROJECT_FILE))) return;
    const stage = assignments.map((a) => /^\s*stage\s*=\s*(.*)$/.exec(a)?.[1]?.trim()).find((s) => s !== undefined) ?? null;
    const { recordGateSignal } = await import('../gate-commit.mts');
    recordGateSignal(root, 'force', { stage, refused: true });
  } catch {
    // the signal is lost, the command is not
  }
}

/**
 * What blocks stage=done: asset and animation warnings, audio that would not decode, a frame that goes blank on the
 * GPU and a run its --max-seconds limit cut (what it did not reach was never checked) (playtest.mts doneBlockers) in the
 * newest full `pixelriver playtest` run or in a newer `pixelriver playtest script` run (playtest.mts
 * doneGateReports: a clean tour never clears a dirty full run), and a GPU check that failed in an older script run no
 * later run of that script has checked. Other warnings never block. Null when nothing does, or there is no report.
 * @param dir project root
 * @param playtest the playtest.mts module
 */
export function playtestDoneCheck(dir: string, playtest: Pick<typeof import('../playtest.mts'), 'doneGateReports' | 'doneBlockers'>): { message: string; what: string } | null {
  const dirty = playtest
    .doneGateReports(dir)
    .map(({ file, report, gpuOnly }) => ({ rel: toPosix(path.relative(dir, file)), script: typeof report.script === 'string' ? (typeof report.scriptKey === 'string' ? report.scriptKey : report.script) : null, gpuOnly: Boolean(gpuOnly), blockers: playtest.doneBlockers(report) }))
    .filter((r) => r.blockers.length);
  if (!dirty.length) return null;
  // a script run older than the full run counts for its GPU check alone (doneGateReports): "the script run of"
  const has = dirty.map((r) => `${r.script ? `the ${r.gpuOnly ? '' : 'later '}script run of ${r.script} (${r.rel})` : `the newest playtest (${r.rel})`} has ${r.blockers.join('; ')}`);
  const what = dirty.map((r) => `${r.script ? `the script run of ${r.script}` : 'the newest playtest'}'s ${r.blockers.join('; ')}`);
  // what clears each: a script run's only by running that script again (a full playtest never reaches its state)
  const runs = [...new Set(dirty.map((r) => (r.script ? `pixelriver playtest script ${r.script}${existsSync(path.resolve(dir, r.script)) ? '' : ' (the file is gone: restore it, or run a script with the same steps)'}` : 'pixelriver playtest')))];
  return {
    what: what.join(' and '),
    message: `stage refused: ${has.join(', and ')}, which block done (other warnings do not): fix ${doneFixText(dirty.flatMap((r) => r.blockers))}, run ${runs.join(' and ')} again, then pixelriver project set stage=done. Only the user can accept it as it is: --reason "user: <the user's words>"`,
  };
}

/**
 * What blocks stage=done in the scenario gate's GPU check: a scenario whose last check found a frame blank on the GPU
 * (still blank when taken again) or a failure only there (runs.json, scenario-runs.mts gpuRecords), until a later check
 * passes it. A full gate run whose check did not run or did not reach it leaves it failed (so neither the Works lane nor
 * done passes over it). Null when none, or the record cannot be read.
 * @param dir project root
 * @param runsLib the scenario-runs.mts module
 */
export function scenarioGpuDoneCheck(dir: string, runsLib: Pick<typeof import('../scenario-runs.mts'), 'gpuRecords'>): { message: string; what: string } | null {
  let failed;
  let stale: ReturnType<typeof runsLib.gpuRecords>['stale'];
  try {
    ({ failed, stale = {} } = runsLib.gpuRecords(dir));
  } catch {
    return null;
  }
  if (!failed.length) return null;
  const list = failed.slice(0, 6).join(', ') + (failed.length > 6 ? ` and ${failed.length - 6} more` : '');
  // what to run: a renamed scenario by its new name; a deleted one once restored (a deleted scenario fixes nothing)
  const shown = failed.slice(0, 6);
  const gone = shown.filter((n) => stale[n] && stale[n].now === null);
  const restore = gone.length ? ` (${gone.map((n) => `${n}: its scenario ${stale[n].file} is gone, and removing a scenario does not fix the game: restore it, or a scenario with the same steps`).join('; ')})` : '';
  const renamed = shown.filter((n) => stale[n]?.now).map((n) => `${n} is now ${stale[n].now}`);
  const run = [...new Set(shown.map((n) => stale[n]?.now ?? n))].join(' ');
  return {
    what: `the scenario gate's GPU check failing ${list}`,
    message: `stage refused: the scenario gate's last GPU check found ${list} going blank or failing only on the GPU (.pixelriver/scenarios/runs.json), which blocks done until a check passes ${failed.length === 1 ? 'it' : 'them'}${renamed.length ? ` (${renamed.join(', ')})` : ''}${restore}: fix what goes blank or fails on the GPU (that run's gpu check lines name both frames), run pixelriver scenario run ${run} on a machine with a GPU until its gpu check passes, then pixelriver project set stage=done. Only the user can accept it as it is: --reason "user: <the user's words>"`,
  };
}

type PendingLib = Pick<typeof import('../scenario-runs.mts'), 'pendingPictures' | 'pictureText' | 'meantCommand'>;

/**
 * What blocks stage=done among the scenarios whose pictures from the graphics card no software frame was compared with
 * (runs.json, scenario-runs.mts pendingPictures: mostly scenes too slow for software): one whose picture looks blank by
 * itself, until it is compared or somebody who looked at it recorded that it is meant (`pixelriver scenario meant`, an
 * unattended run too). Null when none does.
 */
export function scenarioPictureDoneCheck(dir: string, runsLib: PendingLib): { message: string; what: string } | null {
  const flat = pendingScenes(dir, runsLib).filter((x) => x.pictures.some((p) => p.flat));
  if (!flat.length) return null;
  const one = flat.length === 1;
  const list = flat.slice(0, 6).map(runsLib.pictureText).join(', ') + (flat.length > 6 ? ` and ${flat.length - 6} more` : '');
  return {
    what: `${flat.length === 1 ? 'a picture that looks' : 'pictures that look'} blank on the graphics card and were never compared (${flat.map((x) => x.name).slice(0, 6).join(', ')})`,
    message: `stage refused: the GPU check could not compare ${one ? 'this scene' : 'these scenes'} with software yet, and ${one ? 'its picture looks' : 'their pictures look'} blank: ${list}. Look at ${one ? 'it' : 'each'}: blank by mistake, fix the game; meant (a dark scene, a calm title), record what it shows: ${flat.slice(0, 6).map((x) => runsLib.meantCommand(x.name)).join('; ')}. Then pixelriver project set stage=done.`,
  };
}

/** The other scenarios no GPU check has compared yet, each with its picture: said at stage=done, and never what blocks it. Null when none. */
export function uncomparedNote(dir: string, runsLib: PendingLib): string | null {
  const rest = pendingScenes(dir, runsLib).filter((x) => !x.pictures.some((p) => p.flat));
  if (!rest.length) return null;
  return `the GPU check could not compare with software yet (this does not block done): ${rest.slice(0, 12).map(runsLib.pictureText).join(', ')}${rest.length > 12 ? ` and ${rest.length - 12} more` : ''}: look at the pictures, or run pixelriver scenario run --changed`;
}

/** pendingPictures, or none when the record cannot be read. */
function pendingScenes(dir: string, runsLib: PendingLib) {
  try {
    return runsLib.pendingPictures(dir);
  } catch {
    return [];
  }
}

/**
 * What to fix for done blockers (playtest.mts doneBlockers), by kind: "the missing frame, texture or file and the audio
 * that will not decode". A run its --max-seconds limit cut has nothing to fix for the cut itself: it needs more time, or
 * the rest run (its last line gives the --sizes).
 */
function doneFixText(blockers: string[]) {
  const kinds = [];
  if (blockers.some((b) => /asset\/animation warning/.test(b))) kinds.push('the missing frame, texture or file');
  if (blockers.some((b) => /failed to decode/.test(b))) kinds.push('the audio that will not decode');
  if (blockers.some((b) => /blank on the GPU|fails only on the GPU/.test(b))) kinds.push('what goes blank or fails on the GPU (the gpu check lines of that run name both frames)');
  const cut = blockers.some((b) => /--max-seconds \d+ limit/.test(b));
  const more = 'give the run a larger --max-seconds, or run the rest as its last line says';
  if (!kinds.length) return cut ? `nothing for the cut itself (${more})` : 'what blocks it';
  const fix = kinds.length === 1 ? kinds[0] : `${kinds.slice(0, -1).join(', ')} and ${kinds.at(-1)}`;
  return cut ? `${fix} (and for the cut, ${more})` : fix;
}

/**
 * What blocks stage=done in the correctness review (done-audit.md check 14): an open finding, kept or unverified,
 * that `pixelriver review status` counts (review.mts reviewStatus). Fixed, fixed (unscriptable), not a defect and refuted rows
 * are closed. Null when none is open, or the review records cannot be read.
 * @param dir project root
 * @param review the review.mts module
 */
export function reviewDoneCheck(dir: string, review: Pick<typeof import('../review.mts'), 'reviewStatus'>, env: Record<string, string | undefined> = process.env): { message: string; what: string } | null {
  let open;
  try {
    open = review.reviewStatus({ cwd: dir, env }).open;
  } catch {
    return null;
  }
  if (!Array.isArray(open) || !open.length) return null;
  const n = open.length;
  const list = open.slice(0, 6).map((f) => `r${f.round} ${f.id} ${f.severity} ${f.title} [${f.status}]`).join('; ') + (n > 6 ? `; and ${n - 6} more` : '');
  return {
    what: `${n} open correctness-review finding${n === 1 ? '' : 's'} (${open.map((f) => f.id).slice(0, 6).join(', ')}${n > 6 ? ', …' : ''})`,
    message: `stage refused: pixelriver review status shows ${n} open correctness-review finding${n === 1 ? '' : 's'} (kept or unverified): ${list}, which block done (done audit check 14): fix each with a regression scenario, then pixelriver review log --round <n> --fixed <id> --scenario <name> (or close it with --unscriptable "<why>" --evidence <file:line>, or --not-a-defect "<measured evidence>"), then pixelriver project set stage=done. Only the user can accept it as it is: --reason "user: <the user's words>"`,
  };
}

/**
 * What blocks stage=done in the frame-time evidence: a `pixelriver perf hitch` report older than the last change to the
 * game's files (lint-verify.mts hitch-stale; the rule milestone close applies), so the done audit's check 8 and the
 * critic brief read an older build. Null with no report (milestone close asks a WebGL game for one), or when it is fresh.
 * When a newer --prod run left the hitch scenarios out, the report read is named as the newest that played them, and
 * the remedy is a run without --prod.
 * @param dir project root
 * @param hitchLib the hitch.mts module
 */
export function hitchDoneCheck(dir: string, hitchLib: { latestHitch: (root: string) => Pick<HitchFound, 'file' | 'at' | 'skippedNewer'> | null; newestGameChange: (root: string) => { file: string; at: number } | null } | null): { message: string; what: string } | null {
  // loaded with the other done checks whenever a stage is set
  if (!hitchLib) return null;
  let report;
  let change;
  try {
    report = hitchLib.latestHitch(dir);
    change = report ? hitchLib.newestGameChange(dir) : null;
  } catch {
    return null;
  }
  if (!report || !change || change.at <= report.at) return null;
  return {
    what: `a hitch report older than the last game change (${report.file})`,
    message: `stage refused: ${hitchName(report)} is older than the last game change (${change.file}), so its frame times are of an older build: run pixelriver perf hitch${report.skippedNewer ? ' without --prod' : ''} on the current build, then pixelriver project set stage=done. Only the user can accept it as it is: --reason "user: <the user's words>"`,
  };
}

/**
 * What blocks stage=done in the done audit itself (wiki.mts doneAuditGaps, the rule lint and `pixelriver status` read): no
 * audit that passed on the page, none recorded by `pixelriver critic record --audit` (it refused, or never ran), one that
 * leaves out a check that blocks, holds a fail, or is older than the game's last change. With nobody to give the words
 * (hands-off, unattended) the refusal says how such a run ends: at finishing, with what is missing named. Null when the
 * recorded audit stands, or the project cannot be read.
 * @param dir project root
 */
export function auditDoneCheck(dir: string, env: Record<string, string | undefined> = process.env): { message: string; what: string } | null {
  let gaps;
  let nobody;
  try {
    const project = readProject(dir);
    gaps = doneAuditGapsAt(dir, project);
    nobody = handsOffReason(grantedProject(dir, project, { env }), env);
  } catch {
    return null;
  }
  if (!gaps.length) return null;
  const end = nobody ? `. With nobody to ask (${nobody}) and no way to pass it, end honestly instead: leave the stage at finishing, name what is missing on the Known gaps: line of tech/verification.md ## Done audit, and pixelriver wiki note final writes "Not done yet" with it` : '';
  return {
    what: gaps.map((g) => g.what).join(' and '),
    message: `stage refused: ${gaps.map((g) => g.message).join('. Also: ')}. Then pixelriver project set stage=done. Only the user can accept it as it is: --reason "user: <the user's words>"${end}`,
  };
}

/** Several done checks as one: null when none blocks, else one refusal (the error is printed on one line). */
function joinDoneChecks(checks: ({ message: string; what: string } | null)[]) {
  const hit = checks.filter(Boolean);
  if (!hit.length) return null;
  return { message: hit[0]!.message + hit.slice(1).map((c) => ` Also: ${c!.message.replace(/^stage refused: /, '')}`).join(''), what: hit.map((c) => c!.what).join(' and ') };
}

/**
 * Best-effort clean-up when a game reaches done; never fails the command. Stops dev servers killed runs left behind
 * (serve.mts reapDevServers) and copies the game's learnings into $PIXELRIVER_HOME/learnings (learnings-store.mts
 * harvestLearnings) when `pixelriver init` made the game on this machine; for any other game a note says the harvest
 * needs the user's yes (machine-record.mts madeHere). Under tests (PIXELRIVER_TEST=1 or node --test) the learnings are copied only into a PIXELRIVER_HOME the
 * test names, so a test run never writes the real ~/.pixelriver.
 * @returns notes
 */
export async function atDone(root: string, env: Record<string, string | undefined> = process.env): Promise<string[]> {
  const notes = [];
  try {
    const { reapDevServers, reapNotes } = await import('../serve.mts');
    notes.push(...reapNotes(reapDevServers(root)));
  } catch {
    // a dev server that cannot be stopped is left as it was
  }
  const underTest = [env, process.env].some((e) => e?.PIXELRIVER_TEST === '1' || Boolean(e?.NODE_TEST_CONTEXT));
  if (underTest && !(typeof env?.PIXELRIVER_HOME === 'string' && env.PIXELRIVER_HOME.trim())) return notes;
  try {
    const { HARVEST_WITH_YES, harvestLearnings, localNote, notMadeHereText } = await import('../learnings-store.mts');
    const { madeHere } = await import('../machine-record.mts');
    // a game pixelriver init made on this machine only: another's learnings.md (a cloned or copied project) waits
    // for the user's yes
    if (!madeHere(root, { env })) {
      notes.push(`learnings: not copied for your other games: ${notMadeHereText('this project')}; ask them, and on a yes: ${HARVEST_WITH_YES}`);
      return notes;
    }
    const h = harvestLearnings(root, { env });
    if (h.entries) notes.push(`learnings: ${h.entries} entr${h.entries === 1 ? 'y' : 'ies'} copied to ${toPosix(h.file)} for later games (pixelriver learnings list)`);
    if (h.local.length) notes.push(`learnings: ${localNote(h.local)}`);
  } catch {
    // no learnings page, or an unwritable home: the game is done all the same
  }
  return notes;
}

/** Malformed input exits 2 (usage); a refusal ("<setting> refused: …") and anything else exit 1. */
const USAGE_RE = /^(Expected key=value|Invalid key|mode must be|mode cannot|pixelriver_version cannot|traits must be|[\w.-]+ must be\b|budget\b|--reason must)/;

function attempt<T>(fn: () => T): T {
  try {
    return fn();
  } catch (err) {
    // err as Error: fn is readProject or setProject (project.mts), whose refusals and malformed input throw an Error
    const refusal = /^\S+ refused:/.test((err as Error).message);
    return !refusal && USAGE_RE.test((err as Error).message) ? usage((err as Error).message) : fail((err as Error).message, 1);
  }
}
