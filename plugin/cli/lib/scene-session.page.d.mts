// Types for scene-session.page.mjs (the capture session's page code, whose text ships into the page). Imports only
// page-safe files: a .mts import would drag Node code into the page check. The page mark global
// (__pixelriverVariantsPage) is declared by scene-variants.page.d.mts, whose pageApply the session also sends.
import type { KnobInfo } from '../../kit/editor-core.js';

/** A knob as pageSessionDescribe reads it: limits and options null when it declares none. */
export type SessionKnob = Pick<KnobInfo, 'id' | 'type' | 'value' | 'base' | 'whilePaused' | 'sinks'> & { readOnly: boolean; min: number | null; max: number | null; options: KnobInfo['options'] | null };

/**
 * pageSessionDescribe's type, kept outside its text: no kit, a kit with no editor (its protocol version), or the
 * editor's knobs, refresh hook, clock and the page's mark.
 */
type PageSessionDescribeFn = () =>
  | { kit: false }
  | { kit: true; editor: false; protocol: number | null }
  | { kit: true; editor: true; protocol: number | null; editorVersion: number | null; knobs: SessionKnob[]; refresh: boolean; paused: boolean | null; page: string };
export declare const pageSessionDescribe: PageSessionDescribeFn;

/** pageFileValues' type: the file sink's values as the editor holds them now, with the page's mark, or a refusal. */
type PageFileValuesFn = (file: string) => { ok: false; error: string } | { ok: true; values: Record<string, unknown>; page: string | null };
export declare const pageFileValues: PageFileValuesFn;
