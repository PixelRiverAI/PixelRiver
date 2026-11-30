// The scene variants run's page code whose text ships into the page: scene-variants.mts passes pageApply and
// pageKitCall to page.evaluate (evalIn), which sends their toString(). Node strips a .mts file's types by blanking them
// with spaces, so a typed function would ship the gaps: these stay JavaScript, typed by scene-variants.page.d.mts
// beside them and checked by tsconfig.page.json as page code.

/** Set knobs in one batch (one refresh and paint), then mark the frame for a paint. `lost` when the page loaded again. */
export const pageApply = function pageApply(values) {
  const k = window.__playtest;
  if (!k || !k.editor) return { lost: true, results: [], page: null };
  const e = k.editor;
  const results = [];
  const all = () => {
    for (const id of Object.keys(values)) results.push(e.setKnob(id, values[id]));
    return {};
  };
  // an older kit's editor has no batch(): one refresh per knob then
  const out = typeof e.batch === 'function' ? e.batch(all) : all();
  if (typeof k.invalidate === 'function') k.invalidate();
  return { results, refreshError: out && out.refreshError ? out.refreshError : null, page: window.__pixelriverVariantsPage || null };
};

/** Call one of the playtest kit's methods with its arguments, or refuse when the kit has no such method. */
export const pageKitCall = ({ m, a }) => {
    const k = window.__playtest;
    return k && typeof k[m] === 'function' ? k[m](...a) : { ok: false, error: `no __playtest.${m}` };
  };
