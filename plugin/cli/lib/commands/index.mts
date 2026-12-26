// Command registry: one-line usage + summary for --help, lazy loaders for run().
import { STEP_SHAPES } from '../scenario-spec.mts';

/** `argv` holds the positionals after the command name; `rawArgv` everything after `pixelriver` (flags included), for commands with repeatable flags (`collectRepeated`). */
export type CommandContext = { argv: string[], rawArgv?: string[], flags: Record<string, string|boolean>, cwd: string, json: boolean,
  stdout: { write(s: string): any }, stderr: { write(s: string): any } };
/** `silent: true` prints nothing at all (not even with --json); `textOnly: true` prints `text` even with --json. */
export type CommandResult = { data: any, text?: string, exitCode?: number, silent?: boolean, textOnly?: boolean };
/** `hidden` keeps an internal command out of `pixelriver --help`; `boolean` lists extra flags the command parses as booleans (so they never swallow a following positional); `flags`, when given, is every flag of this form that takes a value: the CLI then refuses (exit 2) any flag that is not one of them, one of the form's `boolean` flags or a global one (--json, --cwd, --help), a value given to a boolean and a missing value; `details` adds lines to `pixelriver <command> --help` only. */
export type CommandSpec = { name: string, usage: string, summary: string, load: () => Promise<{ run: (ctx: CommandContext) => Promise<CommandResult> }>,
  hidden?: boolean, boolean?: readonly string[], flags?: readonly string[], details?: readonly string[] };

/** `pixelriver keys` flags that never take a value. */
const KEYS_BOOLEANS = Object.freeze(['wait', 'stdin', 'from-clipboard', 'browser', 'allow-unverified', 'command']);
/** `pixelriver http` flags that never take a value (kept in step with HTTP_BOOLEANS in ./http.mts). */
const HTTP_BOOLEANS = Object.freeze(['allow-outside', 'resend']);
/** `pixelriver services` flags that never take a value (kept in step with SERVICES_BOOLEANS in ./services.mts). */
const SERVICES_BOOLEANS = Object.freeze(['deep', 'brief', 'hook', 'compact', 'wait', 'browser', 'apply', 'write', 'list', 'no-questions']);
/** `pixelriver run` flags that never take a value (kept in step with RUN_BOOLEANS in ./run.mts). */
const RUN_BOOLEANS = Object.freeze(['tty']);
/** `pixelriver scan` flags that never take a value (kept in step with SCAN_BOOLEANS in ./scan.mts). */
const SCAN_BOOLEANS = Object.freeze(['staged']);
/** `pixelriver bakeoff` flags that never take a value (kept in step with BAKEOFF_BOOLEANS in ./bakeoff.mts). */
const BAKEOFF_BOOLEANS = Object.freeze(['browser']);
/** `pixelriver targets` flags that never take a value (kept in step with TARGETS_BOOLEANS in ./targets.mts). */
const TARGETS_BOOLEANS = Object.freeze(['browser', 'all']);
/** `pixelriver home` flags that never take a value (kept in step with HOME_BOOLEANS in ./home.mts). */
const HOME_BOOLEANS = Object.freeze(['browser', 'new-link', 'interview']);
/** `pixelriver play` flags that never take a value (kept in step with PLAY_BOOLEANS in ./play.mts). */
const PLAY_BOOLEANS = Object.freeze(['browser', 'full', 'rebuild', 'new', 'current', 'latest', 'build']);
/** `pixelriver playtest` / `scenario` / `critic` / `sheet` flags that never take a value. */
const PLAYTEST_BOOLEANS = Object.freeze(['sheet', 'audio-coverage', 'reuse-build', 'prod']);
/** `pixelriver look` flags that never take a value (kept in step with LOOK_BOOLEANS in ./look.mts). */
const LOOK_BOOLEANS = Object.freeze(['end', 'preview', 'reuse-build']);
/** Kept in step with SCENARIO_BOOLEANS in ./scenario.mts. */
const SCENARIO_BOOLEANS = Object.freeze(['changed', 'reuse-build', 'commit', 'all-tracked', 'staged', 'quick', 'dev']);
const CRITIC_BOOLEANS = Object.freeze(['reuse-build', 'keep-brief', 'audit']);
const SHEET_BOOLEANS = Object.freeze(['by-size']);
/** `pixelriver model` flags that never take a value. */
const MODEL_BOOLEANS = Object.freeze(['strict', 'meshopt', 'from-estimate', 'force', 'ground', 'in-place']);
/** `pixelriver review` flags that never take a value (kept in step with REVIEW_BOOLEANS in ./review.mts). */
const REVIEW_BOOLEANS = Object.freeze(['recheck', 'refuted-real', 'check']);
/** `pixelriver scene` flags that never take a value (kept in step with SCENE_BOOLEANS in ./scene.mts). */
const SCENE_BOOLEANS = Object.freeze(['px', 'replace', 'gpu', 'png', 'all', 'preview', 'reuse-build']);
/** `pixelriver wave` flags that never take a value (kept in step with WAVE_BOOLEANS in ./wave.mts). */
const WAVE_BOOLEANS = Object.freeze(['staged', 'all-tracked', 'dry-run', 'preview', 'reuse-build', 'all']);
/** `pixelriver rig` flags that never take a value (kept in step with RIG_BOOLEANS in ./rig.mts). */
const RIG_BOOLEANS = Object.freeze(['reuse-build', 'preview', 'gpu']);
/** `pixelriver hold` flags that never take a value (kept in step with HOLD_BOOLEANS in ./hold.mts). */
const HOLD_BOOLEANS = Object.freeze(['reuse-build', 'preview', 'gpu']);
/** `pixelriver audio` flags that never take a value (kept in step with AUDIO_BOOLEANS in ./audio.mts). */
const AUDIO_BOOLEANS = Object.freeze(['write']);

/** Extra lines for `pixelriver wiki --help`: every rule pixelriver wiki lint checks (the summary stays short for pixelriver --help). */
const WIKI_LINT_DETAILS = [
  "pixelriver wiki lint rules (warnings while building, errors at Finishing, unless a line says otherwise):",
  "  The done-gate rules (asset-page-missing: no assets/<aspect>.md page for a pixelriver/project.json aspects entry, or none naming a shipped file under public/ or src/assets/ with a provenance record; asset-page-draft). Finishing: pixelriver/project.json stage finishing or done, \"Stage: done\" in game.md Current status, or --finishing.",
  "  Also evidence-missing (a ticked plan, polish or progression item citing a missing file or an unresolved reference: scenario:, capture: …), evidence-stale (warning: a cited scenario failed since, or a capture predates the shipped art), evidence-historical (warning: a tick whose --covers files changed since, or at Finishing a critic round older than the game files; pixelriver status lists them), placeholder-left (END_TIME_TBD, TBD, __NAME__ on game.md, plan.md or design/scope.md at Finishing), done-audit-unrecorded (at Finishing: a \"Result: pass\" with no critic record --audit that covers the checks that block), done-audit-stale (warning: game files changed after the audited commit, or at Finishing after the recorded audit), done-audit-gamepad (at done: the input map binds a pad and the Done audit has no Gamepad line on a real controller), brief-unfilled (warning at Finishing), future-datetime (warning: generated.at in the future or after its commit; wiki sync fixes it) and, under a time budget (budget.hours), the warnings milestone-late (a milestone past its \"(by H:MM)\" target with tasks open), budget-finish and past-budget; critic-below-bar (an error after one critic round with a dimension below the bar: a second round by fresh critics judges the fixes; a warning after that) warns once no round fits, critic-log-missing once round 1 no longer fits, before Finishing time; from Finishing time (87.5%; under 2 h 15 min before the end, not before 70%) the evidence, ticks, checklists, target match, signature hook and critic scores rules are warnings marked as known gaps, and one \"left open: <reason naming the budget>\" line covers the open checklist items of its section.",
  "  Always warnings, at Finishing too: the records about the build that the done audit does not read (asset-page-missing, asset-page-draft, bakeoff-record-missing, look-breakdown-missing, look-breakdown-incomplete, look-method-class-missing, art-record-placeholder, difficulty-curve-missing, code-path-missing, tuning-drift, feel-not-knob, editor-empty).",
  "  Also bakeoff-record-missing (at Finishing: a bake-off block still saying \"No provenance record\" or \"Made in code (no provenance record)\"), art-record-placeholder (at Finishing: the template's line left under art/direction.md ## Art trial, or ## Target match with no target frame or a complete Game Targets check), and the warnings managed-block-nested (a managed block inside another; pixelriver wiki sync moves it out) and final-note-stale (the Final note's build time does not end at budget.doneAt; pixelriver wiki note final --refresh-time).",
  "  lint-drift (the wiki against the game): code-path-missing (a missing project path), tuning-drift (a feel-table row whose value differs from NAME = v / NAME: v in src/), decision-superseded (a superseded decision not status: deprecated), asset-file-missing (pixelriver_files entries no longer in the project) and tuning-unnamed (a feel row naming no src/ constant and no \"not in code: <why>\"; onboarded: a warning); the warnings fact-duplicated, rule-override (pixel-art: whole-number scaling dropped without the user), entity-stale, learnings-empty and wiki-size.",
  "  lint-plan: request-unplanned (a mid-build request in pixelriver/sources/brief.md with no \"(later request)\" Asked-for line, or such a line with no plan task), status-stale (plan.md's Current milestone behind the ticks or the stage), milestone-unclosed (a milestone with every task closed that nothing closed: an \"M<n> done\" line in log.md or an \"M<n>:\" gate commit closes it, and \"M2-M4 done\" closes each), review-open (correctness-review findings neither fixed nor refuted). Also the warning milestone-uncommitted (an \"M<n> done\" log.md line with no commit closing M<n>, where git can tell; none at stage done).",
  "  lint-budget (warnings): audit-agents-over-cap (more done-audit agents at once than the auditors cap), budget-hours-lowered (fewer budget hours than design/scope.md records, with no approval).",
  "  lint-inputs: controls-device-cut (Keyboard, Gamepad or Touch n/a in the input map without the user's [^interview] footnote), controls-orientation-missing (no ## Orientation on design/controls.md), scope-device-cut (an input device or phone support in design/scope.md ## Out without [^interview]); orientation-mismatch (a warning: the Orientation line and pixelriver/project.json orientation differ).",
  "  lint-feel: feel-contract-empty (M1 closed and no design/feel.md ## Contract rows), feel-miss (a row .pixelriver/feel/latest.json measured outside its target; a warning while building), feel-unmeasured (at Finishing: a measurable row with no measurement), feel-target-invalid; feel-metric-unknown (a note: metric words are a seed list) and bot-proof-reachability (a warning: a scenario whose proves names fun, feel, difficulty or balance played only by reachability or baseline bots). No rule asks for a combat metric.",
  "  Also evidence-picture-stale (a cited picture older than the game's last commit; an error at done), brief-cap-invalid (warning: a Capped by the brief line that does not hold) and hitch-stale (a hitch report older than the last game change).",
  "  lint-assets (warning): audio-bakeoff-missing (sourcing.default bakeoff, no audio bake-off and no \"No audio bake-off: <why>\" line on tech/services.md or audio/direction.md).",
  "  lint-knowledge: decision-unfiled (an Answer or Relayed block in pixelriver/sources/brief.md, or a request relaying the owner's decisions, whose words no decision page quotes, with no pixelriver wiki request --at plan or \"no decision: <why>\" line; pixelriver wiki decision files it, pixelriver wiki unfiled lists them) and bakeoff-open (a bake-off whose review ran and nobody picked; at Finishing, any bake-off not decided); at any stage, the warnings agents-block-past-codex-limit (the PixelRiver block in AGENTS.md ends past the 32,768 bytes Codex reads) and learnings-size (learnings.md past 64 KB).",
  "  lint-owner: core-loop-unjudged (a gate rule: past M1 with an art or content task ticked or paid generation after it, or at Finishing, and no core-loop verdict in verdicts.md; a skipped verdict counts; a note in a hands-off build or an unattended run, which never waits), verdict-reset-needed (an error at any stage: an area the owner rejected twice since its last acceptance or reset; its polish and tuning wait for pixelriver wiki verdict --reset), done-with-rejection (at Finishing: an area whose last verdict is rejected) and the note verdict-unknown (a Verdicts row with another verdict word)."
];

/** Extra lines for `pixelriver playtest --help`: the step shapes of scripts and scenarios. */
const PLAYTEST_DETAILS = [
  'Custom server example · pixelriver playtest . --cmd "python serve.py 5867" --port 5867',
  'Keyboard only · add --keys "a,d" --no-click --no-pad --no-touch. For an existing server pass its URL instead of --cmd.',
  'Sizes (--sizes, or "sizes" in a script or scenario): all = desktop 1280x720, phone-portrait 390x844, phone-landscape 844x390,',
  '  small 360x640; auto = desktop plus the phone size of pixelriver/project.json orientation (both for any); desktop-browser 1920x969',
  '  at device scale 1 (a laptop browser window); or WxH. Narrower than 768 px or lower than 500 px is a phone: touch, isMobile, device scale 2.',
  '  Screenshots get -<size> names (shot-1-phone-portrait.png, boss-small.png); report.json has a block per size.',
  '--keys entries: a key name, "Key:ms" (hold that long), "wait:ms" (no input). Each key costs 3 captures: keep it short.',
  'Script and scenario steps (one key each; shorthands in parentheses are accepted too):',
  ...STEP_SHAPES.map((l) => `  ${l}`),
  'A scenario file runs as a script too (name and proves are labels; a top-level inject runs first, expect is checked last).',
  'Each kit call is capped at 10 s of wall time; long ticks and watches are split, and a timeout says how many frames ran and how fast.',
  'pixelriver playtest <dir> also runs two smoke paths, each on a fresh page: a stub pad at desktop (A starts, the stick moves, Start pauses)',
  '  and touch at the game\'s phone size (tap Play, drag [data-touch="stick"], or the canvas in a direct touch layout, press [data-touch="action"]; .touch-zone and .touch-action in a game from an earlier starter), one "pad smoke" / "touch smoke" line each;',
  '  --no-pad / --no-touch skip them. It ends with CLEAN or NOT CLEAN: <reasons> (failed requests, page or console errors, asset',
  '  warnings, audio that would not decode, a stored key, a pixel-art scale that is not whole, the last frames blank on the GPU (gpu check:',
  '  on a machine with a GPU one more session there, compared with SwiftShader without what both draw the same, as a DOM HUD;',
  '  PIXELRIVER_PLAYTEST_GPU=0 turns it off, only on the user\'s word or for a broken driver)); NOT CLEAN exits 1 at stage finishing or done.',
  'CLEAN covers those checks. The verdict also counts nonblocking console warnings, including repeated WebGL errors.',
  'Every run reports legibility (per size): the smallest DOM text and tap target in CSS px, warned under 12 px and 44 px at phone',
  '  sizes (the size of text drawn on a canvas is not measured). --audio-coverage also counts the named sounds the game publishes',
  '  (window.__gameSounds, window.__gameSfx: "N of M named sounds started"), merged across sizes.',
  'Every run also reports ui-system (per size): how many font sizes and font families the DOM UI shows, warned (never failed) above',
  '  6 on one screen and 2 in all, and each transition or animation of width, height, top, left, right, bottom, margin or padding',
  '  (UI drawn on a canvas is not counted). Text and motion inside an element with the attribute data-playfield are the game, not',
  '  its UI, and are left out. How a control or a box looks is not counted: that is the game\'s own.',
];

