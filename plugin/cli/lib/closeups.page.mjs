// The close-ups' page code, functions whose text ships into the page: closeups.mts actorsAt passes rigSummaryProbe and
// rigCloseupProbe to page.evaluate, which ships their toString(). Node strips a .mts file's types by blanking them with
// spaces, so a typed function would ship the gaps: they stay JavaScript, typed by closeups.page.d.mts beside them and
// checked by tsconfig.page.json as page code. Each one's text is the arrow closeups.mts passed inline before it moved
// here, byte for byte.

/** In the page: the three probe's rig summary (every rig it samples). */
export const rigSummaryProbe = () => window.__pixelriverThree.rig.summary();

/** In the page: the three probe's close-up of rig `id` as it stands now, framed to fill `fill` of the frame height. */
export const rigCloseupProbe = ([id, fill]) => window.__pixelriverThree.rig.closeup(id, { fill, current: true });
