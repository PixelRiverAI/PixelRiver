// Fenced code blocks of a markdown page. Markdown structure (headings, links, tables, checklists) is read from the
// lines outside them. A leaf module: the wiki helpers and the Game Targets page writer both read pages this way.

/**
 * The lines of `text` with every line of a fenced code block blank, fences included. A block opens on a line of three
 * or more backticks or tildes (indented at most three spaces) and closes on a fence of the same character at least as
 * long; an unclosed block runs to the end. Inline code is kept.
 * @param text LF text
 */
export function fenceBlanked(text: string): string[] {
  let fence: string | null = null;
  return String(text).split('\n').map((line) => {
    const m = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length) fence = null;
      return '';
    }
    if (m) {
      fence = m[1];
      return '';
    }
    return line;
  });
}