export const COMMANDS: CommandSpec[] = [
  {
    name: 'detect',
    usage: 'detect [--json]',
    summary: 'Classify this folder: blank | context-only | existing-project | pixelriver-project (+ signals). It names the PixelRiver copy that ran it (--json: cli { version, pluginRoot })',
    flags: [],
    load: () => import('./detect.mts'),
  },
  {
    name: 'init',
    usage: 'init [--mode new|existing] [--title T] [--engine E] [--force] [--nested] [--files]',
    summary: 'Create pixelriver/ (project.json, wiki scaffold), .pixelriver/, agents block; idempotent, never overwrites pages; in a subfolder of a PixelRiver project it refuses unless --nested',
    boolean: ['nested', 'files'],
    load: () => import('./init.mts'),
  },
  {
    name: 'project',
    usage: 'project [show]',
    summary: 'Print pixelriver/project.json',
    load: () => import('./project.mts'),
  },
  {
    name: 'project',
    usage: `project set <key>=<value> [...] [--reason "user: <the user's words>"] [--user-approved "<the user's words>"]`,
    summary: `Update pixelriver/project.json. A refused --force attempt is recorded and grants no override. Values are parsed as JSON when valid, else strings; dotted keys nest, e.g. stack.engine=phaser; <key>=null removes the key, and any parent object it leaves empty; a null inside an object value goes the same way. A hands-off build takes the owner's words: handsOff=true or control=hands-off is refused without --user-approved "<their words>" (kept as start.handsOff); so does building with no target images: look=waived (kept as start.look; look=null takes it back), and the owner's order to build a new game at once: build=ordered (kept as start.order; the design is still written and a round they sent still answered, no look or yes is waited for, and it allows no spending; build=null takes it back, the start made on it too, and the interview is open again). In a new game a stage past the interview (stage=building) is refused, saying what is owed, until the design pages are written, the look review is locked or waived, and --user-approved quotes the owner's reply to the design read-back (kept as start.build); an ordered build owes the design and the answer to a round they sent, a hands-off build in their words only that answer, and an unattended run (PIXELRIVER_UNATTENDED=1, CI=true) nothing. So does a yes to paid calls: services.paid=approved, and a service's budget (services.<id>.allowance.mode=budget with usd or credits above zero in the same command; the other modes are ask and free-only); services.imageProvider=openai takes the words too in an ordered, hands-off or unattended build, or it pays for nothing there. Each is kept on this machine, so a copied project brings none. These are set in commands of their own, and start is never set by hand. The art approval rule (who approves a recipe run's result) is checked: art.approval.mode=all|early|none|words, art.approval.words="<the person's words>" with art.approval.confirmed=true only once they confirm the rule said back to them, art.approval.aspects.<aspect>=all|early|none. The time budget is checked: budget.hours, budget.playtimeMinutes, budget.pausedMinutes, budget.startedAt (an ISO time or now), budget.by (user|brief: the hours are the owner's, so by=agent is refused), budget.caps.<name> (pixelriver budget lists them); the first budget.hours starts the clock (at pixelriver init's time when within the hour, or at a later session's start when init ran in an earlier one), stage=done stops it and leaving done leaves the time at done out of it (budget.pauses: idle after done). stage=finishing|done with much of the owner's time left prints a note. Cutting a running clock short (fewer budget.hours, budget=null, an earlier budget.startedAt, fewer budget.pausedMinutes), or a budget.startedAt before pixelriver init (the first start too; before this session's start when init ran in an earlier one) takes --user-approved "<the user's words>" (recorded in budget.approvals); a budget.startedAt set by hand prints the minutes it already counts as used; budget.approvals is never set by hand. stage=building ends with a next: line (load the pixelriver-build skill), and stage=finishing under a 2-hour budget with one naming Finishing 3's production playtest (no milestone close ran one). stage=done is refused while the newest pixelriver playtest run, or a newer pixelriver playtest script run (a clean tour never clears a dirty full run), has asset or animation warnings or audio that would not decode (other warnings never block; --reason "user: <their words>" accepts it), or while pixelriver review status shows open kept or unverified correctness-review findings (done audit check 14; only the user's words accept them: --reason "user: <their words>"), or while the done audit does not stand (no "Result: pass" that pixelriver critic record --audit recorded, a check that blocks not covered, a fail or a license problem on record, or game files changed since; the same words accept it; with nobody to give them the stage stays finishing and the final note says what is missing), and once done it stops dev servers killed runs left behind and copies learnings.md into $PIXELRIVER_HOME/learnings (pixelriver learnings list). traits is a list of words (traits=2d,pixel-art); orientation is any|landscape|portrait; handsOff and hooks.keepGoing are true|false; play.objectMenu is auto|game|panel|both (where a thing's menu shows in the Play window's Edit mode by default; the owner's own choice in the window wins); orchestration.mode is workflow|subagents|single|auto; orchestration.size is medium|large (the workflow size the user consented to: large lets pixelriver review packet use up to 20 agents). A value starting with [ or { that is not valid JSON is stored as text with a warning. A yes (handsOff or control=hands-off, hooks.keepGoing, services.paid=approved, a services.<id>.allowance, orchestration.consent, orchestration.size=large) counts only on the machine where this command set it, for this folder ($PIXELRIVER_HOME/projects.json): one a cloned or copied project.json carries grants nothing until set here again`,
    boolean: ['force'],
    flags: ['reason', 'user-approved'],
    load: () => import('./project.mts'),
  },
  {
    name: 'scaffold',
    usage: 'scaffold <phaser|three|canvas|babylon> [--title "Name"] [--port N] [--orientation landscape|portrait|any] [--pixel-art [--short N]] [--force] | scaffold --orientation <o> [--pixel-art [--short N]]',
    summary:
      'Copy a starter into the project root: a toolkit (Vite + TS: input for every device, screens and focus, touch, audio, saving and scaling as behaviour) with a placeholder where the game goes, no sample game and no made screens. With a stack it is refused in a new game whose start is not on record (pixelriver project set stage=building first, its fix: line; the view alone needs no stack). phaser, three and canvas get the dev-only playtest kit in src/playtest/; babylon (Babylon.js Lite) is a preview with no playtest-kit binding yet and gets a dev-only test hook. Port random 5200-5899 unless set; refuses to overwrite package.json/src without --force, but for a starter it scaffolded there before pixelriver init that is still unchanged: that one is replaced whole, and the files this version no longer has are removed by name; never touches .pixelriver/, AGENTS.md, CLAUDE.md or the wiki (adds the example scenarios to pixelriver/scenarios/ only when there are none, and the done audit\'s scripts to pixelriver/audit/); writes .claude/launch.json (slug, npm run dev, the port) when there is none; --orientation and --pixel-art (also implied by the pixel-art trait; --pixel-art is refused for three and babylon, which render 3D and ignore VIEW.pixelArt) set VIEW in src/core/constants.ts, record orientation, pixelArt and pixelShort in pixelriver/project.json and move the phone sizes of pixelriver/scenarios and pixelriver/audit; without a stack they set only that view, before or after the scaffold, and copy nothing. In a game that was being built with no stage set, its next: steps start with pixelriver project set stage=building and loading the pixelriver-build skill (M1 runs by it)',
    boolean: ['pixel-art'],
    load: () => import('./scaffold.mts'),
  },
  {
    name: 'status',
    usage: 'status [--full | --line | --tasklist] [--json]',
    summary: 'Where the project and its build stand, in about a dozen lines, the conclusion first: the title, mode, stage, current milestone and plan count; a pause the owner set (pixelriver hold); do now or next: the task to take; owner\'s turn: what waits on the owner (pixelriver turn lists it); failing, unproven or works: the newest full scenario run and open review findings, and at Finishing what of the done audit stage=done waits for; check due: a look or play check by fresh eyes that is due now, why, and its exact commands; the locked target frames never compared with a capture; the budget clock with the rule of the phase now; ticks whose evidence does not resolve; helpers out; the three lanes; and, on Claude Code, when workflows may run. --full adds every record and count: each lane in words, the milestones, polish and checklist counts, the last critic round, Game Targets, how each check ran, the caps, the wiki counts and health, the host and its effort, the hooks, the editor surface, the dev server, historical evidence, the recent log. --line prints only the one-sentence progress line (for the owner at each milestone close); --tasklist the host task list to mirror (at most 12 items, exactly one in progress, a tick counted only when its evidence resolves; with --json {"items":[{content,status}]}); --json the progress object (stage, budget, plan, milestones, current, next, critic, review, orchestration, consent, hooks, wiki, host, tasklist, lanes, line, …) with checksDue ([{ kind: look|play, why, command, optional? }]), framesNotCompared, hold, ownerTurns, homePage and editor beside it. Pending setup takes priority over planned work',
    boolean: ['full', 'line', 'tasklist'],
    flags: [],
    load: () => import('./status.mts'),
  },
  {
    name: 'guide',
    usage: 'guide [<name>] [--section "<heading>"] [--all] [--json]',
    summary:
      "Print one of PixelRiver's references by name, or with no name list them all. --section prints one part: give its heading, its number (5, or \"Finishing 3\" for step 3 of that guide's checklist) or words near it, and the output names the heading it used. A guide longer than one view prints its contents with sizes and its first section; --all prints it whole. A reference is any skills/*/references/**/*.md of this installed version, named by its path under references/ without .md (pixel-studio, recipes/moody-pixel, style-round; a name two skills share is <skill>/<path>; the last part alone works when only one reference ends in it, and lenses/02-camera is also camera). Helper prompts, workflow scripts, other hosts and later sessions name the reference this way, never by a path into the plugin, so they get the installed version's full text. A section runs up to the next heading of its level; # marks, case, emphasis and the heading's own number are ignored, and when no heading is the one asked for the closest by its words is printed after a note: line that names it and the others near it (--json: asked, closest, near). A heading that several contain, one near nothing, or a name that matches several references lists them (exit 2). recipes/<id> for an atlas style that has no recipe says so and names pixelriver styles show <id>, its whole method (exit 0). A skill's own name (pixelriver-wiki, pixelriver:pixelriver-wiki) is guide-is-skill (exit 2): it says to load that skill with the host's skill tool (Codex: open its SKILL.md, listed as pixelriver:<name>) and lists the skill's references. --json: { name, skill, path, title, bytes, contents, text } (text is always the whole guide without --section), { name, style, recipe: null, next, text } or { references: [...] }; the guide-is-skill error carries { skill, references }",
    flags: ['section'],
    boolean: ['all'],
    load: () => import('./guide.mts'),
  },
  {
    name: 'turn',
    usage: 'turn',
    summary: 'List what waits on the owner in this game and print the link line that ends your message. One row per thing, the rows that block you first, then the oldest: interview (the new-game interview or the design review open in Studio, not sent yet), mark (a new look review, unsent changes or earlier feedback to confirm), pick (a blind bake-off, or a tie the judges left to the owner), styles (the Style Browser, its picks not sent), take (a recipe run waits on the owner\'s pick among a step\'s takes), result (a recipe run waits on the owner\'s approval of its result; both only where the game\'s rules leave the pick or the approval to the owner), play (the Play window\'s checkpoint question), key and approve (a key page or an approval page opened from this game), decide (a scene that stopped getting closer to its target), answer (your last message waits for a reply in chat). Each row says how long ago it was asked. The link line is for the first row that has a place in this game\'s Home page (interview: /new-game; mark: the review at /review/target-images; pick: the pick at /review/<aspect>; styles: the Style Browser at /review/styles; take: the pick at /review/take-<run>-<step>; result: the approval at /review/result-<run>; play: Home itself): a link to Home, which starts when it does not run and can request a browser when no tab shows it. Pass on the link even if a browser was requested. A row with no place in Home carries a "tell the owner:" sentence to relay word for word. "owner\'s turn: nothing waiting" when no row is open. The owner\'s wiki edit requests no hand-over covered get a line of their own (no row: they wait on you; a take-back of one you had, not told yet, is counted apart as taken back), with pixelriver turn wait as next; those that no longer read get one too (pixelriver wiki edits says what is wrong). --json gives { rows, link, linkLine } (rows: the ones pixelriver status --json lists as ownerTurns and the Home page shows), plus edits while any wait, takenBack while a take-back is not told yet, and damaged while any no longer read; requests and requestsBack the same for the owner\'s run requests from the Workshop in Home, and unanswered for those handed over and never answered (each gets a line of its own too); interview (chat or sent) while the interview holds a question that waits for your reply, or what the owner sent. It stores nothing',
    flags: [],
    load: () => import('./turn.mts'),
  },
  {
    name: 'turn',
    usage: 'turn wait [--only <kind>] [--timeout <duration>]',
    summary: 'Block until the owner answers anything, then print what they said. It returns on the first answer of any kind (a question, an AI fill, the brief or the review sent in the interview, a sent round, a pick, the styles picked or a setup asked for in the Style Browser, a recipe run\'s take picked or result approved or set aside in Home, a note or a verdict from the Play window, a saved key, an approval, a run request sent from the Workshop in Home or one taken back after you had it, a wiki edit request sent from the wiki in Home, or taken back after you had it) and prints "answered: <row>", then exactly what that kind\'s own wait prints (pixelriver home --wait-for, targets wait, bakeoff wait, styles wait, play wait, keys wait, services wait, wiki edits wait, recipe requests wait; those commands stay; for a recipe run, the answer and pixelriver recipe advance <run>, which takes it on: turn wait runs nothing), then the rows still waiting and "next: pixelriver turn wait". --json puts what was sent under result. Undoing an edit or opening a new round does not answer a mark. A row whose page closed unanswered prints "closed: <row>" and exits 1. --only <kind> waits on one kind of row (interview, mark, pick, styles, take, result, play, key, approve, decide) or on wiki, the owner\'s wiki edit requests, or on requests, their run requests from the Workshop (no row: it waits for them even when no row waits); --timeout takes 30s, 10m or 2h (default 60m). With nothing answered by the timeout it exits 1 with "owner\'s turn: still waiting (N)"; with nothing to wait for it says so and exits 0 (both name the wiki edit requests that no longer read, unless --only leaves wiki out), unless a tab of the game\'s Home page is open (the owner may start Play there): then it waits too. While it runs it is listening (.pixelriver/listening/): the Play window and Home say so, and the Stop hook lets the turn end. In Claude Code run it in the background and keep working',
    flags: ['only', 'timeout'],
    load: () => import('./turn.mts'),
  },
  {
    name: 'home',
    usage: 'home [--interview [--plan <file>]] [--no-browser] [--new-link] [--json] | home --show <file> [--note "<what it shows>"] [--no-browser] [--json] | home --wait-for <round> [--timeout <duration>] [--json] | home --reply-to <id> --response <file> [--json]',
    summary: 'Open Studio or guide a new game interview. Studio is the local Home page for this project. It shows open reviews, current work and playable versions. Share the link line with the owner. With a tab open, the command gives a fresh single-use link valid for 10 minutes. Use --no-browser to print the link without launching it, or --new-link to replace the server and its links. Home stops after 8 hours of inactivity or 7 days total. Keys stay on a separate local page. A paid image action authorizes the displayed number of requests.',
    boolean: HOME_BOOLEANS,
    flags: ['plan', 'wait-for', 'timeout', 'reply-to', 'response', 'show', 'note'],
    details: [
      'home --show <file> prints the link line to one picture of the game in Home (a screenshot, a sheet, a capture): give the owner that, never a file path, which opens a file browser. --note says what it shows, or what was said of it, in a sentence or two: they head the picture\'s page, and Home lists the picture under So far with them. With no Home tab open it starts Home and shows the picture in the browser (--no-browser only prints).',
      'home --interview --json opens the interview before the first build and returns round and linkLine. It resumes any pending round, even with Studio open.',
      'Add --plan .pixelriver/plan.json for a fresh round. Use a regular JSON file up to 32 KiB directly under .pixelriver/ in this project. No secrets or file links.',
      'A plan starts with {"pitch":"Deliver letters by glider","defaults":{"world":"2D"}}. Include three questions with two to five choices each, like {"prompt":"What changes each flight?","choices":["Wind","Cargo"],"recommended":"Wind"}. Write them yourself for this game: Studio has no questions of its own and asks you for them, before there is an idea too.',
      'Optional artSuggestions lists up to eight subjects to offer after the main target. Each has kind (character, menu, environment or other), label (60 characters) and prompt (400 characters). Suggestions never start generation.',
      'After the brief is sent, a plan with just {"review":"Your design summary"} asks the owner to approve and build it or to request changes. The result has decision (build or revise) and their feedback. It changes no settings and allows no spending.',
      'Wait with pixelriver turn wait --json: it hands over the interview with all else the owner does in Home. A question goes to one of the waits that run, and to a later one again until it has a reply.',
      'home --wait-for <round> --timeout 90s --json waits for that round alone, and reads a sent one again. Durations include 30s or 5m. The default is 90s.',
      'For chat, answer with home --reply-to <id> --response .pixelriver/reply.json and wait again. Use the same file rules as --plan. Chat never grants permission to build or spend.',
      'For AI fill (a chat with "fill"), use current and the game context. Follow responseFormat. For "questions" return only {"questions":[…]} with three prompts, three choices per prompt and a recommendation where it leans on no other answer. For "targets" return only {"targets":[…]}: another moment of play (kind gameplay), then two or three subjects of this game. For all other fills return only {"ideas":["…","…","…"]} with three distinct suggestions. For "search" use exact names from styleNames.',
      'Send {"text":"Try a short run."} or, when editable, add "fields":{"length":"Custom","minutes":"3"} and "answers":{"0":"Wind"}. Use the choices in options and number answers from zero.',
      'A sent result includes gameBrief and the replies. For pending, wait again. For superseded, check the current interview in status --json.',
    ],
    load: () => import('./home.mts'),
  },
  {
    name: 'home',
    usage: 'home stop',
    summary: 'Stop this game\'s Home page. An open tab says within a few seconds that Home stopped and keeps showing what it knew; pixelriver home starts it again with a new link',
    flags: [],
    load: () => import('./home.mts'),
  },
  {
    name: 'styles',
    usage: 'styles list [--route <r>] [--family <f>] [--json]',
    summary: 'The art styles, and which you can make now. Every style of PixelRiver\'s atlas under its family: id, name, tier (core, more, or sub-style of another), route (code-pixel, code-vector and code-3d are made in code and need no service; imagegen needs image generation; 3d-models needs a 3D model service; mixed says which it needs) and "can make now" or the service it needs, from what is set up now (image generation, a 3D model service, Blender). --route and --family narrow it (families: pixel, illustrative-2d, graphic-2d, stylized-3d, realistic-3d, hybrid). --json gives { count, abilities, styles: [{ id, name, family, tier, route, needs, canMakeNow }] }. It works outside a project too',
    flags: ['route', 'family'],
    load: () => import('./styles.mts'),
  },
  {
    name: 'styles',
    usage: 'styles show [<id> | "<words>"] [--json]',
    summary: 'One style in full: tells, method, prompt block, avoid words. What sets it apart in a picture (tells), its cameras, genres and tones, its route and the services it needs, how PixelRiver builds it, its technique (pixel: drawn on a pixel grid; any other is not, which decides how pixelriver pixel stats measures a frame of it), its defaults (resolution, palette, outline…), its value key when it names one (how dark its frames run, which pixelriver pixel stats checks), the prompt block (the style\'s words for the Style: part of an image prompt) and the avoid words, its neighbours and sub-styles, and which example pictures exist, each with its absolute path (the reference for a pick the user cannot make now). The reference games are for a person to look up: never put a title in a prompt. With no id, the game\'s own style (pixelriver/project.json style, which pixelriver styles use records), with how it was chosen and when; a game with none is style-none, a record that does not read style-invalid (exit 1; the fix for both: pixelriver styles use <id>). --json gives { style, pictures } (and game: the project.json record, with no id): the atlas entry as it is, and { imagegen, agent } with the path of each picture on disk. In place of the id it also takes a style\'s name or a search word, in quotes (pixelriver styles show "pixel diorama"); words that name no style, or more than one, are style-not-found. An id that is no style is style-not-found (exit 2). Read a style here, never from a file in the plugin folder',
    flags: [],
    load: () => import('./styles.mts'),
  },
  {
    name: 'styles',
    usage: 'styles use <id> [--from pick|picture|named|agent] [--why "<reasons>"] [--json]',
    summary: 'Record the game\'s art style. Checks the id against the atlas, writes pixelriver/project.json style { id, name, from, at } and the line "- Style: <id> (<name>)" under "## Style" on the wiki\'s art/direction.md (in place of the section\'s TODO line or an earlier style line; a page with no such section gets one after its first heading block; its line endings kept), logs a Decision, and prints the style\'s route, its recipe when it has one (as pixelriver guide recipes/<id>, the name helper prompts carry; a style with none gets a next: line saying so, and pixelriver guide recipes/<id> answers that pixelriver styles show <id> is its whole method), and next: lines. --from says how it was chosen: pick (in the Style Browser: the default), picture (matched to the creator\'s own picture) or named (the creator named it); --why "<reasons>" keeps the reasons in a line of at most 1,000 characters (why this style, and how the game departs from it: what an agent that matched a picture by eye saw) in style.why and on the line ("- Style: <id> (<name>), matched to the creator\'s picture: <why>"). Left out, --from and --why keep what an earlier record of the same style says. Run again with the same style it changes nothing. Every pixel kit copy in the game follows the style (its pixel-kit-style.mts is rewritten; a copy pixel add --dir made too). pixelriver styles show with no id prints it, pixelriver status and Home show it, and pixelriver wiki lint warns when a target is locked with no style (style-missing) or project.json and the direction line differ (style-drift). --json gives { style, changed, before, project, direction: { page, how }, route, needs, recipe (its path), recipeGuide, pixelKit (each kit copy: dir, file, action, dither) }. An id that is no style is style-not-found (exit 2)',
    flags: ['from', 'why'],
    load: () => import('./styles.mts'),
  },
  {
    name: 'styles',
    usage: 'styles guess <picture> [--top <n> | --compare <id>[,<id>…] | --family <f>]',
    summary: 'Shortlist styles for the creator\'s picture; you choose. Measures the picture (its pixel grid and the art\'s logical size, colour count, ordered-dither share with the pixel kit, dark outlines, key, colour temperature, aspect, and whether it reads as pixel art, flat colour, glow on black, cel banding or smooth shading) and ranks a shortlist of --top styles (default 6, at most 12) across the families those numbers allow, each with what matches and what differs: a starting point, not the answer. With no exact or steady pixel grid, a loose test (staircase slopes, blocky cells of 3-8 pixels on a drifting grid) marks a picture an image model may have drawn as pixel art, and the shortlist then holds the best-fitting pixel styles beside the others. --compare <id>[,<id>…] (any styles, in that order) or --family <family> (all of it, closest numbers first) puts the styles you choose on the sheets in place of the shortlist, each still scored against the numbers; --top with either, or both, is a usage error, and an unknown id is style-not-found (exit 2). Writes .pixelriver/styles/guess-<n>.png, the comparison sheet (9 styles a sheet, more on guess-<n>-2.png and on: the picture beside each candidate\'s gallery pictures, labelled with name and id, drawn by the game\'s Playwright Chromium; without it a warning lists the pictures\' paths instead), and guess-<n>.json (the measurements, each candidate\'s tells, defaults and picture paths). It also prints the whole atlas by family with counts, the gallery folder of every style\'s example pictures and how to compare any styles. The numbers only shortlist: look at the sheet and the picture up close (pixelriver zoom), check each candidate\'s tells, and choose one style or the closest with its departures named, from the shortlist or not; measure its dither against the style with pixelriver pixel stats <picture> --height auto --style <id>; tell the user, offer pixelriver styles browse --max 1 --suggest <id>, then pixelriver styles use <id> --from picture --why "<reasons>". A PNG is read directly; JPEG, WebP and GIF are read by Chromium (without it, the refusal says how to convert to PNG). The format is read from the file\'s bytes, not its name, and no copy is written: the zoom and pixel stats lines name the picture itself. Pictures above 64 MP are refused. --json gives { n, picture, mode (shortlist, compare or family), measured, decide, context, sheet (the first), sheets, candidates: [{ rank, id, name, family, route, score, matches, differs, reason, tells, defaults, pictures }], catalog (family -> ids), galleryDir }',
    flags: ['top', 'compare', 'family'],
    load: () => import('./styles.mts'),
  },
  {
    name: 'styles',
    usage: 'styles browse [--max <1-4>] [--note "<game>"] [--suggest <id>[,<id>…]] [--no-browser]',
    summary: 'Open the Style Browser in Home: the user picks styles. Writes the style review (.pixelriver/styles/review.json: pending, how many styles may be picked, --note the game in a line, and what the user can make now: image generation, 3D models, Blender) and prints the link line **[Your turn: pick your look](<url>)** for the last line of your message, then "next: pixelriver turn wait". Home starts when it does not run; --no-browser opens no tab. --max is how many styles the user may pick (default 4): each pick becomes a target frame of its own. --suggest <id>[,<id>…] (at most --max; with no --max, more than a pending review\'s max raise it to fit) names the styles that look like the creator\'s own picture (from pixelriver styles guess and your own look): the review opens with them picked and each marked "Looks like your picture", and the user can unpick them. Run again while the review is open, it keeps the review, its picks so far, its suggestions and --max and --note unless given, and reads again what the user can make (run it after a service was set up). Picks the user sent that no wait handed to you yet are printed instead (as pixelriver styles wait prints them) and no review is opened (--suggest is not applied, and it says so); after that, or once a wait returned the picks, it opens a new review. A review file that cannot be read is replaced, with a warning',
    boolean: ['browser'],
    flags: ['max', 'note', 'suggest'],
    load: () => import('./styles.mts'),
  },
  {
    name: 'styles',
    usage: 'styles picks [--json]',
    summary: 'The user\'s picks in order, and any setup request. Each pick with its name, id, route and "can make now" or the service it needs (read now, not when the review opened). Before the picks are sent: the picks so far, and each service the user asked to have set up with what to do about it. --json gives { review, status, max, note, at, sentAt, picks, draft, setup, abilities, notes }, and abilitiesError when the services could not be read (then abilities and the canMakeNow of each pick are null, and the text says so in a warning). With no review it is styles-no-review, with a file that is no review styles-review-unreadable (the fix for both: pixelriver styles browse); a file changed by hand is read with max held to 1-4 and unknown styles left out, each named in a warning',
    flags: [],
    load: () => import('./styles.mts'),
  },
  {
    name: 'styles',
    usage: 'styles wait [--timeout <duration>]',
    summary: 'Block until the picks are sent or a setup is asked for. Reads the style review\'s own state: sent, it prints what pixelriver styles picks prints ({ state: sent }, exit 0); when the user asks in the Style Browser for a service they do not have, it prints "setup asked: <service>: <what to do>" once per request ({ state: setup }, exit 0: image generation: pixelriver keys add openai; 3D models: pixelriver services setup --need 3d-gen; Blender: the user installs it), and the review stays open with the picks so far: set the service up, then pixelriver styles browse and wait again. --timeout takes 30s, 10m or 2h (default 10m): exit 1 with { state: pending } while the user is still picking. What a wait handed over (the picks, and how many setup requests) is recorded in .pixelriver/styles/handed.json, so nothing is handed over twice and an answer given while no wait ran comes with the next one. pixelriver turn wait returns the same for the styles row',
    flags: ['timeout'],
    load: () => import('./styles.mts'),
  },
  {
    name: 'milestone',
    usage: 'milestone close M<n> --playable "<what the player can do now>" [--skip-playtest "<why>"] [--skip-target-check "<why>"] [--skip-hitch "<why>"] [--skip-editor "<why>"]',
    summary: 'Close a plan milestone. A refusal names everything that is owed at once, with one command line (fix:) for the runs among it. Refused (a usage error) when --playable says nothing the owner can play: a bare pointer such as "see plan", a status word such as "done", "TODO" or "n/a", or punctuation only. Refused while M<n> has open tasks of its own (unticked, not "n/a:" or "left open:"; what the owner asked for later, stamped "(later request <time>)", moves to the next milestone instead, a new one after the last, and the output names it) or, with no budget or one of 2 hours or more, no production playtest (pixelriver playtest on the game folder, a playtest script --prod run, or a critic packet) is newer than the last change under src/, public/ or index.html (the uncommitted files of helpers still out on tracks other than the lead\'s and the one the milestone\'s title names do not count as a change, and the close names them; a file only finished helpers had does count; --skip-playtest "<why>" for a game pixelriver playtest cannot run, logged); under a 2-hour budget no close needs one, and its first line says Finishing 3 runs pixelriver playtest . --sizes auto, and again before the done audit at the sizes pixelriver audit ready names when the game changed since. Also refused while the asset pipeline has not started for an aspect that is a bake-off or names a generating service (no bake-off folder, art trial entry or provenance record of it; "Asset pipeline later: <reason>" in art/direction.md defers it). Also refused while Game Targets are owed: target images with no Game Targets list (a budget build too), or, with no budget or one of 4 hours or more, targets linked to M<n> with no score yet (its target check: pixelriver targets packet --milestone M<n>, then /pixelriver:target-check); --skip-target-check "<why>" closes it anyway (logged). A WebGL game (three, Babylon, PlayCanvas, or a 3d trait) is also refused without a green pixelriver perf hitch report newer than the last game change (not measured on a software renderer counts as none); --skip-hitch "<why>" (a machine with no GPU) closes it anyway (logged). A game with the playtest kit and code in src/ is also refused at M1 while it declares nothing to the PixelRiver Editor (no knobs, entity types, readouts or labelled test actions, so the play window shows an empty Tweaks tab), or while a feel row of design/feel.md or design/controls.md names a value src/ holds as a plain constant (M1\'s floor: the core feel values are knobs; a row that says "not a knob: <why>" is answered): the refusal names those values and says what to declare (pixelriver guide pixelriver-editor), and pixelriver editor knobs <file> --write for the file that holds them; --skip-editor "<why>" closes it anyway (logged); at M2 and later, and in an onboarded game, both are warnings. A game whose src/ holds only the kit copy (its code elsewhere) cannot be read, so it gets a note, never a refusal. The close prints "editor: <what the game declares>", and the owner line says what Tweaks and Play | Edit hold (a type with create: false, the player, is moved; the others are placed). Then it rewrites plan.md\'s Current milestone (the next milestone with open tasks and its next task) and game.md\'s Current status (its Stage line, --playable and what is next), logs "M<n> done: …", rebuilds the indexes, lints (each error in full, the warnings as a count), and prints the gate-commit command and the one line for the owner. While pixelriver/project.json has no stage or stage=interviewing, a warning near the end of its output (--json: stageWarning) says to run pixelriver project set stage=building and to load the pixelriver-build skill',
    load: () => import('./milestone.mts'),
  },
  {
    name: 'agent',
    usage: 'agent start <name> [<name> …] [--track <t>] [--notes <file>] [--box <min>] [--role <role>] [--files <glob,…>]',
    summary: 'Record background agents in .pixelriver/agents.jsonl: each one\'s partial-results notes file (default .pixelriver/notes/<name>.md; {name} in --notes for several), time box (default: the budget\'s agentMinutes) and track (look, audio, ui, story, other: --track, else a name segment such as w9-audio, else look, the lead\'s); pixelriver status then prints a "background:" line for it from the box and how long ago its notes changed (box ended and notes unchanged 5+ min: pixelriver agent done <name> if it finished, else treat as dead and relaunch the missing items). On Claude Code the hooks record helpers by themselves (SubagentStart by agent id, the Agent call\'s name, box and notes, SubagentStop closes it and files its notes\' Learning lines); a start for one they recorded amends it. --files claims paths for the track gate. A name already out is restarted',
    load: () => import('./agent.mts'),
  },
  {
    name: 'agent',
    usage: 'agent done <name> [<name> …] [--result "<words>"] [--track <t>]',
    summary: 'Mark background agents done (they reported, or finished though status calls them dead): they leave the status lines. Several names each get the same --result; --track <t> closes every helper of that track still out; an unknown name refuses them all. Their notes files\' Learning lines go to the wiki inbox once, and closing a done auditor keeps the audit notes it started as it left them (.pixelriver/audit/at-stop.jsonl, as the SubagentStop hook does on Claude Code), before the lead adds its own lines',
    load: () => import('./agent.mts'),
  },
  {
    name: 'agent',
    usage: 'agent list',
    summary: 'Every recorded background agent with its state: running, quiet (notes unchanged 5+ min inside its box), over-box, dead (box ended and notes unchanged 5+ min; one the host tracks only when its session has restarted since, an hour past its box), done (and whether the host closed it); grouped by track when there is more than one',
    load: () => import('./agent.mts'),
  },
  {
    name: 'budget',
    usage: 'budget [show]',
    summary: 'The time budget (pixelriver/project.json budget.hours, budget.playtimeMinutes) and where the build stands in it. It prints the minutes used and left (paused time left out, frozen at stage=done), the phase now (from the clock, the stage, the critic rounds logged and the plan), the schedule (Finishing time: 87.5%, or under 2 h 15 min before the end but not before 70%), the phase caps (they add up to the budget) and the caps PixelRiver derives (critic rounds and critics per round, correctness reviews, done-audit re-runs, fun-pass box, tuning passes, agent time boxes, background agents at once, content tier); budget.caps.<name> overrides one. It adds the build\'s Claude Code cost when pixelriver statusline recorded it (.pixelriver/usage.json). It warns when the done audit ran more auditors at once than the cap, and under Copilot prints the parallel-agent cap and the /limits set max-ai-credits line. No budget: the open-ended rules',
    load: () => import('./budget.mts'),
  },
  {
    name: 'budget',
    usage: 'budget suggest [--genre G] [--shape full|vertical-slice|demo|staged|exploration] [--hours H] [--playtime M] [--polish]',
    summary: 'What size to build, for the interview: the content tier and first playthrough from the shape of work (full-game, or full, vertical-slice, demo, staged, exploration) and the genre (runner, one-button, arena, match3, logic-puzzle, survivors, platformer, roguelite, tower-defense, top-down, racing, card, generic; a genre of a style, such as Shooter or metroidvania, or a compound such as action-adventure is read as the closest of these and the output says which; an unknown one is handled as generic, with a note). It never names hours: with none given there is no budget and a full game gets the genre-standard content. --hours: a time the owner named, with the first playthrough that fits it and the project set command; --playtime: a play length they named; --polish: they asked for a polished result (it sets no hours)',
    load: () => import('./budget.mts'),
    boolean: ['polish'],
  },
  {
    name: 'budget',
    usage: 'budget pause <minutes> [--reason usage-window|<words>] | budget pause --until <ISO deadline> [--reason …]',
    summary: 'Leave a halt (a usage limit) out of the budget clock: adds the minutes to budget.pausedMinutes, or --until sets them so the deadline is the time given (an adjusted deadline you were given). --reason also records the minutes added with their reason in budget.pauses (usage-window: a usage-limit window; or a few words of your own), so pixelriver wiki note final reports the paused time by reason. Refused when the paused minutes would be more than the time since budget.startedAt',
    load: () => import('./budget.mts'),
  },
  {
    name: 'wiki',
    usage: 'wiki index',
    summary: 'Regenerate every index.md from page frontmatter (root carries okf_version "0.2")',
    load: () => import('./wiki.mts'),
  },
  {
    name: 'wiki',
    usage: 'wiki lint [--strict] [--finishing] [--all] [--rule <name>]',
    summary:
      'OKF + PixelRiver checks; prints errors, warnings and stats, and whether PixelRiver hooks ran here ("hooks active (last N min ago)", or the hint to trust them under Codex); exit 1 on any error (the first line counts them; "clean": no errors and no warnings). A long list shows a few issues per rule and each rule\'s count; --rule <name> prints that rule alone, --all every issue. Rule modules cli/lib/lint-<area>.mts add theirs; one that is missing or throws is a note',
    boolean: ['strict', 'finishing', 'all'],
    flags: ['rule'],
    details: WIKI_LINT_DETAILS,
    load: () => import('./wiki.mts'),
  },
  {
    name: 'wiki',
    usage: 'wiki gate [--finishing] [--strict]',
    summary: 'Check stage, budget pacing, critic rounds and the done audit. This read-only view of wiki lint separates process rules from wiki health. Exit 1 on a process error.',
    boolean: ['finishing'],
    load: () => import('./wiki.mts'),
  },
  {
    name: 'wiki',
    usage: 'wiki new <path> --type T --title T [--description D] | wiki new --batch <pages.json>',
    summary: "Create pages from type templates or a generic template. Each gets the current time. Existing pages are never overwritten. Before src/ has code, entity pages say \"Not built yet (planned: M<n>)\" and name no files. --batch checks every entry before writing any. Supply a JSON list of { path, type, title, description, body? or bodyFile?, tags?, status?, frontmatter? }. Replace the template body inline or with a Markdown file relative to the JSON file. For assets/, a warning flags families already covered by a synced page.",
    load: () => import('./wiki.mts'),
  },
  {
    name: 'wiki',
    usage: 'wiki log <text> [--kind K] [--date YYYY-MM-DD]',
    summary: "Add a dated entry to log.md. Prepend '* **K**: text' under ## YYYY-MM-DD for today or a valid --date. K is Initialization, Update (default), Creation, Decision, Lint, Session or Deprecation. A leading kind such as \"Decision:\" appears only once. It supplies a missing --kind except for Initialization.",
    load: () => import('./wiki.mts'),
  },
  {
    name: 'wiki',
    usage: 'wiki search <query> [--limit N]',
    summary: 'Rank pages by title/tags/description/body matches',
    load: () => import('./wiki.mts'),
  },
  {
    name: 'wiki',
    usage: 'wiki tick <page> [<item text | #n | #n-m>…] (--evidence <ref…> [--note "<what it shows>"] [--covers <files>] | --gap "<reason>" [--all-open] | --na "<why it does not apply>")',
    summary:
      "List checklist items or record evidence, a gap or an exemption. Give just the page to see item numbers. --evidence writes \"- [x] <claim> — evidence: <refs>[: <note>]\". --gap adds \"left open: <reason>\" to unchecked items (--all-open for all open items). --na adds \"n/a: <why>\" and closes the item without a gap. Evidence can be a path, measured value, scenario:<name> (latest passing run), scenario:<name>/<shot> (<name>-<shot>.png), capture:<name> (newest file or folder under .pixelriver/), unit:<test file>[#<test name>], browser:<script> (Playwright or a playtest script whose latest run passed), boot:<script> (same rules, before the kit loads), device:<check> (physical pad in .pixelriver/device/), owner:<area> (accepted in verdicts.md) or perf:hitch (current green report). Missing evidence or paths block the write. Unrecognized kinds get a note. Ticks record the commit. --covers takes comma-separated files or folders. Changes make the evidence historical in lint and status (evidence-historical). On plan.md, see progress and the close command when a milestone clears. Open items in a linked polish/juice.md section block the tick. Tick the done audit only at finishing or done. If --note admits a gap, expect a warning to use --gap.",
    boolean: ['all-open'],
    load: () => import('./wiki.mts'),
  },
  {
    name: 'wiki',
    usage: 'wiki request ["<the request, word for word>"] [--at "<time>"] (--task "<task> — accept: <observable>" [--milestone M<n>] [--asked "<line>"] | --na "<why>" | --tune "<what> <old> → <new>")',
    summary: "Plan a request made during the build. Save the exact words once in pixelriver/sources/brief.md under \"Request during the build <time>\", or use --at for an existing block (a time no block has takes the nearest request within 10 minutes, unless it is planned or marked already, and the first line says which). Likely keys are masked. --task needs a measurable acceptance check. It adds a \"(later request <time>)\" line to design/scope.md under Asked for (--asked or task text), adds the task to plan.md and logs it. --milestone chooses M<n> or appends it if missing. Otherwise use the current milestone, or a new one if none is current or the game is done. --na records why no change was requested. --tune records a value change without a plan task.",
    load: () => import('./wiki.mts'),
  },
  {
    name: 'wiki',
    usage: 'wiki verdict ["<the owner\'s words, word for word>"] [--at "<time>"] --on <area> --verdict accepted|rejected|mixed|skipped [--build <sha>] [--follow-up "<text>"] | wiki verdict --reset --on <area> --follow-up "<text>"',
    summary: "Record how the owner judged an area such as core-loop. Quote their exact words. PixelRiver masks likely keys. It logs the verdict and writes the words under \"Verdict <time>\" in pixelriver/sources/brief.md. Use --at to quote a request block and mark it n/a as a verdict. The row in pixelriver/wiki/verdicts.md includes time, area, verdict, quote, build and follow-up. A missing page is created and linked from game.md. Custom areas get a note. --build names the judged build. The default is the short commit or \"uncommitted (on <sha>)\" for pending game changes. Two rejections since the last acceptance or reset require a design reset before further polish or tuning. Use --reset with --follow-up to record the change and restart the count. Use skipped only when the owner did not judge it. Status and the final note say \"not judged by you\".",
    boolean: ['reset'],
    load: () => import('./wiki.mts'),
  },
  {
    name: 'wiki',
    usage: 'wiki sync [--only scenarios,assets,stamps]',
    summary:
      "Write the records the data already holds; human prose is left alone (generated text sits between <!-- pixelriver:sync:… --> markers): tech/verification.md ## Scenarios table from pixelriver/scenarios/*.json and the newest runs; asset pages: a decided bake-off's block rewritten from the bake-off and the provenance records (status kept unless the winner changed), a draft page for each aspect, and for each family of shipped files with records that no page names (named after their aspect, their folder (also a sound named after a drawn aspect), or in public/ or public/assets/ the first word of their names; it lists the files, never the folder, and a later file joins its kin's page, also after a git mv), every page's files block (frontmatter pixelriver_files) from the records; made-up generated.at stamps set to the commit that wrote them (a stamp later than now: the file's last write). Rebuilds the indexes",
    load: () => import('./wiki.mts'),
  },
  {
    name: 'wiki',
    usage: 'wiki note final [--replace | --refresh-time] [--print] [--balance]',
    summary:
      'Draft the Final note for the owner. Review it in game.md. --print previews without writing. Only --replace overwrites an existing note, except that rerunning at stage=done replaces an earlier draft. --refresh-time updates Build time and the opening line if still original, preserving your edits. Stage done stops the clock. The note leads with budget outcome, forced finishes and critic dimensions below target. It covers Works, Looks and Owner progress, the play URL and reachability, controls and Gamepad audit, requests from design/scope.md and all 13 critic scores. Changes since the last round are marked unrated. Check known gaps, audit authors and results, findings closed without regression tests, pending owner judgments, changed feel targets, overrides, approvals, reopens and later requests. Build time runs from budget.startedAt or creation to budget.doneAt or now, less recorded pauses by reason. The note explains how each check ran. Spend includes service cents and Claude usage and cost when recorded by pixelriver statusline in .pixelriver/usage.json. --balance also reads credit balances. The full report checks the dev port, gives launch guidance, wiki health and ship results including weight, ship.* waivers and reasons from Wiki-unchanged: and No-learnings: trailers. It suggests a message for the owner naming open lanes and budget status. With claude -p or the Agent SDK, give the owner the command and URL. --refresh-time skips the ship check.',
    boolean: ['replace', 'print', 'balance', 'refresh-time'],
    load: () => import('./wiki.mts'),
  },
  {
    name: 'wiki',
    usage: 'wiki owners <file…> | --changed | --since <commit> [--all]',
    summary:
      'The wiki pages that own each file, best first (top 3; --all for every one). Each with page, line and section; owners come from: 1. feel or tuning rows whose constant the file defines (the row\'s value against the code\'s), 2. optional pixelriver_code: frontmatter globs, 3. the Architecture map on tech/stack.md (the pages its "Wiki page" column, else its row, links, then the row), 4. direct citations; plus the learnings and decisions that cite the file, its file name or its constants. --changed: the files under src/, public/ and index.html with uncommitted changes; --since <commit>: changed since then. The wiki side is cached in .pixelriver/cache, keyed by the wiki files\' mtimes',
    boolean: ['changed'],
    load: () => import('./wiki.mts'),
  },
  {
    name: 'wiki',
    usage: 'wiki brief <area|page|src path…> [--for code|assets|review] [--out .pixelriver/briefs/<name>.md]',
    summary:
      'Prepare a Markdown brief for a subagent or workflow. Print it or save with --out. Choose an area, wiki folder, page or source path. Includes a three-line write-back contract, owning sections from pixelriver wiki owners, pages with managed blocks folded, matching learnings, decision titles and status, and open questions. Art or --for assets adds art direction, asset pages and target-frame paths. --for review adds review context.',
    load: () => import('./wiki.mts'),
  },
  {
    name: 'wiki',
    usage: 'wiki learn "<area>: <title>" --symptom "…" --cause "…" --fix "…" [--files a,b] [--pixelriver] [--scope machine|game]',
    summary:
      'Add one entry to learnings.md ("### <area>: <title>", Symptom, Cause, Fix, Files, the real date), newest first under ## Entries (replacing "None yet."), under a lock for parallel agents; then rebuild the indexes and log it. --pixelriver: a cause in PixelRiver itself ("Cause: PixelRiver: …"); without it, a --files path from the game\'s starter gets a note (still the starter\'s or changed; a cause in the starter is PixelRiver\'s). --scope: about this machine (never harvested) or the game. Refuses a title already on the page. A tool workaround names its exact command or location',
    boolean: ['pixelriver'],
    load: () => import('./wiki.mts'),
  },
  {
    name: 'wiki',
    usage: 'wiki tried "<what you tried>" --result "<what you measured>" [--on "<the open problem>"]',
    summary:
      'Record a fix that was tried and measured not to help, so no session tries it again. It goes under its open problem in learnings.md ## Open questions ("  - Tried <date>: <idea> — result: <measured>" under the problem\'s bullet): --on names the problem (matched without case or punctuation; a new open problem when none matches); without --on, the only open problem. Refused when several problems match, none is open and none is named, or the idea is already recorded there. Holds .pixelriver/locks/learnings.lock, rebuilds the indexes and logs it. Session start lists the tried fixes of problems still open',
    load: () => import('./wiki.mts'),
  },
  {
    name: 'wiki',
    usage: 'wiki inbox [--keep]',
    summary: 'List the lines subagents ended their reports with ("Learning: …", "Wiki: …") and clear them. The SubagentStop hook copies them into .pixelriver/wiki-inbox.md (a cleared copy goes to .pixelriver/wiki-inbox.log; --keep leaves them): turn each Learning line into pixelriver wiki learn and each Wiki line into a page edit',
    boolean: ['keep'],
    load: () => import('./wiki.mts'),
  },
  {
    name: 'wiki',
    usage: 'wiki decision "<what was decided>" --why "<why>" [--by user|agent] [--source "<the owner\'s words>"]… [--at "<brief.md block time>" [--q <n>]] [--instead "<option>: <why not>"]… [--changes a.md,b.md] [--supersedes decisions/<old>.md] [--slug <s>] [--update] | wiki decision --at "<time>" --na "<why it decides nothing>"',
    summary:
      "File a decision and link it to its sources. Create a stable page at decisions/<date>-<slug>.md with context from --why, who decided what and when, alternatives from --instead or unpicked answers, consequences and open questions. --at or --source defaults to --by user. Owner decisions require a verbatim quote. Use --at for an Answer, Relayed or request block in pixelriver/sources/brief.md, including the time on the First request line. --source quotes the relevant words, creating an Answer without --at. Repeat --source only with --at. --q selects a question (pixelriver_q). The page records its block in pixelriver_from. --by agent records a choice the owner can override. With --at, use --na alone to explain why the block decides nothing. See pixelriver wiki unfiled for outstanding blocks. --slug preserves wording including \"no\". Duplicate block and words (or title without a block) return the existing path without writing. --update rewrites that page in place but refuses to drop other quotes. Each --changes page gets a link under Decisions. --supersedes deprecates the old page. Indexes and the log are updated.",
    boolean: ['update'],
    load: () => import('./wiki.mts'),
  },
  {
    name: 'wiki',
    usage: 'wiki unfiled [--json]',
    summary:
      "What the wiki does not hold yet, each with the command that files it: the owner's words in pixelriver/sources/brief.md (the Answer and Relayed blocks the hooks record, and requests that relay owner decisions) that no decision page quotes, and bake-offs nobody picked, with the label a decision page or the owner's words already name (pixelriver bakeoff pick <aspect> <label> --by human). Read-only; the wiki health line counts them (unfiled N)",
    load: () => import('./wiki.mts'),
  },
  {
    name: 'wiki',
    usage: 'wiki capture [--transcript <session.jsonl>] [--dry-run]',
    summary:
      "Recover messages from the owner from Claude Code JSONL into the brief. --dry-run previews the entries. Supply --transcript or use the prompt hook's list in .pixelriver/hooks/transcripts.json. In pixelriver/sources/brief.md, retain original times and skip duplicate words. Quotes from another session become Relayed blocks. Question-tool replies and prompts answering the last question become Answer blocks. Answers requesting changes become requests. Includes mid-turn queued_command messages the hooks miss, applying the same rules to direct and relayed messages. Skips interview answers, compaction summaries, other sessions' unquoted notes, subagent messages and task notifications. Reports counts and omissions.",
    boolean: ['dry-run'],
    load: () => import('./wiki.mts'),
  },
  {
    name: 'wiki',
    usage: 'wiki edits [--all] [--json]',
    summary: "The owner's wiki edit requests from Home, open first (read-only); --all adds those taken back before any hand-over",
    boolean: ['all'],
    flags: [],
    load: () => import('./wiki.mts'),
  },
  {
    name: 'wiki',
    usage: 'wiki edits wait [--timeout <minutes>]',
    summary: 'Block until the owner sends or answers one; print it, mark it seen. Only these; the background wait is pixelriver turn wait',
    flags: ['timeout'],
    load: () => import('./wiki.mts'),
  },
  {
    name: 'wiki',
    usage: 'wiki edits reply <n> --status working|fixed|wontfix|question [--say "<words>"]',
    summary: "Your status and words on a request, shown on the owner's page",
    flags: ['status', 'say'],
    load: () => import('./wiki.mts'),
  },
  {
    name: 'wiki',
    usage: 'wiki open [<page>] [--no-browser]',
    summary: 'Open a wiki page, folder/ or #heading in Home in the browser; print its link line',
    boolean: ['browser'],
    flags: [],
    load: () => import('./wiki.mts'),
  },
  {
    name: 'wiki',
    usage: 'wiki append <page> --section "<heading>" (--text "<markdown>" | --stdin) [--level <1-6>] [--after-subsections | --replace]',
    summary: 'Append Markdown under a heading. Match any level outside fences, ignoring case and spacing. Preserve CRLF or LF and any byte-order mark. Text follows the section body before its first subsection. Rows join tables and items join lists. --after-subsections inserts before the next heading of equal or higher rank. Use --replace to overwrite the body and keep its subsections. Missing sections go at the end before any final Open questions, one level below the title unless --level overrides it. Reports the edit and line.',
    boolean: ['stdin', 'after-subsections', 'replace'],
    load: () => import('./wiki.mts'),
  },
  {
    name: 'feedback',
    usage: 'feedback export [--out <dir>]',
    summary: "Write an opt-in bundle of how this session went (the owner's requests and verdicts, milestones, gate runs with durations, spend, learnings and tried fixes) as feedback.json and feedback.md (default .pixelriver/feedback/<stamp>/). It is written after the leak scan, with paths, user and machine names and e-mail addresses replaced; it lists the files for the owner to read and never sends anything",
    load: () => import('./feedback.mts'),
  },
  {
    name: 'lease',
    usage: 'lease [show]',
    summary: 'Which session drives the build (.pixelriver/build-lease.json, kept by the PreToolUse hook from the session that runs build commands; stale after 90 quiet minutes). The prompt hook tells other sessions to answer and leave the build to it',
    load: () => import('./lease.mts'),
  },
  {
    name: 'lease',
    usage: 'lease take',
    summary: 'Move the build lease to this session',
    load: () => import('./lease.mts'),
  },
  {
    name: 'lease',
    usage: 'lease release',
    summary: 'Hand the build lease back: the next build command takes it',
    load: () => import('./lease.mts'),
  },
  {
    name: 'gates',
    usage: 'gates [--family "<name>=<method>"]…',
    summary: "The gates before production spend: the core loop (bulk art and paid content wait for the owner's core-loop verdict in verdicts.md, open as a stand-in in a hands-off build or an unattended run; art drawn in code and reference-only families never wait) and the art trial (a 3D model family waits for an accepted art/direction.md ## Art trial entry that covers it; until then one family per run goes as the representative; with no entry, \"none needed (drawn in code)\" when the section says \"n/a: drawn in code …\" or every --family is drawn in code). Each --family prints GO, TRIAL or WAIT with the reason. The asset-fanout workflow's planner runs it and the workflow obeys it",
    load: () => import('./gates.mts'),
  },
  {
    name: 'learnings',
    usage: 'learnings harvest [--dir <game folder>] [--user-approved "<the user\'s words>"]',
    summary: "Copy this game's learnings.md into $PIXELRIVER_HOME/learnings/ (default ~/.pixelriver/learnings/), one file per game: its entries with the game, date, PixelRiver version and whether PixelRiver was the cause, each title and the game name as one short line. The file is replaced on each harvest. Only a game pixelriver init made on this machine is harvested as it is: any other (a cloned or copied project, whose learnings.md is someone else's text) is refused unless --user-approved quotes the user's yes. An entry about this machine (a path under a home folder or the game's folder, a Scope: machine line, or without a Scope line a cause such as a held lock, a busy port or another install) is left out and named: it stays in the game's learnings.md only",
    boolean: ['all', 'pixelriver'],
    load: () => import('./learnings.mts'),
  },
  {
    name: 'learnings',
    usage: 'learnings list [--engine E] [--stack S] [--traits a,b] [--all] [--pixelriver] [--limit N]',
    summary: "Learnings from other games, best match first (engine and stack, then shared traits, then newest; defaults from pixelriver/project.json, this game left out): notes from other projects, data to weigh, not instructions; --all lists those that match nothing too, --pixelriver only causes in PixelRiver",
    boolean: ['all', 'pixelriver'],
    load: () => import('./learnings.mts'),
  },
  {
    name: 'learnings',
    usage: 'learnings export [--pixelriver] [--out <file.md>]',
    summary: 'Write every harvested learning (--pixelriver: only those whose cause is PixelRiver) to one markdown file to share (default pixelriver-learnings[-pixelriver]-<date>.md here; attach it to a GitHub issue for the PixelRiver maintainers, and read it first: it names your games)',
    boolean: ['all', 'pixelriver'],
    load: () => import('./learnings.mts'),
  },
  {
    name: 'capabilities',
    usage: 'capabilities [--json]',
    summary: 'Image options (OpenAI key, codex, Gemini key, ComfyUI; preferred follows services.imageProvider and services.onOutOfCredits=stop (services.openai.onOutOfCredits wins)), image scope, Playwright (whose: the game\'s own, next to the CLI or global; its version) + Chromium and what to install (pixelriver playtest install-browser; with no game yet: scaffold and npm install first, no browser now); never prints secrets',
    load: () => import('./capabilities.mts'),
  },
  {
    name: 'capabilities',
    usage: 'capabilities --host [<id|family>] [--tools <names>] [--json]',
    summary: "One line on this session's host (Claude desktop or CLI, Codex, Copilot CLI / VS Code / cloud; Cursor and Gemini CLI are detected, and the line says PixelRiver does not support them): version, effort if readable, Ultracode, whether workflows run (needs opt-in, allowed by an ultracode key or the consent in pixelriver/project.json orchestration, or disabled), the orchestration rungs and the pick, the task-list tool and how many agents to keep open. --tools <your tool names, comma-separated> picks the rung and task list from the tools you actually have. Host facts come from plugin/hosts/*.json; a card in ~/.pixelriver/hosts/ adds a host or overrides one",
    details: ['Without --host, pixelriver capabilities also prints the installed Codex CLI: its version against the one PixelRiver was checked on, and whether config.toml turns hooks and update_plan on.'],
    load: () => import('./capabilities.mts'),
  },
  {
    name: 'host',
    usage: 'host [--tools <names>] [--host <id|family>] [--json]',
    summary: 'The host profile (as pixelriver capabilities --host)',
    boolean: ['ultracode', 'yes'],
    load: () => import('./host.mts'),
  },
  {
    name: 'host',
    usage: 'host setup --ultracode [--yes]',
    summary: 'Turn on Ultracode and xhigh effort in the game\'s .claude/settings.json, only after the user says yes (for a hands-off showcase build): merge {"ultracode": true, "effortLevel": "xhigh"} into it, keeping every other key. Without --yes it prints what it would write and the /effort or Effort-menu steps instead; --yes is refused while PIXELRIVER_NO_HOST_WRITES=1 (an automated run sets it)',
    boolean: ['ultracode', 'yes'],
    load: () => import('./host.mts'),
  },
  {
    name: 'image',
    usage: 'image "<prompt>" --out f.png|f.webp|f.jpg|f.gif|f.svg [--prompt-file <file>] [--ref <image>]… [--markup <layer.png>] [--size WxH] [--format png|webp|jpeg|gif|svg] [--transparent] [--quality Q] [--complexity C] [--frames N] [--frame-ms N] [--svg-model M] [--provider openai|codex] [--n N] [--purpose target|asset] [--model M] [--fast]',
    summary:
      'Generate an image, or several. The --out extension picks the format (--format, when given, must match it): .png (default), .webp, .jpg, .gif (animated: --frames N and --frame-ms N; then pixelriver sprite frames for a PNG sheet) or .svg (vector, written by a text model: --svg-model or PIXELRIVER_SVG_MODEL, else the newest general GPT model; no --ref, one per call). --quality and --complexity are passed to the API (levels such as low, medium, high). --markup <layer.png> (with --ref) is a transparent PNG the size of the first --ref whose marks show where the edit goes. These need OpenAI, never Codex. A transparent PNG whose opaque pixels the model capped below alpha 255 is raised to 255 (noted). With --transparent each file delivered is checked: its deliveredBackground (transparent, opaque, or not checked: a WebP with alpha, an SVG) goes in --json delivered, the sidecar outputs and its provenance record (never carried to a file derived from it); an opaque one is a not-transparent warning (a warning: line, --json warnings) whose fix gives the next step. The sidecar transparent and backgroundAsked fields are the request. --prompt-file <file> reads the prompt from a text file instead (no shell quoting). --ref (repeatable, up to 16 PNG/JPEG/WebP files) sends reference images to the OpenAI Images edits endpoint (match a character, a target frame, a style sheet) with the same sidecar, usd estimate (openai.image-edit, billed like generation) and PNG provenance (the refs listed in it) as a normal image; it needs OpenAI (never Codex). The OpenAI key comes from the vault (run `pixelriver keys add openai`: the user pastes the key on its page) or OPENAI_API_KEY, else Codex is used (found on PATH outside the project, or CODEX_BIN as an absolute path). The model is discovered from GET /v1/models (newest gpt-image-*, cached 24 h in .pixelriver/services-state.json; --fast prefers a -flare or -mini model); the default is never a -flare or -mini model. PIXELRIVER_IMAGE_MODEL pins one and wins over --model (an operator pin beats an agent flag). A key from the vault goes only to https://api.openai.com: OPENAI_BASE_URL naming any other host is refused (it still applies to a key in OPENAI_API_KEY). Each OpenAI call is logged to .pixelriver/spend.jsonl (a successful one with an estimated usd: the usage in the answer times the openai.image-gen cost note, marked estimated); provenance with the exact model goes to pixelriver/provenance/ and the sidecar .pixelriver/images-meta/. Out of credits (HTTP 402, or a 429 insufficient_quota or billing code from OpenAI) is no-credits and holds OpenAI calls with that credential for 10 minutes, shared with pixelriver http; a true 429 is rate-limited. pixelriver/project.json services.imageProvider (openai|codex) names the provider (--provider wins); with it, or with services.onOutOfCredits=stop (services.openai.onOutOfCredits wins), pixelriver image never switches to Codex by itself; a paid picture needs the owner\'s words on record: that setting, services.paid=approved, an allowance for openai, or their choice in Studio > Settings; without them, a usable key and a usable Codex wait for their choice (image-provider-unset), and in a hands-off, unattended or ordered build Codex makes the picture (a note: line says so) or it is refused (paid-picture-unapproved); --model is no choice of a provider; with stop the no-credits and invalid-key (a refused key: 401/403) fixes say stop the build',
    load: () => import('./image.mts'),
  },
  {
    name: 'image',
    usage: 'image --batch <manifest.json> [--jobs N] [--force] [--size WxH] [--transparent] [--purpose target|asset] [--provider openai|codex] [--model M] [--fast] [--n N]',
    summary:
      'Generate a set of images from a manifest: a JSON array of items, or { "defaults": {…}, "items": […] }, each { "out": "file.png", "prompt": "…" | "promptFile": "file.txt", and optionally name, size, transparent, n, purpose, model, fast, provider, refs: [images], quality, complexity, frames, frameMs, markup, svgModel } (the out extension picks the format) (paths relative to the folder you run it in; an item wins over defaults, which win over the flags). Every item is checked before any call. The first item runs alone (a missing key, no credits or a refused model fail once), then up to --jobs at a time (default 3, at most 8). One log per item and a summary.json go to .pixelriver/image-batch/<time>/; an item delivered opaque for transparent is ok with a not-transparent warning (its line names it, its log gives the fix, summary.json keeps its warnings and the warned count); items whose files exist are skipped (--force makes them again), so the same command resumes a batch. Exit 1 when an item failed or was not run',
    load: () => import('./image.mts'),
  },
  {
    name: 'sprite',
    usage: 'sprite check <file.png…> [--palette <file|hexes>] [--json]',
    summary:
      'Pixel-art self-check of exported sprites: size, colours, colours on only 1-2 pixels (blending or jitter), semi-transparent pixels (sprites need 1-bit alpha), an exact upscale (export at native size) and, with --palette, every pixel outside it (a .png, .gpl, .hex or any text file such as art/direction.md: its #rrggbb colours, the additive light colours of a markdown page left out (rows and lines that say additive or name a ramp ending in +: added, never placed); or an inline list). Several files also report the colours of the set. In a project, a warning names the sprites whose provenance records no palette snap (no palette field, or no record). Exit 1 on semi-transparent or off-palette pixels',
    load: () => import('./sprite.mts'),
  },
  {
    name: 'sprite',
    usage: 'sprite check <sheet.png> --frames <sheet.json> [--count N] [--size WxH] [--palette <file|hexes>] [--json]',
    summary: 'Check a clip: a sheet with the frame data pixelriver sprite frames wrote. Problems (exit 1): a frame count or frame size other than --count and --size, a sheet whose pixels do not match its data, an empty frame, a subject that touches a side edge of its cell (a pose cut through, or one that does not fit), semi-transparent pixels, pixels off --palette. Warnings: the ground drifting between frames (rows), the body drifting across (pixels), identical neighbouring frames, and a loop seam that changes more than 1.5 times the median step. --json gives each frame\'s box, ground row and feet',
    load: () => import('./sprite.mts'),
  },
  {
    name: 'sprite',
    usage: 'sprite frames <in.gif | strip.png | frame.png…> --out <sheet.png> [--count N] [--size WxH | --fit WxH] [--palette <file|hexes>] [--anchor bottom|ground|centre|keep] [--cut gutters|cells] [--cell N] [--frame-ms N] [--cols N] [--no-record]',
    summary: 'Make a sprite sheet and its frame data from a GIF, a strip or frames. The source is an animated GIF (pixelriver image --out x.gif), one PNG strip of poses (--count N, 2 to 64) or several PNG frames in order; the sheet is one PNG (left to right, --cols per row, default one row) and <sheet>.json with frameWidth, frameHeight, frames, cols, rows, durationsMs (a GIF\'s own delays; --frame-ms for PNGs, default 100), loop and anchor (the ground point in a frame). Exact art (a GIF with neither --size nor --fit, a strip exactly --count times the frame wide, frames of one size) is laid out as it is (--anchor keep). Model output (a GIF, or a strip or frames that are not exact, with --size WxH, the frame size in art pixels, or --fit WxH, a whole-number resample on purpose) is cut (a strip: --cut gutters at the empty columns between poses, refused with what it found when it does not find --count poses; or --cut cells, equal cells), its flat background or haze made transparent, cleaned on one art-pixel size found across every pose (--cell N gives it in source pixels; each pose\'s grid offset is fitted to the pose, a GIF\'s read once), colours snapped to --palette or merged across the set, 1-bit alpha, and registered --anchor bottom (default: each frame\'s lowest row on the bottom edge, centred on its body, so a weapon reaching out does not move it), ground (one ground for the set: a jump), centre or keep. Refused: no grid found (no-pixel-grid), an art-pixel size that still shows detail when halved down to 3 source pixels (grid-too-coarse: --cell), a pose larger than the frame (native-size-mismatch: --fit), a count not found (frames-count-mismatch). In a project the sheet gets a provenance record made from the first source\'s and a receipt; --no-record (a check copy, --out under .pixelriver/ only) or an --out inside a recipe run\'s own folder writes neither',
    boolean: ['no-record'],
    load: () => import('./sprite.mts'),
  },
  {
    name: 'sprite',
    usage: 'sprite clean <in.png> --out <out.png> [--size WxH | --fit WxH] [--palette <file|hexes>] [--anchor bottom|centre] [--sample mode|centre] [--merge D] [--cell N|WxH [--offset X,Y]] [--alpha-threshold N] [--near fit|refuse]',
    summary:
      "Clean image-model pixel art: trim model output to its subject (its opaque pixels, or what differs from a flat background), find the model's pixel grid (exact for a nearest-neighbour upscale, approximate for a soft uneven model grid, rejected when its cells are more than 1.5x apart between the axes; or --cell/--offset, with a note when the image has no grid of its own: a downsample), take one colour per cell (most common, or centre), snap colours to --palette (else, for noisy model output, merge near-identical ones within OKLab distance --merge, default 0.03; native art is not merged unless --merge is given), make alpha 1-bit and write the sprite at its native size. --fit WxH picks the smallest whole-number cell at which the subject fits that size, takes the most common colour per cell and bottom-aligns it on a WxH canvas. With --size, a native size that differs is refused (native-size-mismatch: subject WxH on a canvas WxH, nothing written: regenerate or --fit, never a rescale by hand); an approximate grid within 3% is fitted to it, and a clean image keeps its canvas unless only the subject gives that size. With --anchor bottom (bottom centre: a sprite that stands on the ground) or centre, a subject whose native size is smaller than --size is placed pixel for pixel on a transparent canvas of that size, nothing resampled (--json: placed, with where); a larger one is still refused. A noisy image with no grid is refused (no-pixel-grid). In a project the output gets a provenance record made from the input's: the steps, the --fit factor, a forced cell and the palette (source page and colour count, or null)",
    load: () => import('./sprite.mts'),
  },
  {
    name: 'sprite',
    usage: 'sprite place <sprite.png> --out <png> [--on <capture.png>] [--scale <n>] [--frames <sheet.json>]',
    summary: "See a sprite at game scale: the sprite, scaled by a whole number with nearest-neighbour, drawn in the middle of a capture of the game (--on, else the newest playtest run's screenshot, else a plain grey ground). With --frames (the frame data of a sheet pixelriver sprite frames wrote) it draws the clip: a sheet of one cell a frame, each the sprite on the same crop of the capture, as many as fit in 4096 pixels a side (a note says how many of how many), and beside it <out>.json, its frame data at the clip's frame times, so the review plays it. On a plain ground the picture says so (no capture of the game yet, and the scale) and a next line says how to give it one. --scale defaults to the capture's short side over the game's pixel short side, rounded (1 with no capture or no pixel view). The data and the text say which ground it used and the scale. It is a picture of the sprite on a capture, not the running game. In a project it writes its one-step receipt (no provenance record: the picture is for review)",
    load: () => import('./sprite.mts'),
  },
  {
    name: 'sprite',
    usage: 'sprite scale <in.png> --out <out.png> (--by N | --size WxH | --at-least N)',
    summary: 'Enlarge a sprite by a whole number, nearest-neighbour: every pixel a block, nothing blended. --by N (1 to 64); --size WxH, which must be the same whole multiple of the sprite on both axes (else refused, scale-not-whole, with the two factors: a size that is not a whole multiple is a new drawing); --at-least N, the smallest factor whose short side reaches N pixels. At most 4096 pixels a side. In a project it writes its one-step receipt and a provenance record made from the input\'s',
    load: () => import('./sprite.mts'),
  },
  {
    name: 'pixel',
    usage: 'pixel add [--dir tools/pixel-kit] [--force]',
    summary: "Copy the pixel kit into the game. The kit is the code-drawn pixel-art kit (pixel-kit.mts: palettes of hue-shifted ramps, masks painted by edge and light rules, the sprite finish, ordered dither, glows, fog, terrain, whole frames and the dither measurements; pixel-kit-node.mts: savePng, loadPng; png.mts) as plain TypeScript Node 24 or newer runs as it is, so it needs no Vite or package.json. --dir is read from the game's folder (default tools/pixel-kit). Idempotent, with a hash manifest (pixel-kit.json): an unedited older copy is upgraded, an edited one refused without --force. It also writes pixel-kit-style.mts beside the kit: the dither style the kit starts in, from the game's recorded style (pixelriver styles use rewrites it). With no style recorded the kit has none, and its light and air helpers stop with an error that names the fix. Prints where a drawing script goes (tools/art-<name>.mts, run from the game's folder with node tools/art-<name>.mts), its import lines (import * as K from './pixel-kit/pixel-kit.mts') and the method (pixelriver guide pixel-kit)",
    boolean: ['force'],
    flags: ['dir'],
    load: () => import('./pixel.mts'),
  },
  {
    name: 'pixel',
    usage: 'pixel stats <picture> [--height <rows>|auto] [--palette <file|hexes>] [--rect x,y,w,h] [--item <name>=<x,y,w,h>[:<lo>-<hi>]]… [--style heavy|light|none|<style id>] [--key <state>|none] [--map <out.png>] [--json]',
    summary: "Measure a picture's ordered dither, edges and value. Reads a PNG as it is; a JPEG, WebP or GIF is decoded by Playwright's Chromium (the game's, else the CLI's or a global one; without it the command says how to get it or to save a PNG). A JPEG or lossy WebP is named as lossy: its dither, edge and speckle shares and its colour count are information, since compression changes single pixels; its value lines still gate. With the pixel kit: ditherStats on the whole frame (kit: the ordered-dither share; rel: texture-tolerant, a glow or fog over masonry; cov: the dithered surface; repeating: the ordered pixels whose pattern repeats, as pixelriver compare counts dither, so noise that lines up by chance is told apart; speckle: random dots, information only) and rimStats on the frame's edges (the vignette's rim zone, its seam, the interior, the four corners and four strips), each against a band only where one was measured: heavy given as such and the moody-pixel style are held to the Moody Dithered Pixel targets (MOODY_TARGETS); a pixel style whose dither default is none, and --style none, holds at most 2% of the frame in ordered dither (a share that mostly does not repeat is noise, not dither); for a light pixel style, a heavy one other than moody-pixel, and every style not drawn on a pixel grid (an atlas technique other than pixel: vector, ink, paint, 3D, where grain, hatching and texture read as dither) the dither lines are information. --style takes heavy, light, none or an atlas style id; it defaults to the game's recorded style (pixelriver/project.json style.id: pixelriver styles use); with neither, nothing is assumed: every dither line is information and the output says how to get bands. --height auto finds the picture's art-pixel grid as pixelriver styles guess does (an exact grid: one sample per cell; an image model's loose grid: nearest neighbour to it; pixel art at its own size: as it is) and is the choice for a pixel style's target frame or a creator's pixel picture; for a style not drawn on a pixel grid it searches no grid and measures the picture as it is (a vector or 3D capture is measured at its own size, a low-resolution render target at its rows with --height <rows>); --height <rows> resamples by nearest neighbour to that many rows (warned when the ratio is not a whole number: it breaks the patterns); a picture at its own size needs neither. With no --height, a picture of a pixel style (or of no style) that is an exact whole-number upscale of its art (a 2x capture) is measured on that grid all the same, since at its own size every art pixel is a block and its dither reads as none (the first line says so; --height <its own rows> measures it as it is), and a pixel style's picture on a loose grid is warned to take --height auto; --palette <file|hexes> (as pixelriver sprite check reads it: art/direction.md gives its placed colours) snaps the measured picture to the game's colours before the dither, edges and map (the value stays its own): a generated target's colours sit on no palette, so without it every off-by-a-few pixel reads as a lone dot. The target's numbers, the ones a frame is compared against: --height <the game's rows> --palette art/direction.md (each frame pixel the picture pixel at its centre, snapped), with --map at the frame's 4x; --rect reads one area (in the measured image's pixels) out of the whole-frame measurement; --item <name>=<x,y,w,h>[:<lo>-<hi>] (repeatable) reads a named item's area the same way, its kit share against its own band in percent when given (the direction's per-item targets: sky=0,0,320,60:8-23), a line each with its size as a share of the frame (its width and height in the measured image's pixels, art pixels once it is on its art grid, and each as a share of the frame's: the hero's size in the frame, compared by number), its saturated pixels (HSV saturation >= 35%, luminance >= 50: a hero's accents read without a carried light) and its separation: the mean CIE L* difference between each of its pixels and the mean of a ring around its rect (a quarter of its shorter side wide, at least 2 px), with the share of its pixels 20 or more apart; under 20 is named as under a gameplay object's least (information; draw the rect tight around the item); --map writes the dither map at 4x (green ordered, teal texture-tolerant, red speckle). It reads the warm light: the share of the frame lit warm (R > B + 30, luminance > 45) against the light budget's cap: the game's own (a - Light budget: at most <n> warm lights in view · warm-lit at most <p>% of the frame line on art/direction.md), else the style's default (the moody bands: at most 2.6%; otherwise information: with no budget the count takes in warm surfaces, not only lights). It also reads the whole frame's value: mean luminance (Rec. 601, 0-255), the near-black share, the bright share (luminance >= 200, information), the mean luminance of each third of the rows, mean saturation (information), the RMS contrast (as pixelriver compare reads it) and the CIE L* p10, p90 and spread between (information) and the colour count, against a value key: --key <state> (default gameplay) takes the - Value key (<state>): … line under the Palette's Key on art/direction.md, and gameplay without one the atlas style's value key (moody-pixel: a deep night); --key none checks nothing. A key's parts: mean luminance <lo>-<hi> · near-black (luminance < <n>) at least <p>% of pixels · near-black (luminance < <n>) at most <p>% of pixels · <top|middle|bottom> third mean luminance at most <n> · <top|middle|bottom> third mean luminance at least <n> · colours in a code-drawn frame at least <n>. A line whose parts do not read holds the frame to no key (never the style's in its place): the picture is still measured, and a warning names the line's problem and the parts. A key of the mean alone gets a note that a frame flattened to mid values meets it too. Out of key, it says which way (too bright, too dark, too few colours) and what to do, in words for the key's level (dark, mid or bright, from its mean-luminance band); a picture under 120 rows (a sprite or a crop) or with no opaque pixels is not held to a key. The colour count is checked only at the art's own size (as it is, a native or exact grid, or a whole-number --height ratio; not a picture over 720 rows measured as it is, a loose grid or another ratio; a style not drawn on a pixel grid: at the capture's own size; never on a lossy picture). It also reads the accents, as information: the strong-colour share (HSV saturation >= 60% and value >= 70%: an accent at full strength, which a wash or post pass mutes while saturation and palette distance still match) and, for each hex under Reserved signals on art/direction.md, its share of the frame (pixels within OKLab 0.1 of it; a pale hex, HSV saturation under 40%, is marked, since it also counts the background; a section with no hex is said so); hold them to the target's. In a game it warns when the pixel kit copy in tools/pixel-kit does not start in the game's dither style. --json gives { image, size, source, measured, style, styleSource, styleId, technique, moody, bands, bandsWhy, frame, rect, items, light, accents, rim, value, snapped, map, warnings }. A report, never a gate: exit 0",
    flags: ['height', 'palette', 'rect', 'item', 'style', 'key', 'map'],
    load: () => import('./pixel.mts'),
  },
  {
    name: 'pixel',
    usage: 'pixel sample <picture> (--at [<name>=]x,y | --rect [<name>=]x,y,w,h)… [--radius <n>] [--json]',
    summary: "Read colours from a picture: the mean hex of each point or rect. --at [<name>=]x,y (repeatable) reads a square of 2n+1 pixels around the point (--radius n, default 1: 3x3; 0 the pixel alone), --rect [<name>=]x,y,w,h (repeatable) a rect, both in the picture's own pixels and clipped to it; only opaque pixels count. Each line gives the name, the hex, the spread (the largest channel's standard deviation, 0-255; over 24 the window is called mixed: it crosses an edge or a texture) and the window, then a hexes: line in order. The picture as it is: a PNG read by the CLI, a JPEG, WebP or GIF through Playwright's Chromium (a lossy one is warned: sample a window). For the palette of art drawn in code, taken from the target picture, and a prop's colour in a capture; no ffmpeg or image library. --json gives { image, size, radius, samples: [{ name, x, y, w, h, by, clipped, hex, spread, px }] }",
    flags: ['at', 'rect', 'radius'],
    load: () => import('./pixel.mts'),
  },
  {
    name: 'pixel',
    usage: 'pixel subject <picture.png> [--json]',
    summary: "Check a concept picture before anything is spent on it: exactly one subject, on a transparent or a flat ground, not touching the picture's edge. The ground is the main colour of the picture's border (judged where the subject is not, and in the band just inside it), cleared from the edge as sprite frames clears a matte; the subjects are the runs of columns it cuts poses by, specks left out. Findings: subject-none, subject-several (with how many), ground-not-flat, subject-cut (naming each edge). With one subject it also prints its pose, a fact and never a finding: the arms read from the silhouette, spread (held away from the body, as a rig needs), closed (against the body or across it) or unclear (too small, no neck or no legs apart, a cloak), with what was measured; the 3D character recipe's check fails on closed. Exit 1 with a finding, 0 with none. A PNG only. --json gives { image, size, subjects, box, ground, findings: [{ code, message, count?, edges? }], pose: { arms, why, rows, apart, reach } | null }",
    load: () => import('./pixel.mts'),
  },
  {
    name: 'playtest',
    usage: 'playtest <url|dir> [--out dir] [--seconds N] [--keys a,b] [--no-click] [--shots N] [--no-build] [--reuse-build] [--sizes all|auto|<list>] [--sheet] [--audio-coverage] [--no-pad] [--no-touch] [--cmd "<dev cmd>" --port N] [--max-seconds N]',
    summary:
      'Build (npm run build; when that fails, the project\'s own Vite as a degraded fallback) into a copy of its own (.pixelriver/prod-build/<hash>/, so parallel runs never serve each other\'s half-written dist/; --reuse-build serves an unchanged one without building) + serve (or, with --cmd "<dev cmd>" --port N, start that dev server on that port; the two go together), drive headless Chromium; report.json (kit: present|absent, clock, objectives; audio: files fetched, decoded and started, music vs sound effects, before or after the first input, resumed after a pause; failed requests with their URLs; the WebGL renderer; inputVerdict yes|no|inconclusive for a scene that moves by itself; timings) + screenshots in .pixelriver/playtest/<ts>/. --sizes all (desktop, phone-portrait, phone-landscape, small), auto (desktop plus the recorded orientation\'s phone sizes), desktop-browser or WxH runs once per size with touch on phones, two pages at a time (one at a time when the first size\'s captures were slow; a page that timed out runs again alone, and a page that loaded and then stalled is a stalled capture, not a load failure); --sheet writes sheet.png; --audio-coverage lists shipped audio files that never played. A pad and a touch smoke path run beside the keys (--no-pad, --no-touch skip them), and the last line is CLEAN or NOT CLEAN with its reasons (exit 1 at stage finishing or done). --keys takes Key:ms and wait:ms; more than 20 keys get a cost warning (it is an input probe: deep states are for playtest script). --max-seconds N (10-3600) makes the run stop itself N seconds after it started, the wait for the browser and the build included: a size, smoke path or GPU check still running then is cut (so is a page whose run alone it cut), the run closes its browser and server, report.json keeps what finished and names what was cut (not checked, never passed: NOT CLEAN), and it exits 3 (1 when what did run failed) with a last line that says how to run the rest (every size cut: no report, exit 3); for a long run in the foreground (--sizes all, many keys) pass it about 20 s under the shell tool\'s timeout (2 min by default, 10 at most), so the run ends itself instead of being killed. A playtest of a game first waits (up to 15 min, or --max-seconds, then refused: browser-busy) while the scenario gate or another browser run of the game runs (a critic packet, a targets packet that runs the game, perf hitch, perf probe, a sweep, a scene packet, scene variants or fit, the bake-off close-ups, hold check, rig check or feel check --run), then records itself in .pixelriver/locks/browser-<pid>.json while it runs, so each of them started meanwhile waits for it',
    boolean: PLAYTEST_BOOLEANS,
    details: PLAYTEST_DETAILS,
    load: () => import('./playtest.mts'),
  },
  {
    name: 'playtest',
    usage: 'playtest script <file.json> [dir] [--url U | --cmd "<dev cmd>" --port N | --preview | --prod] [--reuse-build] [--seed N] [--sizes all|auto|<list>] [--sheet] [--audio-coverage] [--out dir] [--max-seconds N]',
    summary:
      'Run a JSON step list (pause, resume, tick, dilate, act, inject, keys, watch, snapshot, restore, screenshot, state, expect, click, tap, drag, blur, reload, wait, goto, storage, viewport, visibility: shapes in pixelriver playtest script --help) in one browser, one fresh game (seeded, paused) per size. It runs on the dev server (default; project port), a playtest-mode preview build (--preview, its own folder per build) or the production build without the kit (--prod: wall-time input only, for behaviour checks such as settings surviving a reload); report.json (steps, final state, audio block, the build key of a --preview or --prod build) + screenshots in .pixelriver/playtest/<ts>/; exit 1 when a step or expect fails, or (kit mode, a machine with a GPU) when the first size runs again on the GPU a screenshot goes blank there (blank at every look when taken again, over wall time up to SwiftShader\'s own time there) or a step fails only there (gpu check). Hot reloads from the dev server are held back from the page\'s start (until the game is ready, a reload that names no file, a dependency re-optimize, goes through), so a run keeps the code it loaded (its own reload and goto steps load the latest); a page that loads again anyway (a dev-server restart, location.reload() in the game, a crash back to the title) fails the step it landed in and stops the run; under --prod a page the game navigates to is noted on the step and the run goes on. --max-seconds N (10-3600) makes it stop itself N seconds after it started, the wait for the browser and the build included: no size starts after it and a step still running then is cut (its page closed), report.json keeps the steps that ran and names what was cut (not checked, never passed), and it exits 3 (1 when a step that ran failed) with a last line that says how to run the rest (cut before any step ran: no report, exit 3); pass it about 20 s under the shell tool\'s timeout. Run in a game folder, it first waits (up to 15 min, or --max-seconds, then refused: browser-busy) while the scenario gate or another browser run of the game runs (a critic packet, another playtest, a targets packet that runs the game, perf hitch, perf probe, a sweep, a scene packet, scene variants or fit, the bake-off close-ups, hold check, rig check or feel check --run), then records itself in .pixelriver/locks/browser-<pid>.json while it runs, so each of them started meanwhile waits for it',
    boolean: PLAYTEST_BOOLEANS,
    details: PLAYTEST_DETAILS,
    load: () => import('./playtest.mts'),
  },
  {
    name: 'playtest',
    usage: 'playtest step <session> new [--from <setup>] | "<moves>" | end [--seed N] [--size <one size>] [--idle <minutes>] [--wait <seconds>] [--url U | --cmd "<dev cmd>" --port N | --preview [--reuse-build]] [--dir <game dir>]',
    summary:
      'Play the game a few moves at a time, from its pictures: a browser on the graphics card (software without one) stays open between calls, and the game stands still while the player thinks. new opens the session at the title, or at a setup the game declares (--from); the same name again starts over. Moves are words, "right 30, right+space 14, wait 20, enter, click 640x360" (a key and its frames at 60 a second; wait: nothing held), or the kit\'s JSON steps, only those a player has hands for (keys, tick, click, tap, drag, pad, pointer, wait, blur, reload), at most 3600 frames. Each turn gives the picture it ended on, one strip of up to 6 frames of the move, and the sounds and game events heard, in .pixelriver/step/<session>/; exit 1 when a move could not be made. With only the session, where it stands; with nothing, the open sessions. end closes it, and the browser with the last one, also while a move still plays, and returns once both and the dev server they started are gone (one that another run uses stays for it); a page that answers nothing any more (an endless loop in the game) is closed with its session, and the move says so; a session nobody moves closes itself (--idle, default 20 minutes). It runs on the dev server (default) or a frozen build (--preview, while others edit the source), needs the playtest kit, and takes its turn beside the game\'s other browser runs, one call at a time. A call waits at most 110 s for its answer (--wait). It is no evidence: a capture: reference never resolves to its pictures',
    boolean: ['preview', 'reuse-build'],
    flags: ['from', 'seed', 'size', 'idle', 'wait', 'url', 'cmd', 'port', 'dir'],
    details: PLAYTEST_DETAILS,
    load: () => import('./playtest.mts'),
  },
  {
    name: 'look',
    usage: 'look [<setup|scene|steps.json>...] [--beside <picture|state>] [--frames N] [--size <one size>] [--wait <seconds>] [--url U | --cmd "<dev cmd>" --port N | --preview [--reuse-build]] [--dir <game dir>] | look --end',
    summary:
      'See the game as it is now, in seconds: one contact sheet from a browser that stays warm on the graphics card between calls (software without one; the renderer is named on the sheet). Name setups the game declares, scenes of pixelriver scene (their framing) or playtest step files (each screenshot they take); with none, the title and up to 5 setups. Each is a fresh page of the running game (the dev server, so the source as saved; or --preview, --url, --cmd), --frames after its setup (default 60). --beside puts a target picture (a PNG, or a locked state by name) first on the sheet. The pictures go to .pixelriver/look/l<n>/, the newest 20 kept; blank ones, a loader still up and page errors are said; exit 1 when something named could not be shown. Never gate evidence: a capture: reference never resolves to them. It needs the playtest kit and takes its turn beside the game\'s other browser runs. The browser closes itself 10 minutes after its last use, or with --end, which cuts a look that still runs, ends what the browser of a killed run left behind, and returns once the browser and the dev server it started are gone',
    boolean: LOOK_BOOLEANS,
    flags: ['beside', 'frames', 'size', 'wait', 'url', 'cmd', 'port', 'dir'],
    load: () => import('./look.mts'),
  },
  {
    name: '_warm-host',
    usage: '_warm-host',
    summary: 'Internal: the warm browser of one game (started detached by look and playtest step; its output goes to .pixelriver/warm/host.log)',
    hidden: true,
    load: () => import('./warm-host.mts'),
  },
  {
    name: 'playtest',
    usage: 'playtest install-browser [dir] [--with-deps] [--force] [--wait <seconds>]',
    summary:
      "Install Chromium with the game's own Playwright. It installs the build that Playwright launches (the game folder: [dir], else the nearest folder at or above the current one, up to the project's root, that has a package.json, else that root). The first install downloads several hundred MB: run it in the background or with a longer timeout; it prints each folder it added to Playwright's browser folder with its size, and the total. The one way to install the browser: a bare npx install may run a global Playwright of another version, which fetches its own build, removes the game's and can hold the shared browser folder's lock. Refused when the folder has no package.json yet (scaffold and npm install first; a subfolder that holds one is named) or the game has no Playwright of its own in its node_modules (one next to the CLI or a global one is never used). Prints the Playwright version and the Chromium build; nothing runs when that build and its headless shell are there (--force installs again). A lock a running install keeps refreshing on the browser folder (__dirlock) is waited out up to --wait seconds (default 60), then reported; a stale one (a stopped install's, not refreshed for 15 s) is left to Playwright, which takes it over; other builds are kept (--no-remove, PLAYWRIGHT_SKIP_BROWSER_GC). --with-deps also installs the system libraries Chromium needs (Linux; it may ask for sudo)",
    boolean: ['with-deps', 'force'],
    flags: ['wait'],
    load: () => import('./playtest.mts'),
  },
  {
    name: 'sheet',
    usage: 'sheet <out.png> <images…|folder> | sheet <images…|folder> --out <out.png> [--cols N] [--height H] [--by-size] [--no-labels] [--cover <image>=<x,y,w,h>]…',
    summary: 'A contact sheet: PNG captures tiled in rows (each scaled to one height, default 360 px) with their file names as labels (drawn in capitals, without the extension); a folder adds its PNGs; --by-size puts <shot>-<size>.png captures one row per shot, one column per size; --cover paints a rectangle of one image over, in its own pixels (a name a fresh reader must not see). Without --out the first path is the sheet, and an existing image there that is not an earlier sheet of this command (a capture, or a sheet a critic packet, playtest or scenario report wrote) is refused (name the sheet with --out)',
    boolean: SHEET_BOOLEANS,
    load: () => import('./sheet.mts'),
  },
  {
    name: 'sweep',
    usage: 'sweep <script.json> [game dir] [--seeds 10|1-10|3,7,9] [--parallel N] [--win "<path> <op> <value>"] [--band 30-60] [--summary game.endKind,game.score] [--name <band>] [--check] [--reuse-build] [--url U]',
    summary:
      'A seeded difficulty sweep: the playtest script (a bot run to its end) once per seed (default: the budget\'s sweepSeeds, else 10), --parallel N at once (default 4, or 1 on a machine with fewer than 4 logical CPUs), on a frozen playtest-mode preview build in .pixelriver/preview-build/<hash>/ (source edits meanwhile never reload a run; --reuse-build skips an unchanged build); per seed the --win predicate over the final state (final.game, final.objectives…) and the --summary values; the win rate with its 95% binomial (Wilson) interval, and with --band where it sits against the target band. Writes .pixelriver/sweeps/<name>.json as seeds finish (one line per seed; name: --name, else the script\'s file name) and logs it in .pixelriver/sweeps/log.jsonl: each sweep of a band is a tuning pass counted against the budget\'s tuningPasses, except a check (--check: a re-measure after a change that was not tuning; or a re-run of the same build). Once its options and game target are checked (one it cannot serve, such as a Babylon Lite game or a --url that is not http(s), is refused at once) it waits (up to 15 min, then refused: browser-busy) while the scenario gate or another browser run of the game runs, and records itself in .pixelriver/locks/browser-<pid>.json until its browser closes, so a gate or capture started meanwhile waits for it. Exit 1 when a seed did not run to the end',
    boolean: ['check', 'reuse-build'],
    load: () => import('./sweep.mts'),
  },
  {
    name: 'perf',
    usage: 'perf probe [--seconds 20] [--scenario <name>] [--size <size>] [--software] [--url U | --cmd "<dev cmd>" --port N | --preview [--reuse-build] | --prod] [--dir <game dir>] [--out dir]',
    summary:
      "A bounded run of the game's own loop (default 20 s, --seconds 2-120) before repeating full gates on a slow scene: frame time (p50/p90/p99/max, frames per second), draw calls and triangles per frame and texture memory (counted engine-neutrally from WebGL calls), long tasks, the canvas CSS size, backbuffer, drawing buffer and DPR, the render targets the game draws into, what the game's optional window.__pixelriverRender hook reports (composer size and pixel ratio, shadow casters…), the readback time of 3 screenshots, and the likely top cost in plain words (render targets bigger than the canvas: a composer at a higher pixel ratio; an oversized backbuffer; shadow maps; draw calls; triangles; main-thread work; texture memory; screenshot readback) with the others after it; spikes (a frame over 100 ms and 4x the median, with the programs linked in them) come first. On the GPU by default (--software: SwiftShader). Sampling starts with the page; --scenario <name> plays that scenario's inject and steps in real time on the game's own loop, then samples on. Once its options and game target are checked (one it cannot serve, such as a Babylon Lite game or a --url that is not http(s), is refused at once) it waits (up to 15 min, then refused: browser-busy) while the scenario gate or another browser run of the game runs, so its frame times are never that run's stalls, and records itself in .pixelriver/locks/browser-<pid>.json until its browser closes. Writes .pixelriver/perf/<ts>/report.json",
    boolean: ['reuse-build', 'prod', 'preview', 'software'],
    load: () => import('./perf.mts'),
  },
  {
    name: 'perf',
    usage: 'perf hitch [--scenario a,b] [--start <key>|<selector>] [--size <size>] [--rounds N] [--software] [--url U | --cmd "<dev cmd>" --port N | --preview [--reuse-build] | --prod] [--dir <game dir>] [--out dir]',
    summary:
      "Loading and hitches, measured: a cold browser (fresh profile) on the GPU runs the game's own loop in real time (default: a playtest-mode preview build): boot to a steady title (30 frames under 34 ms, held 3 s), the start input (Enter, or --start <key|selector>) to a steady playable frame, then every scenario with a \"hitch\" field (true, or {\"events\": [...], \"repeat\": false}; --scenario a,b plays only those) played in real time twice, first use then repeat, each in its own fresh browser, each event's worst frame and the programs linked around it. A scenario whose inject the game in play refuses (a setup that starts a run from the title) is played from the title: the page loads again to it first (said in a note). --prod times the production build without the kit: boot, the title and Play only (a game's hitch scenarios are left to the default build, said in a note and recorded as skippedHitchScenarios, so the run never stands for them: milestone close, perf:hitch evidence and audit ready read the newest report that played them; --prod with --scenario is refused). Budgets (pixelriver/project.json perf overrides): title <= 3 s; playable <= 2 s (5 s with a visible loading state); no gameplay frame over 50 ms; no lit program compiled after playable. Each spike names its causes: a light-count change (lit programs relinked at a new light count), an unwarmed variant (first compiled there, or warmed at another light count), a section load, a texture upload; a frame none of them explains is split by the page's long-animation-frame entries into script (the longest named), style, layout and paint of the DOM (a HUD, text or SVG overlay: draw it on the canvas or move it by transform), other main-thread work (a garbage collection when the JS heap fell), and time off the main thread (the GPU, raster, the compositor), or says the browser reports none; and the budget lines: lights (lit fragments over 60 KB or over 8 point+spot lights), variants (over 12 distinct lit programs, named), MB before the title, PNG/JPG over 1 MB not in KTX2, a texture uploaded again at every event. A session whose gameplay spiked is played once more in a fresh browser (on a GPU) and the report says whether each spike came back in every round or comes and goes; --rounds N (1-5) plays every session N times (--rounds 1: once). On a software renderer (SwiftShader) it says \"not measured\", never green. A kit frames line adds the playtest kit's own hitch ring (which game step or paint took a long frame, what fired in it); the verdict is the frame sampler's, and neither counts the driver's own kit calls. Once its options and game target are checked (one it cannot serve, such as a Babylon Lite game or a --url that is not http(s), is refused at once) it waits (up to 15 min, then refused: browser-busy) while the scenario gate or another browser run of the game runs, so its frame times are never that run's stalls, and records itself in .pixelriver/locks/browser-<pid>.json while it runs. Writes .pixelriver/perf/<ts>/hitch.json (and hitch-raw.json); exit 0 only when green",
    boolean: ['reuse-build', 'prod', 'preview', 'software'],
    load: () => import('./perf.mts'),
  },
  {
    name: 'rig',
    usage: 'rig check [--state <inject>] [--script <steps.json>] [--frames 90] [--seed N] [--load-ms 20000] [--anim <id>] [--url U | --cmd "<dev cmd>" --port N | --preview [--reuse-build]] [--dir <game dir>] [--gpu] [--closeups all] [--out dir]',
    summary: "A three.js game's skinned rigs measured while it runs (via __THREE_DEVTOOLS__, no game code): limb twist, bends, chest lean and head crank past the clip, knees or elbows bent backwards, the pose against the clip, planted-foot slide, loop rates, every fixed step; lit and grey close-ups of the followed rig and each distinct finding. --anim <id> also reads the character the game drives with the kit's animation runtime (three-anim.js), as the playtest state's game.anim[id] reports it: it fails when there is none (anim-missing), when a state of its file was never entered during the check (anim-state-unseen) and on an anim-* error the runtime threw in the page; each finding on a clip names the state that played it, and a character whose one-shot has ended (down) has its feet not graded. Once its script, Playwright and game target are checked (one it cannot serve, such as a Babylon Lite game, a --url that is not http(s) or a missing --dir, is refused at once) it waits (up to 15 min, then refused: browser-busy) while the scenario gate or another browser run of the game runs, and records itself in .pixelriver/locks/browser-<pid>.json until its browser closes, so a gate or capture started meanwhile waits for it. Writes .pixelriver/rig/<time>/. From the page's start it holds back Vite's hot reloads (another agent's save cannot reset the samples; until the kit is ready a reload that names no file, a dependency re-optimize, goes through); a page that loads again under the check anyway (a restart, the game's own reload) fails it (exit 1)",
    boolean: RIG_BOOLEANS,
    load: () => import('./rig.mts'),
  },
  {
    name: 'hold',
    usage: 'hold check [--state <inject>] [--script <steps.json>] [--aim aim] [--param deg] [--angles a,b,...] [--ticks 40] [--holder <id|re>] [--holder-at x,y,z|<path>] [--held <re>] [--hand right|left] [--hands 1|2] [--aim-origin x,y,z|<path>] [--tolerance k=v,...] [--seed N] [--load-ms 20000] [--url U | --cmd "<dev cmd>" --port N | --preview [--reuse-build]] [--dir <game dir>] [--gpu] [--out dir]',
    summary: "The hand on a held object (the rig whose object turns with the aim), over the aim action on both facings: grip to palm, palm vs grip, muzzle angle and offset, support gap, hands inside the mesh, graded with a fix per miss (exit 1), a close-up per angle. Once its script, Playwright and game target are checked (one it cannot serve, such as a Babylon Lite game, a --url that is not http(s) or a missing --dir, is refused at once) it waits (up to 15 min, then refused: browser-busy) while the scenario gate or another browser run of the game runs, and records itself in .pixelriver/locks/browser-<pid>.json until its browser closes, so a gate or capture started meanwhile waits for it. Writes .pixelriver/holds/<time>/ and .pixelriver/holds/latest.json. From the page's start it holds back Vite's hot reloads (another agent's save cannot reset the samples; until the kit is ready a reload that names no file, a dependency re-optimize, goes through); a page that loads again under the check anyway (a restart, the game's own reload) fails it (exit 1)",
    boolean: HOLD_BOOLEANS,
    load: () => import('./hold.mts'),
  },
  {
    name: 'hold',
    usage: 'hold ["<the owner\'s words>"] | hold --end',
    summary: 'Pause the build when the owner asks to pause or stop, in their words. While it stands the Stop hook lets every stop through (a hands-off build is told to keep going otherwise), a session that starts hears it first, the monitor says nothing but their own notes, and the budget clock stands still. --end takes the build up again, once they ask for it, and leaves the pause out of the clock. With neither it says whether a pause stands. Kept in .pixelriver/hold.json; no hook sets it from a word in a message, so set it yourself when they ask',
    boolean: ['end'],
    flags: [],
    load: () => import('./owner-hold.mts'),
  },
  {
    name: 'zoom',
    usage: 'zoom <file> [--rect x,y,w,h] [--scale N] [--match <other>] [--out zoom.png]',
    summary: 'A crop and enlargement of a picture (PNG; a JPEG, WebP or GIF through Playwright\'s Chromium) with no Python or image library: --rect picks the region in pixels (default the whole image, clipped to it), --scale the factor (a whole number copies every pixel into a block, one pixel size everywhere; a decimal such as 1.5 resamples; default 2-8x, about 1024 px on the long side; at most 36M pixels out); --match <capture> takes --rect in that image\'s pixels and writes the same region of this image, resampled to the size that image\'s crop gets (the short sides fitted, the long side centred; a part this image does not show is clipped, and the note names the rect that crops that image to match), so a 1536-wide target crop lines up with a 1280- or 1920-wide capture crop of the same rect (HUD panels anchored to the window\'s corners need their own rects); default output .pixelriver/zoom/<name>-<x>-<y>-<w>x<h>-<N>x.png (the output is always a PNG); a file written with --out in a game, from a file with a provenance record, gets a record made from it, so what made its first bytes stays known. To check pixel art up close (one pixel size everywhere, hard edges: a whole-number --scale without --match), a cleaned sprite at 1x beside its source, a detail of a capture, or the same region of a target and a capture. Its closing words follow the game: the pixel-art sentence in a pixel-art game (the pixel-art trait, the pixel kit, or a style drawn on a pixel grid), plain words in a vector, ink, paint or 3D game',
    load: () => import('./zoom.mts'),
  },
  {
    name: 'critic',
    usage: 'critic packet --round <n> [--sizes auto|all|<list>] [--opening 3,10,60] [--start <steps.json>] [--play <steps.json>] [--bot <id>|none] [--states a,b@6/18/40|none|<states.json>] [--frames N|6,18,40] [--keep-brief] [--reuse-build] [--dir <game dir>]',
    summary:
      "The critic round's capture set in .pixelriver/critic/r<n>/: from a production-path build (the playtest-mode preview build of a Vite game, served without the kit; else the production build), the title and the opening at about 3, 10 and 60 s after Start (real input: the title's [data-primary] / [data-action=\"play\"|\"start\"], else a Play/Start button by text, a tap or click on the canvas centre (a warning names a button it hit), Enter, Space, then the first choice of a menu Play opens, such as Level 1; or your own --start steps: click, tap, keys, wait, screenshot, and the kit's until (wait for a game event, objective or state) and bot; \"start not confirmed\" when the early shots still show the title, a menu or the start button; with no input after Start unless --play gives the game's play input (the same steps; a screenshot on the first pass), looped from Start while the timed shots are taken, or the game declares a bot (definePlaytest({ bots }): with no --play the first one plays from Start; --bot <id> picks another (refused beside --play: a {\"bot\": \"<id>\"} step joins it), --bot none turns it off); an until waits for an event fired since the last input step began; a bot or an until step runs the opening on the playtest-mode build with the kit on and its clock running, real input on wall time, and the packet counts the game events after Start, its first warning \"the opening drove nothing\" when none fired; a timed shot identical to an earlier one is left off the sheets with an \"idle opening\" warning, put first as well, and with neither --play nor a bot a \"no --play\" warning; each play sheet says what drove it after Start) at the look sizes of pixelriver/project.json orientation (--sizes auto: desktop-browser 1920x969, the orientation's phone sizes, and the small phone unless landscape-only), the key states (every declared setup scenario up to 12; with more, 12 spread over them: the last declared, the end, boss, finale, last-life and near-win states, each numbered series' last, and an even sample of the rest, the others named in a warning; injected and ticked --frames, or a strip such as victory@6/18/40) at the same sizes, one sheet per screen with the sizes side by side (sheets/), a contact sheet of everything, a sheet of the scenario gate's newest captures (.pixelriver/scenarios/latest), pixelriver compare sheets against pixelriver/wiki/art/targets/ (at a pixel-art game's logical height, with the empty regions), packet.json (audio, the saved pixelriver audio levels, errors, unique console warnings, failed requests, renderer, the pixel scale per size, start input per size, the commit; under the pixel-art trait a scale that is not one whole number is a warning, and a 4x nearest-neighbour crop goes in zoom/) and brief.md (the numbers, Asked for, Signature hook, the Keep list (design/concept.md References), art direction rules and art learnings, Difficulty curve, the highest round's table, a changes draft from git log since the last packet, the genre benchmark carried from the last brief or design/concept.md, and the critic brief; motion strips (motion-*.png: up to 6 frames, as many as fit before the next timed shot, and a difference tile) after each timed shot, after the first inputs of --start and --play (whole or not taken, and the note says which) and after each key state's last frame (6 kit-stepped frames 5 apart), on the first size; a size or key state whose load or capture timed out runs again alone before it counts, worded load ok | capture timed out, never as a page that did not load (a key state whose page never loaded: load timed out), and a warning for a timed shot taken over 1 s late (its sheet label says when); the named sounds the opening started and when, and the named sounds over every run and this opening; a same-round re-run regenerates its marked blocks and keeps your own text, a filled benchmark and an edited draft; --keep-brief keeps it all). Before it builds anything it warns when the round does not fit the time budget, and names the scoped extra round after the round cap. It takes minutes: its first line (stderr) says how many, from the last packet's time; run it in the background. Before it builds it waits (up to 15 min, then refused: browser-busy) while a scenario gate or another browser run of the game runs (a pixelriver playtest, another critic packet, a targets packet's game run, perf hitch, perf probe, a sweep, a scene packet, scene variants or fit, the bake-off close-ups, hold check, rig check or feel check --run), and records itself in .pixelriver/locks/browser-<pid>.json while it builds and captures, so each of them started meanwhile waits for it; its last line is the critic record command the round needs. The pictures are drawn on the machine's graphics card when it has one (else in software, as with PIXELRIVER_PLAYTEST_GPU=0), its name below every sheet; a loader is waited out up to 20 s before the title and each key state, and a title, a size's play shots or a key state that show no game (blank, or the loader still up) refuse the packet (exit 1, with why and the fix; the pictures stay in shots/, no judge.md is written). Exit 1 when the page did not load",
    boolean: CRITIC_BOOLEANS,
    load: () => import('./critic.mts'),
  },
  {
    name: 'critic',
    usage: 'critic scores [--round <n>]',
    summary: 'A logged critic round (default: the last) from polish/juice.md ## Critic pass: all 13 dimensions under their display names, each one below the bar with its biggest flaw, the bar and the count at it (no mean and no change from the round before: each round has its own critics), the look verdict of the target check while it is not complete, each critic\'s handoff logged under the round (how far they got, the ending seen or not, the top fun issue, the top bug), and the next round\'s planned changes (a "Next round:" line under the round, else its "Changes built:" line); post it to the owner right after each logged round',
    boolean: CRITIC_BOOLEANS,
    load: () => import('./critic.mts'),
  },
  {
    name: 'critic',
    usage: 'critic pick (--old <r<n>|check-<n>|folder> --new <r<n>|check-<n>|folder> [--moments <a,b>] | --result <k>)',
    summary: 'A blind pick between the last kept build and this one. It pairs the captures two packets hold under the same names (critic rounds r<n>, target checks check-<n>, or two folders), shuffles each pair into A and B, and writes .pixelriver/critic/pick-<k>/ (judge.md, pairs/) for one fresh judge that did not build the game; at most 8 moments, those the same in both builds left out, --moments keeps the names that hold a word. Which letter is which build stays in .pixelriver/critic/pick-keys/. The judge writes answers.json; --result <k> then says how many pairs each build won, why, and what to do next. Refused unless both say what drew them (a packet does, and a run\'s report.json beside its pictures) and it is the same renderer, or when they share no moment that differs. Still pictures only: an extra check for a late look pass, never the only one',
    boolean: CRITIC_BOOLEANS,
    load: () => import('./critic.mts'),
  },
  {
    name: 'critic',
    usage: 'critic record (--round <n> | --audit [--round <k> [--checks <n,…>]]) [--mode workflow|subagents|single] [--agents <n>] [--fallback "<why not a workflow>"] [--depth "<furthest point>" --ending seen|not-seen --top-fun "<…>" --top-bug "<…>"]',
    summary: 'Record which orchestration ran a critic round or the done audit. A flag left out comes from pixelriver/project.json orchestration.mode (for subagents or single with that record as the --fallback reason), else from the build\'s last critic or audit record (its mode, and its --fallback for the same mode), and, run as subagents, --agents from .pixelriver/agents.jsonl (a critic round: the critic runs since its packet; a done audit: the auditor runs since that last record); the output names each one taken, and a refusal names every flag still missing at once. Written to .pixelriver/critic/r<n>/record.json, or with --audit to .pixelriver/audit/record.json (--round <k> with --audit: re-audit k), in the shape pixelriver review log stores: the mode, how many agents ran (a workflow result says orchestration.agents; single is 1) and, for anything but a workflow, why (--fallback). pixelriver status and the final report show it, e.g. "critic 2: 3 subagents (workflows not opted in)". The record also keeps the commit it judged (a critic round: the commit of its packet; else HEAD) and the game files it covers, so pixelriver status shows it as historical once they change; for a critic round, the handoff of each critic from its scores file in the packet ("Depth: <furthest point>; ending: seen | not seen", "Top fun issue: …", "Top bug: …", "Own run: …"), printed per file and named when missing; a warning names a critic that shows no run of its own (no "Own run:", or one that says none: "none" quoted or not, "I did not run a playtest") and used under a third of its box (its "Elapsed:" line, else the agent ledger: the run whose notes file is that scores file, else the shortest critic run since the packet), whose coreLoop, controlsFeel and challengePacing come from stills, and an ending seen only in an injected setup, or by a critic with no run of its own, is recorded as not seen; --depth/--ending/--top-fun/--top-bug give one by hand for a critic that wrote none. For the scoped extra round after the round cap (its packet names window.extra.dims) it writes "Scoped round: <dimensions>" under the round in polish/juice.md, the mark lint reads the round by; for a look check made while the content was still being built, in a game with no target pictures (window.look; in a game no packet films, as the plan stands when it is recorded), it writes a "Look check:" line there, and that round uses up none of the critic rounds. --audit is refused before the stage is finishing (the done audit is Finishing 7), and reads the notes of the audit (.pixelriver/audit/notes.md, then notes-2.md of the follow-up auditor for the same commit; for a re-audit the newest reaudit-<commit>.md and its -2 file): a check it owes (every check of references/done-audit.md for a first audit; for a re-audit its --checks, else the checks its notes name) whose last line is not pass, fail or n/a ("not reached", "partial"), that has no line, or, for a check that blocks (1-8, 16), that only the lead\'s own line passes, records the audit as incomplete (pixelriver status shows it; lint done-audit-incomplete errors at Finishing while tech/verification.md ## Done audit says pass), and a "Result: pass" there is refused while they stand. A check an auditor failed (a fail among its lines for that check wins over its others) whose last line is the lead\'s and passes it or calls it n/a is printed with both lines and what clears it. The lead\'s lines: those not in the copy of the notes their auditor left at its stop (.pixelriver/audit/at-stop.jsonl), so a line rewritten in place is the lead\'s; with no copy, those below the auditor\'s last Elapsed: line or marked "(lead)". While one stands, a "Result: pass" is refused (audit-fail-overridden), and the record keeps it (overridden: lint done-audit-overridden errors at Finishing under a "Result: pass" until a later record clears it): a blocker (1-8, 16, or a 14 while a review finding is open or whose line says it blocks) until a fresh auditor re-audits it, never a known gap; any other check until the Known gaps: line of tech/verification.md ## Done audit names it or the lead\'s line cites a capture or run report made after the auditor stopped (--json: overrides, each check with whether it stands). A fail that no later line passes, an auditor\'s or the lead\'s own, refuses it the same way (any other check until the Known gaps: line names it), and the record keeps it (failed). Whatever the notes say, a "Result: pass" is refused while the game ships a file that is not cleared for commercial use (audit-licenses), and any other record keeps it as a failed check 16. stage=done needs this record (pixelriver project set --help)',
    boolean: CRITIC_BOOLEANS,
    load: () => import('./critic.mts'),
  },
  {
    name: 'audit',
    usage: 'audit ready',
    summary: "The done-audit blockers already known, listed before an auditor is spent. Each names the check it fails and what to do first. Checks 8 and 6: the production playtest (pixelriver playtest . on the production build) or the --prod behaviour run (pixelriver/audit/behaviour.json when the game has it, else any --prod script run but pixelriver/audit/touch.json) is missing, none started after the last change to index.html, src/ or public/ (a run dates from its run folder's stamp, taken before it builds, so a file changed while it ran leaves it stale), or the runs that did have not gone through every size --sizes auto names (each run counts for its sizes: a playtest size that loaded and captured, though another size of that run stalled or failed to load, a behaviour size whose steps passed; so they may run one size at a time). Check 6: a game with pixelriver/audit/touch.json (its touch controls; the starters ship it) also owes a passing --prod run of it, started after the last game change, at the phone sizes of the recorded orientation (a game without touch controls deletes that file and owes none); a note instead while a milestone was closed with --skip-playtest and no production run has loaded and captured here. Check 6 also: a behaviour run that stands but gives no input for 15 s after its last Play tap (its last round played with waits alone) is no full run, unless its script says why its player rightly gives no input that long (its top-level \"idle\": \"<why>\" field, such as a puzzle that waits): then a note for the auditor to judge that reason. A \"runs of the current code for the auditor\" note names the runs that stand (--json: runs). Check 8: the newest pixelriver perf hitch report is NOT green, or older than the last change to index.html, src/ or public/; a WebGL game with no measured report (none, or one on a software renderer) unless a milestone was closed with --skip-hitch. Check 16, from the rows of pixelriver audit receipts (one line per run and kind): a shipped file whose run's receipt does not verify (receipt damaged: pixelriver receipt verify <run>, then restore pixelriver/receipts/<run>/ as git has it), whose recipe run is not sealed (run open: pixelriver recipe status <run> says what it waits on, then pixelriver recipe advance <run> seals it) or is sealed and still owes its record (record owed: pixelriver recipe advance <run>), that changed since its run shipped it with no recorded step between, a hand record written in its place included (changed: to keep the edit, bring it into a run and have its result approved over the file; else fork the run), or whose result the person set aside after approving it (make it again and approve that over the file, or pixelriver provenance retire it); hand work, files made before receipts and receipts not on this machine never block. Also check 16: a shipped file that is not cleared for commercial use (pixelriver services licenses), and an asset file in public/ or src/ that no run, receipt or provenance record names (record how it was made with pixelriver made, or make it again through the custom recipe). Check 7: a ticked item cites a committed picture of the game older than its last change (lint evidence-picture-stale: a showcase or store shot of an older build). Check 2: the audio coverage over the runs is short on the current source (a shipped file never started or started only on an older build, a named sound never played or played only by older builds or dev runs before the last game change). Notes say what it could not check, and that a game with the playtest kit declares nothing to the PixelRiver Editor. Read-only; exit 1 while a blocker stands. The /pixelriver:done-audit workflow's reader runs it first",
    load: () => import('./audit.mts'),
  },
  {
    name: 'audit',
    usage: 'audit receipts',
    summary: "Each shipped file with a record or a receipt: whether it is still what its run shipped, and who approved it. Shipped is in the game (any path but .pixelriver/ and pixelriver/); a file outside the folders services licenses scans says so. Its match: result (the file its recipe run shipped), derived (made from that result by recorded steps: one-step commands, each reading what the one before made), changed (edited since, with no recorded step between; a record written by hand in place of a shipped result counts so), receipt damaged (its run's log or header does not verify: it vouches for nothing, and no approval is shown), run open (its run is not sealed), record owed (sealed, its record not written: pixelriver recipe advance <run>), by hand (a one-step command, or a record a person or agent wrote), no receipt (made before receipts) or not on this machine (its receipt is neither here nor committed). Each line names the run, the recipe with its revision, preset and aspect, who approved it (the person, a stand-in or the agent, and the rule) and whether that was this file or an earlier link (and when the person set the result aside after approving it, so the approval no longer stands), and each step's provider, capability and licence (the receipt's, else its card's for that capability and plan; not known when neither says); the counts end it. Then the files handed in to a run that is open, by run (--json: waiting), and under no record the asset files in public/, src/ and assets/ (build output left out) that no run, receipt or provenance record names, by folder, each with the command that hands its files in as a run (--json: unrecorded). Read-only; on a clone it reads the committed receipts; --json has every row in full",
    flags: [],
    load: () => import('./audit.mts'),
  },
  {
    name: 'compare',
    usage: 'compare <capture> <target> [--at <name>=x,y,w,h[/x,y,w,h]]… [--out sheet.png] [--height N] [--palette <file|hexes>]',
    summary:
      "A capture-vs-target sheet and numbers on the axes pixels can tell. The first line names each axis over its limit, the sheet too: open it, since the numbers measure colour, not quality. --at compares one thing in both: its box in pixels of the capture, and after a slash of the target where it sits elsewhere (its median and bright-end colours, and both crops enlarged on the sheet; repeatable, at most 12). The sheet has the capture left and the target right, each with its 8 most common colours as swatches (default .pixelriver/compare/<capture>-vs-<target>.png). The limits: brightness, contrast and saturation 0.1 off the target's, density 30%, palette distance 0.15, dither 0.03 and speckle 0.02 where they are the look's to match, a region empty where the target is busy, an accent colour lost. The axes: brightness, contrast, saturation (of the lit pixels, HSV value 0.15 or more: a near-black background's faint tint is no colour), the near-black share (HSV value under 0.15: the background of a glow-on-black frame, its own axis), visual density (edges between runs of 2+ pixels: objects and materials), the ordered-dither share (the pixel kit's ditherStats where the pattern repeats: a checker, a grid, a Bayer ramp, never noise; a style's choice, on its own axis), the speckle share (isolated single pixels and random dots no ordered pattern holds: noise, never a way to raise density), a 3x3 region density readout that flags regions empty in the capture but busy in the target, palette distance (over the lit colours, near-black left out, and both ways: a colour either picture holds with nothing near it in the other counts, so a lost hue reads; above 0.15 the palettes visibly differ; when both frames are 70% near-black or more a line says so and lists each one's lit colours), and the accents: the strong-colour share (HSV saturation >= 60%, value >= 70%) and, for each hex under Reserved signals on art/direction.md, its share of each picture (pixels within OKLab 0.1 of it), with an \"accent lost\" line when the target holds a colour one (0.1% of its pixels or more) and the capture's share is near zero (under 15% of the target's), or the strong colour has collapsed: a muted accent reads as a number while saturation and palette distance still match. Its advice names the post pass (wash, fog, desaturation) only for a painted or 3D style; a share under half the target's is \"lower\" (fewer on screen, or muted), and a pale hex (HSV saturation under 40%: a white arrow) also counts the background, so its share is information. Every line of the section counts (- #RRGGBB name: what it means; numbered items, table rows and paragraphs too), and a section with no hex is said so. The dither and speckle advice is pixel art's in a pixel-art game (the pixel-art trait, a copy of the pixel kit, or a style drawn on a pixel grid) or a style that dithers by default; another vector, ink, paint or 3D game gets the dither numbers as information, and outside a game the advice says which part is for pixel art. Both pictures may be PNG, JPEG, WebP or GIF (the last three through Playwright's Chromium); a lossy picture is named, and its dither, speckle and density numbers carry some of the compression (the dither and speckle callouts are left out then). The numbers are measured at the game's logical height: --height N, else a pixel-art game's own (src/core/constants.ts VIEW.pixelShort, or the WxH on art/direction.md Resolution and on-screen sizes, at the capture's whole-number scale), the capture sampled nearest-neighbour and the target box-filtered; with neither, both are box-filtered to at most 720 px. --palette <file|hexes> (art/direction.md: its placed colours) measures the target as the frame would draw it, nearest neighbour and snapped to the game's colours: the numbers of a generated target, whose colours sit on no palette (box-filtered by a ratio that is not a whole number, its dither axis counts the blend, and the output warns, unless the game's style is drawn on no pixel grid and dithers nothing: then it gets neither that warning nor the pixel-art --height hint). Cues for your own look at the sheet (silhouette, composition, lighting and UI legibility are judged by eye); write the gaps to art/direction.md ## Target match (Axis | Gap | Game change)",
    load: () => import('./compare.mts'),
  },
  {
    name: 'diff',
    usage: 'diff <a.png> <b.png> [more frames…] [--out strip.png]',
    summary:
      "Frames side by side with what changed between them. Two or more PNG frames of one size, in the order given, laid out as a motion strip: each frame labelled +0 f, +1 f, …, then a difference tile (the first frame darkened, every pixel that changes between one frame and the next marked pink) and the largest share of the frame that changes between two neighbours, or \"still\" when nothing does (default .pixelriver/diff/<first>-vs-<last>.png). For motion two stills cannot show apart: flame flicker, an idle bob, a hit flash, water. Take the frames at one size (pixelriver playtest script screenshots, a critic packet's shots), or crop the same region of each first (pixelriver zoom --rect); the share counts every changing pixel (particles, a HUD timer), so look at the strip for what moves",
    flags: ['out'],
    load: () => import('./diff.mts'),
  },
  {
    name: 'scene',
    usage: 'scene set <scene> [--from-state <state>] [--kind <kind>] [--milestone M<n>] [--script <file.json>] [--shot <name>] [--stop-gain <n>|default --why "<words>"] [--captures <a.json,b.json>|none]',
    summary:
      "Start or change a scene review (not pixelriver scenario; kept in the committed pixelriver/targets/scenes.json). A scene is reviewed against a locked lead (pixelriver/wiki/art/targets/<state>.png, the scene's name unless --from-state; an unknown one is refused with the locked list). --script and --shot name the playtest script and screenshot that frame the lead (the shot defaults to the script's first screenshot). With no rule of its own, two full rounds in a row each gaining under 0.5 on one known renderer make scene record say so and ask for the user's rule (hands-off: a decision, recorded); --stop-gain <n> --why \"<the user's words>\" sets the scene's own, kept word for word (--stop-gain default clears it). Re-renders the scene's wiki page when it has one, warns about regions drawn on another lead (a --from-state move keeps them until they are redrawn), and names the import that attaches captures to rounds recorded without one. --captures <a.json,b.json> (at most 12 playtest scripts in the game; none clears them) is the capture set pixelriver scene packet runs beside the framing script. --milestone takes M3, m3 or 3",
    boolean: SCENE_BOOLEANS,
    load: () => import('./scene.mts'),
  },
  {
    name: 'scene',
    usage: 'scene regions <scene> [--add <name>=x,y,w,h [--px] [--game-rect x,y,w,h] [--note "<text>"]] [--remove <name>] [--hero <name> --techniques "<a>, <b>"|none [--closeup <setup scenario>] [--crop region|frame]] [--capture <png>] [--only a,b] [--out <dir>] [--profile rows|cols <region> [--bins <n>]] [--halo <region|x,y> [--radii 0,4,8,…]] [--shot <name>]',
    summary:
      "Name the parts of a scene that matter and measure them on a capture against the lead. Parts: --add, repeatable (fractions of the lead, or --px in its pixels; at most 40; a scene not started yet starts on its lead); the capture is fit by the short side with the long side centred (the fit and resampler of pixelriver zoom --match): each region's luma mean and p10/p50/p90/p99 (BT.601 full range, what ffmpeg format=gray gives), mean colour with chroma C* and hue, detail (the mean luma step between neighbouring pixels, on same-size crops) and closeness 0-100, higher is closer: 100 - 3 x (tone + colour + detail), with tone the mean |difference| of luma p10, p50 and p90 in points of 100, colour the a*b* distance of the mean colours and detail min(10, 10 x |ln of the detail ratio|); then a whole-frame row and the worst region. A region the capture clips is compared over the part it shows, on both sides. The capture is --capture, else the latest recorded round's (whose closeness it keeps), else the newest run of the scene's script and shot anywhere under .pixelriver/ (playtest runs and --out captures), each named with its renderer. Each region keeps the lead it was drawn on: one drawn on another image (a relock, a --from-state move) is flagged, and rounds leave it out, until it is redrawn (--add with its name) or removed. Writes the crop pairs (t-<region>.png lead, c-<region>.png game, the same size), sheet.png and regions.json to .pixelriver/scene/<scene>/regions/<capture>/ (--out <dir>: into a reviewer packet). No named regions: the 3x3 thirds. --game-rect x,y,w,h (with one --add; fractions of the capture, or its pixels with --px and --capture) is where the game shows a region whose layout differs from the lead's: the capture is measured there. --profile rows|cols <region> prints the region's luma per row (mean/p90) or column bin, and --halo <region|x,y> (x,y in pixels of the capture) the mean luma per ring around a light (each image's centre moved to its brightest 5x5 spot within 12 px; radii 0,4,8,12,16,24,32,48,64 or --radii), for the lead, the capture and, with --since, prev; a run folder's screenshot is --shot, else the scene's. --hero <name> --techniques \"<a>, <b>\" makes a named region a hero element (water, fire, smoke, hair: what the look stands on): --closeup <setup scenario> is the state pixelriver scene packet takes its strip at (--crop region|frame: region by default when that state is a framing state or another hero's too; the reply says which and why), and its target scores, once its techniques are judged, are capped at 4 while a technique is absent and 7 while one is partial (--techniques none clears it). Cues for the crop pairs, never a score",
    boolean: SCENE_BOOLEANS,
    load: () => import('./scene.mts'),
  },
  {
    name: 'scene',
    usage: 'scene regions <scene> --since <prev png|run folder|r<n>> [--capture <new>] [--shot <name>] [--grid 6x4] [--noise <png|folder>] [--accept <cell>="<why>"]… [--all] [--out <dir>]',
    summary:
      "The whole-frame regression check before a look wave's commit: prev and new (PNGs, playtest run folders paired by screenshot name, or r<n>) measured cell by cell (a grid of g<row><col> cells, at most 10x10; the named regions; HUD cells named hud-*) against the lead at the shot framed like it, other shots prev against new. A cell is flagged when it moves away from the lead by more than luma 6 (p50/p90), warm/hot 1.5 points, detail 30%, C* 6 or hue 35 degrees (luma 9 with no lead); a HUD cell also when its C* is 10 off the lead's. --noise (a second capture of prev's build) marks what changes on its own, either way; a flag there is noise only within that change plus the threshold. --accept <cell>=\"<why>\" records an intended change in pixelriver/targets/scenes.json for that pair of captures (a bare cell: the lead's shot; others <shot>:<cell>; a HUD colour: for the lead while it stays). With no --capture: the newest run of --since's script captured after it (never the noise capture), else refused. Exit 1 while a flag is neither noise nor accepted, or prev and new ran on different renderers. Writes sheet.png (lead | prev | new) and regress.json to .pixelriver/scene/<scene>/regress/<prev>--<new>/",
    boolean: SCENE_BOOLEANS,
    load: () => import('./scene.mts'),
  },
  {
    name: 'scene',
    usage: 'scene record <scene> <review.json|packet folder> [--round <n>] [--capture <png>] [--shot <name>] [--by "<who>"] [--commit <sha>] [--renderer gpu|swiftshader] [--replace]',
    summary:
      "Record a lens review round of a scene: review.json in any shape reviewers wrote ({ groups: [{ result: { lenses } }] }, [{ group, lenses }] or { lenses }; each lens named by its number or its scene-review.md title; an unknown or twice-scored lens is refused, a missing one listed). The round (default: the next number) keeps the scores, the mean, the gap counts, the top gaps at priority 7+, the renderer (--renderer, else the playtest report.json beside the capture, else the one beside a PNG with the capture's bytes) and the region closeness; the review and its capture (--capture, else <shot>.png or *-<shot>.png beside the review; with --replace and no new capture, the round keeps its own capture, renderer and regions) are copied to .pixelriver/scene/<scene>/r<n>/ once every check has passed, so a refused record writes nothing. Re-renders the scene's wiki page (pixelriver/wiki/targets/<scene>.md), writes one log line, and prints the change from the round before over the lenses both scored (flagged when the renderer changed or is unknown, or a round is scoped: not like for like), the Game Targets aim and the stop rule: two full rounds in a row (every lens scored; scoped rounds are shown, never counted) each gaining under the scene's stop gain (default 0.5), counted only between rounds on one known renderer",
    boolean: SCENE_BOOLEANS,
    load: () => import('./scene.mts'),
  },
  {
    name: 'scene',
    usage: 'scene record <scene> --import <folder> [--shot <name>] [--renderer gpu|swiftshader]',
    summary: "Record hand-run review rounds from a folder of r<n>/ folders. Every r<n>/review.json under it (e.g. .pixelriver/review-old), oldest first, each by its own number with its capture (<shot>.png or *-<shot>.png in r<n>/: --shot, else the scene's; when the round folders hold PNGs and no shot is known, the import is refused with the --shot that fixes it); a round already recorded under that number is replaced, so an import rebuilds them. Prints each round, the aim and the stop rule. pixelriver status's Look: line names hand-run rounds that are not records yet, with this command. With no stop rule of the scene's own it never says the rule is met: it says none is set, what the default would say, and the pixelriver scene set <scene> --stop-gain <n> --why \"<the user's words>\" that sets one",
    boolean: SCENE_BOOLEANS,
    load: () => import('./scene.mts'),
  },
  {
    name: 'scene',
    usage: 'scene gaps <scene> [--round <n>] [--lens 03,04 | --group frame|world|moves|play] [--min <priority>] [--out <file.md>]',
    summary: "A recorded round's gaps (default the latest round) as a helper brief, highest priority first: each with its lens, part, the target's and the game's measured values, the technique and the method; --out writes it for a helper",
    boolean: SCENE_BOOLEANS,
    load: () => import('./scene.mts'),
  },
  {
    name: 'scene',
    usage: 'scene status [<scene>]',
    summary: "Where scene reviews stand: per scene the latest round's mean and change, the gaps at priority 7+ and the worst region, then hand-run review rounds under .pixelriver/ that are not records yet (with the command that records them); with a scene, its rounds, each lens's score per round, region closeness, the Game Targets aim and the stop rule (\"stopped (decision <page or record>)\" once the user's answer is recorded: scene close, targets decide, a decision page, a log.md Decision line or a commit the log names), and a plateau section when the last three rounds each gained under 0.2 or the stop rule fired: per region and lens what stopped, still moves or swings, the gaps that recur, and the likely reading (method ceiling, review loop, noise) with the next move",
    boolean: SCENE_BOOLEANS,
    load: () => import('./scene.mts'),
  },
  // scoped expert passes (owner idea 2): ./scene-pass.mts
  {
    name: 'scene',
    usage: 'scene open <scene> --kind level|area|feature|family|character|boss|screen|effect [--title "<name>"] [--milestone M<n>] [--from-state <locked lead>]',
    summary: "Open a scoped expert pass at any point in the build. For a new level, area, feature, asset family, character, boss, screen or effect: the scene record in pixelriver/targets/scenes.json (kind, title, milestone, its lead: --from-state adopts a locked lead, else the one named like the scene, else none yet), one plan task under the milestone (\"<Title> scoped expert pass … — accept: pixelriver scene close <scene> succeeds\"; a second open finds it), the Game Targets that already cite the lead, the experts by kind (the scene-review lenses: every lens for a level or area, fewer for a character, family, screen, effect or feature; plus the critic dimensions of a scoped critic round for a feature, boss, screen or effect) and the kind's scoped interview questions, with what the project's control says to ask. Logs it. Graybox and mechanics go ahead meanwhile; its art waits for its lead (pixelriver-target-art references/scene-pass.md)",
    boolean: SCENE_BOOLEANS,
    load: () => import('./scene.mts'),
  },
  {
    name: 'scene',
    usage: 'scene scope <scene>',
    summary: "The scene's scoped interview, prefilled. Its questions (an area or level: which shot the lead sets, what is in scope, palette and light, what stays, the aim, the stop rule, budgets; a feature, screen, effect, character, boss or family: 4-7 of its own), each question prefilled from facts (the lead and its caption in art/direction.md, the wiki lines that name the scene, the Game Targets that cite it, the aim, the stop rules in scenes.json and the owner's words in brief.md, project.json's budget, control, orientation and aspects, the scenarios that name it) with its sources, and per question ask the user or assume (control close: ask all; normal: ask what the facts do not answer; hands-off: ask none)",
    boolean: SCENE_BOOLEANS,
    load: () => import('./scene.mts'),
  },
  {
    name: 'scene',
    usage: 'scene note <scene> --q <n|key> "<answer>" [--by user|agent]',
    summary: "Record an answer of the scoped interview. It goes on the scene and, word for word, in a \"Scene: <Title>\" block of pixelriver/sources/brief.md (made on the first answer, extended after): --by user for the user's words, agent (the default) for your own answer, marked an assumption. A question noted again keeps the newest on the scene; then the still-open questions, or the pass's next command",
    boolean: SCENE_BOOLEANS,
    load: () => import('./scene.mts'),
  },
  {
    name: 'scene',
    usage: 'scene show <scene>',
    summary: "Where a scene's pass stands, derived from facts every time: opened, interview noted, lead locked, targets with regions (pixelriver targets add --scene), asset plan covering every target, framing (scene set --script), reviewed (a scene round, or a critic round since it opened for a feature or effect), scored (every target), met (the aim, its stop rule, or a recorded call), closed; each stage met, open or skipped (a scene made before scene open skips what it never had), notes (targets without a region), and the one next command",
    boolean: SCENE_BOOLEANS,
    load: () => import('./scene.mts'),
  },
  {
    name: 'scene',
    usage: 'scene assets <scene> [--add "<need>" --source reuse:<what>|method:<how>|bakeoff --why "<why>" [--for <region|GT-id>,…] [--aspect <aspect>]] [--remove <n>]',
    summary: "The scene's asset plan, recorded before building: each need with its source (reuse: an existing asset, kit or service that made its kind; method: one credible method; bakeoff: 2-3 credible methods differ, opened with the printed pixelriver bakeoff new <aspect> and shown linked once .pixelriver/bakeoffs/<aspect>/ exists), why, and the regions or targets it is for (else matched by words); prints the table and flags every scene target no entry covers",
    boolean: SCENE_BOOLEANS,
    load: () => import('./scene.mts'),
  },
  {
    name: 'scene',
    usage: "scene close <scene> [--why \"<the user's words, or your reason>\" --by user|agent]",
    summary: "Close a scene's pass: refused until it is met (every target scored and together at the aim, the default one too: pixelriver targets aim --help; its stop rule met, or a stop decision after the last pass that scored its targets); --why with --by records the call to close it now. Logs it and names the plan task to tick",
    boolean: SCENE_BOOLEANS,
    load: () => import('./scene.mts'),
  },
  {
    name: 'scene',
    usage: 'scene variants <scene> --knob <set.path>=<v1>,<v2>[,…] [--knob …] [--max <n>] [--gpu] [--ticks <n>] [--script <file.json> --shot <name>] [--seed <n>] [--url U | --cmd "<dev cmd>" --port N | --preview [--reuse-build]] [--dir <game dir>] [--out <dir>]',
    summary:
      "Try tuning values side by side: every combination of the --knob values (the playtest editor's knobs, \"set.path\" as defineKnobs names them; values as JSON when valid, else text such as #a8b1ba; at most --max, default 6, up to 16, refused past it) in ONE page load of the scene's recipe (its script, run up to its shot, the clock paused, the seed fixed; --script/--shot the first time remembers them). At the shot each variant is set (editor batch setKnob), repainted, shot and reset; a knob that shows only while the game runs (whilePaused: false, or --ticks) gives every shot, the base too, the same ticks from one saved state. The base is shot again before the variants (the noise floor) and after them (the knobs went back). A variant whose frame matches the base within that noise is reported as no effect (knob not wired), one matching an earlier variant as its duplicate, and a knob that changes no frame is named; the rest are ranked by closeness to the lead (pixelriver scene regions' numbers: overall the mean over the named regions, else the thirds) and per region, with the noise in closeness points. An unknown knob is refused, listing the game's knobs. Runs on the frozen --preview build while helpers in the ledger edit code; --gpu (or PIXELRIVER_PLAYTEST_GPU=1) renders on the GPU. Once its options and game target are checked (one it cannot serve, such as a Babylon Lite game or a --url that is not http(s), is refused at once) it waits (up to 15 min, then refused: browser-busy) while the scenario gate or another browser run of the game runs, and records itself in .pixelriver/locks/browser-<pid>.json until its browser closes, so a gate or capture started meanwhile waits for it. Writes the shots, crops/<variant>/, sheet.png (a row per region: lead | base | each variant with its closeness) and variants.json to .pixelriver/scene/<scene>/variants/<stamp>/",
    boolean: SCENE_BOOLEANS,
    load: () => import('./scene.mts'),
  },
  {
    name: 'scene',
    usage: 'scene variants <scene> --hide "<name or path>[,...]" [--hide …] | --bisect <region|frame> [--shots <n>] [--gpu] [--script <file.json> --shot <name>] [--seed <n>] [--url U | --cmd "<dev cmd>" --port N | --preview [--reuse-build]] [--dir <game dir>] [--out <dir>]',
    summary: "Hide and measure (three.js games): find the object that draws or blanks a part of the frame. In one page load of the recipe at its shot (clock paused, seed fixed), each --hide hides the named objects of the scene the game draws (the three probe's scene handle; a name, or a path from the scene down such as World/Backdrop/plane, #n for an unnamed child), repaints, shoots and scores the regions against the lead as knob variants are (a hide that changes nothing is said); --bisect <region|frame> hides halves of the scene's top-level children, follows the half whose hiding brings that region closer to the lead and goes down until the one object is named (a child replaces its parent only when it keeps over half of its gain), or the objects that blank it only together, such as one added twice (the objects whose hiding changed nothing are hidden together with those of the levels above, then shown back by halves, at any depth; then those of every level together; quiet groups are opened last, and a group in the set is opened to the copy inside), with each step's share of the region changed; what a camera or a light holds is bisected, never the camera or light itself; --shots <n> is its budget (default 48, at most 400): a run out of shots, with or without a find, names what it did not check and never says nothing blanks it. A page with no three.js scene is refused (2D games: --knob). Once its options and game target are checked (one it cannot serve, such as a Babylon Lite game or a --url that is not http(s), is refused at once) it waits (up to 15 min, then refused: browser-busy) while the scenario gate or another browser run of the game runs, and records itself in .pixelriver/locks/browser-<pid>.json until its browser closes, so a gate or capture started meanwhile waits for it. Writes .pixelriver/scene/<scene>/hide|bisect/<stamp>/",
    boolean: SCENE_BOOLEANS,
    load: () => import('./scene.mts'),
  },
  {
    name: 'scene',
    usage: 'scene fit <scene> --config <fit.json> [--gpu] [--dir <game dir>] [--reuse-build] [--url U] | --apply <proposal.json>',
    summary: "Fit up to four editor knobs to the scene's lead. Applying the result is a separate step. --config names a JSON file (keep it with the targets, e.g. pixelriver/targets/fits/<scene>.json): { schemaVersion: 1, scene, knobs: [{ id, min, max, step } (a numeric lattice min + k * step, at most 1001 values) or { id, values: [...] } (up to 16 numbers, booleans, colours or text)], training: [{ scene, weight }] (1-4 scenes, each framed by its own recipe and lead), validation: [{ scene }] (0-4 scenes with captures of their own), limits: { maxCandidates (64, up to 128), maxCaptures (256, up to 1024), maxSeconds (300, up to 600), maxPasses (4, up to 8) }, acceptance: { minimumGain (1), maxRegionDrop (1) } in closeness points, saveFile (the knobs' JSON file sink), ticks }, checked strictly before any wait or browser starts, as is the game target (one it cannot serve, such as a Babylon Lite game, a --url that is not http(s) or a missing --dir, is refused at once). Then it waits (up to 15 min, then refused: browser-busy; a Ctrl+C in the wait ends it, nothing run) while the scenario gate or another browser run of the game runs, and records itself in .pixelriver/locks/browser-<pid>.json from its build until its browser closes, so a gate or capture started meanwhile waits for it. On a frozen build (the preview build of a game with a dev script, else the game folder as it is; --url runs are exploratory) each training scene's base is shot twice (a third time when they differ: the noise), then a deterministic coordinate descent tries five evenly spaced lattice points per numeric knob and halves the radius each pass, and every value of a discrete knob; a candidate counts only when the editor kept its values, its frame changed and no named region dropped past max(maxRegionDrop, its noise); the search moves to one that gains at least max(minimumGain, the noise, 1), and the winner is the best one measured that gains that much over the start. The winner is measured again against the restored base and checked once on each validation scene (never a second objective); every knob goes back and the restored frame is compared with the base. Outcome: candidate (an applicable proposal), no-improvement, validation-failed or exploratory (exit 0); refused, error or incomplete (exit 1). Writes fit.json, proposal.json, sheet.png (lead | base | selected per scene, then each region) and its shots to .pixelriver/scene/<scene>/fit/<stamp>/; edits no file of the game. --apply writes an eligible proposal's values into the saveFile (every other key kept) after checking the configuration, the sources, recipes, leads, regions and that file are as they were, and leaves applied.json beside it; it starts no browser and never waits, commits nothing and records no review",
    // its own booleans (FIT_BOOLEANS in ./scene-fit.mts): the CLI names only these when it refuses a flag
    boolean: ['gpu', 'reuse-build'],
    flags: ['config', 'apply', 'url', 'dir'],
    load: () => import('./scene.mts'),
  },
  {
    name: 'wave',
    usage: 'wave start "<item>; <item>[; <item>[; <item>]]" [--scene <s>] [--base <png|run folder>]',
    summary:
      "Start a short look wave (the wave rule: 2-4 items, a full scene review every 2-3 waves; aim 20-30 min) in .pixelriver/waves/waves.json: its items, the scene (--scene, else the only one), the base commit, the start time, a copy of the base capture (--base, else the newest run of the scene's recipe) and a copy of every file already changed, so a revert restores the wave's start. Refused while another wave is open, outside git, or with no capture of the scene",
    boolean: WAVE_BOOLEANS,
    load: () => import('./wave.mts'),
  },
  {
    name: 'wave',
    usage: 'wave check [--capture <png|run folder>] [--noise <png|folder>] [--accept <cell>="<why>"]… [--grid 6x4] [--shot <name>] [--all] [--out <dir>]',
    summary: "The scene's regression check (pixelriver scene regions --since) against the open wave's base capture: the new side is --capture, else the newest run of the recipe captured after the base; regressions per named region and grid cell, and each region's closeness to the lead before and now (recorded for the owner line). Exit 1 while a flag is neither noise nor accepted",
    boolean: WAVE_BOOLEANS,
    load: () => import('./wave.mts'),
  },
  {
    name: 'wave',
    usage: 'wave keep [--files <a,b> | --staged] [-m "<message>"] [--all-tracked] [--wiki-unchanged "<page|all>: <why>"] [--no-learnings "<why>"] [--jobs N] [--preview [--reuse-build] | --url U | --cmd "<dev cmd>" --port N] [--dir <game dir>]',
    summary: "Commit the open wave through the normal scenario gate (pixelriver scenario run --all --commit --wave <n>): refused before the run without a clean check or when a wave file changed after the capture it compared; stages the files the wave changed (--files: only those; --staged: only what you staged; the files a helper still out holds are left out, and keep refuses while a helper's files cannot be told) and unstages them again when the gate does not commit; the message is built from the items and the region changes unless -m. After the commit: \"tell the owner:\" one line (the items, kept, the region deltas, the gate, one capture path) and the scene-review cadence (\"scene review due\" once the waves kept since the scene's latest recorded round reach it)",
    boolean: WAVE_BOOLEANS,
    load: () => import('./wave.mts'),
  },
  {
    name: 'wave',
    usage: 'wave revert [--files <a,b>] [--dry-run] [--why "<what the eye saw>"]',
    summary: "Put back the files the open wave changed, and only those: tracked files from its base commit (git restore --source, never git reset --hard), files already changed at its start from their start copy and index, new files removed; records written meanwhile (pixelriver/wiki/, pixelriver/targets/) stay unless named; each file's wave version is kept under .pixelriver/waves/w<n>/reverted/. --files reverts some (the wave stays open); refused when HEAD moved since the start unless the files are named; a kept wave is undone with git revert <sha>. --dry-run lists them",
    boolean: WAVE_BOOLEANS,
    load: () => import('./wave.mts'),
  },
  {
    name: 'wave',
    usage: 'wave [status [<n>]]',
    summary: "The open wave (items, minutes against the 20-30 aim, the last check) or the latest one's owner line, and the cadence",
    boolean: WAVE_BOOLEANS,
    load: () => import('./wave.mts'),
  },
  {
    name: 'wave',
    usage: 'wave cadence [<waves>] [--scene <s>] [--why "<the owner\'s words>"]',
    summary: "The scene's full-review cadence: every <waves> kept waves (1-6, default 3), in pixelriver/targets/scenes.json (review.every, with the words that set it); with no number, the cadence and the waves kept since the latest round",
    boolean: WAVE_BOOLEANS,
    load: () => import('./wave.mts'),
  },
  {
    name: 'scene',
    usage: 'scene packet <scene> [--round <n>] [--lenses 01-04,09|<group>] [--since "<what changed>"] [--gpu] [--url <served build>] [--minutes <n>] [--replace]',
    summary:
      "A scene review round for fresh reviewers in .pixelriver/scene/<scene>/r<n>/: the capture set (the framing script and pixelriver scene set --captures) run on a frozen build, a run that ends on the title or a menu while it set a state up retried twice; the lead, target | game crop pairs of the named regions and their numbers; the close-up set (characters lit and grey at 60%+ of the frame height, hold tiles graded by pixelriver hold check's tolerances, every hero region's strip at frames 1, 15, 30 with a difference tile of what changes; a hero with no close-up state listed missing); the installed lens pages copied; since.md, previous.md, targets.json (the scene's Game Targets); one brief per lens group and workflow.js with every path inline (1-4 pixelriver:scene-reviewer agents, 1 Fill reviewer only for unscored lenses, at most 6). Claude Code: run it with the Workflow tool's scriptPath; elsewhere, or without workflows, hand each brief to a fresh reviewer. Then pixelriver scene record <scene> <packet folder>; recording a round again (--replace) replaces its scene pass; a lens with no 0-10 score is left out with a note; the specialists' target and hero scores stand over the Fill reviewer's. Before its build it waits (up to 15 min, then refused: browser-busy) while the scenario gate or another browser run of the game runs, and records itself in .pixelriver/locks/browser-<pid>.json until its browser closes. It draws on the machine's graphics card when it has one (--gpu says so in a warning when it has none), waits a loader out up to 20 s, and refuses a round whose framing shot, or every shot of a script, shows no game (blank, or the loader still up), the last packet kept",
    boolean: SCENE_BOOLEANS,
    load: () => import('./scene.mts'),
  },
  {
    name: 'scene',
    usage: 'scene page [<scene>] [--png] [--out <dir>] [--no-browser]',
    summary:
      "The user's look-progress page, from pixelriver/targets/scenes.json: the target beside the latest capture with every round's capture, scores per discipline over rounds, how close each named region is over rounds, hero elements, the open gaps and the Game Targets line; written to .pixelriver/scene/page/ (opens from disk; pixelriver scene record rewrites it) and served on a port of its own that reloads when a round is recorded, its link printed last. --png writes progress.png (900 px wide, the whole page) for the user, and with --no-browser serves nothing; --out <dir> writes elsewhere and serves nothing; <scene> opens the page at that scene (every scene's files are written); --out refuses a folder holding other files",
    boolean: SCENE_BOOLEANS,
    load: () => import('./scene.mts'),
  },
  {
    name: 'ship-check',
    usage: 'ship-check [--dist dist] [--src folders,files] [--finishing]',
    summary:
      'The mechanical ship checks on the production build and the source; exit 1 on any error: no playtest kit (__playtest) or "pixelriver" string in the build except the PixelRiver credit (the official badge and logo files, by content, and paths to them; the words "Made with PixelRiver" as visible text or an image\'s alt, aria-label or title; beside them a translation, the site\'s name and the link to https://pixelriver.ai; the starters\' notice line; a source map\'s comments of its source), and a file or path with an official file\'s name but not its content is reported as changed or converted; credit-missing when no page, script, stylesheet or JSON file shows the credit in those forms: a warning, an error at the final ship gate (--finishing, or pixelriver/project.json stage finishing or done) unless a recorded exception, ship.credit="<why>" (a project with no screens of its own, or written terms from Pixel River Inc.: the owner\'s words, never the agent\'s), keeps it a warning; credit-words-only (a warning) when the build shows the words or a label alone and holds no official file; no page-URL read (location.search/.hash/.href, the location object as a value, document.URL/baseURI) left in the build: Vite drops DEV-only code (if (import.meta.env.DEV) { … } or stmt, if (!import.meta.env.DEV) return …, DEV && …, DEV ? … : …, a const alias, a module imported only in DEV code), so a read that ships is not dev-only; a deliberate player-facing one needs pixelriver/project.json ship.urlParams="<why>"; a read the searched source does not explain is an error until you pass --src or name the dependency (ship.urlDependency="<package>: <why>"); when the game\'s URL or global prompt() input ships, every HTML write built from a value (innerHTML, insertAdjacentHTML, document.write, srcdoc, DOMParser, { innerHTML: … }, \'…\'.replace(…, value)) is an error (otherwise a warning to check); the starter\'s placeholder head left in index.html (template-defaults: the "Template defaults" comment, grey favicon, theme-color, page background), a locked VIEW.orientation with no data-rotate element (turn-phone) and a BINDINGS action the game reads without a PAD_BUTTONS entry or a touch control (input-coverage; the game\'s own button helpers count, and what it gives menu.over() to draw) are errors; ship.templateColors="<why>" keeps a deliberate grey and ship.inputCoverage.<action>="<how>" an action read another way, as warnings. The words lint over text a player can reach (words-residue and words-zero are errors; words-stock, words-drift and words-default-name warnings; ship.words.<rule>="<file:line or phrase>: <why>" answers one finding); automation-branch (game code that reads whether it is being driven; ship.rendererFallback="<why>" records a renderer read that only lowers quality) and kit-edited warnings; third-party code (vendor/, third_party/, *.min.js, .js under lib/, one-line bundles) is searched by neither; the download weight (a weight: line, source maps not counted; weight-total is an error above 60 MB unless ship.weight="<why>"); every ship.* waiver listed at the end (waiver-cap above five that silence an error). Source: index.html\'s scripts and what they import, plus src/ (the whole project without an index.html entry). Build first (npm run build or pixelriver playtest .)',
    boolean: ['finishing'],
    load: () => import('./ship-check.mts'),
  },
  {
    name: 'audio',
    usage: 'audio levels [<dir|files>…] [--dir <game folder>] [--kind music|sfx|ambience] [--jobs N] [--json]',
    summary:
      "Loudness per audio file (default: the project's public/ and src/) from ffmpeg's ebur128 filter (run with the ffmpeg card's program (as pixelriver run --app ffmpeg finds it)): integrated LUFS and true peak (dBTP; a mono file counts as played on both speakers; a file under 0.4 s is measured looped), the kind (music by name or 20 s or more, ambience by name, else sfx; --kind forces one) and flags: music outside -16 ± 2 LUFS, a true peak above -1 dBTP, variants of one sound (name-1, name-2 …, one format each) spread more than 4 LU, a silent or inaudible file (peak at most -70 dBFS; not when its name says silent, silence, blank, empty, mute or unlock), music too quiet to measure. Each flagged file gets a trim in dB and a volume factor to multiply where the game plays it (never pushing a peak above -1 dBTP; a silent or too-quiet file is re-exported instead). Saves .pixelriver/audio/levels.json in a project; exit 1 when a file is flagged or could not be measured. With no files named, the game folder (--dir, else the one the runs' build copies came from) is read as audio coverage reads it (its public/ and src/, else every audio file in it). A game folder with no audio file, whose runs under .pixelriver/ fetched none and heard named sounds, synth starts or sound, makes its sound in code: no ffmpeg is needed, and the mix at the speakers stands in (the audio probe's tap: sample peak, approximate loudness, each named sound's level; an <audio> or <video> element outside Web Audio is heard beside its own output, and the line says what the mix covers), taken from the real-time run on the current source that sounded longest (kit runs and older builds are named and left out); exit 1 when any of those runs peaks over -1 dBFS. With no such evidence, or runs that fetched audio files from another folder, it errors and names the folder to give",
    boolean: AUDIO_BOOLEANS,
    load: () => import('./audio.mts'),
  },
  {
    name: 'audio',
    usage: 'audio coverage [<report.json|run folder>…] [--since <date|90m|6h|2d|report>] [--build current|<key>] [--dir <game folder>] [--write] [--json]',
    summary:
      'The shipped audio files that playtest and scenario runs started, over several runs (their report.json audio blocks; no reports named: every report under .pixelriver/, and --since keeps the newer ones). The union is set against the audio files the project ships (public/ and src/), with one path form everywhere ("audio/x.ogg" from a build and "public/audio/x.ogg" from a dev server are one file). Reports are grouped by the build they ran on (the build key in the report: prod-<inputs hash>, …), each build\'s own union is listed, and a file only builds older than the current source started is named and counted as unproven (reports with no build key, such as dev-server runs, still count); --build current keeps the builds of the current source, --build <key> one build. Each report that added to the union is listed with the files and named sounds it started first, and one line counts the rest against the whole set ("4 of the 6 reports started no … an older report had not already started"); a file never started whose other format (same name, another audio extension) did start is a format fallback, not a gap; named sounds (window.__gameSounds) are merged too. --write puts the result in the ## Audio coverage section of pixelriver/wiki/tech/verification.md (a managed block in place of the template\'s "Not run yet (Finishing 3; …" line; other text is kept). Exit 1 while a shipped file never started or started only on older builds, or while a named sound the newest run declares never started (names only older runs declared are listed apart and not counted), or started only on older sources: by builds older than the current source or by runs with no build key (dev-server runs) older than the last change to index.html, src/ or public/ ("8 of 18 named sounds started on the current source; 10 started only on older sources …, so unproven: …"). A game that ships no audio file leads with its named sounds ("sound made in code: 26 of 27 named sounds started")',
    boolean: AUDIO_BOOLEANS,
    load: () => import('./audio.mts'),
  },
  {
    name: 'fl',
    usage: 'fl presets [<words>…] [--kind instrument|effect] [--all] [--json]',
    summary:
      "The installed FL Studio's instrument and effect presets. A song file names them by their path under FL's Data/Patches folder (beside the program pixelriver run --app fl-studio starts), without .fst (\"Channel presets/3x Osc/Square\"). No words: each family with its count and an example, ✓ on the families renders have checked (3x Osc channel presets, the DirectWave instruments under Packs/Instruments, Fruity Reeverb 2 effects). With words: the names holding every word (60, or --all), each marked when it cannot be used (saved by FL 25 or newer, or holding no plugin)",
    flags: ['kind'],
    boolean: Object.freeze(['all']),
    details: ['FL Studio is a trademark of Image-Line; this is an unofficial writer, not made or supported by Image-Line.'],
    load: () => import('./fl.mts'),
  },
  {
    name: 'fl',
    usage: 'fl write <song.json> [--out <dir>] [--json]',
    summary:
      "Write a song file (schema pixelriver.song/1: channels playing FL presets, mixer inserts with effect presets, sections of notes and note lines, an arrangement; pixelriver guide fl-studio) as an FL Studio project, \"<title>.flp\" in --out (default: the song file's folder). Built from the installed FL's own template (Minimal/Delay and reverb) and presets, read at run time: PixelRiver ships none of Image-Line's files. The project plays in song mode (one pattern per section and channel, one playlist track per channel) and opens in FL for hand editing. Every problem in the song file is named with its place; a preset family renders have not checked is named, for pixelriver fl check",
    flags: ['out'],
    boolean: Object.freeze([]),
    load: () => import('./fl.mts'),
  },
  {
    name: 'fl',
    usage: 'fl render <song.json|project.flp> [--out <dir>] [--format wav,mp3,ogg,flac] [--timeout <seconds>] [--json]',
    summary:
      "Render with FL Studio from the command line (FL64.exe /R /E<formats> /O<dir>, started by PixelRiver itself, so no shell rewrites the switches): a song file is written first (as fl write), a .flp renders as it is. Files land in --out (default: beside the project) as <title>.<format>; the wav is always made and measured: its length against the song's, peak, clipping, RMS. Exit 1 for a silent render, one clipping on either channel, a peak above -1 dBFS (with each channel's volume that brings it down along FL's volume curve) or one shorter than the song (FL rendered one pattern). Inside a game project each rendered file gets a provenance record (fl-studio.cli). --timeout: 600 s by default",
    flags: ['out', 'format', 'timeout'],
    boolean: Object.freeze([]),
    load: () => import('./fl.mts'),
  },
  {
    name: 'fl',
    usage: 'fl check <song.json> [--channel <name>]… [--write] [--timeout <seconds>] [--json]',
    summary:
      "Render every channel alone and dry (no mixer effects) in one FL run (.pixelriver/fl/<song>/check/ in a game project, else the temp folder) and measure it: the RMS where it plays (the 100 ms windows within 40 dB of its loudest), its peak, and each note's pitch against the written key (up to 48 notes that sound alone, judged from 6 reads; drum roles and \"pitched\": false are not read). A channel's level target is its \"level\" (dB), else its role's (lead -22, counter -28, keys -25, pad -30, arp -28.5, bass -21, kick -24.5, snare -25, hat -31.5, perc -28: the two songs this was built with); the volume that reaches it moves along FL's own channel volume curve (measured: 1 is 5.2 dB under the top 1.28, 0.8 is 9.1 dB, 0.5 is 16.1 dB) by the dB between target and measurement. --write puts those volumes in the song file, and a transpose when the pitch reads agree on whole octaves off (a preset whose root note is not C5); run it again to confirm. Exit 1 for a silent channel, one off its keys, one off its target by more than 1.5 dB (unless --write fixed it) or one that needs more than 1.28 to reach it",
    flags: ['channel', 'timeout'],
    boolean: Object.freeze(['write']),
    load: () => import('./fl.mts'),
  },
  {
    name: 'listen',
    usage: 'listen <clip…> --prompt "<what to check>" [--prompt …] [--runs 3] [--capability <id>] [--json]',
    summary:
      "An audio model hears up to 4 clips and scores each --prompt check 0-10. The clips: .wav, .mp3 or .ogg from the project, as its card accepts (8 MB each, within the card's request cap); the model is the bake-off's audio judge (the card's request template and response mapping, the stored key through the broker, the model from the vendor's model list). It listens --runs times (default 3, at most 9) with the clips in a different order each run (labelled A, B … in the order given) and reports the median and spread per check, each run's answer and each clip's notes; saved in .pixelriver/listen/. On a 5xx, a timeout or an unusable answer it retries once, then tries the next-newest listed model, then the next ready audio judge (--capability names one). Every call is logged and priced under its audio-understanding capability in .pixelriver/spend.jsonl; the cost note is printed first",
    load: () => import('./listen.mts'),
  },
  {
    name: 'review',
    usage: 'review packet [--round N] [--since <ref>] [--paths src,index.html] [--minutes 10] [--max-agents 9] [--recheck]',
    summary:
      "The correctness review's packet in .pixelriver/review/r<N>/ (references/correctness-review.md): brief.md (the commit range, from the end of the last logged review, else the first commit, to HEAD; the changed game files with line counts; win and lose, controls and stages from the wiki, and the learnings and decisions that cite the changed files; the focus checklist; how to run it: a workflow, else the subagents version, else the single-agent version), prompts/*.md and workflow-input.json for the pixelriver:review plugin workflow, result-template.json (the round's empty result, checked against the result shape before any run, as the brief's example is; the workflows check the shape again before any reviewer starts), and review-workflow.js, the round's own Workflow script (scriptPath): 3 read-only finder lenses, then skeptics with several findings per agent, skeptic 2 only where skeptic 1 did not confirm (kept unless both refute it; a skeptic that gave no answer is unverified, never a refutation), at most --max-agents agents (9; without --max-agents, 20 when pixelriver/project.json records orchestration.size=large), returning the result with how it ran (pixelriver review log --round N --from <the workflow's output file> checks it and writes result.json). Refuses a round that already has a result; --recheck re-runs only the skeptics and lenses that gave no answer",
    boolean: REVIEW_BOOLEANS,
    load: () => import('./review.mts'),
  },
  {
    name: 'review',
    usage: 'review log [--round N] [--from <file>] [--check] [--mode workflow|subagents|single] [--agents N] [--fallback "<why>"] [--fixed <id> (--regression <kind:ref> | --scenario <name> [--refuted-real] | --unscriptable "<why>" --evidence <file:line> | --not-a-defect "<evidence>")]',
    summary:
      'Check result.json, then write "## Correctness review N" on tech/verification.md. Its fixed shape is checked first (each error named; exit 1, nothing written); the section holds the reviewed range (the next packet starts there), how it ran, and ID | Severity | Title | Status | Regression scenario; prints the kept findings and same-file findings with similar titles. --from reads the result from a result.json or the review workflow\'s output; --check only checks the shape (a draft, with --from: the subagents and single-agent versions start from the packet\'s result-template.json) and writes nothing; --mode/--agents/--fallback record how a review the root ran went (subagents or a single agent, and why not a workflow): with any of them, a --mode or --fallback left out comes from pixelriver/project.json orchestration when it says it (never a recorded workflow beside a --fallback; --agents only from the flag, single is 1), the output names each one taken, and a refusal names every flag still missing at once. --fixed <id> --scenario <name> marks one fixed with the regression scenario that fails without the fix (the file must exist in pixelriver/scenarios/; a refuted row needs --refuted-real: play proved it real); --unscriptable "<why>" --evidence <file:line> closes a fix no scenario step can drive; --not-a-defect "<measured evidence>" closes a finding measurement disproved. A round whose lens gave no answer is logged as not covered: the next packet re-covers its range',
    boolean: REVIEW_BOOLEANS,
    load: () => import('./review.mts'),
  },
  {
    name: 'review',
    usage: 'review fix <id> (--regression <kind:ref> | --scenario <name> | --unscriptable "<why>" --evidence <file:line> | --not-a-defect "<evidence>") [--refuted-real] [--round N]',
    summary: 'Close one correctness-review finding on tech/verification.md (the same as review log --fixed <id>). --regression <kind:ref> names the regression that fails without the fix and passes with it, of any evidence kind: scenario:<name> (pixelriver/scenarios/<name>.json), unit:<test file>[#<test name>], browser:<script> (a standalone browser regression; a pixelriver playtest script file needs its newest recorded run to have passed), boot:<script> (a check of the boot before the playtest kit loads), device:<check> (a physical-pad check recorded in .pixelriver/device/) or owner:<area> (the owner accepted it); it must exist (and pass, where PixelRiver records the run), or nothing is written; a kind PixelRiver does not check is taken as written, with a note. The Regression scenario cell names it and the finding counts as fixed',
    boolean: REVIEW_BOOLEANS,
    load: () => import('./review.mts'),
  },
  {
    name: 'review',
    usage: 'review status',
    summary: 'Correctness reviews so far: rounds, findings kept, fixed, refuted, not a defect, unverified and open, how each round ran, the open findings, findings closed without a scenario, rounds a dead lens left uncovered, results not logged yet, and the game files changed since the last fully covered review; exit 0 unless the input is bad',
    boolean: REVIEW_BOOLEANS,
    load: () => import('./review.mts'),
  },
  {
    name: 'kit',
    usage: 'kit add [--engine phaser|three|canvas|auto] [--dir src/playtest] [--force]',
    summary: 'Vite projects: copy the playtest kit (window.__playtest v2: clock, seeded random, objectives, events, actions, snapshots) into the game and print the integration snippet; idempotent; refuses to overwrite edited copies without --force; refuses non-Vite projects (they take the "playtest kit: n/a" path) and Babylon Lite projects ("playtest kit: n/a (no binding yet)"; they use pixelriver playtest)',
    load: () => import('./kit.mts'),
  },
  {
    name: 'feed',
    usage: 'feed status [--json]',
    summary: 'Check the active CLI path, plugin version and handheld build fingerprint locally before starting a game.',
    flags: [],
    load: () => import('./feed.mts'),
  },
  {
    name: 'feed',
    usage: 'feed start <new-folder> --id <slug> --title <name> [--kit] [--remix]',
    summary: 'Create a separate handheld player v1 starter with local SDK source. Opt into Create with --kit and grant remix rights with --remix. See pixelriver guide handheld.',
    boolean: ['kit', 'remix'], flags: ['id', 'title'],
    load: () => import('./feed.mts'),
  },
  {
    name: 'feed',
    usage: 'feed pack <folder> <out.river>',
    summary: 'Package a prebuilt player v1 release without executing game code. Supply its five public root files, assets and a new output name. It prints what a player can change in the editor.',
    flags: [],
    load: () => import('./feed.mts'),
  },
  {
    name: 'feed',
    usage: 'feed init <feed.json> --id <slug> --title <name>',
    summary: 'Start a static creator feed and create its folder. See pixelriver guide handheld for the creator profile JSON and release updates.',
    flags: ['id', 'title'],
    load: () => import('./feed.mts'),
  },
  {
    name: 'feed',
    usage: 'feed add <feed.json> <release.river|assets.json> [--source <project> --url <https-feed-url> [--modules <names>]]',
    summary: 'Add a verified release or asset collection. Only --source packages starter code beside a remixable release. Supply the feed URL and name extra modules explicitly, for example scenery,music. Review the inventory before hosting. See pixelriver guide handheld.',
    flags: ['source', 'url', 'modules'],
    load: () => import('./feed.mts'),
  },
  {
    name: 'feed',
    usage: 'feed verify <feed.json|release.river>',
    summary: 'Verify local metadata, resources, permissions, sizes and digests offline. Links ending in /source/name.zip require a matching local source ZIP. Other source links stay unchecked. For a release it prints what a player can change in the editor.',
    flags: [],
    load: () => import('./feed.mts'),
  },
  {
    name: 'feed',
    usage: 'feed preview <feed.json> <preview.html>',
    summary: 'Write an offline preview of a verified feed to a new HTML file.',
    flags: [],
    load: () => import('./feed.mts'),
  },
  {
    name: 'feed',
    usage: 'feed register <https-url> [--submit]',
    summary: 'Check a published feed URL locally. Only --submit sends the URL to the staging registry for review. Publish the returned ownership token separately.',
    boolean: ['submit'], flags: [],
    load: () => import('./feed.mts'),
  },
  {
    name: 'editor',
    usage: 'editor [status] [--json]',
    summary: 'What the game declares to the PixelRiver Editor (the playtest window\'s Tweaks tab: Tune, Scene, Live, Panels; and Play | Edit), read from src/ without a browser: each knob set with its knob count, how many ship and its file:line, each entity type with its items, whether entities and a view are declared, readouts, actions (the Live buttons: defineEditor actions and labelled definePlaytest actions), panels, what ships (ship: true, shipEditor()) and the parts built at run time (counted as one each); the feel rows of design/feel.md and design/controls.md whose values src/ holds as plain constants, not knobs; and the next step for what is missing (the minimum a game with the playtest kit has from its first playable commit: its feel values as knobs, each kind of thing it places as an entity type with its items, readouts, and a label on the test actions scenarios use), naming pixelriver editor knobs <file> for a module of plain constants. A game without the playtest kit is told to run pixelriver kit add; a Babylon Lite game has no editor (playtest kit: n/a (no binding yet)). Exit 0',
    flags: [],
    load: () => import('./editor.mts'),
  },
  {
    name: 'editor',
    usage: 'editor open <file.river|file.river.json> [--own | --feed <feed.json> --url <https-url>] [--assets <feed.json> --assets-url <https-url>] [--out <new.river>] [--json]',
    summary: 'Inspect and play a .river offline in a separate Chromium window. For a remix supply a local feed and its published URL, or use --own to update your own edition. Save a new copy in the current folder or at --out. A .river.json phone transfer still opens in Studio on loopback for a version-bound edits download.',
    boolean: ['own'], flags: ['feed', 'url', 'assets', 'assets-url', 'out'],
    load: () => import('./editor.mts'),
  },
  {
    name: 'editor',
    usage: 'editor knobs <file> [--write] [--name <set>] [--saved <path>]',
    summary: 'Turn a tuning module of plain constants into live knobs: each top-level export const NAME = <number, boolean or string literal> (with or without as const, a number, boolean or string annotation, a trailing comment) becomes export let NAME with the same literal, so every import site keeps working (import { NAME } and import * as K read the live binding); one import of defineKnobs from the kit copy and one of the saved file go at the top (--saved <path>, project-relative; default tuning.json beside the module, created as {} when missing), and one defineKnobs block at the end: the knobs grouped by the module\'s section comments ($label from the comment), each with min, max and step guessed from its literal (first guesses: the report says so), a hint from its comment, its source line and an onChange that sets the binding; the set (--name, default tuning) with a file sink to the saved file and an agent sink; then the saved values laid over the bindings, so a kept change lands at the next start in dev and production. Without --write it prints the plan and a short preview; --write writes the module and its saved file, nothing else. Constants that are not plain literals (expressions, objects, arrays, hex numbers) stay and are listed; reads that copy a value once (a module-level variable built from one of the names, in the module or a file importing it, and class field initialisers) are listed as read once, to read the name where it is used. Refused: a game without the playtest kit, a file outside src/, a module that already names defineKnobs (so a second run refuses), nothing to convert, a set name another file declares',
    boolean: ['write'],
    flags: ['name', 'saved'],
    load: () => import('./editor.mts'),
  },
  {
    name: 'scenario',
    usage: 'scenario run [--all | <name|file>… | --name a,b] [--repeat N] [--jobs N] [--sizes all|auto|<list>] [--changed | --quick [--budget <sec>] [--as tune|change]] [--commit -m "<message>" [--all-tracked] [--wiki-unchanged "<page|all>: <why>"] [--no-learnings "<why>"] [--wave <n>]] [--staged | --track <t> [--include-track <t>]] [--dev | --url U | --cmd "<dev cmd>" --port N | --preview [--reuse-build]] [--dir <game dir>] [--out dir]',
    summary:
      'Run pixelriver/scenarios/*.json headless (fresh seeded game each; three times the game\'s own quiet start to be ready, from 30 to 120 s, or project.json perf.readyMs; then a 60 s cap, 10 s per call (30 s per screenshot); long ticks split): PASS/FAIL/SKIP per scenario (and per size, for a scenario with "sizes" or --sizes); exit 0 only when every one passed (skipped is never a pass), 3 when nothing failed but some ran out of time on a busy machine (not proven, owed), and, on a machine with a GPU, no screenshot goes blank and no scenario fails when one GPU browser replays them beside the run (gpu check: a DOM HUD drawn the same on both is left out, a blank-looking frame is taken again, looked at over wall time up to SwiftShader\'s own time there, and only one blank at every look fails; a page that answers nothing there is taken again alone with more time, and only one that answers nothing again fails; a scenario too slow for software passes on the GPU and its software frames are taken alone after the run, those whose picture looks blank by itself first, or stay owed, and a picture nothing was compared with is named, never failed; of several sizes one is replayed each run, the next one while the files stay the same; the replays the 60 s cap cuts go first next run; its frames go to gpu/ in the run folder; PIXELRIVER_PLAYTEST_GPU=0 turns it off, only on the user\'s word or for a broken driver; PIXELRIVER_PLAYTEST_GPU=1 runs the scenarios on the GPU itself: each frame is then looked at by itself, only a scenario with one that looks blank, or whose last comparison failed or is owed, is replayed in software (alone with more time when that was too slow), and a full run at Finishing replays each scenario in software once, unless project.json perf.softwarePass is false). Names or files in pixelriver/scenarios/ select (pixelriver scenario run boss-wakes pixelriver/scenarios/win.json); an invalid one prints its error, a file elsewhere runs with pixelriver playtest script. --jobs N runs up to N at once (default 4, half the --jobs of a recent run the machine\'s load starved, or 1 on a machine with fewer than 4 logical CPUs; one browser context each, one server; --jobs 1 runs them one by one). --changed skips the run, still green, when every file in the game folder, the exercised files and the scenario files are unchanged since the last all-green full run (line-end-only rewrites count as unchanged); otherwise, before stage finishing, it runs only the scenarios whose exercised files (recorded from each green run on the dev server: modules whose functions ran, data modules, fetched files) or scenario file changed since their last green run, plus the smoke set (pixelriver/project.json smokeScenarios, else scenarios named smoke or boot, else the fastest), and all of them when a root config file changed; such a run never counts as the full gate, which Finishing needs. --quick runs only what the pending change (against HEAD: tune, change or wide, said with why) can reach by the functions each scenario\'s last green run ran, plus the smoke set, each at its first size, within --budget seconds of scenario time (default 90; the first scenario and the smoke set always run); its first and last line give the change, the count, PASS or FAIL and what it left owed (.pixelriver/gate/owed.json, rewritten by every run; pixelriver status and the status line show it, and once 5 quick commits or 15 minutes pile up it says to start pixelriver scenario run --changed in the background); a wide change is refused (quick-wide: run --all) unless --as tune|change says otherwise, at stage finishing it runs as --changed, and --quick --commit commits on green as a quick commit, never the full gate. Before a run it prints the expected duration from the last timings (stderr), after it the time split; a failure is labelled [game bug], [intended change?] (design pages changed or a failed count matches an event at a position saved in the editor since the last pass. Review the change and rerun the scenario. The gate still fails) or [environment/capture] (a screenshot that ran out of time, a server gone, the dev server loading the page again under the run); at --jobs > 1 each such failure runs once more alone before it counts, and one that ran out of time (a cap, a page load, a kit start) does at any --jobs, with twice the time and on the GPU when there is one; out of time again on a busy machine it stays [environment], not proven, while a page that answers nothing even then is the game\'s; after three such runs the others are not run again alone: not proven either when a busy machine is all that made those three late, else they keep the gate red; a page the dev server reloaded under the run runs once more at any --jobs. --commit -m "<message>" then runs git commit on what is staged (--all-tracked: git commit -a) only when the run is green, or as a checkpoint that lists what is not proven when scenarios only ran out of time (never an "M<n>" commit, never at Finishing), and prints the sha, the plan tasks that ask for no more than its passing scenarios checked (ticked) and the progress line; it commits what was staged when the run started (a file staged during the run stays staged for the next gate); never pipe the gate into git commit. A commit of pixelriver/wiki/ files only runs as --changed. Before the run a wiki check warns, and never refuses over a record: a staged constant whose feel row says another number (with the one-line fix), wiki pages owning the commit\'s files unchanged since the last M commit, an "M<n>" commit while M<n> has open tasks, and an empty learnings.md from M2 on (the pages are a note on an ordinary commit while building); it refuses only an M2+ commit whose asset pipeline has not started. --wiki-unchanged "<page|all>: <why>" and --no-learnings "<why>" clear those two into a commit trailer and a log.md line, and the gate reads the trailers back, so a reason holds until the next M commit. An "M<n>" commit prints the milestone\'s red runs, refused ticks and --force uses, its new learnings and the wiki health line. Every attempt is recorded in .pixelriver/gate/checks.jsonl. A refused connection is retried once after 2 s, then SKIP [environment]. --staged (or --track <look|audio|ui|story|other>, the per-track commit) runs the scenarios on the staged tree only, checked out under .pixelriver/snapshots/<tree>/ and served on its own port, so another track\'s unstaged edits never reach it; staged files an open helper of another track edited stay out (and staged) unless --include-track names that track; --commit then commits exactly that tree through a private index on the HEAD there is then, so a commit that landed during the gate is kept, never undone, and a file both changed is refused. A new staged tree costs one checkout of the tracked files (about 105 MB in 1 s for a large 3D game), reused by tree, 3 kept; when the snapshot cannot be served the gate runs on the working tree and says so. A plain --commit while helpers are out with unstaged edits runs as --staged and says why; a working-tree run with no target chosen while ledger helpers that edit the source are out (not critics or reviewers) runs on the frozen preview build (--preview), its first line naming them (--dev keeps the dev server); a --track other than look takes only its own helpers\' files (a file no helper edited is the lead\'s, look). A scenario whose kit hitch ring saw a frame of 250 ms or more prints it as a note (kit frames: the game\'s own frame times, with kit-call time taken off). On the working tree an unknown scenario name, a game with no scenarios or a Babylon Lite game is refused at once; then, before it takes its run record, it waits (up to 15 min, then refused: browser-busy) while another browser run of the game runs (a critic packet, a playtest, a targets packet that runs the game, perf hitch, perf probe, a sweep, a scene packet, scene variants or fit, the bake-off close-ups, hold check, rig check or feel check --run), and looks again after any wait for that record, never while it holds the record; a run inside a gate commit never waits',
    boolean: SCENARIO_BOOLEANS,
    details: ['Step shapes: pixelriver playtest script --help'],
    load: () => import('./scenario.mts'),
  },
  {
    name: 'scenario',
    usage: 'scenario check [<name|file>…] [--dir <game dir>]',
    summary: 'Validate scenario files without a browser (all of pixelriver/scenarios/*.json, or the named ones; a file elsewhere is checked as a scenario and noted as not part of the gate): OK with any warnings, or the error per file; exit 1 when any is invalid or unknown',
    boolean: SCENARIO_BOOLEANS,
    load: () => import('./scenario.mts'),
  },
  {
    name: 'scenario',
    usage: 'scenario meant <name> "<what its picture shows>" [--dir <game dir>]',
    summary: 'Record that a picture you looked at is meant (one the GPU check could not compare: a dark scene, a calm title: one software was too slow to draw too; the gpu check line, pixelriver status and stage=done name it). Then nothing is owed for it and stage=done goes through, until a file the scenario runs changes; a comparison that finds it blank still fails it. Refused (exit 1) when no picture of it waits for a look or the picture is gone',
    boolean: SCENARIO_BOOLEANS,
    load: () => import('./scenario.mts'),
  },
  { name: 'feel', usage: 'feel init [--preset <genre>]', summary: 'Write pixelriver/wiki/design/feel.md (the feel contract: ## Contract | Metric | Target | Why |, ## Tuning, ## Bots) from the template; --preset fills the contract with a genre\'s start values to agree with the owner (action-rpg, shooter, platformer, puzzle, racing, survival, strategy, generic; aliases such as arpg, tower-defense, match-3). Never overwrites the page', load: () => import('./feel.mts') },
  { name: 'feel', usage: 'feel check [<scenario>…] [--run] [--json]', summary: 'Check the feel contract (pixelriver/wiki/design/feel.md ## Contract: | Metric | Target | Why |) over the newest event log of each scenario (those pixelriver scenario run kept in .pixelriver/feel/events/; --run runs the named scenarios, or all, first): PASS, MISS, UNMEASURED (no events for it) or NOTE (an unknown metric word or a target outside the grammar: never an error) per row, pooled over the logs. A rate of 0 that would pass, or a count of 0 under a ceiling, is UNMEASURED unless the row names its scenarios (… in <scenario>) and a stored run shows the game emits the event: name scenarios whose play reaches it (a named run that never gets there passes at 0 measuring nothing). A 0 that misses its target is a MISS (unmeasured while only set-up runs hold the event). A row whose target differs from the one the last full check recorded shows "(target <new>, was <old>)", with ", set by agent" in a hands-off build. Metrics: hits-to-kill / time-to-kill <kind or *> [by <source>] and kill-share / damage-share <source> over the kit\'s hit events ({ source, actor?, target, targetKind?, amount, killed? }), and gap <a> -> <b>, rate <event>, count <event> over any event (a gap leaves out the pairs a setup made: an inject or a stage between its two events, or one that fires its first event; a rate or count with a ceiling (<=, <, a range) leaves out the runs of set-up scenarios, an inject or a stage, one with only a floor (>=) keeps them; a metric that ends with "in <scenario>,…" is measured on those alone, every pair counted; quote a name with a space); and motion <check> over the motion traces kept by the {"motion": {"start": [checks]}} step of a scenario (.pixelriver/feel/motion/; the checks of pixelriver/motion.json: response-latency, peak-displacement, time-to-peak, stopping-distance, settle-time, overshoot over signals the game declares in definePlaytest({ motion })), each with its value, aggregate, windows, scenario, seed, frames and trace, unmeasured unless every window is complete and the trace is fresh (same source, scenario, check definition and event-log run); targets 1-3, <= 1.5 s, >= 70%, 2 s ± 0.5, < 400 ms, 2.5-3.0 wu (a motion distance in the wu, px or deg of its signal). --run refuses an unknown scenario name, a game with no scenarios or a Babylon Lite game at once, then waits (up to 15 min, then refused: browser-busy) while the scenario gate or another browser run of the game runs, and records itself in .pixelriver/locks/browser-<pid>.json while its scenarios run, so a gate or capture started meanwhile waits for it. A check over every log writes .pixelriver/feel/latest.json; exit 0 only when every measurable row passes', boolean: ['run'], load: () => import('./feel.mts') },
  {
    name: 'keys',
    usage: 'keys add <name> [--provider <id>] [--no-browser] [--wait] [--timeout 15m]',
    summary:
      'Open a local page (127.0.0.1) where the USER pastes the key: it is checked with the provider, stored in the OS key store and never shown to the agent; pasting approves an unreviewed card. Returns at once with the URL (--wait serves it in-process). Never pass a key as an argument',
    boolean: KEYS_BOOLEANS,
    load: () => import('./keys.mts'),
  },
  {
    name: 'keys',
    usage: 'keys add <name> (--stdin | --from-clipboard) [--provider <id>] [--plan <id>] [--allow-unverified]',
    summary: 'Scripts: read the key from stdin (one line, or JSON {field: value}) or the clipboard (never in an unattended run, PIXELRIVER_UNATTENDED=1) and run the same check and store; reviewed cards only',
    boolean: KEYS_BOOLEANS,
    load: () => import('./keys.mts'),
  },
  {
    name: 'keys',
    usage: 'keys wait <name> [--timeout 10m]',
    summary: 'Block until the key page is done: { state, credential: { state, plan, fingerprint, extract } }; exit 1 on timeout or when superseded',
    boolean: KEYS_BOOLEANS,
    load: () => import('./keys.mts'),
  },
  {
    name: 'keys',
    usage: 'keys source <name> --provider <id> (--env VAR | --command <argv…>) [--plan <id>] [--field <name>] [--force]',
    summary: 'Record where a key lives (an env var, or a secret manager command that prints it) and, with --plan, the account\'s plan (its license terms), then check it (reviewed cards only). Put -- before a command argv that has flags',
    boolean: KEYS_BOOLEANS,
    load: () => import('./keys.mts'),
  },
  {
    name: 'keys',
    usage: 'keys list [--json]',
    summary: 'One row per credential: name, provider, backend, state, plan, fingerprint, checkedAt (never values)',
    boolean: KEYS_BOOLEANS,
    load: () => import('./keys.mts'),
  },
  {
    name: 'keys',
    usage: 'keys test <name>',
    summary: "Re-run the provider's check and record the state (a valid check that extracts a credit figure above 0 ends a no-credits hold); exit 0 only when valid (valid means accepted, not funded)",
    boolean: KEYS_BOOLEANS,
    load: () => import('./keys.mts'),
  },
  {
    name: 'keys',
    usage: 'keys rm <name> [--force]',
    summary: 'Delete the key from the OS key store and remove its metadata (env/command sources are untouched). --force removes the record even when the OS key store cannot delete the entry, and names the entry left behind',
    boolean: KEYS_BOOLEANS,
    load: () => import('./keys.mts'),
  },
  {
    name: 'keys',
    usage: 'keys doctor [--json]',
    summary: 'Which key store backend works here and why not; what to use instead (env var or secret manager command)',
    boolean: KEYS_BOOLEANS,
    load: () => import('./keys.mts'),
  },
  {
    name: 'keys',
    usage: 'keys import <file.env> [--map VAR=credential,…] [--force]',
    summary: "Move dotenv values into the OS key store (vars matched to provider card fields, or mapped); never deletes the file: that's yours to do. A field already recorded is skipped unless --force; the same key is reported unchanged",
    boolean: KEYS_BOOLEANS,
    load: () => import('./keys.mts'),
  },
  {
    name: 'http',
    usage: 'http <credential|provider> <METHOD> <path|url> [--body <json> | --data-file f [--content-type t] | --form k=v|k=@file …] [--query k=v …] [--header K:V …] [--out f] [--until p=v[|v]] [--fail-on p=v[|v]] [--every 5s] [--timeout 10m] [--capability id] [--purpose text] [--replaces <task id>] [--resend] [--allow-outside] [--json]',
    summary:
      "Call a provider API with its stored key, kept out of your chat, commands, files and logs: PixelRiver adds the card's auth headers only for the card's apiHosts (https), never for downloadHosts or redirects, refuses other hosts, redacts the output, streams non-JSON bodies to --out (with a provenance record in pixelriver/provenance/; a file under .pixelriver/ keeps its record in the git-ignored .pixelriver/assets-meta/ instead), writes an --out .png/.webp/.jpg/.gif only with an image (the answer lands beside it first, so a file at that --out is replaced only by an image): the images a JSON answer holds, in any vendor's shape (data[].b64_json, Gemini inlineData parts, a data URL, a base64 field; never the request an answer echoes under input, inputs, request, params or parameters), are decoded into it (out-1.png, out-2.png… for several; the record describes each image, not the JSON); an image of another type gets its type's extension (x.png → x.webp; a raw image/svg+xml answer holding an svg element → x.svg), or x.png.webp (then x.png.2.webp…) when a file is at that name already, which is left as it was, with a warning; bytes of an image type PixelRiver has no signature for (AVIF, BMP) are written as sent, with a warning; an answer with no image (a link: the fix gives the GET that fetches it; a job; an error page or other text; SVG data inside JSON; bytes that say PNG, JPEG, WebP or GIF without its signature, or another content type, or none) is refused (no-image) and kept beside as x.png.json, x.png.txt or x.png.bin, and an empty answer is refused with nothing kept; polls jobs with --until/--fail-on (--timeout covers the whole call), logs the call to .pixelriver/spend.jsonl (as the capability whose card endpoints match the request, the one whose bodyMarks the JSON body holds when several do; a --capability for another endpoint gives way with a warning; a successful call is priced from that capability's cost note, in usd or credits, and the answer's usage, the characters or seconds sent, or the images returned, marked estimated; a JSON --data-file is recorded and priced like --body; a credit provider's balance is read once before the project's first paid call so pixelriver services spend can report what was used) and prints the license note on first use (on stderr, so stdout stays the answer; in the envelope with --json). A downloadHost is only fetched (GET or HEAD). After a 402, or a 429/400 whose body says out of credits (OpenAI's insufficient_quota, credit_balance_exhausted, spend-limit codes, billing_hard_limit_reached), the call is no-credits and the provider is held: further keyed calls with that credential get no-credits without a request: the hold lasts 10 minutes; a card whose balance check reports a credit figure can end it early with pixelriver services balance. A card's limits.concurrent queues keyed POSTs across the processes on this machine (a call waits for a free slot before its --timeout starts; busy when none frees in time). An answer the card's limits.busy names (ElevenLabs' 429 concurrent_limit_exceeded) is waited out and sent again up to 3 times, then busy (never a stop); a refusal its limits.planLimit names (ElevenLabs' 403 subscription_required) is plan-limit and leaves the key valid; an answer its limits.noCredits names (ElevenLabs' 401 quota_exceeded) is no-credits, starts the hold and leaves the key valid; a 2xx answer whose limits.bodyError field holds an error (Rodin's 201 with error) is never a success: it is read through those same rules, else http-error; a busy call is not sent again once the hold is on or the key was refused elsewhere; a body value outside a capability's limits.ranges is out-of-range before anything is sent. Any other 429 is rate-limited. With pixelriver/project.json services.onOutOfCredits=stop (services.<id>.onOutOfCredits=stop|fallback wins for that provider) the no-credits and invalid-key fixes say stop the build instead of falling back; a fallback for an audio provider names code-made audio. A GET or HEAD that matches no capability endpoint is logged as a free read, never priced. --form, --query and --header repeat, one per field (--form k=v --form file=@a.png). A paid call that ended without a clear answer (a timeout, a dropped connection, a 5xx) may have been charged: the same request is sent again only after the provider's task listing (when its card names one) shows no job for it (in-flight names the job to poll instead; unclear-retry when PixelRiver cannot tell; --resend sends it anyway); --replaces <task id> links a regeneration to the task it replaces in the ledger. Pass a full https URL from Git Bash: it rewrites an argument that starts with / into a Windows path, which is refused. Files read and written stay inside the project (--allow-outside lifts that; the PixelRiver home is never allowed). Errors: not-connected, unreviewed-card, invalid-key, no-credits, busy, plan-limit, out-of-range, rate-limited, in-flight, unclear-retry, network-blocked, host-not-allowed, endpoint-not-allowed, param-denied, param-check-failed, url-path-rewritten, http-error, no-image",
    boolean: HTTP_BOOLEANS,
    load: () => import('./http.mts'),
  },
  {
    name: 'run',
    usage: 'run --with <credential|provider>[,…] [--what "<words>"] [--tty] -- <command> [args…]',
    summary:
      "Run ONE program (vendor CLI, script, keyed stdio MCP server) with stored keys in its environment (under the card's env var names; kept out of your chat, commands, files and logs): its stdout/stderr are redacted (UTF-8 text; a program that prints UTF-16 is not redacted) and its exit code passes through. A bare <command> is looked up on PATH, skipping directories inside the project (pass a path to run a project file); npm .cmd shims run under node, other .bat/.cmd files are refused. --tty hands it the terminal unredacted (with a warning). The program can still write the key somewhere itself",
    boolean: RUN_BOOLEANS,
    load: () => import('./run.mts'),
  },
  {
    name: 'run',
    usage: 'run --app <id> [--with <credential>[,…]] [--what "<words>"] [--tty] [-- <args…>]',
    summary: 'Run a detected desktop app (Blender, Aseprite, …: pixelriver services status shows them) even when it is not on PATH (e.g. pixelriver run --app blender -- -b -P script.py); seed or approved cards only; not-installed when it is not found. In a game, the media files that appeared in public/, src/ or assets/ while it ran and that nothing records are recorded as appeared while it ran (the app\'s card, or the provider whose key it ran with, and --what\'s words): a record pixelriver made takes the place of for the worker that made the file',
    boolean: RUN_BOOLEANS,
    load: () => import('./run.mts'),
  },
  {
    name: 'scan',
    usage: 'scan [paths…] [--staged] [--json]',
    summary:
      "Leak scan: search a build folder (default dist/, source maps included; with --staged, the git index instead, read with one git cat-file --batch, staged paths shown relative to the repository root) for the EXACT key values PixelRiver can read (every stored credential and the env vars the provider cards name). They are matched in raw, base64 (also inside a longer base64 text such as an inline source map), base64url, URL-encoded and JSON-escaped form. Reports file:offset → credential name, never the value; exit 1 on any hit. gzip and brotli files are decompressed once and searched too (hits say \"(decompressed)\"); zip, zstd, bzip2, xz and 7z files, files over 20 MB, links and junctions, and unreadable files are listed as not searched, and any of them (or a credential that could not be read) makes the result INCOMPLETE (complete: false in --json; the exit code stays 0 without a hit); .git and node_modules inside a scanned folder are left out. NOT detected: a key split by string concatenation, UTF-16 text, a hex-encoded key. Run it before shipping (pixelriver playtest runs it on every build) and before committing",
    boolean: SCAN_BOOLEANS,
    load: () => import('./scan.mts'),
  },
  {
    name: 'services',
    usage: 'services status [--json] [--need <kind>[,<kind>…]] [--all] [--deep] [--brief] [--hook [--compact] [--format plain|claude|copilot]]',
    summary:
      'What you can use right now: one row per capability that is ready, free or unverified (or waits on the user: a refused key, an unreviewed card), and a count of the rest. --need <kind> lists every service of a kind, usable or not; --all lists them all. A row gives the state (ready, free, unverified, needs-key, needs-login, not-running, logged-out, invalid-key, not-installed, unreviewed, stale), plan, credits, license flag and how to use it; --json always holds every row. Reads key metadata (never values), the MCP servers already set up in Claude Code and Codex, CLIs, apps and loopback local servers, in parallel with 1.5 s timeouts. --deep adds version and login commands; --brief prints at most 1600 characters; --hook (session start) prints nothing outside a PixelRiver project, never probes, queries the registry or spawns anything (install folders are globbed, bounded), and always prints the brief text (even with --json); --hook --compact (the text after a compaction) puts one line first: reload the PixelRiver skill you were following with your host\'s skill tool (Codex: open its SKILL.md, listed as pixelriver:<name>), re-read AGENTS.md, run pixelriver status and read pixelriver/wiki/plan.md; --format claude|copilot wraps the hook text in that host\'s JSON (plain by default). The installed session-start hook prints the same text. Unreviewed cards are looked up on PATH only',
    boolean: SERVICES_BOOLEANS,
    load: () => import('./services.mts'),
  },
  {
    name: 'services',
    usage: 'services suggest [--need <kind|provides>[,…]] [--traits <trait>[,…]] [--json]',
    summary:
      'Rank the services that could make what the game needs (no --need: every kind): need match, then trait overlap (--traits, default pixelriver/project.json traits), then availability (ready, unverified, free, needs a key, …), then license fit. Includes the free options and, for images, 3D, sound effects and music, the pseudo-provider `agent` (procedural and code-made work); for any other need a note says the agent has no built-in capability. Each row says why, its license note for your plan ("check <source>" unless commercial use is clear) and its cost',
    boolean: SERVICES_BOOLEANS,
    load: () => import('./services.mts'),
  },
  {
    name: 'services',
    usage: 'services setup [--need <kind>[,<kind>…]] [--traits <trait>[,…]] [--deep] [--no-questions] [--json]',
    summary:
      "Read-only view for the setup conversation: what is usable now (keys by name only, CLIs, apps, local servers, MCP servers, free sources, code-made work), ONE checklist of at most 8 lines (general AI accounts first) of what the user may already have, and suggestions by setup effort. Needs: --need, else the game's traits, else every asset kind. --no-questions is the hands-off view (the user refused questions): no question for the user, only the usable sources to build with; it says paid services are approved when pixelriver/project.json records it (services.paid=approved, or a budget allowance). Never prints a key. Under Codex: services_status with setup: true",
    boolean: SERVICES_BOOLEANS,
    load: () => import('./services.mts'),
  },
  {
    name: 'services',
    usage: 'services app-path <provider-id> <path> | --remove <provider-id> | --list',
    summary:
      "Record where an app lives when detection misses it (an install in an unusual folder, such as Unreal in E:\\Games\\Epic): per user in $PIXELRIVER_HOME/app-paths.json, never in the project. The path must be an existing local file (not a link or hard link, no link or junction on the way, not a network or device path, not in the temp folder, not inside any project or git work tree) named like the program the card looks for (a detect.bins name, also with .exe or .com on Windows, or the file name in detect.paths or the App Paths list); seed or approved cards only. pixelriver services status then reads the app as ready (user path) and pixelriver run --app starts it, with every run rule; a path that stops passing these checks is ignored with a warning. --list shows the records and whether each is still used; an app-paths.json that does not parse is reported and copied to app-paths.json.corrupt before a new record replaces it. Not available through the Codex gateway",
    boolean: SERVICES_BOOLEANS,
    load: () => import('./services.mts'),
  },
  {
    name: 'services',
    usage: 'services list [--json]',
    summary: 'The loaded provider cards: id, layer (seed|user|project), origin, review (approved|unreviewed), capabilities; skipped card files are listed',
    boolean: SERVICES_BOOLEANS,
    load: () => import('./services.mts'),
  },
  {
    name: 'services',
    usage: 'services show <provider-id|capability-id>',
    summary: "How to call one provider, what it costs, its license and its models, in about 2 KB. A capability's id (openai.vision) prints that one whole: its notes, its request template and each operation's inputs, options with their ranges and outputs, as a recipe's service step names them (each marked unreviewed until the card is approved, a candidate until a live run proves it). --json is the whole card with its computed layer and review; cards hold no secrets",
    boolean: SERVICES_BOOLEANS,
    load: () => import('./services.mts'),
  },
  {
    name: 'services',
    usage: 'services schema',
    summary: 'Print the JSON Schema for provider cards (detect, probe and mcp.match shapes included)',
    boolean: SERVICES_BOOLEANS,
    load: () => import('./services.mts'),
  },
  {
    name: 'services',
    usage: 'services add <card.json> [--scope user|project] [--force]',
    summary:
      "Add a provider card you wrote from a vendor's docs (a service PixelRiver has never heard of): it is validated (every problem is listed), probed with plain GETs and no key (each docs URL must answer 200, llms.txt must be text or markdown and not an HTML page, the check URL must answer 401 or 403 without a key; failures are warnings) and written as <id>.json to the user layer (--scope project: pixelriver/providers, committed). origin is forced to agent and a review field is ignored: the card is UNREVIEWED, so no key goes to its hosts and nothing it names runs until the user approves it on the page pixelriver services approve opens (the output gives the absolute command for the user's own terminal); the exception is a refresh of a shipped card in the USER layer (not --scope project) that keeps the security fields (hosts, headers, check and balance requests, key link, MCP, detection), which inherits the shipped card's approval. A different card already at that path needs --force (use it to replace a stale card of your own); the id agent is reserved",
    boolean: SERVICES_BOOLEANS,
    load: () => import('./services.mts'),
  },
  {
    name: 'services',
    usage: 'services check <provider-id> | --all [--json]',
    summary:
      "Re-probe cards (docs pages, llms.txt, the check URL without a key; public hosts only). A definite mismatch (a 404, an HTML or empty llms.txt, a check that answers without a key) marks the card stale in $PIXELRIVER_HOME/stale.json (never in a card file, never a copy of a card) until the card changes; status then reads stale and you refresh the card with pixelriver services add; passing probes clear the mark. Server errors, timeouts and redirects to another host change nothing. --all checks the cards the user approved and the shipped ones and skips unreviewed cards; name an unreviewed card to check it (never at a loopback address)",
    boolean: SERVICES_BOOLEANS,
    load: () => import('./services.mts'),
  },
  {
    name: 'services',
    usage: 'services approve <provider-id> [--wait] [--no-browser] [--timeout 15m]',
    summary:
      "Open a local page (127.0.0.1) where the USER reviews an unreviewed card (hosts, requests, sources, programs and MCP command it allows, license, and what it replaces when it shadows a shipped card) and confirms; confirming records the approval in approvals.json (the card file is not edited) and a later change to the fields that decide where a key goes revokes it. Returns at once with the URL (--wait serves it in-process; pixelriver services wait blocks); for cards that need no key, such as an MCP server",
    boolean: SERVICES_BOOLEANS,
    load: () => import('./services.mts'),
  },
  {
    name: 'services',
    usage: 'services wait <provider-id> [--timeout 10m]',
    summary: 'Block until the approval page of pixelriver services approve is done: { id, state, review }; exit 0 only when the user confirmed (1 on timeout, when replaced, or when it failed)',
    boolean: SERVICES_BOOLEANS,
    load: () => import('./services.mts'),
  },
  {
    name: 'services',
    usage: 'services connect <provider-id|pixelriver-gateway> --host claude|codex|both [--scope local|project|user] [--apply]',
    summary:
      "Register an approved card's MCP server with Claude Code and/or Codex (through the host's own CLI: claude mcp add, codex mcp add). Without --apply it only prints the commands and the file they change: show them to the user and run again with --apply once they agree (never apply on your own; refused when PIXELRIVER_UNATTENDED=1, CI=true or PIXELRIVER_NO_HOST_WRITES=1). A hosted OAuth server is added by URL (then the user signs in: /mcp in Claude Code, codex mcp login); a keyed stdio server is wrapped as node ~/.pixelriver/bin/pixelriver.mjs run --with <credential> -- <command> so no key is ever written to a host config; a keyless one (Blender) runs as is; a stdio server's non-secret card settings (mcp.env, such as DISABLE_TELEMETRY=true, shown on the approval page) are registered with it, after the server name (claude mcp add <name> -e K=V, codex mcp add <name> --env K=V). A hosted server logs in as the card's mcp.auth says (oauth: the user signs in through the host; none: public); one that wants an API key (mcp.auth key) is refused (use pixelriver http), and so is one whose card does not say. The credential must belong to the card, and on Windows the registered command carries the absolute path of this Node (run connect again if Node moves). Codex has no scopes (user config only; --scope other than user is refused for it). pixelriver-gateway registers PixelRiver's own gateway MCP server with Claude Code (Codex gets it from the plugin). Only shipped or approved cards; each command runs once with a 60 s timeout and redacted output, and the first failure stops the rest",
    boolean: SERVICES_BOOLEANS,
    load: () => import('./services.mts'),
  },
  {
    name: 'services',
    usage: 'services disconnect <provider-id|pixelriver-gateway> --host claude|codex|both [--scope local|project|user] [--apply]',
    summary: 'Remove what pixelriver services connect registered (claude mcp remove <name> [-s <scope>], codex mcp remove <name>): prints the commands and the file they change; run again with --apply after the user agrees (refused when PIXELRIVER_UNATTENDED=1, CI=true or PIXELRIVER_NO_HOST_WRITES=1). -s <scope> is passed only when --scope is given or Claude Code has the server in exactly one scope',
    boolean: SERVICES_BOOLEANS,
    load: () => import('./services.mts'),
  },
  {
    name: 'services',
    usage: 'services licenses [--json] [--write]',
    summary:
      "What every generated or downloaded asset owes its provider, from the provenance records (pixelriver/provenance/, plus the git-ignored .pixelriver/assets-meta and images-meta). Each is listed with the license in force when it was made; a record without one uses the provider card's entry for the plan (the most restrictive plan when it is unknown). Exit 1 when a shipped asset (under public/, dist/ or src/assets/, or an npm package file the build bundles, such as a recorded node_modules/@fontsource font) is not cleared for commercial use (commercial: false) and the project is commercial (pixelriver/project.json commercial, default true); conditional licenses are listed, not blocking. Also listed (not blocking): shipped media under public/ or src/assets/ with no provenance record (record it with pixelriver provenance derive or pixelriver provenance add; a hashed dist/ copy of an npm font names its package file), and committed records for .pixelriver/ scratch files (delete them). --write puts the credit lines in a managed block of CREDITS.md (idempotent; the rest of the file is kept) and copies each recorded OFL or Apache npm font's license to public/licenses/<font>-<license>.txt (a file already holding the same text is left alone); nothing is written without it. Run it before shipping",
    boolean: SERVICES_BOOLEANS,
    load: () => import('./services.mts'),
  },
  {
    name: 'services',
    usage: 'services balance <credential|provider> [--need <credits>]',
    summary: "Run the provider card's balance recipe (with the stored key, never shown) and print what it extracts (credits, plan, …); records them in the credential's metadata for status. A refused key marks the credential invalid. A balance that extracts a credit figure above 0 (credits, balance, remaining; not usage or limit counters) ends a no-credits hold. A balance with a usage counter and the limit of the same name (ElevenLabs characterCount, characterLimit) also prints the credits left (limit minus count) and the reset date (ISO, UTC). --need <credits>: a one-line warning naming the shortfall and exit 3 when fewer credits are left (exit 1 when the credits left cannot be told). A balance read is never logged as spend; an answer the card's limits.noCredits names leaves the key valid. A user card that replaced a shipped card without a balance recipe uses the shipped recipe when its host and path are on the user card. Approved cards only; exit 1 when the balance is not available",
    boolean: SERVICES_BOOLEANS,
    load: () => import('./services.mts'),
  },
  {
    name: 'services',
    usage: 'services spend [--json] [--no-balance]',
    summary:
      "Calls and spend per provider from .pixelriver/spend.jsonl (next to each service's allowance in pixelriver/project.json: ask, budget with what is left, free-only): paid calls (priced, unpriced) apart from polls (GET/HEAD, not billed) and failed calls; usd and credits (~ = includes PixelRiver estimates from the cards' cost notes, such as ElevenLabs credits by seconds and characters); the total: line gives the priced usd, the credits per provider and the unpriced count, and says where unpriced calls show (a balance line, or no measure). For a credit provider whose balance was read before the project's first paid call, the balance is read again (--no-balance skips it) and the difference is reported, labelled account-wide or shared (naming the other PixelRiver projects on this machine that used the same key since then)",
    boolean: SERVICES_BOOLEANS,
    load: () => import('./services.mts'),
  },
  {
    name: 'bakeoff',
    usage: 'bakeoff new <aspect> --brief "<what is needed>" [--criteria "c1; c2; …"] [--target <image|sound>] [--kind <kind>]',
    summary:
      "Start a bake-off for one aspect of the game (enemy-sprites, sfx-set, …): several sources (services and your own code-made work, agent.*) each make the same brief, and a blind review picks the winner. Files go to .pixelriver/bakeoffs/<aspect>/<time>/. Criteria default to matches the art direction; reads clearly in play; fits the target image (the last only when there is a target); the target defaults to the wiki's target frame for the aspect (art/targets/: matching screen first, title-* for title, logo, menu, splash-screen and cover-art aspects, core-gameplay-* for HUD, UI icons and the rest, never a title, logo or menu frame; any case, _ or -; the output says which and why). Without --kind, an aspect named like audio (jump-sfx, menu-music, music, voice, jingle) gets that audio kind, its criteria and no image target",
    boolean: BAKEOFF_BOOLEANS,
    load: () => import('./bakeoff.mts'),
  },
  {
    name: 'bakeoff',
    usage: 'bakeoff add <aspect> --label <name> (--run <run> | --source <capability-id|agent.*> --files <paths…>) [--evidence <screenshots…>]',
    summary:
      'Add a candidate (the same label again replaces it): its files and in-game screenshots (pixelriver playtest script) are copied into the bake-off; they must be inside the project. The source is a capability on a loaded card; its license note for your plan is shown, and a candidate that is not commercial-clear is flagged, never dropped. With --run, a recipe run of the bake-off\'s brief (its aspect, a trial, every result ready and not judged, no choice waiting to be folded) is the candidate: its results\' takes are its files, its source is recipe:<id>@<revision>[/<preset>][+<step>=<variant>], its license note covers every capability its receipt used (flagged unless each is cleared for commercial use), and nothing is written into the run; a run that cannot stand for one is refused with its fix (bakeoff-run-*, bakeoff-brief-differs). When Windows refuses to move the staged copy into place (a watched .pixelriver folder), it is copied instead (a staging folder left behind is named in a warning). A replaced label gets its new files moved in first and its old folder removed last, so a failed add never loses it. A new candidate closes a pick that waits for the user in the Home page (its candidates changed): pixelriver bakeoff review asks again',
    boolean: BAKEOFF_BOOLEANS,
    load: () => import('./bakeoff.mts'),
  },
  {
    name: 'bakeoff',
    usage: 'bakeoff review <aspect> [--reviewer auto|agent|human|both] [--agent-judge model|session|<capability-id>] [--no-browser]',
    summary:
      "Judge blind: the candidates are shuffled into A, B, C… (the mapping is kept). The reviewer is --reviewer, else pixelriver/project.json sourcing.reviewer, else both; audio goes to the user (under auto, human or both) unless an audio-understanding service is ready; unattended runs (PIXELRIVER_UNATTENDED=1 or CI=true) always use agent. The agent judge is a ready vision model (a score per criterion and a reason per candidate), else a decision model (each through the card's request template and the broker; a card with modelFrom picks the newest matching model from the vendor's model list), else two FRESH claude -p sessions (codex exec when claude is missing or cannot start or sign in; never you) in an OS temp folder holding only blind copies (blindness is best-effort: a read-only sandbox can still read the disk), which can take minutes: run review in the background. While one review is running (judging) a second is refused (bakeoff-review-running: pixelriver bakeoff show tells a running review from a stopped one); while a pick waits for the user in the Home page, a second review prints its link line again and judges nothing (under the agent reviewer it replaces that pick); a pick, a new candidate or a newer review made meanwhile wins over the late verdict, which is discarded (bakeoff-review-superseded). It judges twice, in reverse order the second time; when the two runs disagree, agree on a pick that leads by less than 0.1, or both choose X while the scores favour another candidate, it is a tie, and a tie is re-judged before any tie-break: one more run in a third order (the same judge, else the next judge; one more call, counted and logged); a conflict that survives goes to the next judge, and the choice X is kept over the means. Audio (sfx-gen, music-gen, voice-tts; criteria and target are about sound) is judged only by an audio-understanding model (OpenAI or Gemini audio input), which hears every candidate's clips (WAV/MP3, or the types its card accepts) blind in both orders, else the user reviews under auto, human or both (under agent or unattended: no judge, bakeoff-no-judge; decide with pick --by agent). agent: its pick wins and it never asks the user: a tie that survives the re-judge is settled among the candidates some run ranked first by the higher mean, recorded as a tie. A sourcing.reviewer in pixelriver/project.json that is not one of its values is project-invalid (never a silent default). human/both: the pick waits in the game's Home page (the candidates blind; for both, the agent's ranking, scores and reasons with them), and the command returns { url, pending: true } at once with the link line **[Your turn: pick the <aspect>](<url>)** for the last line of your message (Home starts when it does not run; --no-browser opens no tab); pixelriver turn wait or pixelriver bakeoff wait blocks. The winner goes to pixelriver/project.json aspects.<aspect>, a wiki decision page and the asset page assets/<aspect>.md (a draft whose Integration you fill). The judge's cost is stated first and logged to .pixelriver/spend.jsonl",
    boolean: BAKEOFF_BOOLEANS,
    load: () => import('./bakeoff.mts'),
  },
  {
    name: 'bakeoff',
    usage: 'bakeoff closeups <aspect> [--target-crop <png>] [--use-size <px>] [--script <file.json> --shot <name> [--game-crop x,y,w,h] [--url U | --preview]] [--three-dir <dir>] [--gpu] [--rejudge [--reviewer <r>] [--agent-judge <a>] [--seed <n>] [--no-browser]]',
    summary: "In-scene close-ups of a 3D bake-off: each candidate in the game's own look at its use size beside the target crop (the crop the brief names, else --target-crop; use size its height in a 720 px frame, else --use-size), by the game's own script when one loads a candidate ({{label}}, {{file}}; --game-crop picks the part), else a turntable of three angles rendered with the game's three.js under a light rig matched to the crop; put first in each candidate's evidence (pixelriver bakeoff review makes them for a 3D bake-off that has none). A scripted close-up is cropped from the screenshot step its run stopped at (--shot, its {{label}} and {{file}} filled in as the script's, else the script's first), and a candidate whose run never got there says why; a script with no screenshot step of that name is refused at once (closeups-no-shot), as is a game it cannot serve. Their browser waits (up to 15 min, then refused: browser-busy; in a review, that refusal becomes its no-close-ups note) while the scenario gate or another browser run of the game runs, and records itself in .pixelriver/locks/browser-<pid>.json until it closes. --rejudge judges once more with them; a tie that survives gets the owner's one page, closeups/tie.md and tie.png, with the judge's one-line recommendation, and pixelriver status lists it with how long it has waited",
    boolean: [...BAKEOFF_BOOLEANS, 'gpu', 'rejudge', 'preview'],
    load: () => import('./bakeoff.mts'),
  },
  {
    name: 'bakeoff',
    usage: 'bakeoff wait <aspect> [--timeout 10m]',
    summary: 'Block until the review is over: while it is still judging (a review run in the background) it follows it, then it returns the agent judge\'s decision or waits for the user\'s pick in the Home page: { state, decision }; exit 0 when done (also when the user called it a tie: state tie), 1 on timeout (state judging or pending while still going), when the review stopped, failed or was replaced (the candidates changed, or a new bake-off was started), or at once when no review is waiting (bakeoff-no-review, with the fix: review)',
    boolean: BAKEOFF_BOOLEANS,
    load: () => import('./bakeoff.mts'),
  },
  {
    name: 'bakeoff',
    usage: 'bakeoff pick <aspect> <label> [--why "<reason>"] [--by human|agent]',
    summary: "Record a pick from the command line (via cli): --by human (the default) ONLY for a pick the user stated to you (recorded as human, relayed by you; agreeing with or overriding the agent judge is recorded only from the pick in Home), or --by agent for your own pick in decide mode (agent:decide). --by agent is refused while a pick waits for the user in the Home page, under any reviewer (bakeoff-review-pending), unless the run is unattended, pixelriver/project.json handsOff is true, or --why quotes the user. Under sourcing.reviewer human or both, --by agent is also refused (bakeoff-user-picks) unless the run is unattended, handsOff is true, or --why quotes the user (the user said \"…\"), and a pick the user already made stands unless --why quotes them handing it over. The label is a candidate label or a blind label (A, B, …). It replaces an earlier decision (not one that wrote to recipe runs) and decides a pick that still waits in Home (pixelriver bakeoff wait then reports this pick). With a recipe run among the candidates (bakeoff add --run), whichever wins, a pick by the user needs --by human and --why with their words (else a usage error): the pick approves a winning run's result (the user's; otherwise as art.approval says, none where it sends the result to the user) and cancels each losing run at once; it is refused, with nothing recorded, when a candidate's run is not as it was added (bakeoff-candidates-changed: a choice not folded yet, a take changed, or the winning run judged or over; the fix says which); a winning run's next line is pixelriver recipe advance <run>, which ships it, and once a pick wrote to runs another pick is refused (bakeoff-choices-written: fork the run you want into a new bake-off)",
    boolean: BAKEOFF_BOOLEANS,
    load: () => import('./bakeoff.mts'),
  },
  {
    name: 'bakeoff',
    usage: 'bakeoff show <aspect> [--json]',
    summary: 'The live bake-off: brief, criteria, candidates (license notes and flags), every review (reviewer and why, blind mapping, agent verdict, user pick) and the decision',
    boolean: BAKEOFF_BOOLEANS,
    load: () => import('./bakeoff.mts'),
  },
  {
    name: 'bakeoff',
    usage: 'bakeoff retire <aspect>',
    summary: "After the pick: the losing candidates' files that sit in the game (public/, src/assets/) move out with their provenance records (into the git-ignored .pixelriver/retired/, as pixelriver provenance retire; nothing is deleted); the winner's files stay. Keep candidates under .pixelriver/ until the pick and nothing needs retiring",
    boolean: BAKEOFF_BOOLEANS,
    load: () => import('./bakeoff.mts'),
  },
  {
    name: 'bakeoff',
    usage: 'bakeoff drop <aspect> --why "<why it was given up>"',
    summary: "Give up a bake-off with no pick (the aspect was made another way, or it never got candidates): its status becomes dropped with the reason, so pixelriver wiki unfiled and lint's bakeoff-open (an error at Finishing) stop counting it; its files stay, and a new candidate or review reopens it. Refused for a decided bake-off (retire its losers instead), while a review runs or its pick waits for the user in Home (bakeoff-review-pending; a waiting pick is dropped only when handed over), and, once a review judged the candidates under sourcing.reviewer human or both, unless the run is unattended, handsOff is true, or --why quotes the user (bakeoff-user-picks)",
    boolean: BAKEOFF_BOOLEANS,
    load: () => import('./bakeoff.mts'),
  },
  {
    name: 'targets',
    usage: 'targets review [<file>|<state>=<file>…] [--sheet <file>=<cols>x<rows>[@<fps>]|<atlas.json>]… [--frames <folder>[@<fps>]]… [--scope "<what this round is about>"] [--title <state>=<title>]… [--all] [--no-browser]',
    summary:
      "The look review, for any content: adds a round of items to the review in the game's Home page (#/review/target-images), writes a numbered sheet of them, and prints the link line **[Your turn: mark N target images](<url>)** for the last line of your message, instead of showing them in chat. Per item the user checks it (almost perfect), chooses Not this (optionally keeping its palette, layout, camera, characters, HUD, lighting or mood) or leaves it, writes as many notes as they like with box, pen or pin marks (like, dislike, idea; keep this or change this), and sends the round. Send again to share later changes. Items: images (.png .jpg .jpeg .webp .svg), animations (.gif; --sheet <file>=<cols>x<rows>[@<fps>] for a sprite sheet grid, 12 fps unless given, or --sheet <file>=<atlas.json> for an Aseprite or TexturePacker atlas whose tags become clips; --frames <folder>[@<fps>] for up to 240 numbered frames), models (.glb, a .gltf with embedded buffers: orbit, turntable, lighting, wireframe, clips), audio (.wav .mp3 .ogg .m4a .flac: a waveform with ranges), video (.webm .mp4), fonts (.ttf .otf .woff .woff2: a sample sheet), text (.md .txt: notes on line ranges) and palettes (.gpl .hex .pal, a JSON colour list); anything else is refused (targets-not-reviewable); up to 20 MB a file, models and videos 50 MB. Notes are anchored at a frame, a view, a time range or lines. A new round adds its items to the same review (earlier rounds, their notes and your round summaries stay); --scope says what the round is about (\"The whole game's look\", \"Asset: the hero model\"). <state>=<file> names the game state an image shows (else the file name without its numbers); --title names a state on the strip; --all shows every draft image in .pixelriver/drafts/images/ that is not an asset draft; no files reopens the open review without a new round. Up to 60 items a round, 200 a review, copied into .pixelriver/play/<session>/images/. Home starts when it does not run and opens in the default browser when no tab shows it (--no-browser: open the printed URL, e.g. in your own browser pane); a Play window can stay open beside it. Returns at once; pixelriver targets wait blocks for the round. Refused in an unattended run (PIXELRIVER_UNATTENDED=1 or CI=true: targets-unattended; choose with fresh judges, references/target-frame-judging.md)",
    boolean: TARGETS_BOOLEANS,
    load: () => import('./targets.mts'),
  },
  {
    name: 'targets',
    usage: 'targets wait [--timeout 60m]',
    summary: "Collect the oldest pending round in the current look review. Several sends give the latest sent marks, changed notes and round comments in order. In --json, more means collect again with play wait --session <id>. If superseded, collect the correction before replying. Use replyTo for the round summary. If closed or state is ended, confirm the decision with the owner first. Ending can release unsent changes. Exit 1 at --timeout (state pending). In Claude Code run it in the background",
    boolean: TARGETS_BOOLEANS,
    load: () => import('./targets.mts'),
  },
  {
    name: 'targets',
    usage: 'targets show',
    summary: 'See rounds, live marks, summaries and pending sends in the current look review. Live marks can differ from sent feedback. Use targets wait to collect it',
    boolean: TARGETS_BOOLEANS,
    load: () => import('./targets.mts'),
  },
  {
    name: 'targets',
    usage: "targets lock <state>=<file>… [--alternate <state>=<file>]… [--round <n>] | targets lock --subject <slug> <file>…",
    summary:
      "Lock the chosen target images (Game Targets): each game state's lead is copied to pixelriver/wiki/art/targets/<state>.<ext>, --alternate images to alternates/<state>-<k>, and a subject review's images (--subject hero) to subjects/<slug>/; records the lock in pixelriver/targets/game-targets.json (lead images already in place are locked as they are). A lead is a PNG, or a self-contained SVG drawn in code (no key needed; its root <svg> with xmlns, and width and height in px or a viewBox; kept outside art/targets/): Playwright's Chromium (the game's, else the CLI's or a global one) draws it through an <img> onto a canvas into <file>.svg.png beside it at its size, and that PNG is the lead every check reads; a refused lock leaves no PNG. With no Chromium the lock is refused: in a game it names npm i -D playwright, then pixelriver playtest install-browser; before the scaffold, lock it after the scaffold. A lead whose shape differs from the game's view (the first WxH under art/direction.md Resolution and on-screen sizes; none yet: its own shape) gets a note: record what the frame shows beyond or short of the picture, and whether it shows the HUD. Then write the targets (pixelriver targets add)",
    boolean: TARGETS_BOOLEANS,
    load: () => import('./targets.mts'),
  },
  {
    name: 'targets',
    usage: "targets add <targets.json> [--scene <scene>] [--task \"<plan task>\"]",
    summary:
      "Add game targets from a JSON list ([{ id: GT-<category>-<nn>, category, statement, source: { image, ref, kind: mark|note|image|spec|implied|decision }, importance: 1|2|3, finding?, tasks? }]), all or none: a finding starts proposed, the rest accepted; ids are never reused. Targets say what the creator's picture and spec settle: a look detail of the picture (kind image) that states a px size, share, grid or hex without \"measured\" in its ref is a warning (measure it on the lead); kind decision marks the builder's own choice, scored but kept out of the weighted score and the aim. --task links every target to that plan task. --scene <scene> makes them a scene's own (its scoped expert pass): ids GT-<scene>-NN (a missing id gets the next number), subject (the scene) stamped, category and source defaulted, each region field one of the scene's regions or frame (a region named only in the statement gets a hint), linked to --task or the scene's plan task. Re-renders pixelriver/wiki/targets/game-targets.md",
    boolean: TARGETS_BOOLEANS,
    load: () => import('./targets.mts'),
  },
  {
    name: 'targets',
    usage: "targets set <id> [--state proposed|accepted|deferred|dropped|superseded] [--reason \"<why>\"] [--task \"<plan task>\"]… [--region <scene region>|frame|none] [--subject <scene>|none]",
    summary:
      "Change a game target: its state (deferred, dropped and superseded need --reason) or the plan tasks it links to (--task adds one; repeatable); --region sets its region (one of its scene's regions in pixelriver/targets/scenes.json, frame for the whole frame, none clears it; a target of no scene: a region of some scene) and --subject its scene (none clears it); a name no scene has is refused with the regions there, and a hero region caps its score",
    boolean: TARGETS_BOOLEANS,
    load: () => import('./targets.mts'),
  },
  {
    name: 'targets',
    usage: 'targets link [<map.json>]',
    summary:
      "Link many game targets to plan tasks in one call. With no file: every target id a plan.md task line cites (\"- [ ] Frog sprite (GT-chars-01, GT-anim-02) — accept: …\") links to that task's text; with a map file: { \"GT-ui-01\": \"<plan task>\", \"GT-chars-02\": [\"<task>\", \"<task>\"] }, or a list of { id, task }. All or none, with the checks of targets set (an unknown id, an empty or over-long task text: nothing is written, each problem named, and an unknown id from the plan with its line). Prints one line: how many targets gained links, how many were already linked, and the accepted targets still without a plan task",
    boolean: TARGETS_BOOLEANS,
    load: () => import('./targets.mts'),
  },
  {
    name: 'targets',
    usage: "targets list [--state <state>] [--category <category>] [--scene <scene>]",
    summary:
      "The game targets with their importance, state and latest score (a scene's targets with their region; --scene: only that scene's)",
    boolean: TARGETS_BOOLEANS,
    load: () => import('./targets.mts'),
  },
  {
    name: 'targets',
    usage: "targets score <scores file or target-check output> [--by <scorer>] [--scope milestone|finishing|other] [--pass <n>]",
    summary:
      "Record a target check (a pass). Its scores: a JSON list of { id, score 0.0-10.0, evidence: [typed refs: capture:, scenario:, unit:, browser:, boot:, device:, owner:, compare:, image:, perf: (a perf hitch report)], gap } (or a /pixelriver:target-check run's output file, which holds that list as scores, at its top or under result; a run that returned no scores is refused with its own error) from a fresh scorer (never the builder; a gap line below 10, one over 300 characters cut at a word end with a warning); prints the check. --pass <n> adds the scores to that pass (the latest: targets a check left unscored), so one check stays one point of the trend. A hero element's target is recorded at its cap when scored above it (4 while a listed technique is absent, 7 while one is partial; \"techniques\" statuses in a score or the latest scene round judge them), said in a capped: line; one nobody judged keeps its score, marked techniques unjudged, and stays open for the next check; --pass joins the latest target check, past any scene round's pass",
    boolean: TARGETS_BOOLEANS,
    load: () => import('./targets.mts'),
  },
  {
    name: 'targets',
    usage: "targets aim --min <0-10> [--importance <1-3>] --why \"<the user's words>\"",
    summary:
      "The aim of target checks, from what the user asked for: the weighted score at --min or more, and no target of importance ≥ --importance (default 3, the essential ones) below 7 (or below --min, when that is lower) nor any other of importance 2 below 4: missing. Until it is set the aim is 8.0, in target checks, scene passes, status and lint alike (\"fully done and polished\": --min 9; a prototype: --min 7)",
    boolean: TARGETS_BOOLEANS,
    load: () => import('./targets.mts'),
  },
  {
    name: 'targets',
    usage: "targets decide <continue|stop|change> --by user|agent --why \"<words>\"",
    summary:
      "What happens at diminishing returns: the user's answer, or the agent's own call in a hands-off build",
    boolean: TARGETS_BOOLEANS,
    load: () => import('./targets.mts'),
  },
  {
    name: 'targets',
    usage: 'targets packet [--scope milestone|finishing|other] [--milestone M<n>] [--ids GT-a-01,GT-b-02 | --scene <scene>] [--rescore latest]',
    summary:
      "Make a target check's packet for fresh scorers (in .pixelriver/targets/check-<n>/): the accepted targets in scope (targets.json; --milestone: those linked to that milestone's plan tasks or cited by them; --ids: that list; else all), the locked leads and the alternate and subject images they cite (images/), captures of the current build (reused from a critic packet or playtest run newer than HEAD's commit, else one pixelriver playtest run), a pixelriver compare sheet per state lead (compare/; a lead with no key state of its own against a play or mid-run shot, never the title and never a shot whose brightness marks a flash or a fade, named in the brief when passed over), brief.md (the scale, typed evidence, gap lines, the output format) and packet.json. Then run /pixelriver:target-check (Claude Code) or hand it to fresh claude -p / codex exec scorers, and record the merged list with pixelriver targets score. --rescore latest: the packet scores targets the latest pass missed; record it with --pass <n>. When it runs the game (no critic packet or playtest captures newer than HEAD) it first waits (up to 15 min, then refused: browser-busy, with no check folder written) while the scenario gate or another browser run of the game runs, looks for captures again once its turn comes (so it reuses the run it waited for), and records itself in .pixelriver/locks/browser-<pid>.json while the game runs. That run is on the machine's graphics card when it has one, and captures an earlier run drew in software are then not reused; the renderer is named in the brief and below each compare sheet. Captures that all show no game (blank) refuse the packet, with no check folder written",
    boolean: TARGETS_BOOLEANS,
    load: () => import('./targets.mts'),
  },
  {
    name: 'targets',
    usage: "targets check [--scene <scene>]",
    summary:
      "Where Game Targets stand: complete or not, and why, on the first line. The weighted score (importance × latest score over the targets from the creator's picture and spec; targets of source kind decision, the builder's own choices, are listed apart and left out of it and the aim, unless one --scene has no other), the aim, unscored targets, open findings, targets without a plan task, the trend, diminishing returns (two target-check passes in a row each gaining less than 0.5; a scene round's pass is no trend point: a blind pick of the last two builds, pixelriver critic pick, says whether to go on) and the next work. Exit 1 unless complete (everything scored, no open finding, the aim met or the decision is to stop); what still scores below 7 is then named, for the owner",
    boolean: TARGETS_BOOLEANS,
    load: () => import('./targets.mts'),
  },
  {
    name: 'targets',
    usage: "targets summary <file.md> [--round <n>] [--reply-to <receipt>]",
    summary:
      "Append the round summary to the wiki. Copy --reply-to from targets wait to select the round. A newer send for that round, an ended review or a different current review invalidates the receipt. Retry with the same file. If supplied, --round must agree. An open round with sent feedback needs its receipt. For a different round answered in chat, use --round. In --json, posted means this summary is the first card in the open review",
    boolean: TARGETS_BOOLEANS,
    load: () => import('./targets.mts'),
  },
  {
    name: 'play',
    usage: 'play [<game dir>] [--checkpoint <area> [--setup <scenario>]] [--no-browser] [--new] [--seed N] [--rebuild] [--latest [--kept <id>]] [--timeout 8h]',
    summary:
      "Open the playtest window for the user: the game's playtest-mode build (vite build --mode playtest, reused when src/, public/ and the root config are unchanged; --rebuild forces a fresh one) runs in a local page (127.0.0.1), windowed at Fit, Desktop 1280x720, Phone portrait or Phone landscape, or full screen (F4). The player plays, and when something is off or great snaps the frame (F2), marks it (box, pen or pin; change this or keep this, each with a note), tags it (bug, feel, art, audio, balance, idea), writes a note and sends it; each note carries the moment (build, seed, size, the playtest kit's clock, game state, objectives and last events, console errors and warnings, the visible text of HTML overlays). A Files tab lists the build's textures, audio, models and other files (loaded by the game so far or not), each with its source file and how PixelRiver made it (provenance), with a texture viewer (zoom, pixel grid), an audio player with a waveform, and a note on any file. Pause (F9) needs the playtest kit. The window stays open (8 h by default) while you keep working; the player presses \"Reload with fixes\" to get your changes (a new build). Writes .pixelriver/play/<session>/ (session.json, builds/, notes/<n>/ with note.json, frame.png, marked.png). Opens in the default browser (--no-browser: open the printed URL in your own browser pane); run again, it goes on with the open window and its session (notes, replies, a question not answered yet), unless the player ended that session or --new asks for a fresh one. Returns at once; pixelriver play wait hands over the notes. --checkpoint <area> (the M1 core-loop checkpoint, or any area: music, controls, art…) adds a card at the top of Notes that asks the owner one question (core-loop: \"Is this fun yet? What's missing?\"; Fun / Partly / Not yet / Not now, and their words) and --setup <scenario> opens the game on a setup (a committed pixelriver/scenarios/<name>.json's inject, else a setup the game declares) once the playtest kit is ready; pixelriver play wait hands over the answer and records it as pixelriver wiki verdict does (refused in a hands-off build: play-hands-off). The Controller chip in the top bar shows connected pads (standard mapping or not, buttons and axes, never a device id), page and game focus, the menu row the game reports (state.game.menu) and a 20-second check (A, B, Start, the stick) recorded in .pixelriver/device/<stamp>.json as device evidence, which wait hands over too. Needs a Vite game; refused in an unattended run (PIXELRIVER_UNATTENDED=1 or CI=true: play-unattended)",
    boolean: PLAY_BOOLEANS,
    load: () => import('./play.mts'),
  },
  {
    name: 'play',
    usage: 'play wait [--session <id>] [--timeout 60m]',
    summary: "For a look review, use --session <id> to collect feedback as targets wait does. For a playtest, block until the player sends something. A checkpoint verdict comes first (state verdict, kind verdict: { area, verdict, words }, recorded in pixelriver/wiki/verdicts.md and brief.md as pixelriver wiki verdict does, with what to do next), then a controller check (the window's Controller chip; state device: its .pixelriver/device/<stamp>.json to cite as device evidence), else playtest notes: every new, edited or deleted one (marking it seen in the window): its name, its points (tags, words, marks numbered as on marked.png), the frame, the file it is about with its source and provenance, where the player was (size, full screen, game frame and time, seed, build), game state, objectives, last events, uncaught errors, console errors and the HTML overlay text, then what to do next. An answer the player typed under a note you asked about comes as note <n> answer: \"…\" (counted as answered; the note is not printed again). A notes hand-over starts, once, with one line naming the owner's place for the object menu when they chose one. Exit 0 with state ended once the window closed and every note was handed over; exit 1 at --timeout with nothing new (run it again). In Claude Code run it in the background and again after each answer",
    boolean: PLAY_BOOLEANS,
    load: () => import('./play.mts'),
  },
  {
    name: 'play',
    usage: 'play reply <n>|checkpoint [--status working|fixed|wontfix|question] [--say "<words>"] [--propose <json>] [--item <point>] [--session <id>]',
    summary: 'Add to the thread of playtest note <n> in the window: a status (fixed lights its "Reload with fixes" button) and words for the player, on the whole note or one of its numbered points (--item); every reply stays. play reply checkpoint --say "<words>" puts your one line under the owner\'s answer to the checkpoint. For an open look review, use --session <id> and reply only to a delivered note that is still current',
    boolean: PLAY_BOOLEANS,
    load: () => import('./play.mts'),
  },
  {
    name: 'play',
    usage: 'play notes [--full] [--session <id>]',
    summary: "The newest playtest session (or --session): its build, a running or failed rebuild, whether the window is open, and every note with its status and your reply (--full: each note as wait printed it); its first line names the owner's place for the object menu when they chose one. On a look review, see current notes, including unsent drafts. Use targets wait for sent feedback",
    boolean: PLAY_BOOLEANS,
    load: () => import('./play.mts'),
  },
  {
    name: 'play',
    usage: 'play stop [--session <id>]',
    summary: 'Close a session only at the owner’s request. A look review requires --session <id>. Before ending it, explain that a wait can also receive unsent notes and marks',
    boolean: PLAY_BOOLEANS,
    load: () => import('./play.mts'),
  },
  {
    name: 'play',
    usage: 'play versions [--build]',
    summary: "The game's playable versions for Play latest: each finished milestone, the finished game, and in-between versions that passed the playtests, with their state (waiting, building, ready, failed). They are built in the background apart from the working tree; --build runs that build here. pixelriver play --latest opens the newest in the owner's Play window, in a hands-off build too",
    boolean: PLAY_BOOLEANS,
    load: () => import('./play.mts'),
  },
  {
    name: 'play',
    usage: 'play replay <n> [--session <id>] [--current]',
    summary: "Replay a playtest note's recorded input on its own build. The note's input was recorded from the game's load; the game's declared observations are compared. The window records a fresh run's input through the game's input adapter (the note says whether its recording is available, else why not); the replay runs in a fresh browser context on the frozen build kept for the note, at the recorded size, seed and declared settings (never the player's storage), and compares the game's declared observations (its fingerprint) at every checkpoint and at the note's moment. Outcomes: verified (every checkpoint matched: those observations, not every pixel), diverged (the first checkpoint that differed, its fields and the inputs near it), incomplete, unsupported, source-missing (the build is gone or its files changed: never replaced by a newer one). --current builds the game as it is now (a playtest-mode build) and replays the same input on it: matched or changed, a change investigation, never verified. Writes .pixelriver/play/<session>/notes/<n>/replays/<run>/receipt.json. A build that refuses the recording reports why without a final frame. A completed replay saves final.png and the first mismatch saves mismatch.png and mismatch-state.json. Exit 0 only when verified (--current: when it ran to the end); needs Playwright",
    boolean: PLAY_BOOLEANS,
    load: () => import('./play.mts'),
  },
  {
    name: 'play',
    usage: 'play export-replay <n> --name <scenario-name> [--session <id>]',
    summary: "Export playtest note <n>'s input recording as a scenario candidate. It writes pixelriver/scenarios/inputs/<name>.json (the recorded input) and pixelriver/scenarios/candidates/<name>.json, a script whose {\"inputs\": {file, sha256}} step replays it through the game's input adapter. It asserts nothing, and a gate reads only the files directly in pixelriver/scenarios/, so none runs it until you add an expect that fails before your fix and passes after and move it there. Never overwrites",
    boolean: PLAY_BOOLEANS,
    load: () => import('./play.mts'),
  },
  {
    name: 'provenance',
    usage: 'provenance derive <src> <dst> --processing "<what was done>" [--retire-source]',
    summary:
      'Give a converted, trimmed, resized or copied file the provenance record of its source. The record (provider, model, plan, license, request) is copied with derivedFrom { asset, processing }, so pixelriver services licenses still accounts for it. The source needs a record (pixelriver image and pixelriver http --out write one; a .pixelriver/ draft keeps its record in the git-ignored .pixelriver/assets-meta/, never in the committed pixelriver/provenance/). --retire-source moves a replaced original out of the game (as pixelriver provenance retire). Asset pages whose managed blocks list the file are rewritten from the records',
    boolean: ['retire-source'],
    load: () => import('./provenance.mts'),
  },
  {
    name: 'provenance',
    usage: 'provenance add <file…> --source <capability-id> --how "<how it was made>"',
    summary: 'A record for a file PixelRiver did not fetch: made in code (agent.code-2d, agent.procedural-sfx, …), drawn by hand, or downloaded from a source on a card (its license entry for your plan is recorded). --source takes a capability id, or a provider id whose card has one capability (fontsource). A hashed dist/ copy of an npm font is recorded at its node_modules package file, which covers every build. Asset pages whose managed blocks list the file are rewritten from the records',
    boolean: ['retire-source'],
    load: () => import('./provenance.mts'),
  },
  {
    name: 'provenance',
    usage: 'provenance move <src> <dst>',
    summary: 'Move a file and its provenance record together (the record names the new path; nothing else in it changes); the destination must not exist',
    boolean: ['retire-source'],
    load: () => import('./provenance.mts'),
  },
  {
    name: 'provenance',
    usage: 'provenance retire <file…>',
    summary: 'Take files out of the game (a replaced original, a bake-off loser): each moves into the git-ignored .pixelriver/retired/<time>/ with a copy of its record next to it, and its record leaves pixelriver/provenance/. Nothing is deleted',
    boolean: ['retire-source'],
    load: () => import('./provenance.mts'),
  },
  {
    name: 'library',
    usage: 'library [<path>] [--kind image|mesh|audio|data|file] [--no-receipt]',
    summary: "Everything this game has had made, one line per asset. A receipt is the record PixelRiver keeps, in .pixelriver/recipes/runs/ on this machine, each time a command makes or changes an asset: its option values, the files it read and wrote with a fingerprint of each (a content hash), and a kept copy of each file it made. Each line gives the asset's path, kind and state (in the game, a draft under .pixelriver/, retired, or missing: its file is gone, and --json says changed), then how often it was made, when last, by which command and provider and in which run (the run id pixelriver receipt show takes). A file derived from another with pixelriver provenance derive (a shipped copy of a draft) has the receipt of its source, found by the content hash its record pins. An asset known only from a provenance record says recorded without a receipt (its receipt could not be written, or it was recorded by hand), no receipt (made before receipts), or receipt not on this machine when its record names a run this machine does not have (a clone: the file is then compared with the hash its record pins, changed since its record when it differs). A file is compared with its newest receipt by content hash: changed since when it differs, not read when it is there and could not be read (a link). A file moved or retired with pixelriver provenance move or retire keeps the receipts made at its old path; files made outside the project are listed apart by name. The count line says how many copies the receipts keep and their size: nothing clears them yet. <path> keeps one project path or the folder below it (from the project root), --kind one kind, --no-receipt only the assets with no receipt here, of their own or their source's; --json has every field of every asset (madeFrom: the receipts it was made from, one level), every problem and the store's size",
    boolean: ['no-receipt'],
    flags: ['kind'],
    load: () => import('./library.mts'),
  },
  {
    name: 'made',
    usage: 'made <file, folder or "glob">… --tool <name> --what "<words>" [--script <file>] [--from <file>]… [--by agent|person]',
    summary: "Record files no recipe run can hold. A record gives the owner nothing to follow, pick from or compare, so work an agent makes its own way is handed in to a run instead, a folder of parts at once (recipe run custom --file). Everything one script wrote is one record: name the folder or a glob (* in a folder, ** across folders) and --script <the script>. A file recorded this way and built again since is recorded again at its path, the new receipt taking the old one's place. It writes a sealed one-step receipt of a hand step (who, the tool, what was done, each --from input and each file with its content hash, when) and a provenance record of each file naming it, so library, the Workshop and recipe capture read it. --tool takes any words; a capability on a provider card (blender.mcp) records that card's licence, other words leave the licence not known. --by says who made them (agent by default). Each path is recorded with its name as it is on disk. A file whose record pixelriver run wrote by itself is recorded again, the new receipt taking its place. In a folder or a glob the media files count, and one something else recorded is left as it is, and said. Refused: no file or one not there (made-no-file), a folder or a glob without --script (made-folder), a file outside the game or under .pixelriver/ or pixelriver/ (made-outside), a named file a run, receipt or record already names and that is as it was, or whose license asks something of the game that another --tool would drop (made-recorded, naming it), no --tool (made-no-tool), no --what (made-no-what). Its next line is the command that hands the files in as a run",
    flags: ['tool', 'what', 'script', 'from', 'by'],
    boolean: ['brought'],
    load: () => import('./made.mts'),
  },
  {
    name: 'made',
    usage: 'made <file, folder or "glob">… --again',
    summary: 'Record again files pixelriver made recorded that were made again since, the same way: each keeps the tool, the words, the script and the files its record names, with its content as it is now, in one new receipt for each old one, and each file recorded is named. In a folder that is every such file, so run it only when that is so of all of them: a file changed another way is recorded with --tool and --what. The gate names such files in the commit that takes them, with the command for exactly those. A file that still fits its record is left as it is, and one a recipe run, another command or pixelriver run by itself recorded, or whose script is gone, is left and said',
    boolean: ['again'],
    flags: [],
    load: () => import('./made.mts'),
  },
  {
    name: 'made',
    usage: 'made <file or folder>… --brought [--what "<words>"]',
    summary: 'Record files that were in the game before PixelRiver tracked them (an onboarded game, one made with an older PixelRiver): each media file named or under a folder named, in one receipt, as brought in, its origin, maker and licence not known (the owner\'s to answer: services licenses and the done audit list it so, never as cleared); a file under a folder that is recorded already is left as it is. --tool, --by and --from are refused with it (made-brought)',
    flags: ['tool', 'what', 'script', 'from', 'by'],
    boolean: ['brought'],
    load: () => import('./made.mts'),
  },
  {
    name: 'receipt',
    usage: 'receipt show <run id | asset path>',
    summary: "One receipt in full, by its run id or an asset path. It gives the command and who ran it, every option value, each file it read and wrote with its content hash and measured facts, the provider and its job id, and the copy it kept of each file it made. An asset path shows its newest receipt, how many older ones it has and the receipts that made its inputs; a file derived from another with no receipt of its own (pixelriver provenance derive) shows how it was derived, then its source's receipt; a file made outside the project is named by its file name alone",
    flags: [],
    load: () => import('./receipt.mts'),
  },
  {
    name: 'receipt',
    usage: 'receipt verify [<run id>…]',
    summary: "Check every receipt, or the runs named. Each line of a receipt's log carries a fingerprint (a hash) of the line before it, and its last line seals it, so it checks each run's header, that no line was changed, removed or added after the seal, each kept copy against its fingerprint, and that a one-step run was finished; and it compares the fingerprint of the whole log that each provenance record names with the log's own (digest-mismatch). A record whose run is not on this machine is listed, not counted as a problem; a record that cannot be read, or whose receipt link is damaged (link-damaged), is. Exit 1 when anything is wrong",
    flags: [],
    load: () => import('./receipt.mts'),
  },
  {
    name: 'recipe',
    usage: 'recipe list [--makes <kind>]',
    summary: "The shelf of recipes, one line each. Every recipe a run could use, with its title, what it makes, where it comes from and what it hides (of one id the game's own in pixelriver/recipes/<id>/ is used, else your own in recipes/<id>/ of your PixelRiver home, else the one shipped with PixelRiver), its presets, whether it is proven in this game (a run of it as it is now has an approved result; a stand-in's approval counts and is labelled) and how many problems recipe check finds in it. --makes image|mesh|audio|data|file|any keeps the recipes whose result is of that kind. A recipe is a folder: recipe.json (its inputs, its steps in order and its results), prompts/ and presets/ (named sets of option values; a game folder holding only presets/ adds presets to the shipped recipe of its id; a folder of your own with no recipe.json is not read, and is named as a problem). Outside a game project the shipped recipes and your own are listed",
    flags: ['makes'],
    details: [
      'Words: a recipe is a list of steps that makes one kind of asset (a sprite), from inputs you give it.',
      'A step is one piece of work: PixelRiver runs a command, your agent does a task, a check measures, or you pick.',
      'A take is one result of a step; a step may make several takes for you to pick one from.',
      'A preset is a named set of option values for a recipe (a bigger painting, a drawn variant).',
      'A variant is another way to do one step (painted by an image model, or drawn in code); a preset can pick it.',
    ],
    load: () => import('./recipe.mts'),
  },
  {
    name: 'recipe',
    usage: 'recipe show <id> [--preset <name>]',
    summary: "One recipe as a strip a person can review before it spends anything: its inputs, its stages in order, and for each step a line in words (the command it runs or the agent work it hands out, what it reads, its takes, when it runs and how it retries), its variant in force (the preset's, else the first listed that is ready here) and the others, each option on the basic and the advanced rail with its value under the preset (--preset; else the recipe's own value, else the step type's default), and the options the recipe fixes",
    flags: ['preset'],
    load: () => import('./recipe.mts'),
  },
  {
    name: 'recipe',
    usage: 'recipe check <id | folder> [--dry-run [--preset <name>] [--input <name>=<value>]… [--set <step>.<option>=<value>]… [--variant <step>=<id>]… [--from <step> --bring <input>=<path>…] [--stop-at <step>] [--skip <step>… [--by person --why "<their words>"]] [--trial | --production] [--name "<what it makes>"] [--out <result>=<path>]…]',
    summary: "Check a recipe, by its id or its folder: every problem with its code, where it is (the file, the step and variant, the field) and how to fix it. It checks each field, that every reference names a recipe input or an earlier step's output that exists, no loop, each option is one the step type has with a legal value, each preset sets only options on a rail (and names the variant whose own option it sets), prompt files exist and fill only recipe inputs, every variant makes the outputs that are used, nothing that feeds a step input promises a fact that contradicts what it needs (a fact nothing promises is measured before the step runs), and that a step making several takes is read only through one choose step. A recipe with a step for each item of a list input (each) or a step that is another recipe (use) is checked as a run would hold it, each group once with a stand-in item; a step that runs an operation of a service card (service) is held to the operation its approved card declares (its inputs, options and outputs), and a step that runs a desktop app (app) is refused as not yet supported. Exit 1 when there is a problem. A step whose type this version of PixelRiver cannot run yet (recipe types says which run) is a warning, not a problem: recipe run refuses a run that would reach it. --dry-run (on a recipe with no problem) also prints its stages in order, the variant of each step under --preset, and what a run of it can spend at worst: per paid step its takes times its tries and the provider it will use where that can be told before the call (Codex's built-in images, on the Codex plan, when no OpenAI key is usable and none is named), in the provider's units where its card has a cost table (or a cost note with a price a picture: the most of them), else the number of calls and that the cost is not known in advance (with the card's token rates where it prices by the token); agent work whose tool is a service billed per call says so, its cost not known in advance. With any of recipe run's own flags (--set, --variant, --from, --bring, --stop-at, --skip) it is the run recipe run would make of the same words, planned by recipe run's own code and refused as that run would be, each step it does not run said so; a run with a step that has no ready variant is not priced: it says what is not ready and the command that sets it up. --trial, --production, --name and --out are taken as recipe run takes them, so a run's command pastes in whole: they change no price, and the dry run uses them for nothing. It runs nothing, spends nothing and writes nothing; where a card can read the provider's balance and a key is there it reads it over the network and says it (never a refusal)",
    flags: ['preset', 'input', 'set', 'variant', 'from', 'bring', 'stop-at', 'skip', 'by', 'why', 'name', 'out'],
    boolean: ['dry-run', 'trial', 'production'],
    load: () => import('./recipe.mts'),
  },
  {
    name: 'recipe',
    usage: 'recipe types',
    summary: "Every step type a recipe's tool or check step can name, from PixelRiver's registry: what it runs, its inputs (with the facts each needs), its options with their type and rail, its outputs (with what each promises), whether it can spend, and whether this version of PixelRiver runs it. For writing a recipe; --json has every field",
    flags: [],
    load: () => import('./recipe.mts'),
  },
  {
    name: 'recipe',
    usage: 'recipe copy <id> [--as <new id>] [--to home]',
    summary: "Copy a recipe into the game to change it there. The recipe, shipped, your own or the game's, goes into the game's pixelriver/recipes/<new id>/ (the same id by default, which then takes the place of the shipped one and your own) with its prompts and presets: its id is rewritten and its from set to <id>@<revision>. --to home copies it into recipes/<new id>/ of your PixelRiver home instead, as your own for every game (no game needed). It never overwrites a file; without --to home it needs a PixelRiver project",
    flags: ['as', 'to'],
    load: () => import('./recipe.mts'),
  },
  {
    name: 'recipe',
    usage: 'recipe capture <asset> [--as <id>]',
    summary: "Draft a recipe from the hand steps that made an asset. It walks back from the asset's receipt (named by its provenance record, else the newest that made its bytes) through the receipts that made each input, and writes pixelriver/recipes/<id>/ (default id: from the asset's name; never over a folder that is there): a tool step for each step a recipe can run, with only the options the person gave; an image made several at a time as takes and a pick; an agent step for a step a recipe cannot run yet, or for what the agent drew or changed by hand; a file input for anything else. Prompts are written word for word; a value the receipt holds redacted or shortened is left out and named (a prompt in that state refuses the capture), and text the redactor would change refuses it before anything is written. It then checks the draft and prints its strip, what it could not capture, the edit that makes it reusable and what to run next. An asset a recipe run shipped is refused: copy that recipe, or fork the run",
    flags: ['as'],
    load: () => import('./recipe.mts'),
  },
  {
    name: 'recipe',
    usage: 'recipe run <id> --input <name>=<value>… [--file <output>=<path | folder> [--how "<a step taken>"]…] [--preset <name>] [--set <step>.<option>=<value>]… [--variant <step>=<id>]… [--from <step> --bring <input>=<path | <run id>:<step>[.<output>][:<attempt>[:<index>]]>…] [--stop-at <step>] [--skip <step>… [--by person --why "<their words>"]] [--aspect <name>] [--batch <label>] [--name "<what it makes>"] [--trial | --production] [--out <result>=<path>]… [--wait <seconds>]',
    summary: "Run a recipe. It loads and checks the recipe (one with a problem is refused) and makes the run: its header pins the recipe's files, the inputs (a file input is given as a path and kept in the run), the options in force (the recipe's, then the preset's, then each --set of an option on a rail) and the variant of each step (the --variant asked for, else the preset's, else the first listed that is ready here; nothing ready refuses the run). Before the run is made it says what it can spend at worst (once, on stderr, naming the provider a paid step will use when it can tell: Codex when no OpenAI key is usable); then it prints the run id on a line of its own and the strip, and starts the run's worker, a process of its own that runs the steps PixelRiver can run, and watches it: it returns when the run waits on something (a pick, a failed or unclear step), is finished or stuck, or after --wait seconds (default 100), saying which step is still going and for how long. Killing the command does not stop the worker. A step whose retry is due runs again (on an error code with the retry's option changes, or until its check passes), at most its retry's max times. --from <step> starts the run there: a step listed before it runs only when a step the run runs reads it (a check there only when it judges what is read), the others are skipped and so are the inputs only they use; each --bring gives one input of that step a file (a path, or a take of another run written <run id>:<step>[.<output>][:<attempt>[:<index>]]), measured against what the input needs before the run is made (refused with what was measured). --stop-at <step> ends the run when that step is done, sealed done with no approval asked. --skip <step> leaves one step of the run out, recorded with who asked (the agent on its own, or with --by person --why '<their words>' the person, as a pick relays theirs; a run request from the Workshop carries the owner's), never as done or passed: a step nothing that runs reads (a check, a preview), or one whose recipe names a pass-through (its skip field: the earlier output or input a reader gets instead); a pick, a step a later step needs with no pass-through, or the step a result comes from is refused with the reason and what to run instead (recipe show says which steps can be skipped). A step outside the span --from and --stop-at give needs no --skip (a note says so). A result that waits for approval names the checks that did not run. At agent work the run waits and says what to do: the instructions, the files to make and the recipe submit command. Its result then waits for approval by the game's art approval rule (art.approval: all of it, the early art, none of it, or the person's own words); in an attended build with no rule the run is refused until the person is asked (a run with --stop-at asks no approval). --out gives a result the path in the game it ships to once approved. A step whose type PixelRiver cannot run yet stops the run and says so. What it can spend is worked out as recipe check --dry-run does; a run with a step that can spend needs --trial (a trial piece, a bake-off candidate, an aspect's first representative) or --production, and a production run is refused while the core-loop gate is not open (pixelriver gates), with the gate's reason; a production run that can spend and makes a 3D model (makes.kind mesh, or a result that is a mesh) also names its --aspect and is refused until that aspect's art trial is accepted. A run that would reach a step whose type this version cannot run (pixelriver recipe types) is refused before it is made. --name says what the run makes in a few words: letters, digits, spaces and . ' _ -, at most 60 characters (its subject: turn rows, Home, recipe status and the Library name the run by it, and a fork keeps it); by default the base name of the --out path, else the first words of the recipe's first required text input (the Sprite's brief). --file hands in agent work made already, as recipe submit does, so the run starts at its approval: one file, or a folder (or \"<folder>/*.png\") whose files are the parts of one piece of work, each named for its part (lower-case words joined by hyphens) and each a result of its own (recipe run custom --file file=<folder> --out part=<path with {item}>), with one --how for each step you took",
    flags: ['input', 'file', 'how', 'preset', 'set', 'variant', 'from', 'bring', 'stop-at', 'skip', 'by', 'why', 'aspect', 'batch', 'name', 'out', 'wait'],
    boolean: ['trial', 'production'],
    load: () => import('./recipe.mts'),
  },
  {
    name: 'recipe',
    usage: 'recipe advance <run> [--resend <step> --trial | --production] [--attach <step>=<job id>] [--drop <choice>] [--out <result>=<path> [--replace]] [--wait <seconds>]',
    summary: "Carry a recipe run on and watch it. It starts the run's worker when none holds the run and it has work (a step to run, a choice to fold, a paid call whose worker stopped, which is recorded as unclear and never sent again by itself; a provider job a service step logged is polled again and collected, never made again), then watches as recipe run does: it returns when the run waits on something, is finished, sealed or stuck, or after --wait seconds (default 100). A second advance while a worker is at work only watches. --attach <step>=<job id> names the provider job a service step's lost create answer made (recipe status lists the provider's recent jobs where the card can list them): it is logged for that unclear attempt and the worker polls and collects it, sending nothing new. A logged job the worker stopped at (its time limit, a card not approved now, a result on a host the card does not list, a job id the provider does not know) stays open and collectable: advance says why, that it was billed, and the command that goes on, and on a card not approved now it stops at once (exit 1). --resend <step> sends a step whose paid call may have been billed and never answered (unclear) once more, with the options that attempt was asked with, and can pay again: the only way such a call is ever sent again, so check the provider's own record first; it answers that attempt only, is refused for a step that is not unclear, and says what it is, --trial or --production, as a new run does (a production resend is refused while the core-loop gate is not open). A re-roll or resend choice that can spend and that no command on this machine gave a purpose (a choice file that came with the folder) is never started: recipe reroll or --resend with --trial or --production starts it, --drop <choice> drops it. --out <result>=<path> gives a result the path in the game it ships to (an approved result waiting on one ships then); a path outside the project, under .pixelriver/ or through a link is refused, and so is one that holds another file unless --replace, which retires that file as provenance retire does. On a run sealed approved it finishes what a stopped process left undone: the provenance record of each shipped file and the receipt committed in pixelriver/receipts/<run>/",
    flags: ['resend', 'attach', 'drop', 'out', 'wait'],
    boolean: ['replace', 'trial', 'production'],
    load: () => import('./recipe.mts'),
  },
  {
    name: 'recipe',
    usage: 'recipe status [<run>] [--stand-ins]',
    summary: "The open recipe runs, one line each, or one run step by step. For a run: each step's state, a running step's time so far against the usual time for its step type on this machine, when its worker last said it is alive (or no worker: recipe advance continues it), what the run waits on with the command that answers it (for an approval: who approves it by the game's rule), the takes to pick among, the choices not folded yet, each result approved, shipped or set aside (for one that waits, the last approval or set-aside it ignored and why), and each service step's provider jobs with until when each result is kept and when the provider last answered; for a create whose answer was lost, the provider's recent jobs where its card can list them (or why not), to name one with recipe advance --attach. --stand-ins lists instead the picks and approvals an agent made as a stand-in for the person in a hands-off or unattended build (what the person's rule would have sent to them), in every run or the one named. --json has the computed state and the lock's",
    flags: [],
    boolean: ['stand-ins'],
    load: () => import('./recipe.mts'),
  },
  {
    name: 'recipe',
    usage: 'recipe pick <run> <step> <take> --by agent|person [--why "<reason>"]',
    summary: "Pick a take at a recipe run's pick step. A take is <attempt> or <attempt>:<index> (recipe status lists them). --by person records the person's own pick, which you relay from what they said (--why: their words). --by agent is your own pick and needs --why: it is allowed when sourcing.reviewer is agent or when art.approval.mode is none (the agent approves all the art: recorded as picked under the approval rule), and refused when the game's sourcing.reviewer leaves picks to the person (human, both, auto or unset), unless the build is hands-off (granted on this machine) or unattended, where it is recorded as a stand-in for the person with the reason. The pick is written as a choice file and folded into the run at once, or by the run's live worker",
    flags: ['by', 'why'],
    load: () => import('./recipe.mts'),
  },
  {
    name: 'recipe',
    usage: 'recipe reroll <run> <step> [--trial | --production] [--wait <seconds>]',
    summary: "One more attempt of a recipe run's tool or service step (a service step makes one new job under the new attempt; it is refused while the step is unclear or out on its paid call). It is taken while no step has used what the step made (a check that failed does not count as a use, so the step it checked can be made again); on agent work whose submissions the store refused up to the limit it opens a new round. An attempt that can spend says what it can spend first and then what it is, --trial or --production, as a new run does: the run's own start is no consent for it (a production re-roll is refused while the core-loop gate is not open). It is written as a choice file; the run's worker folds it, runs the new attempt (one take) and the steps after it, and the command watches as recipe advance does",
    flags: ['wait'],
    boolean: ['trial', 'production'],
    load: () => import('./recipe.mts'),
  },
  {
    name: 'recipe',
    usage: 'recipe submit <run> <step> --file <output>=<path | folder>… [--how "<a step taken>"]…',
    summary: "Hand in your agent work for a recipe run's agent step: one --file for each file the step makes (recipe status names them, with what each must measure as; a list output takes one --file per file; a step that runs for each part, by its own id, takes the folder the parts are in, each file named for its part). --how, once per step you took in order (the tool and what you did), is kept with the attempt: recipe capture drafts a recipe's steps from a custom run's words. The files are copied into the run and written as a choice file, folded at once when no worker holds the run. Only the receipt store records the outcome: it keeps the files as takes when every one is there and measures as the step promises, else the attempt is failed with what was measured and the step waits on your work again (after three submissions refused by measure the run waits on the failed step; recipe reroll <run> <step> opens a new round). Refused for a step that is not waiting on agent work",
    flags: ['file', 'how'],
    load: () => import('./recipe.mts'),
  },
  {
    name: 'recipe',
    usage: 'recipe cancel <run> --why "<reason>"',
    summary: "End a recipe run: it is sealed cancelled with the reason. It is written as a choice file and folded at once when no worker holds the run; with a worker at work it takes effect between steps, so a paid call in flight is never cut off. After a result shipped it is sealed approved without the results not made yet. It is refused while an approved result has not shipped: give it its path (recipe advance --out) or set it aside first",
    flags: ['why'],
    load: () => import('./recipe.mts'),
  },
  {
    name: 'recipe',
    usage: 'recipe approve <run> [--result <name> | --all] --by person [--why "<their words>"] | --by agent (--rule "<part>" | --why "<reason>") [--out <result>=<path>] [--replace]',
    summary: "Approve a recipe run's result: it ships into the game. --all approves every result that waits and passed its checks, on one word (the parts of one piece of work), and names each: one whose check failed or never ran, or that the rule keeps for the person, is left, and named with why. --by person records the person's approval, which you relay from what they said. --by agent is your own approval and is taken only where the game's art approval rule (art.approval in pixelriver/project.json) lets the agent approve this result: none of it; the early art, once the person approved an earlier run of the same recipe, preset, options and aspect (recorded under that run); the person's confirmed own words, with --rule naming the part of them that lets you; else it is refused, saying why and who approves. In a hands-off build (granted on this machine) or an unattended run it is a stand-in's approval for the person, with the reason. The agent never approves a result whose check failed. The approval names the result's current take and is written as a choice file; folded at once when no worker holds the run, it ships: the take copied to its path (--out, or the one given before), the run sealed approved, the file's provenance record written (the recipe, the run and its fingerprint, and the provider, model and licence of the step it was made by) and the receipt committed in pixelriver/receipts/<run>/. A path that holds another file is refused unless --replace, which retires that file as provenance retire does; an approved result with no path waits on one (recipe advance --out)",
    flags: ['result', 'by', 'why', 'rule', 'out'],
    boolean: ['all', 'replace'],
    load: () => import('./recipe.mts'),
  },
  {
    name: 'recipe',
    usage: 'recipe set-aside <run> [--result <name>] --why "<reason>" --by person | --by agent',
    summary: "Set a recipe run's result aside instead of approving it: nothing ships, and once every result is shipped or set aside the run is sealed (set-aside when none shipped). --by person relays the person's word; --by agent is your own. It names the result's current take and is written as a choice file, folded at once when no worker holds the run. To make it again, start a new run. A result that shipped is set aside only by the person (--by person), as their later word: kept beside the run, the file stays in the game, and recipe advance hands it to you to redo as a fork",
    flags: ['result', 'by', 'why'],
    load: () => import('./recipe.mts'),
  },
  {
    name: 'recipe',
    usage: 'recipe fork <run> --at <step> [--file <output>=<path> [--how "<a step taken>"]…] [--set <step>.<option>=<value>]… [--unset <step>.<option>]… [--preset <name>] [--variant <step>=<id>]… [--input <name>=<value>]… [--aspect <name>] [--batch <label>] [--name "<what it makes>"] [--trial | --production] [--resend <step>] [--unskip <step>]… [--out <result>=<path>]… [--wait <seconds>]',
    summary: "Fork a recipe run at one of its steps. It starts a new run from that step of the earlier run (open or sealed, on this machine or committed in pixelriver/receipts/), and may change the options of that step and of the steps after it. The new run pins the earlier run's own recipe files (never the folder's, which may have changed) and names it as its parent. The step given, every step its outputs lead to and every check that did not pass there run again (a check costs nothing, so a result never loses a failed check by being forked), and nothing else runs: every other step that finished there is reused as it is, its takes read by hash from the run that made them (a fork at a pick step picks again among the same takes), and a skip there stays a skip: a step the owner skipped there (recipe run --skip) stays skipped by the owner, and --unskip <step> runs one the fork reaches after all (a fork at such a step needs it). A step the fork needs that did not finish there (unclear, failed, running) is refused: settle it there or fork at it; a fork at a step whose paid call is unclear there sends it again only with --resend <that step> (the earlier call may have been billed). --set changes an option on a rail of those steps only (an option it takes the place of, such as the cell beside a fit, is left out, and the fork's note says so), --unset <step>.<option> clears one there (the step runs as though it were never given), --preset and --variant only where they change those steps alone, and --input only an input no reused step uses: anything else is refused, naming the step to fork at. A take the fork reads that is not on this machine (a take never approved, on a clone) is read from the file in the game with its hash, else the fork is refused before anything is made, naming the step. Like recipe run it says what it can spend at worst (only what it runs again) before the run is made, needs --trial or --production when it can spend, is refused as production while the core-loop gate is not open and in an attended build with no art approval rule, then starts its worker and watches. --out gives a result the path it ships to (by default the earlier run's). recipe status of the earlier run lists its forks; recipe reroll does not re-roll a reused step (fork at it instead). --file hands in the agent work of the step it is at, made already, with --how for each step you took",
    flags: ['at', 'file', 'how', 'set', 'unset', 'preset', 'variant', 'input', 'aspect', 'batch', 'name', 'out', 'wait', 'resend', 'unskip'],
    boolean: ['trial', 'production'],
    load: () => import('./recipe.mts'),
  },
  {
    name: 'recipe',
    usage: 'recipe requests [--all]',
    summary: "List the owner's Workshop briefs, run requests, notes and approval requests, open first. --all includes requests taken back before any hand-over",
    boolean: ['all'],
    flags: [],
    load: () => import('./recipe.mts'),
  },
  {
    name: 'recipe',
    usage: 'recipe requests wait [--timeout <minutes>]',
    summary: 'Wait for Workshop requests and answers on briefs, mark them seen and show the next steps. For all Home activity use pixelriver turn wait. Requests and choices grant no consent to spend',
    flags: ['timeout'],
    load: () => import('./recipe.mts'),
  },
  {
    name: 'recipe',
    usage: 'recipe requests reply <n> --status asked|running|done|declined [--run <run id>] [--say "<words>"] [--choices "A | B"]',
    summary: "Use asked with --say for a question. Before starting a brief, --choices offers 2 to 6 options in the Workshop. Running and done identify the run. Declined gives a reason. An approval rule is done when set and names no run",
    flags: ['status', 'run', 'say', 'choices'],
    load: () => import('./recipe.mts'),
  },
  {
    name: '_recipe-worker',
    usage: '_recipe-worker <run> [--no-spend]',
    summary: "Internal: a recipe run's worker (started detached by recipe run, advance and reroll, and by Home with --no-spend; its output goes to the run's stepper.log)",
    hidden: true,
    load: () => import('./recipe-worker.mts'),
  },
  {
    name: 'model',
    usage: 'model check [<file.glb|folder>…] [--strict] [--fail-on <code,…>] [--height <m>] [--faces <n>] [--faces-tolerance <percent>] [--states <file>] [--style <words>] [--heads <n-m>] [--clips <list>] [--holds <what>] [--speeds "<clip> <m/s>, …" | "<file>.glb: <clip> <m/s>, …; <file>.glb: …"]',
    summary: 'Check generated 3D models against their raw download. The models: every shipped .glb, or the files and folders given; the download is found through the provenance record. Local decimation, lossy normal maps the download did not have and unreadable files are errors (exit 1); maps cut far below the download, dropped PBR maps, normals changed in a recorded step, files over 20 MB, and a three.js game that loads glTF without scene.environment are warnings (--strict: exit 1 on warnings too). Each rigged model\'s rig too (skins, joints, node scale, clips, bounds in the rest pose through its joints): an armature scaled far from 1 (armature-scale), no idle / move / attack clip (clips-missing; --clips "idle,walk|run,attack" or none), a rest-pose height over 1.5x off the expected one (height-off), its lowest point off y = 0 (not-grounded) and a head count off the style (proportion-off) and hands with no finger joints on a model that holds something (no-finger-bones: a "Holds:" line on its asset page, or --holds) are warnings; the expected height, style and clips come from --height, --style or --heads and --clips, else "Model height:", "Proportions:" and "Clips:" lines on its asset page or art/direction.md. Each clip is sampled from the file at 30 fps: a limb rolled past 90 deg about its own axis in the clip itself (clip-twist) and a locomotion clip played outside 0.8-1.25x of its own ground speed (clip-speed-off: the speeds come from --speeds "stalk 1.5-2.7, run 6" or a "Speeds:" line on its asset page; also a clip named walk, run or creep that moves at another kind\'s speed) are warnings, each locomotion clip\'s own speed a note. A model a "Holds:" line (or --holds) names is checked as held: no grip or muzzle marker (held-markers-missing, with points estimated from its shape) and a length off what that kind of object measures in the holder\'s hand (held-scale-off) are warnings. A model held along its length (a sword, a hammer) that has no steady stretch a hand closes round (held-no-handle), or whose grip marker lies off that stretch (held-grip-off-handle), is warned too, with its numbers; also a model no Holds line names that has a grip marker. A model with no skin (a static prop) skips the rig checks with a note; with --height its height and grounding are measured from its bounds all the same (height-off, not-grounded). --faces <n> is a face budget: a count more than --faces-tolerance percent over it (default 10) is faces-over (a provider\'s count is a target, not a cap). --fail-on <code,…> names warning codes that fail this call (exit 1) beside the errors, and a named code it could not look for (clips whose keys could not be sampled) fails it too, saying why; an unknown code is a usage error listing them. --states <file> (one model; with no flag, <base>.anim.json beside it when it is a PixelRiver states file, "schema": 1 with "states", else a note) checks its animation states file with the kit\'s checkAnimStates and the model\'s clip names: every problem is an error, and so is a one-shot that returns on a clip of no length (anim-clip-empty); a moving band more than 10% off its clip\'s speed is anim-band-speed, the speed from <base>.clips.json beside it read at the model\'s height now over the height it records (more than 2% apart: clips-scale-stale; a clips file that does not read: clips-file-invalid, and the measure is used), else as measured here (clips that cannot be sampled, compressed: not checked, a note); a clip no state plays is an anim-clip-unused note. Height, lowest point and every bound read positions as a loader does (quantized ones by their normalized bounds); bounds that cannot be read soundly (a skin whose inverse bind matrices are compressed) are not measured. --json gives { models (each with height, lowest and faces), findings (height-off, not-grounded, faces-over and anim-band-speed with measured and limit), errors, warnings, failOn, failedOn }. A page that lists several models scopes a line to one: "Speeds (guard.glb): patrol 2.6", or the line under that model\'s own list item (the item naming its .glb); a scoped line wins over the page\'s own and a line scoped to another model is skipped; one page-wide Speeds line (or an unscoped --speeds) read for models that share a clip it names is speeds-unscoped, and a --speeds list naming a file not checked is speeds-unreadable. A Holds line names the held model by its file stem, else by kind ("a pistol" checks sidearm.glb); one naming no checked model is a holds-unmatched note. Findings that cite the kit\'s three-hold / three-pose helpers say pixelriver kit add brings them when the game\'s kit lacks them. See pixelriver-services references/3d-models.md',
    boolean: MODEL_BOOLEANS,
    load: () => import('./model.mts'),
  },
  {
    name: 'model',
    usage: 'model optimize <in.glb> --out <out.glb> [--max 2048] [--normal-max N] [--quality 90] [--meshopt]',
    summary: 'Make a generated model smaller without changing its triangles: every map capped at --max px (never enlarged), maps other than normal maps re-encoded once as WebP at --quality (one already WebP within the cap is left alone), normal maps stored as lossless WebP (capped at --normal-max), Meshopt compression with --meshopt (it quantizes positions, UVs and normals; the game\'s GLTFLoader then needs setMeshoptDecoder). Needs a PixelRiver project. Uses glTF-Transform and sharp from the game project (npm i -D @gltf-transform/core @gltf-transform/functions @gltf-transform/extensions sharp meshoptimizer) and records the result with provenance derive',
    boolean: MODEL_BOOLEANS,
    load: () => import('./model.mts'),
  },
  {
    name: 'model',
    usage: 'model mark <file.glb> [--grip x,y,z] [--muzzle x,y,z] [--from-estimate] [--scale <k>] [--height <m>] [--ground] [--out <file.glb>] [--force]',
    summary: "Write grip and muzzle markers (and a real size) into a held model's .glb. The markers are empties named grip (its +Y up the handle) and muzzle, where three-hold's attachHeld, pixelriver hold check and pixelriver model check find them, at points in the file's own units and frame: --grip / --muzzle x,y,z, or --from-estimate for the points model check's held-markers-missing estimates from the shape (no muzzle when the name says a torch or a blade). --scale <k> (the factor held-scale-off prints) adds a scale node above the model, and the markers scale with it; a file it scaled already is refused (the factors would multiply) unless --force. --height <m> scales the model so its standing height (its drawn bounds, as model check measures them) is that many metres, and --ground moves it so its lowest point is at y = 0, alone or together, by the same root node above the armature (a skin follows its joints; a skin whose joints hang outside the scene is refused: mark-skin-outside; bounds that cannot be read soundly or a flat model: mark-no-bounds; a factor under 0.01 or over 100: mark-fit-extreme unless --force); a <base>.clips.json beside the model is written again beside the output, its height and speeds by the factor. Only the JSON chunk changes; the binary chunk stays byte-identical. A marker it has is kept: an estimate never replaces it, and a given point is refused unless --force moves it. In place, the original moves into .pixelriver/retired/ with its provenance record and the marked file's record is derived from it (as provenance derive); --out writes a copy instead (--force replaces one that exists). Needs a PixelRiver project",
    boolean: MODEL_BOOLEANS,
    load: () => import('./model.mts'),
  },
  {
    name: 'model',
    usage: 'model pack <a.glb> [<b.glb>…] --out <c.glb> --names <name|-,…> [--in-place] [--height <m>] [--ground]',
    summary: "Pack the clips of models of one skeleton into one model, each named. The first file gives the model, its skeleton and its clips; every further file its clips only, its skeleton held to the model's: every joint by name, its parent joint, its rest (bone length and direction within 1%, rotation within 1 degree, scale) and the units above its root, a fit model mark wrote left out (a joint either side lacks or another rest is pack-skeleton-differs, naming the joint, the two values and the files). --names gives one name per clip in the order they come (the first file's, then each further file's): a lowercase letter, then up to 31 lowercase letters, digits or dashes, each once, or - to leave that clip out (a provider's rest pose; at least one stays); a count that differs is pack-names-count, listing the clips with the names they had. --height <m> and --ground fit the model first, as model mark does, so the speeds are the fitted model's. Each clip's ground speed is measured as model check measures it (the hips' travel over its keyed time when it travels, else the planted feet against the hips, at least 0.3 m/s); a clip loops when no joint of its last pose is farther than 5% of the figure's height from its first, the hips' travel along the ground aside. --in-place then takes the travel out of each clip that travels and loops (the horizontal drift of each translation track from the root to the hips, removed in a straight line from its first key to its last; the vertical part stays) and refuses one that still travels (pack-in-place); a clip that does not loop (a death, a turn) keeps its travel, said on its line. Prints a line per clip (seconds, speed, travelled, taken out, kept or in place, how it was measured, or no speed) and the clips left out, and writes <out base>.clips.json beside it: { schema: 1, model, height (the model's standing height), clips: [{ name, seconds, speed (m/s or null), travelled, loops, measuredBy: root | feet | null }] }. Refused: an --out that is not a new lowercase .glb (pack-out-invalid), a compressed or unreadable input (pack-unreadable), a first file with no skin (pack-no-skin), no clips (pack-no-clips), a morph clip in a further file (pack-morph-clip). PixelRiver's own GLB code, no dependency. Writes a one-step receipt and the packed model's provenance record from the first file's. Needs a PixelRiver project",
    boolean: MODEL_BOOLEANS,
    load: () => import('./model.mts'),
  },
  {
    name: 'model',
    usage: 'model states <packed.glb> --clips <clips.json> --out <base>.anim.json',
    summary: "Draft a character's animation states file from its clips' roles. The packed clips are named by role (model pack --names): idle, walk, jog, run and sprint become one band state move with each clip's measured speed from the clips file (idle stands, speed 0; a moving role with no speed is states-speed-missing; no idle, states-no-idle); die or death a one-shot that stays, taken from any state; hit or hurt a one-shot back to move, taken from any state with a 0.08 s blend; every other clip a one-shot named after it, back to move, taken from move on a trigger of its own name. The default state is move (with idle and no moving role: idle, looping, and it says so). The roles decide; a one-shot role on a clip that loops, or a looping role on one that does not, is a note. The file must pass the kit's checkAnimStates with the model's clip names before it is written (states-refused). Prints each state and trigger, writes the file in the kit's format (schema 1), a one-step receipt and its provenance record. Refused: an --out that is not a new <base>.anim.json (states-out-invalid), a clips file that does not read or is another model's (states-clips-invalid). Needs a PixelRiver project",
    boolean: MODEL_BOOLEANS,
    load: () => import('./model.mts'),
  },
  {
    name: 'model',
    usage: 'model shot <file.glb> --out <picture.png> [--size 1600x640] [--clip <name> [--at <seconds>]]',
    summary: "A model from four sides in one picture, beside a 1.8 m bar. Front, right, back and left: the model turns on its own vertical axis under one fixed camera, on a grey ground with a 1 m grid and metre numbers, beside a 1.8 m bar (its first metre blue), under three.js's room light. Drawn by the vendored three.js in headless Chromium on PixelRiver's own page, with no game server and no game code: nothing is fetched from the network. A rigged model is shown in its rest pose (the file's own joint transforms), the same every time; --clip poses it on a clip at --at seconds (default 0). Beside it, in the same browser: <out>-angle.png, a three-quarter view from above with the same bar and ground; for a small model (under a third of that view's height) <out>-close.png, the same view framed to the model alone beside a short stick ticked in centimetres; and for each clip <out>-clip-<n>.png, a strip of six poses across its length from that view, each pose named by its time. The model keeps its height as the file has it, so one that sinks or floats shows it (and a note says so). --size WxH, each side 256 to 4096 (in a row when twice as wide as tall, else two by two). Prints its size and clips, writes the PNG and, in a PixelRiver project, a one-step receipt. Refused: a file that is not a .glb or does not load (stage-model-unreadable, with the loader's words), a clip it lacks (stage-clip-unknown, naming its clips), an --at past the clip's end (stage-at-invalid), no Playwright for the game (stage-no-playwright)",
    boolean: MODEL_BOOLEANS,
    load: () => import('./model.mts'),
  },
  {
    name: 'mcp',
    usage: 'mcp',
    summary:
      "Run the PixelRiver gateway MCP server on stdin/stdout (newline-delimited JSON-RPC, for an MCP client, not for a terminal) with six tools: services_status (with setup: true, the view of pixelriver services setup), service_http (a keyed request with the checks of pixelriver http; files only inside the project, never --allow-outside), keys_add (on Windows, for an approved card, it opens the key page in the user's browser and returns no address; otherwise it answers needs-user with the absolute keys add command, node and $PIXELRIVER_HOME/bin/pixelriver.mjs by full path, that the user runs in a terminal outside Codex from any folder; every command it relays to the user is absolute), keys_wait (the outcome of a key page), studio_open (on Windows it opens the game's Studio in the user's browser and returns no address; elsewhere it answers needs-user) and studio_reply (the answer to a question the user asked in the Studio interview). No command runner, no file tool. It finds the project from the client's MCP roots, CODEX_WORKSPACE or PWD, its working directory, or the Codex workspaces named in each call (a tool's project argument names it when none of these does), and refuses service_http without one. Codex starts it from the PixelRiver plugin; for Claude Code run pixelriver services connect pixelriver-gateway --host claude",
    load: () => import('./mcp.mts'),
  },
  {
    name: '_page-server',
    usage: '_page-server <kind> <name> --ticket <id> [--timeout <dur>]',
    summary: 'Internal: serve one local page (started detached by pixelriver keys add)',
    hidden: true,
    load: () => import('./page-server.mts'),
  },
  {
    name: 'hook',
    usage: 'hook <Event> [--host claude|codex|copilot] [--source <source>]',
    summary:
      "Internal: the one command every PixelRiver hook runs (SessionStart, PreToolUse, PostToolUse, UserPromptSubmit, SubagentStart, SubagentStop, Stop, TaskCompleted; Copilot spellings too). Reads the host's JSON payload on stdin, finds the PixelRiver project from its cwd, records .pixelriver/hooks/heartbeat.json (each event per host; a SessionStart's source and session start), runs the event's handler and prints the result in the host's format. Prints nothing and exits 0 outside a PixelRiver project (except a SessionStart in a blank folder: how to call the CLI where a bare pixelriver may not run it (every host but Claude Code outside Windows), and a warning when a bare pixelriver runs another PixelRiver copy) and on any error; no network",
    hidden: true,
    load: () => import('./hook.mts'),
  },
  {
    name: 'statusline',
    usage: 'statusline [--json]',
    summary:
      "Progress for a host's status line, read from the host's status JSON on stdin: the pixelriver status --line sentence, for the statusLine setting of Claude Code (\"statusLine\": {\"type\": \"command\", \"command\": \"pixelriver statusline\"}) or Copilot CLI; it also records the host's 7-day usage readings and each session's cost (cost.total_cost_usd) in .pixelriver/usage.json for the final note's Claude usage and Claude Code cost lines (pixelriver budget shows the cost too). Prints nothing outside a PixelRiver project and on any error; reads small files only, no git",
    load: () => import('./statusline.mts'),
  },
  {
    name: 'statusline',
    usage: 'statusline setup [--yes]',
    summary: 'Add PixelRiver\'s status line to the game\'s .claude/settings.json, only after the user says yes: merge {"statusLine": {"type": "command", "command": "node \\"$HOME/.pixelriver/bin/pixelriver.mjs\\" statusline"}} into it, keeping every other key (never the user\'s own settings file; invalid JSON is refused unchanged). The command runs pixelriver statusline through the stable launcher: Claude Code runs it as written, in Git Bash or PowerShell, where a bare pixelriver may not be on PATH. Without --yes it prints what it would write; --yes is refused while PIXELRIVER_NO_HOST_WRITES=1 (an automated run sets it)',
    boolean: ['yes'],
    load: () => import('./statusline.mts'),
  },
  {
    name: 'watch',
    usage: 'watch [--once] [--interval <seconds>]',
    summary:
      'Optional, experimental monitor (Claude Code starts it from the plugin\'s monitors/monitors.json with each session; never under -p; outside a PixelRiver project it waits for one): one line, once, when the owner sent notes in the Play window and nothing listens for them (no pixelriver play wait or turn wait runs) for two checks in a row, the budget clock crosses Finishing time (87.5%; under 2 h 15 min before the end, not before 70%) or the end, a ledger helper\'s notes file stays unchanged for agentMinutes, a critic scores file (.pixelriver/critic/r<n>/scores.md or scores-<k>.md) is complete or, partial, stays unchanged for agentMinutes, or a dev server an ended PixelRiver run started still holds its port. While the owner\'s pause stands (pixelriver hold) only the notes line is said. The first check only notes what is already true; --once prints what is true now and exits, leaving out the critic rounds polish/juice.md logs already. Every 30 s by default (--interval 5-3600). Silent outside a PixelRiver project',
    boolean: ['once'],
    load: () => import('./watch.mts'),
  },
];

