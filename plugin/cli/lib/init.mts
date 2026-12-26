// `pixelriver init`: state folders, project.json, wiki scaffold, agents block, index + log, and the licence note: three
// lines (credit.mts licenseNoteLines) shown once per project and recorded in project.json `license` (a project.json
// without it, made before the note, gets the note and that one key on its next init; nothing else in it changes).
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WEB_ENGINES, detect, impliedMode, primaryEngine, webPlaytest } from './detect.mts';
import { CliError, count as countOf } from './output.mts';
import { getVersion, generatedBy, isInsideRel } from './paths.mts';
import { homePaths, pixelriverHome } from './services/home.mts';
import { recordMadeHere } from './machine-record.mts';
import { isoDateTime, localDate } from './dates.mts';
import { fillTemplate, isIndexEntry, loadTemplates } from './templates.mts';
import { codexBlockReach, codexReachWarning, hasOwnText, upsertBlockFile } from './agents-block.mts';
import { BRIEF_FILE, BRIEF_STUB_MARK, ONBOARDED_MARKER, TEMPLATE_VARS, appendLog, buildIndexes, listDirs, prettify, wikiRootFor } from './wiki.mts';
import { DEFAULT_GITIGNORE, untouchedStarter, withLines } from './scaffold.mts';
import { MODES, PROJECT_FILE, readProject, updateProject, writeProject } from './project.mts';
import { isDesktopEngine } from './project-root.mts';
import { gitUntrustedRoots } from './git-exec.mts';
import { inCodex } from './services/sandbox.mts';
import { licenseNoteLines, licenseNoticeRecorded, licenseRecord } from './credit.mts';
import type { DetectSignals } from './detect.mts';

export const WIKI_DIR = 'pixelriver/wiki';
export const LOCAL_DIR = '.pixelriver';
const LOCAL_SUBDIRS = ['playtest', 'drafts/images', 'cache'];
const WEB_LANGUAGES = new Set(['javascript', 'typescript']);

/**
 * The services choices a new project.json starts with: no traits or services yet, a commercial game,
 * sources asked per aspect and bake-offs reviewed by an agent judge and the user. Existing project.json files are left
 * alone; readers default the missing keys.
 */
function servicesDefaults() {
  return { traits: [], services: {}, commercial: true, sourcing: { default: 'ask', reviewer: 'both' }, aspects: {} };
}

/**
 * The platform a new project.json records. A desktop engine is desktop; a web engine is web; an onboarded game whose
 * folder shows no web signal (no web engine or index.html, no JavaScript or TypeScript) is desktop (a C++, C#, Go or Rust
 * game); everything else, a blank new game included, is web.
 * @param [existingSignals] detect's signals, for an onboarded game only
 */
function platformFor(engine: string | null, existingSignals: DetectSignals | undefined) {
  const e = engine ? String(engine).toLowerCase() : null;
  if (isDesktopEngine(e)) return 'desktop';
  if (e && (WEB_ENGINES.has(e) || e === 'web')) return 'web';
  if (existingSignals) {
    const web = existingSignals.engines.includes('web') || existingSignals.languages.some((l) => WEB_LANGUAGES.has(l));
    const code = existingSignals.codeFileCount > 0 || existingSignals.manifestFiles.length > 0;
    if (code && !web) return 'desktop';
  }
  return 'web';
}

/**
 * @returns `wikiDir`: the wiki folder, relative to the project
 *   (project.json paths.wiki); `created`: every file this run wrote that was not there (wiki pages,
 *   indexes and log.md included); `updated`: the files that were there and changed (an agent doc that took the block,
 *   a rebuilt index, log.md); `skipped`: every file of its own it left as it was; `ownRules`: the agent docs that hold
 *   text of their own besides the PixelRiver block (the project's own rules); `agentDocs`: the agent docs that hold the block
 *   (one that is a symbolic link or junction, or sits in a linked folder, is never written through: a note says so)
 */
