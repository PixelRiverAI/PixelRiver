import type { GameCatalog, GameObject } from './game-object-data.d.mts';
import type { ReviewKit } from './review-kit.page.mjs';
import type { ReviewView, ModelKitParts } from './review-media.page.mjs';
import type { WorkshopParts } from './workshop.page.mjs';

/** The existing Workshop provides its media tools. The page owns navigation and request transport. */
export interface ObjectWorkshopHost extends Pick<WorkshopParts, 'artViewer' | 'colourKit' | 'clip'> {
  root: HTMLElement;
  modelAt: (src: string) => ReviewView;
  models: Pick<ModelKitParts, 'wantThumb' | 'fillThumb' | 'stopThumbs'>;
  editor: (object: GameObject) => void;
  returning?: (object: GameObject) => boolean;
  /** Submit a brief to the agent. A null result means the request arrived. */
  ask: (brief: string) => Promise<string | null>;
}
export interface ObjectWorkshopApi {
  open(catalog: GameCatalog, path: string): void;
  cover(object: GameObject, badge: boolean): HTMLElement;
  stopCovers(): void;
  close(): void;
}
export declare const objectWorkshop: (kit: ReviewKit, host: ObjectWorkshopHost) => ObjectWorkshopApi;