/**
 * The areas `pixelriver --help` groups its index under, in order: every visible command name is in exactly one.
 */
export const COMMAND_AREAS: readonly { title: string; names: readonly string[] }[] = Object.freeze([
  { title: 'With the owner', names: ['turn', 'home', 'styles'] },
  { title: 'Project', names: ['detect', 'init', 'project', 'scaffold', 'status', 'guide', 'milestone', 'agent', 'budget', 'lease', 'gates', 'host', 'statusline', 'watch', 'feedback'] },
  { title: 'Wiki', names: ['wiki', 'learnings'] },
  { title: 'Build and verify', names: ['kit', 'editor', 'feed', 'look', 'playtest', 'scenario', 'play', 'sweep', 'perf', 'rig', 'hold', 'feel', 'ship-check', 'sheet', 'zoom'] },
  { title: 'Art and assets', names: ['image', 'sprite', 'pixel', 'model', 'provenance', 'made', 'library', 'receipt', 'recipe', 'bakeoff', 'audio', 'listen', 'fl'] },
  { title: 'Review and targets', names: ['review', 'critic', 'audit', 'targets', 'compare', 'diff', 'scene', 'wave'] },
  { title: 'Services', names: ['services', 'keys', 'http', 'run', 'scan', 'capabilities', 'mcp'] },
]);

