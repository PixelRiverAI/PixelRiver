// The rig check's page code, a function whose text ships into the page: rig-probe.mts takeRigCloseups passes
// rigCloseupProbe to page.evaluate, which ships its toString(). Node strips a .mts file's types by blanking them with
// spaces, so a typed function would ship the gaps: it stays JavaScript, typed by rig-probe.page.d.mts beside it and
// checked by tsconfig.page.json as page code. Its text is the arrow rig-probe.mts passed inline before it moved here,
// byte for byte.

/** In the page: the three probe's close-up of rig `id`, framed to fill `fill` of the frame height. */
export const rigCloseupProbe = ([id, fill]) => window.__pixelriverThree.rig.closeup(id, { fill });
