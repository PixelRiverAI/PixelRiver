// The done audit's checks by number (pixelriver critic record --audit, pixelriver audit ready and lint read them). What each
// one asks is written once, in pixelriver-build references/done-audit.md "The checks"; /pixelriver:done-audit, which can
// import nothing, repeats only the numbers and names (a test holds the three together). The numbers never change
// meaning: a check that left the audit leaves a gap (10 asset pages, 11 critic log, 12 look record, 13 wiki and 15 editor
// are lint warnings now) and a new one takes a new number, so an older audit's notes and record still read.

/** A check: its number, its name, and whether its fail always blocks done (14 blocks only while a finding is open). */
export type AuditCheck = { id: number; name: string; blocks: boolean };

export const AUDIT_CHECKS: readonly AuditCheck[] = Object.freeze([
  { id: 1, name: 'URL values', blocks: true },
  { id: 2, name: 'Every sound plays, at sane levels', blocks: true },
  { id: 3, name: 'Settings survive a reload', blocks: true },
  { id: 4, name: 'Music resumes', blocks: true },
  { id: 5, name: 'One input, one action', blocks: true },
  { id: 6, name: 'A full run', blocks: true },
  { id: 7, name: 'Asked for and the hook', blocks: true },
  { id: 8, name: 'Ship checks', blocks: true },
  { id: 9, name: 'Ticks', blocks: false },
  { id: 14, name: 'Correctness review', blocks: false },
  { id: 16, name: 'Asset licenses', blocks: true },
]);

/** The check of the asset licenses. */
export const LICENSE_CHECK = 16;
/** The numbers that left the audit, each with a word its name had. */
const RETIRED_CHECKS: ReadonlyMap<number, RegExp> = new Map([[10, /\bassets?\b(?!\s+licen)/i], [11, /\bcritic\b/i], [12, /\blook\b/i], [13, /\bwiki\b/i], [15, /\beditor\b/i]]);
/** Is this the number and the name of a check that left the audit (10 "Asset pages")? An audit with such a line read the licenses under 8. */
export const isRetiredCheck = (id: number, name: string) => RETIRED_CHECKS.get(id)?.test(name) === true;
/** The correctness review's check: its fail blocks while pixelriver review status counts a finding open. */
export const REVIEW_CHECK = 14;
/** The numbers of the audit's checks, in order. */
export const AUDIT_CHECK_IDS: readonly number[] = Object.freeze(AUDIT_CHECKS.map((c) => c.id));
/** Is `id` a check of the audit? */
export const isAuditCheck = (id: number) => AUDIT_CHECK_IDS.includes(id);
/** The notes files an auditor writes (references/done-audit.md): notes.md, notes-2.md, reaudit-<commit>.md and its -2 file. */
export const AUDIT_NOTES_RE = /^(?:notes(?:-\d+)?|reaudit-[\w-]+)\.md$/i;
/** Does a fail on check `id` block done whatever its line says? Only its fix and a fresh auditor clear it. */
export const auditFailBlocks = (id: number) => AUDIT_CHECKS.some((c) => c.id === id && c.blocks);