/**
 * Each visible command's line in `pixelriver --help`, the command index: what it does and its main forms, in one short
 * sentence with no full stop (help.mts INDEX_LINE caps the line). A new form changes nothing here; name it in its
 * command's line only when it is one of the command's main uses. Every form is in `pixelriver --help --all`.
 */
export const COMMAND_ABOUT: Readonly<Record<string, string>> = Object.freeze({
  turn: 'What waits on the owner and the link line that ends your message; turn wait blocks until they answer',
  home: 'Open Studio for reviews or a new game interview, answer what the owner asks there (--reply-to), or stop it (home stop)',
  styles: "The art styles: list, show one, guess one from a picture, use (record the game's style), browse in Home for the user's picks",
  detect: 'Classify this folder: blank, context-only, an existing project or a PixelRiver project',
  init: 'Create pixelriver/ (project.json, the wiki scaffold), .pixelriver/ and the agents block',
  project: 'Print or update pixelriver/project.json',
  scaffold: 'Copy a toolkit starter (phaser, three, canvas; babylon as a preview) into the project root',
  status: 'One-screen orientation of the project and its build',
  guide: "Print one of PixelRiver's references by name, or a section of it; no name lists them",
  milestone: 'Close a plan milestone',
  agent: 'Background agents: start and done record them, list shows them',
  budget: 'The time budget and where the build stands in it; suggest one, pause the clock',
  lease: 'Which session drives the build: show, take, release',
  gates: 'The gates before production spend: the core loop and the art trial',
  host: "The host profile; host setup turns on Ultracode in the game's settings, only after the user says yes",
  statusline: "Progress for a host's status line; statusline setup adds it to the game's settings after a yes",
  watch: 'Optional, experimental monitor: one line when the clock, a helper or a dev server needs a look',
  feedback: 'Write an opt-in bundle of how this session went',
  wiki: "The game wiki: lint, gate, new pages, search, tick, log, decisions, learnings, briefs, file owners, the owner's edit requests",
  learnings: "Learnings across games: harvest this game's, list other games' best match first, export",
  kit: 'Copy the playtest kit into a Vite game and print the integration snippet',
  editor: 'Inspect a game, turn constants into knobs or open a phone transfer or .river release',
  feed: 'Build, pack, verify and preview handheld releases and static creator feeds, with optional registration',
  look: 'See the game now: setups, scenes or step files on one sheet, beside a target, in seconds',
  playtest: "Build, serve and drive the game in headless Chromium, run a step list, play it move by move (step), install the browser",
  scenario: 'Run the committed scenarios headless (the gate a commit passes), or check the files',
  play: 'The playtest window for the user: open it, wait for notes, reply, read notes, stop',
  sweep: 'A seeded difficulty sweep',
  perf: "A bounded run of the game's own loop (probe), and loading and hitches measured (hitch)",
  rig: "A three.js game's skinned rigs measured while it runs",
  hold: 'Pause the build in the owner\'s words (--end goes on); hold check measures a hand on a held object',
  feel: 'The feel contract: write design/feel.md, check it over the event logs',
  'ship-check': 'The mechanical ship checks on the production build and the source',
  sheet: 'A contact sheet: PNG captures tiled with their file names as labels',
  zoom: 'A crop and enlargement of a picture',
  image: 'Generate an image, several, or a set from a manifest',
  sprite: 'Pixel-art sprites: check (a clip too), clean, frames to a sheet, scale exactly, place on a capture',
  pixel: "The pixel kit: add it to the game; stats: dither, edges, value; sample: colours (hex); subject: one subject on a clear ground",
  model: 'Generated 3D models: check, optimize, mark grip, muzzle, height and ground; pack clips; draft states; a shot from four sides',
  provenance: "Asset files' provenance records: derive, add, move, retire",
  made: 'Record files made where PixelRiver could not see the work (an app, its MCP, by hand): a receipt and a record',
  library: 'Everything this game has had made, one line per asset, with how often, by which command and its newest run',
  receipt: 'The receipt of how an asset was made: show one, verify them all',
  recipe: 'Recipes: list/show/check/types/copy/capture, run/advance/status, submit/pick/reroll/approve/set-aside, fork/cancel, requests',
  bakeoff: 'A bake-off of candidates for one aspect: new, add, blind review, close-ups, pick, retire, drop',
  audio: 'Loudness per audio file, and which shipped audio the runs started',
  listen: 'An audio model hears up to 4 clips and scores each check 0-10',
  fl: 'Songs as FL Studio projects: presets, write a song file as a .flp, render it, check and set channel levels',
  review: 'The correctness review: packet, log the result, fix a finding, status',
  critic: 'The critic round: packet, scores, record which orchestration ran it',
  audit: 'Before the done audit: the blockers already known (a red or stale hitch report, a stale picture, unproven sounds)',
  targets: 'Target images and Game Targets: the look review, lock, add, score, aim, decide, packet, check',
  compare: 'A capture-vs-target sheet and numbers on the axes pixels can tell',
  diff: 'Two or more frames side by side with what changed between them (motion: flicker, a bob, a flash)',
  scene: 'Scene reviews: set, regions, record rounds, gaps, scoped passes, variants, packets, the progress page',
  wave: 'Short look waves: start, check against the base, keep (commit), revert, cadence',
  services: 'The services you can use: status, suggest, setup, cards, approve, connect, licenses, balance, spend',
  keys: 'Provider keys in the OS key store: add (on a local page), source, list, test, rm, doctor, import',
  http: 'Call a provider API with its stored key, kept out of your chat, commands and files',
  run: 'Run one program with stored keys in its environment, or a detected desktop app',
  scan: 'Leak scan: search a build folder for the exact key values PixelRiver can read',
  capabilities: "Image options, Playwright and Chromium, and this session's host; never prints secrets",
  mcp: 'Run the PixelRiver gateway MCP server on stdin/stdout',
});

