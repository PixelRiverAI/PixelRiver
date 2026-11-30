// Secret redaction for every PixelRiver output path (broker output, `pixelriver run` streams, errors, ledger).
// Replaces each secret value and its common encodings with `[redacted:<name>]`, plus an `sk-...` backstop.
import { Transform } from 'node:stream';
import type { Transform as TransformFromNodeStream } from 'node:stream';

/** Values (and encodings) shorter than this are never redacted: too many false positives. */
export const MIN_SECRET_LEN = 6;
const MIN_LEN = MIN_SECRET_LEN;
/** Backstop for OpenAI-style keys we were never told about. */
const SK_RE = /\bsk-[A-Za-z0-9_-]{6,}/g;
const SK_REPLACEMENT = 'sk-[redacted]';
/** Shortest text the backstop matches: "sk-" plus six characters. */
const SK_MIN = 3 + 6;
/** What the end of the text looks like while an sk- token may still be arriving: `s`, `sk`, `sk-`, `sk-…`. */
const SK_UNFINISHED_RE = /^s(?:k(?:-[A-Za-z0-9_-]*)?)?$/;
/** Characters that make `\b` fail before `sk-` (the token must start a word). */
const WORD_CHAR_RE = /[A-Za-z0-9_]/;
const NEWLINE_RE = /[\r\n]/;
/** In the stream's byte space (latin1: one character per byte), a UTF-8 continuation byte 10xxxxxx. */
const isContinuationByte = (code: number) => (code & 0xc0) === 0x80;

/**
 * Every form a secret commonly takes in output: raw, base64, base64url (no padding), URL-encoded and form-encoded
 * (`+` for a space; uppercase and lowercase hex), and
 * JSON-escaped; for a value with non-ASCII characters also the ASCII-only JSON form (each UTF-16 unit above
 * 0x7f as `\uXXXX`, as Python's `json.dumps` writes by default), with lowercase and uppercase hex. Unique, and
 * only entries of at least 6 characters.
 */
export function encodings(value: string): string[] {
  if (typeof value !== 'string' || !value) return [];
  const forms = [value, Buffer.from(value, 'utf8').toString('base64'), Buffer.from(value, 'utf8').toString('base64url')];
  try {
    const uri = encodeURIComponent(value);
    const form = new URLSearchParams([['', value]]).toString().slice(1); // application/x-www-form-urlencoded
    const lower = (s: string) => s.replace(/%[0-9A-F]{2}/g, (m: string) => m.toLowerCase());
    forms.push(uri, lower(uri), form, lower(form));
  } catch {
    // lone surrogate: not URL-encodable, so it cannot appear URL-encoded either
  }
  const json = JSON.stringify(value).slice(1, -1);
  forms.push(json);
  if (/[^\x00-\x7f]/.test(json)) {
    const asciiJson = (hex: (h: string) => string) => json.replace(/[^\x00-\x7f]/g, (c) => `\\u${hex(c.charCodeAt(0).toString(16).padStart(4, '0'))}`);
    forms.push(asciiJson((h: string) => h), asciiJson((h: string) => h.toUpperCase()));
  }
  return [...new Set(forms)].filter((f) => f.length >= MIN_LEN);
}

/**
 * Apply merged, non-overlapping hits to `text`.
 * @param hits sorted by start
 */
function applyHits(text: string, hits: { s: number; e: number; label: string }[]) {
  let out = '';
  let pos = 0;
  for (const h of hits) {
    out += text.slice(pos, h.s) + h.label;
    pos = h.e;
  }
  return out + text.slice(pos);
}

/**
 * Find every occurrence of every needle (and sk- token) in `text`, then merge overlaps into single hits so
 * nothing is left half-visible. The longest secret match names a merged hit. `skEnd` is the end of the last
 * sk- token inside a hit (-1 when it has none): an sk- token that reaches the end of the text may still grow.
 * @param before the single character preceding `text` (for the sk- word boundary)
 * @param list [needle, label], longest first
 */
