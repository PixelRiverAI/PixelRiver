// The scene review's Workflow script: `pixelriver scene packet` writes one per round into the packet,
// .pixelriver/scene/<scene>/r<n>/workflow.js, with every path inline (the game's absolute folder, forward slashes, the lens
// pages copied into the packet: never a PixelRiver repo or a versioned plugin path), started with the Workflow tool's
// scriptPath (an open session runs it the same day a hot upgrade lands). It runs 1-4 fresh pixelriver:scene-reviewer agents,
// one per lens group in scope (frame 01-04, world 05-08, moves 09-12, play 13-15), each writing lens-<group>.json in
// the shape `pixelriver scene record` reads, then 1 Fill reviewer only for lenses no reviewer scored (with the Game Targets
// and heroes of a reviewer that stopped, and no others: the other reviewers' scores stand): at most 6 agents, held
// in the script (CAPS), whatever its config says. No recorder agent: `pixelriver scene record <scene> <packet>` merges the
// files, so the run returns that command.
// The embedded functions (boundGroups, scoredLenses, fillLenses, owedGroups) live in scene-workflow.page.mjs, typed by
// scene-workflow.page.d.mts (Node blanks a .mts file's types with spaces, so typed text would ship the gaps); they are
// copied into the script by their own source text (Function.prototype.toString),
// so the script and the CLI cannot disagree: no imports, no outer names, and nothing the Workflow runtime forbids
// (Date.now, Math.random, new Date()).
import { LENSES } from './scene-record.mts';
import { boundGroups, fillLenses, owedGroups, scoredLenses } from './scene-workflow.page.mjs';

export { boundGroups, fillLenses, owedGroups, scoredLenses };

/** The run's size, written into the script as a literal and enforced there by boundGroups. */
export const CAPS = Object.freeze({ groups: 4, maxAgents: 6, minMinutes: 5, maxMinutes: 60 });
const REVIEWER_AGENT ='pixelriver:scene-reviewer';
export const FILL_GROUP = 'fill';

const EMBEDDED = [boundGroups, scoredLenses, fillLenses, owedGroups].map((f) => f.toString()).join('\n\n');

/** The reviewer's answer (its lens file is the record; the answer lets the script pick the Fill lenses). */
const ANSWER_SCHEMA = {
  type: 'object',
  properties: {
    file: { type: 'string' },
    lenses: { type: 'array', items: { type: 'object', properties: { lens: { type: 'string' }, score: { type: 'number' } }, required: ['lens', 'score'] } },
    targets: { type: 'integer' },
    heroes: { type: 'integer' },
    problem: { type: 'string' },
  },
  required: ['file', 'lenses'],
};

