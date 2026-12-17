// Cost estimates for the spend ledger, from a capability's cost note on its card (never a price from memory) and what
// the call itself reports or sends (token usage, a duration, characters sent, images returned). Every figure made here is
// PixelRiver's estimate: the ledger marks it `estimated: true` with a `basis` that says how it was made. A note with no rate
// PixelRiver can read gives no estimate: the call is counted as unpriced, never as free (a capability whose cost tier is
// `free` is the one exception: it is priced at $0).
//
// A cost note is card text such as "token-billed: gpt-image-2.5 image output $30 per 1M tokens", "gpt-audio-1.5: audio
// input $32 per 1M tokens; text input $2.50 and text output $10 per 1M tokens", "whisper-1 $0.006 per minute" or, for a
// credit provider, "40 credits per second when duration_seconds is set; 200 credits per generation without it". Rates
// are read per `;` clause: an amount (`$N`, or `N credits`) followed by its unit (tokens, characters, images, seconds,
// minutes, or one call / request / generation). Model ids at the start of a clause (words with a digit and a dash or an
// underscore) scope the clause's rates (and the next clauses' until other models are named). How long a call's output
// is comes from the answer's usage (`usage.seconds`) or from the request body, at the paths the capability's
// `cost.measure` names (`{ "seconds": "duration_seconds" }`, `{ "milliseconds": ["music_length_ms", "plan.sections[].ms"] }`).
//
// A price that depends on the endpoint and the request options (Meshy, Tripo) is card data too: `cost.table`, rows
// matched on the method, the URL path and the JSON body (tablePrice). A table row that names the call wins over the note.

import { field, isRecord } from '../guards.mts';

const AMOUNT_RE = /\$\s*(\d[\d,]*(?:\.\d+)?)|(\d[\d,]*(?:\.\d+)?)\s*credits?\b/gi;
/** The same, for one search (no `lastIndex` state). */
const ONE_AMOUNT_RE = new RegExp(AMOUNT_RE.source, 'i');
const SCALE = String.raw`(1\s*m\b|1,000,000|(?:1|one)\s+million|million|1\s*k\b|1,000|(?:1|one)\s+thousand|thousand)`;
const UNIT = String.raw`(tokens?|characters?|chars?|images?|seconds?|secs?|minutes?|mins?|generations?|calls?|requests?)`;
/** A unit right after an amount: "per 1M text input tokens", "/ image", "/image", "per 1M characters", "per second". */
const PER_HERE_RE = new RegExp(String.raw`^\s*(?:(?:per|a|an)\s+|\/\s*)(?:${SCALE}\s+)?((?:[a-z-]+\s+){0,3}?)${UNIT}\b`, 'i');
/** The same, after the next amount ("$2.50 and text output $10 per 1M tokens": $2.50 shares it). */
const PER_LATER_RE = new RegExp(String.raw`(?:per\s+|\/\s*)(?:${SCALE}\s+)?(?:[a-z-]+\s+){0,3}?${UNIT}\b`, 'i');
/** A bracketed label right after an amount: "$0.011 (low)". */
const BRACKET_LABEL_RE = /^\s*\([^()$]{1,40}\)/;
/**
 * What may stand between an amount and the next one for the first to share the second's unit: a bracketed label, a
 * connector (a comma, and, or, to, a dash) and a label of up to three words (" and text output ", ", FLUX dev ",
 * " (low), ", " to ", "-"). Anything else ("$5 of free credit a month, then $0.04 per image") shares no unit.
 */
const SHARED_UNIT_GAP_RE = /^(?:\s*\([^()$]{1,40}\))?\s*(?:,|and|or|&|to|-|–)?\s*(?:[A-Za-z0-9][\w.+-]*\s+){0,3}$/i;
/** Words that make the text between two amounts a condition, a period or a fee, not a label. */
const NOT_A_LABEL_RE = /\b(?:then|after|of|from|free|credits?|a|an|per|month|monthly|year|yearly|day|daily|over|minimum|tier|bonus|subscription|plan)\b/i;
/** Words before an amount that make it an allowance or a fee, not a rate. */
const NOT_A_RATE_RE = /\b(?:free|tier|bonus|subscription|plan)\b/i;
/**
 * Whether an amount takes the unit given after the next amount: `before` is the amount's own label (the clause text
 * back to the amount before it), `gap` the text up to the next amount.
 */
