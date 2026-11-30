// Types for rig-probe.page.mjs (the rig check's page code, whose text ships into the page): what rigCloseupProbe takes
// and gives. window.__pixelriverThree, which it reads, is declared by three-probe.page.d.mts (the three probe creates it).
import type { RigCloseupShot } from './three-probe.page.mjs';

/** In the page: the three probe's close-up of rig `id`, framed to fill `fill` of the frame height. */
export declare const rigCloseupProbe: (args: readonly [id: string, fill: number]) => RigCloseupShot;
