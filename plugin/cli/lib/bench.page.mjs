// The bench (benchView): one thing of the Workshop on a whole screen, built as the Play window is. A top bar (the game,
// what the thing waits on, its run, the decision that waits), the recipe's stages across the strip row with the art
// viewer's controls at its end, what the chosen stage made large on the stage, and a panel at the right with the notes,
// the run's details and the thing's runs (./bench-panel.page.mjs). Its logic (benchLogic) is tested in Node. It ships
// into the Home page as source text beside ./workshop.page.mjs, which opens it at `#/workshop/bench/<thing>[/run/<run>]`;
// bench.page.d.mts declares its types, ./bench-style.mts its styles. Every text goes in with textContent.

/**
 * What the bench works out from the Workshop's data, with no page: the run it opens on, each stage of that run as a chip
 * of the strip (its mark, its title, the requests on it), the stage it shows first, where a kept stage's takes are, the
 * decision that waits, and the fields a note is sent with.
 */
export const benchLogic = function benchLogic(L) {
  'use strict';
  const NOW = ['calling', 'started', 'agent'];
  /** A cell's mark on the strip: done, now, not yet, failed, the owner's pick, skipped. */
  function cellMark(cell) {
    if (!cell) return 'not';
    if (cell.madeIn) return 'done';
    if (cell.state === 'skipped') return 'skip';
    if (cell.state === 'done') return 'done';
    if (cell.state === 'failed' || cell.state === 'unclear') return 'fail';
    if (cell.state === 'pick') return 'you';
    if (NOW.indexOf(cell.state) >= 0) return 'now';
    return 'not';
  }
  /**
   * The mark of the strip's Result: the owner's approval waits, it is approved or in the game, set aside or cancelled, a
   * run that stopped at a step (it makes no result: never done), stuck, not yet.
   */
  function resultMark(lane) {
    const s = lane ? lane.standing : null;
    if (!s) return 'not';
    if (s.who === 'owner') return s.what === 'unclear' ? 'fail' : 'you';
    if (s.state === 'in the game' || s.state === 'approved' || s.state === 'replaced') return 'done';
    if (s.state === 'set aside' || s.state === 'cancelled' || s.state === 'finished') return 'skip';
    if (s.state === 'stuck' || s.state === 'damaged') return 'fail';
    return 'not';
  }
  const laneOf = (T, run) => (T && run ? T.lanes.find((l) => l.run === run) || null : null);
  /** What a file brought into a run stands for at a stage (the stage whose output it is in place of), or null. */
  const broughtAt = (lane, stage) => (lane && lane.entry && lane.entry.brought ? lane.entry.brought.find((b) => b.stage === stage) || null : null);
  /** A step a run stopped at (`--stop-at`): its stage holds it. */
  const stoppedAt = (lane, cell) => Boolean(lane && lane.stopAt && cell && cell.steps.indexOf(lane.stopAt) >= 0);
  /**
   * A stage of a run on the strip, from the run's records: its state, the mark it is drawn with and its words.
   * - not part of this run: before where it started (nothing brought for it) or after where it stopped;
   * - brought: what a file brought in at the start stands for (`brought`, its picture);
   * - skipped by the owner or by the agent on its own; done (and `stop` where the run stopped); failed; at work;
   * - a pick that waits: the owner's turn, or the agent's where the rule says the agent picks (`picksBy`), as the bar says.
   */
  function chipState(lane, cell, picksBy) {
    const st = (state, mark, words, extra) => ({ state, mark, words, brought: null, stop: false, skipBy: null, ...(extra || {}) });
    if (!lane || !cell) return st('not', 'not', 'not yet');
    if (cell.state === 'skipped' && !cell.madeIn) {
      if (cell.skipped === 'owner') return st('skip', 'skip', 'skipped by you', { skipBy: 'owner' });
      if (cell.skipped === 'agent') return st('skip', 'skip', 'skipped by the agent', { skipBy: 'agent' });
      const b = cell.skipped === 'entry' ? broughtAt(lane, cell.stage) : null;
      if (b) return st('brought', 'done', 'brought', { brought: b });
      if (cell.skipped === 'entry' || cell.skipped === 'stop-at') return st('out', 'skip', 'not in this run');
      if (cell.skipped === 'sealed') return st('out', 'skip', 'not run');
      return st('skip', 'skip', 'skipped');
    }
    const m = cellMark(cell);
    if (m === 'done') return st('done', 'done', stoppedAt(lane, cell) ? 'done, stopped here' : cell.madeIn ? 'done, kept' : 'done', { stop: stoppedAt(lane, cell) });
    if (m === 'you') return picksBy === 'agent' || picksBy === 'stand-in' ? st('agent', 'now', 'your agent picks') : st('you', 'you', 'your turn');
    return st(m, m, ({ now: 'at work', fail: 'failed', not: 'not yet', skip: 'skipped' })[m] || m);
  }
  /** The strip's Result from where the run stands: no result for a run that stopped at a step, set aside, stopped early. */
  function resultState(lane) {
    const s = lane ? lane.standing : null;
    const m = resultMark(lane);
    const st = (state, words) => ({ state, mark: m, words, brought: null, stop: false, skipBy: null });
    if (!s) return st('not', 'not yet');
    if (s.state === 'finished') return st('out', lane.stopAt ? 'none: stopped early' : 'none');
    if (s.state === 'set aside' && m !== 'you') return st('aside', 'set aside');
    if (s.state === 'cancelled') return st('out', 'stopped early');
    return st(m, ({ done: 'done', you: 'your turn', fail: 'failed', not: 'not yet', skip: 'not made' })[m] || m);
  }
  /** The run the bench opens a thing on: its newest run that waits on the owner, else its newest run; null for none. */
  function openRun(T) {
    const lanes = T && T.lanes ? T.lanes.slice().sort((a, b) => b.n - a.n) : [];
    if (!lanes.length) return null;
    const yours = lanes.find((l) => l.standing && l.standing.who === 'owner');
    return (yours || lanes[0]).run;
  }
  /** The stage the result comes from: the one the game loads, else the last whose cells are not pictures placed on a ground. */
  function resultCol(T) {
    const loads = T.lines ? T.lines.find((l) => l.kind === 'loads' && l.state === 'made') : null;
    const at = loads ? T.stages.findIndex((s) => s.word === loads.from.stage) : -1;
    if (at >= 0) return at;
    for (let c = T.stages.length - 1; c >= 0; c--) if (!T.lanes.some((l) => l.cells[c] && l.cells[c].evidence)) return c;
    return T.stages.length - 1;
  }
  /** The column whose stage places the thing in the game (a picture of the game with it on), or -1. */
  const gameCol = (T) => T.stages.findIndex((s) => /\bgame\b/i.test(s.word));
  /** Where a stage's takes are: its own cell, else (kept from another run) that run's cell, followed back. */
  function madeCell(T, lane, col) {
    let cell = lane ? lane.cells[col] || null : null;
    let from = lane;
    for (let i = 0; cell && cell.madeIn && i < 32; i++) {
      const back = laneOf(T, cell.madeIn);
      const there = back ? back.cells[col] || null : null;
      if (!there) break;
      cell = there;
      from = back;
    }
    return { cell, lane: from };
  }
  /**
   * The stage a request is about: a note written on the Result is the Result's (`result`); else the stage of its step,
   * else its own stage word; null where neither is the thing's.
   */
  function stageOfRequest(T, q) {
    if (q.stage === 'result') return 'result';
    const i = q.step ? T.stages.findIndex((s) => s.steps.indexOf(q.step) >= 0) : -1;
    if (i >= 0) return T.stages[i].word;
    return q.stage && T.stages.some((s) => s.word === q.stage) ? q.stage : null;
  }
  /** How many requests (notes, more takes, redos) are on each stage of a run (the Result's under `result`), not counting those taken back. */
  function noteCounts(T, run, asked) {
    const out = {};
    for (const q of asked || []) {
      if (!run || q.parentRun !== run || q.state === 'withdrawn') continue;
      const s = stageOfRequest(T, q);
      if (s) out[s] = (out[s] || 0) + 1;
    }
    return out;
  }
  /**
   * The strip of a run: each stage of it in order (its id, column, title, state, mark, words, how many requests are on
   * it; a stage its recipe has no step of is left out), then Result. One rule for every chip: chipState, resultState.
   */
  function strip(T, lane, asked, picksBy) {
    const counts = noteCounts(T, lane ? lane.run : null, asked);
    const chips = [];
    T.stages.forEach((s, i) => {
      const cell = lane ? lane.cells[i] || null : null;
      if (lane && !cell) return;
      chips.push({ id: s.word, col: i, title: L.stageName(s.word, T.stageTitles), notes: counts[s.word] || 0, ...chipState(lane, cell, picksBy) });
    });
    chips.push({ id: 'result', col: resultOn(T, lane).col, title: 'Result', notes: counts.result || 0, ...resultState(lane) });
    return chips;
  }
  /**
   * The stage the bench shows first: where the owner's pick waits, the Result where their approval waits, else the stage
   * at work now, else one that failed, else for a run stopped early the last stage it made, else the Result.
   */
  function firstStage(T, lane) {
    if (!lane) return 'result';
    const marks = lane.cells.map(cellMark);
    const s = lane.standing;
    const pick = marks.indexOf('you');
    if (pick >= 0) return T.stages[pick].word;
    if (s && s.who === 'owner' && s.what === 'approval') return 'result';
    const now = marks.indexOf('now');
    if (now >= 0) return T.stages[now].word;
    const failed = marks.indexOf('fail');
    if (failed >= 0) return T.stages[failed].word;
    // a run that stopped at a step makes no result: the last stage it made
    const made = marks.lastIndexOf('done');
    if (s && s.state === 'finished' && made >= 0) return T.stages[made].word;
    return 'result';
  }
  /** The decision that waits on the owner in a run (L.decisionOf's): 'pick', 'approval' or null. */
  const waiting = (dec) => (dec && dec.open && dec.state === 'wait' ? dec.kind : null);
  /** A take's own word (`run:step.output:attempt[:index]`), as a request names a take; null for one with no output. */
  const takeWord = (t) => (t && t.output ? t.holder + ':' + t.step + '.' + t.output + ':' + t.attempt + (t.index != null ? ':' + t.index : '') : null);
  /**
   * What a note is sent with: the request's kind, the run, step and take it is on (`stage: result` for one written on the
   * Result, so it is filed and counted there), and the note kit's name, points and picture.
   */
  function noteFields(at, body) {
    const f = { action: 'workshop-request', kind: 'note', run: at.run, step: at.step, name: body.get('name') || '', items: body.get('items') || '[]' };
    if (at.take) f.take = at.take;
    if (at.take && at.spriteFrame) f.spriteFrame = String(at.spriteFrame);
    if (at.take && at.modelClip && at.modelTimeMs != null) {
      f.modelClip = at.modelClip;
      f.modelTimeMs = String(at.modelTimeMs);
    }
    if (at.take && at.modelView) {
      f.modelView = at.modelView;
      if (at.modelJoint) f.modelJoint = at.modelJoint;
    }
    if (at.result) f.stage = 'result';
    const frame = body.get('frame');
    if (frame) f.frame = frame;
    return f;
  }
  /**
   * What a note on a model is made on: the stage's target `t` with the take on show and, once the viewer gives its
   * pose (freezePose), that picture, the clip and time on show and the skeleton or weights view with its joint, so the
   * agent knows what was seen; `t` alone while the model opens or when it cannot (no pose).
   */
  function modelTarget(t, take, pose) {
    if (!pose) return t;
    return { ...t, take, pose,
      ...(take && pose.modelClip ? { modelClip: pose.modelClip, modelTimeMs: pose.modelTimeMs } : {}),
      ...(take && pose.modelView ? { modelView: pose.modelView, ...(pose.modelJoint ? { modelJoint: pose.modelJoint } : {}) } : {}) };
  }
  /** The whole number a small picture is drawn larger by to fill about `room` px (1 for one as large already). */
  const crispScale = (w, hh, room) => (w > 0 && hh > 0 && Math.max(w, hh) * 2 <= room ? Math.floor(room / Math.max(w, hh)) : 1);
  /**
   * The takes a picked stage shows (it makes none of its own): the nearest stage before it with takes, followed back
   * to the run that made them, where the pick is the take marked current; null where there is none.
   */
  function pickedFrom(T, lane, col) {
    for (let c = col - 1; c >= 0; c--) {
      const m = madeCell(T, lane, c);
      if (m.cell && m.cell.takes.length) return { col: c, cell: m.cell, lane: m.lane };
    }
    return null;
  }
  /**
   * The take a run's pick took (its pick stage's record: `key@run`, the run that made the takes; a bare key is a take of
   * the run that made the pick), as `{ key, holder }`; null where the run has no pick or it took none yet. The ring and the
   * word "picked" come from here, never from a take's `current` (a kept stage's takes are current in the run that made them).
   */
  function pickOf(lane) {
    const cell = lane ? lane.cells.find((c) => c && c.pick && c.pick.take) : null;
    if (!cell) return null;
    const [key, at] = String(cell.pick.take).split('@');
    return { key, holder: at || cell.madeIn || lane.run };
  }
  /** Whether a take is the one a run's pick took. */
  const isPicked = (p, t) => Boolean(p && t && t.key === p.key && t.holder === p.holder);
  /**
   * The picture a stage of a run read: what was brought in for the stage before it, else the take the stage before it
   * passes on (a pick's picked take; a stage's current take), followed back to the run that made it; pictures placed on
   * the game's capture are passed over. Null where none is known.
   */
  function readTake(T, lane, col) {
    const p = pickOf(lane);
    for (let c = col - 1; c >= 0; c--) {
      const cell = lane.cells[c];
      if (!cell) continue;
      const b = cell.state === 'skipped' && cell.skipped === 'entry' ? broughtAt(lane, cell.stage) : null;
      if (b) return b.src ? { src: b.src, measured: null, label: null, brought: b } : null;
      if (cell.pick) continue;
      const m = madeCell(T, lane, c);
      if (!m.cell || m.cell.evidence) continue;
      // a picture, or a model (a 3D check reads the model before it)
      const pics = m.cell.takes.filter((t) => t.src || t.model);
      const t = pics.find((x) => isPicked(p, x)) || pics.find((x) => x.current) || null;
      if (t) return { src: t.src, measured: t.measured, label: t.label || null, brought: null, art: t.art || null, ...(t.model ? { model: t.model, sourceTake: takeWord(t) } : {}), ...(t.clip ? { clip: t.clip, sourceTake: takeWord(t) } : {}) };
    }
    return null;
  }
  // the finding a check's sentence starts with (`proportion-off: about 2.8 heads tall…`)
  const LEAD = /^([a-z][a-z0-9]*(?:-[a-z0-9]+)+):\s+/;
  /** A size as the page writes it (`32×32`), from `[w, h]` or `32x32`; null for neither. */
  const sizeText = (v) => (Array.isArray(v) && v.length === 2 && v[0] > 0 && v[1] > 0 ? v[0] + '×' + v[1] : /^\d+x\d+$/.test(String(v || '')) ? String(v).replace('x', '×') : null);
  /**
   * A failed step's reason: a headline of a few words from its error's code (L.codeWords, as every page says it); a
   * line of numbers from data, never from the sentence: the art pixels the picture it read measured (`read.art`, the clean's own measure) and the size asked (the run's, else the one that measure was held to),
   * for a refusal about size, else the measures a failed check failed on (`Heads tall 2.8 · wants 3–4`); and the CLI's
   * sentence whole, the file it names at its start left out, with its code. A check's refusal whose sentence starts with
   * its finding's code (`proportion-off: …`) is headed and coded by that finding, the code left out of the sentence.
   */
  function failReason(cell, read, asked) {
    const e = cell && cell.error ? cell.error : null;
    if (!e) return null;
    let code = e.code || null;
    let words = String(e.message || '').replace(/^\S+\.(?:png|jpe?g|webp|gif|glb|gltf|json|txt): /i, '').trim();
    const lead = LEAD.exec(words);
    if (lead && (!code || !Object.hasOwn(L.REFUSAL_WORDS, code) || /-check-failed$|^step-error$/.test(code))) {
      code = lead[1];
      words = words.slice(lead[0].length);
    }
    const said = L.codeWords(code);
    const head = said ? L.cap(said) : 'Failed';
    const art = read && read.art && read.art.art ? sizeText(read.art.art) : null;
    const want = art || code === 'native-size-mismatch' ? sizeText(asked) || (read && read.art ? sizeText(read.art.size) : null) : null;
    // the measures it failed on; one alone held to the failure's own limit where its row names none
    const no = cell.check ? L.checkRows(cell.check, cell.failed).filter((r) => r.state === 'no') : [];
    const own = no.length === 1 && cell.failed && typeof cell.failed.limit === 'string' ? cell.failed.limit.replace(/^(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)$/, '$1–$2') : '';
    const checked = no.map((r) => r.label + (r.value ? ' ' + r.value : '') + (r.limit || own ? ' · wants ' + (r.limit || own) : ''));
    const numbers = measuredNumbers(e.measured) || [art ? art + ' art' : null, want ? 'asked ' + want : null].filter(Boolean).join(' · ') || checked.join(' · ') || null;
    return { head, numbers, words: words ? words.charAt(0).toUpperCase() + words.slice(1) : null, code };
  }
  /** A whole count, or null. */
  const countOf = (v) => (Number.isInteger(v) && v >= 0 ? v : null);
  /**
   * The numbers a refusal measured itself (its error's `measured`), as the failed step's box says them: a clean's art,
   * the size asked and the canvas (`21×31 art · asked 40×24 · canvas 64×64`); the frames found of those asked and a
   * pose's size in its frame (`4 of 6 frames · 21×33 in 32×32`). Null where it measured none that reads.
   */
  function measuredNumbers(m) {
    if (!m || typeof m !== 'object') return null;
    const f = m.frames && typeof m.frames === 'object' ? m.frames : null;
    const found = f ? countOf(f.found) : null;
    const of = f ? countOf(f.asked) : null;
    const pose = sizeText(m.pose);
    const frame = sizeText(m.frame);
    const parts = [
      sizeText(m.art) ? sizeText(m.art) + ' art' : null,
      sizeText(m.asked) ? 'asked ' + sizeText(m.asked) : null,
      sizeText(m.canvas) ? 'canvas ' + sizeText(m.canvas) : null,
      found !== null && of !== null ? found + ' of ' + of + ' frames' : found !== null ? found + (found === 1 ? ' frame' : ' frames') : null,
      pose && frame ? pose + ' in ' + frame : pose ? pose + ' pose' : frame ? frame + ' frame' : null,
    ].filter(Boolean);
    return parts.length ? parts.join(' · ') : null;
  }
  /**
   * What a run's Result shows: the one answer its stage, the name beside it, its film, its note, Compare and the
   * decision all read. It is one of the run's results (Lane.results), by its name: the one chosen (`chosen`), else the
   * one that waits on the owner (`asked`), else the one decided last (Lane.result), else the first made. `take` is that
   * result's own, whatever made it (a step, a pick, the run a fork kept it from); before it has one, and only then, the
   * last picture the run made. `all`: every result the run has made, it among them. `title`: what it is called where the
   * run has several (a part by its part's name), else null. `col`: the column of the step it names.
   */
  function resultOn(T, lane, asked = null, chosen = null) {
    const results = (lane && lane.results) || [];
    const all = results.filter((r) => r.take);
    const named = (name) => (name && all.find((r) => r.name === name)) || null;
    const on = named(chosen) || (asked ? named(asked) : named(lane && lane.result && lane.result.name) || all[0]) || null;
    const step = on ? on.step : !asked && lane && lane.result ? lane.result.step : null;
    const at = step ? T.stages.findIndex((s) => s.steps.indexOf(step) >= 0) : -1;
    const col = at >= 0 ? at : resultCol(T);
    // what waits has its take: the picture before it never stands in for it
    const take = on ? on.take : lane && !asked ? L.resultFace(lane, col) : null;
    const own = lane && lane.cells[col] ? lane.cells[col].steps : [];
    return {
      name: on ? on.name : asked, step: step || (take ? take.step : own[own.length - 1] || null), col, take, all, state: on ? on.state : 'open',
      item: on ? on.item : null, title: on && (on.item || results.length > 1) ? L.sizeFull(on.item || on.name) : null,
    };
  }
  /** A result's name and what it measured (`words`), in order; a size is its own name, so it is said once. */
  const titled = (title, words) => (title && words && words.split(' · ')[0] === title ? [words] : [title, words]).filter(Boolean);
  /** The take a run's Result shows when nothing is chosen or waits: the result decided last. */
  const resultTake = (T, lane) => resultOn(T, lane).take;
  /**
   * What another run has to put beside the result on show (`on`): the same result of that run; where it made none, null
   * for a part, else that run's own result, else the last picture it made.
   */
  function besideTake(T, lane, on) {
    const same = ((lane && lane.results) || []).find((r) => r.name === on.name && r.take);
    return same ? same.take : on.item ? null : resultTake(T, lane) || lastTake(T, lane);
  }
  /**
   * The review the bench answers in a run: that of the result on show (`name`; null on any other stage) while it waits on
   * the owner, else the one that waits first (L.reviewOf). So a result that waits is answered where it shows.
   */
  function reviewFor(dock, lane, name) {
    const r = ((lane && lane.results) || []).find((x) => x.name === name && x.review);
    return r ? r.review : L.reviewOf(dock);
  }
  /** The result that waits on the owner after the one named, round the run's results; not one the review `answered` takes. Null for none. */
  function nextAsked(lane, name, answered = null) {
    const all = (lane && lane.results) || [];
    const i = all.findIndex((r) => r.name === name);
    return [...all.slice(i + 1), ...all.slice(0, Math.max(0, i))].find((r) => r.review && r.review !== answered)?.name || null;
  }
  /**
   * The answer the owner is asked for on the result on show (`on`): its review and stamp. Null where it waits on none: one
   * answered already, or no approval waits.
   */
  function askedOn(dec, on) {
    if (waiting(dec) !== 'approval' || !dec.data) return null;
    const { together, review } = dec.data;
    return (together ? together.parts : [{ result: dec.wait.result, review: dec.id, stamp: review }]).find((x) => x.result === on.name) || null;
  }
  /**
   * The buttons an approval that waits has, for the result on show (`on`): `at`, what Set aside is about (askedOn; null:
   * no such button); `approve`, the words on Approve; else `back`, the words on the way to what waits. Approve stands only
   * where the result it is for shows (`result`: the Result is the stage; `covered`: Compare or the file in the game is
   * over it). `unopened`: its model could not be opened; `tag`: the run's.
   */
  function answerOn(dec, on, { result, covered = false, unopened = false, tag }) {
    if (waiting(dec) !== 'approval' || !dec.data) return null;
    const data = dec.data;
    const at = askedOn(dec, on);
    const parts = data.together ? data.together.parts.length : 0;
    if (!at) {
      const to = on.all.find((r) => r.name === dec.wait.result);
      return { at, approve: null, back: 'Review ' + (parts ? parts + ' parts' : to ? L.sizeFull(to.item || to.name) : 'result') };
    }
    // another stage shows takes of its own: one of several results is answered where it shows
    if (!result || covered) return { at: on.title && !result ? null : at, approve: null, back: 'Review result' };
    const asIs = Boolean(dec.failed || dec.wait.notChecked);
    return { at, approve: unopened ? data.unseen : asIs ? 'Approve as is' : parts || data.approve === data.unseen ? data.approve : 'Approve ' + (on.title || tag.toLowerCase()), back: null };
  }
  /** The last picture a run made of the thing (the rightmost stage with a current picture, followed back; a capture of the game passed over), or null. */
  function lastTake(T, lane) {
    if (!lane) return null;
    for (let c = lane.cells.length - 1; c >= 0; c--) {
      const m = madeCell(T, lane, c);
      if (!m.cell || m.cell.evidence || (lane.cells[c] && lane.cells[c].state === 'skipped' && !lane.cells[c].madeIn)) continue;
      const t = m.cell.takes.find((x) => x.current && (x.src || x.shot)) || null;
      if (t) return t;
    }
    return null;
  }
  /**
   * The Notes tab's order: the requests on the run on show (or that started it) first, then those of each other run of
   * the thing, newest run first, each group under its run (`run`, null for the run on show's and for a request on no
   * run); `list` keeps the order it was given in.
   */
  function notesOrder(T, run, list) {
    const on = (q) => q.parentRun === run || (q.run && q.run === run);
    const groups = [{ run: null, list: list.filter((q) => !run || on(q) || !q.parentRun || !laneOf(T, q.parentRun)) }];
    const others = T.lanes.slice().sort((a, b) => b.n - a.n).filter((l) => l.run !== run);
    for (const l of others) {
      const mine = list.filter((q) => run && !on(q) && q.parentRun === l.run);
      if (mine.length) groups.push({ run: l.run, list: mine });
    }
    return groups.filter((g) => g.list.length);
  }
  /** A new run's brief: the words of its brief input (else of its first input), trimmed; '' for none. */
  const runBrief = (q) => String((q.inputs && (q.inputs.brief || Object.values(q.inputs)[0])) || '').trim();
  /**
   * A request's card title: a note's name; a new run's brief (its first line), else its name, else its recipe's; else
   * the person's words (their first line), the kind beside them.
   */
  function cardTitle(q, kindWord) {
    if (q.kind === 'note') return { title: q.name || 'Note ' + q.n, chip: null };
    if (q.kind === 'run' || q.kind === 'brief') return { title: runBrief(q).split('\n')[0].trim() || q.name || q.recipeTitle || kindWord, chip: null };
    const said = String(q.note || '').trim().split('\n')[0].trim();
    return said ? { title: said, chip: kindWord } : { title: kindWord, chip: null };
  }
  /** A painted take's mark from its art measure: `ok` where the clean makes the size asked, `miss` where it would not, null unmeasured. */
  const artMark = (t) => (t && t.art ? (t.art.ok ? 'ok' : 'miss') : null);
  const COUNT = /^(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)$/i;
  const upper = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  /**
   * A view's short name from the words its step gave it: a clip strip's clip (the words before its colon), else the first
   * word before a comma, a count left out ("four sides, rest pose": Sides); null for none.
   */
  function viewName(label) {
    const s = String(label || '').trim();
    const colon = s.indexOf(':');
    const comma = s.indexOf(',');
    const clip = colon > 0 && (comma < 0 || colon < comma);
    const head = s.slice(0, clip ? colon : comma >= 0 ? comma : s.length).trim();
    const words = head.split(/\s+/).filter(Boolean);
    // a clip's name as words, not as its file has it (`Casual_Walk`, `Armature|RunFast`: "Casual walk", "Run fast")
    const name = clip ? (head ? L.clipWords(head) : '') : words.length > 1 && COUNT.test(words[0]) ? words[1] : words[0] || '';
    return name ? upper(name).slice(0, 24) : null;
  }
  /**
   * A stage's takes as named views, where a step of it drew one thing several ways (a 3D shot's `views` beside its four
   * sides): the newest attempt of each of its steps, in order, each named from its label, else its output; null where
   * no step did. They are views of one result, never takes to pick from.
   */
  function viewsOf(takes) {
    if (!takes.some((t) => t.output === 'views')) return null;
    const newest = {};
    for (const t of takes) newest[t.holder + ' ' + t.step] = Math.max(newest[t.holder + ' ' + t.step] || 0, t.attempt);
    return takes.filter((t) => t.attempt === newest[t.holder + ' ' + t.step]).map((t) => ({ take: t, name: viewName(t.label) || upper(t.output || 'file') }));
  }
  /** The view a stage opens on: on a stage of clips (its title says clip or anim), its first clip strip (`walk: 6 poses over 1 s`); else the first. */
  function firstView(views, title) {
    const i = /clip|anim/i.test(String(title || '')) ? views.findIndex((v) => /^[^,:]+: \d+ poses? over /.test(String(v.take.label || ''))) : -1;
    return Math.max(0, i);
  }
  /** The files written beside a take's picture (a drawn picture's script): their outputs, in order. */
  const besideFiles = (t, takes) => t ? takes.filter((x) => x.beside && x.beside === t.output && sameTry(x, t)) : [];
  const besideOf = (t, takes) => besideFiles(t, takes).map((x) => x.output || 'file');
  /** Whether two takes are outputs of one attempt of one step. */
  const sameTry = (a, b) => a !== b && a.step === b.step && a.attempt === b.attempt && a.holder === b.holder;
  /**
   * The takes a stage shows: a file written beside a picture (`beside`) is that picture's, never a take; a clip's frame
   * data is left out beside the sheet it plays, and a place's close view
   * (output `inset`, and its clip's data `insetClip`) beside the placed picture it is a view of.
   */
  const shownTakes = (takes) => takes.filter((t) => !t.beside && !(t.text != null && !t.src && !t.model && takes.some((x) => x.clip && sameTry(x, t))) && !((t.output === 'inset' || t.output === 'insetClip') && takes.some((x) => x.output !== 'inset' && x.src && sameTry(x, t))));
  /**
   * A placed picture's close view (the thing large on its bit of the game): its own `inset`, else the `inset` output of
   * the same attempt; its picture, size, the whole number it was enlarged by and its clip. Null where there is none.
   */
  function insetOf(t, takes) {
    if (!t) return null;
    const i = t.inset;
    if (i && typeof i === 'object' && i.src) return { src: i.src, w: i.w > 0 ? i.w : 0, h: i.h > 0 ? i.h : 0, scale: Number.isInteger(i.scale) ? i.scale : null, clip: i.clip || null };
    const x = (takes || []).find((o) => o.output === 'inset' && o.src && sameTry(o, t));
    return x ? { src: x.src, w: x.measured && x.measured.w ? x.measured.w : 0, h: x.measured && x.measured.h ? x.measured.h : 0, scale: null, clip: x.clip || null } : null;
  }
  /**
   * A painted take's art pixel in its picture's own pixels, for a ruler that counts art pixels, as the viewer's grid
   * reads one: the whole number its picture (its measure, else `size`) is larger than the size asked by; 0 where none is
   * known or it is 1. (Its art's size is the subject's, not the picture's, so it says nothing of the art pixel.)
   */
  function artUnit(t, size) {
    const a = t && t.art ? t.art : null;
    if (!a) return 0;
    const m = t.measured && t.measured.w && t.measured.h ? t.measured : size && size.w && size.h ? size : null;
    // the whole number the picture is larger by on both sides (within 2%), as the viewer's grid reads an art pixel
    const whole = (p) => {
      if (!m || !Array.isArray(p) || p.length !== 2 || !(p[0] > 0 && p[1] > 0)) return 0;
      const k = Math.round(m.w / p[0]);
      return k >= 2 && Math.abs(m.w / p[0] - k) < 0.02 && Math.abs(m.h / p[1] - k) < 0.02 ? k : 0;
    };
    return whole(a.size);
  }
  /**
   * A check card's headline: a failed check's failure in its few words (`failed`, the data's: "too narrow"), else what
   * failed first (its label and value; more failed: "+n"), else how many passed.
   */
  function measHead(rows, missed, failed) {
    const said = failed ? L.failWords(failed, false) : '';
    if (said && said !== 'failed') return { state: 'no', words: L.cap(said) };
    const no = rows.filter((r) => r.state === 'no');
    if (no.length) return { state: 'no', words: no[0].label + ' ' + no[0].value + (no.length > 1 ? ' +' + (no.length - 1) : '') };
    if (missed || said) return { state: 'no', words: 'Failed' };
    const ok = rows.filter((r) => r.state === 'ok').length;
    return ok ? { state: 'ok', words: ok + ' passed' } : { state: 'info', words: 'Measured' };
  }
  return { measHead, insetOf, artUnit, measuredNumbers, cellMark, resultMark, chipState, resultState, laneOf, openRun, resultCol, resultOn, titled, resultTake, besideTake, reviewFor, nextAsked, askedOn, answerOn, lastTake, gameCol, madeCell, stageOfRequest, noteCounts, strip, firstStage, waiting, takeWord, noteFields, modelTarget, crispScale, pickedFrom, pickOf, isPicked, readTake, failReason, runBrief, cardTitle, artMark, viewName, viewsOf, firstView, shownTakes, besideFiles, besideOf, notesOrder };
};

