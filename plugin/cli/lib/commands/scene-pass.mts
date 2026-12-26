// `pixelriver scene open|scope|note|show|assets|close`: scoped expert passes (../scene-pass.mts). One command
// opens a pass for a level, area, feature, asset family, character, boss, screen or effect mid-build: the scene record,
// one plan task, the experts by kind and the kind's scoped interview. `scope` prefills each question from the wiki and
// says, by the project's control, which to ask the user; `note` records the answers (an agent's marked an assumption)
// on the scene and in brief.md; `show` derives the stage from facts and prints the one next command; `assets` keeps the
// asset plan; `close` refuses until the pass is met or a call is recorded. Registered by ./scene.mts.
import { collectRepeated } from '../args.mts';
import { count, usage } from '../output.mts';
import { findProjectRoot } from '../project.mts';
import { visibleText } from '../services/pages.mts';
import { localDay, localStamp } from '../dates.mts';
import { clip, loadScenes, sceneTarget } from '../scene-store.mts';
import {
  CRITIC_SCOPE, PASS_KINDS, article, assetsText, closeScene, editAssets, lensText, noteScene, openScene, passState, questionsOf, scopeOf, showLines, tickSelector,
} from '../scene-pass.mts';
import type { PassClose } from '../scene-pass.mts';
import { lastPlateauLine } from '../scene-plateau.mts';
import type { CommandContext } from './index.mts';

const GLOBAL_FLAGS = Object.freeze(['json', 'cwd', 'help']);
const plain = (s: unknown, max = 200) => visibleText(String(s ?? '').replace(/\s+/g, ' ')).slice(0, max);

/** A flag that some pass subcommand takes a value for (none of them takes a boolean flag). */
type ValueFlag = 'kind' | 'title' | 'milestone' | 'from-state' | 'q' | 'by' | 'add' | 'source' | 'why' | 'for' | 'aspect' | 'remove';
/** The flags once checkFlags has passed them: a value flag that is given is a non-empty string. */
type CheckedFlags = CommandContext['flags'] & Partial<Record<ValueFlag, string>>;

function checkFlags(flags: CommandContext['flags'], values: string[], sub: string): asserts flags is CheckedFlags {
  for (const [name, value] of Object.entries(flags)) {
    if (GLOBAL_FLAGS.includes(name)) continue;
    if (values.includes(name)) {
      if (typeof value !== 'string' || value === '') usage(`--${name} needs a value`);
      continue;
    }
    usage(`pixelriver scene ${sub} does not take --${plain(name, 40)}${values.length ? ` (it takes ${values.map((f) => `--${f}`).join(', ')} and --json)` : ' (only --json)'}`);
  }
}

const one = (ctx: CommandContext, sub: string, form: string) => {
  const [id, ...extra] = ctx.argv;
  if (!id || extra.length) usage(`usage: pixelriver scene ${sub} <scene>${form}`);
  return id;
};

/** The control words for the interview's lead line. */
const CONTROL_TEXT = {
  close: 'ask the user about each of these topics, in a question you write for this scene (the prefill is your proposal)',
  normal: 'ask the user what the wiki does not answer, in questions you write for this scene, record the rest as your assumptions (--by agent) and keep building',
  'hands-off': 'ask nothing: record each answer yourself as an assumption (--by agent) from the prefill',
};

// ------------------------------------------------------------------------------------------------ open

