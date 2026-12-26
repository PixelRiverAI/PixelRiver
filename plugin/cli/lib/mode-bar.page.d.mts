import type { ReviewKit } from './review-kit.page.mjs';

export type Mode = 'studio' | 'editor' | 'workshop';
export type ModeEntry = { id: string; label: string; group: string; detail?: string; keywords?: string; icon?: string; run(): void };
export type ModeHost = {
  title(): string;
  mode: Mode;
  go(mode: Mode): void;
  entries(): ModeEntry[] | Promise<ModeEntry[]>;
  settings?(): void;
  activity?(): void;
  drafts?: HTMLButtonElement;
  mark?: Node | null;
  projects?(): void;
};
export type ModeBarFn = (K: ReviewKit, host: ModeHost) => {
  root: HTMLElement;
  update(mode: Mode, count?: number): void;
  search(): void;
};
export declare const modeBar: ModeBarFn;