function scan(text: string, before: string, list: Array<[string, string]>, backstop = true): Array<{ s: number; e: number; label: string; rank: number; skEnd: number }> {
  const raw = [];
  for (const [needle, label] of list) {
    for (let i = text.indexOf(needle); i !== -1; i = text.indexOf(needle, i + 1)) {
      raw.push({ s: i, e: i + needle.length, label, rank: needle.length, skEnd: -1 });
    }
  }
  if (!backstop) return merge(raw);
  // `before` is only there for the word boundary: a match that starts in it was already emitted, so it is
  // dropped, and the search resumes one character later, never past the end of that match, which may hold a
  // real token (`s` + `k-sk-proj…`: the token at `sk-proj…`).
  const hay = before + text;
  const re = new RegExp(SK_RE.source, 'g');
  for (let m = re.exec(hay); m !== null; m = re.exec(hay)) {
    const s = m.index - before.length;
    if (s < 0) {
      re.lastIndex = m.index + 1;
      continue;
    }
    raw.push({ s, e: s + m[0].length, label: SK_REPLACEMENT, rank: 0, skEnd: s + m[0].length });
  }
  return merge(raw);
}

/**
 * Sort raw hits and merge overlaps; the longest secret match names a merged hit.
 */
function merge(raw: Array<{ s: number; e: number; label: string; rank: number; skEnd: number }>) {
  raw.sort((a, b) => a.s - b.s || b.e - a.e);
  const hits = [];
  for (const h of raw) {
    const last = hits[hits.length - 1];
    if (last && h.s < last.e) {
      if (h.e > last.e) last.e = h.e;
      if (h.skEnd > last.skEnd) last.skEnd = h.skEnd;
      if (h.rank > last.rank) {
        last.rank = h.rank;
        last.label = h.label;
      }
    } else {
      hits.push({ ...h });
    }
  }
  return hits;
}

/**
 * @param secrets `forms`, when given, are the only forms of that
 *   value matched (in place of `encodings(value)`), each of at least 6 characters
 * @param [opts] `backstop: false` leaves out the `sk-` backstop (`redact` then masks only
 *   the secrets given; streams keep it)
 *   `maxLen` is the longest string the redactor matches (0 when there are no secrets).
 */