function cmdOpen(ctx: CommandContext) {
  checkFlags(ctx.flags, ['kind', 'title', 'milestone', 'from-state'], 'open');
  const id = one(ctx, 'open', ` --kind ${PASS_KINDS.join('|')} [--title "<name>"] [--milestone M<n>] [--from-state <locked lead>]`);
  if (!ctx.flags.kind) usage(`pixelriver scene open ${plain(id, 40)} needs --kind: one of ${PASS_KINDS.join(', ')}`);
  const root = findProjectRoot(ctx.cwd);
  const r = openScene(root, id, { kind: ctx.flags.kind, title: ctx.flags.title ?? null, milestone: ctx.flags.milestone ?? null, fromState: ctx.flags['from-state'] ?? null });
  const s = r.scene;
  const f = r.facts;
  const lines = [];
  const lead = f.lead ? `the locked lead ${f.lead.rel}${f.lead.size ? ` (${f.lead.size.width}x${f.lead.size.height})` : ''}` : `no locked lead yet (${s.fromState})`;
  lines.push(`${id}: ${r.firstOpen ? 'opened' : r.reopened ? 'reopened' : 'already open'}, ${article(s.kind)} pass "${s.title}"${s.milestone ? ` (${s.milestone})` : ''} on ${lead}`);
  if (f.citing.length) lines.push(`already cite it: ${count(f.citing.length, 'Game Target')} (${f.citing.slice(0, 8).map((t) => t.id).join(', ')}${f.citing.length > 8 ? ', …' : ''}): its own GT-${id}-* targets go deeper${f.lead ? ', each with a region of the lead' : ''}`);
  if (r.plan) lines.push(`plan.md:${r.plan.line} ${r.plan.milestone}${r.plan.created ? ' (new milestone)' : ''}${r.plan.rewritten ? ' (rewritten in place)' : r.plan.added ? '' : ' (already there)'}: ${r.plan.text.replace(/^-\s+\[[ xX]\]\s+/, '')}`);
  // openScene sets the scene's kind to --kind, one of PASS_KINDS (scene-pass.mts:542 and :586)
  const dims = CRITIC_SCOPE[s.kind as string];
  lines.push(`experts: the scene-review lenses ${lensText(s.kind as string)} (scene-review.md: a lens review round on its framing)${dims ? `; the critic dimensions ${dims.join(', ')} (a scoped critic round: /pixelriver:critic-round with "scope")` : ''}`);
  const qs = questionsOf(s.kind as string);
  lines.push(`the scoped interview (${qs.length} questions; control ${f.control}: ${CONTROL_TEXT[f.control] ?? CONTROL_TEXT.normal}):`);
  qs.forEach((x, i) => lines.push(`  Q${i + 1} ${x.key}: ${x.ask} (${x.hint})`));
  for (const n of r.notes) lines.push(`note: ${n}`);
  // the last scene's plateau reading, so this pass starts from it
  const plateau = r.firstOpen ? lastPlateauLine(root, loadScenes(root), id) : null;
  if (plateau) lines.push(`note: ${plateau}`);
  lines.push(`next: pixelriver scene scope ${id} (each answer prefilled from the wiki), then pixelriver scene note ${id} --q <n> "<answer>" [--by user]`);
  lines.push('how a scoped pass runs (milestones, budget mode): pixelriver-target-art references/scene-pass.md');
  return { data: { scene: id, created: r.created, opened: r.firstOpen, reopened: r.reopened, kind: s.kind, title: s.title, milestone: s.milestone, lead: f.lead?.rel ?? null, citing: f.citing.map((t) => t.id), plan: r.plan, lenses: lensText(s.kind as string), critic: dims ?? null, questions: qs.map((x, i) => ({ n: i + 1, key: x.key, ask: x.ask })), notes: r.notes }, text: lines.join('\n') };
}

// ----------------------------------------------------------------------------------------------- scope

