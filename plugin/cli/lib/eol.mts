// A text file's line endings and byte-order mark, kept across an edit. The wiki helpers edit pages as LF text
// (frontmatter.mts normalizeText) and write them back in the style they were read in, so a CRLF page on Windows stays
// CRLF (and a page with a BOM keeps it): an edit never turns a whole page into a diff, never leaves a page with mixed
// line endings, and never misses on "\r\n" the way a plain String.replace on "\n" does.

/**
 * The style of a file's text: the line ending most of its lines use (CRLF on a tie; LF when it has no line break),
 * whether it starts with a byte-order mark, and whether its endings were mixed.
 * @param raw the file's text as read
 */
export function textStyle(raw: string | null | undefined): { eol: '\n' | '\r\n'; bom: boolean; mixed: boolean } {
  const s = String(raw ?? '');
  const crlf = (s.match(/\r\n/g) ?? []).length;
  const lf = (s.match(/\n/g) ?? []).length - crlf;
  return { eol: crlf > 0 && crlf >= lf ? '\r\n' : '\n', bom: s.charCodeAt(0) === 0xfeff, mixed: crlf > 0 && lf > 0 };
}

/**
 * Text edited as LF written back in a style (textStyle): every line break as its line ending, the BOM restored.
 */
export function styled(text: string, style: { eol: string; bom?: boolean }) {
  let body = String(text ?? '');
  if (body.charCodeAt(0) === 0xfeff) body = body.slice(1);
  body = body.replace(/\r\n?/g, '\n');
  if (style?.eol === '\r\n') body = body.replace(/\n/g, '\r\n');
  return style?.bom ? `${BOM}${body}` : body;
}

const BOM = String.fromCharCode(0xfeff);

/** The line ending's name, for messages. */
export const eolName = (style: { eol?: string } | null | undefined) => (style?.eol === '\r\n' ? 'CRLF' : 'LF');
