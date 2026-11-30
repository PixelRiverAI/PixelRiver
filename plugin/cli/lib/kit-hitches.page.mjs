// The kit hitch reader's page code, a function whose text ships into the page: kit-hitches.mts passes pageRead to
// page.evaluate, which ships its toString(). Node strips a .mts file's types by blanking them with spaces, so a typed
// function would ship the gaps: it stays JavaScript, typed by kit-hitches.page.d.mts beside it and checked by
// tsconfig.page.json as page code. Its text is the arrow readKitHitches shipped before it moved here, byte for byte
// (its indentation included).

/** In the page: the kit's hitch report (window.__playtest.hitches), or { noKit: true } without a kit that has the ring. */
export const pageRead = (o) => {
    const k = globalThis.__playtest;
    return k && typeof k.hitches === 'function' ? k.hitches(o) : { noKit: true };
  };