// The script body after CONFIG and CAPS: plain JavaScript run by the Workflow tool (agent, parallel, phase, log).
const BODY = (String.raw`
const ANSWER_SCHEMA = __ANSWER_SCHEMA__;
const LENS_TITLES = __LENS_TITLES__;
const RULES = [
  'PixelRiver rules for this job:',
  '- PixelRiver CLI: bare ` + '`pixelriver`' + String.raw` (on PATH in the Bash tool), else in bash ` + '`node "${PIXELRIVER_HOME:-$HOME/.pixelriver}/bin/pixelriver.mjs"`' + String.raw` (in PowerShell ` + '`node "$(if ($env:PIXELRIVER_HOME) { $env:PIXELRIVER_HOME } else { "$HOME/.pixelriver" })/bin/pixelriver.mjs"`' + String.raw`); never a versioned plugin path.',
  '- Wiki first: run ` + '`pixelriver wiki brief art --for review`' + String.raw` and read what it prints (if the command is unknown, run ` + '`pixelriver wiki brief art`' + String.raw` without --for; never pixelriver/wiki/learnings.md whole).',
  '- Write each result to your notes file the moment you have it; when your time box ends, stop and return what you have.',
  '- Never sleep-poll and never run a foreground until/while ... sleep loop: run a command once, read its output, move on.',
  '- Read-only: never edit the game, its wiki or its stores; write only your lens file, your notes file and your work folder. Never run git commands that change anything, and start no dev server.',
  '- Delete only paths you name in full; never rm -rf a shell variable or a glob. Start no subagents or workflows.',
].join('\n');
const notes = [];
const note = (t) => {
  notes.push(t);
  log(t);
};
let started = 0;
let fallbackReason = null;
const denied = {};
const orch = () => ({ mode: 'workflow', agents: started, fallbackReason });
async function spawn(prompt, opts) {
  if (opts.agentType && denied[opts.agentType]) return null;
  if (started >= CAPS.maxAgents) {
    note('agent cap ' + CAPS.maxAgents + ' reached: "' + opts.label + '" not started');
    return null;
  }
  started += 1;
  const o = Object.assign({}, opts);
  if (fallbackReason) delete o.agentType;
  try {
    return await agent(prompt, o);
  } catch (e) {
    const raw = String(e && e.message ? e.message : e);
    const msg = raw.slice(0, 200);
    if (o.agentType && /denied by permission rule|denied by the current permission settings/i.test(raw)) {
      started -= 1;
      if (!denied[o.agentType]) note('plugin agent ' + o.agentType + ' is denied by your permission settings (' + msg + '): not run');
      denied[o.agentType] = msg;
      return null;
    }
    if (o.agentType && /agent type '[^']+' not found|unknown agent type|no agent named/i.test(raw)) {
      if (!fallbackReason) note('plugin agent type ' + o.agentType + ' not found here (' + msg + '): the default workflow agent runs instead');
      fallbackReason = 'plugin agent type ' + o.agentType + ' not found: the default workflow agent ran instead';
      delete o.agentType;
      try {
        return await agent(prompt, o);
      } catch (e2) {
        note('"' + opts.label + '" failed: ' + String(e2 && e2.message ? e2.message : e2).slice(0, 200));
        return null;
      }
    }
    note('"' + opts.label + '" failed: ' + msg);
    return null;
  }
}

// args: an object, or the same object as JSON text (how a slash command passes it); anything else is said and left out
const A = (() => {
  let a = args;
  if (typeof a === 'string' && a.trim()) {
    try {
      a = JSON.parse(a);
    } catch {
      a = null;
    }
    if (!a || typeof a !== 'object' || Array.isArray(a)) {
      note('args ' + JSON.stringify(String(args).slice(0, 80)) + ' are not a JSON object such as {"minutes": 40}: left out');
      return {};
    }
  }
  return a && typeof a === 'object' && !Array.isArray(a) ? a : {};
})();
const askedMinutes = Number.isInteger(A.minutes) ? A.minutes : null;
const minutes = Math.max(CAPS.minMinutes, Math.min(CAPS.maxMinutes, askedMinutes || CONFIG.minutes));
const groups = boundGroups(CONFIG.groups, CAPS);
if (groups.length < CONFIG.groups.length) note(CONFIG.groups.length + ' lens groups in the config; this script runs at most ' + CAPS.groups);
const inScope = groups.flatMap((g) => g.lenses);

/** One reviewer's prompt: its brief (every path inline), its lenses, its lens file, notes file and time box. */
function reviewerPrompt(g, extra) {
  return [
    RULES,
    '',
    'The game is at ' + CONFIG.root + ': cd there first, and never search for another .pixelriver folder (one anywhere else is another game).',
    'You are a fresh ' + (g.group === CONFIG.fill.group ? 'reviewer for what no one scored' : g.group + ' reviewer') + ' for round ' + CONFIG.round + ' of the ' + CONFIG.scene + ' scene review: you did not build this scene.',
    'Read your brief first and follow it: ' + g.brief,
    g.lenses.length ? 'Score these lenses: ' + g.lenses.join(', ') + '.' : 'Score no lenses (write "lenses": []): the other reviewers scored every lens.',
    extra || '',
    'Write your result with the Write tool to ' + g.out + ' (the shape your brief gives: group, lenses, targets, heroes), and your notes as you go to ' + g.notes + '; crops and sheets go in ' + g.work + '/.',
    'Time box: ' + minutes + ' minutes. At ' + Math.max(1, minutes - 5) + ' minutes stop measuring and write the file with what you have.',
    'Return: file (the lens file you wrote), lenses (each lens with its score), targets and heroes (how many you scored), problem (a tool or input problem, else empty).',
  ].filter(Boolean).join('\n');
}

phase('Review');
log('Round ' + CONFIG.round + ' of ' + CONFIG.scene + ': ' + groups.length + ' fresh reviewer(s), ' + minutes + ' min each, on ' + CONFIG.packet);
const answers = await parallel(groups.map((g) => () => spawn(reviewerPrompt(g), { label: g.group + ' reviewer (' + g.lenses.join(',') + ')', phase: 'Review', schema: ANSWER_SCHEMA, agentType: CONFIG.agentType })));
if (denied[CONFIG.agentType]) {
  return { scene: CONFIG.scene, round: CONFIG.round, packet: CONFIG.packet, error: 'no reviewer ran: your permission settings deny the plugin agent ' + CONFIG.agentType + ' (' + denied[CONFIG.agentType] + '). Allow Agent(' + CONFIG.agentType + '), then run this workflow again.', orchestration: orch(), notes };
}
const reviewers = groups.map((g, i) => ({ group: g.group, lenses: g.lenses, file: g.out, status: answers[i] ? 'ok' : 'died', scored: answers[i] ? scoredLenses([answers[i]], LENS_TITLES) : [], problem: answers[i] && answers[i].problem ? String(answers[i].problem).slice(0, 300) : '' }));
for (const r of reviewers) if (r.status === 'ok' && r.scored.length < r.lenses.length) r.status = 'partial';
const missing = fillLenses(inScope, scoredLenses(answers, LENS_TITLES));
// the targets and heroes a reviewer that stopped left unscored: only those; every other score stands
const owed = owedGroups(groups, answers);
if (missing.length || owed.length) {
  phase('Fill');
  if (missing.length) note(missing.length + ' lens(es) no reviewer scored (' + missing.join(', ') + '): one more fresh reviewer for those only');
  if (owed.length) note('Game Targets or hero elements of the ' + owed.map((o) => o.group).join(', ') + ' group(s) were not scored: the Fill reviewer scores those only');
  const fill = Object.assign({}, CONFIG.fill, { lenses: missing });
  const dead = reviewers.filter((r) => r.status === 'died').map((r) => r.file);
  const owedTargets = owed.filter((o) => o.targets).map((o) => o.group);
  const owedHeroes = owed.some((o) => o.heroes);
  const owedText = owedTargets.length || owedHeroes
    ? (missing.length ? ' Also score ' : 'Score only ') + [owedTargets.length ? 'the Game Targets of the ' + owedTargets.join(', ') + ' group(s)' : '', owedHeroes ? 'the hero elements' : ''].filter(Boolean).join(' and ') + ' in your brief (their reviewer stopped early or scored none), and leave out every other target and hero: the other reviewers scored them.'
    : ' Score no Game Targets and no hero elements: the other reviewers scored them (write "targets": [] and "heroes": []).';
  const label = 'fill reviewer (' + (missing.length ? missing.join(',') : 'targets and heroes only') + ')';
  const got = await spawn(reviewerPrompt(fill, (missing.length ? 'Score only these lenses; the other reviewers covered the rest.' : '') + owedText + (dead.length ? ' A reviewer that stopped early may have left part of its file: ' + dead.join(', ') + ' (read it for its measurements, then judge for yourself).' : '')), { label, phase: 'Fill', schema: ANSWER_SCHEMA, agentType: CONFIG.agentType });
  reviewers.push({ group: fill.group, lenses: missing, file: fill.out, status: got ? 'ok' : 'died', scored: got ? scoredLenses([got], LENS_TITLES).filter((x) => missing.includes(x)) : [], owed: owed.map((o) => o.group), problem: got && got.problem ? String(got.problem).slice(0, 300) : '' });
}
const scored = [...new Set(reviewers.flatMap((r) => r.scored))].sort();
const unscored = inScope.filter((id) => !scored.includes(id));
if (unscored.length) note('still unscored: ' + unscored.join(', ') + ': the record lists them; score them in another round');
const recordCommand = CONFIG.recordCommand + (fallbackReason ? ' --by "scene-review workflow (' + fallbackReason.replace(/"/g, "'") + ')"' : '');
return {
  scene: CONFIG.scene,
  round: CONFIG.round,
  packet: CONFIG.packet,
  minutes,
  reviewers,
  scored,
  unscored,
  orchestration: orch(),
  recordCommand,
  notes,
  next: 'In the game at ' + CONFIG.root + ': run ' + recordCommand + ' (it merges the lens files into review.json, records the round and a Game Targets pass, and prints the stop rule and the next wave).',
};
`).replace('__ANSWER_SCHEMA__', JSON.stringify(ANSWER_SCHEMA)).replace('__LENS_TITLES__', JSON.stringify(LENSES.map((l) => l.title)));