const sharesUnit = (before: string, gap: string) => !NOT_A_RATE_RE.test(before) && SHARED_UNIT_GAP_RE.test(gap) && !NOT_A_LABEL_RE.test(gap);
/** "audio input", "text output", "image output", "input" at the end of the text before an amount. */
const LABEL_BEFORE_RE = /(?:\b(audio|text|image)\s+)?\b(input|output)\b[\s:]*$/i;
const LABEL_IN_RE = /(?:\b(audio|text|image)\s+)?\b(input|output)\b/i;
const MODEL_TOKEN_RE = /\b[a-z][a-z0-9]*(?:[._-][a-z0-9]+)+\b/gi;
/** A model id in a note: a word with a digit and a dash or an underscore (`gpt-image-2.5`, `eleven_v3`). */
const isModelToken = (t: string) => /\d/.test(t) && /[-_]/.test(t);
const MAX_MEASURE_ITEMS = 1000;

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined);
const round = (n: number) => Math.round(n * 1e6) / 1e6;

/** One rate of a cost note: a dollar or a credit amount `per` units. */
type Rate = ({ usd: number; credits?: undefined } | { credits: number; usd?: undefined }) & {
  per: number; unit: 'tokens' | 'characters' | 'image' | 'second' | 'minute' | 'call'; kind: string | null; modality: string | null; model: string | null; models: string[];
};

function scaleOf(text: string | undefined) {
  if (!text) return 1;
  return /m\b|million|1,000,000/i.test(text) ? 1e6 : 1e3;
}

function unitOf(word: string): Rate['unit'] {
  const w = word.toLowerCase();
  if (w.startsWith('token')) return 'tokens';
  if (w.startsWith('char')) return 'characters';
  if (w.startsWith('image')) return 'image';
  if (w.startsWith('sec')) return 'second';
  if (w.startsWith('min')) return 'minute';
  return 'call';
}

/**
 * The rates in a cost note: `{ usd | credits, per, unit: 'tokens'|'characters'|'image'|'second'|'minute'|'call',
 * kind: 'input'|'output'|null, modality: 'audio'|'text'|'image'|null, model: string|null, models: string[] }` (`usd` or
 * `credits` per `per` units; `model` is the last of the clause's `models`).
 */
export function noteRates(note: unknown): Rate[] {
  if (typeof note !== 'string' || !/\$|credit/i.test(note)) return [];
  const out: Rate[] = [];
  let models: string[] = [];
  for (const clause of note.split(';')) {
    const first = ONE_AMOUNT_RE.exec(clause);
    const firstAt = first ? first.index : -1;
    // models named at the start of a clause scope it (and the next clauses), also a clause with no amount
    const lead = [...clause.slice(0, firstAt < 0 ? undefined : firstAt).matchAll(MODEL_TOKEN_RE)].map((m) => m[0]).filter(isModelToken);
    if (lead.length) models = lead;
    if (firstAt < 0) continue;
    let prevEnd = 0;
    for (const m of clause.matchAll(AMOUNT_RE)) {
      const amount = Number((m[1] ?? m[2]).replace(/,/g, ''));
      const money = m[1] !== undefined ? { usd: amount } : { credits: amount };
      const start = m.index;
      const end = start + m[0].length;
      const after = clause.slice(end);
      let per = 1;
      let unit: Rate['unit'] | null = null;
      let kind: string | null = null;
      let modality: string | null = null;
      const before = clause.slice(prevEnd, start);
      prevEnd = end;
      const here = PER_HERE_RE.exec(after.replace(BRACKET_LABEL_RE, ''));
      if (here) {
        per = scaleOf(here[1]);
        unit = unitOf(here[3]);
        const lab = LABEL_IN_RE.exec(here[2] ?? '');
        if (lab) [modality, kind] = [lab[1]?.toLowerCase() ?? null, lab[2].toLowerCase()];
      } else {
        const next = ONE_AMOUNT_RE.exec(after);
        const later = next && sharesUnit(before, after.slice(0, next.index)) ? PER_LATER_RE.exec(after) : null;
        if (later) {
          per = scaleOf(later[1]);
          unit = unitOf(later[2]);
        }
      }
      if (!unit || !Number.isFinite(amount)) continue;
      if (!kind) {
        const lab = LABEL_BEFORE_RE.exec(clause.slice(Math.max(0, start - 40), start));
        if (lab) [modality, kind] = [lab[1]?.toLowerCase() ?? null, lab[2].toLowerCase()];
      }
      out.push({ ...money, per, unit, kind, modality, model: models.length ? models[models.length - 1] : null, models: [...models] });
    }
  }
  return out;
}

