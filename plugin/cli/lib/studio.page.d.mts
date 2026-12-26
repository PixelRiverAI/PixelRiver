import type { ReviewKit } from './review-kit.page.mjs';
import type { ModeBarFn } from './mode-bar.page.mjs';
import type { objectWorkshop, ObjectWorkshopApi, ObjectWorkshopHost } from './object-workshop.page.mjs';
import type { WsLibraryAnswer } from './workshop.page.mjs';
import type { gameBriefKit, newGame } from './game-brief.page.mjs';

export type StudioParts = { bar: ModeBarFn; objects: typeof objectWorkshop; impact: ObjectWorkshopHost['impact']; studio: StudioFn; newGame: typeof newGame; gameBriefKit: typeof gameBriefKit };
export type StudioFn = (kit: ReviewKit, parts: StudioParts, host: {
  title(): string;
  planGame(): void;
  go(path: string): void;
  mark: Node | null;
  token: string;
  recent: HTMLElement;
  studio: HTMLElement;
  root: HTMLElement;
  turn: HTMLElement;
  play(id?: string): void;
  off(): string;
  media: Pick<ObjectWorkshopHost, 'models' | 'modelAt' | 'artViewer' | 'colourKit' | 'clip'>;
}) => {
  show(place: string, path?: string): void;
  cover: ObjectWorkshopApi['cover'];
  artGuide(excluded: Set<string>, remember: () => void): Promise<ReturnType<ObjectWorkshopApi['artGuide']>>;
  update(count: number): void;
  library(data: WsLibraryAnswer): void;
  reconnect: ObjectWorkshopApi['reconnect'];
  status(message: string): void;
};
export declare const studio: StudioFn;
