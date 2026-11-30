// Ported to ESM from @dotenvx/dotenvx@2.38.2 (BSD-3-Clause, see LICENSE); changes: ESM factory
// createLinuxStore({ run }) with an injected async runner instead of execFileSync; attributes
// service=pixelriver, target=<caller's target> (was service=dotenvx, public-key=<key>) and the target as the
// label; lookup / clear with no match (exit 1, empty stderr) map to null / false instead of an error;
// set returns true; values of 8192 UTF-8 bytes or more are refused before spawning and any stderr on
// store is a failure (secret-tool reads at most 8192 bytes, prints "password is too long", stores the
// truncated value and exits 0); errors carry only a scrubbed reason (native-store-error.mjs).
// Source: src/lib/helpers/linuxSecretService.js
import { nativeStoreError } from './native-store-error.mjs';

const SECRET_TOOL_BIN = 'secret-tool';
const SERVICE = 'pixelriver';
/** secret-tool's stdin buffer: longer passwords are silently truncated. */
const MAX_SECRET_BYTES = 8192;

function attributes(target) {
  return ['service', SERVICE, 'target', target];
}

/**
 * @param {{ run: (opts: { cmd: string, args: string[], input?: string, timeoutMs?: number }) => Promise<{ code: number|null, stdout: string, stderr: string }> }} deps
 * @returns {{ get(target: string): Promise<string|null>, set(target: string, value: string): Promise<true>, delete(target: string): Promise<boolean> }}
 */
export function createLinuxStore({ run }) {
  return {
    async get(target) {
      const what = 'failed to read from Linux Secret Service';
      let result;
      try {
        result = await run({ cmd: SECRET_TOOL_BIN, args: ['lookup', ...attributes(target)] });
      } catch (error) {
        throw nativeStoreError(what, { error, linux: true });
      }
      if (result.code === 0) return String(result.stdout ?? '').trim() || null;
      if (result.code === 1 && !String(result.stderr ?? '').trim()) return null; // no matching item
      throw nativeStoreError(what, { result, secrets: [String(result.stdout ?? '').trim()], linux: true });
    },

    async set(target, value) {
      const what = 'failed to save to Linux Secret Service';
      if (typeof value !== 'string') throw nativeStoreError(what, { detail: 'the value must be a string', code: 'NATIVE_INVALID_VALUE' });
      if (Buffer.byteLength(value, 'utf8') >= MAX_SECRET_BYTES) {
        throw nativeStoreError(what, { detail: `value too long (secret-tool stores at most ${MAX_SECRET_BYTES - 1} UTF-8 bytes)`, code: 'NATIVE_INVALID_VALUE' });
      }
      let result;
      try {
        result = await run({ cmd: SECRET_TOOL_BIN, args: ['store', `--label=${target}`, ...attributes(target)], input: value });
      } catch (error) {
        throw nativeStoreError(what, { error, linux: true });
      }
      // secret-tool can warn and still exit 0 (e.g. after truncating), so any stderr is a failure.
      if (result.code !== 0 || String(result.stderr ?? '').length > 0) throw nativeStoreError(what, { result, secrets: [value], linux: true });
      return true;
    },

    async delete(target) {
      const what = 'failed to delete from Linux Secret Service';
      let result;
      try {
        result = await run({ cmd: SECRET_TOOL_BIN, args: ['clear', ...attributes(target)] });
      } catch (error) {
        throw nativeStoreError(what, { error, linux: true });
      }
      if (result.code === 0) return true;
      if (result.code === 1 && !String(result.stderr ?? '').trim()) return false; // nothing matched
      throw nativeStoreError(what, { result, linux: true });
    },
  };
}
