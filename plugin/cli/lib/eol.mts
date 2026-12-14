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

/** Files never read as text by the hashes, whatever their bytes (images, audio, fonts, models, archives). */
export const BINARY_EXT = /\.(?:png|jpe?g|gif|webp|avif|ico|bmp|tiff?|psd|ase(?:prite)?|ktx2?|basis|dds|hdr|exr|glb|bin|wasm|mp3|ogg|oga|wav|flac|m4a|aac|opus|webm|mp4|mov|ttf|otf|woff2?|eot|zip|gz|br|pdf)$/i;

/**
 * A text file's bytes with CRLF line ends as LF; binary files (by extension, or a NUL byte in the first 8000 bytes,
 * git's own test) unchanged. A git checkout, restore or stash under core.autocrlf rewrites line ends only. The file
 * hashes of scenario runs (scenario-runs.mts) and the content hash of receipts (recipes/hash.mts) share it.
 */
export function eolNormalized(buf: Buffer, file: string = '') {
  if (buf.indexOf(0x0d) === -1 || BINARY_EXT.test(file) || buf.subarray(0, 8000).includes(0)) return buf;
  return Buffer.from(buf.toString('latin1').replace(/\r\n/g, '\n'), 'latin1');
}
