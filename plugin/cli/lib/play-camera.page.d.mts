import type { EditorApi, EditorHost } from './play-editor.page.mjs';
import type { ReviewKit } from './review-kit.page.mjs';

export type CameraToolsFn = (K: ReviewKit, host: Pick<EditorHost, 'gbox' | 'kitApi' | 'frameEl'> & {
  editor: EditorApi;
  toast: (message: string) => void;
}) => {
  button: HTMLButtonElement;
  editing: (on: boolean) => void;
  onKey: (event: KeyboardEvent) => boolean;
};

export declare const cameraTools: CameraToolsFn;
