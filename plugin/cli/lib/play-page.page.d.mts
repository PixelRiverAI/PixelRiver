// Types for play-page.page.mjs (the Play window's browser app, whose text play-page.mts sends into the page) and the
// window global the app creates. Imports only page-safe files: a .mts import would drag Node code into the page check.
import type { CaptureGamePage } from './play-capture.page.mjs';
import type { EditorApi, EditorAppFn, GizmoModule, MenuGeo } from './play-editor.page.mjs';
import type { NoteKitFn } from './note-kit.page.mjs';
import type { NotesPanelFn } from './notes-panel.page.mjs';
import type { ReviewKit } from './review-kit.page.mjs';
import type { ModelKitFn } from './review-media.page.mjs';
import type { ModeBarFn } from './mode-bar.page.mjs';
import type { AutoNameTextFn } from './review-page.page.mjs';

declare global {
  interface Window {
    /**
     * The playtest window's hooks for checks and tests, set when the window's app boots (playApp): either capture
     * without opening the editor, the game's playtest kit (true when it answered, false when the game has none, null
     * while it is asked or still starting), the editor's state, the open tab and Mute (whether the game is muted, and
     * whether the game's own mute is linked through the kit's sound hook). Absent until then.
     */
    __pixelriverPlay?: Readonly<{ capture: () => ReturnType<CaptureGamePage>; canvas: () => Promise<unknown>; kit: () => boolean | null; editor: () => ReturnType<EditorApi['state']>; tab: () => string; sound: () => { muted: boolean; linked: boolean } }>;
  }
}

/**
 * playApp's type, kept outside its text: the function is sent as source text. Its parameters are what the page's one
 * script hands it: the review kit (KIT_SCRIPT), the page snapshot, the live editor, the gizmos (GIZMO_SCRIPT), the
 * namer of unnamed notes, the note kit, the 3D viewer's parts and the object menu's geometry (MENU_GEO_SCRIPT).
 */
export type PlayAppFn = (K: ReviewKit, captureGamePage: CaptureGamePage, editorApp: EditorAppFn, gizmo: GizmoModule, autoNameText: AutoNameTextFn, noteKit: NoteKitFn, notesPanel: NotesPanelFn, modelKit: ModelKitFn, menuGeo: MenuGeo, modeBar: ModeBarFn, cameraTools: import('./play-camera.page.mjs').CameraToolsFn) => void;
export declare const playApp: PlayAppFn;