/**
 * The bench in the Workshop's context `X`: `P` holds the art viewer, the colour kit, the bench's logic, its panel and
 * Home's note kit. `draw(box, got, params)` draws a thing's place from what the Workshop asked for it; `leave()` stops
 * what plays; `openRun(thing)` is the run it opens on when the address names none.
 */
export const benchView = function benchView(X, P) {
  'use strict';
  const { K, L } = X;
  const { h, fill, ic } = K;
  const B = P.logic;
  const AV = P.artViewer();
  const CK = P.colourKit();
  /** What the bench shows and holds: its data, the thing and run, the stage chosen, the take on show, the result chosen on the Result (its name), a pick's take, what was sent, the review it asked for last. */
  const S = { got: null, params: {}, thing: '', run: '', chip: null, take: null, part: null, wants: null, sel: {}, sent: {}, cmp: null, preview: null, tab: 'notes', keys: {}, back: null, measOff: false, measOpen: false };
  /** What shows the stage now: the art viewer, a clip, a model. */
  const live = { av: null, clip: null, clipView: '', timing: null, model: null, modelTake: null, sounds: [], had: [], heard: '', views: [], resultFacts: null };
  const actions = h('div', { class: 'bn-actions' });
  const el = {
    root: h('div', { class: 'bn app', 'data-bench': '' }),
    // the two bars' tips go under them: beside a control, a tip would cover the ones next to it
    top: h('header', { class: 'bn-top shell-top', 'data-tip-at': 'below' }),
    tools: h('div', { class: 'bn-tools', 'data-tip-at': 'below' }),
    strip: h('div', { class: 'bn-strip', role: 'group', 'aria-label': 'Stages' }),
    more: h('span', { class: 'bn-more' }),
    vtools: h('div', { class: 'bn-vtools' }),
    // the chips scroll in their own box, an arrow at each edge that hides some; the view controls fold into View
    sbox: h('div', { class: 'bn-sbox' }),
    cueL: h('button', { class: 'bn-cue is-l', type: 'button', 'aria-label': 'Scroll to earlier stages', hidden: true }, ic('left', 14)),
    cueR: h('button', { class: 'bn-cue is-r', type: 'button', 'aria-label': 'Scroll to later stages', hidden: true }, ic('right', 14)),
    viewBtn: h('button', { class: 'btn btn-sm bn-viewbtn', type: 'button', 'data-fk': 'bench-view', 'aria-controls': 'bn-view-controls', 'aria-expanded': 'false', title: 'View controls', hidden: true }, ic('eye', 14), 'View', ic('down', 12)),
    viewPop: h('div', { class: 'bn-viewpop', id: 'bn-view-controls', role: 'group', 'aria-label': 'View', 'data-fk': 'bench-view-pop', hidden: true }),
    // what folds into View before the rest does: the switch of views, the game's scale, Tile
    spill: h('div', { class: 'bn-spill', hidden: true }),
    // the grounds folded into one swatch, its own small menu
    gndBtn: h('button', { class: 'btn btn-sm btn-icon bn-gndbtn', type: 'button', 'data-fk': 'bench-ground', 'aria-controls': 'bn-ground-controls', 'aria-expanded': 'false', 'aria-label': 'Ground', title: 'Ground', hidden: true }, h('span', { class: 'bn-gndface av-sw s-checker' })),
    gndPop: h('div', { class: 'bn-gndpop', id: 'bn-ground-controls', role: 'group', 'aria-label': 'Ground', 'data-fk': 'bench-ground-pop', hidden: true }),
    stage: h('main', { class: 'bn-stage', 'aria-label': 'Stage' }),
    view: h('div', { class: 'bn-view' }),
    cap: h('p', { class: 'bn-cap', 'data-fk': 'bench-caption', hidden: true }),
    facts: h('p', { class: 'bn-facts', 'aria-live': 'polite' }),
    film: h('div', { class: 'bn-film', role: 'group', 'aria-label': 'Takes', 'data-tip-at': 'above', hidden: true }),
    // a clip's Play and frame, on the stage's lower edge (as a model's controls sit), never in the strip row
    play: h('div', { class: 'bn-play', 'data-fk': 'bench-play', 'data-tip-at': 'above', hidden: true }),
  };
  fill(el.sbox, el.cueL, el.strip, el.cueR);
  fill(el.tools, el.sbox, el.more, h('span', { class: 'grow' }), el.gndBtn, el.vtools, el.viewBtn);
  el.viewPop.append(el.spill);
  fill(el.stage, el.view, el.play, el.cap, el.facts, el.film);
  const panel = P.panel({
    X, B, note: P.note,
    tab: () => S.tab,
    setTab: (t) => { S.tab = t; draw(); },
    showRun: (run) => X.go(placeOf(S.thing, run)),
    stage: (id) => choose(id),
    seek: (n) => {
      if (!live.clip && live.av && clips.take) live.av.show('take');
      live.clip?.seek(n - 1);
    },
    timing: () => live.timing?.(),
    revisit: (q, stage) => {
      S.preview = S.cmp = S.take = null;
      S.chip = stage;
      const word = B.takeWord({ ...q.take, holder: q.take.run });
      const results = now().lane?.results || [];
      S.part = (results.find((r) => B.takeWord(r.take) === word) || results.find((r) => r.step === q.step))?.name || null;
      const t = shown(now()).takes.find((x) => B.takeWord(x) === word);
      if (t) S.take = takeId(t);
      S.jump = { q, word };
      draw();
    },
    vary: (t) => {
      const word = B.takeWord(t);
      const { T, lane } = now();
      if (word && T && lane && X.create) X.create({ recipe: '', reference: {
        word, src: t.src || t.shot || null, kind: t.mesh ? 'mesh' : t.sound ? 'audio' : 'image', words: L.measuredWords(t.measured),
        name: T.name + ' · ' + L.runTag(lane.n),
      } });
    },
    compare: (run) => { S.tab = 'runs'; S.cmp = run; draw(); },
    preview: () => {
      // The panel also offers the placement while inspecting an earlier stage.
      S.preview = S.run;
      S.chip = 'result';
      S.take = S.cmp = null;
      draw();
    },
    comparing: () => S.cmp,
    target: () => {
      const t = target();
      if (t && live.model) return B.modelTarget(t, live.modelTake || t.take, live.model.freezePose?.() ?? null);
      if (!t || !live.clip) return t;
      const i = live.clip.state().frame;
      live.clip.seek(i);
      const take = clips[live.clipView].take;
      return take ? { ...t, take, spriteFrame: i + 1 } : t;
    },
    picture: () => picture(),
    noteSent: () => { S.tab = 'notes'; X.fresh(); },
    newRun: () => newRun(),
  });
  fill(el.root, el.top, el.tools, el.stage, panel.el);
  el.root.append(panel.composer(), el.viewPop, el.gndPop);

  const placeOf = (thing, run) => '/workshop/bench/' + encodeURIComponent(thing) + (run ? '/run/' + encodeURIComponent(run) : '');
  /** Stop what shows the stage (the art viewer's observer, a clip, a model, a sound) and take its controls off the strip row. */
  function letGo() {
    panel.viewingCurrent(false);
    if (live.clip) live.clip.stop();
    live.timing = null;
    if (live.av) live.av.stop();
    if (live.model) live.model.stop();
    for (const it of live.sounds.splice(0)) it.view.stop();
    live.av = null;
    live.resultFacts = null;
    live.clip = null;
    live.clipView = '';
    live.model = null;
    live.modelTake = null;
    fill(actions);
    for (const k of Object.keys(clips)) delete clips[k];
    fill(el.play);
    el.play.hidden = true;
    // what a fold parked goes back with the rest (an open menu stays open: the next fit fills it anew)
    setLevel(0);
    fill(el.vtools);
    fitSoon();
  }

  /**
   * A new run of the thing on show, on the create screen: its recipe, the run on show's preset and every input it had,
   * its options kept, where it goes (the file it replaces). False where it cannot (no recipe, a run the store would not
   * take one of, the timeline).
   */
  function newRun() {
    const { T, D, lane } = now();
    const nr = D && D.dock.newRun;
    if (!T || !T.recipe || !nr || !X.create) return false;
    return X.create({
      recipe: T.recipe.id, preset: nr.fields.preset || null, inputs: nr.inputs,
      from: { fields: nr.fields, name: D.dock.subject || T.name, kept: nr.kept, goes: nr.goes, thing: T.id, tag: lane ? L.runTag(lane.n) : '' },
    });
  }

  // -------------------------------------------------------------------------------------------- the data on show
  /** The review the bench reads for a run (B.reviewFor): of the result on show on the Result, else what waits first. */
  function reviewOf(dock, T) {
    const lane = B.laneOf(T, dock.run);
    const name = dock.run === S.run && S.chip === 'result' ? S.part || (lane && lane.result && lane.result.name) : null;
    return B.reviewFor(dock, lane, name);
  }
  /** Another result, or another stage, is answered by a review of its own: read it at once, not at the next look. */
  async function readReview(W) {
    const id = W.D ? reviewOf(W.D.dock, W.T) : null;
    if (id === S.wants) return;
    S.wants = id;
    if (!id || W.rv?.id === id) return;
    const review = await X.ask('review', { id });
    if (!review || S.wants !== id || !S.got) return;
    S.got = { ...S.got, review };
    draw();
  }
  /** The data on show: the thing, its lane on show, the dock's run, the review, the decision, the strip, the chip chosen. */
  function now() {
    const g = S.got;
    const T = g && g.thing && g.thing.thing ? g.thing.thing : null;
    const D = g && g.dock && g.dock.dock ? g.dock : null;
    const lane = T ? B.laneOf(T, S.run) : null;
    const rv = g && g.review && g.review.review ? g.review.review : null;
    const rid = D ? reviewOf(D.dock, T) : null;
    const pending = rid && S.sent[rid];
    const sent = pending && (!rv || (rv.id === rid && pending.stamp === rv.review && pending.ignored === rv.ignored)) ? pending.value : null;
    const dec = D ? L.decisionOf(D.dock, rv, sent, rid) : null;
    const asked = T ? [...(g.thing.notes || []), ...(g.thing.asked || [])] : [];
    // the strip and the bar read who picks from one source: the rule the page read
    const chips = T ? B.strip(T, lane, asked, heardPicks()) : [];
    // Compare shows results (for a pick not made yet, the take chosen in it), whichever stage it was opened from
    const at = S.cmp && lane ? (B.waiting(dec) === 'pick' ? B.firstStage(T, lane) : 'result') : S.chip;
    const chip = chips.find((c) => c.id === at) || chips[chips.length - 1] || null;
    // the result the review is of: the one that waits, or that was answered and is not folded yet
    const reviewed = dec && dec.kind === 'approval' && dec.wait ? dec.wait.result : null;
    const on = T ? B.resultOn(T, lane, reviewed, S.part) : null;
    return { T, D, lane, rv, dec, asked, chips, chip, reviewed, on, listening: Boolean(g && g.thing && g.thing.listening) };
  }
  /** A take's own name among a stage's (the steps of one stage number their attempts each from 1). */
  const takeId = (t) => t.step + '/' + t.key;
  /** The takes a chip shows, the cell they are in and the run that made them; the take on show; its views, where they are views. */
  function shown(V) {
    const { T, lane, chip } = V;
    if (!T || !lane || !chip || chip.id === 'result') return { cell: null, takes: [], on: null, from: lane, picked: false, views: null, pk: null };
    const m = B.madeCell(T, lane, chip.col);
    const usable = (c) => (c ? B.shownTakes(c.takes.filter((t) => t.src || t.model || t.text != null)) : []);
    let takes = usable(m.cell);
    let from = m.lane;
    // a pick makes no takes of its own: it shows those it picked from, opened on the one it picked
    const p = m.cell && !takes.length && m.cell.pick ? B.pickedFrom(T, lane, chip.col) : null;
    if (p) {
      takes = usable(p.cell);
      from = p.lane;
    }
    // a stage that drew one thing several ways shows them as its views, opened on the first
    const views = B.viewsOf(takes);
    if (views) takes = views.map((v) => v.take);
    const chosen = takes.find((t) => takeId(t) === S.take && t.holder === (from ? from.run : ''));
    // the take this run's pick took (never a take's `current`, which is the run that made it's)
    const pk = views ? null : B.pickOf(lane);
    const picked = takes.find((t) => B.isPicked(pk, t)) || null;
    const on = chosen || (views ? takes[B.firstView(views, chip.title)] : picked || takes.find((t) => t.current) || takes[takes.length - 1]) || null;
    return { cell: m.cell, takes, on, from, picked: Boolean(p), views, pk };
  }
  /** The result on show by its name, where its run has several; '' for one that stands alone. */
  const partName = (V) => (V.on && V.on.title) || '';
  /** The step and take a note on what shows is about, the stage's title and the run's tag. */
  function target() {
    const V = now();
    if (!V.T || !V.lane || !V.chip) return null;
    const tag = L.runTag(V.lane.n);
    if (V.chip.id === 'result') {
      // a note on the Result is the Result's: on the result on show, its step and take
      const { step, take } = V.on;
      return step ? { run: V.lane.run, step, take: take ? B.takeWord(take) : null, stage: ['Result', partName(V)].filter(Boolean).join(' · '), result: true, tag, name: V.T.name } : null;
    }
    const s = shown(V);
    if (V.lane.cells[V.chip.col]?.state === 'pick' && B.waiting(V.dec) === 'pick') {
      const p = B.pickedFrom(V.T, V.lane, V.chip.col);
      s.on = p && p.cell.takes.find((t) => t.key === S.sel[V.dec.id]);
    }
    // the note is on the stage it was written on: the step of the take on show where it is this stage's own (a stage of
    // several steps), else the stage's step (a pick's: its takes are the stage before it's)
    const mine = V.lane.cells[V.chip.col];
    const own = mine && mine.steps.length ? mine.steps : V.T.stages[V.chip.col].steps;
    const step = s.on && own.indexOf(s.on.step) >= 0 ? s.on.step : own[0];
    // the take on show, whichever run keeps it (a stage kept from another run: that run's take, which this run used)
    return step ? { run: V.lane.run, step, take: s.on ? B.takeWord(s.on) : null, stage: V.chip.title, result: false, tag, name: V.T.name } : null;
  }
  /**
   * The picture a note is drawn on: what the stage shows, a small one drawn larger by a whole number (crisp); a clip's
   * frame as the stage draws it; a sound's waveform; none for a model or a file.
   */
  async function picture() {
    const V = now();
    if (live.sounds.length) {
      // in Compare the last is the run on show, which the note is on
      const s = live.sounds[live.sounds.length - 1].view.snap();
      return s && s.url ? { url: s.url, w: s.w, h: s.h } : null;
    }
    // Crop from the source. Panning, guides, grid and onion skins are never burnt into feedback.
    const clip = live.clip ? clips[live.clipView].clip : null;
    const pose = clip && X.clipRect(clip, live.clip.state().frame);
    const src = stageSrc(V);
    if (!src) return null;
    const img = new Image();
    img.decoding = 'async';
    img.src = src;
    try {
      await img.decode();
    } catch {
      return null;
    }
    const { x, y, w, h } = pose || { x: 0, y: 0, w: img.naturalWidth, h: img.naturalHeight };
    const k = B.crispScale(w, h, 512);
    const c = document.createElement('canvas');
    c.width = w * k;
    c.height = h * k;
    const cx = c.getContext('2d');
    if (!cx) return null;
    cx.imageSmoothingEnabled = false;
    cx.drawImage(img, x, y, w, h, 0, 0, c.width, c.height);
    return { url: c.toDataURL('image/png'), w: c.width, h: c.height };
  }
  /** The picture the stage shows (the one in view, a pick's selected take), else null. */
  function stageSrc(V) {
    if (live.av) {
      const st = live.av.state();
      const v = live.views.find((x) => x.id === st.view);
      if (v) return v.src;
    }
    const w = B.waiting(V.dec);
    if (w === 'pick' && V.dec.data && V.dec.data.cards) {
      const card = V.dec.data.cards.find((c) => c.key === S.sel[V.dec.id]) || null;
      if (card) return card.src;
    }
    return null;
  }

  // -------------------------------------------------------------------------------------------- the top bar
  // One pending answer per review, even across redraws and changes of run.
  const deciding = new Set();
  const activeReview = (id, stamp) => {
    if (!S.thing || !el.root.isConnected || el.root.hasAttribute('data-loading')) return false;
    const dec = now().dec;
    return dec?.id === id && (stamp === undefined || dec.data?.review === stamp);
  };
  const viewingInstalled = () => live.av?.state().view === 'now';
  /** Whether the 3D viewer could not open the model on show. */
  const unopened = () => Boolean(live.model && live.model.state().failed);
  /** The way from what shows to what the owner's answer is asked for. */
  function reviewTarget(stage, words) {
    return h('button', { type: 'button', class: 'btn', 'data-fk': 'bench-return', title: words, on: { click: () => {
      const V = now();
      // a result that waits on nothing is left for the first that waits
      if (stage === 'result' && !B.askedOn(V.dec, V.on)) S.part = V.reviewed;
      if (stage === 'result' && S.chip === stage && !S.cmp && viewingInstalled()) live.av.show('art');
      if (S.chip === stage && !S.cmp) draw();
      else choose(stage);
      el.strip.querySelector('[aria-pressed="true"]')?.focus();
    } } }, ic('left', 13), h('span', { class: 'bn-word', text: words }));
  }
  /** The decision buttons: Set aside and Approve where an approval waits, Pick this where a pick does. */
  function decisions(V) {
    const w = B.waiting(V.dec);
    const dec = V.dec;
    if (!w || !dec.data || X.off()) return [];
    const data = dec.data;
    const id = dec.id;
    // A native disabled button loses keyboard focus. Keep the decision focused through
    // a refusal and let the per-review lock below reject clicks and key repeats.
    const busy = deciding.has(id);
    async function submit(fields, result, words) {
      if (deciding.has(id) || !activeReview(id, data.review) || !B.waiting(now().dec)) return;
      deciding.add(id);
      draw();
      const out = await X.send({ ...fields, review: id, stamp: data.review });
      deciding.delete(id);
      if (out.ok) {
        S.sent[id] = { value: result, stamp: data.review, ignored: data.ignored };
        if (!activeReview(id) || activeReview(id, data.review)) delete S.sel[id];
        // the next result that waits comes on show
        if (w === 'approval' && activeReview(id)) S.part = B.nextAsked(V.lane, V.on.name, id) || S.part;
      } else X.fresh();
      if (!activeReview(id)) return;
      if (activeReview(id, data.review)) X.say(out.ok ? words : out.error, true, { icon: out.ok ? 'check' : 'alert' });
      draw();
    }
    if (w === 'pick') {
      const key = S.sel[id] || null;
      const n = key ? data.cards.findIndex((c) => c.key === key && !c.missing) + 1 : 0;
      const choice = B.firstStage(V.T, V.lane);
      // Browsing the filmstrip or comparing an older run must not commit a hidden selection.
      if (S.cmp || V.chip?.id !== choice) return [reviewTarget(choice, 'Review takes')];
      const p = n && V.lane && B.pickedFrom(V.T, V.lane, V.chip.col);
      const art = p && p.cell.takes.find((t) => t.key === key)?.art;
      const warning = art && !art.ok ? art.text : '';
      const go = h('button', { class: 'btn' + (heardPicks() === 'agent' ? '' : ' btn-primary'), type: 'button', 'data-fk': 'bench-pick',
        disabled: !n, 'aria-disabled': busy ? 'true' : null, 'aria-busy': busy ? 'true' : null, 'aria-describedby': warning ? 'bn-pick-warning' : null,
        title: n ? 'Pick take ' + n : 'Choose a take first', on: { click: () => {
          if (!busy && !go.disabled && key === S.sel[id]) submit({ 'review-kind': 'take', action: 'pick', take: key }, key, 'Take ' + n + ' recorded');
        } } }, ic('check', 15), n ? 'Pick take ' + n : 'Pick a take');
      return warning ? [h('span', { class: 'bn-decision-word is-warning', id: 'bn-pick-warning', title: warning, text: warning }), go] : [go];
    }
    const tag = V.lane ? L.runTag(V.lane.n) : '';
    // every answer is about the result on show: the one that waits, else the way to it
    const { at, approve: action, back } = B.answerOn(dec, V.on, { result: V.chip?.id === 'result', covered: Boolean(S.cmp) || viewingInstalled(), unopened: unopened(), tag });
    if (!at) return [reviewTarget('result', back)];
    const other = at.review !== id;
    const name = partName(V);
    const who = V.T.name + (name ? ' · ' + name : '');
    const aside = h('button', { class: 'btn', type: 'button', disabled: busy, 'aria-label': 'Set aside · ' + who + ' · ' + tag, 'data-fk': 'bench-aside', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', title: 'Set aside: made again', on: { click: () => asideAsk(aside, { title: 'Set aside · ' + who + ' · ' + tag, fields: { 'review-kind': 'result', review: id, action: 'set-aside', stamp: data.review }, ...(other ? { target: { review: at.review, stamp: at.stamp } } : {}), done: () => {
      S.part = B.nextAsked(V.lane, V.on.name) || S.part;
      if (other) return X.fresh();
      S.sent[id] = { value: 'set-aside', stamp: data.review, ignored: data.ignored };
      if (activeReview(id)) draw();
    } }) } }, 'Set aside');
    if (back) return [aside, reviewTarget('result', back)];
    // a failed or skipped check: the owner approves it as is, a quiet button, never the filled one
    const asIs = !!dec.failed || !!(dec.wait && dec.wait.notChecked);
    const over = data.over || '';
    const subject = [who, tag, over, data.failed?.long || dec.wait?.notChecked?.say].filter(Boolean).join(' · ');
    const approve = h('button', { class: 'btn' + (asIs ? '' : ' btn-primary'), type: 'button', 'data-fk': 'bench-approve', 'aria-disabled': busy ? 'true' : null, 'aria-busy': busy ? 'true' : null,
      'aria-label': action + ' · ' + subject, title: subject, on: { click: () => {
        if (!busy && !approve.disabled && S.chip === 'result' && !S.cmp && !viewingInstalled()) submit({ 'review-kind': 'result', action: 'approve',
          ...(data.together ? { all: data.together.stamp } : data.replaces ? { replaces: data.replaces } : {}) }, 'approved', 'Approval recorded · awaiting the next step');
      } } }, asIs ? null : ic('check', 15), h('span', { class: 'bn-verdict' }, h('span', { class: 'bn-word', text: action }),
      over || asIs ? h('small', { text: [asIs ? name || tag : '', over].filter(Boolean).join(' · ') }) : null));
    return [aside, approve];
  }
  /** Who picks among a run's takes, as the rule the page read says: the agent, a stand-in, the person, or null. */
  function heardPicks() {
    const a = S.got && S.got.thing ? S.got.thing.approval : null;
    return a && a.picks ? a.picks.by : null;
  }
  /** Home's mark, copied once. */
  let markEl = null;
  function drawTop(V) {
    const { T, lane, dec } = V;
    const sw = lane ? L.standWords(lane.standing) : null;
    const key = JSON.stringify([T.id, T.name, viewingInstalled(), unopened(), V.chip?.id, V.on.name, S.cmp, dec && deciding.has(dec.id), lane ? lane.run + lane.n : null, sw, dec ? [dec.id, dec.state, dec.open, dec.failed, dec.actions, dec.data ? dec.data.version : null, dec.wait ? dec.wait.notChecked || null : null, dec.status] : null, heardPicks(), S.sel, S.sent, X.offWords(), P.host.title()]);
    if (key === S.keys.top) return;
    S.keys.top = key;
    const tone = sw && sw.tone ? sw.tone : 'none';
    // Home's copy is a fragment, emptied by its first append: it is held in an element of its own
    markEl = markEl || h('span', { class: 'bn-logo', 'aria-hidden': 'true' }, P.host.mark());
    const mark = markEl;
    const state = sw && sw.words ? h('span', { class: 'pill k-' + tone, title: sw.long, 'data-fk': 'bench-state' }, ic(sw.mark === 'you' ? 'flag' : sw.mark === 'agent' || sw.mark === 'live' ? 'agent' : sw.mark === 'pin' ? 'pin' : sw.mark === 'stuck' || sw.mark === 'unclear' ? 'alert' : 'check', 13), h('span', { class: 'bn-sw', text: sw.words })) : null;
    const runChip = h('button', { class: 'pill bn-runchip', type: 'button', 'data-fk': 'bench-runchip', title: 'Its runs', 'aria-label': T.name + ', ' + (lane ? L.runTag(lane.n) : '') + ': its runs', on: { click: () => { S.tab = 'runs'; draw(); panel.focusTab(); } } }, h('b', { text: T.name }), lane ? h('span', { class: 'bn-dot', 'aria-hidden': 'true', text: '·' }) : null, lane ? h('span', { class: 'bn-rtag', text: L.runTag(lane.n) }) : null, ic('down', 12));
    const acts = decisions(V);
    // where Approve is offered over checks that never ran: which, and whose skip it was, in the warning tone
    const nc = acts.some((b) => b.getAttribute('data-fk') === 'bench-approve') && dec.wait && dec.wait.notChecked ? dec.wait.notChecked : null;
    // in a few words, by its stage's name (`Not checked: Check`); the whole of it, whose skip included, in its tip
    const ncStages = nc ? [...new Set(nc.checks.map((id) => {
      const s = T.stages.find((st) => st.steps.indexOf(id) >= 0);
      return s ? L.stageName(s.word, T.stageTitles) : id;
    }))] : [];
    // a button beside Approve: a press (or Enter) shows the whole of it under it, so it is reached by keyboard too
    const ncWords = nc ? 'Not checked: ' + (ncStages.length === 1 ? ncStages[0] : ncStages.length + ' checks') + (nc.by ? ' · ' + (nc.by === 'owner' ? 'you' : 'agent') : '') : '';
    const unchecked = nc ? h('button', { class: 'btn btn-sm btn-quiet bn-nc', type: 'button', 'data-fk': 'bench-not-checked', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', 'aria-label': ncWords, title: nc.say, on: { click: (ev) => tipOpen(ev.currentTarget, nc.say) } }, ic('alert', 13), h('span', { text: ncWords })) : null;
    // why only the person may decide (a check failed): a mark and two words beside the decision, the whole in its tip
    const why = acts.some((b) => b.getAttribute('data-fk') === 'bench-aside') && dec.status && dec.failed ? h('button', { class: 'btn btn-sm btn-quiet bn-why', type: 'button', 'data-fk': 'bench-why', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', 'aria-label': dec.status.words, title: dec.data?.failed?.long || dec.status.long, on: { click: (ev) => tipOpen(ev.currentTarget, dec.data?.failed?.long || dec.status.long) } }, ic('alert', 13), h('span', { text: dec.data?.failed?.say || dec.status.words })) : null;
    // Home gone (stopped, or a newer Home took its place): said in two words, the whole in its tip; the page follows a
    // new Home by itself once its link is open (Home's page)
    const offWords = X.offWords();
    const offPill = offWords ? h('span', { class: 'pill k-rej bn-off', 'data-fk': 'bench-off', role: 'status', title: offWords }, ic('alert', 13), h('span', { text: /^Home stopped/.test(offWords) ? 'Home stopped' : 'Home restarted' })) : null;
    // a pick that waits: whose it is (the agent's: a quiet word, Pick this still offered)
    const picks = B.waiting(dec) === 'pick' && heardPicks() === 'agent' ? h('span', { class: 'bn-picks-by', 'data-fk': 'bench-picks-by', text: 'Your agent picks' }) : null;
    // Keep Studio and the asset timeline accessible at narrow widths.
    nav.menu = h('div', { class: 'bn-navmenu', role: 'menu', 'aria-label': 'Go to', hidden: true, on: { keydown: (ev) => {
      if (ev.key !== 'Escape') return;
      ev.preventDefault();
      navOpen(false);
      nav.btn.focus();
    } } },
    h('a', { class: 'bn-navi', role: 'menuitem', href: '#/', 'data-fk': 'bench-nav-home' }, ic('home', 13), 'Studio'),
    h('a', { class: 'bn-navi', role: 'menuitem', href: '#/workshop', 'data-fk': 'bench-nav-library' }, ic('left', 13), 'Assets'));
    nav.btn = h('button', { class: 'btn btn-quiet bn-navbtn', type: 'button', 'data-fk': 'bench-nav', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-label': 'Studio and Assets', title: 'Studio and Assets', on: { click: () => navOpen(nav.menu.hidden) } }, ic('more', 16));
    K.keepFocus(el.top, () => fill(el.top,
      h('div', { class: 'shell-id bn-id' }, h('a', { class: 'bn-home', href: '#/', title: 'Home', 'aria-label': 'Home' }, mark), h('span', { class: 'shell-title', text: P.host.title() }), h('span', { class: 'stamp', text: 'WORKSHOP' })),
      h('div', { class: 'bn-mid' },
        h('a', { class: 'btn btn-quiet bn-back', href: '#/workshop', 'data-fk': 'bench-library', title: 'Assets' }, ic('left', 13), h('span', { class: 'bn-l', text: 'Assets' })),
        offPill, state, runChip, picks),
      h('div', { class: 'top-actions' },
        h('span', { class: 'bn-nav' }, nav.btn, nav.menu),
        acts.length ? h('span', { class: 'tsep' }) : null, why, unchecked, acts)));
    fitTop();
    asidePlace();
    tipPlace();
  }
  /** The least of the thing's name the bar keeps in view, in characters: the rest of the bar gives way first. */
  const NAME_FLOOR = 12;
  /** The steps the bar gives way by (`data-fit`), in order: the why to its mark, the WORKSHOP badge, Studio and Assets into a menu, the state to its mark. */
  const TOP_FITS = 4;
  let measureCx = null;
  /** The width the first NAME_FLOOR characters of the name take with an ellipsis (the whole name where it is shorter). */
  function nameFloor(b) {
    const t = b.textContent || '';
    measureCx = measureCx || document.createElement('canvas').getContext('2d');
    if (!measureCx) return 0;
    measureCx.font = getComputedStyle(b).font;
    return Math.ceil(measureCx.measureText(t.length > NAME_FLOOR ? t.slice(0, NAME_FLOOR) + '…' : t).width);
  }
  /** The bar fitted: while the thing's name shows less than its floor, the next step of TOP_FITS gives it room. */
  function fitTop() {
    const b = el.top.querySelector('.bn-runchip b');
    el.top.removeAttribute('data-fit');
    if (!(b instanceof HTMLElement) || !b.isConnected) return;
    const floor = Math.min(nameFloor(b), b.scrollWidth);
    for (let n = 1; n <= TOP_FITS && b.clientWidth + 1 < floor; n++) el.top.setAttribute('data-fit', String(n));
  }
  new ResizeObserver(() => fitTop()).observe(el.top);
  if (document.fonts) document.fonts.ready.then(() => fitTop(), () => {});
  /** The phone bar's menu of Studio and Assets, its button and whether it is open. */
  const nav = { btn: h('button'), menu: h('div', { hidden: true }) };
  function navOpen(on) {
    nav.menu.hidden = !on;
    nav.btn.setAttribute('aria-expanded', String(on));
    if (on) {
      const first = nav.menu.querySelector('a');
      if (first instanceof HTMLElement) first.focus();
    }
  }
  /** Set aside's ask while it is open: a small popover under its button, never a sheet over the asset. */
  const ask = { el: null, btn: null, id: null, stamp: null };
  function asideClose(focus) {
    if (!ask.el) return;
    ask.el.remove();
    const back = ask.btn;
    ask.el = null;
    ask.btn = null;
    if (back) back.setAttribute('aria-expanded', 'false');
    if (focus && back && back.isConnected) back.focus();
  }
  /** The ask under its button: a redraw of the bar makes the button anew, so it follows it, and goes with it. */
  function asidePlace() {
    if (!ask.el) return;
    if (!activeReview(ask.id, ask.stamp)) return asideClose(false);
    const btn = ask.btn && ask.btn.isConnected ? ask.btn : el.top.querySelector('[data-fk="bench-aside"]');
    if (!(btn instanceof HTMLElement)) return asideClose(false);
    ask.btn = btn;
    btn.setAttribute('aria-expanded', 'true');
    const r = btn.getBoundingClientRect();
    const w = ask.el.offsetWidth;
    ask.el.style.top = Math.round(r.bottom + 6) + 'px';
    ask.el.style.left = Math.round(Math.max(8, Math.min(r.right - w, innerWidth - w - 8))) + 'px';
  }
  /** Set aside: why (required: the agent reads it when it makes the result again), then the owner's word, sent here. */
  function asideAsk(btn, a) {
    if (ask.el) return asideClose(true);
    const err = h('p', { class: 'bn-ask-err', role: 'alert', hidden: true });
    const why = h('input', { name: 'why', 'aria-label': 'Why', required: true, maxlength: 2000, autocomplete: 'off', 'data-fk': 'aside-why', placeholder: 'Why? Your agent reads it' });
    const send = h('button', { class: 'btn btn-sm btn-primary', type: 'submit', 'data-fk': 'aside-send', title: 'Set aside: made again' }, 'Set aside');
    const form = h('form', { class: 'bn-ask', role: 'dialog', 'aria-label': a.title, 'data-fk': 'bench-aside-ask' },
      h('b', { class: 'bn-ask-name', text: a.title }), why, err,
      h('div', { class: 'bn-ask-row' }, h('button', { class: 'btn btn-sm btn-quiet', type: 'button', 'data-fk': 'aside-cancel', on: { click: () => asideClose(true) } }, 'Cancel'), send));
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const id = a.fields.review;
      if (send.disabled || ask.el !== form || deciding.has(id) || !activeReview(id, a.fields.stamp) || !B.waiting(now().dec)) return;
      deciding.add(id);
      const cancel = form.querySelector('[data-fk="aside-cancel"]');
      cancel.textContent = 'Hide';
      send.disabled = why.readOnly = true;
      send.classList.add('is-busy');
      draw();
      const out = await X.send({ ...a.fields, ...(a.target || {}), why: why.value.trim() });
      deciding.delete(id);
      cancel.textContent = 'Cancel';
      send.disabled = why.readOnly = false;
      send.classList.remove('is-busy');
      if (out.ok) {
        if (ask.el === form) asideClose(false);
        if (activeReview(id, a.fields.stamp)) X.say(a.title + ' · recorded', true);
        a.done();
      } else {
        X.fresh();
        if (!activeReview(id)) return;
        if (!activeReview(id, a.fields.stamp)) return draw();
        if (ask.el === form) {
          err.hidden = false;
          err.textContent = out.error;
        }
        X.say(out.error, true, { icon: 'alert' });
        draw();
      }
    });
    form.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Escape' || ev.defaultPrevented || ev.isComposing) return;
      ev.preventDefault();
      ev.stopPropagation();
      asideClose(true);
    });
    ask.el = form;
    ask.id = a.fields.review;
    ask.stamp = a.fields.stamp;
    ask.btn = btn;
    el.root.append(form);
    asidePlace();
    why.focus();
  }
  /**
   * A mark's whole words under it while it is pressed (Not checked, why a decision waits): a small popover, closed by a
   * second press, Escape or a press elsewhere; the focus stays on the mark.
   */
  const tip = { el: null, btn: null, fk: '' };
  function tipClose() {
    if (!tip.el) return;
    tip.el.remove();
    if (tip.btn) tip.btn.setAttribute('aria-expanded', 'false');
    tip.el = null;
    tip.btn = null;
    tip.fk = '';
  }
  function tipOpen(btn, words) {
    const fk = btn instanceof HTMLElement ? btn.getAttribute('data-fk') || '' : '';
    const again = tip.fk === fk;
    tipClose();
    if (again || !(btn instanceof HTMLElement)) return;
    tip.el = h('div', { class: 'bn-tip', role: 'dialog', 'aria-label': words, 'data-fk': 'bench-tip' }, h('p', { text: words }));
    tip.btn = btn;
    tip.fk = fk;
    btn.setAttribute('aria-expanded', 'true');
    el.root.append(tip.el);
    tipPlace();
  }
  /** The tip under its mark (a redraw of the bar makes the mark anew: it follows it, and goes with it). */
  function tipPlace() {
    if (!tip.el) return;
    const btn = tip.btn && tip.btn.isConnected ? tip.btn : el.top.querySelector('[data-fk="' + tip.fk + '"]');
    if (!(btn instanceof HTMLElement)) return tipClose();
    tip.btn = btn;
    btn.setAttribute('aria-expanded', 'true');
    const r = btn.getBoundingClientRect();
    const w = tip.el.offsetWidth;
    tip.el.style.top = Math.round(r.bottom + 6) + 'px';
    tip.el.style.left = Math.round(Math.max(8, Math.min(r.right - w, innerWidth - w - 8))) + 'px';
  }
  // -------------------------------------------------------------------------------------------- the strip row
  /** Each chip state's glyph in its mark (benchLogic chipState): a brought file's is the bring-in arrow. */
  const MARK_ICON = { done: 'check', brought: 'download', fail: 'x', you: 'person', skip: null, out: null, aside: null, not: null, now: null, agent: null };
  function drawStrip(V) {
    const more = moreTakes(V);
    const key = JSON.stringify([V.chips, V.chip ? V.chip.id : null, Boolean(more)]);
    if (key === S.keys.strip) return;
    S.keys.strip = key;
    const items = [];
    V.chips.forEach((c, i) => {
      if (i) items.push(h('span', { class: 'bn-join' + (V.chips[i - 1].mark === 'done' && c.mark === 'done' ? ' is-on' : ''), 'aria-hidden': 'true' }));
      const on = V.chip && c.id === V.chip.id;
      // its words from the one rule that decides its state (benchLogic chipState, resultState)
      const long = c.title + ' · ' + (i + 1) + ' of ' + V.chips.length + (V.lane ? ' · ' + L.runTag(V.lane.n) : '') + ': ' + c.words + (c.notes ? ', ' + c.notes + (c.notes === 1 ? ' note' : ' notes') : '');
      items.push(h('button', { class: 'bn-chip m-' + c.mark, type: 'button', 'aria-pressed': String(on), 'aria-label': long, title: long, 'data-chip': c.id, 'data-fk': 'stage-' + c.id, 'data-state': c.state, tabindex: on ? '0' : '-1', on: { click: () => choose(c.id) } },
        h('span', { class: 'bn-mark m-' + c.mark, 'aria-hidden': 'true' }, MARK_ICON[c.state] ? ic(MARK_ICON[c.state], 11) : null),
        h('span', { class: 'bn-cname', text: c.title }),
        c.notes ? h('span', { class: 'sbadge', 'aria-hidden': 'true', text: String(c.notes) }) : null));
    });
    K.keepFocus(el.strip, () => fill(el.strip, items));
    // More takes where the stage on show offers them, as the dock asks for them
    K.keepFocus(el.more, () => fill(el.more, more));
    bring = true;
    fitSoon();
  }
  function choose(id) {
    if (S.chip === id && !S.cmp) return;
    S.preview = null;
    S.chip = id;
    S.take = null;
    S.cmp = null;
    draw();
  }
  // the chips are one tab stop: the arrows move along them and choose
  el.strip.addEventListener('keydown', (ev) => {
    const d = { ArrowRight: 1, ArrowLeft: -1 }[ev.key];
    const all = [...el.strip.querySelectorAll('.bn-chip')];
    const i = all.indexOf(ev.target);
    if (i < 0 || (!d && ev.key !== 'Home' && ev.key !== 'End')) return;
    ev.preventDefault();
    const to = all[ev.key === 'Home' ? 0 : ev.key === 'End' ? all.length - 1 : Math.max(0, Math.min(all.length - 1, i + d))];
    if (!(to instanceof HTMLElement)) return;
    choose(to.getAttribute('data-chip') || '');
    const again = el.strip.querySelector('[data-chip="' + CSS.escape(to.getAttribute('data-chip') || '') + '"]');
    if (again instanceof HTMLElement) again.focus();
  });
  // -------------------------------------------------------------------------------------------- the strip row's fit
  /** Whether the chosen chip is to be brought into the strip's view at the next fit (it changed). */
  let bring = false;
  let stripW = 0;
  let fitT = 0;
  const fitSoon = () => {
    if (!fitT) fitT = requestAnimationFrame(fitTools);
  };
  /**
   * The strip's arrows: both in their own room at its ends while the chips are more than its box holds (measured against
   * the box with the arrows in it, so showing them never decides it), the one with nothing past it faded.
   */
  function stripEdges() {
    const s = el.strip;
    const shown = !el.cueL.hidden;
    // the chips' own width (the strip's padding left out: its margin takes it back) against the room the box has
    const over = s.scrollWidth - 6 > (shown ? el.sbox.clientWidth : s.clientWidth - 6) + 1;
    el.cueL.hidden = !over;
    el.cueR.hidden = !over;
    const l = over && s.scrollLeft > 1;
    const r = over && s.scrollLeft + s.clientWidth < s.scrollWidth - 1;
    el.cueL.classList.toggle('is-end', !l);
    el.cueR.classList.toggle('is-end', !r);
    el.cueL.setAttribute('aria-disabled', String(!l));
    el.cueR.setAttribute('aria-disabled', String(!r));
    s.setAttribute('data-fade', (l ? 'l' : '') + (r ? 'r' : ''));
    // a chip an edge cuts fades out across what shows of it, so it reads as more that way, never as a broken chip
    const sr = s.getBoundingClientRect();
    let fl = 0;
    let fr = 0;
    for (const c of s.querySelectorAll('.bn-chip')) {
      const b = c.getBoundingClientRect();
      if (l && b.left < sr.left && b.right > sr.left) fl = b.right - sr.left;
      if (r && b.left < sr.right && b.right > sr.right) fr = sr.right - b.left;
    }
    s.style.setProperty('--fl', Math.round(l ? Math.max(FADE_LEAST, fl + 4) : 0) + 'px');
    s.style.setProperty('--fr', Math.round(r ? Math.max(FADE_LEAST, fr + 4) : 0) + 'px');
    if (over !== shown) bringChip(true);
  }
  /** The least fade at an edge the strip hides chips past (its join to the next chip). */
  const FADE_LEAST = 16;
  /** The chosen chip wholly in the strip's view (`always`: also where it was not just chosen). */
  function bringChip(always) {
    const on = always || bring || el.strip.clientWidth !== stripW ? el.strip.querySelector('.bn-chip[aria-pressed="true"]') : null;
    bring = false;
    stripW = el.strip.clientWidth;
    if (!on || el.strip.scrollWidth <= el.strip.clientWidth + 1) return;
    const sr = el.strip.getBoundingClientRect();
    const cr = on.getBoundingClientRect();
    // its whole box, its focus ring's 3 px too, inside the strip's
    const pad = 4;
    const lo = sr.left + pad;
    const hi = sr.right - pad;
    const chips = [...el.strip.querySelectorAll('.bn-chip')];
    const box = (c) => c.getBoundingClientRect();
    if (cr.left < lo) {
      el.strip.scrollLeft -= lo - cr.left;
      // a chip the far edge cuts goes out whole, the open chip kept in
      const i = chips.findIndex((c) => box(c).left < hi && box(c).right > hi);
      const d = i > 0 && chips[i] !== on ? hi - box(chips[i - 1]).right : 0;
      if (d > 0 && box(on).right + d <= hi) el.strip.scrollLeft -= d;
    } else if (cr.right > hi) {
      el.strip.scrollLeft += cr.right - hi;
      const i = chips.findIndex((c) => box(c).left < lo && box(c).right > lo);
      const d = i >= 0 && i < chips.length - 1 && chips[i] !== on ? box(chips[i + 1]).left - lo : 0;
      if (d > 0 && box(on).left - d >= lo) el.strip.scrollLeft += d;
    }
  }
  /** The least room the chips' box keeps before the zoom, the ruler and the grid fold into View too (CSS px). */
  const CHIPS_ROOM = 240;
  /** The view controls parked in a menu: each with the place it came from, put back before the next fit. */
  const parked = [];
  function park(node, to) {
    parked.push({ n: node, p: node.parentNode, b: node.nextSibling });
    to.append(node);
  }
  function unpark() {
    for (const m of parked.reverse()) if (m.p) m.p.insertBefore(m.n, m.b && m.b.parentNode === m.p ? m.b : null);
    parked.length = 0;
  }
  /**
   * How far the view controls fold, in stages as the room runs out: 0 all in the row; 1 the grounds one swatch with its
   * own menu; 2 the switch of views, the game's scale and Tile into View too; 3 everything into View. The zoom, the ruler
   * and the grid stay in the row until the last.
   */
  function setLevel(L) {
    unpark();
    if (el.vtools.parentNode !== el.tools) el.tools.insertBefore(el.vtools, el.viewBtn);
    const g = L === 1 || L === 2 ? el.vtools.querySelector('.av-grounds') : null;
    if (g) park(g, el.gndPop);
    el.gndBtn.hidden = !g;
    if (L === 2) {
      const at = parked.length;
      for (const x of el.vtools.querySelectorAll('.av-switch, [data-fk="art-one"], [data-fk="art-fit"], [data-fk="art-game"], [data-fk="art-repeat"]')) park(x, el.spill);
      // one control alone stays in the row: View's button would take more room than it gives
      if ([...el.spill.children].filter((c) => c instanceof HTMLElement && !c.hidden).length < 2) {
        for (const m of parked.splice(at).reverse()) if (m.p) m.p.insertBefore(m.n, m.b && m.b.parentNode === m.p ? m.b : null);
      }
    }
    if (L === 3) el.viewPop.append(el.vtools);
    el.spill.hidden = L !== 2;
    el.viewBtn.hidden = !(L === 3 || (L === 2 && [...el.spill.children].some((c) => c instanceof HTMLElement && !c.hidden)));
    el.tools.setAttribute('data-fold', String(L));
    gndFace();
  }
  /** The ground swatch shows the ground chosen in its menu. */
  function gndFace() {
    const on = el.gndPop.querySelector('.av-sw[aria-checked="true"]');
    const face = el.gndBtn.firstElementChild;
    if (!(on instanceof HTMLElement) || !(face instanceof HTMLElement)) return;
    face.className = 'bn-gndface ' + on.className;
    face.style.setProperty('--av-custom', on.style.getPropertyValue('--av-custom'));
    el.gndBtn.title = 'Ground: ' + (on.getAttribute('aria-label') || '');
  }
  new MutationObserver(gndFace).observe(el.gndPop, { subtree: true, attributes: true, attributeFilter: ['aria-checked', 'style'] });
  /**
   * Fit the strip row in the stage column, folding the view controls by stages (setLevel) until the chips show whole;
   * where they cannot, the chips scroll in their box from the second stage on, and everything folds only when that box
   * would fall under CHIPS_ROOM. The chosen chip is brought into view.
   */
  function fitTools() {
    fitT = 0;
    if (!el.root.isConnected) return;
    // measured without the arrows: they come back with the strip's own fit
    el.cueL.hidden = true;
    el.cueR.hidden = true;
    // a control the fold moves keeps the focus
    const had = document.activeElement;
    const tight = () => el.tools.scrollWidth > el.tools.clientWidth + 1;
    if (!el.vtools.childElementCount) setLevel(0);
    else {
      let L = 0;
      for (; L < 3; L++) {
        setLevel(L);
        if (!tight() && el.strip.scrollWidth <= el.strip.clientWidth + 1) break;
      }
      if (L === 3) {
        setLevel(2);
        if (tight() || el.sbox.clientWidth < CHIPS_ROOM) setLevel(3);
      }
    }
    if (had instanceof HTMLElement && had !== document.activeElement && had.isConnected) {
      const restored = had === el.viewBtn || had === el.gndBtn
        ? had.hidden ? el.tools.querySelector('.av-sw[aria-checked="true"]:not([hidden]), [data-fk="art-zin"], .bn-chip[aria-pressed="true"]') : had
        : had.closest('[hidden]') ? (el.gndPop.contains(had) ? el.gndBtn : el.viewBtn) : had;
      restored?.focus({ preventScroll: true });
    }
    // an open menu follows its button, and goes with it
    if (!el.viewPop.hidden) {
      if (el.viewBtn.hidden) viewOpen(false);
      else placeView();
    }
    if (!el.gndPop.hidden) {
      if (el.gndBtn.hidden) gndOpen(false);
      else placeGnd();
    }
    // the arrows first (they take room), then the chosen chip into view when it changed or the strip's room did (never
    // against the owner's own scroll)
    stripEdges();
    bringChip(false);
    stripEdges();
  }
  /** The View menu under its button, kept inside the window. */
  function placeView() {
    const r = el.viewBtn.getBoundingClientRect();
    const w = el.viewPop.offsetWidth;
    el.viewPop.style.top = Math.round(r.bottom + 6) + 'px';
    el.viewPop.style.left = Math.round(Math.max(8, Math.min(r.right - w, innerWidth - w - 8))) + 'px';
  }
  function viewOpen(on) {
    if (on === !el.viewPop.hidden) return;
    el.viewPop.hidden = !on;
    el.viewBtn.setAttribute('aria-expanded', String(on));
    if (!on) return;
    placeView();
    const first = [...el.viewPop.querySelectorAll('button:enabled,select:enabled')].find((c) => c.tabIndex >= 0 && !c.closest('[hidden]'));
    first?.focus();
  }
  /** The grounds' menu under its swatch, kept inside the window. */
  function placeGnd() {
    const r = el.gndBtn.getBoundingClientRect();
    const w = el.gndPop.offsetWidth;
    el.gndPop.style.top = Math.round(r.bottom + 6) + 'px';
    el.gndPop.style.left = Math.round(Math.max(8, Math.min(r.left + r.width / 2 - w / 2, innerWidth - w - 8))) + 'px';
  }
  function gndOpen(on) {
    if (on === !el.gndPop.hidden) return;
    el.gndPop.hidden = !on;
    el.gndBtn.setAttribute('aria-expanded', String(on));
    if (!on) return;
    placeGnd();
    const sw = el.gndPop.querySelector('.av-sw[aria-checked="true"]');
    if (sw instanceof HTMLElement) sw.focus();
  }
  el.gndBtn.addEventListener('click', () => gndOpen(el.gndPop.hidden));
  el.gndPop.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape' || ev.defaultPrevented) return;
    ev.preventDefault();
    gndOpen(false);
    el.gndBtn.focus();
  });
  el.viewBtn.addEventListener('click', () => viewOpen(el.viewPop.hidden));
  // Esc on a menu's own button (the focus stays there after a click) closes the menu too
  const escCloses = (btn, open) => btn.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape' || btn.getAttribute('aria-expanded') !== 'true') return;
    ev.preventDefault();
    open(false);
  });
  escCloses(el.viewBtn, viewOpen);
  escCloses(el.gndBtn, gndOpen);
  el.viewPop.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape' || ev.defaultPrevented) return;
    ev.preventDefault();
    viewOpen(false);
    el.viewBtn.focus();
  });
  document.addEventListener('pointerdown', (ev) => {
    const t = ev.target instanceof Node ? ev.target : null;
    if (!el.viewPop.hidden && t && !el.viewPop.contains(t) && !el.viewBtn.contains(t)) viewOpen(false);
    if (!el.gndPop.hidden && t && !el.gndPop.contains(t) && !el.gndBtn.contains(t)) gndOpen(false);
    if (!nav.menu.hidden && t && !nav.menu.contains(t) && !nav.btn.contains(t)) navOpen(false);
    if (tip.el && t && !tip.el.contains(t) && !(tip.btn && tip.btn.contains(t))) tipClose();
    // the ask goes on a press elsewhere while nothing is typed in it (typed words wait for Cancel or Esc)
    const typed = ask.el ? ask.el.querySelector('input') : null;
    if (ask.el && t && !ask.el.contains(t) && !(ask.btn && ask.btn.contains(t)) && !(typed instanceof HTMLInputElement && typed.value.trim())) asideClose(false);
  }, true);
  addEventListener('resize', asidePlace);
  addEventListener('resize', tipPlace);
  // Escape closes a tip and leaves the focus on its mark
  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape' || !tip.el || ev.defaultPrevented) return;
    ev.preventDefault();
    const back = tip.btn;
    tipClose();
    if (back && back.isConnected) back.focus();
  });
  el.strip.addEventListener('scroll', stripEdges, { passive: true });
  // a wheel turned over the chips scrolls them sideways
  el.strip.addEventListener('wheel', (ev) => {
    if (el.strip.scrollWidth <= el.strip.clientWidth + 1 || Math.abs(ev.deltaX) >= Math.abs(ev.deltaY)) return;
    ev.preventDefault();
    el.strip.scrollLeft += ev.deltaY;
  }, { passive: false });
  /** An arrow's press: the first chip its edge cuts or hides goes wholly in at the other edge (a page of whole chips). */
  const nudge = (d) => {
    const sr = el.strip.getBoundingClientRect();
    const pad = 4;
    const chips = [...el.strip.querySelectorAll('.bn-chip')].map((c) => c.getBoundingClientRect());
    const c = d > 0 ? chips.find((b) => b.right > sr.right - pad + 1) : chips.filter((b) => b.left < sr.left + pad - 1).pop();
    const by = c ? (d > 0 ? c.left - (sr.left + pad) : c.right - (sr.right - pad)) : 0;
    el.strip.scrollBy({ left: by && Math.sign(by) === d ? by : d * Math.max(80, el.strip.clientWidth * 0.7), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  };
  el.cueL.addEventListener('click', () => nudge(-1));
  el.cueR.addEventListener('click', () => nudge(1));
  const fitWatch = new ResizeObserver(fitSoon);
  fitWatch.observe(el.tools);
  fitWatch.observe(el.vtools);
  /** More takes: a quiet button where the stage on show makes takes and the store would take a re-roll now. */
  function moreTakes(V) {
    if (!V.D || !V.chip || V.chip.id === 'result' || !V.lane || X.off()) return null;
    // a failed stage offers nothing here: its one action is the panel's Note (F2), anchored to the step on show
    if (V.chip.state === 'fail') return null;
    // a picture of the thing on the game's capture makes no takes of its own to ask more of
    const cell = V.lane.cells[V.chip.col];
    if (cell && cell.evidence) return null;
    const d = V.D.dock;
    const s = d.steps.find((x) => V.T.stages[V.chip.col].steps.indexOf(x.id) >= 0 && x.kind !== 'choose' && x.kind !== 'check');
    if (!s) return null;
    const offers = L.stepAsks({ kind: s.kind, made: s.state === 'done', takes: s.takes, kept: Boolean(s.madeIn), can: s.can }, { name: V.chip.title, evidence: false, changes: 0, from: null });
    if (!offers.some((o) => o.ask === 'more')) return null;
    const tag = L.runTag(V.lane.n);
    const remake = s.can && s.can.remake ? s.can.remake.slice() : L.remakeFrom(d.steps, s.id);
    const plan = L.planStages(d.steps, remake, d.stageTitles);
    const ask = { plan, cost: L.costWords(plan.some((g) => g.paid), d.accounts), picks: L.picksWaiting(d.steps, remake), services: d.accounts, listening: V.D.listening };
    return h('button', { class: 'btn btn-sm bn-morebtn', type: 'button', 'data-fk': 'bench-more', title: 'Request new takes of ' + V.chip.title + ' in ' + tag, on: { click: () => X.sheet({ title: 'More takes · ' + V.chip.title + ' · ' + tag, fields: { action: 'workshop-request', kind: 'reroll', run: d.run, step: s.id }, name: V.T.name, ...ask }) } }, ic('plus', 13), 'More takes');
  }

  // -------------------------------------------------------------------------------------------- the stage
  /**
   * The art viewer on the stage with these views, its controls moved to the end of the strip row. Its first show is the
   * bench's: the art at most 70% of the stage's smaller side, with room around it, and the grid off until it is turned on.
   */
  function viewer(views, first, game, o = {}) {
    // views of one thing (a 3D shot's) fill the stage's width, a wide strip too, and carry no ruler and no Tile; a
    // picture seen tiled stays so for its run, not for every run
    // a 3D thing's pictures are renders of it, never pixel art: no ruler and no Tile on them either
    const render = Boolean(o.views) || rendered();
    const av = AV.mount(K, CK, { views, first, game: game || null, part: o.views ? 0 : 0.7, grid: false, ruler: !render, repeat: render ? false : { key: S.run ? 'run:' + S.run : null }, subject: !S.measOff, onView: (id) => onView(id) });
    live.av = av;
    live.views = views;
    const top = av.el.querySelector('.av-top');
    const bar = av.el.querySelector('.av-bar');
    fill(el.vtools, top, bar);
    fill(el.view, av.el);
    av.layout();
    fitSoon();
    return av;
  }
  /** Whether the thing on show is a 3D model, whose pictures are its renders. */
  const rendered = () => Boolean(S.got && S.got.thing && S.got.thing.thing && S.got.thing.thing.kind === 'mesh');
  /** A picture as a view of the art viewer (its size from what it measured, else its own once loaded; a clip shows a frame at a time). */
  const viewOf = (id, label, src, m, more) => ({ id, label, alt: label, src, w: m && m.w ? m.w : 0, h: m && m.h ? m.h : 0, tile: true, alpha: m && m.alpha ? m.alpha : 'unknown', grounds: true, cell: null, ...(more || {}) });
  const sheetOf = (v, clip) => ({ ...v, id: 'sheet', label: 'Sprite sheet', alt: 'All frames', cell: { w: clip.frameWidth, h: clip.frameHeight } });
  // A placed clip has separate sheets for its close-up and the full scene. Keep each view's position.
  const clips = {};
  const preview = { speed: 1, onion: false, anchor: false };
  function playOn(av, id) {
    if (live.clip) {
      const previous = clips[live.clipView];
      previous.frame = live.clip.state().frame;
      previous.paused = live.clip.box.querySelector('[data-fk="clip-play"]').getAttribute('aria-pressed') === 'false';
      live.clip.stop();
    }
    live.clip = null;
    live.clipView = '';
    live.timing = null;
    fill(el.play);
    el.play.hidden = true;
    const c = clips[id];
    if (!c) return;
    const { clip, src } = c;
    const n = clip.frames;
    const rect = (i) => X.clipRect(clip, i);
    const neighbour = (i) => (i + n) % n;
    const wraps = clip.loop !== 'once' && clip.loop !== 1;
    function paint(i) {
      const others = preview.onion && n > 1 ? [i - 1, i + 1].filter((j) => wraps || (j >= 0 && j < n)).map(neighbour) : [];
      av.frame(id, rect(i), [...new Set(others)].map(rect), preview.anchor ? clip.anchor : null);
    }
    // Use small, independent canvases. An unusually long clip gets a continuous scrubber instead.
    const strip = h('div', { class: 'bn-poses', role: 'group', 'aria-label': 'Animation frames' });
    const marked = new Set(now().asked.filter((q) => q.spriteFrame && q.parentRun === S.run && q.state !== 'withdrawn' && q.take &&
      B.takeWord({ ...q.take, holder: q.take.run }) === c.take).map((q) => q.spriteFrame));
    const track = n > 64 ? h('input', { type: 'range', min: '1', max: String(n), value: '1', 'aria-label': 'Frame', on: { input: () => p.seek(Number(track.value) - 1) } }) : null;
    const poses = track ? [] : clip.durationsMs.map((ms, i) => {
      const name = 'Frame ' + (i + 1) + ' · ' + ms + ' ms' + (marked.has(i + 1) ? ' · Has notes' : '');
      const face = h('canvas', { 'aria-hidden': 'true' });
      const b = h('button', { class: 'bn-pose', type: 'button', title: name, 'aria-label': name, 'data-pose': String(i + 1), 'aria-pressed': 'false', tabindex: '-1',
        on: { click: () => p.seek(i) } }, face, h('span', { text: String(i + 1).padStart(2, '0') }));
      if (marked.has(i + 1)) b.classList.add('has-note');
      return { b, face };
    });
    fill(strip, track || poses.map((x) => x.b));
    const count = h('b', { class: 'bn-index' });
    const duration = h('span', { class: 'bn-ms' });
    const step = (by) => p.seek(neighbour(p.state().frame + by));
    const button = (name, icon, text, click) => h('button', { type: 'button', class: 'btn btn-sm', 'aria-label': name, title: name, on: { click } }, ic(icon, 14), text ? h('span', { text }) : null);
    const prev = button('Previous frame (←)', 'left', '', () => step(-1));
    const next = button('Next frame (→)', 'right', '', () => step(1));
    const speed = h('select', { class: 'bn-speed', 'aria-label': 'Preview speed', title: 'Preview speed only. Change Frame time to export a different speed.', on: { change: () => {
      preview.speed = Number(speed.value);
      live.timing();
    } } }, [0.25, 0.5, 1, 1.5, 2].map((rate) => h('option', { value: String(rate), text: rate + '×' })));
    speed.value = String(preview.speed);
    const guide = (key, name, icon, text) => {
      const b = button(name, icon, text, () => {
        preview[key] = !preview[key];
        b.setAttribute('aria-pressed', String(preview[key]));
        if (key === 'onion' && preview.onion) p.seek(p.state().frame);
        else paint(p.state().frame);
      });
      b.setAttribute('aria-pressed', String(preview[key]));
      b.dataset.fk = 'bench-' + key;
      return b;
    };
    const onion = guide('onion', 'Onion skin · Overlay the previous and next poses', 'frames', 'Onion skin');
    onion.hidden = n === 1 || id === 'game' || id === 'close' || live.views.find((v) => v.id === id)?.alpha === 'none';
    const line = guide('anchor', 'Anchor · Show the stored pivot and alignment line', 'target', 'Anchor');
    line.hidden = !clip.anchor;
    const note = c.take && !X.off() && P.note ? button('Mark this frame for your agent (F2)', 'pen', 'Note on frame · F2', () => panel.openNote()) : null;
    if (note) note.dataset.fk = 'bench-frame-note';
    // Thumbnails come from the decoded sheet and stay at a bounded size even for placed scenes.
    function load(sheet) {
      for (const [i, { face }] of poses.entries()) {
        const r = rect(i);
        const k = Math.min(1, 128 / Math.max(r.w, r.h));
        face.width = Math.max(1, Math.round(r.w * k));
        face.height = Math.max(1, Math.round(r.h * k));
        const ctx = face.getContext('2d');
        if (!ctx) continue;
        ctx.drawImage(sheet, r.x, r.y, r.w, r.h, 0, 0, face.width, face.height);
      }
    }
    let shown = -1;
    function display(_r, sheet, i) {
      if (shown < 0) load(sheet);
      paint(i);
      if (shown === i) return;
      if (poses[shown]) {
        poses[shown].b.setAttribute('aria-pressed', 'false');
        poses[shown].b.tabIndex = -1;
      }
      shown = i;
      count.textContent = (i + 1) + ' / ' + n;
      if (!duration.classList.contains('is-trial')) duration.textContent = clip.durationsMs[i] + ' ms';
      if (track) track.value = String(i + 1);
      else {
        const b = poses[i].b;
        b.setAttribute('aria-pressed', 'true');
        b.tabIndex = 0;
        if (strip.scrollWidth > strip.clientWidth && !strip.matches(':hover')) {
          const x = b.offsetLeft - strip.scrollLeft;
          if (x < 0 || x + b.offsetWidth > strip.clientWidth) strip.scrollLeft = b.offsetLeft - (strip.clientWidth - b.offsetWidth) / 2;
        }
      }
    }
    const p = X.playClip(clip, src, display);
    live.clip = p;
    live.clipView = id;
    // A proposed uniform frame time can be auditioned on this sheet. The exported file is unchanged.
    const uniform = clip.durationsMs.every((d) => d === clip.durationsMs[0]);
    live.timing = () => {
      const ms = uniform && Number(panel.el.querySelector('.bn-repeat[open] [data-frame-ms]')?.dataset.frameMs);
      const trial = Number.isInteger(ms) && ms > 0 && ms !== clip.durationsMs[0];
      p.speed(preview.speed * (trial ? clip.durationsMs[0] / ms : 1));
      duration.classList.toggle('is-trial', trial);
      duration.textContent = trial ? 'Preview · ' + ms + ' ms' : clip.durationsMs[p.state().frame] + ' ms';
    };
    live.timing();
    const toggle = p.box.querySelector('[data-fk="clip-play"]');
    toggle.title = 'Play or pause (Space)';
    p.box.removeAttribute('title');
    const controls = h('div', { class: 'bn-transport' }, prev, p.box, next, count, duration, speed, h('span', { class: 'grow' }), onion, line, note);
    fill(el.play, controls, strip);
    el.play.hidden = false;
    av.frame(id, rect(c.frame || 0));
    if (c.paused) p.seek(c.frame);
    av.layout();
  }
  /** Another view chosen on the stage: its own clip plays, else none shows. */
  function onView(id) {
    if (!live.av) return;
    panel.viewingCurrent(id === 'now');
    if (S.chip === 'result' && !S.cmp && el.root.isConnected) drawTop(now());
    if (live.resultFacts) live.resultFacts(id);
    if (live.clipView !== id) playOn(live.av, id);
  }
  /** The ruler and grid controls at the end of the strip row, for pictures shown without the art viewer (a pick, Compare). */
  function marksTools(k, ruler) {
    fill(el.vtools, AV.controls(K, { grid: false, scale: () => k || null, ruler }).el);
    fitSoon();
  }
  /** A view whose size the data does not carry, loaded first. */
  async function sized(v) {
    if (v.w && v.h) return v;
    const img = new Image();
    img.src = v.src;
    try {
      await img.decode();
    } catch {
      return null;
    }
    return { ...v, w: img.naturalWidth, h: img.naturalHeight };
  }
  /** Something said on the stage where it has nothing to show: a mark and a word or two. */
  const say = (icon, words) => h('div', { class: 'bn-empty' }, h('span', { class: 'card-ico' }, ic(icon, 18)), h('span', { text: words }));
  /** The facts line: its parts (words, or `{ text, warn }` in the warning tone) after a bold first. */
  function facts(parts) {
    fill(el.facts, parts.filter(Boolean).map((p, i) => {
      const text = typeof p === 'string' ? p : p.text;
      const warn = typeof p !== 'string' && p.warn;
      return i === 0 && !warn ? h('b', { text }) : h('span', { class: warn ? 'is-warn' : null, text: (i ? ' · ' : '') + text });
    }));
  }
  /** The words a take's step gave its picture, as one quiet line under it (none: no line). */
  function caption(t) {
    el.cap.textContent = t && t.label ? t.label : '';
    el.cap.hidden = !el.cap.textContent;
  }
  /** A painted take's art measure for the facts line: as the clean will find it, a miss in the warning tone. */
  const artFact = (t) => (t && t.art ? { text: t.art.text, warn: !t.art.ok } : null);
  /** A take its step resampled, beside its size: "resampled 27×41 → 22×32". */
  const resampledFact = (t) => (t && t.resampled && t.resampled.words ? t.resampled.words : null);
  /** A take's tick or miss on its thumb's corner, from its art measure (none where it was not measured). */
  function artBadge(t) {
    const m = B.artMark(t);
    if (!m) return null;
    const long = (m === 'ok' ? 'Cleans: ' : 'Will not clean: ') + t.art.text;
    return h('span', { class: 'bn-art is-' + m, role: 'img', 'aria-label': long, title: long, 'data-art': m }, ic(m === 'ok' ? 'check' : 'x', 10));
  }
  /** A 3D model on the stage, in Home's viewer. */
  function model(src, take) {
    if (!X.modelAt) return fill(el.view, say('cube', 'No 3D view'));
    const v = X.modelAt(src);
    const tools = h('div', { class: 'bn-camera', 'data-tip-at': 'below' });
    v.enableClipReview?.(tools, P.note && !X.off() ? () => panel.openNote() : null, actions);
    live.model = v;
    live.modelTake = take;
    // Approve says so of a model the viewer cannot open
    v.el.addEventListener('viewfail', () => { if (live.model === v) drawTop(now()); });
    // its controls' tips above them, clear of the row
    fill(el.view, h('div', { class: 'bn-3d', 'data-fk': 'bench-model' }, v.el, tools, v.ctl ? h('div', { class: 'rv-ctl', 'data-tip-at': 'above' }, v.ctl) : null));
    if (v.layout) v.layout();
  }
  /**
   * A sound's waveform with its controls under it, as the reviews play one. A stage drawn again takes the view it had of
   * the same address (live.had), so the sound plays on and keeps its place and range.
   */
  function sound(src) {
    const had = live.had.findIndex((x) => x.src === src);
    const it = had >= 0 ? live.had.splice(had, 1)[0] : { src, view: X.soundAt(src) };
    live.sounds.push(it);
    return h('div', { class: 'bn-sound', 'data-fk': 'bench-sound' }, it.view.el, h('div', { class: 'rv-ctl', 'data-tip-at': 'above' }, it.view.ctl));
  }
  // one sound at a time: one that starts pauses the others, and is the one Space plays from then on
  el.view.addEventListener('viewplay', (ev) => {
    for (const it of live.sounds) {
      if (it.view.el === ev.target) live.heard = it.src;
      else it.view.pause();
    }
  });
  /** A take on the stage: a model, a sound, a clip, a picture or a file. */
  async function showTake(t, label, more, o = {}) {
    if (t.model) return model(t.model, t.sourceTake || B.takeWord(t));
    if (t.sound && X.soundAt) return fill(el.view, sound(t.sound));
    if (t.src) {
      const v = await sized(viewOf('take', label, t.src, t.measured, { box: o.box || null }));
      if (!v) return fill(el.view, say('image-off', 'Does not load'));
      // its art pixel, where its measure knows it: the ruler then counts px or art px
      const unit = B.artUnit(t, v);
      if (unit) v.unit = unit;
      // a place with a close view: the close view first (the thing large on its bit of the game), the whole frame second
      const close = o.inset ? await sized({ id: 'close', label: 'Close-up', long: 'Close-up' + (o.inset.scale > 1 ? ' ×' + o.inset.scale : ''), alt: label + ', close', src: o.inset.src, w: o.inset.w || 0, h: o.inset.h || 0, tile: false, grounds: false, cell: null, drawnAt: o.inset.scale > 1 ? o.inset.scale : null }) : null;
      if (close) {
        v.long = 'Whole frame';
        v.label = 'Whole frame';
      }
      const views = close ? [close, v, ...(more || [])] : [v, ...(more || [])];
      if (t.clip) {
        clips.take = { clip: t.clip, src: t.src, take: t.sourceTake || B.takeWord(t) };
        if (!close && t.clip.frames !== 1 && !o.views) {
          v.label = 'Playback';
          views.push(sheetOf(v, t.clip));
        }
      }
      if (close && o.inset.clip) clips.close = { clip: o.inset.clip, src: o.inset.src, take: B.takeWord(t) };
      const av = viewer(views, close ? 'close' : 'take', null, o);
      playOn(av, close ? 'close' : 'take');
      return;
    }
    const inspect = t.text != null ? h('button', { class: 'btn', type: 'button', on: { click: () => X.look([{ id: 'text', kind: 'text', text: t.text, label, output: t.output || null }], 'text') } }, 'View ' + (t.output || 'file')) : null;
    fill(el.view, h('div', { class: 'bn-file' }, X.fileTile(t.output || 'file', 120, L.takeKind(t)), inspect));
  }
  /** Show what the clean read alongside its actual output. Zoom, the grid and F2 stay on the output. */
  async function compareClean(before, t) {
    if (!before || !before.src || !live.av) return;
    const v = await sized(viewOf('source', 'Source', before.src, before.measured));
    if (!v) return;
    const m = t.measured;
    const tag = (words, size) => h('div', { class: 'bn-imagehead' }, h('b', { text: words }), size && size.w && size.h ? h('span', { text: size.w + '×' + size.h }) : null);
    const source = h('div', { class: 'bn-original', 'data-fk': 'bench-source' }, tag('Source', v), h('img', { src: v.src, alt: 'Before pixel conversion' }));
    const toggle = h('button', { class: 'btn btn-sm bn-toggle-source', type: 'button', 'data-fk': 'bench-toggle-source', 'aria-pressed': 'true', on: { click: () => {
      source.hidden = !source.hidden;
      toggle.setAttribute('aria-pressed', String(!source.hidden));
      toggle.textContent = source.hidden ? 'Show source' : 'Hide source';
      if (live.av) live.av.layout();
    } } }, 'Hide source');
    el.view.append(source, h('div', { class: 'bn-processed' }, tag('Pixel art', m), toggle));
    live.av.layout();
  }
  /**
   * The takes along the stage's lower edge: the picked one ringed, the one on show marked, each painting's tick or miss
   * for the clean; a press shows it. Views of one thing (`views`) are named thumbs instead: no number, no pick ring. The
   * results of a run (`results`: those `takes` are of) are named too, one approved or set aside marked.
   */
  function film(takes, on, views, pk, results) {
    // two results can be two files of one attempt: each goes by its name
    const idOf = (t, i) => (results ? results[i].name : takeId(t));
    const at = on ? on.holder + takeId(on) + '.' + on.output : '';
    const key = JSON.stringify([takes.map((t) => [t.holder, takeId(t), t.item, t.label, t.measured, t.art, L.tileOf(t)]), at, views ? views.map((v) => v.name) : null, pk || null, results ? results.map((r) => [r.name, r.state]) : null]);
    if (key === S.keys.film) return;
    S.keys.film = key;
    el.film.hidden = takes.length < 2;
    el.film.setAttribute('aria-label', results ? 'Results' : views ? 'Views' : 'Takes');
    if (takes.length < 2) return fill(el.film);
    K.keepFocus(el.film, () => fill(el.film, takes.map((t, i) => {
      const f = L.tileOf(t);
      const mine = on && takeId(t) === takeId(on) && t.holder === on.holder && t.output === on.output;
      const press = { click: () => { if (results) S.part = results[i].name; else S.take = takeId(t); draw(); } };
      if (views || results) {
        const name = results ? L.sizeFull(results[i].item || results[i].name) : views[i].name;
        const said = !results ? t.label || '' : results[i].state === 'open' ? '' : results[i].state;
        const face = f.show === 'file' ? X.fileTile(t.output || 'file', 64, L.takeKind(t)) : X.pic(f.src, 0, { w: 88, h: 64, m: t.measured, mesh: f.show !== 'picture' });
        return h('button', { class: 'bn-vi' + (mine ? ' is-on' : ''), type: 'button', 'aria-pressed': String(Boolean(mine)), 'aria-label': name + (said ? ': ' + said : ''), title: results ? name + (said ? ': ' + said : '') : said || name, 'data-take': idOf(t, i), 'data-fk': 'film-' + idOf(t, i), 'data-view': name, 'data-said': results && said ? said : null, on: press },
          h('span', { class: 'bn-vf' }, face, results && said ? h('span', { class: 'bn-pk' + (said === 'approved' ? '' : ' is-aside'), 'aria-hidden': 'true' }, ic(said === 'approved' ? 'check' : 'x', 10)) : null), h('span', { class: 'bn-vn', text: name }));
      }
      const face = f.show === 'file' ? X.fileTile(t.output || 'file', 64, L.takeKind(t)) : X.pic(f.src, 64, { m: t.measured, mesh: f.show !== 'picture' });
      // ringed and said "picked" only for the take this run's pick took
      const picked = B.isPicked(pk || null, t);
      const long = (t.item ? L.sizeFull(t.item) : 'Take ' + (i + 1)) + (picked ? ', picked' : '') + [L.measuredWords(t.measured), t.art ? t.art.text : '', t.label || ''].filter(Boolean).map((w, j) => (j ? '; ' : ': ') + w).join('');
      return h('button', { class: 'bn-fi' + (mine ? ' is-on' : '') + (picked ? ' is-picked' : ''), type: 'button', 'aria-pressed': String(Boolean(mine)), 'aria-label': long, title: long, 'data-take': takeId(t), 'data-fk': 'film-' + takeId(t), 'data-picked': picked ? '' : null, on: press },
        face, h('span', { class: 'fi-num', text: String(i + 1) }), picked ? h('span', { class: 'bn-pk', 'aria-hidden': 'true' }, ic('check', 10)) : null, artBadge(t));
    })));
    // the one on show is brought into the film's view when it changed (never against the owner's own scroll)
    if (at !== S.keys.filmOn) el.film.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    S.keys.filmOn = at;
  }
  // the arrows walk the takes (or views) along the stage's lower edge, showing each; the focus goes with them
  el.film.addEventListener('keydown', (ev) => {
    const d = { ArrowRight: 1, ArrowLeft: -1 }[ev.key];
    const all = [...el.film.querySelectorAll('button[data-take]')];
    const i = all.indexOf(ev.target);
    if (!d || i < 0 || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    ev.preventDefault();
    const to = all[Math.max(0, Math.min(all.length - 1, i + d))];
    if (!(to instanceof HTMLElement) || to === ev.target) return;
    const id = to.getAttribute('data-take');
    to.click();
    const again = el.film.querySelector('button[data-take="' + CSS.escape(id || '') + '"]');
    if (again instanceof HTMLElement) again.focus();
  });
  /** A check's measures as rows on the stage: its mark, what was measured, what it was held to. */
  function measures(cell, boxed) {
    const rows = L.checkRows(cell.check, cell.failed);
    // a check that did not pass: its sentences, behind Why
    const misses = cell.check.outcome !== 'pass' ? cell.check.misses.filter((x) => typeof x === 'string' && x) : [];
    const miss = misses.length ? misses[0] : '';
    if (!rows.length && !miss && !boxed) return null;
    // the measures and the subject's box on the picture hide and show together
    const off = S.measOff;
    const subject = boxed ? 'measurements and subject bounds' : 'measurements';
    const say = (off ? 'Show ' : 'Hide ') + subject;
    const toggle = h('button', { class: 'btn btn-sm btn-icon btn-quiet bn-mtoggle', type: 'button', 'aria-pressed': String(!off), 'aria-label': say, title: say, 'data-fk': 'bench-measures-toggle', on: { click: () => {
      S.measOff = !S.measOff;
      const ul = el.view.querySelector('[data-fk="bench-measures"]');
      const again = measures(cell, boxed);
      if (ul && again) ul.replaceWith(again);
      if (live.av) live.av.subject(!S.measOff);
      const b = el.view.querySelector('[data-fk="bench-measures-toggle"]');
      if (b instanceof HTMLElement) b.focus();
    } } }, ic(off ? 'eye' : 'eyeoff', 14));
    if (off) return h('ul', { class: 'bn-meas is-off', 'data-fk': 'bench-measures', 'aria-label': 'Measured' }, h('li', { class: 'bn-mtop' }, toggle));
    // its headline only (what failed first, else how many passed), the whole list a press away: the art stays in view
    const top = B.measHead(rows, Boolean(miss), cell.check.outcome !== 'pass' ? cell.failed || null : null);
    const open = S.measOpen;
    const head = h('li', { class: 'bn-mhead' }, h('button', { class: 'bn-mopen', type: 'button', 'aria-expanded': String(open), 'data-fk': 'bench-measures-open', title: open ? 'Fewer' : 'Every measure', on: { click: () => {
      S.measOpen = !S.measOpen;
      const ul = el.view.querySelector('[data-fk="bench-measures"]');
      const again = measures(cell, boxed);
      if (ul && again) ul.replaceWith(again);
      const b = el.view.querySelector('[data-fk="bench-measures-open"]');
      if (b instanceof HTMLElement) b.focus();
    } } }, h('span', { class: 'bn-mark m-' + (top.state === 'ok' ? 'done' : top.state === 'no' ? 'fail' : 'info'), 'aria-hidden': 'true' }, top.state === 'ok' ? ic('check', 11) : top.state === 'no' ? ic('x', 11) : null), h('span', { class: 'bn-mhw', text: top.words }), ic(open ? 'up' : 'down', 12)));
    if (!open) return h('ul', { class: 'bn-meas is-shut', 'data-fk': 'bench-measures', 'aria-label': 'Measured' }, head, h('li', { class: 'bn-mtop' }, toggle));
    return h('ul', { class: 'bn-meas', 'data-fk': 'bench-measures', 'aria-label': 'Measured' }, head, h('li', { class: 'bn-mtop' }, toggle), rows.map((r) => h('li', { class: 'is-' + r.state },
      h('span', { class: 'bn-mark m-' + (r.state === 'ok' ? 'done' : r.state === 'no' ? 'fail' : 'info'), role: r.state === 'info' ? null : 'img', 'aria-label': r.state === 'ok' ? 'Passed' : r.state === 'no' ? 'Failed' : null }, r.state === 'ok' ? ic('check', 11) : r.state === 'no' ? ic('x', 11) : null),
      h('span', { class: 'bn-mk', text: r.label }),
      h('span', { class: 'bn-mv', text: [r.value, r.where].filter(Boolean).join(' · ') }),
      h('span', { class: 'bn-ml', text: r.limit || '' }))),
    misses.length ? h('li', { class: 'bn-miss' }, h('details', { class: 'bn-fwhy', 'data-fk': 'bench-measures-why' }, h('summary', { text: 'Why' }), misses.map((x) => h('p', { text: L.cap(x) })))) : null);
  }
  /** A take at the game's size, once and twice (null where that size is not known or is large). */
  function small(c) {
    const g = c.game && c.game.w && c.game.h ? c.game : c.painted;
    if (!g || !g.w || !g.h || Math.max(g.w, g.h) > 64) return null;
    const m = c.painted ? { w: c.painted.w, h: c.painted.h } : { w: g.w, h: g.h };
    return h('span', { class: 'bn-pick1x', 'aria-hidden': 'true' }, h('span', null, X.pic(c.src, 0, { w: g.w, h: g.h, m }), '×1'), h('span', null, X.pic(c.src, 0, { w: g.w * 2, h: g.h * 2, m }), '×2'));
  }
  /** The pick on the stage: the review's takes large in a row, each with its number and at ×1 and ×2. */
  function pickRow(V) {
    const dec = V.dec;
    const cards = dec.data.cards;
    const sel = S.sel[dec.id] || null;
    const count = Math.max(1, Math.min(cards.length, 3));
    const room = Math.max(90, Math.min(320, Math.floor((el.stage.clientWidth - 48) / count) - 26));
    // each card's take in the run's data (the same key), for its art measure
    const p = V.lane ? B.pickedFrom(V.T, V.lane, V.chip.col) : null;
    const takeOf = (c) => (p ? p.cell.takes.find((t) => t.key === c.key) || null : null);
    let most = 0;
    const row = h('div', { class: 'bn-picks', role: 'group', 'aria-label': 'Takes' }, cards.map((c, i) => {
      const w = c.painted ? c.painted.w : 0;
      const hh = c.painted ? c.painted.h : 0;
      // a whole number of times larger where it fits so (crisp), else brought down to the room
      const k = w && hh ? AV.fitScale(w, hh, room, room) : 0;
      most = Math.max(most, k);
      const big = k ? X.pic(c.src, 0, { w: Math.round(w * k), h: Math.round(hh * k), m: { w, h: hh } }) : X.pic(c.src, room);
      const mine = c.key === sel;
      const t = takeOf(c);
      const tip = [c.missing ? 'Not on this machine' : '', c.facts, t && t.art ? t.art.text : '', t && t.label ? t.label : ''].filter(Boolean).join('; ');
      const long = 'Take ' + (i + 1) + (tip ? ': ' + tip : '') + (mine ? ', chosen' : '');
      // the grid over each take, Auto on its art pixel (painted larger than the sprite it makes); no ruler in a row of them;
      // its tick or miss for the clean on its corner, a miss never hiding it
      return h('div', { class: 'bn-pickc' + (mine ? ' is-on' : '') },
        h('button', { class: 'bn-pickb', type: 'button', 'aria-pressed': String(mine), 'aria-keyshortcuts': i < 9 ? String(i + 1) : null, 'aria-label': long, title: ['Select take ' + (i + 1) + (i < 9 ? ' (' + (i + 1) + ')' : ''), tip].filter(Boolean).join(' · '), disabled: Boolean(c.missing) || deciding.has(dec.id), 'data-fk': 'bench-take-' + (i + 1), 'data-take': c.key, on: { click: () => { if (deciding.has(dec.id) || !activeReview(dec.id, dec.data.review)) return; S.sel[dec.id] = c.key; draw(); } } },
          AV.marks(K, CK, big, { w, h: hh, art: AV.artCell(c.painted, c.game) }, { grid: false, noRuler: true }), artBadge(t)),
        h('span', { class: 'bn-picklabel' }, mine ? ic('check', 14) : null, 'Take ' + (i + 1) + (c.missing ? ' · unavailable' : '')),
        small(c));
    }));
    const old = el.view.querySelector('.bn-pickset');
    const scroll = old && old.getAttribute('data-review') === dec.id ? old.scrollTop : 0;
    const set = h('div', { class: 'bn-pickset', 'data-review': dec.id },
      h('h2', { text: sel ? 'Take ' + (cards.findIndex((c) => c.key === sel) + 1) + ' selected' : 'Choose a take · ' + cards.length }),
      dec.data.ignored ? h('p', { class: 'bn-alert', role: 'status', text: dec.data.ignored }) : null,
      [dec.data.cut, dec.data.beside].filter(Boolean).map((m) => h('details', null, h('summary', { text: m.say }), h('p', { text: m.long }))), row);
    K.keepFocus(el.view, () => fill(el.view, set));
    set.scrollTop = scroll;
    if (set.contains(document.activeElement)) document.activeElement.scrollIntoView({ block: 'nearest' });
    marksTools(most, false);
    film([], null);
    const chosen = cards.find((c) => c.key === sel) || null;
    caption(null);
    facts([cards.length + ' takes', dec.data.cut?.say, cards[0] && cards[0].painted ? cards[0].painted.w + '×' + cards[0].painted.h : null, chosen ? artFact(takeOf(chosen)) : null]);
  }
  /** Two runs' results side by side: A the run chosen in Runs, B the one on show. */
  function compareRow(V) {
    const a = B.laneOf(V.T, S.cmp);
    const faces = [B.besideTake(V.T, a, V.on), V.on.take || B.lastTake(V.T, V.lane)];
    // A pending pick has no result yet. Compare the provisional selection, never a different take.
    const pick = B.waiting(V.dec) === 'pick' && V.dec.data;
    const index = pick && pick.cards ? pick.cards.findIndex((c) => c.key === S.sel[V.dec.id]) : -1;
    if (index >= 0) {
      const card = pick.cards[index];
      faces[1] = { src: card.src, measured: card.game && card.game.w && card.game.h ? card.game : card.painted };
    }
    const sized = faces.map((f) => (f && f.measured && f.measured.w && f.measured.h ? f.measured : null));
    // one scale for both sides, the one the larger fits at, so their sizes and rulers compare
    // on the zoom's own ladder (the art viewer's), so a zoom from here steps on from it
    const side = Math.max(60, Math.min(360, Math.floor((el.stage.clientWidth - (el.stage.clientWidth < 650 ? 148 : 220)) / 2)));
    const ks = sized.map((m) => (m ? AV.fitScale(m.w, m.h, side, side) : 0)).filter((k) => k > 0);
    const k = ks.length ? Math.min(...ks) : 0;
    const one = (lane, letter, f, m) => {
      const src = f && L.tileOf(f).src;
      const pic = f && f.sound && X.soundAt ? sound(f.sound) : src && k && m ? X.pic(src, 0, { w: Math.round(m.w * k), h: Math.round(m.h * k), m }) : X.face(f ? L.takeKind(f) : 'image', src, Math.min(280, side));
      return h('figure', { class: 'bn-cmpc' },
        h('figcaption', { class: 'bn-cmph' }, h('span', { class: 'bn-ab' + (letter === 'B' ? ' is-b' : ''), text: letter }), lane ? L.runTag(lane.n) : '', letter === 'B' && index >= 0 ? ' · Take ' + (index + 1) : ''),
        src && m ? AV.marks(K, CK, pic, { w: m.w, h: m.h }, { grid: false, noRuler: rendered() }) : pic,
        h('span', { class: 'bn-cmpm', text: f ? L.measuredWords(f.measured) : 'Not in this run' }));
    };
    fill(el.view, h('div', { class: 'bn-cmp', 'data-fk': 'bench-compare' }, one(a, 'A', faces[0], sized[0]), one(V.lane, 'B', faces[1], sized[1])),
      h('button', { class: 'btn btn-sm bn-endcmp', type: 'button', 'data-fk': 'bench-end-compare', on: { click: () => { endCompare(); } } }, ic('x', 13), 'Back to runs'));
    facts([partName(V)]);
    // no size to measure (two sounds, a model's shot): no ruler and no grid
    if (k > 0) marksTools(k, !rendered());
  }
  /** A failed step's box at the stage's top right: what went wrong in a few words (its code in the tooltip), its numbers, and the CLI's sentence behind Why. */
  function failBox(V, cell, read) {
    const asked = V.D && V.D.dock && V.D.dock.facts ? V.D.dock.facts.size : null;
    const why = B.failReason(cell, read, asked);
    return h('div', { class: 'bn-fail', 'data-fk': 'bench-failed', role: 'group', 'aria-label': 'Failed' },
      h('p', { class: 'bn-fhead', title: why && why.code ? why.code : null }, ic('alert', 14), h('b', { text: why ? why.head : 'Failed' })),
      why && why.numbers ? h('p', { class: 'bn-fnum', 'data-fk': 'bench-failed-numbers', text: why.numbers }) : null,
      why && why.words ? h('details', { class: 'bn-fwhy' }, h('summary', { text: 'Why' }), h('p', { text: why.words })) : null);
  }
  /** What the stage reads of a run: its cells, what it was started with and its result, with the runs it kept stages from. */
  function readOf(T, run, seen = {}) {
    const l = run && !seen[run] ? B.laneOf(T, run) : null;
    if (!l) return seen;
    seen[run] = [l.cells, l.entry, l.stopAt, l.result];
    for (const c of l.cells) if (c && c.madeIn) readOf(T, c.madeIn, seen);
    return seen;
  }
  async function drawStage(V) {
    const { T, lane, chip, dec, on } = V;
    const s = shown(V);
    const w = B.waiting(dec);
    const pickHere = w === 'pick' && chip && chip.id !== 'result' && lane && lane.cells[chip.col] && lane.cells[chip.col].state === 'pick' && dec.data && dec.data.cards;
    // the review's own pictures and model, while the result it is of is the one on show
    const resultData = chip && chip.id === 'result' && dec && dec.kind === 'approval' && dec.data && (dec.data.sprite || dec.data.model) && V.reviewed === on.name ? dec.data : null;
    // the run's results, and how each was answered, follow the run without drawing the stage again
    if (chip && chip.id === 'result') film(on.all.map((r) => r.take), on.take, null, null, on.all);
    else if (S.cmp) film([], null);
    // only a pick's cards and two runs side by side are sized from the stage's width: the art viewer follows it by itself,
    // and drawing it again would lose the owner's zoom
    // of the thing's history only what shows here: a step of another run, or which run the game loads, never draws it
    // again (the zoom, the model's view and the sound's place would be lost)
    const key = JSON.stringify([readOf(T, S.run, readOf(T, S.cmp)), lane ? lane.run : null, chip ? [chip.id, chip.state] : null, s.on ? s.on.holder + takeId(s.on) : null, on.take ? [on.name, takeId(on.take), on.state] : null, s.takes.map((t) => takeId(t) + (t.current ? '*' : '') + (t.art ? (t.art.ok ? '+' : '-') : '')), pickHere ? [S.sel[dec.id], deciding.has(dec.id), dec.data.review, dec.data.ignored, dec.data.cut, dec.data.beside] : null, resultData ? [resultData.sprite, resultData.model, resultData.placed, resultData.now] : null, S.cmp, S.cmp || pickHere ? Math.round(el.stage.clientWidth / 40) : null], (k, v) => (k === 'stream' ? undefined : v));
    if (key === S.keys.stage) return;
    S.keys.stage = key;
    // a sound the new stage shows too plays on (sound()); one it does not is stopped as soon as the stage is laid out
    live.had = live.sounds.splice(0);
    const held = live.had.length ? document.activeElement : null;
    letGo();
    const laid = layStage(V, { s, pickHere, resultData, key });
    for (const it of live.had.splice(0)) it.view.stop();
    if (held instanceof HTMLElement && held.isConnected && held !== document.activeElement) held.focus({ preventScroll: true });
    await laid;
  }
  /** Lay out what the stage shows (drawStage decided it): everything but a picture still loading is there when it returns. */
  async function layStage(V, { s, pickHere, resultData, key }) {
    const { T, lane, chip, dec, on } = V;
    el.facts.textContent = '';
    caption(null);
    if (S.cmp && lane) return compareRow(V);
    if (pickHere) return pickRow(V);
    if (!lane) return fill(el.view, say('clock', 'No run yet'));
    if (chip.id === 'result') {
      const face = on.take;
      const gc = B.gameCol(T);
      // the game with this very result on it (a part's own, never another's)
      const scene = gc >= 0 && gc !== on.col ? B.madeCell(T, lane, gc).cell?.takes.find((t) => t.current && t.src && face && (t.item || null) === (face.item || null)) : null;
      const standing = on.state === 'set aside' ? { text: 'Set aside', warn: true } : on.title && on.state === 'approved' ? 'Approved' : null;
      if (resultData && resultData.model) {
        model(resultData.model.src, B.takeWord(face));
        return facts([partName(V), standing]);
      }
      if (resultData && resultData.sprite && resultData.sprite.src) {
        const sp = resultData.sprite;
        // the result take's own measure says whether it is opaque (a texture Tile is offered for)
        const views = [viewOf('art', 'Art', sp.src, { w: sp.w, h: sp.h, alpha: face && face.measured ? face.measured.alpha : null })];
        const clip = resultData.clip || face?.clip;
        if (clip && clip.frames > 1) {
          views[0].label = 'Playback';
          views.push(sheetOf(views[0], clip));
        }
        const place = resultData.placed;
        if (place && place.src) views.push({ id: 'game', label: place.plain ? 'Placed' : 'In scene', long: place.long, alt: place.caption, src: place.src, w: place.w, h: place.h, tile: false, grounds: false, cell: null });
        // The installed file can have different dimensions from the proposed replacement.
        if (resultData.now && resultData.now.src) views.push(viewOf('now', 'Current', resultData.now.src, null, { long: resultData.now.long }));
        // Do not leave the old picture behind an active decision while Current is decoding.
        const approve = el.top.querySelector('[data-fk="bench-approve"]');
        const enable = approve && !approve.disabled;
        if (enable) approve.disabled = true;
        fill(el.view);
        const ok = (await Promise.all(views.map(sized))).filter(Boolean);
        if (S.keys.stage !== key || !el.root.isConnected) return;
        if (!ok.some((v) => v.id === 'art')) return fill(el.view, say('image-off', 'Result does not load'));
        if (enable && !deciding.has(dec.id)) approve.disabled = false;
        const k = resultData.scale && resultData.scale.k ? resultData.scale.k : 0;
        const av = viewer(ok, 'art', k > 1 ? { k, long: resultData.scale.words || 'At the game\'s scale' } : null);
        if (clip) clips.art = { clip, src: sp.src, take: B.takeWord(face) };
        if (scene?.clip && place?.src && place.w === scene.measured?.w && place.h === scene.measured?.h) {
          clips.game = { clip: scene.clip, src: place.src, take: B.takeWord(scene) };
        }
        playOn(av, 'art');
        // the same facts line as once it is approved: what the result take measured, else what the review says
        live.resultFacts = (id) => {
          const v = ok.find((v) => v.id === id);
          if (id === 'now' && v) return facts(['Currently in game', v.w + '×' + v.h]);
          if (id === 'game') return facts([place.plain ? 'On a plain background' : 'Scene preview', place.caption]);
          facts([...B.titled(on.title, face && face.measured ? L.measuredWords(face.measured) : String(resultData.measured || sp.w + '×' + sp.h)), resampledFact(face), standing]);
        };
        live.resultFacts(av.state().view);
        return;
      }
      // a run that stopped at a step, or set its result aside with nothing made: said so, never "not made yet"
      if (chip.state === 'out') return fill(el.view, say('stop', lane.stopAt ? 'No result: stopped early' : 'No result'));
      if (!face) return fill(el.view, say(chip.state === 'aside' ? 'x' : 'clock', chip.state === 'aside' ? 'Set aside' : 'Not made yet'));
      // the result's picture on the game: the place beside the step it comes from (a size's own), else the stage that places it
      const cell = lane.cells[on.col];
      const part = cell && cell.parts ? cell.parts.find((p) => p.step !== face.step && p.item && p.item === face.item && (p.takes || []).some((t) => t.src && t.scale)) : null;
      const placed = part ? part.takes.find((t) => t.current) || null : scene;
      if (placed?.clip && placed.src) clips.game = { clip: placed.clip, src: placed.src, take: B.takeWord(placed) };
      const more = face.src && placed && placed.src ? [await sized({ id: 'game', label: 'In game', alt: 'In the game', src: placed.src, w: placed.measured && placed.measured.w ? placed.measured.w : 0, h: placed.measured && placed.measured.h ? placed.measured.h : 0, tile: false, grounds: false })].filter(Boolean) : [];
      await showTake(face, 'Art', more);
      if (live.av && more.length) live.av.el.dataset.views = String(live.views.length);
      facts([...B.titled(on.title, L.measuredWords(face.measured)), standing]);
      return;
    }
    const cell = s.cell;
    // the stage a run stopped at says so on the facts line
    const stop = chip.stop ? { text: 'Stopped here', warn: true } : null;
    if (chip.state === 'out') {
      film([], null);
      return fill(el.view, say('circle', 'Not in this run'));
    }
    if (chip.state === 'brought' && chip.brought) {
      // what was brought in for this stage at the start: its picture, where it came from
      film([], null);
      const b = chip.brought;
      if (!b.src) return fill(el.view, say('download', 'Brought'));
      await showTake({ src: b.src, measured: null, output: b.port }, chip.title + ' · brought');
      const from = b.n ? L.runTag(b.n) + (b.take ? ' · take ' + b.take : '') : b.path || null;
      const v = live.av ? live.views[0] : null;
      facts(['Brought', v && v.w ? v.w + '×' + v.h : null, from]);
      return;
    }
    if (cell && cell.check && !s.takes.length) {
      // a check: the picture it measured (the stage before it), its measures on the stage
      film([], null);
      const before = B.readTake(T, lane, chip.col);
      // the subject's box it measured, drawn on that picture (in its pixels; none from a check that keeps none)
      const box = Array.isArray(cell.box) && cell.box.length === 4 ? cell.box : null;
      if (before) await showTake(before, chip.title, [], { box });
      else fill(el.view, say('check', chip.title));
      el.view.append(measures(cell, Boolean(box && before)) || '');
      facts([cell.check.outcome === 'skipped' ? 'Not checked' : L.checkWords(cell.check, cell.failed).words,
        cell.boxFrame ? 'Frame ' + cell.boxFrame : null, box ? 'Subject ' + box[2] + '×' + box[3] + ' px' : null, stop]);
      return;
    }
    if (chip.state === 'fail' && !s.takes.length) {
      // a failed step: the picture it read; what went wrong in a few words (its code in the tooltip), its numbers, and the
      // CLI's sentence behind Why
      film([], null);
      const read = B.readTake(T, lane, chip.col);
      if (read) await showTake(read, chip.title);
      else fill(el.view, say('alert', 'Failed'));
      el.view.append(failBox(V, cell, read));
      if (read) facts([read.brought ? 'Brought' : 'Read', L.measuredWords(read.measured)]);
      return;
    }
    film(s.takes, s.on, s.views, s.pk);
    if (!s.on) {
      const m = cell ? B.cellMark(cell) : 'not';
      return fill(el.view, say(m === 'skip' ? 'x' : m === 'now' ? 'clock' : m === 'fail' ? 'alert' : 'circle', m === 'skip' ? 'Skipped' : m === 'now' ? 'At work' : m === 'fail' ? 'Failed' : 'Not yet'));
    }
    const n = s.takes.indexOf(s.on) + 1;
    // a view by its name; a take by its number where there are several, "picked" only for the one this run's pick took
    const name = s.views ? s.views[n - 1].name : s.takes.length > 1 ? 'Take ' + n + (B.isPicked(s.pk, s.on) ? ', picked' : '') : null;
    // a picture placed on the game's capture with a close view of it: both, the close view first
    const inset = cell && cell.evidence && !s.views ? B.insetOf(s.on, s.cell ? s.cell.takes : []) : null;
    await showTake(s.on, chip.title + (s.views ? ' · ' + name : s.takes.length > 1 ? ' · take ' + n : ''), [], { views: Boolean(s.views), inset });
    const step = V.D && V.D.dock.steps.find((x) => x.id === s.on.step);
    if (step && step.stepType === 'sprite.clean' && s.on.src && !s.picked && !s.on.clip) await compareClean(B.readTake(T, lane, chip.col), s.on);
    caption(s.on);
    // a stage that made something and then failed (a rig its check refused): what it made, and why it failed
    if (cell && cell.state === 'failed' && cell.error) el.view.append(failBox(V, cell, null));
    if (cell && cell.evidence && !s.views) {
      // a picture of the thing on the game's capture: the facts line says the thing, at the scale it was placed
      const thing = B.readTake(T, lane, chip.col);
      facts([name, thing ? L.measuredWords(thing.measured) : null, s.on.scale ? '×' + s.on.scale + ' in game' : 'in game', stop]);
      return;
    }
    const what = s.on.item ? L.sizeFull(s.on.item) : name || (s.picked ? 'Picked take' : step && step.alone ? 'Single take' : chip.title);
    facts([what, L.measuredWords(s.on.measured), resampledFact(s.on), artFact(s.on), ...B.besideOf(s.on, s.cell ? s.cell.takes : []).map((o) => '+ ' + o), stop]);
  }

  // -------------------------------------------------------------------------------------------- drawing
  let drawing = false;
  let again = false;
  /** How many times another address was waited on: a draw begun before the latest wait leaves its loading stage. */
  let waits = 0;
  /** The stage while an address's data comes: a spinner, no strip, no film, no facts. */
  function loadingStage(name) {
    fill(el.strip);
    fill(el.more);
    el.facts.textContent = '';
    caption(null);
    film([], null);
    fill(el.view, h('div', { class: 'bn-empty bn-loading', role: 'status', 'aria-label': 'Loading ' + (name || 'the thing') }, h('span', { class: 'spin', 'aria-hidden': 'true' })));
  }
  /** Draw what changed: the top bar, the strip row, the stage, the panel. */
  async function draw() {
    if (drawing) {
      again = true;
      return;
    }
    drawing = true;
    const mine = waits;
    try {
      const V = now();
      if (!V.T) {
        el.root.removeAttribute('data-loading');
        letGo();
        fill(el.view, say('alert', 'Not here'));
        return;
      }
      if (!V.chip || !V.chips.some((c) => c.id === S.chip)) S.chip = V.lane ? B.firstStage(V.T, V.lane) : 'result';
      const W = now();
      readReview(W);
      if (B.waiting(W.dec) === 'pick' && !W.dec.data?.cards?.some((c) => !c.missing && c.key === S.sel[W.dec.id])) delete S.sel[W.dec.id];
      // the result on show stays while the run changes: only the owner's own press shows another
      if (W.chip?.id === 'result') S.part = W.on.name;
      drawTop(W);
      drawStrip(W);
      // the page's one filled button: the top bar's where it has one (Approve, Pick this), else Note
      const pick = B.waiting(W.dec) === 'pick' && W.dec.data;
      const selection = pick && pick.cards ? pick.cards.findIndex((c) => c.key === S.sel[W.dec.id]) + 1 : 0;
      panel.draw({ T: W.T, lane: W.lane, D: W.D, asked: W.asked, listening: W.listening, chip: W.chip, take: shown(W).on, on: W.on, asks: B.askedOn(W.dec, W.on), selection, dec: W.dec, filled: Boolean(el.top.querySelector('.btn-primary')) });
      await drawStage(W);
      if (W.chip?.id === 'result' && mine === waits) drawTop(W);
      live.timing?.();
      const slot = panel.el.querySelector('.bn-action-slot');
      const orientation = W.lane?.cells.some((cell) => cell?.takes?.some((t) => t.current && t.output === 'model' && t.label === 'Front unconfirmed'));
      if (orientation && live.model && !el.view.querySelector('.bn-front-status')) {
        el.view.append(h('span', { class: 'bn-front-status', role: 'status' }, ic('alert', 14), 'Front unconfirmed'));
      }
      if (live.model && slot && actions.parentNode !== slot) slot.append(actions);
      // another address was asked for while this stage drew (its pictures load): its loading stage stays, never this
      // run's stage under that address
      if (mine !== waits) {
        S.keys = {};
        loadingStage(null);
        return;
      }
      if (S.preview && S.preview === S.run && W.chip && W.chip.id === 'result' && !S.cmp) {
        S.preview = null;
        if (live.av) live.av.show('game');
      }
      if (S.jump && W.chip?.id === B.stageOfRequest(W.T, S.jump.q)) {
        const { q, word } = S.jump;
        S.jump = null;
        const view = Object.keys(clips).find((id) => clips[id].take === word);
        if (q.spriteFrame && view && live.av) {
          if (live.clipView !== view) live.av.show(view);
          live.clip?.seek(q.spriteFrame - 1);
        } else if (q.modelClip && live.model && word === live.modelTake) {
          live.model.showPose?.(q.modelClip, q.modelTimeMs);
        } else X.say('The original take is unavailable', true);
      }
      el.root.removeAttribute('data-loading');
      el.root.setAttribute('data-drawn', String(Number(el.root.getAttribute('data-drawn') || 0) + 1));
    } finally {
      drawing = false;
      if (again) {
        again = false;
        draw();
      }
    }
  }
  function endCompare() {
    S.cmp = null;
    S.tab = 'runs';
    draw();
    panel.el.querySelector('.bn-cmpbtn')?.focus();
  }
  // F2 writes a note, Escape closes it, Ctrl+Enter sends it; the keys 1 to 9 choose a take of a pick on the stage
  document.addEventListener('keydown', (ev) => {
    if (!el.root.isConnected || !S.thing) return;
    if (ev.defaultPrevented || ev.isComposing || document.querySelector('dialog[open]')) return;
    const t = ev.target instanceof HTMLElement ? ev.target : null;
    if (t?.closest('[role="menu"],[role="dialog"]:not(.bn-snap),.bn-viewpop,.bn-gndpop')) return;
    const N = panel.kit();
    if (N && N.snap.open) {
      if (ev.repeat) return;
      if (ev.key === 'Escape') {
        ev.preventDefault();
        N.close(true);
      } else if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) {
        ev.preventDefault();
        N.send();
      }
      return;
    }
    if (t?.closest('input,textarea,select,[contenteditable]')) return;
    if (ev.key === 'Escape' && S.cmp && !ev.repeat) {
      ev.preventDefault();
      endCompare();
      return;
    }
    if (ev.key === 'F2') {
      ev.preventDefault();
      if (!ev.repeat) panel.openNote();
      return;
    }
    // Space plays or pauses what the stage plays, as its Play says: a clip, a model's clip, a sound (of two, the one played
    // last). On a button Space presses the button, but not the one of what shows already: pressing it would do nothing.
    const plays = live.clip ? () => live.clip.box.querySelector('[data-fk="clip-play"]').click() : live.model ? () => live.model.key(' ') : live.sounds.length ? () => (live.sounds.find((it) => it.src === live.heard) || live.sounds[0]).view.key(' ') : null;
    if (ev.key === ' ' && plays && !ev.ctrlKey && !ev.metaKey && !ev.altKey && !ev.shiftKey && (!t?.closest('button,a,summary') || t.closest('.bn-pose,.bn-film [aria-pressed="true"],.bn-chip[aria-pressed="true"]'))) {
      ev.preventDefault();
      if (!ev.repeat) plays();
      return;
    }
    if (live.clip && !ev.defaultPrevented && !ev.ctrlKey && !ev.metaKey && !ev.altKey && !ev.shiftKey &&
      (!t || t === document.body || el.stage.contains(t)) && !t?.closest('input,textarea,select,[contenteditable],[role="menu"],.bn-film')) {
      const pose = t?.closest('.bn-pose');
      if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(ev.key)) {
        ev.preventDefault();
        const n = clips[live.clipView].clip.frames;
        const i = ev.key === 'Home' ? 0 : ev.key === 'End' ? n - 1 : (live.clip.state().frame + (ev.key === 'ArrowRight' ? 1 : -1) + n) % n;
        live.clip.seek(i);
        if (pose) el.play.querySelector('[data-pose="' + (i + 1) + '"]')?.focus();
        return;
      }
    }
    // + and - zoom the picture on the stage and 0 fits it, wherever the focus is but a field (the stage's own keys first)
    const z = { '+': 1, '=': 1, '-': -1, _: -1, 0: 0 }[ev.key];
    if (z !== undefined && live.av && !ev.defaultPrevented && !ev.ctrlKey && !ev.metaKey && !ev.altKey && !(t && t.closest('input,textarea,select,[contenteditable],[role="menu"]'))) {
      ev.preventDefault();
      if (z) live.av.zoom(z > 0 ? 1 : -1);
      else live.av.fit();
      return;
    }
    if (!ev.repeat && !ev.shiftKey && /^[1-9]$/.test(ev.key) && !ev.ctrlKey && !ev.metaKey && !ev.altKey && !(t && t.matches('input,textarea,select,[contenteditable]'))) {
      const b = el.view.querySelector('[data-fk="bench-take-' + ev.key + '"]');
      if (b instanceof HTMLButtonElement && !b.disabled) {
        ev.preventDefault();
        b.click();
        const again = el.view.querySelector('[data-fk="bench-take-' + ev.key + '"]');
        if (again instanceof HTMLElement) again.focus();
      }
    }
  });
  let resizeT = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeT);
    resizeT = window.setTimeout(() => {
      if (el.root.isConnected && S.thing && el.view.querySelector('.bn-picks,.bn-cmp')) {
        S.keys.stage = '';
        draw();
      }
    }, 150);
  });

  return {
    el: el.root,
    /** Draw the bench for a thing (`params.id`) and run (`params.run`, else the one it opens on) from the Workshop's answers. */
    draw(box, got, params) {
      if (el.root.parentNode !== box) fill(box, el.root);
      if (S.thing !== params.id) {
        S.thing = params.id;
        S.chip = null;
        S.take = null;
        S.part = null;
        S.cmp = null;
        S.tab = 'notes';
        S.keys = {};
      }
      const run = got && got.run ? got.run : '';
      if (S.run !== run) {
        S.run = run;
        S.jump = null;
        S.preview = null;
        S.chip = null;
        S.take = null;
        S.part = null;
        S.cmp = null;
        S.keys = {};
      }
      S.got = got;
      S.params = params;
      return draw();
    },
    /**
     * Another address asked for (another thing, or another run of this one): its name, its run's tag where the page
     * knows it, and a loading stage and panel at once, never the last address's run under the new one while its data
     * comes.
     */
    waiting(id, name, run) {
      const same = id === S.thing;
      if (!S.thing || (same && (!run || run === S.run))) return;
      waits += 1;
      const known = same && run ? B.laneOf(now().T, run) : null;
      const tag = el.top.querySelector('.bn-rtag');
      if (tag && known) tag.textContent = L.runTag(known.n);
      if (el.root.hasAttribute('data-loading')) return;
      el.root.setAttribute('data-loading', '');
      viewOpen(false);
      gndOpen(false);
      navOpen(false);
      asideClose(false);
      tipClose();
      letGo();
      S.keys = {};
      const b = el.top.querySelector('.bn-runchip b');
      if (b && !same) b.textContent = name || '…';
      for (const x of el.top.querySelectorAll((known ? '' : '.bn-rtag, .bn-dot, ') + '.bn-mid>.pill:not(.bn-runchip), .bn-picks-by, .bn-decision-word, .top-actions .tsep, .top-actions>.btn')) x.remove();
      loadingStage(name);
      // the panel too: never the last address's notes and counts under this one
      panel.close();
      panel.loading();
    },
    leave() {
      viewOpen(false);
      gndOpen(false);
      asideClose(false);
      tipClose();
      letGo();
      S.thing = '';
      S.keys = {};
      panel.close();
    },
    openRun: (T) => B.openRun(T),
    reviewOf,
    isOpen: () => Boolean(S.thing) && el.root.isConnected,
  };
};
