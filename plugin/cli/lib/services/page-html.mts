// The HTML every local page is made of: escaping, the page frame (`htmlPage`) with the kit's CSS inline, and the
// closing screen a short message is shown on (`renderMessagePage`). It imports the UI kit only, so a page module can
// use it without the page server (./pages.mts, which re-exports the functions here).
//
// Interpolation rule (structural): every `${…}` in a page's HTML is one of
//   visibleHtml(v)              element content: escaped, invisible characters shown;
//   escapeHtml(visibleText(v))  content that cannot hold markup (<title>, <option>): escaped, invisible characters as \u{…};
//   escapeHtml(v)               a quoted attribute value (href, value, name, for): escaped only, so it round-trips;
// or HTML built from those.
import { UI_CSS, brandFooter, brandHeader, iconSvg } from '../ui-kit.mts';

/** Escape for HTML element content and quoted attribute values. */
export function escapeHtml(value: unknown) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c as '&' | '<' | '>' | '"' | "'"]);
}

/** Characters that render invisibly or reorder text: controls, format characters (bidi overrides and isolates, zero-width), line/paragraph separators. */
const INVISIBLE_RE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

// c is one character INVISIBLE_RE matched, so it has a first code point
const codeEscape = (c: string) => `\\u{${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}}`;

/**
 * HTML for untrusted text in element content (never in an attribute) that cannot be visually spoofed: it is
 * escaped like `escapeHtml`, and every control, format (bidi override/isolate such as U+202E or U+2066-2069,
 * zero-width such as U+200B) or line/paragraph separator character is shown as a visible `\u{202E}` escape in
 * a highlighted span instead of being rendered. Page kinds use it for every text node they render.
 */
export function visibleHtml(value: unknown): string {
  return escapeHtml(value).replace(INVISIBLE_RE, (c) => `<span class="esc" title="invisible character">${codeEscape(c)}</span>`);
}

/**
 * The plain-text form of `visibleHtml`, for places that cannot hold markup (`<title>`, `<option>`): every
 * invisible character becomes `\u{…}` text. Not escaped: pass the result through `escapeHtml`.
 */
export function visibleText(value: unknown): string {
  return String(value ?? '').replace(INVISIBLE_RE, codeEscape);
}

/**
 * A complete, self-contained page: the kit's CSS inline, no external resource, and no script but what `body` brings.
 * `layout: 'doc'` is a page read top to bottom: `<body class="doc">` with the top bar (`where`: plain text for its
 * right side; without it the bar says the page is local), `<main>` in a 720 px column (`width`: 900 or 1120 for a
 * wider one) and the footer (`foot`: already-escaped HTML for its right side). `layout: 'app'` is a window that fills
 * the tab: a bare `<body><main>`, no bar and no footer. `head` is markup for the head, after the meta tags and before
 * the kit's CSS: what must run before anything is drawn (a script that brings it carries the page's nonce).
 */
export function htmlPage({ title, body, layout = 'doc', where = null, width = null, foot = null, head: early = '' }: { title: string; body: string; layout?: 'doc' | 'app'; where?: string | null; width?: number | null; foot?: string | null; head?: string }): string {
  const head = `<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="referrer" content="same-origin"><meta name="color-scheme" content="dark light">${early}<title>${escapeHtml(visibleText(title))}</title><style>${UI_CSS}</style>`;
  const inner = layout === 'app'
    ? `<body><main>${body}</main></body>`
    : `<body class="doc${width === 900 || width === 1120 ? ` w-${width}` : ''}">${where == null ? brandHeader() : brandHeader(`<span>${visibleHtml(where)}</span>`)}<main>${body}</main>${brandFooter(foot ?? '')}</body>`;
  return `<!doctype html>
<html lang="en"><head>${head}</head>
${inner}</html>
`;
}

/** The sentence every closing screen ends with. */
export const CLOSING_NEXT = '<p class="closing-next">You can close this tab and go back to your agent.</p>';

/** The closing screen's variant class and icon for each tone of `renderMessagePage`. */
const TONES = Object.freeze({ done: ['', 'check'], warn: ['k-warn', 'alert'], error: ['k-err', 'alert'], closed: ['k-closed', 'lock'] });

/**
 * A short page on the closing screen: an icon tile, a heading and one paragraph (errors, closed and finished pages).
 * `tone` is `done` (a check), `warn` or `error` (an alert, amber or red) or `closed` (a lock, neutral). Each of
 * `commands` (`{ label, text }`) is a line of text and a block that selects whole on one click; `note` is a warning
 * under them. It ends with the sentence every closing screen ends with, unless `next` is false (a page that asks for
 * a reload or another try is not closed).
 */
export function renderMessagePage({ title, message, tone = 'closed', commands = [], note = null, next = true, fresh = false }: { title: string; message: string; tone?: 'done' | 'warn' | 'error' | 'closed'; commands?: Array<{ label: string; text: string }>; note?: string | null; next?: boolean; fresh?: boolean }): string {
  const [variant, icon] = Object.hasOwn(TONES, tone) ? TONES[tone] : TONES.closed;
  // the check of a finished page draws itself once
  const glyph = tone === 'done' ? iconSvg(icon, 28).replace('<path ', '<path class="draw" ') : iconSvg(icon, 28);
  const extra = [...commands.map((c) => `<p class="muted">${visibleHtml(c.label)}</p><pre>${visibleHtml(c.text)}</pre>`), note ? `<div class="notice warn">${visibleHtml(note)}</div>` : ''].join('');
  return htmlPage({
    title: `PixelRiver: ${title}`,
    body: `<section class="closing${variant ? ` ${variant}` : ''}"><div class="closing-icon">${glyph}</div><h1>${visibleHtml(title)}</h1><p class="closing-lead">${visibleHtml(message)}</p>${extra ? `<div class="closing-body">${extra}</div>` : ''}${fresh ? '<p><a href="./">Open a fresh form</a></p>' : ''}${next ? CLOSING_NEXT : ''}</section>`,
  });
}

const pad2 = (n: number) => String(n).padStart(2, '0');
/**
 * When a page closes by itself, in the local time of the computer it runs on (the user's): `14:32`, with the date
 * in front when that is not today. Null without a valid `expiresAt`.
 * @param expiresAt an ISO time (`servePage` passes it to `render` as `ctx.expiresAt`)
 */
export function closesAtText(expiresAt: string | null | undefined, now: Date = new Date()) {
  const t = typeof expiresAt === 'string' ? Date.parse(expiresAt) : NaN;
  if (!Number.isFinite(t)) return null;
  const d = new Date(t);
  const time = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  return sameDay ? time : `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${time}`;
}
