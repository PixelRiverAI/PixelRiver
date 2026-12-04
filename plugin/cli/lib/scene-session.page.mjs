// The capture session's page code whose text ships into the page: scene-session.mts passes these to page.evaluate,
// which sends their toString(). They stay JavaScript (Node blanks a .mts file's types with spaces, so a typed function
// would ship the gaps), typed by scene-session.page.d.mts beside them and checked by tsconfig.page.json as page code.

/**
 * The playtest kit and its editor as a fit needs them: the kit's protocol version, the editor's version, every knob
 * with its type, limits, options, value, base, sinks and whether it shows while paused, the refresh hook, the clock and
 * the page's mark (set once, so a page that loaded again is noticed).
 */
export const pageSessionDescribe = function pageSessionDescribe() {
  const k = window.__playtest;
  if (!k) return { kit: false };
  const protocol = typeof k.version === 'number' ? k.version : null;
  const e = k.editor;
  if (!e || typeof e.describe !== 'function' || typeof e.setKnob !== 'function') return { kit: true, editor: false, protocol };
  const d = e.describe();
  const knobs = [];
  for (const set of d.knobSets || []) {
    for (const kn of set.knobs || []) {
      knobs.push({
        id: kn.id, type: kn.type, value: kn.value, base: kn.base, whilePaused: kn.whilePaused !== false, readOnly: Boolean(kn.readOnly),
        min: typeof kn.min === 'number' ? kn.min : null, max: typeof kn.max === 'number' ? kn.max : null,
        options: Array.isArray(kn.options) ? kn.options : null, sinks: Array.isArray(kn.sinks) ? kn.sinks : [],
      });
    }
  }
  let paused = null;
  try {
    paused = typeof e.paused === 'function' ? Boolean(e.paused()) : null;
  } catch {
    paused = null;
  }
  window.__pixelriverVariantsPage = window.__pixelriverVariantsPage || Math.random().toString(36).slice(2);
  return { kit: true, editor: true, protocol, editorVersion: typeof d.version === 'number' ? d.version : null, knobs, refresh: Boolean(d.refresh), paused, page: window.__pixelriverVariantsPage };
};

/** What the editor says a file sink's file should hold now (editor.fileValues), or a refusal. */
export const pageFileValues = function pageFileValues(file) {
  const k = window.__playtest;
  const e = k && k.editor;
  if (!e || typeof e.fileValues !== 'function') return { ok: false, error: 'the editor has no fileValues()' };
  return { ok: true, values: e.fileValues(file), page: window.__pixelriverVariantsPage || null };
};
