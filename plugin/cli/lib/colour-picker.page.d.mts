// Types for colour-picker.page.mjs (PixelRiver's colour picker and its colour maths, whose text ships into a page).
// Imports only page-safe files.
import type { ReviewKit } from './review-kit.page.mjs';

/** A colour's red, green and blue, each 0 to 255. */
export type Rgb = { r: number; g: number; b: number };
/** A colour's hue (0 to 360), saturation and value (0 to 1). */
export type Hsv = { h: number; s: number; v: number };
/** What the picker is opened with: its first colour, and what it reports as the person moves and when it closes. */
export type ColourPickerOpts = { value?: string | null; onInput?: (hex: string) => void; onClose?: (hex: string) => void };
/** The picker `picker` returns: its popover element, open it under a button, close it, show a colour, the colour on show. */
export interface ColourPicker {
  readonly el: HTMLDivElement;
  show(from: HTMLElement | null, value?: string | null): void;
  close(refocus?: boolean): void;
  set(hex: string): void;
  value(): string;
  isOpen(): boolean;
}
/** What colourKit returns. */
export interface ColourKit {
  clamp(v: number, lo: number, hi: number): number;
  hexToRgb(hex: string): Rgb | null;
  rgbToHex(c: Rgb): string;
  rgbToHsv(c: Rgb): Hsv;
  hsvToRgb(c: Hsv): Rgb;
  parseColour(text: unknown): string | null;
  luminance(hex: string): number | null;
  recentWith(list: unknown, hex: string | null, most?: number): string[];
  readonly RECENT_KEY: string;
  picker(K: ReviewKit, opts?: ColourPickerOpts): ColourPicker;
}
export type ColourKitFn = () => ColourKit;
/** The colour kit, as a function whose text alone is all the page needs. */
export declare const colourKit: ColourKitFn;
