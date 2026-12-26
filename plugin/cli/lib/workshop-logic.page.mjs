// The Workshop's pure logic: the words of every state (one table, at most three words each), short numbers and dates,
// how a thing's river is laid out on its grid (which column and row a cell is in, the fork slots, the thumbnail size that
// lets the columns fit) and the points of each line. It ships into the page as source text (`(${workshopLogic})()`), so
// it reads nothing outside itself; Node imports it for the tests. workshop-logic.page.d.mts declares its types.

/** The Workshop's logic: a function that returns its parts, so its text alone is all the page needs. */
export const workshopLogic = function workshopLogic() {
  'use strict';

  // ------------------------------------------------------------------------------------------ states in words
  /**
   * Where a run stands, by its standing's state: a mark, a tone (the colour family), at most three words, and the long
   * form for its title. A waiting run is said by what waits (WAIT_WORDS).
   */
  const STAND = {
    'in the game': { mark: 'ok', tone: 'acc', words: 'In game', long: 'In the game now' },
    replaced: { mark: 'ok', tone: '', words: 'Was in game', long: 'Was in the game; a later run replaced it' },
    approved: { mark: 'ok', tone: 'acc', words: 'Approved', long: 'Approved, not in the game yet' },
    'set aside': { mark: 'aside', tone: '', words: 'Set aside', long: 'Set aside' },
    finished: { mark: 'done', tone: '', words: 'Stopped early', long: 'Stopped where it was asked to stop' },
    cancelled: { mark: 'cancel', tone: '', words: 'Stopped early', long: 'Stopped before its end: it makes no result' },
    running: { mark: 'live', tone: 'info', words: 'Running', long: 'A worker is at it now' },
    working: { mark: 'agent', tone: 'info', words: 'Your agent', long: 'Your agent goes on with it' },
    stuck: { mark: 'stuck', tone: 'rej', words: 'Stuck', long: 'Stuck: your agent has the detail' },
    damaged: { mark: 'stuck', tone: 'rej', words: 'Unreadable', long: 'Its record does not read' },
  };
  /** What waits, by whom and what: a mark, a tone, at most three words, the long form. */
  const WAIT_WORDS = {
    owner: {
      pick: { mark: 'you', tone: 'warn', words: 'Your pick', long: 'Waits for your pick' },
      approval: { mark: 'you', tone: 'warn', words: 'Your approval', long: 'Waits for your approval' },
      unclear: { mark: 'unclear', tone: 'rej', words: 'Paid call unclear', long: 'A paid call may have gone through: check your account before asking again' },
      path: { mark: 'you', tone: 'warn', words: 'Path needed', long: 'Waits for you to say where it goes in the game' },
      request: { mark: 'you', tone: 'warn', words: 'Asks you', long: 'Your agent asked you about it in chat: it waits for your word there' },
    },
    agent: {
      agent: { mark: 'agent', tone: 'info', words: 'Your agent', long: 'Your agent\'s turn' },
      advance: { mark: 'agent', tone: 'info', words: 'Your agent', long: 'Your agent goes on with it when a session is open' },
      answered: { mark: 'agent', tone: 'info', words: 'Your agent', long: 'You answered: your agent goes on from here' },
      approval: { mark: 'agent', tone: 'info', words: 'Agent approves', long: 'Your agent approves it under your rule' },
      failed: { mark: 'stuck', tone: 'rej', words: 'Step failed', long: 'A step failed: your agent has it' },
      stuck: { mark: 'stuck', tone: 'rej', words: 'Stuck', long: 'Stuck: your agent has the detail' },
      aside: { mark: 'agent', tone: 'info', words: 'Make again', long: 'You set it aside after it was approved: your agent makes it again' },
      request: { mark: 'agent', tone: 'info', words: 'Your agent', long: 'You asked your agent' },
      pick: { mark: 'agent', tone: 'info', words: 'Agent picks', long: 'Your agent picks' },
    },
    running: {
      working: { mark: 'live', tone: 'info', words: 'Running', long: 'A worker is at it now' },
      request: { mark: 'live', tone: 'info', words: 'Running', long: 'Your agent is at it now' },
    },
  };
  /** A run request's state: a tone and at most three words. */
  const REQUEST_WORDS = {
    sent: { tone: 'info', words: 'Sent', long: 'Sent: your agent has not picked it up yet' },
    seen: { tone: 'info', words: 'Seen', long: 'Your agent has it' },
    asked: { tone: 'warn', words: 'Asks you', long: 'Your agent needs your answer to continue.' },
    running: { tone: 'info', words: 'Running', long: 'Your agent started its run' },
    done: { tone: 'acc', words: 'Done', long: 'Your agent did it' },
    declined: { tone: 'rej', words: 'Declined', long: 'Your agent declined it' },
    withdrawn: { tone: '', words: 'Taken back', long: 'You took it back' },
  };
  /** What a request asks, in one or two words: the verb of the button it was asked from. */
  const KIND_WORDS = { brief: 'Asset request', run: 'New run', reroll: 'More takes', fork: 'Redo', continue: 'Use take', approval: 'Approval rule' };
  /** A request's lane, named by what was asked ("Redo asked"), never a bare verb that reads as a run's name. */
  const askedWords = (kind) => (kind === 'brief' ? KIND_WORDS.brief : (KIND_WORDS[kind] || 'Request') + ' asked');
  /**
   * What each answer to "who approves the art" does to the art, as the engine decides it (recipes/approval.mts
   * whoApproves): who approves the results of a run of work, the first and the next ones (`you`, `agent`, or `own`: as
   * the owner's words say), one plain line, and the long form with the cases the line leaves out.
   */
  const RULE_DOES = {
    all: { marks: ['you', 'you', 'you', 'you'], line: 'Nothing goes in the game until you say yes.', long: 'Every result waits for your yes before it goes in the game.' },
    early: {
      marks: ['you', 'agent', 'agent', 'agent'],
      line: 'You approve the first of each kind. Your agent approves the rest.',
      long: 'Once your first approved result goes into the game, your agent reviews matches with the same art aspect, recipe, preset, variant and settings. Setting one aside starts review again. Partial runs, brought files, missing art aspects and failed checks still require your review.',
    },
    none: {
      marks: ['agent', 'agent', 'agent', 'agent'],
      line: 'Art goes in the game without asking you. A failed check still waits for you. Set any aside later.',
      long: 'Your agent approves every result and it goes in the game. A result whose check failed, or one made from a take you set aside, still waits for you. You can set any result aside later.',
    },
    words: {
      marks: ['own', 'own', 'own', 'own'],
      line: 'Write it. Your agent says it back in chat, and it counts once you agree.',
      long: 'Your own words. Your agent says them back in chat, and they count once you agree there. Then a result waits for you unless your words let your agent approve it, and it quotes the part that does. A failed check always waits for you.',
    },
  };
  /** Who approves the art, as the top bar says it: a mark, at most three words, the long form; by the rule's mode. */
  const RULE_WORDS = {
    all: { mark: 'you-ok', words: 'You approve all', long: RULE_DOES.all.long },
    early: { mark: 'you-ok', words: 'You approve early', long: RULE_DOES.early.long },
    none: { mark: 'agent-ok', words: 'Agent approves all', long: RULE_DOES.none.long },
    words: { mark: 'you-ok', words: 'Your own rule', long: RULE_DOES.words.long },
    // a mode with an answer of its own for some art aspects: words that do not claim every result
    'all-aspects': { mark: 'you-ok', words: 'You approve most', long: RULE_DOES.all.long },
    'early-aspects': { mark: 'you-ok', words: 'You approve some', long: RULE_DOES.early.long },
    'none-aspects': { mark: 'agent-ok', words: 'Agent approves most', long: RULE_DOES.none.long },
    unconfirmed: { mark: 'you', words: 'Not agreed yet', long: 'Your words count once you agree in chat to the rule your agent says back.' },
    unset: { mark: 'you', words: 'Rule not set', long: 'Who approves the art is not set: you approve every result.' },
    unreadable: { mark: 'stuck', words: 'Rule unreadable', long: "Who approves the art does not read in the game's settings: your agent has the detail." },
  };
  /** The answers the approval sheet offers: the mode it sends, the top bar's words for it (who approves, at most three words), its marks, its line, the long form. */
  const APPROVAL_CHOICES = ['all', 'early', 'none', 'words'].map((mode) => ({ mode, words: RULE_WORDS[mode].words, marks: RULE_DOES[mode].marks, line: RULE_DOES[mode].line, long: RULE_DOES[mode].long }));
  /** Who did something, as its glyph, the word that names it beside a decision, and the long form. */
  const WHO = { person: { icon: 'person', word: 'you', long: 'You' }, agent: { icon: 'agent', word: 'agent', long: 'Your agent' }, 'stand-in': { icon: 'agent', word: 'stand-in', long: 'A stand-in for you' } };
  /** A decision with who made it: "you picked", "agent approved" (the verb alone when nobody known made it). */
  function byWords(verb, by) {
    const w = by && WHO[by];
    return { words: w ? w.word + ' ' + verb : verb, long: (w ? w.long : 'Someone') + ' ' + verb };
  }

  /** Where a run stands, as its mark, tone, words, glyph of who did it and long form. */
  function standWords(standing) {
    if (!standing) return { mark: 'none', tone: '', words: '', long: '', by: null };
    if (standing.state === 'waiting' || (standing.state === 'running' && standing.what)) {
      const w = waitWords({ who: standing.state === 'running' ? 'running' : standing.who, what: standing.what });
      return { ...w, by: null };
    }
    const s = STAND[standing.state] || { mark: 'none', tone: '', words: String(standing.state), long: String(standing.state) };
    const by = standing.by && WHO[standing.by] ? standing.by : null;
    // an approval is the approver's mark: filled for the owner's, dashed for the agent's
    const mark = s.mark === 'ok' ? (by === 'person' ? 'you-ok' : 'agent-ok') : s.mark;
    // an approval not in the game yet says who approved it ("Agent approved"), its glyph beside it
    if (standing.state === 'approved' && by) return { mark, tone: s.tone, words: cap(byWords('approved', by).words), long: byWords('approved it', by).long + ', not in the game yet', by };
    // set aside after it shipped: the game loads its file until another run's replaces it
    // set aside after it shipped, and replaced since: the set-aside mark beside "Was in game"
    if (standing.state === 'replaced' && standing.asideAfter) return { mark: 'aside', tone: s.tone, words: s.words, long: 'Set aside after it shipped; a later run replaced it', by: 'person' };
    if (standing.state === 'set aside' && standing.inGame) return { mark, tone: s.tone, words: 'Set aside · still in game', long: (by ? WHO[by].long : 'Someone') + ' set it aside after it shipped: the game loads it until your agent makes it again', by };    return { mark, tone: s.tone, words: s.words, long: s.long + (by ? ' · ' + WHO[by].long.toLowerCase() : ''), by };
  }
  /** What waits, as its mark, tone, words and long form. */
  function waitWords(w) {
    const table = WAIT_WORDS[w && w.who] || WAIT_WORDS.agent;
    return table[w && w.what] || { mark: w && w.who === 'owner' ? 'you' : 'agent', tone: w && w.who === 'owner' ? 'warn' : 'info', words: w && w.who === 'owner' ? 'Your turn' : 'Your agent', long: 'Waits' };
  }
  /** A run request's state in words; a request sent while no session of the agent listens waits for one. */
  function requestWords(state, listening) {
    const r = REQUEST_WORDS[state] || { tone: '', words: String(state), long: String(state) };
    if (state === 'sent' && !listening) return { ...r, words: 'Waits for agent', long: 'Sent: it waits for your agent (no session of it listens now)', idle: true };
    return { ...r, idle: false };
  }
  /**
   * A request's state, and a reply's, as its card's status pill: the Play window's note pill classes (note-kit's
   * `.st s-<cls>`), so a request reads as a note does. Sent (to a session or none) is "Sent"; running is "Working"; done
   * is the fixed style; declined the quiet won't-fix style; asked a question.
   */
  const REQUEST_PILL = {
    sent: { cls: 'sent', icon: 'send', words: 'Sent' },
    seen: { cls: 'seen', icon: 'eye', words: 'Seen' },
    asked: { cls: 'question', icon: 'chat', words: 'Question' },
    running: { cls: 'working', icon: 'wand', words: 'Working' },
    done: { cls: 'fixed', icon: 'check', words: 'Done' },
    declined: { cls: 'wontfix', icon: 'x', words: 'Declined' },
    withdrawn: { cls: 'withdrawn', icon: 'undo', words: 'Taken back' },
  };
  /**
   * Whom a request waits on, by its state: the owner (the agent asked them in chat), a worker running it, the agent (sent,
   * seen); no one once it is declined, done or taken back (null).
   */
  const requestWho = (state) => (state === 'asked' ? 'owner' : state === 'running' ? 'running' : state === 'sent' || state === 'seen' ? 'agent' : null);
  /** A request's (or a reply's) pill, with the long form its state words give. */
  function requestPill(state, listening) {
    const p = REQUEST_PILL[state] || { cls: 'sent', icon: 'send', words: cap(String(state)) };
    return { ...p, long: requestWords(state, listening).long };
  }
  /**
   * What the brief dock sends for the words typed: the new run its run offers (`newRun`, as the New run sheet sends it),
   * every input it fills in, the brief's input (`input`) holding the words, and the thing's name (`name`, so a new run of
   * a fork stays with its thing). Not sent: empty words (`empty`), the run's own brief (`same`), a run that offers no new
   * run or names no brief input (`none`).
   */
  function briefAsk(newRun, input, words, name) {
    const w = String(words || '').trim();
    if (!newRun || !input) return { ok: false, why: 'none' };
    if (!w) return { ok: false, why: 'empty' };
    if (w === String(newRun.inputs[input] || '').trim()) return { ok: false, why: 'same' };
    const fields = { ...newRun.fields };
    for (const k of Object.keys(newRun.inputs)) fields['input.' + k] = newRun.inputs[k];
    fields['input.' + input] = w;
    if (name) fields.name = name;
    return { ok: true, fields };
  }
  /**
   * The rule for who approves the art (the top bar's), in words: its mark, at most three words, the owner's own words
   * (`own`, which the bar shows in place of the three), the state of words not agreed yet (`state`, at most three words),
   * and the long form in the sheet's words (the answer's name and line, the owner's words, the answer per art aspect);
   * null before the page has read it.
   */
  function ruleWords(rule) {
    if (!rule) return null;
    const own = rule.aspects && typeof rule.aspects === 'object' ? rule.aspects : {};
    // an aspect whose answer differs from the mode makes the mode's words untrue for it
    const differs = Object.keys(own).some((k) => own[k] !== rule.mode);
    const key = rule.unreadable ? 'unreadable' : rule.mode === null ? 'unset' : rule.mode === 'words' && !rule.confirmed ? 'unconfirmed' : rule.mode !== 'words' && differs ? rule.mode + '-aspects' : rule.mode;
    const w = RULE_WORDS[key] || RULE_WORDS.unreadable;
    const words = !rule.unreadable && rule.mode === 'words' && rule.words ? rule.words : null;
    const does = !rule.unreadable && rule.mode && RULE_DOES[rule.mode] ? RULE_DOES[rule.mode] : null;
    const head = words !== null ? RULE_WORDS.words.words + ': “' + words + '”' : does ? RULE_WORDS[rule.mode].words + ': ' + does.line : w.long;
    const aspects = Object.keys(own).map((k) => k + ': ' + (RULE_WORDS[own[k]] ? RULE_WORDS[own[k]].words : own[k]));
    const unagreed = key === 'unconfirmed';
    return {
      mark: w.mark, words: words !== null ? RULE_WORDS.words.words : w.words, own: words, state: unagreed ? w.words : null,
      long: head + (unagreed ? ' · ' + w.words + ': ' + w.long : '') + (aspects.length && !rule.unreadable ? ' · By aspect: ' + aspects.join(', ') : ''),
    };
  }
  /**
   * What the approval sheet opens with for the rule in force: the answer chosen (null when no rule is set or it does not
   * read), the owner's words in its field, and the answer's mark: `now` (in force), `unagreed` (the owner's words, not
   * agreed yet) or null.
   */
  function ruleChosen(rule) {
    if (!rule || rule.unreadable || !rule.mode || !RULE_DOES[rule.mode]) return { mode: null, words: '', mark: null };
    return { mode: rule.mode, words: rule.mode === 'words' && rule.words ? rule.words : '', mark: rule.mode === 'words' && !rule.confirmed ? 'unagreed' : 'now' };
  }
  /** Why Send waits, in at most three words, and the long form: by its key (ruleSend). */
  const RULE_SEND_WHY = {
    pick: { words: 'Pick one', long: 'Pick who approves the art' },
    empty: { words: 'Write your rule', long: 'Write your rule in your own words' },
    same: { words: 'No change', long: 'That is your rule already' },
    open: { words: 'Request open', long: 'You asked your agent for a rule already: take that request back first' },
    unreadable: { words: 'Rule unreadable', long: 'Check the unreadable approval rule in Agent Chat' },
  };
  /**
   * Whether the approval sheet may send an answer, as the request store would take it (requests.mts approvalFields): null
   * when it may, else why not (a key of RULE_SEND_WHY). The rule in force is not asked again: the same mode with no answer
   * per art aspect beside it, or the same words agreed; and one request at a time (`open`: one waits for the agent).
   */
  function ruleSend(rule, mode, words, open) {
    if (open) return 'open';
    if (rule && rule.unreadable) return 'unreadable';
    if (!mode || !RULE_DOES[mode]) return 'pick';
    const w = String(words || '').trim();
    if (mode === 'words' && !w) return 'empty';
    if (!rule || rule.mode !== mode) return null;
    const same = mode === 'words' ? rule.words === w && rule.confirmed : !Object.keys(rule.aspects || {}).length;
    return same ? 'same' : null;
  }
  /** What the approval sheet sends for an answer: the request's kind and mode, and the owner's words with `words` only. */
  function approvalFields(mode, words) {
    return { action: 'workshop-request', kind: 'approval', mode, ...(mode === 'words' ? { words: String(words || '').trim() } : {}) };
  }
  /**
   * What went wrong, in two or three words, by the code a step's refusal or error names (the clean's and the frames'
   * refusals, an error that named no code, a tool's usage refusal): the one table of a failure's headline, for every page.
   */
  const REFUSAL_WORDS = {
    'native-size-mismatch': 'wrong size', 'no-pixel-grid': 'no pixel grid', 'nothing-painted': 'nothing painted',
    'grid-too-coarse': 'grid too coarse', 'frames-count-mismatch': 'wrong frame count', 'frames-cut-through': 'frames cut through',
    'frames-not-exact': 'frames uneven', 'frames-empty': 'empty frames', 'background-not-flat': 'background not flat',
    'keep-too-large': 'too large to keep', 'step-error': 'tool error', usage: 'options refused', 'option-value': 'option refused',
    'sprite-check-failed': 'check failed', 'model-check-failed': 'check failed',
  };
  /** An error or check code in a few words: a refusal's own (REFUSAL_WORDS), else the code's: `sprite-soft-alpha` is "soft alpha". */
  function codeWords(code) {
    if (!code) return '';
    if (Object.prototype.hasOwnProperty.call(REFUSAL_WORDS, code)) return REFUSAL_WORDS[code];
    return String(code).replace(/^(sprite|recipe|step)-/, '').replace(/^check-/, '').split('-').filter(Boolean).slice(0, 4).join(' ');
  }
  /** What a check measures, in words: a measure's name as the page says it (at most three words). */
  const MEASURE_WORDS = {
    alpha: 'alpha', semiTransparent: 'half-clear pixels', colours: 'colours', width: 'width', height: 'height', grid: 'pixel grid',
    offPalette: 'off the palette', frames: 'frames', frameSize: 'frame size', drift: 'drift', identical: 'same frames', seam: 'loop seam',
    edge: 'touches cell edge', emptyFrame: 'an empty frame', sheetData: 'sheet misfits data',
    // a model's checks (model.check, anim.check, rig.check) and a picture's subject (image.subject)
    faces: 'faces', lowest: 'lowest point', rigged: 'rigged', joints: 'joints', clips: 'clips', errors: 'errors', warnings: 'warnings',
    findings: 'findings', heads: 'heads tall', grounded: 'on ground', states: 'states', rigs: 'rigs', samples: 'samples',
    entered: 'states entered', unseen: 'states unseen', subjects: 'subjects', ground: 'ground', box: 'subject box', edges: 'cut edges',
    // the subject's arms, when the check asks for its pose (spread, closed or unclear)
    pose: 'arms',
    // a clip drawn from its master: its widest and tallest frame's subject, the master's size, the colours it kept
    widest: 'widest frame', tallest: 'tallest frame', master: 'master', kept: 'kept colours',
  };
  /** A name split into words: `alphaThreshold` is "alpha threshold". */
  const splitWords = (name) => String(name).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_.]+/g, ' ').toLowerCase();
  /** A clip's name in words, never as its file says it: `Armature|Casual_Walk` is "Casual walk" (the rig's prefix dropped). */
  const clipWords = (name) => cap(splitWords(String(name || '').split('|').pop() || '').trim()) || 'Clip';
  /** A measure's name in words: the table's, else its name split into words. */
  const measureWords = (name) => MEASURE_WORDS[name] || splitWords(name);
  /**
   * Each step type's options by a short name of one or two words, as a rail, a chip and compare say them (the option's
   * sentence is the element's title). Every option of every step type has one.
   */
  const OPTION_WORDS = {
    image: { prompt: 'prompt', size: 'size', n: 'takes', transparent: 'clear back', format: 'format', frames: 'frames', purpose: 'purpose', provider: 'provider', model: 'model', fast: 'fast', quality: 'quality', complexity: 'complexity', frameMs: 'frame time', svgModel: 'SVG model' },
    http: { target: 'target', method: 'method', url: 'address', body: 'body', form: 'form', task: 'task', query: 'query', header: 'headers', contentType: 'content type' },
    'sprite.clean': { size: 'size', anchor: 'anchor', near: 'too big', fit: 'resample', colours: 'colours', cell: 'pixel cell', offset: 'grid start', sample: 'sampling', merge: 'merge', alphaThreshold: 'alpha cut' },
    'sprite.check': { size: 'size', count: 'frames' },
    'sprite.place': { scale: 'scale' },
    'sprite.frames': { count: 'poses', size: 'frame size', fit: 'resample', colours: 'colours', anchor: 'anchor', cut: 'cut', cell: 'pixel cell', frameMs: 'frame time', cols: 'per row' },
    'sprite.scale': { by: 'factor', size: 'size', atLeast: 'at least' },
    'model.optimize': { max: 'texture', meshopt: 'compress', normalMax: 'max normal', quality: 'quality' },
    'model.mark': { grip: 'grip', muzzle: 'muzzle', scale: 'scale', height: 'height', ground: 'on ground', estimate: 'estimated' },
    'model.pack': { names: 'clip names', inPlace: 'in place', height: 'height', ground: 'on ground' },
    'model.shot': { size: 'picture', clip: 'pose clip', at: 'clip time' },
    'rig.check': { failOn: 'fails on' },
    'fl.render': { formats: 'formats' },
    'model.check': { height: 'height', grounded: 'on ground', faces: 'face budget', facesTolerance: 'faces over', rigged: 'rigged', style: 'style', heads: 'heads', clips: 'clips', holds: 'holds', speeds: 'speeds', failOn: 'fails on' },
    'anim.check': { failOn: 'fails on' },
    'image.subject': { pose: 'rig pose' },
  };
  /** An option's short name: its step type's (any step type's when the type is not known), else its name in words. */
  function optionWords(stepType, option) {
    const own = stepType && OPTION_WORDS[stepType];
    if (own && Object.prototype.hasOwnProperty.call(own, option)) return own[option];
    for (const t of Object.keys(OPTION_WORDS)) if (Object.prototype.hasOwnProperty.call(OPTION_WORDS[t], option)) return OPTION_WORDS[t][option];
    return splitWords(option);
  }
  /**
   * A step's title as a row says it: its head, the words before the first colon; a title with no head (an older run's
   * pinned recipe) that is longer than four words gives way to the step's id in words.
   */
  const titleHead = (title, id) => {
    const t = String(title || '').trim();
    const at = t.indexOf(':');
    if (at > 0) return t.slice(0, at).trim();
    return id && t.split(/\s+/).length > 4 ? splitWords(id) : t;
  };
  /**
   * What a failed check failed on, by the measure that failed: one name for each, the same in the river, the card, the
   * dock and the approval page (never the measure's bare label: "alpha" says nothing of what is wrong).
   */
  const FAIL_WORDS = {
    alpha: 'half-clear pixels', semiTransparent: 'half-clear pixels', colours: 'too many colours', width: 'wrong width', height: 'wrong height',
    grid: 'no pixel grid', offPalette: 'off the palette', frames: 'wrong frame count', frameSize: 'wrong frame size', drift: 'frames drift',
    identical: 'same frames', seam: 'loop seam', edge: 'touches cell edge', emptyFrame: 'an empty frame', sheetData: 'sheet misfits data',
    // a painted sprite whose subject came out far under the size asked
    subject: 'subject too small',
    // a model's checks: model.check (its measures, else a finding's code), anim.check, rig.check; a picture's subject
    faces: 'too many faces', lowest: 'not on ground', heads: 'off proportion', grounded: 'ground not read', clips: 'clips not read',
    rigged: 'wrong rig', states: 'states not read', 'rig-not-measured': 'rig not measured', 'anim-state-unseen': 'state never entered',
    'rig-twist': 'joints twist', 'rig-bend': 'joints overbend', 'rig-lean': 'leans over', 'rig-crank': 'joints crank',
    'rig-backwards': 'bent backwards', 'rig-override': 'off its clip', 'rig-rate': 'clip speed off', 'rig-foot-slide': 'feet slide',
    subjects: 'not one subject', ground: 'ground not flat', edges: 'subject cut off',
    pose: 'arms not apart', widest: 'too narrow', tallest: 'wrong height',
  };
  /** A failed measure in words: the table's, else its label. */
  const failMeasureWords = (name) => FAIL_WORDS[name] || measureWords(name);
  /**
   * What was asked of a measure, as a page says it where the decision is made: none allowed (0), must be 16×16 (a size,
   * or the count of frames), at most N (a count of colours), else as given; never "(max 0)".
   */
  function limitWords(measure, v) {
    if (v == null || v === '') return '';
    const s = String(v);
    if (s === '0' || s === 'false') return 'none allowed';
    // a bound: at least N (`>=N`), a range (`A-B`)
    const least = /^>=(\d+(?:\.\d+)?)$/.exec(s);
    if (least) return 'at least ' + least[1];
    if (/^\d+(?:\.\d+)?-\d+(?:\.\d+)?$/.test(s)) return 'must be ' + s.replace('-', '–');
    if (/^\d+x\d+$/.test(s)) return 'must be ' + sizeWords(s).replace(/^(\d+)$/, '$1×$1');
    if (/^\d+$/.test(s)) return measure === 'colours' || measure === 'offPalette' || measure === 'drift' || measure === 'faces' ? 'at most ' + s : 'must be ' + s;
    return 'must be ' + s;
  }
  /**
   * The measures a check failed on that can be read from what it measured, for a check that named none (made before
   * checks named them), by the keys a check names them by (`details.failed`): a soft alpha or half-clear pixels
   * (`alpha`, none allowed), pixels off the palette, a frame count or a size other than the one asked (`asked`: the
   * options it ran with). The one reading: the Workshop's data fills a failure's measures from it, the approval page too.
   */
  function measuresFrom(measured, asked) {
    const m = measured && typeof measured === 'object' ? measured : {};
    const a = asked && typeof asked === 'object' ? asked : {};
    const out = [];
    const soft = m.alpha === 'soft' || (typeof m.semiTransparent === 'number' && m.semiTransparent > 0);
    const off = typeof m.offPalette === 'number' && m.offPalette > 0;
    const wh = (v) => {
      const x = typeof v === 'string' ? /^\s*(\d+)\s*[xX×]\s*(\d+)\s*$/.exec(v) : null;
      return x ? [Number(x[1]), Number(x[2])] : null;
    };
    const size = wh(a.size);
    // a clip: its frames, their size (as "WxH"), then its alpha and palette, in the order the clip check names them
    if (m.frames !== undefined || typeof m.frameSize === 'string') {
      if (typeof a.count === 'number' && typeof m.frames === 'number' && m.frames !== a.count) out.push({ measure: 'frames', limit: a.count });
      const fs = wh(m.frameSize);
      if (size && fs && (fs[0] !== size[0] || fs[1] !== size[1])) out.push({ measure: 'frameSize', limit: size[0] + 'x' + size[1] });
      if (soft) out.push({ measure: 'alpha', limit: 0 });
      if (off) out.push({ measure: 'offPalette', limit: 0 });
      return out;
    }
    // a sprite: its alpha, then its width and its height each against the number asked, then its palette
    if (soft) out.push({ measure: 'alpha', limit: 0 });
    if (size && typeof m.width === 'number' && m.width !== size[0]) out.push({ measure: 'width', limit: size[0] });
    if (size && typeof m.height === 'number' && m.height !== size[1]) out.push({ measure: 'height', limit: size[1] });
    if (off) out.push({ measure: 'offPalette', limit: 0 });
    return out;
  }
  /**
   * What a failed check failed on, in three or four words: the measures it names (at most two, each said once), each with
   * what was asked of it when `withLimit` (the dock and the approval page, where the decision is made). `failed` is the
   * data's `{ check, code, measures, limit }` (a measure a key, or `{ measure, limit }`: the data reads them for a check
   * that recorded none); with none, the code in words ("failed"), the check's sentence behind it.
   */
  function failWords(failed, withLimit) {
    if (!failed) return '';
    if (typeof failed === 'string') return codeWords(failed) || 'failed';
    const ms = Array.isArray(failed.measures) ? failed.measures : [];
    const seen = {};
    const said = [];
    for (const m of ms) {
      const key = m && typeof m === 'object' ? m.measure : m;
      const words = failMeasureWords(key);
      if (seen[words] || said.length >= 2) continue;
      seen[words] = 1;
      const limit = m && typeof m === 'object' && m.limit != null ? m.limit : said.length === 0 && ms.every((x) => !(x && typeof x === 'object')) ? failed.limit : null;
      const lw = withLimit ? limitWords(key, limit) : '';
      said.push(words + (lw ? ', ' + lw : ''));
    }
    if (!said.length) return failed.code ? codeWords(failed.code) || 'failed' : 'failed';
    return said.join(' · ');
  }
  /**
   * The fields the dock's Continue sends: the take's own word (`<run>:<step>.<output>:<attempt>[:<index>]`, the output
   * always named) and where it goes on (`cont`: the step and its input). Null for a take with no output named.
   */
  function continueFields(t, cont) {
    if (!t || !cont || !t.output) return null;
    const word = t.holder + ':' + t.step + '.' + t.output + ':' + t.attempt + (t.index != null ? ':' + t.index : '');
    return { action: 'workshop-request', kind: 'continue', take: word, step: cont.step, input: cont.input };
  }
  /**
   * The requests a step offers in its run's dock, in order, each with its kind and its words, by what the store would take
   * now (`step.can`) and what asking would mean: More takes where the step makes takes (never a pick, a check, a picture
   * placed in the game, `evidence`, or a step kept from another run, `kept`); Redo from the step, by its name ("Redo ·
   * 1 change" once its options are changed, `changes`), but at a check or a placed picture only with an option changed
   * (there the way on is the step that made the picture); at a pick only once it was made (`made`): Pick another. A
   * changed input an earlier step runs on starts the redo there (`from`: that step's name): "Redo from Takes".
   */
  function stepAsks(step, o) {
    const can = step.can || { reroll: false, fork: false };
    const changes = o.changes || 0;
    if (step.kind === 'choose') return can.fork && step.made ? [{ ask: 'another', kind: 'fork', words: 'Pick another' }] : [];
    const still = step.kind === 'check' || Boolean(o.evidence);
    const out = [];
    if (!still && !step.kept && step.takes > 0 && can.reroll) out.push({ ask: 'more', kind: 'reroll', words: 'More takes' });
    if (can.fork && (!still || changes > 0)) out.push({ ask: 'redo', kind: 'fork', words: o.from ? 'Redo from ' + o.from : changes ? 'Redo · ' + changes + (changes === 1 ? ' change' : ' changes') : 'Redo from ' + o.name });
    return out;
  }
  /**
   * Where a redo from a step starts (`at`): there, or at the earliest step before it that a changed input is run on
   * (`starts`: each changed input's own start, RailInput `from`), since a fork reuses every step before it as made.
   */
  function redoStart(steps, at, starts) {
    let i = steps.findIndex((s) => s.id === at);
    if (i < 0) return at;
    for (const f of starts) {
      const j = f ? steps.findIndex((s) => s.id === f) : -1;
      if (j >= 0 && j < i) i = j;
    }
    return steps[i].id;
  }
  /**
   * The picks a request makes again that will wait for the owner: the pick steps in `remake` that run, but not one this
   * run made without asking (`alone`: its source made one take, so the way makes one).
   */
  const picksWaiting = (steps, remake) => steps.filter((s) => s.kind === 'choose' && s.state !== 'skipped' && !s.alone && remake.indexOf(s.id) >= 0).length;
  /** The steps a request makes again by step order: `from` and every step after it (all of them for none). */
  function remakeFrom(steps, from) {
    const at = from ? steps.findIndex((s) => s.id === from) : 0;
    return steps.slice(Math.max(0, at)).map((s) => s.id);
  }
  /**
   * What a request keeps and makes again, as its sheet shows it: the run's stages in order (each with the name it is shown
   * by, from `titles`), each made again where a step of it is in `remake` (else kept), and whether a step it makes again
   * can spend (`paid`).
   */
  function planStages(steps, remake, titles) {
    const out = [];
    for (const s of steps) {
      let g = out.find((x) => x.stage === s.stage);
      if (!g) out.push((g = { stage: s.stage, name: stageName(s.stage, titles), again: false, paid: false }));
      if (remake.indexOf(s.id) >= 0) {
        g.again = true;
        if (s.paid) g.paid = true;
      }
    }
    return out;
  }
  /**
   * The one cost word beside a request: "free" where nothing it makes again can spend, else the paid mark alone, with
   * the accounts named beside it where the data names them (`words`, else none); "Can spend" and its sentence are the
   * long form, for its tip and its name.
   */
  function costWords(paid, accounts) {
    const named = (accounts || []).filter(Boolean);
    if (!paid) return { paid: false, words: 'free', long: 'No charge for these steps' };
    return { paid: true, words: named.join(', '), long: (named.length ? named.join(' or ') : 'Paid service') + ' · Review the price with your agent before rerunning' };
  }
  /**
   * What a run says of money in a list, as costWords says a request's: one that can still spend (`paid`) the paid mark
   * alone, "not checked" in its tip where the facts that say so were not looked up (`known` false); one that can spend no
   * more and spent the mark and the services it spent at (`spent`); else nothing ("free", drawn as no mark).
   */
  function spendWords(paid, spent, known) {
    const named = (spent || []).filter(Boolean);
    const was = named.length ? 'Spent at ' + named.join(' and ') : '';
    if (paid) return { paid: true, words: '', long: (known ? 'Charges possible' : 'Cost not checked') + (was ? ' · ' + was : '') };
    if (named.length) return { paid: true, words: named.join(', '), long: was };
    return { paid: false, words: 'free', long: 'Spends nothing' };
  }
  /**
   * What a press on an element does, by how it was pressed (`tap` or `long`): a long press on a button or link shows its
   * tip and does not act; a tap on a mark that does nothing else shows its tip; anything else acts. `el`: whether it is a
   * control (a button or link), whether it acts on its own (a control, or a cell that opens its run), whether it has a tip.
   */
  function tipAction(el, press) {
    if (!el || !el.tip) return 'act';
    if (press === 'long') return 'tip';
    return el.control || el.acts ? 'act' : 'tip';
  }
  /** What Take back does, said for the request's state. */
  const TAKE_BACK = {
    sent: 'Take it back: your agent has not picked it up yet',
    seen: 'Take it back: your agent has it, and is told you took it back',
    asked: 'Take it back: your agent asked you about it, and is told you took it back',
  };
  const takeBackWords = (state) => TAKE_BACK[state] || 'Take it back';

  // ------------------------------------------------------------------------------------------ numbers and dates
  /** Seconds as "12 s" or "4 min". */
  const dur = (sec) => (sec < 1 ? '<1 s' : sec < 90 ? Math.round(sec) + ' s' : Math.round(sec / 60) + ' min');
  /** A stage's word as a heading shows it: its first letter capital. */
  const cap = (w) => String(w || '').charAt(0).toUpperCase() + String(w || '').slice(1);
  /** A stage as a page names it: the title its recipe gives it (`titles`, by stage word), else its word as a heading. */
  const stageName = (word, titles) => (titles && Object.hasOwn(titles, word) ? String(titles[word]) : cap(word));
  /** Elapsed against usual: "4 / 6 min". */
  function elapsedWords(sec, usual) {
    if (!(usual > 0)) return dur(sec);
    const a = dur(sec);
    const b = dur(usual);
    return (a.split(' ')[1] === b.split(' ')[1] ? a.split(' ')[0] : a) + ' / ' + b;
  }
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const two = (n) => String(n).padStart(2, '0');
  /** A date as the page says it: "today 13:48", "yesterday", "2 Dec" (`now` in ms; local time). */
  function when(iso, now) {
    const t = Date.parse(iso || '');
    if (!Number.isFinite(t)) return '';
    const d = new Date(t);
    const n = new Date(now);
    const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const days = Math.round((day(n) - day(d)) / 86400000);
    if (days === 0) return 'today ' + two(d.getHours()) + ':' + two(d.getMinutes());
    if (days === 1) return 'yesterday';
    return d.getDate() + ' ' + MONTHS[d.getMonth()] + (d.getFullYear() !== n.getFullYear() ? ' ' + d.getFullYear() : '');
  }
  /** What a picture measured, as a caption: "16×16 · 9 colours", "3 frames". */
  function measuredWords(m) {
    if (!m) return '';
    const parts = [];
    if (m.w && m.h) parts.push(m.w + '×' + m.h);
    if (m.frames && m.frames > 1) parts.push(m.frames + ' frames');
    // a picture's colours only where they are few enough to count (a sprite's, not a capture's)
    else if (m.colours && m.colours <= 256) parts.push(m.colours + (m.colours === 1 ? ' colour' : ' colours'));
    return parts.join(' · ');
  }
  /** A size value as a chip says it: `24x24` is "24", `24x16` is "24×16". */
  function sizeWords(v) {
    const m = /^(\d+)x(\d+)$/.exec(String(v || ''));
    if (!m) return String(v == null ? '—' : v);
    return m[1] === m[2] ? m[1] : m[1] + '×' + m[2];
  }
  /** A size in full, both sides: `16x16` is "16×16" (a run's facts, a check's measure); anything else as sizeWords says it. */
  const sizeFull = (v) => (/^\d+x\d+$/.test(String(v || '')) ? String(v).replace('x', '×') : sizeWords(v));
  /** An option's value as a chip or a cell says it, short; a size in full ("32×32"). */
  function valueWords(v) {
    if (v == null || v === '') return '—';
    const s = String(v);
    if (/^\d+x\d+$/.test(s)) return sizeFull(s);
    if (s.length <= 24) return s;
    // cut at a word's end, never inside one, and without a short word or a stop left hanging ("a healing tonic…")
    const cut = s.slice(0, 25).replace(/\s+\S*$/, '').replace(/(?:\s+\S{1,2})+$/, '').replace(/[\s:;,.–-]+$/, '');
    return (cut || s.slice(0, 23)) + '…';
  }
  /**
   * A value with its unit, as a control, a chip and compare say it: a factor "×6", a share "10%", a measure "100 ms"; a
   * size (its own words, "32" or "24×16"), a word and no value ("—") as they are.
   */
  function withUnit(v, unit) {
    const s = String(v == null ? '—' : v);
    if (!unit || s === '—' || !/^-?\d+(\.\d+)?$/.test(s)) return s;
    if (unit === '×') return '×' + s;
    if (unit === '%') return s + '%';
    return s + ' ' + unit;
  }
  /** An option's label on a rail: the recipe's own where it is short (three words at most), else the option's short name. */
  function railLabel(label, stepType, option) {
    const l = String(label || '').trim();
    if (l && l.length <= 16 && l.split(/\s+/).length <= 3) return cap(l);
    return cap(optionWords(stepType, option));
  }
  /**
   * A changed option as a chip says it, where its short name and its value would read as a key (`resample 32`, `anchor
   * centre`, `pixel cell 9.9 px`): its own label, and its values in words (a value the table does not name as it is).
   */
  const CHIP_WORDS = {
    fit: { label: 'resampled' },
    cell: { label: 'art pixel' },
    anchor: { label: 'placed', values: { centre: 'centred', center: 'centred', bottom: 'at feet', top: 'at top' } },
  };
  /**
   * What a fork changed, as a chip: a label of one or two words and its value in words with its unit, and the long form
   * with the raw values. A way or a preset by the title its recipe gives it (the data's `words`), else its name in
   * words; a size in full ("32×32"); an option set back to unset as the recipe's own; a brought file as new ("new
   * reference": its name and hashes in the tip).
   */
  function changeChip(c) {
    const own = c.what === 'option' && Object.prototype.hasOwnProperty.call(CHIP_WORDS, c.name) ? CHIP_WORDS[c.name] : null;
    const label = c.what === 'preset' || c.what === 'variant' ? 'way' : own ? own.label : c.hashes ? 'new' : c.what === 'option' ? optionWords(null, c.name) : splitWords(c.name);
    const said = (v) => (own && own.values && Object.prototype.hasOwnProperty.call(own.values, String(v)) ? own.values[String(v)] : null);
    const worded = c.words && c.words.to ? c.words.to : null;
    const to = worded ? worded
      : c.to == null || c.to === '' ? 'as recipe'
      : c.hashes ? splitWords(c.name)
      : said(c.to) || (/^\d+x\d+$/.test(String(c.to)) ? sizeFull(c.to) : c.what === 'preset' || c.what === 'variant' ? cap(splitWords(String(c.to))) : withUnit(valueWords(c.to), c.unit));
    // a brought file's hash, was and now, only in the tip
    const hx = (i) => (c.hashes && c.hashes[i] ? ' ' + c.hashes[i] : '');
    return { label, value: to, long: label + ' ' + (c.to == null ? 'unset' : withUnit(c.to, c.unit) + hx(1)) + ' (was ' + (c.from == null ? 'unset' : withUnit(c.from, c.unit) + hx(0)) + ')' };
  }
  /**
   * A run's row chips: at most two, then "+n" for the rest. The inputs first, then the preset, then the options and ways;
   * an option or a way the preset changed is the preset's, never a chip of its own beside it (the data says it once).
   */
  function rowChips(changes) {
    const order = { input: 0, preset: 1, option: 2, variant: 3 };
    const all = (changes || []).slice().sort((a, b) => (order[a.what] ?? 4) - (order[b.what] ?? 4)).map(changeChip);
    return { chips: all.slice(0, 2), more: Math.max(0, all.length - 2), long: all.map((c) => c.long).join('\n') };
  }
  /** A check's outcome: passed, or what it failed on in a few words (`failed`: the data's failed check, when it names one). */
  function checkWords(check, failed) {
    if (!check) return { ok: true, words: '' };
    if (check.outcome === 'pass') return { ok: true, words: 'pass' };
    // the cell's failure as the data says it; the check's sentence behind it
    const f = failed && typeof failed === 'object' ? failed : { check: null, code: check.code, measures: Array.isArray(check.failed) ? check.failed : [] };
    const words = failWords(f, false);
    return { ok: false, words, long: (check.misses || []).join('; ') || words };
  }
  /** The unit of what a check measured: a picture's sides in px, a model's heights in m. */
  const measureUnit = (key, model) => (model ? { height: 'm', lowest: 'm' } : { width: 'px', height: 'px', frameSize: 'px', drift: 'px', widest: 'px', tallest: 'px', seam: 'pixels changed' })[key] || null;
  /** A check's model measures (a model's check measures faces or a rig), as the units read them. */
  const isModelCheck = (measured) => Boolean(measured) && ('faces' in measured || 'rigged' in measured || 'lowest' in measured);
  /** A measured value with its unit: "18 px", "1.8 m", a size in full as its limit says it ("16×16 px"). */
  function measureValue(key, v, model) {
    if (v == null || v === '') return '';
    if (typeof v === 'boolean') return v ? 'yes' : 'no';
    const s = typeof v === 'number' && !Number.isInteger(v) ? String(Math.round(v * 100) / 100) : String(v);
    return /^\d+x\d+$/.test(s) ? sizeFull(s) + ' px' : withUnit(s, measureUnit(key, model));
  }
  /** What a check asked of a measure: "must be 16", "at most 30000", "1.6–2 m", "none allowed". */
  function checkLimit(key, v, model) {
    if (v == null || v === '') return '';
    const range = /^(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)$/.exec(String(v));
    if (range) return withUnit(range[1], null) + '–' + withUnit(range[2], measureUnit(key, model));
    if (typeof v === 'number' && key === 'lowest') return 'at most ' + withUnit(String(v), measureUnit(key, model));
    const least = /^>=(\d+(?:\.\d+)?)$/.exec(String(v));
    if (least) return 'at least ' + withUnit(least[1], measureUnit(key, model));
    // a number or a size with the measure's unit ("must be 22 px", "must be 32×32 px")
    const unit = measureUnit(key, model);
    const words = limitWords(key, v);
    return unit && /^\d+(?:\.\d+)?(?:x\d+)?$/.test(String(v)) ? words + ' ' + unit : words;
  }
  /**
   * A check as rows, one a measure: its name, what it measured with its unit, what was asked of it, and whether it passed
   * (`ok`), failed (`no`) or is said for information only (`info`: a measure no limit holds), and where it failed
   * (`where`: "frame 1", from the failure's `frames`). The measures it failed on first, then those it held to, then the
   * rest; a failed measure it did not measure (a frame on its cell's edge) too.
   */
  function checkRows(check, failed) {
    if (!check) return [];
    const measured = check.measured || {};
    const limits = check.limits || {};
    const model = isModelCheck(measured);
    const fails = {};
    const named = failed && typeof failed === 'object' && Array.isArray(failed.measures) ? failed.measures : Array.isArray(check.failed) ? check.failed : [];
    for (const m of named) {
      const key = m && typeof m === 'object' ? m.measure : m;
      if (key) fails[key] = m && typeof m === 'object' && m.limit != null ? m.limit : fails[key] ?? null;
    }
    // a failure that names only its measures: the value each was asked, as the check recorded it
    if (Array.isArray(check.failed)) for (const m of check.failed) if (m && typeof m === 'object' && m.limit != null && fails[m.measure] === null) fails[m.measure] = m.limit;
    if (check.outcome !== 'pass' && !Object.keys(fails).length) for (const m of measuresFrom(measured, null)) fails[m.measure] = m.limit;
    const keys = [...Object.keys(fails), ...Object.keys(limits), ...Object.keys(measured)].filter((k, i, a) => a.indexOf(k) === i);
    const frames = failed && typeof failed === 'object' && failed.frames && typeof failed.frames === 'object' ? failed.frames : {};
    return keys.map((k) => {
      const limit = limits[k] != null ? limits[k] : fails[k];
      const state = Object.prototype.hasOwnProperty.call(fails, k) ? 'no' : Object.prototype.hasOwnProperty.call(limits, k) ? 'ok' : 'info';
      const at = frames[k] && frames[k].length ? frames[k] : null;
      return { measure: k, label: cap(measureWords(k)), value: measureValue(k, measured[k], model), limit: checkLimit(k, limit, model), where: at ? (at.length === 1 ? 'frame ' : 'frames ') + at.join(', ') : '', state };
    });
  }
  /** A failed check in the status line: its first failed measure, what it measured and where ("Height 18 px", "Touches cell edge · frame 1"), else its words. */
  function failLine(failed, check) {
    const rows = checkRows(check, failed).filter((r) => r.state === 'no');
    if (rows.length) return rows[0].label + (rows[0].value ? ' ' + rows[0].value : '') + (rows[0].where ? ' · ' + rows[0].where : '');
    return failWords(failed, false);
  }
  /**
   * The picture of a lane's result at a column: the current take of that cell, or of the nearest cell before it that made
   * a picture of the thing itself (a picture placed on a ground is evidence, never the result).
   */
  function resultFace(lane, col) {
    for (let c = Math.min(col, lane.cells.length - 1); c >= 0; c--) {
      const cell = lane.cells[c];
      if (!cell || cell.madeIn !== null || cell.evidence || !cell.takes.length) continue;
      return cell.takes.find((x) => x.current) || cell.takes[cell.takes.length - 1];
    }
    return null;
  }
  /** "Run 3" for a lane's number. */
  const runTag = (n) => 'Run ' + n;
  /**
   * How much larger than its box a picture placed on a ground is drawn (a picture's `crop`, around its middle, where the
   * thing was placed), so the box shows the thing with about its own size of ground on each side: three times its larger
   * side at the scale it was drawn. 0, the whole picture, when that is all of it or a size or the scale is not known.
   */
  function placedCrop(placed, thing) {
    const pm = placed ? placed.measured : null;
    const m = thing ? thing.measured : null;
    const k = placed ? placed.scale : null;
    if (!pm || !pm.w || !pm.h || !m || !m.w || !m.h || !k) return 0;
    const c = Math.max(pm.w, pm.h) / (3 * Math.max(m.w, m.h) * k);
    return c > 1 ? c : 0;
  }

  // ------------------------------------------------------------------------------------------ the river's grid
  /** Cells of a column at most shown as takes; the rest are a count. */
  const MAX_TAKES = 5;
  /**
   * A thing's river on its grid: for each stage its column (3 + its index: the gutter is column 1, the brief column 2),
   * then the Status and Game file columns; for each lane its row (2 + its index), its depth (how many parents it has in the
   * thing: the gutter's indent), its first own column, and the lane its entry line drops from with the slot it drops in
   * (FORK_SLOTS); `asked` adds a row under its run for each open request that branches off one (a re-roll or a fork not
   * started yet), drawn dashed.
   */
  function riverModel(history, asked) {
    const stages = history.stages.map((s) => s.word);
    const S = stages.length;
    const lanes = history.lanes.map((l) => {
      const first = l.cells.findIndex((c) => c && c.madeIn === null && c.state !== 'skipped');
      return { key: l.run, run: l.run, n: l.n, request: null, first: first < 0 ? 0 : first, depth: 0, from: null, slot: 0, parentRun: l.parent ? l.parent.run : null };
    });
    const byRun = {};
    for (const l of lanes) byRun[l.run] = l;
    // the depth: how many of its parents are runs of this thing
    for (const l of lanes) {
      let d = 0;
      let p = l.parentRun;
      const seen = {};
      while (p && byRun[p] && !seen[p]) {
        seen[p] = 1;
        d += 1;
        p = byRun[p].parentRun;
      }
      l.depth = d;
    }
    // the rows as a tree: each run under its parent, after its parent's earlier children and their own, so a parent's
    // trunk in the gutter passes only its own branches (a run whose parent is not here, or a loop, starts a tree)
    const kidsOf = {};
    for (const l of lanes) if (l.depth > 0) (kidsOf[l.parentRun] = kidsOf[l.parentRun] || []).push(l);
    const tree = [];
    const put = (l) => {
      if (tree.indexOf(l) >= 0) return;
      tree.push(l);
      for (const k of kidsOf[l.run] || []) put(k);
    };
    for (const l of lanes) if (l.depth === 0) put(l);
    for (const l of lanes) put(l);
    // the lane each entry line drops from (the data's fork and brought lines), into the column it enters at
    for (const line of history.lines) {
      if ((line.kind === 'fork' || line.kind === 'brought') && line.from && line.from.lane && line.to && line.to.lane && byRun[line.to.lane] && byRun[line.from.lane] && line.from.lane !== line.to.lane) {
        const l = byRun[line.to.lane];
        l.from = line.from.lane;
        const col = stages.indexOf(line.to.stage);
        if (col >= 0) l.first = col;
      }
    }
    // the requests not carried out that branch off a run: a dashed lane under that run and its own branches
    const rows = tree.slice();
    /** The column of the stage that holds a step, in any lane. */
    const colOfStep = (step) => {
      for (const l of history.lanes) {
        const c = l.cells.find((x) => x && x.steps.indexOf(step) >= 0);
        if (c) return stages.indexOf(c.stage);
      }
      return -1;
    };
    for (const q of asked || []) {
      if (q.run || q.state === 'withdrawn' || q.state === 'declined' || q.state === 'done' || q.state === 'running') continue;
      if (q.kind === 'run') {
        // a new run of the thing: a lane of its own at the end, from the brief
        rows.push({ key: 'q' + q.n, run: null, n: null, request: q, first: 0, depth: 0, from: null, slot: 0, parentRun: null });
        continue;
      }
      // a continue branches off the run whose take it goes on from
      const parent = q.kind === 'continue' && q.take ? q.take.run : q.parentRun;
      if (!parent || !byRun[parent]) continue;
      const src = byRun[parent];
      // a re-roll or a fork branches at its step; a continue enters where the take is brought in
      const col = Math.max(0, colOfStep(q.kind === 'continue' ? q.entry : q.step));
      const own = { key: 'q' + q.n, run: null, n: null, request: q, first: col, depth: src.depth + 1, from: col > 0 ? src.key : null, slot: 0, parentRun: src.run };
      let at = rows.indexOf(src) + 1;
      while (at < rows.length && rows[at].depth > src.depth) at++;
      rows.splice(at, 0, own);
    }
    const slots = forkSlots(rows);
    return { stages, S, lanes: rows, colSlots: colSlotsOf(rows, S, slots), row: (i) => i + 2, col: (c) => 3 + c, standCol: 3 + S, gameCol: 4 + S };
  }
  /**
   * The slot each lane's entry line drops in, left of the column it enters at: the lanes that drop from one lane into
   * one column share one slot (one trunk down from that lane, a branch off it into each), and a lane that drops in where
   * its own parent's line dropped in steps one slot further out; a fork of a fork so steps off its parent's line.
   */
  function forkSlots(lanes) {
    const kids = {};
    for (const l of lanes) if (l.from) (kids[l.from] = kids[l.from] || []).push(l);
    const placed = {};
    const place = (l) => {
      if (placed[l.key]) return;
      placed[l.key] = true;
      const byCol = {};
      for (const k of kids[l.key] || []) (byCol[k.first] = byCol[k.first] || []).push(k);
      for (const col of Object.keys(byCol)) {
        const cur = l.from && l.first === Number(col) ? l.slot + 1 : 0;
        for (const k of byCol[col]) k.slot = cur;
      }
      for (const k of kids[l.key] || []) place(k);
    };
    for (const l of lanes) if (!l.from) place(l);
    const out = {};
    for (const l of lanes) out[l.key] = l.slot;
    return out;
  }
  /**
   * The runs' tree in the gutter, as one piece per row so it cannot drift from rows of other heights: for each lane (in
   * the river's order, a lane's own branches under it), the trunk levels that run through its whole row (`full`: a
   * parent with a child further down), the level its own elbow hangs from (`elbow`: its parent's, with the trunk down
   * to it from the row's top; null for a lane of no parent here), and the level of the trunk it starts for its own
   * children (`stem`: from its name down; null with none). A level is the parent's depth (its name's indent).
   */
  function gutterTree(lanes) {
    const at = {};
    lanes.forEach((l, i) => {
      at[l.key] = i;
    });
    const parentOf = lanes.map((l, i) => (l.depth > 0 && l.parentRun && at[l.parentRun] !== undefined && at[l.parentRun] < i ? at[l.parentRun] : -1));
    const lastChild = lanes.map(() => -1);
    parentOf.forEach((p, i) => {
      if (p >= 0) lastChild[p] = i;
    });
    // a stretch of trunk that leads only to requests is drawn as they are (asked), one that leads to a run as a run
    const askedBelow = (p, r) => parentOf.every((q, c) => q !== p || c <= r || !!lanes[c].request);
    return lanes.map((l, r) => {
      const full = [];
      lanes.forEach((q, p) => {
        if (p < r && lastChild[p] > r) full.push({ level: q.depth, asked: askedBelow(p, r) });
      });
      const p = parentOf[r];
      return {
        full: full.sort((a, b) => a.level - b.level),
        elbow: p >= 0 ? { level: lanes[p].depth, asked: !!l.request } : null,
        stem: lastChild[r] >= 0 ? { level: l.depth, asked: askedBelow(r, r) } : null,
      };
    });
  }
  /** How many slots each column needs left of it. */
  function colSlotsOf(lanes, S, slots) {
    const n = Array.from({ length: S }, () => 0);
    for (const l of lanes) if (l.from && l.first < S) n[l.first] = Math.max(n[l.first], slots[l.key] + 1);
    return n;
  }
  /** The padding left of a column: room for its slots. */
  const padOf = (slots) => (slots ? 12 + slots * 12 : 8);
  /** The x of a lane's drop: in the slot left of the column it enters (`colLeft`: that column's left edge). */
  const dropX = (colLeft, slot) => Math.round(colLeft + 9 + slot * 12) + 0.5;

  /** How wide a cell must be, in thumbnails: none reused, a pick or check most of one, else its takes (at most MAX_TAKES, then a count). */
  function unitsOf(cell) {
    if (!cell || cell.madeIn !== null) return 0;
    if (cell.pick || (cell.check && !cell.takes.length)) return 0.8;
    if (!cell.takes.length) return 1;
    return Math.min(cell.takes.length, MAX_TAKES) + (cell.takes.length > MAX_TAKES ? 0.7 : 0);
  }
  /** A cell's caption as the river shows it (one line of numbers), for the width it needs. */
  function captionOf(cell) {
    // a picture placed on a capture of the game is evidence: its own numbers say nothing of the thing made
    if (!cell || cell.madeIn !== null || cell.evidence) return '';
    if (cell.check && !cell.takes.length) {
      const cw = checkWords(cell.check, cell.failed);
      return cw.ok ? '' : cw.words;
    }
    if (cell.state === 'unclear') return 'no answer';
    if (cell.state === 'failed' && cell.error) return codeWords(cell.error.code);
    const m = measuredWords(cell.measured);
    // a step tried again: its tries beyond one each
    const again = cell.attempts - cell.steps.length;
    return m + (again > 0 ? (m ? ' · ' : '') + 'try ' + (again + 1) : '');
  }
  /**
   * Which captions of a column the river leaves out, lane by lane down it: one that says the same as the last caption
   * above it in that column ("16×16 · 5 colours" once, not in every run). Its words stay in the cell's long form.
   */
  function repeatedCaptions(captions) {
    let last = '';
    return captions.map((c) => {
      if (!c) return false;
      const same = c === last;
      last = c;
      return same;
    });
  }
  /** How wide a mark is in a cell (a pick's tick, a check's ring, a run's state), with its room. */
  const MARK_W = 24;
  /** The px of a fitted river's room kept back for a scroll bar that may come (its last stage's track takes it). */
  const FIT_SLACK = 16;
  /**
   * The columns' widths, each as wide as what it holds: the thumbnail size `T` (from `max` down to `min`; with `unit`, the
   * side of the river's small pictures, only its whole multiples, so a pixel-art picture is drawn at a whole scale) at
   * which every column fits in `avail` px, and each column's least width at that size. A column (`cols`) is at least as
   * wide as its widest cell (`units` thumbnails 3 px apart, plus `extra` px of frame; under one thumbnail a mark,
   * MARK_W), its head's name (`label`, px) and, where captions keep to one line (`oneLine`), its longest caption
   * (`caption`, px), and never under `floor` (a press target); `pad` is its left padding (its slots). The room left goes
   * to the columns that hold pictures, by `grow` (the pictures each holds), never to a column of marks, and the rest
   * after the last stage (`stage`), before the outcome: `tracks` are the grid's columns, the one source of where every
   * cell, line end, fork drop and selection lands. A river that does not fit is laid out at its least widths and scrolls.
   */
  function fitColumns({ cols, avail, max = 48, min = 26, unit = 0, floor = 0, oneLine = true }) {
    const least = (T) => cols.map((k) => Math.ceil(Math.max(
      (k.units >= 1 ? k.units * T + (Math.ceil(k.units) - 1) * 3 : k.units > 0 ? MARK_W : 0) + (k.extra || 0) + k.pad + 8,
      k.label + k.pad + 12,
      oneLine ? (k.caption || 0) + k.pad + 8 : 0,
      floor,
    )));
    const sum = (a) => a.reduce((x, y) => x + y, 0);
    // the sizes tried, largest first: whole multiples of the small pictures' side where one is known and fits the range
    const steps = [];
    for (let t = max; t >= min; t--) if (!unit || t % unit === 0) steps.push(t);
    if (!steps.length) steps.push(min);
    let T = steps[steps.length - 1];
    for (const t of steps) {
      if (sum(least(t)) <= avail) {
        T = t;
        break;
      }
    }
    const widths = least(T);
    const fits = sum(widths) <= avail;
    if (!fits) return { T, widths, fits, tracks: widths.map((w) => w + 'px') };
    // the room left (less a little the box may lose to a scroll bar): to the picture columns by their pictures, each at
    // most a thumbnail more per picture; what is still left opens after the last stage, before the outcome (its track
    // takes the rest of the box as it changes)
    const room = Math.max(0, avail - sum(widths) - FIT_SLACK);
    const pics = sum(cols.map((k) => Math.max(0, k.grow || 0)));
    const share = cols.map((k) => (pics && k.grow > 0 ? Math.min(k.grow * T, Math.floor((room * k.grow) / pics)) : 0));
    let open = -1;
    cols.forEach((k, c) => {
      if (k.stage) open = c;
    });
    if (open < 0) open = cols.length - 1;
    const tracks = widths.map((w, c) => (c === open ? 'minmax(' + (w + share[c]) + 'px,1fr)' : w + share[c] + 'px'));
    return { T, widths, fits, tracks };
  }

  // ------------------------------------------------------------------------------------------ the lines
  /**
   * The SVG path of a line of the river between two measured ends (`a` its start, `b` its end: `{x, y}`): along a lane
   * (the same row: straight), or dropping into a lane below from another (`via`: the x it drops at, in its slot), or from
   * a node above (the brief: `via` its x). Returns the path and its two ends.
   */
  function linePath(a, b, via) {
    const ax = Math.round(a.x) + 0.5;
    const ay = Math.round(a.y) + 0.5;
    const bx = Math.round(b.x) + 0.5;
    const by = Math.round(b.y) + 0.5;
    if (Math.abs(ay - by) < 3 || via == null) return { d: 'M' + ax + ' ' + ay + ' H' + bx, ends: [[ax, ay], [bx, ay]] };
    const x = Math.min(Math.max(via, ax), bx - 8);
    const down = by > ay ? 1 : -1;
    const head = x > ax ? 'M' + ax + ' ' + ay + ' H' + x : 'M' + x + ' ' + ay;
    return { d: head + ' V' + (by - down * 8) + ' Q' + x + ' ' + by + ' ' + (x + 8) + ' ' + by + ' H' + bx, ends: [[x > ax ? ax : x, ay], [bx, by]] };
  }
  /** The key of a line's end, as the page names the element it joins. */
  function endKey(end) {
    if (!end) return '';
    if (end.lane && end.stage !== undefined) return 'c:' + end.lane + ':' + end.stage;
    if (end.node === 'brief') return 'brief';
    if (end.node === 'brought') return 'brought:' + end.lane;
    if (end.node === 'game') return 'game:' + end.path;
    return '';
  }
  /** The lines on the stream: from what the game loads back along each lane and entry line to the brief. */
  function streamLines(lines) {
    const out = new Set();
    const into = {};
    lines.forEach((l, i) => {
      const k = endKey(l.to);
      (into[k] = into[k] || []).push(i);
    });
    const q = [];
    lines.forEach((l, i) => {
      if (l.kind === 'loads' && l.state === 'made') q.push(i);
    });
    while (q.length) {
      const i = q.pop();
      if (out.has(i)) continue;
      out.add(i);
      for (const j of into[endKey(lines[i].from)] || []) q.push(j);
    }
    return out;
  }
  /** What fed an end and what it fed, through the lines: the keys lit when it is clicked. */
  function litKeys(lines, key) {
    const back = {};
    const fwd = {};
    for (const l of lines) {
      const a = endKey(l.from);
      const b = endKey(l.to);
      (back[b] = back[b] || []).push(a);
      (fwd[a] = fwd[a] || []).push(b);
    }
    const reach = (map) => {
      const seen = {};
      const q = [key];
      while (q.length) {
        const k = q.pop();
        for (const n of map[k] || []) {
          if (!seen[n]) {
            seen[n] = 1;
            q.push(n);
          }
        }
      }
      return seen;
    };
    const lit = { ...reach(back), ...reach(fwd) };
    lit[key] = 1;
    return lit;
  }

  // ------------------------------------------------------------------------------------------ the small river
  /** The most lanes a small river draws. */
  const MINI_LANES = 8;
  /**
   * The lanes a small river draws when a thing has more than `max`: the first, the one in the game and those that wait or
   * run, then the newest; each one's parent is its nearest drawn ancestor.
   */
  function miniLanes(lanes, max) {
    if (lanes.length <= max) return lanes.slice();
    const keep = new Set([0]);
    lanes.forEach((l, i) => {
      if (keep.size < max && (l.state === 'in the game' || l.state === 'waiting' || l.state === 'running' || l.state === 'working')) keep.add(i);
    });
    for (let i = lanes.length - 1; i >= 0 && keep.size < max; i--) keep.add(i);
    const order = [...keep].sort((a, b) => a - b);
    const at = {};
    order.forEach((i, k) => { at[i] = k; });
    return order.map((i) => {
      let p = lanes[i].parent;
      const seen = {};
      while (p !== null && p !== undefined && at[p] === undefined && !seen[p]) {
        seen[p] = 1;
        p = lanes[p] ? lanes[p].parent : null;
      }
      return { ...lanes[i], parent: p === null || p === undefined || at[p] === undefined ? null : at[p] };
    });
  }
  /**
   * A thing's lanes drawn small (its pile's foot): each lane's path from the brief or its parent's lane to where it got,
   * a dot where it waits or stopped, and the stream to what the game loads. `W` px wide.
   */
  function miniModel(whole, W) {
    const mini = { stages: whole.stages, lanes: miniLanes(whole.lanes, MINI_LANES) };
    const n = mini.lanes.length;
    const laneH = 7;
    const H = Math.max(10, n * laneH + 6);
    const S = Math.max(1, mini.stages);
    const x = (c) => 12 + (c * (W - 44)) / S;
    const y = (i) => 6 + i * laneH;
    const done = (l) => l.state === 'in the game' || l.state === 'replaced' || l.state === 'approved' || ((l.state === 'set aside' || l.state === 'finished') && l.made >= l.to);
    const course = (i, xEnd, seen) => {
      const l = mini.lanes[i];
      if (l.parent === null || l.from === 0 || seen[i] || !mini.lanes[l.parent]) return 'M4 ' + y(0) + (i ? ' V' + (y(i) - 3) + ' Q4 ' + y(i) + ' 7 ' + y(i) : '') + ' H' + xEnd;
      seen[i] = 1;
      const jx = x(l.from) - 5;
      return course(l.parent, jx, seen) + ' V' + (y(i) - 3) + ' Q' + jx + ' ' + y(i) + ' ' + (jx + 3) + ' ' + y(i) + ' H' + xEnd;
    };
    const own = (i, xEnd) => {
      const l = mini.lanes[i];
      if (l.parent === null || l.from === 0 || !mini.lanes[l.parent]) return course(i, xEnd, {});
      const jx = x(l.from) - 5;
      return 'M' + jx + ' ' + y(l.parent) + ' V' + (y(i) - 3) + ' Q' + jx + ' ' + y(i) + ' ' + (jx + 3) + ' ' + y(i) + ' H' + xEnd;
    };
    const TONE = { waiting: 'warn', running: 'info', working: 'info', stuck: 'rej', damaged: 'rej' };
    const lanes = mini.lanes.map((l, i) => {
      const full = done(l);
      const xEnd = full ? W - 26 : x(Math.max(l.made + 1, 0.4));
      return { d: own(i, xEnd), dot: full ? null : { x: xEnd, y: y(i), tone: TONE[l.state] || 'none' } };
    });
    const g = mini.lanes.findIndex((l) => l.state === 'in the game');
    return { W, H, lanes, stream: g >= 0 ? course(g, W - 10, {}) : null, game: g >= 0 ? { x: W - 7, y: y(g) } : null };
  }

  // -------------------------------------------------------------------------------------------- meshes and candidates
  /** Who picks among a run's takes, in the sheet that asks who approves. */
  const PICKS_BY = { agent: 'Your agent picks the takes', 'stand-in': 'Your agent picks the takes for you', person: 'You pick the takes' };
  /** The glyph that stands for a kind of file where it has no picture: a sound's wave, a model's cube; any other a file's. */
  const KIND_GLYPHS = { image: 'image', mesh: 'cube', audio: 'wave', video: 'film' };
  const kindGlyph = (kind) => (Object.hasOwn(KIND_GLYPHS, kind) ? KIND_GLYPHS[kind] : 'file');
  /** What kind of file a take is, as the pages draw it: what it measured, else a picture where it has one, else a file. */
  const takeKind = (t) => (t.mesh ? 'mesh' : (t.measured && t.measured.kind) || (t.src || !t.output ? 'image' : 'file'));
  /**
   * What a take's tile shows: a mesh by its run's shot (`shot`), or the mesh mark before there is one (`mesh`); a file
   * that is no picture by its file tile (`file`); else its picture (`picture`, null when it is not served).
   */
  function tileOf(t) {
    if (t.mesh) return t.shot ? { show: 'shot', src: t.shot } : { show: 'mesh', src: null };
    if (!t.src && t.output) return { show: 'file', src: null };
    return { show: 'picture', src: t.src || null };
  }
  /**
   * Whether a step would run an operation not yet proven by a live run: the step says so of the body in force
   * (`candidate: true`), or the variant row it runs does (the chosen row; with none chosen, any row).
   */
  function isCandidate(step) {
    if (step && step.candidate === true) return true;
    const rows = step && Array.isArray(step.variants) ? step.variants.filter((v) => v && typeof v === 'object') : [];
    const chosen = rows.filter((v) => v.chosen === true);
    return (chosen.length ? chosen : rows).some((v) => v.candidate === true);
  }
  /**
   * The Run sheet's line for defaults that cross the money line (what was ready picked a variant that can spend where the
   * first listed would not, or the reverse): the paid mark or not, at most three words, the sentences for its tip; null for none.
   */
  function crossLine(crosses) {
    const xs = Array.isArray(crosses) ? crosses.filter((x) => x && typeof x.step === 'string' && typeof x.spends === 'boolean') : [];
    if (!xs.length) return null;
    const paid = xs.some((x) => x.spends);
    const words = (xs.length === 1 ? cap(xs[0].step) : xs.length + ' steps') + (paid ? ' paid' : ' free');
    return { paid, words, long: xs.map((x) => (typeof x.long === 'string' ? x.long : x.step)).join('; ') };
  }
  /** The candidate mark's words: one word on show, and the long form (the stages it is in, by their names) for its tip; null for none. */
  function candidateWords(stages) {
    return stages.length ? { words: 'untested', long: 'Not yet proven by a live run: ' + stages.join(', ') + '. It may not work the first time.' } : null;
  }
  /** The preset a Run sheet opens on: the one asked for, else the recipe's `default`, else its first; null for none. */
  function presetFirst(presets, asked) {
    if (asked) return asked;
    // a preset that can run here first (`ready` false: a way it names is not ready on this machine): the default, else the
    // first ready one; with none ready, the default, else the first
    const fits = presets.filter((p) => p.ready !== false);
    const named = fits.find((p) => p.name === 'default') || fits[0] || presets.find((p) => p.name === 'default') || presets[0];
    return named ? named.name : null;
  }

  // ------------------------------------------------------------------------------------------ the request sheet
  /** A recipe's presets in the order its card and a sheet's chips show them: `default` first, then those that spend nothing, then those that can. */
  function presetOrder(presets) {
    const rank = (p) => (p.name === 'default' ? 0 : p.paid === true ? 2 : 1);
    return presets.map((p, i) => ({ p, i })).sort((a, b) => rank(a.p) - rank(b.p) || a.i - b.i).map((x) => x.p);
  }
  /**
   * What a request can spend, as the sheet and its toast say it: "free" with no mark, or the paid mark with the services
   * named (the mark alone where none is named); the long form for its tip and accessible name.
   */
  function costMark(paid, services) {
    const named = (services || []).filter((s) => typeof s === 'string' && s);
    if (!paid) return { paid: false, words: 'free', long: 'No charge' };
    return { paid: true, words: named.join(', '), long: (named.join(', ') || 'Paid service') + ' · Review charges in chat' };
  }
  /**
   * The words of each cost a plan can have (a `cost`'s state: spend.mts COST_WORDS, which the CLI's dry run says too;
   * the data carries its own `words` and `long`, these stand in only where a cost came without them).
   */
  const COST_WORDS = Object.freeze({ free: 'free', 'own-tool': 'own tool', 'can-spend': 'can spend' });
  /**
   * What a plan costs, as the dry run with the same words reckons it (a shelf way's `cost`, the create bench's
   * `api/workshop-cost`, a run's `facts.cost`): one of three marks, `free` (no step can spend), `own` (the agent's own
   * image tool paints, spending nothing: never the paid mark, a key that would make it a paid call is said in `long`),
   * `paid` (a step makes a paid call: the services named). `words` the short form ("can spend: OpenAI"), `long` its tip
   * and accessible name; null for none.
   */
  function wayCost(cost) {
    if (!cost || typeof cost !== 'object' || !Object.hasOwn(COST_WORDS, cost.cost)) return null;
    const names = (Array.isArray(cost.names) ? cost.names : []).filter((s) => typeof s === 'string' && s);
    const said = typeof cost.words === 'string' && cost.words ? cost.words : COST_WORDS[cost.cost] + (cost.cost === 'can-spend' && names.length ? ': ' + names.join(', ') : '');
    // Keep the CLI's short words for callers. Desktop shows the coin and describes the charge on focus or hover.
    const long = cost.cost === 'can-spend' ? (names.join(' or ') || 'Paid service') + ' · Review charges in chat'
      : cost.cost === 'free' ? 'No charge'
      : typeof cost.long === 'string' && cost.long ? cost.long : 'Your agent uses its own image tool at no charge';
    return { state: cost.cost, paid: cost.cost === 'can-spend', own: cost.cost === 'own-tool', words: said, names, long };
  }
  /** The toast after a request is sent: "Asked · free", or the paid mark with the services; the long form for a screen reader. */
  function askedToast(cost) {
    const c = cost || costMark(false, null);
    return { text: 'Asked' + (c.words ? ' · ' + c.words : ''), icon: c.paid ? 'bolt' : 'check', long: 'Asked your agent · ' + c.long };
  }
  /**
   * What a run asks of the owner, as the sheet's "This run" line: how many takes it makes (`takes`, null: not known), the
   * picks that wait for them, who approves its result by the rule (`rule`, null: not read). Each part a glyph, a few
   * words and the long form.
   */
  function runAsks(o) {
    const parts = [];
    if (typeof o.takes === 'number' && o.takes > 0) parts.push({ key: 'takes', icon: 'image', words: o.takes + (o.takes === 1 ? ' take' : ' takes'), long: o.takes === 1 ? 'It makes one take: no pick' : 'It makes ' + o.takes + ' takes to pick from' });
    if (typeof o.picks === 'number' && o.picks > 0) parts.push({ key: 'picks', icon: 'person', words: o.picks === 1 ? 'your pick' : o.picks + ' picks', long: o.picks === 1 ? 'One pick waits for you' : o.picks + ' picks wait for you' });
    const r = o.rule;
    if (r && !r.unreadable) {
      const mode = r.mode === 'words' && !r.confirmed ? null : r.mode;
      if (mode === 'none') parts.push({ key: 'approval', icon: 'agent', words: 'agent approves', long: RULE_WORDS.none.long });
      else if (mode === 'early' || mode === 'words') parts.push({ key: 'approval', icon: 'person', words: 'by your rule', long: (mode === 'early' ? RULE_WORDS.early.long : RULE_WORDS.words.long + (r.words ? ': “' + r.words + '”' : '')) });
      else parts.push({ key: 'approval', icon: 'person', words: 'your approval', long: 'Its result waits for your approval' });
    }
    return parts;
  }
  /** A list's text as the store takes it: each item trimmed, empty ones dropped, joined by commas. */
  const listText = (v) => String(v || '').split(',').map((x) => x.trim()).filter(Boolean).join(',');
  /** The request sheet's groups, in order, each with its one-word heading. */
  const SHEET_GROUPS = [['subject', 'Subject'], ['size', 'Size'], ['look', 'Look']];
  /** A figure as a quick pick's button says it: thousands as "5k", others as they are. */
  const pickText = (n) => (Math.abs(n) >= 1000 && n % 1000 === 0 ? n / 1000 + 'k' : String(n));
  /**
   * A new run's sheet, from its recipe's inputs: each input drawn as what it is (`control`): the brief (the first required
   * text of its Subject), text, a number (its unit inside the field, its range under the label), a size (px inside), a
   * list (comma words; `toggles` where it declares its words), a choice or yes-or-no (`chips`), a file or JSON input
   * given in chat. Each in its group (Subject, Size, Look), required first, then in the recipe's order; an input of tier
   * `more` folds behind More (a file is said in its group's one chat row wherever its tier is). An input's display fields
   * come from `recipe show --json` (recipe-file.mts inputFace); one sent without them takes the same defaults here.
   */
  function sheetFields(inputs) {
    const xs = (Array.isArray(inputs) ? inputs : []).filter((i) => i && typeof i === 'object' && typeof i.name === 'string');
    const said = (v) => (typeof v === 'string' ? v : '');
    const sized = (i) => i.type === 'size' || i.type === 'number' || (i.type === 'list' && i.of === 'size');
    const groupOf = (i) => (i.group === 'subject' || i.group === 'size' || i.group === 'look' ? i.group : sized(i) ? 'size' : i.optional && (i.type === 'text' || i.type === 'file') ? 'look' : 'subject');
    const briefName = (xs.find((i) => i.type === 'text' && !i.optional && groupOf(i) === 'subject') || { name: null }).name;
    const all = xs.map((i, at) => {
      const summary = said(i.summary);
      const values = Array.isArray(i.values) ? i.values.filter((v) => typeof v === 'string') : [];
      const control = i.type === 'file' || i.type === 'json' ? 'chat' : i.name === briefName ? 'brief' : i.type === 'number' ? 'number' : i.type === 'size' ? 'size'
        : i.type === 'list' ? (values.length && i.of !== 'size' ? 'toggles' : 'list') : i.type === 'choice' || i.type === 'boolean' ? 'chips' : 'text';
      const min = typeof i.min === 'number' ? i.min : null;
      const max = typeof i.max === 'number' ? i.max : null;
      const range = min !== null && max !== null ? pickText(min) + '–' + pickText(max) : min !== null ? '≥ ' + pickText(min) : max !== null ? '≤ ' + pickText(max) : '';
      const inBrackets = (summary.match(/\(([^)]*)\)/) || [null, ''])[1];
      const hint = said(i.hint) || cap(summary.split(/[:;(,]/)[0].trim().split(/\s+/).slice(0, 8).join(' ').replace(/[,.]$/, ''));
      // the placeholder: the declared example, else what the sentence gives
      let placeholder = said(i.example);
      if (placeholder === 'WxH') placeholder = 'W×H';
      if (!placeholder && (control === 'brief' || control === 'text')) placeholder = hint;
      else if (!placeholder && control === 'number') placeholder = (inBrackets.match(/\d+(?:\.\d+)?/) || [''])[0];
      else if (!placeholder && control === 'size') placeholder = (summary.match(/\d+x\d+/) || ['W×H'])[0];
      else if (!placeholder && control === 'list') placeholder = ((i.of === 'size' ? summary.match(/\d+x\d+(?:,\s*\d+x\d+)+/) : summary.match(/[a-z][a-z-]*(?:,[a-z][a-z-]*)+/)) || [''])[0].split(',').map((x) => x.trim()).join(', ');
      const picks = (Array.isArray(i.picks) ? i.picks : []).filter((p) => p && typeof p === 'object' && typeof p.value === 'string').map((p) => {
        const square = /^(\d+)x\1$/.exec(p.value);
        return { value: p.value, text: square ? square[1] : /^-?\d+(\.\d+)?$/.test(p.value) ? pickText(Number(p.value)) : p.value, word: said(p.word) };
      });
      const chips = control === 'chips' ? (i.type === 'boolean' ? ['yes', 'no'] : values) : control === 'toggles' ? values : [];
      const unit = typeof i.unit === 'string' ? i.unit : i.type === 'size' || (i.type === 'list' && i.of === 'size') ? 'px' : '';
      const more = control !== 'chat' && (i.tier === 'more' || (i.tier !== 'main' && Boolean(i.optional)));
      return {
        f: { name: i.name, control, label: said(i.label) || cap(i.name.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_]+/g, ' ')), unit, range, min, max, placeholder, required: !i.optional && control !== 'chat', optional: Boolean(i.optional), values: chips, picks, hint, long: summary, group: groupOf(i), more },
        at,
      };
    });
    const ordered = all.sort((a, b) => Number(a.f.optional) - Number(b.f.optional) || a.at - b.at).map((x) => x.f);
    const groups = SHEET_GROUPS.map(([id, label]) => ({ id, label, fields: ordered.filter((f) => f.group === id && !f.more && f.control !== 'chat'), chat: ordered.filter((f) => f.group === id && f.control === 'chat') }))
      .filter((g) => g.fields.length || g.chat.length);
    return { groups, more: ordered.filter((f) => f.more) };
  }
  /** A way's readiness as one dot: every service it uses ready, one missing, else not checked; each service with its state. */
  function wayReady(uses) {
    const xs = (Array.isArray(uses) ? uses : []).filter((u) => u && typeof u === 'object' && typeof u.name === 'string');
    const services = xs.map((u) => {
      const state = u.state === 'ready' ? 'ready' : u.state === 'missing' ? 'missing' : 'unchecked';
      return { name: u.name, state, long: serviceWords({ ...u, state }).long };
    });
    const state = services.some((s) => s.state === 'missing') ? 'missing' : services.every((s) => s.state === 'ready') ? 'ready' : 'unchecked';
    return { state, services };
  }
  /**
   * Where a new run goes in the game, as the sheet's cost line says it: "replaces" and the file's name where a file is
   * there now (approved, it is replaced), else "goes to" and its name; several as a count; the paths in the tip. Null
   * where it has no path yet (a new thing: the agent gives one).
   */
  function goesWords(goes) {
    const xs = (Array.isArray(goes) ? goes : []).filter((g) => g && typeof g === 'object' && typeof g.path === 'string' && g.path);
    if (!xs.length) return null;
    const replaces = xs.some((g) => g.replaces === true);
    const base = (p) => p.split('/').pop() || p;
    const words = (replaces ? 'replaces ' : 'goes to ') + (xs.length === 1 ? base(xs[0].path) : xs.length + ' files');
    const long = 'Approved, it ' + xs.map((g) => (g.replaces === true ? 'replaces ' : 'goes to ') + g.path).join('; ') + ' in the game';
    return { words, long, replaces };
  }

  /** A figure as a price says it: whole numbers as they are, others to two places; money with its sign. */
  const num = (n) => (Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2))));
  const usdOf = (n) => '$' + n.toFixed(2);
  /** The lacks a step of a price can say in place of a figure, the one that weighs most first. */
  const PRICE_LACKS = ['needs-key', 'not-ready', 'unchecked'];
  /**
   * One provider's figure: what a step of it lacks by the facts it was priced by ("needs key"), else its steps summed in
   * their units (a range where a step has a best case), money beside where each has it; "not known" where a step's is not.
   */
  function figureOf(steps) {
    const lack = PRICE_LACKS.map((l) => steps.find((s) => s.lack === l)).find(Boolean);
    if (lack) return { figure: lack.label, number: false };
    if (steps.every((s) => s.label === 'Codex plan')) return { figure: 'Codex plan', number: false, free: true };
    if (steps.some((s) => !s.known || typeof s.amount !== 'number')) return { figure: 'not known', number: false };
    const parts = [];
    for (const units of ['credits', 'usd']) {
      const us = steps.filter((s) => s.units === units);
      if (!us.length) continue;
      const most = us.reduce((n, s) => n + s.amount, 0);
      const least = us.reduce((n, s) => n + (typeof s.best === 'number' ? s.best : s.amount), 0);
      if (units === 'usd') parts.push(least < most ? usdOf(least) + '–' + usdOf(most) : usdOf(most));
      else parts.push((least < most ? num(least) + '–' : '') + num(most) + ' credits' + (us.every((s) => typeof s.usd === 'number') ? ' · ' + usdOf(us.reduce((n, s) => n + s.usd, 0)) : ''));
    }
    return parts.length ? { figure: parts.join(' + '), number: true } : { figure: 'not known', number: false };
  }
  /**
   * What a run request can cost, by its price (each paid step's figure by the readiness facts kept when it was saved; no
   * balance is read on a page): one figure per provider in its units, money beside where every step has it; in place of
   * a figure what a step lacks ("needs key") or "not known"; the provider named where there are several or the figure is
   * no number ("openai not known"); "Codex plan" spends no money. Each step's line, and when its facts were looked up,
   * for the tip. The paid mark alone (no words) where no facts were kept; "free" where no step can spend; null for a
   * request with no price (a re-roll, one saved before requests were priced).
   */
  function priceLine(price, now) {
    const steps = price && typeof price === 'object' && Array.isArray(price.steps) ? price.steps.filter((s) => s && typeof s.step === 'string' && typeof s.label === 'string') : null;
    if (!steps) return null;
    // no facts kept: what it can spend is not looked up, so it is said as what may spend: the mark, "not checked" in its tip
    if (price.at === null) return { paid: true, known: false, words: '', long: 'Cost not checked · Balance not read' };
    const by = typeof price.at === 'string' ? '\nService status from ' + when(price.at, now) : '';
    if (!steps.length) return { paid: false, known: true, words: 'free', long: 'No charge' + by + '\nBalance not read' };
    const groups = [];
    for (const s of steps) {
      const key = typeof s.provider === 'string' ? s.provider : '';
      const g = groups.find((x) => x.key === key);
      if (g) g.steps.push(s);
      else groups.push({ key, steps: [s] });
    }
    const figures = groups.map((g) => ({ key: g.key, ...figureOf(g.steps) }));
    const many = figures.length > 1;
    const lines = steps.map((s) => {
      const provider = s.provider === 'codex' && s.label === 'Codex plan' ? ''
        : cap(s.provider).replace(/^Openai\b/, 'OpenAI').replace(/^Elevenlabs\b/, 'ElevenLabs');
      const step = cap(s.step) + (provider ? ' · ' + provider : '');
      return step + '\t' + s.label + (s.calls > 1 ? ' · ' + s.calls + ' calls' : '');
    });
    // a provider by its name alone ("openai (or codex when…)" is "openai"; its phrase stays in the tip)
    const named = (f) => ((many || !f.number) && !f.free && f.key ? f.key.split(' (')[0] + ' ' : '') + f.figure;
    return {
      paid: figures.some((f) => !f.free),
      known: figures.every((f) => f.number || f.free),
      words: figures.map(named).join(' + '),
      long: 'Estimate by step\n' + lines.join('\n') + by + '\nBalance not read',
    };
  }
  /** A request's saved estimate, with its services named even when there is only one. */
  function receiptCost(price, now) {
    const line = priceLine(price, now);
    if (!line || price.at === null) return { state: 'unpriced', text: 'Cost unknown', paid: true };
    if (!line.paid) return price.steps.length ? { state: 'own-tool', text: 'Agent’s own tool · No charge' }
      : { state: 'free', text: 'Free' };
    const parts = [];
    for (const provider of new Set(price.steps.map((s) => s.provider))) {
      const group = figureOf(price.steps.filter((s) => s.provider === provider));
      if (group.free) continue;
      const name = provider === 'openai (or codex when no OpenAI key is usable)' ? 'OpenAI or Codex'
        : provider === 'openai' ? 'OpenAI' : provider === 'elevenlabs' ? 'ElevenLabs' : cap(provider);
      const amount = group.number ? 'Est. ' + group.figure.replace(/ credits · (\$[\d.,]+)/, ' credits (≈ $1)')
        : group.figure === 'not known' ? 'Cost unknown' : group.figure;
      parts.push((name ? name + ' · ' : '') + amount);
    }
    return { state: 'can-spend', paid: true, text: parts.join(' + '), long: line.long };
  }
  /**
   * A service step's job at the provider (its newest attempt's), as its row says it: a state, a tone, a mark, at most
   * three words, and the long form for its tip. Unclear first (a create whose answer was lost, unless a worker holds the
   * run and its step runs: then the answer is still on its way): the agent attaches its job or sends it again. Running
   * there (the step runs and a worker holds the run: `held`); kept until a date (its result can still be collected);
   * expired. A step left started by a worker that is gone, with a job, waits on the agent too. Null where there is
   * nothing to tell (no job, or one not kept).
   */
  function jobWords(job, state, now, held) {
    if (!job || typeof job !== 'object') return null;
    const id = typeof job.job === 'string' && job.job ? job.job : null;
    const heard = typeof job.lastAnswered === 'string' && job.lastAnswered ? ' · last answered ' + when(job.lastAnswered, now) : '';
    const started = state === 'started' || state === 'calling';
    if (job.lost === true && !(started && held)) return { state: 'unclear', tone: 'bad', icon: 'alert', words: 'needs agent', long: 'A ' + (job.stage || 'create') + ' call went out and its answer was never logged: it may have made a job, and been paid. Your agent attaches that job or sends it again' + heard };
    if (started && held) return { state: 'running', tone: 'agent', icon: 'clock', words: 'at provider', long: (id ? 'Job ' + id + ' runs at the provider' : 'Sent to the provider: no job answered yet') + heard };
    if (started && id) return { state: 'waiting', tone: 'agent', icon: 'agent', words: 'needs agent', long: 'Job ' + id + ' is at the provider and no worker follows it: your agent picks it up' + heard };
    const kept = Date.parse(job.keptUntil || '');
    if (!id || !Number.isFinite(kept)) return null;
    const at = new Date(kept);
    const full = at.getDate() + ' ' + MONTHS[at.getMonth()] + ' ' + at.getFullYear() + ' ' + two(at.getHours()) + ':' + two(at.getMinutes());
    if (kept <= now) return { state: 'expired', tone: 'not', icon: 'x', words: 'expired', long: 'The provider kept job ' + id + '\'s result until ' + full + ': gone now' + heard };
    const day = when(job.keptUntil, now);
    return { state: 'kept', tone: 'done', icon: 'history', words: 'kept to ' + (day.startsWith('today ') ? day.slice(6) : day), long: 'The provider keeps job ' + id + '\'s result until ' + full + heard };
  }

  // ------------------------------------------------------------------------------------------ a decision in the dock
  /**
   * The review a run's dock answers in place: the pick or approval that waits on the owner, else one the owner answered
   * that the agent has not folded yet; null for none.
   */
  function reviewOf(dock) {
    if (!dock) return null;
    const r = dock.reviews || { pick: null, approval: null };
    if (r.pick || r.approval) return r.pick || r.approval;
    const sent = (dock.waits || []).find((w) => w.what === 'answered' && w.review);
    return sent ? sent.review : null;
  }
  /**
   * Whether a decision is kept on its own page: a 3D model (its wait's mesh, a take or result with a model), a bake-off's
   * blind result, a clip, a result that is no picture.
   */
  function keptOnPage(kind, data, wait) {
    if (wait && wait.mesh) return true;
    if (!data) return false;
    if (data.state === 'blind') return true;
    if (kind === 'pick') return (data.cards || []).some((c) => Boolean(c.model));
    return Boolean(data.clip || data.model || data.notPicture || !data.sprite || !data.sprite.src);
  }
  /** Whether a lane's wait on the owner is kept on its own page, from what the river has: a take of it that is a mesh. */
  const laneOnPage = (lane) => Boolean(lane && lane.standing && lane.standing.who === 'owner' && lane.standing.review && lane.cells.some((c) => c && c.takes.some((t) => t.mesh)));
  /**
   * A run's decision as its dock offers it: the review (`id`: the one that waits first, unless one is named; `kind` pick
   * or approval, its `data` when the page read it), its state (wait, sent, done, ended, blind), where it is decided
   * (`place`: in the dock, or on its own page), the steps whose panel shows it and the one the dock opens on (`home`), a failed check, what the owner chose when it is recorded
   * (`chosen`: a take's key, or approved / set-aside), the actions in order (`redo` the fork at the step that made the
   * result, `approve`, `aside`, `page` the full page, `pick`), the status it says (null: the run's own) and the Approve
   * words. `sent`: what the owner sent from the page for it and the page has not read back yet (a take's key, approved or
   * set-aside): it is recorded. Null where the run waits on no decision of the owner's.
   */
  function decisionOf(dock, review, sent, id = reviewOf(dock)) {
    if (!id) return null;
    const wait = (dock.waits || []).find((w) => w.review === id) || null;
    const kind = id.indexOf('take-') === 0 ? 'pick' : 'approval';
    const data = review && review.id === id ? review : null;
    const said = sent && (!data || data.state === 'wait') ? sent : null;
    const open = Boolean(id === dock.reviews.pick || id === dock.reviews.approval || (wait && wait.what === 'approval')) && !said;
    const state = said ? 'sent' : data ? data.state : open ? 'wait' : 'sent';
    const steps = dock.steps || [];
    const last = steps.length ? steps[steps.length - 1].id : null;
    const failedOn = kind === 'approval' && wait && wait.failed && typeof wait.failed === 'object' ? wait.failed : null;
    const failed = kind === 'approval' && Boolean(failedOn || (data && (data.failed || (data.checks || []).some((c) => !c.pass))));
    const pickStep = kind === 'pick' ? (wait && wait.step) || id.slice(('take-' + dock.run + '-').length) : null;
    const at = kind === 'pick' ? [pickStep] : [last, failedOn ? failedOn.check : null].filter((x, i, all) => x && all.indexOf(x) === i);
    const place = keptOnPage(kind, data, wait) ? 'page' : 'dock';
    // the step that made the result: a fork there makes it again, where the store would take one
    const made = kind === 'approval' && wait && wait.result && dock.resultSteps ? dock.resultSteps[wait.result] || null : null;
    const madeStep = made ? steps.find((s) => s.id === made) || null : null;
    const redo = failed && madeStep && madeStep.can && madeStep.can.fork ? { step: madeStep.id, stage: stageName(madeStep.stage, dock.stageTitles) } : null;
    let chosen = said;
    if (!said && (state === 'sent' || state === 'done')) chosen = kind === 'pick' ? (((data && data.cards) || []).find((c) => c.picked) || { key: null }).key : data ? data.verdict : null;
    let actions = [];
    // The bench handles approval of clips and models too. Picks needing a dedicated review open it.
    if (open && state === 'wait' && (place === 'dock' || kind === 'approval')) actions = kind === 'pick' ? ['pick'] : failed ? [...(redo ? ['redo'] : []), 'approve', 'aside', 'page'] : ['approve', 'aside', 'page'];
    else if (open && state === 'wait') actions = ['page'];
    const status = state === 'sent'
      ? { mark: 'agent', tone: 'info', words: 'Recorded · your agent', long: (kind === 'pick' ? 'Your pick is recorded' : chosen === 'set-aside' ? 'You set it aside' : 'Your approval is recorded') + ': your agent goes on from it' }
      : open && state === 'wait' && failed ? { mark: 'stuck', tone: 'rej', words: 'Check failed', long: 'A check failed: only you can approve it' } : null;
    return { id, kind, wait, data, open, state, place, at, home: kind === 'pick' ? pickStep : last, failed, failedOn, redo, chosen, actions, status, approve: failed ? 'Approve anyway' : 'Approve' };
  }

  // ------------------------------------------------------------------------------------------ the recipes shelf
  /**
   * The shelf's order: the recipes used in this game first (the newest run first), then by fewest stages, then by title.
   * `here.last`: a recipe's newest run here (null: never run here).
   */
  function shelfOrder(recipes) {
    const last = (r) => (r.here && typeof r.here.last === 'string' ? r.here.last : '');
    const n = (r) => (Array.isArray(r.stages) ? r.stages.length : 0);
    const title = (r) => String(typeof r.title === 'string' ? r.title : r.id).toLowerCase();
    return recipes.slice().sort((a, b) => (Boolean(last(a)) !== Boolean(last(b)) ? (last(a) ? -1 : 1) : last(a) !== last(b) ? (last(a) < last(b) ? 1 : -1) : n(a) !== n(b) ? n(a) - n(b) : title(a) < title(b) ? -1 : title(a) > title(b) ? 1 : 0));
  }
  /**
   * Who does a step here, as a word, a glyph and a tone: `you` (a pick), `check`, the recipe a step uses, the provider
   * (with the paid mark) where the way taken can spend, `agent`, else `PixelRiver`; a step with several ways whose way here
   * is not known, and a painting whose readiness was not looked up, is "not checked".
   */
  function doerOf(step) {
    const ways = Array.isArray(step.ways) ? step.ways : [];
    if (step.kind === 'choose') return { word: 'you', icon: 'person', tone: 'you', paid: false };
    if (step.kind === 'check') return { word: 'check', icon: 'check-circle', tone: 'check', paid: false };
    if (step.use) return { word: step.use.title || cap(step.use.recipe), icon: 'copy', tone: 'recipe', paid: Boolean(step.paid) };
    const way = ways.length ? ways.find((w) => w.here) || null : step;
    if (!way) return { word: 'not checked', icon: 'circle', tone: 'none', paid: Boolean(step.paid) };
    // a painting whose readiness was never looked up: Codex (free) or OpenAI (paid) is not known
    if ((way.service === 'openai' || way.service === 'codex') && way.ready === null) return { word: 'not checked', icon: 'circle', tone: 'none', paid: Boolean(way.paid) };
    if ((way.paid || (way === step && step.paid)) && way.name) return { word: way.name, icon: 'bolt', tone: 'paid', paid: true };
    if (way.kind === 'agent') return { word: 'agent', icon: 'agent', tone: 'agent', paid: false };
    return { word: 'PixelRiver', icon: 'wand', tone: 'pr', paid: Boolean(way.paid) };
  }
  /**
   * A stage on a card: its first step's doer (stageWho), how many ways that step has, whether every step is optional or
   * none runs in the ways taken here (`off`), whether it can spend, whether a way taken here (or any, when not known) is a
   * candidate, and the glyphs of its other steps' doers (one each, not the first's).
   */
  function stageWho(stage) {
    const all = Array.isArray(stage.steps) ? stage.steps : [];
    const on = all.filter((s) => !s.off);
    const steps = on.length ? on : all;
    const first = steps[0] || { kind: null, ways: [] };
    const d = doerOf(first);
    const seen = new Set([d.icon]);
    const others = [];
    for (const s of steps.slice(1)) {
      const o = doerOf(s);
      if (seen.has(o.icon)) continue;
      seen.add(o.icon);
      others.push({ icon: o.icon, word: o.word });
    }
    return {
      ...d, others: others.slice(0, 3),
      ways: Array.isArray(first.ways) ? first.ways.length : 0,
      optional: all.length > 0 && all.every((s) => s.optional), off: all.length > 0 && !on.length,
      paid: steps.some((s) => s.paid || (s.use && s.use.steps.some((x) => x.paid))),
      candidate: steps.some((s) => s.candidate),
    };
  }
  /** The stages of the shipped recipes in at most eight words, by recipe and stage (the 3D recipes share theirs). */
  const STAGE_TIPS = {
    sprite: { takes: 'Paints three takes, or draws one', pick: 'You pick one take', clean: 'Cleans the pick to game size', check: 'Measures size, alpha, colours', 'in the game': 'Shows it on a game capture', sizes: 'Exact larger sizes, when asked' },
    'animated-sprite': { master: 'Runs the Sprite recipe first', takes: 'Draws the poses', pick: 'You pick one take', frames: 'Cuts, cleans and packs the frames', check: 'Frame count, size, drift', 'in the game': 'Shows every frame on a capture' },
    '3d': { concept: 'Paints three concept pictures', pick: 'You pick; one-subject check', views: 'Side and back: preset views only', model: 'Makes the 3D model', fit: 'Scales to height, grounds it', check: 'Height, ground, face budget', rig: 'Adds a skeleton', clips: 'Animates it by role', finish: 'Shrinks its textures', states: 'Drafts its animation states', look: 'Plays the clips; draws four sides' },
  };
  /** A stage's tip: the table's words for a shipped recipe's stage, else its steps' names (at most three, before a colon), else its name. */
  function stageTip(recipe, stage, titles) {
    const table = STAGE_TIPS[recipe === 'object-3d' || recipe === 'character-3d' || recipe === 'animal-3d' ? '3d' : recipe];
    const said = table && Object.hasOwn(table, stage.stage) ? table[stage.stage] : null;
    if (said) return said;
    const names = (Array.isArray(stage.steps) ? stage.steps : []).map((s) => titleHead(s.title, s.id)).filter(Boolean);
    return names.slice(0, 3).join(' · ') || stageName(stage.stage, titles);
  }
  /** The presets of the shipped recipes in at most eight words, by recipe and name (the 3D recipes share theirs). */
  const PRESET_TIPS = {
    sprite: { default: 'Image model paints three takes', drawn: 'Your agent draws it in code' },
    'animated-sprite': { default: 'Image model paints the poses in a row', drawn: 'Your agent draws it in code', gif: 'Image model animates a GIF' },
    '3d': { default: 'First ready: Meshy, Tripo, Blender', blender: 'Your agent builds it in Blender', meshy: 'Meshy models, rigs, animates', tripo: 'Tripo models, rigs, animates', views: 'Side and back views first' },
  };
  /** A preset's tip: the table's words, else its summary up to the first colon or semicolon when that is at most eight words, else its name; with what it costs. */
  function presetTip(recipe, preset) {
    const table = PRESET_TIPS[recipe === 'object-3d' || recipe === 'character-3d' || recipe === 'animal-3d' ? '3d' : recipe];
    const head = typeof preset.summary === 'string' ? preset.summary.split(/[:;]/)[0].trim() : '';
    const said = table && Object.hasOwn(table, preset.name) ? table[preset.name] : head && head.split(/\s+/).length <= 8 ? cap(head) : cap(preset.name);
    return said + (preset.paid === true ? ' · paid service' : ' · free');
  }
  /** What a recipe makes, in at most six words: the shipped recipes' own, else what its `makes` says before a colon, else its kind. */
  const MAKES_WORDS = { sprite: '2D pixel sprite · PNG', 'animated-sprite': 'Sprite clip · sheet + frame data', 'object-3d': '3D prop · GLB, real height', 'character-3d': 'Rigged 3D character · GLB + clips', 'animal-3d': 'Rigged 3D animal · GLB + clips' };
  const KIND_MAKES = { image: 'Picture', mesh: '3D model', audio: 'Sound', json: 'Data' };
  function makesWords(recipe) {
    if (Object.hasOwn(MAKES_WORDS, recipe.id)) return MAKES_WORDS[recipe.id];
    const m = recipe.makes && typeof recipe.makes === 'object' ? recipe.makes : {};
    const head = typeof m.what === 'string' ? m.what.split(/[:,;]/)[0].trim() : '';
    return head && head.split(/\s+/).length <= 6 ? cap(head) : KIND_MAKES[m.kind] || 'A file';
  }
  /** A service's state: ready, what it lacks (a key, else a setup), or not checked; and its tip in at most eight words with the setup command. */
  function serviceWords(u) {
    const need = u.state === 'ready' ? 'ready' : u.state === 'missing' ? (u.fix && u.fix.indexOf('keys add') >= 0 ? 'no key yet' : 'not set up') : 'not checked';
    return { need, long: u.name + ' · ' + (u.paid ? 'paid service' : 'free') + ' · ' + need + (u.fix ? ' · ' + u.fix : '') };
  }
  /** A way's readiness in one or two words: ready, needs key, not set up, not checked. */
  const wayNeed = (w) => (w.ready === true ? 'ready' : w.ready === false ? (w.fix && w.fix.indexOf('keys add') >= 0 ? 'needs key' : 'not set up') : 'not checked');
  /**
   * The links of what a recipe made in this game: its things (to the Library filtered by it: "1 in game" where every
   * thing is in the game, else "2 things"), what waits on the owner (to its runs that wait), the newest open request
   * for a new run of it; none when it was never run or asked for here.
   */
  function hereLinks(id, here) {
    const out = [];
    const q = encodeURIComponent(id);
    if (here.things > 0) out.push({ kind: 'things', words: here.inGame === here.things ? here.inGame + ' in game' : here.things + (here.things === 1 ? ' thing' : ' things'), href: '#/workshop?recipe=' + q, long: 'Open the things it made' });
    if (here.yours > 0) out.push({ kind: 'yours', words: here.yours + ' your turn', href: '#/workshop/runs?recipe=' + q + '&show=yours', long: 'Open its runs that wait for you' });
    if (here.asked.length) out.push({ kind: 'asked', words: here.asked.length + ' asked', href: '#/workshop/request/' + here.asked[0], long: 'Open the newest request for it' });
    return out;
  }
  /** A step's line in a stage's detail: its title after a colon, else a few words by its step type, else nothing. */
  const STEP_LINES = {
    image: 'paints from the brief', 'image.subject': 'one subject, whole', 'model.mark': 'your height · on the ground', 'model.check': 'height · ground · faces',
    'model.optimize': 'smaller textures, same shape', 'model.pack': 'clips in one file', 'model.states': 'states from the clips', 'anim.check': 'states against the clips',
    'rig.check': 'plays every clip', 'model.shot': 'four sides to review', 'sprite.clean': 'to game size and palette', 'sprite.check': 'size, alpha, colours',
    'sprite.place': 'on a game capture', 'sprite.scale': 'exact larger size', 'sprite.frames': 'cut, clean, pack',
  };
  function stepLine(step) {
    const t = String(step.title || '');
    const at = t.indexOf(':');
    if (at >= 0 && t.slice(at + 1).trim()) return t.slice(at + 1).trim();
    return (step.type && STEP_LINES[step.type]) || '';
  }
  /** An option's value as a chip says it: an input of the run is "your <input>", else the value in short. */
  const optionValue = (v) => (typeof v === 'string' && v.indexOf('$input.') === 0 ? 'your ' + splitWords(v.slice(7)) : v === null || v === undefined ? '—' : valueWords(v));

  return {
    shelfOrder, presetOrder, doerOf, stageWho, STAGE_TIPS, stageTip, PRESET_TIPS, presetTip, makesWords, serviceWords, wayNeed, hereLinks, stepLine, optionValue,
    reviewOf, keptOnPage, laneOnPage, decisionOf,
    tileOf, kindGlyph, takeKind, PICKS_BY, isCandidate, candidateWords, crossLine, priceLine, receiptCost, jobWords, presetFirst,
    STAND, WAIT_WORDS, REQUEST_WORDS, KIND_WORDS, askedWords, stepAsks, redoStart, picksWaiting, remakeFrom, planStages, costWords, spendWords, WHO, byWords, MAX_TAKES,
    RULE_WORDS, APPROVAL_CHOICES, ruleWords, approvalFields,
    RULE_DOES, ruleChosen, RULE_SEND_WHY, ruleSend,
    standWords, waitWords, requestWords, REFUSAL_WORDS, codeWords, dur, cap, stageName, MEASURE_WORDS, measureWords, FAIL_WORDS, failMeasureWords, limitWords, measuresFrom, OPTION_WORDS, optionWords, titleHead, failWords, continueFields, tipAction, takeBackWords, elapsedWords, when, measuredWords, sizeWords, sizeFull, valueWords, clipWords, withUnit, railLabel, changeChip, rowChips, checkWords, checkRows, failLine, measureValue, runTag, resultFace, placedCrop,
    riverModel, forkSlots, gutterTree, padOf, dropX, unitsOf, captionOf, repeatedCaptions, MARK_W, fitColumns, linePath, endKey, streamLines, litKeys, miniModel, miniLanes, MINI_LANES,
    REQUEST_PILL, requestPill, requestWho, briefAsk,
    costMark, wayCost, COST_WORDS, askedToast, runAsks, listText, sheetFields, wayReady, goesWords,
  };
};