/**
 * Token counts and a duration from a vendor's usage object (OpenAI Images/Responses `input_tokens`/`output_tokens` with
 * `*_tokens_details`, Chat Completions `prompt_tokens`/`completion_tokens`, Gemini `usageMetadata`, OpenAI's
 * transcription `{ type: "duration", seconds }`).
 */
export function normalizeUsage(usage: unknown): Record<string, number | undefined> {
  if (!isRecord(usage)) return {};
  const inDet: Record<string, unknown> = isRecord(usage.input_tokens_details) ? usage.input_tokens_details : isRecord(usage.input_token_details) ? usage.input_token_details : isRecord(usage.prompt_tokens_details) ? usage.prompt_tokens_details : {};
  const outDet: Record<string, unknown> = isRecord(usage.output_tokens_details) ? usage.output_tokens_details : isRecord(usage.completion_tokens_details) ? usage.completion_tokens_details : {};
  const out = {
    input: num(usage.input_tokens) ?? num(usage.prompt_tokens) ?? num(usage.promptTokenCount),
    output: num(usage.output_tokens) ?? num(usage.completion_tokens) ?? num(usage.candidatesTokenCount),
    inputAudio: num(inDet.audio_tokens),
    inputImage: num(inDet.image_tokens),
    inputText: num(inDet.text_tokens),
    outputAudio: num(outDet.audio_tokens),
    outputImage: num(outDet.image_tokens),
    outputText: num(outDet.text_tokens),
    seconds: num(usage.seconds),
  };
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined));
}

/**
 * Whether a call's model is a model the note names: the same id or a longer one of its family ("gpt-5.4-2026-01-01"
 * is "gpt-5.4"). A note's ids never hold a slash, so a vendor-prefixed id ("openai/gpt-oss-20b" on Groq or OpenRouter)
 * is compared by what follows its last slash.
 */
const modelMatches = (model: string, named: string) => {
  const b = String(named).toLowerCase();
  const full = String(model).toLowerCase();
  return [full, full.slice(full.lastIndexOf('/') + 1)].some((a) => a === b || a.startsWith(`${b}-`));
};
const rateModels = (r: Rate): string[] => (Array.isArray(r.models) && r.models.length ? r.models : r.model ? [r.model] : []);

const amountText = (r: Rate) => (r.usd !== undefined ? `$${r.usd}` : `${r.credits} credit${r.credits === 1 ? '' : 's'}`);
const UNIT_TEXT: Partial<Record<Rate['unit'], string>> = { image: 'image', second: 'second', minute: 'minute', call: 'call' };
const perText = (r: Rate) => `${amountText(r)} per ${r.per === 1e6 ? '1M ' : r.per === 1e3 ? '1K ' : ''}${UNIT_TEXT[r.unit] ?? (r.per === 1 ? r.unit.replace(/s$/, '') : r.unit)}`;

