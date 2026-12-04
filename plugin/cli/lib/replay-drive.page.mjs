// The functions ./replay-drive.mts sends into a game's page (page.evaluate) to replay an input recording through the
// playtest kit's window.__playtest.recording. Each is self-contained (its text is what ships), and stays JavaScript so
// the text that ships is the text written here; replay-drive.page.d.mts declares their types.

/** In the page: whether the kit can replay an input recording here (its capability and the game's adapter), or why not. */
export const capabilityInPage = function capabilityInPage() {
  const k = window.__playtest;
  if (!k || typeof k.discover !== 'function') return { ok: false, error: 'there is no playtest kit on the page' };
  const d = k.discover();
  const cap = d && d.capabilities ? d.capabilities.inputRecording : undefined;
  if (!cap || !k.recording) return { ok: false, error: 'this build\'s playtest kit is older than input recording (pixelriver kit add updates it)' };
  if (cap.version !== 1) return { ok: false, error: `the kit's input recording is version ${cap.version}, not 1` };
  if (!cap.adapter) return { ok: false, error: 'this build defines no input adapter (definePlaytest({ input }))' };
  return { ok: true, adapter: cap.adapter, clock: d.clock };
};

/** In the page: put the kit into replay mode with the trace (it checks the trace against the game first). */
export const replayBeginInPage = function replayBeginInPage(arg) {
  return window.__playtest.recording.replay(arg.trace, { allowControls: arg.allowControls });
};

/** In the page: n fixed steps (each one hands the kit's replay the inputs of its boundary first). */
export const replayTickInPage = function replayTickInPage(n) {
  return window.__playtest.tick(n);
};

/** In the page: the checkpoints the replay read since index `since`, and what stopped it, if anything. */
export const replayObservedInPage = function replayObservedInPage(since) {
  return window.__playtest.recording.observed(since);
};

/** In the page: the last inputs at the recorded end frame, then the final fingerprint. */
export const replayFinishInPage = function replayFinishInPage() {
  return window.__playtest.recording.finish();
};

/** In the page: end the replay before its recorded end (the driver stopped it): the game takes live input again. */
export const replayStopInPage = function replayStopInPage() {
  return window.__playtest.recording.stop();
};

/** In the page: the game's state projection (what a mismatch report keeps beside the fields that differ). */
export const replayStateInPage = function replayStateInPage() {
  const s = window.__playtest.state();
  return { clock: s.clock, game: s.game };
};
