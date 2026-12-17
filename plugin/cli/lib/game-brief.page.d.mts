import type { ReviewKit } from './review-kit.page.mjs';
import type { BenchNote } from './bench.page.mjs';

export type GameFields = Record<string, string>;
export type BriefState = { editable: false; error?: string } | { editable: true; fields?: GameFields; digest: string };
export type PortableBrief = {
  schema: 'pixelriver.brief/1'; pitch: string; title?: string;
  quality: 'blockout' | 'crafted' | 'polished'; length: 'bite' | 'session' | 'journey' | 'custom'; minutes?: number;
  loop?: string; goal?: string; world?: string; camera?: string; players?: string; art?: string; styleId?: string;
  styleName?: string; styleDescription?: string; reference?: string; sound?: string; content?: string; constraints?: string;
  answers?: { question: string; answer: string }[];
  [key: string]: unknown;
};
export declare const gameBriefKit: () => {
  options: Record<string, readonly string[]>;
  limits: Record<string, number>;
  defaults: GameFields;
  maxQuestions: number;
  maxTargets: number;
  imagePromptLimit: number;
  imageLabelLimit: number;
  maxArtSuggestions: number;
  visualText: (s: string) => boolean;
  portableLimit: number;
  portable: (raw: string) => PortableBrief;
  importPortable: (raw: string) => GameFields;
  exportPortable: (fields: GameFields) => PortableBrief;
  portableText: (fields: GameFields) => string;
  playMinutes: (fields: GameFields) => string | undefined;
  text: (fields: GameFields) => string;
};
export declare const newGame: (kit: ReviewKit, choices: typeof gameBriefKit, token: string, onClose: () => void, project: () => string, nextReview: () => { title: string; to: string; button?: string } | undefined, targetSrc: () => string, notes: BenchNote) => {
  refreshTarget: () => void;
  open: () => Promise<void>;
  settings: (container: HTMLElement) => Promise<void>;
  hideSettings: () => void;
  close: () => void;
};