export function init(dir: string, { mode, title, engine, force = false, now = new Date(), templatesRoot, env = process.env }: { mode?: 'new' | 'existing'; title?: string; engine?: string; force?: boolean; now?: Date; templatesRoot?: string; env?: Record<string, string | undefined> } = {}): {
  root: string; detection: Pick<ReturnType<typeof detect>, 'kind' | 'reason'>;
  scanned: { files: number; truncated: boolean }; playtest: ReturnType<typeof webPlaytest>;
  created: string[]; skipped: string[]; agentDocs: string[]; projectJson: Record<string, unknown>; notes: string[]; templateSource: string;
  updated: string[]; ownRules: string[]; wikiDir: string; license: string[] | null;
} {
  const root = path.resolve(dir);
  if (!existsSync(root) || !statSync(root).isDirectory()) throw new CliError(`Folder does not exist: ${root}`, 1);
  if (mode !== undefined && !MODES.includes(mode)) throw new CliError(`--mode must be "new" or "existing" (got "${mode}")`, 2);
  refuseUserFolder(root, env);

  const created: string[] = [];
  const updated: string[] = [];
  const skipped: string[] = [];
  const notes: string[] = [];
  // a starter pixelriver scaffold wrote before init: its files that still hold the bytes it wrote are no project of the
  // owner's, so the scan leaves them out (the starter's own package.json would make it an existing game)
  const starter = untouchedStarter(root);
  const left = new Set<string>();
  const det = detect(root, starter ? { ignore: (rel) => starter.untouched(rel) && left.add(rel).size > 0 } : {});
  const starterFiles = left.size;
  const projectFile = path.join(root, PROJECT_FILE);
  const existing = existsSync(projectFile) ? readProjectOrThrow(root) : null;

  // --- mode / project.json -------------------------------------------------------------------
  let projectJson: Record<string, unknown>;
  if (existing) {
    projectJson = existing;
    // a project.json made before the licence note (or before this licence version) gets it below, and the record
    if (licenseNoticeRecorded(existing)) skipped.push(posix(PROJECT_FILE));
    if (existsSync(path.join(root, ...ONBOARDED_MARKER.split('/')))) skipped.push(ONBOARDED_MARKER);
    if (mode && existing.mode && mode !== existing.mode) {
      notes.push(`project.json keeps mode "${existing.mode}" (the mode is set when the project is made: an onboarded game is pixelriver init --mode existing in a folder without pixelriver/project.json)`);
    }
    if (title && existing.title == null) notes.push('project.json has no title; run "pixelriver project set title=<title>" to set one.');
    else if (title && existing.title !== title) notes.push(`project.json keeps title "${existing.title}"; run "pixelriver project set title=<title>" to change it.`);
  } else {
    const implied = impliedMode(det);
    if (mode && mode !== implied && !force) {
      throw new CliError(
        `detect says this folder is "${det.kind}" (${det.reason}), which implies --mode ${implied}. ` +
          `Re-run with --mode ${implied}, or add --force to use --mode ${mode} anyway.`,
        1,
      );
    }
    const eng = engine ?? (starter && starterFiles ? starter.engine : null) ?? primaryEngine(det.signals) ?? null;
    const resolvedMode = mode ?? implied;
    if (starter && starterFiles) notes.push(`The folder holds PixelRiver's ${starter.stack} starter as pixelriver scaffold wrote it (${countOf(starterFiles, 'unchanged file')}), so the scan left it out.`);
    // a scan that did not read the whole folder and found no game: the mode below is a guess, so say how to change it
    if (det.signals.partial && det.kind !== 'existing-project' && !mode) {
      notes.push(
        `The folder scan stopped early (${det.reason}), so this project was made as a new game. If the folder already holds a game, ` +
          'delete pixelriver/project.json and run pixelriver init --mode existing --force --engine <engine>.',
      );
    }
    projectJson = {
      schema: 1,
      pixelriver_version: getVersion(),
      title: title || prettify(path.basename(root)) || 'Untitled Game',
      mode: resolvedMode,
      created: isoDateTime(now),
      engine: eng,
      platform: platformFor(eng, resolvedMode === 'existing' ? det.signals : undefined),
      stack: null,
      paths: { wiki: WIKI_DIR },
      ...servicesDefaults(),
      license: licenseRecord(isoDateTime(now)),
    };
  }
  // a new game below another project's repository: its commits would land there
  const around = existing || projectJson.mode !== 'new' || existsSync(path.join(root, '.git')) ? undefined : gitUntrustedRoots(root).find((d) => d !== root);
  if (around) {
    notes.push(`This folder is inside another git repository (${around}), so the game would share its history: a folder of its own, outside it, is better.${inCodex(env) ? ' Codex can also refuse to write in a game made below the folder it started in: start Codex in the game\'s own folder.' : ''}`);
  }
  // the licence note: shown once per project (again for a new licence version) and recorded in project.json
  const license = existing && licenseNoticeRecorded(existing) ? null : licenseNoteLines();

  // --- local state (.pixelriver/) ------------------------------------------------------------------
  for (const sub of LOCAL_SUBDIRS) mkdirSync(path.join(root, LOCAL_DIR, sub), { recursive: true });
  writeIfMissing(root, `${LOCAL_DIR}/.gitignore`, '*\n', created, skipped);
  // --- the root .gitignore: the lines every game repo needs, added to the project's own, so a first `git add -A` never
  // takes an env file or node_modules ------------------------------------------------------------------------------
  mergeGitignore(root, created, updated, skipped, notes);
  // --- the verbatim request (a new game): what the done audit reads the first request and later requests from -----
  if ((projectJson.mode ?? 'new') === 'new') writeIfMissing(root, BRIEF_FILE, briefStub(), created, skipped);

  // --- project.json ---------------------------------------------------------------------------
  if (existing && license) {
    // only the licence record is added: every key the project holds stays as it is
    const shown = licenseRecord(isoDateTime(now));
    projectJson = updateProject(root, (p) => {
      p.license = shown;
    });
    updated.push(posix(PROJECT_FILE));
  }
  if (!existing) {
    mkdirSync(path.join(root, 'pixelriver'), { recursive: true });
    writeProject(root, projectJson);
    created.push(posix(PROJECT_FILE));
    // made here, on this machine: its learnings are this user's, so a finished game's are harvested without asking
    // (a cloned project's learnings.md is someone else's text: learnings-store.mts harvestLearnings)
    try {
      recordMadeHere(root, { env, now });
    } catch (err) {
      notes.push(`This machine's record of the projects pixelriver init made (${homePaths(pixelriverHome(env)).projectsFile}) could not be written (${err instanceof Error ? err.message : String(err)}): harvesting this game's learnings will ask for the user's yes.`);
    }
    // only this command makes an onboarded project: lint reads this record (or git history), not project.json alone
    if (projectJson.mode === 'existing') {
      writeFileSync(path.join(root, ...ONBOARDED_MARKER.split('/')), `${JSON.stringify({ mode: 'existing', by: generatedBy(), at: isoDateTime(now) }, null, 2)}\n`);
      created.push(ONBOARDED_MARKER);
    }
  }

  // --- wiki scaffold ---------------------------------------------------------------------------
  const templates = loadTemplates(templatesRoot ? { templatesRoot } : undefined);
  notes.push(...templates.warnings);
  const values: Record<string, string | undefined> = {
    title: String(projectJson.title ?? 'Untitled Game'),
    date: localDate(now),
    datetime: isoDateTime(now),
    generated_by: generatedBy(),
    mode: String(projectJson.mode ?? 'new'),
  };
  // exactly the variables wiki lint counts as unfilled markers: one it knows and this does not fill is a bug here
  const vars: Record<string, string> = Object.fromEntries(TEMPLATE_VARS.map((name) => {
    const value = values[name];
    if (value === undefined) throw new Error(`pixelriver init has no value for the template variable {{${name}}}`);
    return [name, value];
  }));
  // the wiki folder project.json names (paths.wiki), so a re-run fills the folder the other commands read
  const wikiRoot = wikiRootFor(root, projectJson);
  const wikiDir = posix(path.relative(root, wikiRoot));
  mkdirSync(wikiRoot, { recursive: true });
  const createdPages = [];
  for (const entry of templates.standard) {
    if (isIndexEntry(entry)) {
      mkdirSync(path.join(wikiRoot, entry.endsWith('/') ? entry : path.posix.dirname(entry)), { recursive: true });
      continue;
    }
    if (path.posix.basename(entry).startsWith('_')) continue;
    const rel = `${wikiDir}/${entry}`;
    if (existsSync(path.join(root, rel))) {
      skipped.push(rel);
      continue;
    }
    const text = templates.read(entry) ?? genericPage(entry);
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), fillTemplate(text, vars));
    created.push(rel);
    createdPages.push(entry);
  }

  // --- agents block ----------------------------------------------------------------------------
  // never through a link: a doc that is a symbolic link, junction or hard link, or sits in a linked folder, gets a note instead
  const blockText = fillTemplate(templates.agentsBlock(), vars);
  const agentDocs: string[] = [];
  const ownRules: string[] = [];
  const linked: Array<{ doc: string; note: string }> = []; // docs refused as a link: decided after the loop, once every doc that takes the block has
  for (const doc of ['AGENTS.md', ...['CLAUDE.md', '.claude/CLAUDE.md'].filter((f) => existsSync(path.join(root, f)))]) {
    let result;
    try {
      result = upsertBlockFile(path.join(root, doc), blockText, { root });
    } catch (err) {
      const code = err instanceof CliError ? String(err.details?.error?.code ?? '') : '';
      if (!(err instanceof CliError) || !code.startsWith('agents-doc-')) throw err;
      const note = `${err.message}: ${err.details?.error?.fix}`;
      if (code === 'agents-doc-symlink') linked.push({ doc, note });
      else notes.push(note);
      continue;
    }
    agentDocs.push(doc);
    (result === 'created' ? created : result === 'updated' ? updated : skipped).push(doc);
    if (hasOwnText(readFileSync(path.join(root, doc), 'utf8'))) ownRules.push(doc);
  }
  // a link to a doc that took the block (CLAUDE.md -> AGENTS.md, or AGENTS.md -> CLAUDE.md) already serves it: no note
  const served = new Set(agentDocs.map((d) => realPath(path.join(root, d))).filter(Boolean));
  for (const { doc, note } of linked) {
    if (served.has(realPath(path.join(root, doc)))) {
      agentDocs.push(doc);
      skipped.push(doc);
    } else notes.push(note);
  }
  // Codex reads only the first 32 KiB of the AGENTS.md chain: a block that ends past it (one an older init put after the
  // project's own rules, or a long AGENTS.md in a parent repo) is cut, so say so where the owner reads the notes
  if (agentDocs.includes('AGENTS.md')) {
    const late = codexReachWarning(codexBlockReach(root));
    if (late) notes.push(late);
  }

  // --- index + log -----------------------------------------------------------------------------
  // every file written is listed: a new one as created, one that was there and changed as updated
  const wrote = (rel: string, existed: boolean) => (existed ? updated : created).push(`${wikiDir}/${rel}`);
  const indexesBefore = new Set(listDirs(wikiRoot).map((d) => (d ? `${d}/index.md` : 'index.md')).filter((rel) => existsSync(path.join(wikiRoot, rel))));
  const rebuilt = new Set(buildIndexes(wikiRoot));
  for (const rel of rebuilt) wrote(rel, indexesBefore.has(rel));
  for (const rel of indexesBefore) if (!rebuilt.has(rel)) skipped.push(`${wikiDir}/${rel}`);
  const logExisted = existsSync(path.join(wikiRoot, 'log.md'));
  if (!existing) {
    appendLog(wikiRoot, `Scaffolded the PixelRiver wiki (mode: ${projectJson.mode}, ${createdPages.length} pages) with ${generatedBy()}.`, {
      kind: 'Initialization',
      date: now,
    });
    wrote('log.md', logExisted);
  } else if (createdPages.length) {
    appendLog(wikiRoot, `pixelriver init re-run added ${countOf(createdPages.length, 'missing page')}: ${createdPages.join(', ')}.`, { kind: 'Update', date: now });
    wrote('log.md', logExisted);
  } else if (logExisted) skipped.push(`${wikiDir}/log.md`);

  const scanned = { files: det.signals.fileCount, truncated: det.signals.truncated };
  const playtest = projectJson.mode === 'existing' && projectJson.platform === 'web' ? webPlaytest(det.signals) : null;
  return { root, detection: { kind: det.kind, reason: det.reason }, scanned, playtest, created, skipped, agentDocs, projectJson, notes, templateSource: templates.source, updated, ownRules, wikiDir, license };
}