export function makeRedactor(secrets: { name: string; value: string; forms?: string[] }[], { backstop = true }: { backstop?: boolean } = {}): { redact(text: string): string; stream(opts?: { idleMs?: number }): TransformFromNodeStream & { release(): void }; maxLen: number } {
  // needle -> label; the first secret to claim a needle keeps it.
  const needles = new Map();
  for (const secret of secrets ?? []) {
    if (!secret || typeof secret.value !== 'string' || secret.value.length < MIN_LEN) continue;
    const label = `[redacted:${secret.name}]`;
    const forms = Array.isArray(secret.forms) ? secret.forms.filter((f) => typeof f === 'string' && f.length >= MIN_LEN) : encodings(secret.value);
    for (const form of forms) if (!needles.has(form)) needles.set(form, label);
  }
  const list = [...needles].sort((a, b) => b[0].length - a[0].length); // longest first
  const maxLen = list.length ? list[0][0].length : 0;

  // Streams work on bytes, seen as latin1 text (one character per byte), so any output (UTF-8 or not) passes
  // through byte for byte. Their needles are each form's UTF-8 bytes; their labels are ASCII.
  const byteNeedles = new Map();
  for (const [form, label] of list) {
    const bytes = Buffer.from(form, 'utf8').toString('latin1');
    if (!byteNeedles.has(bytes)) byteNeedles.set(bytes, label.replace(/[^\x20-\x7e]/g, '?'));
  }
  const byteList = [...byteNeedles].sort((a, b) => b[0].length - a[0].length);
  const hold = Math.max(byteList.length ? byteList[0][0].length : 0, SK_MIN) - 1; // bytes kept back so a split secret is seen whole
  // No needle (and no sk- token) holds a line break, so everything up to the last one can be emitted at once.
  // A secret that holds one (a PEM block) turns this off: then only the fixed hold and the idle flush apply.
  const linesAreSafe = !byteList.some(([n]) => NEWLINE_RE.test(n));

  /** @param text */
  function redact(text: string) {
    const s = typeof text === 'string' ? text : String(text ?? '');
    return applyHits(s, scan(s, '', list, backstop));
  }

  /**
   * Move a cut back to the start of a UTF-8 sequence (at most 3 bytes), so valid UTF-8 is never split; at the
   * end of the text, also before a sequence whose remaining bytes have not arrived yet.
   */
  function onCharStart(text: string, cut: number) {
    if (cut === text.length) {
      for (let p = text.length - 1; p >= Math.max(0, text.length - 3); p--) {
        const c = text.charCodeAt(p);
        if (isContinuationByte(c)) continue;
        const need = c >= 0xf0 ? 4 : c >= 0xe0 ? 3 : c >= 0xc0 ? 2 : 1;
        return need > text.length - p ? p : cut;
      }
      return cut;
    }
    for (let k = 0; k < 3 && cut > 0 && isContinuationByte(text.charCodeAt(cut)); k++) cut--;
    return cut;
  }

  /**
   * The longest prefix of `text` (byte space) that can be emitted now, given that more may follow: the cut
   * moves back to the start of the longest tail that is a proper prefix of a needle or may still grow into an
   * sk- token, then to the start of any match it would cut through (or of a match whose sk- token touches the
   * end, which may still grow). Nothing that could still become a secret is ever before the cut.
   * Known limitation: a long newline-free run that keeps looking like an sk- token (or a self-overlapping
   * secret) is held whole and rescanned on every chunk (quadratic); it only delays output, it never leaks.
   * When two secrets' encodings collide, the label may name the other credential (the value is still masked).
   * @param before the character emitted just before `text` ('' at the start)
   * @param hits scan(text, before, byteList)
   */
  function safeCut(text: string, before: string, hits: ReturnType<typeof scan>) {
    let cut = text.length;
    for (let i = Math.max(0, text.length - hold); i < text.length; i++) {
      const tail = text.slice(i);
      const left = i > 0 ? text[i - 1] : before;
      if ((SK_UNFINISHED_RE.test(tail) && !WORD_CHAR_RE.test(left)) || byteList.some(([n]) => n.length > tail.length && n.startsWith(tail))) {
        cut = i;
        break;
      }
    }
    cut = onCharStart(text, cut);
    for (const h of hits) if (h.s < cut && (cut < h.e || h.skEnd === text.length)) cut = h.s;
    return cut;
  }

  /**
   * A byte-transparent Transform that redacts a stream whose secrets may be split across chunks. It emits at
   * once everything up to the last line break, and keeps back at most the last `hold` bytes after it until the
   * next chunk or the end. `release()` emits, at once, the part of the held tail that can no longer become a
   * secret (a prompt without a trailing newline) and keeps the rest: a held prefix of a secret is never
   * released before the end, however long the pause. With `idleMs` the stream calls release() itself when no
   * chunk has arrived for that long (the timer never keeps the process alive, and stops with the stream).
   * Bytes are never re-encoded: non-UTF-8 output passes unchanged, and a cut never splits a UTF-8 sequence.
   */
  function stream({ idleMs = 0 }: { idleMs?: number } = {}): TransformFromNodeStream & { release(): void } {
    let held = '';
    let prev = ''; // last byte already emitted
    let timer: NodeJS.Timeout | null = null;
    const disarm = () => {
      clearTimeout(timer);
      timer = null;
    };
    /** Emit text[0, cut) redacted and hold the rest. */
    const emit = (t: Transform, text: string, cut: number, hits: { s: number; e: number; label: string }[]) => {
      t.push(Buffer.from(applyHits(text.slice(0, cut), hits.filter((h) => h.e <= cut)), 'latin1'));
      prev = text[cut - 1];
      held = text.slice(cut);
    };
    const t: Transform & { release?: () => void } = new Transform({
      transform(chunk, _encoding, done) {
        disarm();
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8');
        const full = held + bytes.toString('latin1');
        held = full;
        let cut = Math.max(0, full.length - hold);
        if (linesAreSafe) {
          const nl = Math.max(full.lastIndexOf('\n'), full.lastIndexOf('\r'));
          if (nl + 1 > cut) cut = nl + 1;
        }
        if (cut > 0) {
          // Never split a UTF-8 sequence, and never cut through a match: if the cut lands inside one, hold
          // from its start so the next chunk can complete (and fully replace) it.
          cut = onCharStart(full, cut);
          const hits = scan(full, prev, byteList);
          const straddling = hits.find((h) => h.s < cut && cut < h.e);
          if (straddling) cut = straddling.s;
          if (cut > 0) emit(this, full, cut, hits);
        }
        if (idleMs > 0 && held) {
          timer = setTimeout(release, idleMs);
          timer.unref?.();
        }
        done();
      },
      flush(done) {
        disarm();
        const rest = held;
        held = '';
        if (rest) this.push(Buffer.from(applyHits(rest, scan(rest, prev, byteList)), 'latin1'));
        done();
      },
      destroy(err, done) {
        disarm();
        done(err);
      },
    });
    function release() {
      disarm();
      if (!held || t.destroyed) return;
      const hits = scan(held, prev, byteList);
      const cut = safeCut(held, prev, hits);
      if (cut > 0) emit(t, held, cut, hits);
    }
    t.release = release;
    return t as Transform & { release(): void }; // release is set on the line above
  }

  return { redact, stream, maxLen };
}
