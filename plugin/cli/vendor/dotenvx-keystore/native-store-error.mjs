// Ported to ESM from @dotenvx/dotenvx@2.38.2 (BSD-3-Clause, see LICENSE); changes: ESM named exports;
// options object instead of (message, error, linux); the error message may carry a short reason built
// only from the spawn error code or the tool's stderr / the helper's own error text, after every value
// we passed is scrubbed (raw and common encodings) and the text is truncated; a 'NATIVE_INVALID_VALUE'
// code for values refused before spawning; Windows ConstrainedLanguage counts as unavailable; the
// Secret Service check also accepts "No such secret service".
// Source: src/lib/helpers/nativeStoreError.js

const LINUX_UNAVAILABLE = /org\.freedesktop\.DBus\.Error\.(ServiceUnknown|NoServer)|Cannot autolaunch D-Bus without X11|Failed to connect to socket .*: No such file or directory|No such secret service/i;
const WINDOWS_UNAVAILABLE = /language mode/i;
const MAX_REASON = 240;
const REDACTED = '[redacted]';

/** True when secret-tool's stderr says there is no Secret Service to talk to. */
export function secretServiceUnavailable(text) {
  return LINUX_UNAVAILABLE.test(String(text ?? ''));
}

function xmlEscape(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

/** Every form a passed value can take in tool output, longest first. */
function forms(secrets) {
  const out = new Set();
  for (const s of secrets) {
    if (typeof s !== 'string' || !s) continue;
    const json = JSON.stringify(s).slice(1, -1);
    out.add(s);
    out.add(json);
    out.add(json.replace(/[\u007f-\uFFFF]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')));
    out.add(s.replace(/[\\"]/g, '\\$&'));
    out.add(xmlEscape(s));
    out.add(Buffer.from(s, 'utf8').toString('base64'));
    out.add(Buffer.from(s, 'utf8').toString('base64url'));
    try {
      out.add(encodeURIComponent(s));
    } catch {
      // lone surrogate: cannot appear URL-encoded
    }
  }
  return [...out].filter(Boolean).sort((a, b) => b.length - a.length);
}

/** Replace every passed value (and its encodings) in `text`. */
export function scrub(text, secrets = []) {
  let out = String(text ?? '');
  for (const f of forms(secrets)) out = out.split(f).join(REDACTED);
  return out;
}

/** PowerShell writes errors as CLIXML when its streams are redirected: keep only the text. */
function decodeClixml(text) {
  if (!text.startsWith('#< CLIXML')) return text;
  const parts = [...text.matchAll(/<S S="Error">([\s\S]*?)<\/S>/g)].map((m) => m[1]);
  const body = parts.length ? parts.join('') : text.replace(/<[^>]*>/g, ' ');
  return body
    .replace(/_x([0-9A-Fa-f]{4})_/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

/**
 * A short, secret-free reason from tool output: scrub first (raw and decoded), then collapse and truncate.
 * @param {string} text
 * @param {string[]} secrets
 */
export function summarize(text, secrets = []) {
  const raw = scrub(String(text ?? ''), secrets);
  const clean = scrub(decodeClixml(raw), secrets).replace(/#< CLIXML/g, '').replace(/\s+/g, ' ').trim();
  return clean.length > MAX_REASON ? clean.slice(0, MAX_REASON - 1) + '…' : clean;
}

/**
 * Never attach subprocess errors: their command/output may contain private keys. Only a scrubbed,
 * truncated reason (see `summarize`) is appended to `message`.
 * @param {string} message
 * @param {{ error?: any, result?: { code?: number|null, stderr?: string }, detail?: string, secrets?: string[],
 *   linux?: boolean, windows?: boolean, code?: string }} [opts]
 */
export function nativeStoreError(message, { error, result, detail, secrets = [], linux = false, windows = false, code } = {}) {
  const stderr = String(result?.stderr ?? '');
  const evidence = `${detail ?? ''}\n${stderr}`;
  const unavailable = error?.code === 'ENOENT' || (linux && LINUX_UNAVAILABLE.test(evidence)) || (windows && WINDOWS_UNAVAILABLE.test(evidence));
  let reason = '';
  if (error) {
    if (error.code === 'ENOENT') reason = 'command not found';
    else if (error.code === 'ETIMEDOUT') reason = 'timed out';
    else reason = `could not run (${typeof error.code === 'string' ? error.code : 'error'})`;
  } else if (detail) reason = summarize(detail, secrets);
  else if (stderr.trim()) reason = summarize(stderr, secrets);
  else if (result && result.code !== undefined && result.code !== 0) reason = `exit code ${result.code}`;
  const failure = new Error(reason ? `${message}: ${reason}` : message);
  failure.code = code ?? (unavailable ? 'NATIVE_UNAVAILABLE' : 'NATIVE_ACCESS_FAILED');
  return failure;
}
