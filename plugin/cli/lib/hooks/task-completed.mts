// TaskCompleted (Claude Code's Task tools): refuse to complete a host task that names an open plan.md
// task, or a milestone that still has open tasks, so the visible list never claims more than plan.md proves. The
// reason names the `pixelriver wiki tick` command. Null (allowed) for anything else.
import { readWikiPage, wikiRootFor } from '../wiki.mts';
import { FINISHING_ID, clip, planOutline } from '../progress.mts';
import { significantWords } from '../wiki-request.mts';
import { count } from '../output.mts';

const norm = (s: unknown) => String(s ?? '').toLowerCase().replace(/[*_`"'“”]/g, '').replace(/\s+/g, ' ').trim();

/**
 * A subject that covers the plan task: 3+ shared significant words that are 80% of the plan task's. A step of a plan task
 * ("Add coyote time to the player jump" of "Player movement: WASD and jump with coyote time") shares too few of them.
 */
function coversClaim(claim: unknown, subject: unknown) {
  const [x, y] = [significantWords(claim), significantWords(subject)];
  if (!x.size || !y.size) return false;
  let shared = 0;
  for (const w of x) if (y.has(w)) shared += 1;
  return shared >= 3 && shared / x.size >= 0.8;
}

/**
 * The plan task a host task's subject names: the same text, one inside the other (12+ characters), or nearly all of the
 * plan task's significant words; a "M3: " or "Finishing: " lead (the tasklist's own form) is read off first.
 */
export function taskNamed(outline: ReturnType<typeof planOutline>, subject: string) {
  const s = norm(String(subject).replace(/^\s*(?:m\d{1,2}|finishing)\s*:\s*/i, ''));
  if (!s) return null;
  const items = outline.items;
  return items.find((it) => norm(it.claim) === s)
    ?? items.find((it) => { const c = norm(it.claim); return (c.length >= 12 && s.includes(c)) || (s.length >= 12 && c.includes(s)); })
    ?? items.find((it) => coversClaim(it.claim, s))
    ?? null;
}

/** The milestone a subject names on its own ("M3", "M3: Street and houses", "Finishing"), or null. */
function milestoneNamed(outline: ReturnType<typeof planOutline>, subject: unknown) {
  const m = /^\s*(m\d{1,2}|finishing)\b/i.exec(String(subject));
  if (!m) return null;
  const id = /^m/i.test(m[1]) ? m[1].toUpperCase() : FINISHING_ID;
  return id === FINISHING_ID ? outline.finishing : outline.milestones.find((x) => x.id === id) ?? null;
}

/**
 * The milestone a subject is in the task list's own milestone form: "M2", "M2: Street and houses" (as buildTasklist
 * writes it, clipped or not), "Finishing" or "Finishing: 7 fixed tasks". Null for a task-form subject.
 */
export function milestoneForm(outline: ReturnType<typeof planOutline>, subject: string) {
  const s = norm(subject).replace(/[.…]+$/, '').trim();
  if (/^m\d{1,2}$/.test(s) || /^finishing(?::\s*\d+\s+fixed\s+tasks)?$/.test(s)) return milestoneNamed(outline, s);
  return outline.milestones.find((m) => [`${m.id}: ${m.title || 'milestone'}`, clip(`${m.id}: ${m.title || 'milestone'}`, 80)].some((f) => norm(f).replace(/[.…]+$/, '').trim() === s)) ?? null;
}

export async function handle(ctx: { event: string; payload: any; root: string | null; project: Record<string, any> | null }): Promise<{ decision: 'block'; reason: string } | null> {
  const { root, project, payload } = ctx ?? {};
  if (!root || !project) return null;
  const subject = [payload?.task_subject, payload?.subject, payload?.task?.subject].find((s) => typeof s === 'string' && s.trim());
  if (!subject) return null;
  try {
    const plan = readWikiPage(wikiRootFor(root, project), 'plan.md');
    const outline = planOutline(plan && !plan.error ? plan : null);
    if (!outline.total) return null;
    // the task list's milestone form ("M2: Street and houses") is the milestone, unless a task has exactly that text;
    // a closed task whose claim merely contains the title must not let it through
    const form = milestoneForm(outline, subject);
    const exact = form ? outline.items.find((it) => norm(it.claim) === norm(String(subject).replace(/^\s*(?:m\d{1,2}|finishing)\s*:\s*/i, ''))) : null;
    const task = form && !exact ? null : taskNamed(outline, subject);
    if (task) {
      if (task.closed) return null;
      return { decision: 'block', reason: `plan.md:${task.line} "${clip(task.claim, 100)}" is not ticked yet: tick it with its evidence first (pixelriver wiki tick plan.md "${clip(task.claim, 60)}" --evidence <scenario:<name> | capture:<name> | path | value>), or record it as left open (--gap "<reason>"), then complete this task` };
    }
    const m = form ?? milestoneNamed(outline, subject);
    if (m?.open) {
      const first = m.items.find((x) => !x.closed); // a milestone with open tasks has an unclosed item: the check on m.open is not proven by the types
      return { decision: 'block', reason: `${m.id} still has ${count(m.open, 'open task')} in plan.md (first: "${clip(first!.claim, 80)}", line ${first!.line}): tick each with its evidence (pixelriver wiki tick plan.md "<task>" --evidence <ref…>), then complete this task${m.id === FINISHING_ID ? '' : ` and close it (pixelriver milestone close ${m.id} --playable "<what the player can do now>")`}` };
    }
    return null;
  } catch {
    return null; // a hook never breaks a session
  }
}