/**
 * The estimated cost of one successful call, or null when the note has no rate for what the call reports or sends.
 *   - tokens: audio and image input tokens at their own input rates when the note has them, the rest at the text (or
 *     unlabeled) input rate; output tokens likewise; tokens with no rate are listed in the basis as not counted;
 *   - characters (text to speech): the characters sent at a per-character rate (the model's own, else the note's);
 *   - seconds: the call's duration at a per-second or per-minute rate;
 *   - images: the images returned at a per-image rate, when nothing was priced by tokens;
 *   - one call (`per call`, `per request`, `per generation`): only when nothing else was priced.
 * Dollar and credit rates add up separately (`usd`, `credits`). When the note names models and none is this call's,
 * its unscoped rates are used (or all of them), and the basis says so.
 */
export function estimateCost({ note, usage, characters, images, seconds, model }: { note?: string | null; usage?: unknown; characters?: number; images?: number; seconds?: number; model?: string } = {}): { usd?: number; credits?: number; basis: string } | null {
  const rates = noteRates(note);
  if (!rates.length) return null;
  const named = [...new Set(rates.flatMap(rateModels))];
  let scope = rates;
  let scopeNote = '';
  if (named.length) {
    // the model's own rates: the longest named id it is or starts with ("gpt-5.4-mini" is not priced as "gpt-5.4";
    // "gpt-image-2.5-flare" is priced at the "gpt-image-2.5" rates)
    const best = model ? named.filter((n) => modelMatches(model, n)).sort((a, b) => b.length - a.length)[0] : undefined;
    const mine = best ? rates.filter((r) => rateModels(r).includes(best)) : [];
    if (mine.length) scope = mine;
    else {
      const loose = rates.filter((r) => !rateModels(r).length);
      scope = loose.length ? loose : rates;
      scopeNote = loose.length
        ? `; the card's general rate${model ? ` for ${model}` : ''}: own rates are listed only for ${named.join(', ')}`
        : model ? `; the card lists rates for ${named.join(', ')}, not ${model}` : `; rates listed for ${named.join(', ')}`;
    }
  }
  const parts: string[] = [];
  const skipped: string[] = [];
  const sum = { usd: 0, credits: 0 };
  const used = { usd: false, credits: false };
  const add = (n: number, r: Rate, what: string) => {
    const currency = r.usd !== undefined ? 'usd' : 'credits';
    sum[currency] += (n * (r.usd ?? r.credits)) / r.per;
    used[currency] = true;
    parts.push(`${n} ${what} × ${perText(r)}`);
  };
  const tok = scope.filter((r) => r.unit === 'tokens');
  const find = (kind: string, modality: string | null) => tok.find((r) => r.kind === kind && r.modality === modality);
  const generic = tok.find((r) => !r.kind);
  const u = normalizeUsage(usage);
  let byTokens = false;
  if (tok.length) {
    for (const kind of ['input', 'output']) {
      const total = u[kind];
      if (total === undefined || total === 0) continue;
      let left = total;
      for (const modality of ['audio', 'image']) {
        const n = u[`${kind}${modality === 'audio' ? 'Audio' : 'Image'}`];
        const r = find(kind, modality);
        if (n && r && n <= left) {
          add(n, r, `${modality} ${kind} tokens`);
          left -= n;
          byTokens = true;
        }
      }
      if (left <= 0) continue;
      const r = find(kind, 'text') ?? find(kind, null) ?? (kind === 'output' ? find('output', 'image') ?? find('output', 'audio') : null) ?? generic;
      if (r) {
        add(left, r, `${kind} tokens`);
        byTokens = true;
      } else skipped.push(`${left} ${kind} tokens`);
    }
  }
  if (typeof characters === 'number' && characters > 0) {
    const own = scope.find((r) => r.unit === 'characters');
    const any = own ?? rates.find((r) => r.unit === 'characters');
    if (any) {
      add(characters, any, 'characters');
      if (!own && any.model) parts[parts.length - 1] += ` (the per-character rate the card lists for ${any.model})`;
    }
  }
  const secs = num(seconds) ?? u.seconds;
  if (!byTokens && secs !== undefined && secs > 0) {
    const r = scope.find((x) => x.unit === 'second' || x.unit === 'minute') ?? rates.find((x) => x.unit === 'second' || x.unit === 'minute');
    if (r) add(r.unit === 'minute' ? round(secs / 60) : secs, r, r.unit === 'minute' ? `minute${secs === 60 ? '' : 's'}` : `second${secs === 1 ? '' : 's'}`);
  }
  if (!byTokens && typeof images === 'number' && images > 0) {
    const r = scope.find((x) => x.unit === 'image') ?? rates.find((x) => x.unit === 'image');
    if (r) add(images, r, images === 1 ? 'image' : 'images');
  }
  if (!parts.length) {
    const r = scope.find((x) => x.unit === 'call') ?? rates.find((x) => x.unit === 'call');
    if (r) add(1, r, 'call');
  }
  if (!parts.length) return null;
  return {
    ...(used.usd ? { usd: round(sum.usd) } : {}),
    ...(used.credits ? { credits: round(sum.credits) } : {}),
    basis: `${parts.join(' + ')}${skipped.length ? `; not counted (no rate on the card): ${skipped.join(', ')}` : ''} (card cost note${scopeNote})`,
  };
}