function cmdScope(ctx: CommandContext) {
  checkFlags(ctx.flags, [], 'scope');
  const id = one(ctx, 'scope', '');
  const root = findProjectRoot(ctx.cwd);
  const scene = loadScenes(root).scenes[id];
  if (!scene) usage(`no scene "${plain(id, 40)}": open it first, pixelriver scene open ${plain(id, 40)} --kind <${PASS_KINDS.join('|')}>`);
  const r = scopeOf(root, id, scene);
  const ask = r.questions.filter((x) => x.action === 'ask');
  const assume = r.questions.filter((x) => x.action === 'assume');
  const noted = r.questions.filter((x) => x.action === 'noted');
  const lines = [`${id} (${scene.kind} "${scene.title ?? id}"): the scoped interview, ${r.questions.length} questions, ${noted.length} noted; control ${r.control}: ${ask.length ? `ask the user ${ask.length} (Q${ask.map((x) => x.n).join(', Q')})` : 'ask the user none'}${assume.length ? `, assume ${assume.length} (Q${assume.map((x) => x.n).join(', Q')}: record each with --by agent)` : ''}`];
  for (const x of r.questions) {
    lines.push(`Q${x.n} ${x.key}: ${x.ask} (${x.hint})`);
    if (x.answer) {
      lines.push(`   noted (${x.answer.by === 'user' ? 'the user' : 'agent assumption'}, ${localStamp(x.answer.at)}): "${clip(x.answer.answer, 220)}"`);
      continue;
    }
    lines.push(x.prefill ? `   prefill${x.prefill.weak ? ' (a default only)' : ''}: ${x.prefill.text}` : '   prefill: nothing in the wiki answers it');
    if (x.prefill?.from.length) lines.push(`   from: ${x.prefill.from.slice(0, 6).join(', ')}`);
    lines.push(x.action === 'ask'
      ? `   -> ask the user${x.prefill ? ' (offer the prefill)' : ''}, then pixelriver scene note ${id} --q ${x.n} "<their words>" --by user`
      : `   -> assume: pixelriver scene note ${id} --q ${x.n} "<your answer>" (an agent assumption the user can change)`);
  }
  if (!ask.length && !assume.length) {
    const st = passState(root, id);
    lines.push(`interview complete: next ${st.working ?? 'none'}: ${st.next}`);
  }
  const strip = (x: ReturnType<typeof scopeOf>['questions'][number]) => ({ n: x.n, key: x.key, ask: x.ask, hint: x.hint, prefill: x.prefill, answer: x.answer, action: x.action });
  return { data: { scene: id, control: r.control, questions: r.questions.map(strip) }, text: lines.join('\n') };
}

// ------------------------------------------------------------------------------------------------ note

function cmdNote(ctx: CommandContext) {
  checkFlags(ctx.flags, ['q', 'by'], 'note');
  const [id, ...words] = ctx.argv;
  const answer = words.join(' ').trim();
  if (!id || !answer || ctx.flags.q === undefined) usage('usage: pixelriver scene note <scene> --q <n|key> "<answer>" [--by user|agent] (user: their words, word for word; agent, the default: your assumption)');
  const root = findProjectRoot(ctx.cwd);
  const r = noteScene(root, id, { q: ctx.flags.q, answer, by: ctx.flags.by ?? 'agent' });
  const st = passState(root, id);
  const scene = loadScenes(root).scenes[id];
  // a scene's kind: scene open and scene set write one of the kinds (scene-pass.mts:586, scene-store.mts:362); validateScenes
  // does not check it
  const open = questionsOf(scene.kind as string).map((_, i) => i + 1).filter((n) => !(scene.answers ?? []).some((a) => a.q === n));
  const lines = [
    `${id} Q${r.n} ${r.key} noted (${r.by === 'user' ? 'the user\'s words' : 'agent assumption'}); pixelriver/sources/brief.md: "${r.brief.heading}"${r.brief.created ? ' (new block)' : ''}${r.redacted ? `; ${count(r.redacted, 'value')} that looked like a key replaced with [redacted…]` : ''}`,
    open.length ? `still open: Q${open.join(', Q')} (pixelriver scene scope ${id} shows each with its prefill)` : `interview complete; next ${st.working ?? 'none'}: ${st.next}`,
  ];
  return { data: { scene: id, ...r, open, next: st.next, working: st.working }, text: lines.join('\n') };
}

// ------------------------------------------------------------------------------------------------ show

function cmdShow(ctx: CommandContext) {
  checkFlags(ctx.flags, [], 'show');
  const id = one(ctx, 'show', '');
  const root = findProjectRoot(ctx.cwd);
  const st = passState(root, id);
  return { data: st, text: showLines(st).join('\n') };
}

// ---------------------------------------------------------------------------------------------- assets

