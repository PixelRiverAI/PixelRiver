import type { ReviewKit } from './review-kit.page.mjs';

export type SoundStyle = { label: string; description: string; colour: string };
export type SoundStep = {
  element: HTMLElement;
  sync: () => void;
  stop: () => void;
};
export declare const gameSound: (kit: ReviewKit, field: HTMLTextAreaElement) => SoundStep;
export declare function interviewSound(): {
  styles: readonly SoundStyle[];
  read: (text: string) => { label: string; details: string };
  choose: (label: string, text: string, limit: number) => string | null;
  render: (label: string) => Float32Array;
  mount: typeof gameSound;
};
export declare const SOUND_CSS: string;