/** The text a text-to-speech style request sends: the JSON body's (or form's) `input` or `text` field. */
function sentText(payload: unknown): string | null {
  const j = field(payload, 'json');
  if (isRecord(j)) for (const k of ['input', 'text']) if (typeof j[k] === 'string') return j[k];
  const formParts = field(payload, 'formParts');
  for (const p of Array.isArray(formParts) ? formParts : []) if ((p.name === 'input' || p.name === 'text') && typeof p.value === 'string') return p.value;
  return null;
}

/**
 * The number at a dot path of a JSON body; a `[]` segment sums that field over an array's items
 * (`composition_plan.chunks[].duration_ms`). Numeric strings count; anything else is undefined.
 */
export function measureAt(json: unknown, dotPath: unknown): number | undefined {
  if (typeof dotPath !== 'string' || !dotPath) return undefined;
  const walk = (v: unknown, segs: string[]): number | undefined => {
    if (!segs.length) {
      const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
      return num(n);
    }
    const [seg, ...rest] = segs;
    const each = seg.endsWith('[]');
    const key = each ? seg.slice(0, -2) : seg;
    const next = key ? (isRecord(v) && Object.hasOwn(v, key) ? v[key] : undefined) : v;
    if (!each) return walk(next, rest);
    if (!Array.isArray(next) || !next.length) return undefined;
    let total = 0;
    let any = false;
    for (const item of next.slice(0, MAX_MEASURE_ITEMS)) {
      const n = walk(item, rest);
      if (n !== undefined) {
        total += n;
        any = true;
      }
    }
    return any ? total : undefined;
  };
  return walk(json, dotPath.split('.'));
}

/**
 * The seconds a request asks for, from the capability's `cost.measure` (`seconds` or `milliseconds`: a dot path or a
 * list of them, the first that holds a number wins), read from the JSON body. Undefined when none applies.
 * @param json the request body
 */
export function measuredSeconds(capability: unknown, json: unknown): number | undefined {
  const cost = field(capability, 'cost');
  const measure = isRecord(cost) && isRecord(cost.measure) ? cost.measure : null;
  if (!measure || !isRecord(json)) return undefined;
  for (const [unit, factor] of [['seconds', 1], ['milliseconds', 1e-3]] as const) {
    const paths = Array.isArray(measure[unit]) ? measure[unit] : [measure[unit]];
    for (const p of paths) {
      const n = measureAt(json, p);
      if (n !== undefined) return round(n * factor);
    }
  }
  return undefined;
}

