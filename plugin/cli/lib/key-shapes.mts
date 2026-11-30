// The shapes of API keys and tokens PixelRiver knows: what text is checked for before it goes into a committed file (the
// user's words in pixelriver/sources/brief.md, wiki-request.mts). Zero dependencies, so a build script can import it:
// share/make-zip.mts imports KEY_SHAPES for the release zip's leak check. A shape never replaces the exact-value check
// (services/redact.mts makeRedactor with the stored and environment keys): it catches the keys PixelRiver was never told.

/**
 * Each shape: `name` (what it is), `re` (a global RegExp source and flags; a group 1, when present, is kept: the word
 * "Bearer"). Lengths are the shortest real keys of each kind, so prose and placeholders ("sk_...") do not match.
 */
export const KEY_SHAPES = Object.freeze([
  { name: 'openai', source: String.raw`\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}`, flags: 'g' },
  { name: 'anthropic', source: String.raw`\bsk-ant-(?:api|admin)\d{2}-[A-Za-z0-9_-]{20,}`, flags: 'g' },
  // ElevenLabs sk_, Tripo tsk_, Meshy msy_, Stripe rk_/pk_ (and sk_live_…)
  { name: 'underscore', source: String.raw`\b(?:sk|tsk|msy|rk|pk)_[A-Za-z0-9_-]{16,}`, flags: 'g' },
  { name: 'groq', source: String.raw`\bgsk_[A-Za-z0-9]{20,}`, flags: 'g' },
  { name: 'replicate', source: String.raw`\br8_[A-Za-z0-9]{20,}`, flags: 'g' },
  { name: 'huggingface', source: String.raw`\bhf_[A-Za-z0-9]{20,}`, flags: 'g' },
  // fal: "<key id uuid>:<secret hex>"
  { name: 'fal', source: String.raw`\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9a-f]{32,}\b`, flags: 'gi' },
  { name: 'github', source: String.raw`\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})`, flags: 'g' },
  { name: 'aws', source: String.raw`\bAKIA[0-9A-Z]{16}\b`, flags: 'g' },
  { name: 'google', source: String.raw`\bAIza[0-9A-Za-z_-]{35}`, flags: 'g' },
  { name: 'slack', source: String.raw`\bxox[abprs]-[A-Za-z0-9-]{10,}`, flags: 'g' },
  { name: 'bearer', source: String.raw`\b(Bearer\s+)[A-Za-z0-9._~+/-]{20,}=*`, flags: 'g' },
  // a PEM private key: the BEGIN line, and the block through its END line when the text holds one
  { name: 'pem', source: String.raw`-----BEGIN [A-Z ]*PRIVATE KEY-----(?:[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----)?`, flags: 'g' },
]);

/** Fresh RegExps for the shapes (a global RegExp keeps state between calls, so each caller gets its own). */
function keyShapeRegExps() {
  return KEY_SHAPES.map((s) => ({ name: s.name, re: new RegExp(s.source, s.flags) }));
}

/**
 * Every key-shaped value in a text: `[{ name, index, length }]` in text order (overlaps merged into the first).
 */
export function findKeyShapes(text: string) {
  const src = String(text ?? '');
  const hits = [];
  for (const { name, re } of keyShapeRegExps()) {
    for (const m of src.matchAll(re)) {
      const lead = typeof m[1] === 'string' ? m[1].length : 0;
      hits.push({ name, index: m.index + lead, length: m[0].length - lead });
    }
  }
  hits.sort((a, b) => a.index - b.index || b.length - a.length);
  const out: { name: string; index: number; length: number }[] = [];
  for (const h of hits) {
    const prev = out.at(-1);
    if (prev && h.index < prev.index + prev.length) {
      prev.length = Math.max(prev.length, h.index + h.length - prev.index);
      continue;
    }
    out.push({ ...h });
  }
  return out;
}

/**
 * A text with every key-shaped value replaced by `label` (a Bearer header keeps its word).
 */
export function redactKeyShapes(text: string, label: string = '[redacted:key]'): { text: string; count: number } {
  const src = String(text ?? '');
  const hits = findKeyShapes(src);
  let out = '';
  let at = 0;
  for (const h of hits) {
    out += src.slice(at, h.index) + label;
    at = h.index + h.length;
  }
  return { text: out + src.slice(at), count: hits.length };
}