/**
 * A game folder is never the user's home folder, a drive or file-system root, the PixelRiver home or a folder holding
 * it: project scratch (`.pixelriver/`) would share the key-store folder, and every folder below would count as inside
 * the project. A new game is never made in PixelRiver's own source either (sourceAround): an agent started there would
 * mix it with PixelRiver's files and rules. A game already there (the tracked examples) re-runs init as anywhere.
 * @param root resolved folder
 */
function refuseUserFolder(root: string, env: Record<string, string | undefined>) {
  const at = realFolder(root);
  const prHome = pixelriverHome(env);
  const home = realFolder(prHome);
  const source = existsSync(path.join(root, PROJECT_FILE)) ? null : sourceAround(root);
  let why = null;
  let instead = "Make or open the game's own folder and run pixelriver init there.";
  let fix = "run pixelriver init in the game's own folder";
  if (at === realFolder(path.parse(root).root)) why = 'it is the root of the file system';
  else if (at === realFolder(os.homedir())) why = 'it is your home folder';
  else if (at === home || isInsideRel(path.relative(at, home))) why = `it holds the PixelRiver home (${prHome})`;
  else if (isInsideRel(path.relative(home, at))) why = `it is inside the PixelRiver home (${prHome})`;
  else if (source) {
    why = `it is in PixelRiver's own source code (${source})`;
    instead = 'Ask the user for a folder outside it, start the agent in that folder and run pixelriver init there.';
    fix = `ask the user for a folder outside ${source}, start the agent there and run pixelriver init`;
  }
  if (!why) return;
  throw new CliError(`pixelriver init does not make a project in ${root}: ${why}. ${instead}`, 2, { error: { code: 'not-a-game-folder', root, fix } });
}

