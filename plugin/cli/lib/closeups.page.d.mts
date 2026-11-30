// Types for closeups.page.mjs (the close-ups' page code, whose text ships into the page): what rigSummaryProbe and
// rigCloseupProbe take and give. window.__pixelriverThree, which they read, is declared by three-probe.page.d.mts (the
// three probe creates it).
import type { RigCloseupShot, RigSummary } from './three-probe.page.mjs';

/** In the page: the three probe's rig summary (every rig it samples). */
export declare const rigSummaryProbe: () => RigSummary;

/** In the page: the three probe's close-up of rig `id` as it stands now, framed to fill `fill` of the frame height. */
export declare const rigCloseupProbe: (args: readonly [id: string, fill: number]) => RigCloseupShot;