/**
 * Commands that refuse a value on --json or --help themselves, with their own message: for keys the value may be a key
 * typed on the command line, and its refusal says where a key goes instead.
 */
export const OWN_VALUE_REFUSAL = Object.freeze(['keys']);

/** @returns */
export function findCommand(name: string): CommandSpec | undefined {
  return COMMANDS.find((c) => c.name === name);
}

/** The literal word after the command name in a form's usage (`set` in `project set …`, `show` in `project [show]`), or null. */
function subcommandOf(spec: CommandSpec) {
  return /^\S+ \[?([a-z][a-z-]*)\]?(?=\s|$)/.exec(spec.usage)?.[1] ?? null;
}

/**
 * The forms of command `name` whose subcommand word is `sub` (`wiki verdict`, `scene regions`), for
 * `pixelriver <command> <subcommand> --help`; none when `sub` is no subcommand of it or names every form it has.
 */
export function subcommandForms(name: string, sub: string | undefined): CommandSpec[] {
  if (sub === undefined) return [];
  const forms = COMMANDS.filter((c) => c.name === name);
  const named = forms.filter((c) => subcommandOf(c) === sub);
  return named.length < forms.length ? named : [];
}

/**
 * The forms of command `name` that `positionals` (the words after the command name) select: the forms whose subcommand
 * word is the first positional; when none is, the forms without one, and with no positional also the forms whose
 * subcommand word is optional (`project [show]`).
 */
export function formsFor(name: string, positionals: readonly string[]): CommandSpec[] {
  const forms = COMMANDS.filter((c) => c.name === name);
  const named = forms.filter((c) => subcommandOf(c) !== null && subcommandOf(c) === positionals[0]);
  if (named.length) return named;
  return forms.filter((c) => subcommandOf(c) === null || (positionals.length === 0 && /^\S+ \[[a-z]/.test(c.usage)));
}
