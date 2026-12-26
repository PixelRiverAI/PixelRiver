// Types for editor-gizmo.js: move, rotate and scale gizmos shared by the window's Edit mode and the game's own.

export interface GizmoPoint { x: number; y: number }

/** Converts between game px, overlay px and the gameplay plane. */
export interface GizmoView {
  readonly plane?: 'xy' | 'xz';
  toScreen(world: GizmoPoint): GizmoPoint | null;
  toWorld(screen: GizmoPoint): GizmoPoint | null;
  toOv(gamePx: GizmoPoint): GizmoPoint;
  /** Overlay px per game px. */
  scale(): number;
  lastWpp?: number;
}

export interface GizmoOutline {
  center: GizmoPoint;
  corners: GizmoPoint[];
  world: { x: number; y: number; w: number; h: number; rotation: number };
}

export interface GizmoTransform {
  move?: boolean | 'x' | 'y';
  rotate?: boolean;
  resize?: boolean | 'x' | 'y' | 'uniform';
  minSize?: number;
  maxSize?: number;
  rotateRange?: [number, number];
}

export interface GizmoBasis {
  c: GizmoPoint;
  ax: GizmoPoint;
  ay: GizmoPoint;
  dx: GizmoPoint;
  dy: GizmoPoint;
  /** World units per overlay pixel at the centre. */
  wpp: number;
  local: boolean;
}

export type GizmoPart = 'x' | 'y' | 'xy' | 'ring' | 'sx' | 'sy' | 's';

export interface BoxHandle { kind: 'resize' | 'rotate'; sx?: number; sy?: number; at: GizmoPoint; from?: GizmoPoint }

export interface GizmoDrag {
  kind: 'move' | 'gizmo' | 'rotate' | 'resize';
  part?: GizmoPart;
  hd?: BoxHandle;
  rec: { x: number; y: number; w: number; h: number; rotation: number };
  w0: GizmoPoint;
  tf: GizmoTransform;
  basis?: GizmoBasis;
  p0?: GizmoPoint;
  measure?: string;
  snapGrid?: { x: number; y: number; step: number } | null;
  a0?: number;
  a1?: number;
  acc?: number;
  prevA?: number;
}

export interface DragOptions {
  plane?: GizmoView['plane'];
  snapMove?: boolean;
  snapRot?: boolean;
  snapScale?: boolean;
  moveStep?: number;
  rotStepDeg?: number;
  scaleStep?: number;
  /** The pointer in overlay px (the centre square scales by how far it moved). */
  pointer?: GizmoPoint | null;
  alt?: boolean;
  ctrl?: boolean;
}

export declare const G: { len: number; head: number; plane0: number; plane1: number; ring: number; box: number };
export declare const AXIS: { x: string; y: string; z: string; ring: string; hover: string; center: string };
export declare function secondAxis(plane?: GizmoView['plane']): 'Y' | 'Z';
export declare const GIZMO_EXPORTS: string[];
export declare function fmtN(v: number): string;
export declare function gizmoParts(tool: string, tf: GizmoTransform | undefined, locked?: boolean): GizmoPart[];
export declare function useLocal(tool: string, space: 'world' | 'local', tf: GizmoTransform | undefined): boolean;
export declare function gizmoBasis(o: GizmoOutline, local: boolean, view: GizmoView): GizmoBasis;
export declare function ringPoints(o: GizmoOutline, b: GizmoBasis, view: GizmoView, n?: number): GizmoPoint[];
export declare function gizmoHit(parts: GizmoPart[], o: GizmoOutline, b: GizmoBasis, p: GizmoPoint, view: GizmoView): GizmoPart | null;
export declare function drawGizmo(g: CanvasRenderingContext2D, args: { parts: GizmoPart[]; o: GizmoOutline; b: GizmoBasis; tool: string; live?: string | null; drag?: GizmoDrag | null }, view: GizmoView): void;
export declare function boxHandles(o: GizmoOutline, tf: GizmoTransform | undefined, scalePx?: number): BoxHandle[];
export declare function handleCursor(hd: BoxHandle | null, o: GizmoOutline): string;
export declare function dragPatch(d: GizmoDrag, w: GizmoPoint, opts: DragOptions): { x?: number; y?: number; w?: number; h?: number; rotation?: number };
