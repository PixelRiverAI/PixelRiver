// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// The logical menu selection: each screen keeps its highlighted row here, in the game's own state, never in
// document.activeElement. Browser focus is only the picture of it: a blur (a click outside the menu, an alt-tab, the
// devtools, a pad reconnecting) leaves the row where it was, so pad A, Enter and the d-pad act on the row the player
// saw highlighted, and ui.ts puts the visible focus back on it at the next press. Shared by every starter: keep this
// file the same in all of them.

/** What the dev state shows of the menu (definePlaytest state `menu`): the screen and its highlighted row's id. */
export interface MenuState {
  screen: string;
  /** The highlighted row's id (its data-action or data-setting), or null on a screen without rows (play, boot). */
  selected: string | null;
}

export class MenuSelection<Row> {
  private picked = new Map<string, Row>();

  /**
   * The highlighted row of `screen` among `rows` (the rows on show, in order): the remembered one while it is still
   * among them, else `fallback` (the screen's primary button), else the first row; null without rows.
   */
  current(screen: string, rows: readonly Row[], fallback: Row | null = null): Row | null {
    const kept = this.picked.get(screen);
    if (kept !== undefined && rows.includes(kept)) return kept;
    if (fallback !== null && rows.includes(fallback)) return fallback;
    return rows[0] ?? null;
  }

  /** Remember `row` as the highlighted row of `screen` (a d-pad step, a Tab, a click). */
  select(screen: string, row: Row): void {
    this.picked.set(screen, row);
  }

  /** Step `dir` rows from the highlighted one, wrapping at the ends, and remember it. Null without rows. */
  move(screen: string, rows: readonly Row[], dir: number, fallback: Row | null = null): Row | null {
    const from = this.current(screen, rows, fallback);
    if (from === null) return null;
    const at = rows.indexOf(from);
    const next = rows[(((at + dir) % rows.length) + rows.length) % rows.length];
    this.picked.set(screen, next);
    return next;
  }

  /** Forget the screen's row: it opens on its primary button again. */
  forget(screen: string): void {
    this.picked.delete(screen);
  }
}
