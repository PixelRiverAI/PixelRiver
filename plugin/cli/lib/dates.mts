// Date helpers: local calendar dates for headings, ISO-with-offset datetimes for metadata.

const pad = (n: number) => String(n).padStart(2, '0');

/** Local-date YYYY-MM-DD. */
export function localDate(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** ISO 8601 UTC datetime with offset designator, second precision: 2026-10-11T12:34:56Z. */
export function isoDateTime(d = new Date()) {
  return d.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** Whether `s` is a 'YYYY-MM-DD' that names a real day (not 2026-13-45 or 2026-02-30). */
export function isCalendarDay(s: unknown): s is string {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

/** Accept 'YYYY-MM-DD' (a real day) or a Date; return 'YYYY-MM-DD'. */
export function toDateString(input: unknown) {
  if (input === undefined || input === null) return localDate();
  if (input instanceof Date) return localDate(input);
  if (isCalendarDay(input)) return input;
  throw new Error(`Invalid date "${input}" (expected YYYY-MM-DD)`);
}

/** Full ISO 8601 datetime with seconds and an offset (Z or ±hh:mm). */
const ISO_DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/;

export function isIsoDateTime(value: unknown) {
  return typeof value === 'string' && ISO_DATETIME_RE.test(value) && !Number.isNaN(Date.parse(value));
}

/** Compact timestamp for folder names: 20261011-123456. */
export function stampForPath(d = new Date()) {
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

/** Local "YYYY-MM-DD HH:MM" (with ":SS" when `seconds`): how brief.md, the verdicts page and the scene pages date things. */
export function localDateTime(d = new Date(), { seconds = false }: { seconds?: boolean } = {}) {
  const base = `${localDate(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return seconds ? `${base}:${pad(d.getSeconds())}` : base;
}

/** An ISO time as the local "YYYY-MM-DD HH:MM" (localDateTime); the text itself when it does not parse ('' for none). */
export function localStamp(iso?: string | number | Date | null) {
  const d = new Date(iso ?? '');
  if (Number.isNaN(d.getTime())) return String(iso ?? '');
  return localDateTime(d);
}

/** An ISO time's local day, "YYYY-MM-DD" (its first ten characters when it does not parse). */
export const localDay = (iso?: string | number | Date | null) => localStamp(iso).slice(0, 10);
