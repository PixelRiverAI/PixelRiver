import type { GameCatalog, GameObject, ObjectScope } from './game-object-data.d.mts';
import type { objectImpact } from './object-impact.page.mjs';
import type { ReviewKit } from './review-kit.page.mjs';
import type { ReviewView, ModelKitParts } from './review-media.page.mjs';
import type { WorkshopParts } from './workshop.page.mjs';

type Pin = { object: string; view: string; digest: string };
export type ArtGuide = { el: HTMLElement; update(text?: string): void; selected(): Pin[] };

/** The existing Workshop provides its media tools. The page owns navigation and request transport. */
export interface ObjectWorkshopHost extends Pick<WorkshopParts, 'artViewer' | 'colourKit' | 'clip'> {
  root: HTMLElement;
  modelAt: (src: string) => ReviewView;
  models: Pick<ModelKitParts, 'wantThumb' | 'fillThumb' | 'stopThumbs'>;
  editor: (object: GameObject) => void;
  returning?: (object: GameObject) => boolean;
  /** How many decisions wait for the owner in the Workshop (its Assets' own count). */
  waiting: () => number;
  latest: () => Promise<GameCatalog | null>;
  /** Submit a brief to the agent. A null result means the request arrived. */
  ask: (brief: string, scope?: ObjectScope, art?: Pin[], saved?: (n: number) => void) => Promise<string | { review: true; error: string } | { uncertain: true; error: string } | null>;
  pin(mode: 'pin' | 'remove', pin: Pin): Promise<{ ok: true; look: GameCatalog['look'] } | { ok: false; error: string }>;
  impact: typeof objectImpact;
}
export interface ObjectWorkshopApi {
  draftsButton: HTMLButtonElement;
  reconnect(path: string): boolean;
  open(catalog: GameCatalog, path: string): void;
  cover(object: GameObject, badge: boolean): HTMLElement;
  artGuide(catalog: GameCatalog, object?: GameObject, view?: GameObject['views'][number], excluded?: Set<string>, remember?: () => void): ArtGuide;
  stopCovers(): void;
  close(): void;
}
export declare const objectWorkshop: (kit: ReviewKit, host: ObjectWorkshopHost) => ObjectWorkshopApi;