/** The value at a dot path of a JSON body (`texture.resolution`), or undefined. */
function valueAt(json: unknown, dotPath: unknown): unknown {
  let v = json;
  for (const seg of String(dotPath).split('.')) {
    if (!isRecord(v) || !Object.hasOwn(v, seg)) return undefined;
    v = v[seg];
  }
  return v;
}

const tablePath = (p: unknown) => (typeof p === 'string' && p.length > 1 ? p.replace(/\/+$/, '') : p);

/**
 * Does a body value match a `when` entry (one value or a list; null matches a field the body leaves out; a string that
 * ends in `*` matches any string that starts with the rest: "P1-*")?
 */
function whenValueMatches(want: unknown, got: unknown): boolean {
  const options = Array.isArray(want) ? want : [want];
  return options.some((o) => {
    if (o === null) return got === undefined || got === null;
    if (typeof o === 'string' && o.endsWith('*')) return typeof got === 'string' && got.startsWith(o.slice(0, -1));
    return o === got;
  });
}

function whenMatches(when: unknown, body: unknown): boolean {
  if (when === undefined || when === null) return true;
  if (!isRecord(when)) return false;
  return Object.entries(when).every(([field, want]) => whenValueMatches(want, valueAt(body, field)));
}

const showValue = (v: unknown): string => (v === undefined || v === null ? 'unset' : typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').slice(0, 60) : JSON.stringify(v));
const rowText = (row: Record<string, unknown>, body: unknown, amount: number, currency: 'usd' | 'credits', items: number | null) => {
  const conds = isRecord(row.when) ? Object.keys(row.when).map((k) => `${k} ${showValue(valueAt(body, k))}`) : [];
  const money = currency === 'usd' ? `$${amount}` : `${amount} credit${amount === 1 ? '' : 's'}`;
  const per = items === null ? '' : ` × ${items} (${row.perItem})`;
  return `${money}${per}${conds.length ? ` (${conds.join(', ')})` : ''}`;
};

/**
 * Does a capability's price table (`cost.table`) name this call: a row of its method and URL path, whatever the body
 * (a row whose `when` the body does not meet still names it, and leaves it without a price)?
 */
export function tableNames(table: unknown, { method, path }: { method: string; path: string }): boolean {
  const m = method.toUpperCase();
  const p = tablePath(path);
  return Array.isArray(table) && table.some((r) => isRecord(r) && typeof r.method === 'string' && r.method.toUpperCase() === m && tablePath(r.path) === p);
}

/**
 * The price of one call from a capability's price table (`cost.table`): rows of
 * `{ method, path, when?: { <body dot path>: value | [values] }, unless?: {...}, credits | usd, add?: true, perItem?: <body path> }`.
 * A row matches the call's method, its URL path (exact; a trailing slash does not matter) and every `when` field of the
 * JSON body (`null` in a `when` matches a field the body leaves out, so a vendor default is written as null next to its
 * value; a string ending in `*` is a prefix), unless the body also matches every field of its `unless`. The first
 * matching row without `add` is the base price; every matching `add` row is added to it (a surcharge for an option).
 * `perItem` multiplies a row by the length of the body array at that path (1 when it is not an array).
 * Null when no base row matches: the call is then priced by the cost note, as without a table.
 */
export function tablePrice(table: unknown, { method, path, json }: { method?: string; path?: string; json?: unknown } = {}): { usd?: number; credits?: number; basis: string } | null {
  if (!Array.isArray(table) || typeof method !== 'string' || typeof path !== 'string') return null;
  const m = method.toUpperCase();
  const p = tablePath(path);
  const body = isRecord(json) ? json : {};
  const rows = table.filter((r) => isRecord(r) && typeof r.method === 'string' && r.method.toUpperCase() === m && tablePath(r.path) === p && whenMatches(r.when, body) && !(isRecord(r.unless) && whenMatches(r.unless, body)));
  const base = rows.find((r) => r.add !== true);
  if (!base) return null;
  const sum = { usd: 0, credits: 0 };
  const used = { usd: false, credits: false };
  const parts = [];
  for (const row of [base, ...rows.filter((r) => r.add === true)]) {
    const currency = num(row.usd) !== undefined ? 'usd' : num(row.credits) !== undefined ? 'credits' : null;
    if (!currency) continue;
    let items = null;
    if (typeof row.perItem === 'string') {
      const v = valueAt(body, row.perItem);
      items = Array.isArray(v) && v.length ? Math.min(v.length, MAX_MEASURE_ITEMS) : 1;
    }
    sum[currency] += row[currency] * (items ?? 1);
    used[currency] = true;
    parts.push(rowText(row, body, row[currency], currency, items));
  }
  if (!parts.length) return null;
  return {
    ...(used.usd ? { usd: round(sum.usd) } : {}),
    ...(used.credits ? { credits: round(sum.credits) } : {}),
    basis: `${m} ${p}: ${parts.join(' + ')} (card price table)`,
  };
}

/**
 * The estimate for one broker call that succeeded: the capability's price table (`cost.table`, matched on the method,
 * the URL path and the JSON body) when one of its rows names the call, else the cost note: the answer's usage, the
 * characters it sent when the note prices characters, the duration it asked for (`cost.measure`) or the answer reports,
 * the images it returned when the note prices images, else a per-call rate. A capability whose `cost.tier` is `free`
 * and whose note has no rate is priced at $0. Null when there is nothing to price (no note, no rate, nothing reported).
 */
export function priceCall({ capability, json, payload, method, path }: { capability?: unknown; json?: unknown; payload?: unknown; method?: string; path?: string } = {}) {
  const capabilityCost = field(capability, 'cost');
  const cost = isRecord(capabilityCost) ? capabilityCost : null;
  const fromTable = cost && Array.isArray(cost.table) ? tablePrice(cost.table, { method, path, json: field(payload, 'json') }) : null;
  if (fromTable) return fromTable;
  const note = cost && typeof cost.note === 'string' ? cost.note : null;
  const rates = noteRates(note);
  if (!rates.length) return cost?.tier === 'free' ? { usd: 0, basis: 'free (the card lists this capability as free)' } : null;
  const usage = isRecord(json) ? (isRecord(json.usage) ? json.usage : isRecord(json.usageMetadata) ? json.usageMetadata : undefined) : undefined;
  const text = rates.some((r) => r.unit === 'characters') ? sentText(payload) : null;
  const images = rates.some((r) => r.unit === 'image') && isRecord(json) && Array.isArray(json.data) ? json.data.filter((d) => isRecord(d) && (typeof d.b64_json === 'string' || typeof d.url === 'string')).length : undefined;
  const seconds = rates.some((r) => r.unit === 'second' || r.unit === 'minute') ? measuredSeconds(capability, field(payload, 'json')) : undefined;
  const sentJson = field(payload, 'json');
  const sentModel = isRecord(sentJson) ? [sentJson.model, sentJson.model_id].find((m): m is string => typeof m === 'string' && m !== '') : undefined;
  const sentModelField = field(payload, 'model');
  const model = typeof sentModelField === 'string' ? sentModelField : sentModel ?? (isRecord(json) && typeof json.model === 'string' ? json.model : undefined);
  return estimateCost({ note, usage, characters: text === null ? undefined : [...text].length, images, seconds, model });
}

/** A currency the spend ledger counts a call in. */
export type SpendUnit = 'usd' | 'credits';

/** The dollars one credit costs, where a card's cost note states it ("1 credit = $0.01", "credits at $0.01 each"); null otherwise. */
export function creditRate(note: unknown): number | null {
  if (typeof note !== 'string') return null;
  const m = /(?<![\d.])(\d+(?:\.\d+)?)\s+credits?\s*=\s*\$\s*(\d+(?:\.\d+)?)/i.exec(note);
  const each = m ? null : /\bcredits?\s+at\s+\$\s*(\d+(?:\.\d+)?)\s+each\b/i.exec(note);
  const rate = m ? Number(m[2]) / Number(m[1]) : each ? Number(each[1]) : NaN;
  return Number.isFinite(rate) && rate > 0 ? rate : null;
}

/**
 * The dollars one of a provider's credits costs, where a capability's cost note on its card states it (Tripo: "1 credit
 * = $0.01", Stability: "credits at $0.01 each"); null where none does (Meshy sells credits at a different price on each plan), since a rate is never
 * invented. A dollar budget counts that provider's credits at this rate (ledger.mts allowanceOver).
 */
export function creditUsd(card: unknown): number | null {
  const caps = field(card, 'capabilities');
  for (const c of Array.isArray(caps) ? caps : []) {
    const rate = creditRate(field(field(c, 'cost'), 'note'));
    if (rate !== null) return rate;
  }
  return null;
}

/** Whether any of a card's prices is in credits: a credit rate in a cost note, or a price table row's credits. */
export function pricesInCredits(card: unknown): boolean {
  const caps = field(card, 'capabilities');
  return (Array.isArray(caps) ? caps : []).some((c) => {
    const cost = field(c, 'cost');
    const table = field(cost, 'table');
    return noteRates(field(cost, 'note')).some((r) => r.credits !== undefined) || (Array.isArray(table) && table.some((row) => typeof field(row, 'credits') === 'number'));
  });
}

/** Whether a call's estimate (priceCall's) says it costs nothing: a figure, and every figure 0. */
export function costsNothing(estimate: { usd?: number; credits?: number } | null): boolean {
  const figures = [estimate?.usd, estimate?.credits].filter((n): n is number => typeof n === 'number' && Number.isFinite(n));
  return figures.length > 0 && figures.every((n) => n === 0);
}

/**
 * The currencies the spend ledger will count a call to `capability` in, as far as is known before it is sent: every
 * currency when its estimate (priceCall's, from the request alone) is nothing (it costs nothing), else the estimate's own
 * (a price table row, a per-call rate, the characters or seconds asked for), else those of the token rates the card's
 * cost note lists (the answer reports the tokens it used, and the ledger prices them). Empty when PixelRiver has no
 * price for the call before it sees the answer: a rate per picture or per model, or none at all, may never be counted.
 */
export function countedIn(capability: unknown, estimate: { usd?: number; credits?: number } | null): SpendUnit[] {
  if (costsNothing(estimate)) return ['usd', 'credits'];
  const units = new Set<SpendUnit>();
  if (typeof estimate?.usd === 'number') units.add('usd');
  if (typeof estimate?.credits === 'number') units.add('credits');
  if (units.size) return [...units];
  for (const r of noteRates(field(field(capability, 'cost'), 'note'))) if (r.unit === 'tokens') units.add(r.usd !== undefined ? 'usd' : 'credits');
  return [...units];
}

/** Ledger fields for the token counts, characters and seconds of a call (so a later reader can re-price it). */
export function usageFields({ json, payload, capability }: { json?: unknown; payload?: unknown; capability?: unknown } = {}) {
  const u = normalizeUsage(isRecord(json) ? json.usage ?? json.usageMetadata : undefined);
  const out: { inputTokens?: number; outputTokens?: number; characters?: number; seconds?: number } = {};
  if (u.input !== undefined) out.inputTokens = u.input;
  if (u.output !== undefined) out.outputTokens = u.output;
  const cost = field(capability, 'cost');
  const note = isRecord(cost) ? cost.note : null;
  const rates = noteRates(note);
  if (rates.some((r) => r.unit === 'characters')) {
    const text = sentText(payload);
    if (text !== null) out.characters = [...text].length;
  }
  if (rates.some((r) => r.unit === 'second' || r.unit === 'minute')) {
    const secs = measuredSeconds(capability, field(payload, 'json')) ?? u.seconds;
    if (secs !== undefined) out.seconds = secs;
  }
  return out;
}
