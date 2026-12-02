// `pixelriver audit ready`: the blockers of the done audit PixelRiver already knows, listed before an auditor is spent on
// them. Each one fails a done-audit check as surely as the auditor would find it (references/done-audit.md):
//   - check 8: the newest `pixelriver perf hitch` report is not green, or older than the last change to the game's
//     files; a WebGL game with no measured report (none, or one on a software renderer) unless the wiki log has a
//     milestone closed with --skip-hitch. A --prod run that left the game's hitch scenarios out never stands for them:
//     the newest report that played them is the one read, and with none, its absence is the blocker;
//   - check 7 (and 9): a ticked item cites a committed picture of the game older than its last change (lint
//     evidence-picture-stale: a showcase or store shot of an older build); an item marked "(as of <sha>)" is history
//     (lint keeps it a warning even at done), never a blocker;
//   - check 2: the audio coverage over the runs is short on the current source: a shipped file never started or started
//     only on an older build, a named sound never played or played only on older sources;
//   - check 15: a game with the playtest kit and code declares nothing to the PixelRiver Editor (no knobs, entity types,
//     readouts or labelled actions: editor-surface.mts), so the owner's play window shows an empty Tweaks tab: the one
//     part of check 15 that blocks (its partial gaps are record failures). An onboarded game (mode "existing") gets a
//     note, as lint-editor.mts keeps its findings warnings; so does a game whose src/ holds only the kit copy (the static
//     read sees src/ only, so it cannot tell); a game without the kit has no editor (check 15 is n/a).
// Read-only: it runs no browser and writes nothing.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { hitchName, latestHitch, newestGameChange, scenarioList } from './hitch-report.mts';
import { coverageByBuild, coverageFails, coverageHeadline, loadReports, scanReports } from './audio-coverage.mts';
import { shortTime } from './evidence.mts';
import { lint, projectHasCode, wikiRootFor } from './wiki.mts';
import { readProject } from './project.mts';
import { CliError, count } from './output.mts';
import { EDITOR_EMPTY_TEXT, EDITOR_TODO_TEXT, EDITOR_UNREAD_TEXT, isWebglGame } from './commands/milestone.mts';
import { editorSurface } from './editor-surface.mts';

/** A blocker: the done-audit check it fails (number and name), what PixelRiver knows, and what to do first. */
export type AuditBlocker = { check: number; name: string; what: string; fix: string };
/** The readiness: `ready` while no blocker is known; `notes` say what was not checked and why. */
export type AuditReadiness = { ready: boolean; blockers: AuditBlocker[]; notes: string[] };

/** The done-audit checks this reads (their numbers and names as references/done-audit.md and the workflow give them). */
const CHECK = Object.freeze({ sounds: [2, 'Every sound plays, at sane levels'], asked: [7, 'Asked for and the hook'], ship: [8, 'Ship checks'], editor: [15, 'The editor'] } as const);

/** The words milestone close logs for a milestone closed with --skip-hitch (commands/milestone.mts). */
const SKIP_HITCH_LOGGED = 'closed without a green hitch report';

