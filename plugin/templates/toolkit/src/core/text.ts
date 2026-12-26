// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// Text and data files (word lists, level layouts, dialogue, CSV) from public/: load them here, never with a bare
// fetch().text().split('\n'). A Windows clone (core.autocrlf) or a stash can turn a text file CRLF, so every loader
// strips \r: a word list never holds "word\r" (which no typed word matches) and a level row never gains a stray column.
// Pass a relative URL ('data/words.txt'). JSON needs nothing: JSON.parse reads CRLF as whitespace.

/** The text with every \r\n and lone \r turned into \n. */
export function normalizeLineEnds(text: string): string {
  return text.replace(/\r\n?/g, '\n');
}

/** The lines of a text, without \r (a final newline adds no empty last line). */
export function toLines(text: string): string[] {
  const lines = normalizeLineEnds(text).split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/** Fetch a text file with \r and a UTF-8 BOM stripped (null when it cannot be read). */
export async function loadText(url: string): Promise<string | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) {
      console.warn(`loadText: ${url}: HTTP ${res.status}`);
      return null;
    }
    return normalizeLineEnds((await res.text()).replace(/^\uFEFF/, ''));
  } catch (err) {
    console.warn(`loadText: ${url}: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

/** Fetch a word list or level file as lines, \r stripped (null when it cannot be read). Trim or filter as the format needs. */
export async function loadLines(url: string): Promise<string[] | null> {
  const text = await loadText(url);
  return text === null ? null : toLines(text);
}
