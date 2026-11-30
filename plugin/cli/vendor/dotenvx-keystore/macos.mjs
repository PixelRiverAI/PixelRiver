// Ported to ESM from @dotenvx/dotenvx@2.38.2 (BSD-3-Clause, see LICENSE); changes: ESM factory
// createMacStore({ run }) with an injected async runner instead of execFileSync/spawnSync; service
// "pixelriver" with the caller's target as the account and the label; get/delete map "item not found"
// (exit 44) to null/false instead of an error; set returns true; validation failures keep their
// reason (code NATIVE_INVALID_VALUE) and are raised before spawning; errors carry only a scrubbed
// reason (native-store-error.mjs).
// Source: src/lib/helpers/macosKeychain.js
import { nativeStoreError } from './native-store-error.mjs';

const SECURITY_BIN = '/usr/bin/security';
const SERVICE = 'pixelriver';
/** `security` exit status for errSecItemNotFound. */
const ITEM_NOT_FOUND = 44;

function quoteArgument(value) {
  if (typeof value !== 'string' || /[\r\n\0]/.test(value)) throw new Error('the target or value contains a line break or NUL');
  return '"' + value.replace(/[\\"]/g, '\\$&') + '"';
}

/**
 * @param {{ run: (opts: { cmd: string, args: string[], input?: string, timeoutMs?: number }) => Promise<{ code: number|null, stdout: string, stderr: string }> }} deps
 * @returns {{ get(target: string): Promise<string|null>, set(target: string, value: string): Promise<true>, delete(target: string): Promise<boolean> }}
 */
export function createMacStore({ run }) {
  return {
    async get(target) {
      const what = 'failed to read from macOS Keychain';
      let result;
      try {
        result = await run({ cmd: SECURITY_BIN, args: ['find-generic-password', '-s', SERVICE, '-a', target, '-w'] });
      } catch (error) {
        throw nativeStoreError(what, { error });
      }
      if (result.code === 0) return String(result.stdout ?? '').trim() || null;
      if (result.code === ITEM_NOT_FOUND) return null;
      throw nativeStoreError(what, { result, secrets: [String(result.stdout ?? '').trim()] });
    },

    async set(target, value) {
      const what = 'failed to save to macOS Keychain';
      let input;
      try {
        input = ['add-generic-password', '-U', '-s', SERVICE, '-a', target, '-l', target, '-w', value].map(quoteArgument).join(' ') + '\n';
      } catch (error) {
        throw nativeStoreError(what, { detail: error.message, code: 'NATIVE_INVALID_VALUE' });
      }
      // security's 4096-byte line buffer must also consume the newline and NUL.
      if (Buffer.byteLength(input, 'utf8') >= 4096) throw nativeStoreError(what, { detail: 'Keychain command too long (keep the value well under 4 KB)', code: 'NATIVE_INVALID_VALUE' });
      let result;
      try {
        result = await run({ cmd: SECURITY_BIN, args: ['-i'], input });
      } catch (error) {
        throw nativeStoreError(what, { error });
      }
      // Interactive security can exit zero on failure, so inspect stderr too.
      if (result.code !== 0 || String(result.stderr ?? '').length > 0) throw nativeStoreError(what, { result, secrets: [value] });
      return true;
    },

    async delete(target) {
      const what = 'failed to delete from macOS Keychain';
      let result;
      try {
        result = await run({ cmd: SECURITY_BIN, args: ['delete-generic-password', '-s', SERVICE, '-a', target] });
      } catch (error) {
        throw nativeStoreError(what, { error });
      }
      if (result.code === 0) return true;
      if (result.code === ITEM_NOT_FOUND) return false;
      throw nativeStoreError(what, { result });
    },
  };
}
