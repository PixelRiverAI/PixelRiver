// Type guards and readers for values whose type the code does not know yet: parsed JSON, files, arguments, caught
// errors. Modules import these instead of keeping their own copies. Each one tests exactly what the tree's local
// copies test, so swapping a copy for an import never changes a result. No imports: anything may use this file.

/**
 * A non-null object that is not an array: `typeof v === 'object' && v !== null && !Array.isArray(v)`, the test of
 * nearly every local isObj and isRecord in the tree. A Map, a Date or a class instance passes too; a function does not
 * (its typeof is 'function'). Use isPlainRecord where only `{}`-made objects may pass.
 */
export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * A record made by `{}`, an object literal or JSON.parse, or one with a null prototype: never a Map, a Date, a class
 * instance or an array. The test of the services ledger's isPlainObject.
 */
export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * `value?.[key]` for a value of any type: undefined for null and undefined, otherwise the property exactly as a member
 * access reads it (own or inherited, through getters and proxies, on an object, an array, a function or a primitive's
 * prototype: a string's `length` is its length). It gives what the optional chain it replaces gave, for every value.
 */
export function field(value: unknown, key: PropertyKey): unknown {
  if (value === null || value === undefined) return undefined;
  // a primitive is read through its wrapper with the primitive itself as the receiver, as a member access does
  const target: object = Object(value);
  return Reflect.get(target, key, value);
}

/** `err?.code`: a Node system error's code ('ENOENT'), or whatever else the thrown value carries there. */
export const errorCode = (err: unknown): unknown => field(err, 'code');

/** `err?.message`: an Error's message, or whatever else the thrown value carries there (undefined for a thrown string). */
export const errorMessage = (err: unknown): unknown => field(err, 'message');

/** A number that is not NaN or an infinity: Number.isFinite, which never converts (a numeric string fails). */
export const isFiniteNumber = (value: unknown): value is number => Number.isFinite(value);

/** A whole number: Number.isInteger, which never converts (glTF indices and counts, budget figures). */
export const isInt = (value: unknown): value is number => Number.isInteger(value);