/** The checkout (or unpacked copy) of PixelRiver that `root` is or sits in, by its plugin manifest; null when none. */
export function sourceAround(root: string): string | null {
  let dir = root;
  try {
    dir = realpathSync.native(root);
  } catch {
    // a folder whose real path cannot be read is looked up as given
  }
  for (;;) {
    try {
      const manifest: unknown = JSON.parse(readFileSync(path.join(dir, 'plugin', '.claude-plugin', 'plugin.json'), 'utf8'));
      if (typeof manifest === 'object' && manifest !== null && 'name' in manifest && manifest.name === 'pixelriver') return dir;
    } catch {
      // no readable manifest here: look one folder up
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/**
 * A folder's real path for comparing (links and junctions followed, lower case on Windows). A folder that is not
 * there yet takes the real path of its nearest ancestor that is, plus the rest of its own path.
 */
function realFolder(p: string): string {
  const fold = (x: string) => (process.platform === 'win32' ? x.toLowerCase() : x);
  let dir = path.resolve(p);
  const rest: string[] = [];
  for (;;) {
    try {
      return fold(path.join(realpathSync.native(dir), ...rest));
    } catch {
      const parent = path.dirname(dir);
      if (parent === dir) return fold(path.resolve(p));
      rest.unshift(path.basename(dir));
      dir = parent;
    }
  }
}

/**
 * Add the lines of scaffold's DEFAULT_GITIGNORE the root .gitignore lacks (the file's own lines are kept), or write it
 * when there is none. A .gitignore that is not a regular file (a link, a folder) is left alone with a note.
 */
function mergeGitignore(root: string, created: string[], updated: string[], skipped: string[], notes: string[]) {
  const rel = '.gitignore';
  const abs = path.join(root, rel);
  let st = null;
  try {
    st = lstatSync(abs);
  } catch (err) {
    if (!(err instanceof Error && 'code' in err && err.code === 'ENOENT')) throw err;
  }
  if (!st) {
    writeFileSync(abs, DEFAULT_GITIGNORE);
    created.push(rel);
    return;
  }
  if (!st.isFile()) {
    notes.push(`.gitignore is not a regular file, so it was left as it is. Check these rules: ${DEFAULT_GITIGNORE.trim().split('\n').join(', ')}.`);
    return;
  }
  const current = readFileSync(abs, 'utf8');
  const next = withLines(current, DEFAULT_GITIGNORE);
  if (next === current) {
    skipped.push(rel);
    return;
  }
  writeFileSync(abs, next);
  updated.push(rel);
}

/** The real path of `p` (links followed), or null when it cannot be resolved. */
function realPath(p: string): string | null {
  try {
    const real = realpathSync(p);
    return process.platform === 'win32' ? real.toLowerCase() : real;
  } catch {
    return null;
  }
}

function readProjectOrThrow(root: string) {
  try {
    return readProject(root);
  } catch (err) {
    throw new CliError(err instanceof Error ? err.message : String(err), 1);
  }
}

function writeIfMissing(root: string, rel: string, content: string, created: string[], skipped: string[]) {
  const abs = path.join(root, rel);
  if (existsSync(abs)) {
    skipped.push(rel);
    return;
  }
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, content);
  created.push(rel);
}

/** pixelriver/sources/brief.md as `pixelriver init` writes it: a place for the request, word for word. */
function briefStub() {
  return [
    '# Brief',
    '',
    'The words this game is built from, verbatim: the first request and every later request or message from the user',
    'during the build, oldest first. Paste each one as it was written, in its own fenced block with the date and who wrote',
    'it. Never edit or summarize them here: the wiki holds the synthesis (design/scope.md `## Asked for`). The done audit',
    'reads the request from this file, so it survives a compaction.',
    '',
    'What they ask once the build runs is written by the hooks or the CLI, never by hand: `### Request during the build <date time>`',
    '(`pixelriver wiki request "<their words>" --task ...`) and `### Answer <date time>` (`pixelriver wiki decision ...',
    '--source "<their words>"` records the answer and files it). `pixelriver wiki decision --at "<date time>"` cites any',
    'of them, and the First request by the time on its line.',
    '',
    '## First request',
    '',
    '<date>, <who>:',
    '',
    '````text',
    BRIEF_STUB_MARK,
    '````',
    '',
    '## Later requests',
    '',
    'None yet.',
    '',
  ].join('\n');
}

function genericPage(entry: string) {
  const title = prettify(path.posix.basename(entry, '.md'));
  return `---\ntype: ${JSON.stringify(title)}\ntitle: ${JSON.stringify(title)}\nstatus: draft\ngenerated:\n  by: "{{generated_by}}"\n  at: "{{datetime}}"\n---\n# ${title}\n\nTODO(pixelriver): fill in ${title.toLowerCase()}.\n\n## Open questions\n`;
}

const posix = (p: string) => p.split(path.sep).join('/');

/**
 * What the agent that ran `pixelriver init` does next, as a numbered list under `next:` (one line each): read the
 * agent doc that holds the PixelRiver block, read the game page, copy the user's request into the brief.
 *   next:
 *     1. read AGENTS.md (the PixelRiver block was just written there)
 *     2. read pixelriver/wiki/game.md; pixelriver wiki lint lists the markers still to fill
 *     3. copy the user's first request, and every later change they ask for, word for word into pixelriver/sources/brief.md
 * The block "was just written" only when this run wrote it into a doc; "next to the project's own rules" only when a
 * doc holds text besides the block; the brief step only when this run made the brief.
 * @returns the lines
 */
export function nextSteps(r: ReturnType<typeof init>): string[] {
  const updated = r.updated ?? [];
  const wrote = r.agentDocs.some((d) => r.created.includes(d) || updated.includes(d));
  const ownRules = (r.ownRules ?? []).length ? ", next to the project's own rules" : '';
  const steps = [
    r.agentDocs.length
      ? `read ${r.agentDocs.join(' and ')} (the PixelRiver block ${wrote ? 'was just written there' : 'is there'}${ownRules})`
      : 'no agent doc took the PixelRiver block: see the notes above',
    `read ${r.wikiDir}/game.md; pixelriver wiki lint lists the markers still to fill`,
  ];
  if (r.created.includes(BRIEF_FILE)) steps.push(`copy the user's first request, and every later change they ask for, word for word into ${BRIEF_FILE}`);
  if (r.license) steps.push('tell the user the three license lines above in your next reply (shown once per project)');
  return ['next:', ...steps.map((s, i) => `  ${i + 1}. ${s}`)];
}