/** The done-audit blockers PixelRiver already knows for the game at `root` (see the top of this file). */
export function auditReadiness(root: string): AuditReadiness {
  const blockers: AuditBlocker[] = [];
  const notes: string[] = [];
  let project: Record<string, unknown> | null = null;
  try {
    project = readProject(root);
  } catch (err) {
    throw new CliError(`pixelriver/project.json could not be read: ${err instanceof Error ? err.message : String(err)}`, 1);
  }
  const wikiRoot = wikiRootFor(root, project);
  const block = (key: keyof typeof CHECK, what: string, fix: string) => blockers.push({ check: CHECK[key][0], name: CHECK[key][1], what, fix });

  // check 8: the hitch report
  const change = newestGameChange(root);
  const hitch = latestHitch(root);
  const webgl = isWebglGame(project);
  const log = (() => {
    try {
      return readFileSync(path.join(wikiRoot, 'log.md'), 'utf8');
    } catch {
      return '';
    }
  })();
  const skipped = log.includes(SKIP_HITCH_LOGGED);
  const verdict: unknown = hitch?.report?.verdict;
  // a newer --prod run left the hitch scenarios out: the newest report that played them is the one read (latestHitch)
  const name = hitch ? hitchName(hitch) : '';
  if (hitch && verdict === 'not-green') {
    const failures = Array.isArray(hitch.report.failures) ? hitch.report.failures.filter((f: unknown): f is string => typeof f === 'string') : [];
    const cause = Array.isArray(hitch.report.causes) && typeof hitch.report.causes[0]?.text === 'string' ? hitch.report.causes[0].text : null;
    block('ship', `${name} is NOT green${failures.length ? `: ${failures.slice(0, 2).join('; ')}` : ''}${cause ? `; its first cause: ${cause.slice(0, 300)}` : ''}`, 'fix what its causes name and run pixelriver perf hitch again until it reads green (a red report fails check 8, never a known gap)');
  } else if (hitch?.unplayed) {
    block('ship', `no hitch report played the hitch scenarios ${scenarioList(hitch.unplayed)}: the newest (${hitch.file}) is a --prod run (boot, the title and Play only), so it never stands for them`, 'run pixelriver perf hitch without --prod (it plays them on a playtest-mode preview build) until it reads green');
  } else if (hitch && change && change.at > hitch.at) {
    block('ship', `${name}, of ${shortTime(hitch.at)}, is older than the last game change (${change.file}, ${shortTime(change.at)}): it measured an older build`, `run pixelriver perf hitch${hitch.skippedNewer ? ' without --prod' : ''} on the audited commit`);
  } else if (webgl && !skipped && (!hitch || verdict === 'not-measured')) {
    block('ship', hitch ? `${name} is not measured (a software or unknown renderer), and this WebGL game has no milestone closed with --skip-hitch` : 'this WebGL game has no pixelriver perf hitch report, and no milestone closed with --skip-hitch', 'run pixelriver perf hitch on a machine with a GPU; with none, the hitch check is a known gap only with the reason in the log');
  } else if (hitch && verdict === 'not-measured') {
    notes.push(`${name} is not measured (a software or unknown renderer): frame times are not checked here`);
  }
  if (hitch?.skippedNewer) notes.push(`the newer hitch report ${hitch.skippedNewer.file} is a --prod run that did not play the hitch scenarios ${scenarioList(hitch.skippedNewer.scenarios)}, so check 8 reads ${hitch.file}, the newest that played them`);
  if (change?.partial) notes.push(`the last game change was read from the first files of index.html, src/ and public/ only (${change.file}): a newer one may exist`);

  // check 7: ticked items citing a picture of an older build (lint evidence-picture-stale, at Finishing: a warning there,
  // an error at done). An item marked "(as of <sha>)" is history, not the current build: lint keeps it a warning even at
  // done, and it blocks nothing here
  if (existsSync(wikiRoot)) {
    const issues = lint(wikiRoot, { finishing: true });
    const stale = [...issues.errors, ...issues.warnings].filter((i) => i.rule === 'evidence-picture-stale' && !i.historical);
    for (const i of stale) block('asked', `${i.path}${i.line ? `:${i.line}` : ''}: ${String(i.message).slice(0, 500)}`, 'take the picture again on the current build, look at it, commit it and tick the item again');
  } else {
    notes.push(`no wiki at ${path.relative(root, wikiRoot) || '.'}: cited pictures not checked`);
  }

  // check 2: audio coverage on the current source
  const { reports } = loadReports(scanReports(root), { root, cwd: root });
  if (!reports.length) {
    notes.push('no run recorded audio yet: run the behaviour script with --audio-coverage, then pixelriver audio coverage --write (check 2 reads it)');
  } else {
    const c = coverageByBuild({ root, reports });
    if (coverageFails(c)) block('sounds', `audio coverage (${count(reports.length, 'report')}): ${coverageHeadline(c)}`, 'reach the missing sounds on the current source with a tour (pixelriver playtest script <steps.json> --preview --audio-coverage), then pixelriver audio coverage --write');
  }

  // check 15: what the game declares to the PixelRiver Editor (a static read of src/, the kit copy left out)
  if (projectHasCode(root)) {
    const surface = editorSurface(root);
    if (!surface.kit) notes.push('no playtest kit here ("playtest kit: n/a"): the game has no editor, so check 15 (the editor) is n/a');
    else if (!surface.files) notes.push(`${EDITOR_UNREAD_TEXT}: check 15 (the editor) is the auditor's to judge`);
    else if (surface.empty && project?.mode === 'existing') notes.push(`${EDITOR_EMPTY_TEXT} (an onboarded game: the audit reports it under check 15, lint warns)`);
    else if (surface.empty) block('editor', EDITOR_EMPTY_TEXT, `${EDITOR_TODO_TEXT}; commit a scenario with "editor" steps that drives them (a knob set, an entity moved or added, an item run), then pixelriver audit ready again`);
  }
  return { ready: blockers.length === 0, blockers, notes };
}

/** The readiness as text: the verdict line, a line per blocker, the notes, and what to do next. */
export function formatAuditReadiness(r: AuditReadiness): string {
  const lines = [r.ready ? 'audit ready: yes: no done-audit blocker PixelRiver knows of (hitch report green and current, cited pictures current, every sound started on the current source, something declared to the editor or no playtest kit)' : `audit ready: NO: ${count(r.blockers.length, 'blocker')} the auditor would fail the audit on, already known`];
  for (const b of r.blockers) lines.push(`- check ${b.check} (${b.name}): ${b.what}: ${b.fix}`);
  for (const n of r.notes) lines.push(`note: ${n}`);
  if (!r.ready) lines.push('next: fix these first, then pixelriver audit ready again; an auditor started now spends its box failing them');
  return lines.join('\n');
}
