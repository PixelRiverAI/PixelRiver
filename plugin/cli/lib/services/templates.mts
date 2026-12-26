// Card request templates: the one language of the requests a provider card carries for PixelRiver to send (a bake-off
// judge's `request`, a capability's `operations`). A string that is exactly `{{x}}` becomes the value of x (any JSON:
// a list stays a JSON array); placeholders in a longer string interpolate as text; `{"$each": "<list>", "template": …}`
// repeats a template per item. A name may hold dots (`size.width`, `rig.job`): the caller provides it as one flat key.
// An unknown placeholder is an error, never an empty string.
//
// Operations add what a request needs beyond plain values: a size option's width and height (`optionVars`), a file
// inside a JSON body or a form (`fileMark`: the broker reads the file, under its path guard, where the mark stands),
// and URL templates whose values are percent-encoded (`renderUrl`).
import { CliError } from '../output.mts';
import { isRecord } from '../guards.mts';

/** How a template failure is reported: the bake-off judges pass their own (`bakeoff-judge-failed`). */
export type TemplateFail = (message: string) => Error;
const defaultFail: TemplateFail = (message) => new CliError(message, 1, { error: { code: 'template-invalid', fix: "fix the card's request template (pixelriver services show <provider> --json)" } });

/** A placeholder: `{{name}}`, `{{ name }}` or a dotted name `{{size.width}}`. */
const NAME = '[A-Za-z]\\w*(?:\\.[A-Za-z]\\w*)*';
const WHOLE_RE = new RegExp(`^\\{\\{\\s*(${NAME})\\s*\\}\\}$`);
const INLINE_RE = new RegExp(`\\{\\{\\s*(${NAME})\\s*\\}\\}`, 'g');
const MAX_DEPTH = 32;
const INVISIBLE_RE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
/** One line of untrusted text for a message: invisible characters as spaces, whitespace collapsed, clipped. */
const clean = (v: unknown, max: number) => String(v ?? '').replace(INVISIBLE_RE, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * Every placeholder name a template uses (`$each` lists included), for checking a card before anything is sent.
 * Inside an `$each` template, `item` and `index` are the item's own and are not listed.
 */
export function placeholdersOf(tpl: unknown, found: Set<string> = new Set(), depth = 0, inEach = false): Set<string> {
  if (depth > MAX_DEPTH) return found;
  if (typeof tpl === 'string') {
    for (const m of tpl.matchAll(INLINE_RE)) if (!(inEach && (m[1] === 'item' || m[1] === 'index'))) found.add(m[1]);
  } else if (Array.isArray(tpl)) {
    for (const item of tpl) placeholdersOf(item, found, depth + 1, inEach);
  } else if (isRecord(tpl)) {
    const each = typeof tpl.$each === 'string';
    if (each) found.add(String(tpl.$each));
    for (const [k, v] of Object.entries(tpl)) if (k !== '$each') placeholdersOf(v, found, depth + 1, inEach || each);
  }
  return found;
}

/**
 * Render a request template: a string that is exactly `{{x}}` becomes the value of x (any JSON); placeholders in a
 * longer string interpolate as text (lists joined with "; "); `{"$each": "<list var>", "template": …}` renders the
 * template once per item (an object item's fields, or `{{item}}`, plus `{{index}}`), spliced into an array; a template
 * that is itself an array splices all of its items per list item (`[label text, image]` for each candidate). An
 * unknown placeholder is a failure (the card's template is wrong).
 */
export function renderTemplate(tpl: unknown, vars: Record<string, unknown>, fail: TemplateFail = defaultFail, depth = 0): unknown {
  if (depth > MAX_DEPTH) throw fail('the request template nests too deeply');
  const lookup = (name: string) => {
    if (!Object.hasOwn(vars, name)) throw fail(`the card's request template uses {{${name}}}, which PixelRiver does not provide`);
    return vars[name];
  };
  const asText = (v: unknown): string => (v === null || v === undefined ? '' : Array.isArray(v) ? v.map(asText).join('; ') : isRecord(v) ? JSON.stringify(v) : String(v));
  const isEach = (v: unknown): v is Record<string, unknown> & { $each: string } => isRecord(v) && typeof v.$each === 'string';
  const each = (spec: Record<string, unknown> & { $each: string }): unknown[] => {
    const items = lookup(spec.$each);
    if (!Array.isArray(items)) throw fail(`{"$each": "${clean(spec.$each, 40)}"} needs a list`);
    const many = Array.isArray(spec.template);
    return items.flatMap((item, index) => {
      const one = renderTemplate(spec.template, { ...vars, ...(isRecord(item) ? item : { item }), index }, fail, depth + 1);
      return many ? one : [one];
    });
  };
  if (typeof tpl === 'string') {
    const whole = WHOLE_RE.exec(tpl);
    if (whole) return structuredClone(lookup(whole[1]) ?? null);
    return tpl.replace(INLINE_RE, (_, name) => asText(lookup(name)));
  }
  if (Array.isArray(tpl)) return tpl.flatMap((item) => (isEach(item) ? each(item) : [renderTemplate(item, vars, fail, depth + 1)]));
  if (isRecord(tpl)) return isEach(tpl) ? each(tpl) : Object.fromEntries(Object.entries(tpl).map(([k, v]) => [k, renderTemplate(v, vars, fail, depth + 1)]));
  return tpl;
}

/**
 * Render a URL template (a path such as `/v1/tasks/{{job}}`): each value is percent-encoded as one path or query
 * part, so a value can never add a segment, a query or another host. A list, an object or a file is refused.
 */
export function renderUrl(tpl: string, vars: Record<string, unknown>, fail: TemplateFail = defaultFail): string {
  return tpl.replace(INLINE_RE, (_, name: string) => {
    if (!Object.hasOwn(vars, name)) throw fail(`the card's request template uses {{${name}}}, which PixelRiver does not provide`);
    const v = vars[name];
    if (typeof v === 'string' && isFileMark(v)) throw fail(`{{${name}}} is a file, which cannot go in a URL`);
    if (!(typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')) throw fail(`{{${name}}} in a URL needs a single value`);
    // `.` and `..` survive encoding and would move the path: never a URL part
    if (v === '.' || v === '..') throw fail(`{{${name}}} is "${v}", which would change the URL's path`);
    if (v === UNSET) throw fail(`{{${name}}} is unset, and a URL part needs a value`);
    return encodeURIComponent(String(v));
  });
}

/** A `WxH` size as its two numbers, or null. */
export function sizeParts(value: unknown): { width: number; height: number } | null {
  const m = typeof value === 'string' ? /^([1-9][0-9]{0,4})x([1-9][0-9]{0,4})$/.exec(value) : null;
  return m ? { width: Number(m[1]), height: Number(m[2]) } : null;
}

/**
 * The template values of one option: its value by its name, and for a size (`WxH`) also `<name>.width` and
 * `<name>.height` as numbers. A list option's value stays a list (a JSON array where `{{name}}` is the whole value).
 */
export function optionVars(name: string, type: string, value: unknown): Record<string, unknown> {
  const vars: Record<string, unknown> = { [name]: value };
  if (type === 'size') {
    const size = sizeParts(value);
    if (size) Object.assign(vars, { [`${name}.width`]: size.width, [`${name}.height`]: size.height });
  }
  return vars;
}

// A file stands in a rendered template as a mark: a string no card text holds (it starts and ends with a NUL). The
// runner hands the broker the mark's place and the file; the broker reads the file under its path guard, records its
// hash and puts its bytes there (base64 or a data URI) or sends it as a multipart field.
const MARK_RE = /^\u0000pixelriver-file:(\d{1,4})\u0000$/;
const MARK_ANY_RE = /\u0000pixelriver-file:\d{1,4}\u0000/;

/** The mark of file number `n` of a request, to put in a template's values. */
export const fileMark = (n: number) => `\u0000pixelriver-file:${n}\u0000`;
const isFileMark = (s: string) => MARK_RE.test(s);

/** The number of the file a whole value marks, or null. */
export function markedFile(value: unknown): number | null {
  const m = typeof value === 'string' ? MARK_RE.exec(value) : null;
  return m ? Number(m[1]) : null;
}

/**
 * The value of an optional option or input a run leaves unset: in a JSON body or a form, the field (or list item) that
 * holds only it is left out; anywhere else (inside a longer text, in a URL) it is refused.
 */
export const UNSET = '\u0000pixelriver-unset\u0000';

/** A place in a JSON value: object keys and array indexes from the root. */
export type JsonPlace = Array<string | number>;

/**
 * Settle the marks of a rendered JSON body: a field or list item that is UNSET is left out, and so is an object whose
 * every field was; each whole-value file
 * mark becomes null and is returned with its place and file number. A mark inside a longer string is refused: a file
 * is a whole value (a base64 field, a data URI), and an unset value leaves out a whole field.
 */
export function settleMarks(value: unknown, fail: TemplateFail = defaultFail): { body: unknown; files: Array<{ at: JsonPlace; file: number }> } {
  const files: Array<{ at: JsonPlace; file: number }> = [];
  const DROP = Symbol('drop');
  const walk = (v: unknown, at: JsonPlace, depth: number): unknown => {
    if (depth > MAX_DEPTH * 2) throw fail('the request body nests too deeply');
    if (typeof v === 'string') {
      if (v === UNSET) return DROP;
      const n = markedFile(v);
      if (n !== null) {
        files.push({ at, file: n });
        return null;
      }
      if (MARK_ANY_RE.test(v) || v.includes(UNSET)) throw fail('a file or an unset value can only stand as a whole value in a request body, never inside a longer text');
      return v;
    }
    if (Array.isArray(v)) {
      const out: unknown[] = [];
      for (const x of v) {
        const w = walk(x, [...at, out.length], depth + 1);
        if (w !== DROP) out.push(w);
      }
      return out;
    }
    if (isRecord(v)) {
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v)) {
        const w = walk(x, [...at, k], depth + 1);
        if (w !== DROP) out[k] = w;
      }
      // an object that held only unset values is left out too (a view of a list that names each by its key)
      return Object.keys(v).length > 0 && Object.keys(out).length === 0 ? DROP : out;
    }
    return v;
  };
  const body = walk(value, [], 0);
  return { body: body === DROP ? null : body, files };
}
