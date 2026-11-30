// Types for kit-hitches.page.mjs (the kit hitch reader's page code, whose text ships into the page): what pageRead
// takes and gives. Its own body stays untyped there: its text ships as it is. The kit's window global
// (window.__playtest) is the kit's, declared by plugin/kit/playtest-core.d.ts.

/** In the page: the kit's hitch report (window.__playtest.hitches), or { noKit: true } without a kit that has the ring. */
export declare const pageRead: (o: { since?: number; clear?: boolean }) => unknown;