function cmdAssets(ctx: CommandContext) {
  checkFlags(ctx.flags, ['add', 'source', 'why', 'for', 'aspect', 'remove'], 'assets');
  const id = one(ctx, 'assets', ' [--add "<need>" --source reuse:<what>|method:<how>|bakeoff --why "<why>" [--for <region|GT-id>,…] [--aspect <bake-off aspect>]] [--remove <n>]');
  const f = ctx.flags;
  if (f.add === undefined) for (const k of ['source', 'why', 'for', 'aspect']) if (f[k] !== undefined) usage(`--${k} goes with --add "<need>"`);
  if (f.add !== undefined && (f.source === undefined || f.why === undefined)) usage('--add "<need>" takes --source reuse:<what>|method:<how>|bakeoff and --why "<why>"');
  const root = findProjectRoot(ctx.cwd);
  const given = collectRepeated(Array.isArray(ctx.rawArgv) ? ctx.rawArgv : [], 'for');
  const forList = f.for === undefined ? null : (given.length ? given : [String(f.for)]).flatMap((x) => String(x).split(','));
  const r = editAssets(root, id, { add: f.add ?? null, source: f.source ?? null, why: f.why ?? null, forList, aspect: f.aspect ?? null, remove: f.remove ?? null });
  const lines = [];
  const c = r.changed ?? {};
  if (c.removed) lines.push(`${id}: removed entry ${c.removed.n} (${clip(c.removed.need, 60)})`);
  const e = c.added ?? c.replaced;
  if (e) {
    lines.push(`${id}: ${c.added ? 'added' : 'replaced'} entry ${e.n}: ${clip(e.need, 60)} (${e.source})${c.redacted ? `; ${count(c.redacted, 'value')} that looked like a key replaced with [redacted…]` : ''}`);
    if (e.source === 'bakeoff') {
      const lead = sceneTarget(root, r.scene);
      lines.push(`open its bake-off when its stage comes (matching-the-look.md: only when 2-3 credible methods differ): pixelriver bakeoff new ${e.aspect} --brief "${clip(e.need, 80)}"${lead ? ` --target ${lead.rel}` : ''}; the plan shows it linked once .pixelriver/bakeoffs/${e.aspect}/ exists`);
    }
  }
  const t = assetsText(root, id, r.scene, { table: !r.changed });
  lines.push(...t.lines);
  return { data: { scene: id, assets: r.scene.assets ?? [], changed: r.changed, uncovered: t.uncovered.map((x) => x.id) }, text: lines.join('\n') };
}

// ----------------------------------------------------------------------------------------------- close

function cmdClose(ctx: CommandContext) {
  checkFlags(ctx.flags, ['why', 'by'], 'close');
  const id = one(ctx, 'close', ' [--why "<the user\'s words, or your reason>" --by user|agent]');
  if (ctx.flags.by !== undefined && ctx.flags.why === undefined) usage('--by goes with --why "<the call>"');
  const root = findProjectRoot(ctx.cwd);
  const r = closeScene(root, id, { why: ctx.flags.why ?? null, by: ctx.flags.by ?? null });
  // closed as closeScene writes it, now or when it was closed before (scene-pass.mts:1226); validateScenes does not check it
  if (r.already) return { data: { scene: id, closed: r.scene.closed, already: true }, text: `${id} is already closed (${localDay((r.scene.closed as PassClose).at)}: ${clip((r.scene.closed as PassClose).why ?? (r.scene.closed as PassClose).how, 100)})` };
  const lines = [
    `${id} closed: ${clip((r.scene.closed as PassClose).how === 'decision' ? `the ${(r.scene.closed as PassClose).by}'s call: ${(r.scene.closed as PassClose).why}` : `${(r.scene.closed as PassClose).how}${(r.scene.closed as PassClose).why ? `; the ${(r.scene.closed as PassClose).by}'s answer: ${(r.scene.closed as PassClose).why}` : ''}`, 200)}`,
    ...(r.logged ? [`log: ${r.logged}`] : []),
    // a scene made before scene open has no plan task of its own: its id would tick another task
    ...(r.scene.task ? [`tick its plan task with its evidence: pixelriver wiki tick plan.md "${tickSelector(r.scene, id)}" --evidence <the round or target check>`] : []),
  ];
  return { data: { scene: id, closed: r.scene.closed, logged: r.logged ?? null }, text: lines.join('\n') };
}

/** The pass subcommands `pixelriver scene` adds (./scene.mts merges them into its own). */
export const SCENE_PASS_SUBCOMMANDS = Object.freeze({ open: cmdOpen, scope: cmdScope, note: cmdNote, show: cmdShow, assets: cmdAssets, close: cmdClose });