/**
 * The per-round script: meta (a pure literal), CONFIG (every path inline), CAPS, the embedded rules and the body.
 * @param config absolute, forward-slash paths
 */
export function perRoundScript(config: {
    scene: string; round: number; root: string; packet: string; minutes: number; recordCommand: string;
    groups: Array<{ group: string; lenses: string[]; brief: string; out: string; notes: string; work: string; targets?: number; heroes?: boolean }>;
    fill: { group: string; brief: string; out: string; notes: string; work: string };
  }): string {
  const meta = {
    name: 'scene-review',
    description: `PixelRiver scene review r${config.round} of ${config.scene}: ${config.groups.length} fresh scene reviewer(s), one per lens group, then 1 Fill reviewer only for lenses no one scored. At most ${CAPS.maxAgents} agents.`,
    whenToUse: `Written by pixelriver scene packet into ${config.packet}/workflow.js: start it with the Workflow tool's scriptPath, then run its recordCommand (${config.recordCommand}).`,
    phases: [
      { title: 'Review', detail: `${config.groups.length} fresh pixelriver:scene-reviewer agents, each writing lens-<group>.json` },
      { title: 'Fill', detail: 'only when a lens in scope has no score: 1 more reviewer, for those lenses only' },
    ],
  };
  const cfg = { ...config, agentType: REVIEWER_AGENT };
  return [
    `export const meta = ${JSON.stringify(meta, null, 2)}`,
    '',
    '// Generated by `pixelriver scene packet` for this round only: every path below is the game\'s own. Run it with the Workflow',
    '// tool\'s scriptPath; it writes nothing itself (each reviewer writes its lens file), and returns the record command.',
    `const CONFIG = ${JSON.stringify(cfg, null, 2)};`,
    `const CAPS = ${JSON.stringify(CAPS)};`,
    '',
    EMBEDDED,
    BODY,
  ].join('\n');
}
