// Ported to ESM from @dotenvx/dotenvx@2.38.2 (BSD-3-Clause, see LICENSE); changes: ESM factory
// createWindowsStore({ run, powershell }) with an injected async runner instead of execFileSync; spawns an
// absolute powershell.exe path (the caller's, default C:\Windows\System32\…) and refuses a bare or
// relative one, because Windows searches the current directory first for a bare name; the caller's target
// is used as-is (no "dotenvx:" prefix) and doubles as the UserName inside the script; the stdin payload is
// three ASCII lines (the operation, then the target and the secret as base64 of their UTF-8) that the C# class
// decodes and acts on, and the class writes the one ASCII JSON result line { ok, value?, notFound? } itself, so
// the target and the secret never pass through a cmdlet (PowerShell module logging records cmdlet parameters
// and pipeline input); adds -ExecutionPolicy Bypass and $ProgressPreference='SilentlyContinue' (no CLIXML
// progress on stderr); the script catches its own errors and prints { ok: false, error } instead of the raw
// secret; ERROR_NOT_FOUND on read/delete maps to null/false instead of an error; the class is renamed
// PixelRiverCredentialManager; values over the 2560-byte blob limit are refused before spawning; errors carry
// only a scrubbed reason (native-store-error.mjs).
// Source: src/lib/helpers/windowsCredentialManager.js
import { nativeStoreError } from './native-store-error.mjs';

/** Windows PowerShell 5.1 (never pwsh). The caller normally passes the SystemRoot-based path. */
const DEFAULT_POWERSHELL = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
/** CRED_MAX_CREDENTIAL_BLOB_SIZE (5 * 512 bytes); the blob is UTF-16LE. */
const MAX_BLOB_BYTES = 5 * 512;

// Fixed script: it never contains a target or a secret (script-block logging records script text). The target and
// the secret only ever reach static .NET calls, which module logging does not record; the error writer below is fed
// exception messages only.
const script = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference='SilentlyContinue'

function Write-Error-Result($message) {
    $json = ConvertTo-Json -InputObject ([ordered]@{ ok = $false; error = [string]$message }) -Compress
    # stdout is decoded with the console code page, so keep the line ASCII.
    $json = [regex]::Replace($json, '[^\x00-\x7F]', { param($m) '\u{0:x4}' -f [int][char]$m.Value })
    [Console]::Out.WriteLine($json)
}

try {
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;

public static class PixelRiverCredentialManager
{
    private const uint CRED_TYPE_GENERIC = 1;
    private const uint CRED_PERSIST_LOCAL_MACHINE = 2;
    private const int ERROR_NOT_FOUND = 1168;

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct Credential
    {
        public uint Flags;
        public uint Type;
        public string TargetName;
        public string Comment;
        public long LastWritten;
        public uint CredentialBlobSize;
        public IntPtr CredentialBlob;
        public uint Persist;
        public uint AttributeCount;
        public IntPtr Attributes;
        public string TargetAlias;
        public string UserName;
    }

    [DllImport("Advapi32.dll", EntryPoint = "CredWriteW", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CredWrite(ref Credential credential, uint flags);

    [DllImport("Advapi32.dll", EntryPoint = "CredReadW", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CredRead(string target, uint type, uint flags, out IntPtr credentialPtr);

    [DllImport("Advapi32.dll", EntryPoint = "CredDeleteW", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CredDelete(string target, uint type, uint flags);

    [DllImport("Advapi32.dll", SetLastError = true)]
    private static extern void CredFree(IntPtr credentialPtr);

    public static string Read(string target)
    {
        IntPtr credentialPtr;
        if (!CredRead(target, CRED_TYPE_GENERIC, 0, out credentialPtr))
        {
            int error = Marshal.GetLastWin32Error();
            if (error == ERROR_NOT_FOUND) return null;
            throw new Win32Exception(error);
        }

        try
        {
            Credential credential = (Credential)Marshal.PtrToStructure(credentialPtr, typeof(Credential));
            if (credential.CredentialBlob == IntPtr.Zero || credential.CredentialBlobSize == 0) return null;
            return Marshal.PtrToStringUni(credential.CredentialBlob, (int)credential.CredentialBlobSize / 2);
        }
        finally
        {
            CredFree(credentialPtr);
        }
    }

    public static void Write(string target, string username, string secret)
    {
        IntPtr secretPtr = Marshal.StringToCoTaskMemUni(secret);
        try
        {
            Credential credential = new Credential();
            credential.Type = CRED_TYPE_GENERIC;
            credential.TargetName = target;
            credential.CredentialBlobSize = (uint)Encoding.Unicode.GetByteCount(secret);
            credential.CredentialBlob = secretPtr;
            credential.Persist = CRED_PERSIST_LOCAL_MACHINE;
            credential.UserName = username;

            if (!CredWrite(ref credential, 0))
            {
                throw new Win32Exception(Marshal.GetLastWin32Error());
            }
        }
        finally
        {
            Marshal.ZeroFreeCoTaskMemUnicode(secretPtr);
        }
    }

    public static bool Delete(string target)
    {
        if (!CredDelete(target, CRED_TYPE_GENERIC, 0))
        {
            int error = Marshal.GetLastWin32Error();
            if (error == ERROR_NOT_FOUND) return false;
            throw new Win32Exception(error);
        }
        return true;
    }

    private static string Decode(string[] lines, int index)
    {
        string line = index < lines.Length ? lines[index].Trim() : "";
        return Encoding.UTF8.GetString(Convert.FromBase64String(line));
    }

    // A JSON string literal that is pure ASCII (the console code page decodes stdout).
    private static string Quote(string s)
    {
        StringBuilder b = new StringBuilder("\"");
        foreach (char c in s)
        {
            if (c == '"' || c == '\\') b.Append('\\').Append(c);
            else if (c < 0x20 || c > 0x7e) b.Append("\\u").Append(((int)c).ToString("x4"));
            else b.Append(c);
        }
        return b.Append('"').ToString();
    }

    // stdin: the operation, then the target and the secret as base64 of their UTF-8, one per line. Returns the result line.
    public static string Run(string input)
    {
        string[] lines = (input ?? "").Replace("\r", "").Split('\n');
        string op = lines.Length > 0 ? lines[0].Trim() : "";
        string target = Decode(lines, 1);
        if (target.Length == 0) throw new ArgumentException("missing credential target");
        if (op == "get")
        {
            string secret = Read(target);
            return secret == null ? "{\"ok\":false,\"notFound\":true}" : "{\"ok\":true,\"value\":" + Quote(secret) + "}";
        }
        if (op == "set")
        {
            Write(target, target, Decode(lines, 2));
            return "{\"ok\":true}";
        }
        if (op == "delete") return Delete(target) ? "{\"ok\":true}" : "{\"ok\":false,\"notFound\":true}";
        throw new ArgumentException("unsupported credential operation");
    }
}
'@

    [Console]::Out.WriteLine([PixelRiverCredentialManager]::Run([Console]::In.ReadToEnd()))
} catch {
    Write-Error-Result $_.Exception.Message
}
`;

const encodedScript = Buffer.from(script, 'utf16le').toString('base64');
const ARGS = Object.freeze(['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodedScript]);

/** The script's stdin: the operation, then base64 of the UTF-8 target and secret (empty for get and delete), one per line. */
function payloadLines({ op, target, secret }) {
  const b64 = (s) => Buffer.from(String(s), 'utf8').toString('base64');
  return `${op}\n${b64(target)}\n${typeof secret === 'string' ? b64(secret) : ''}\n`;
}

/** The helper's result line: the last stdout line that parses as { ok: boolean, … }. */
function parseResult(stdout) {
  const lines = String(stdout ?? '').split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (!line.startsWith('{')) continue;
    try {
      const value = JSON.parse(line);
      if (value && typeof value === 'object' && typeof value.ok === 'boolean') return value;
    } catch {
      // not our line
    }
  }
  return null;
}

/**
 * @param {{ run: (opts: { cmd: string, args: string[], input?: string, timeoutMs?: number }) => Promise<{ code: number|null, stdout: string, stderr: string }>,
 *   powershell?: string }} deps `powershell` must be a drive-absolute path to powershell.exe.
 * @returns {{ get(target: string): Promise<string|null>, set(target: string, value: string): Promise<true>, delete(target: string): Promise<boolean> }}
 */
export function createWindowsStore({ run, powershell = DEFAULT_POWERSHELL }) {
  if (typeof powershell !== 'string' || !/^[A-Za-z]:[\\/]/.test(powershell)) {
    throw new Error('createWindowsStore: powershell must be an absolute path (a bare name is searched for in the current directory first)');
  }
  async function call(payload, what) {
    const secrets = typeof payload.secret === 'string' ? [payload.secret] : [];
    let result;
    try {
      result = await run({ cmd: powershell, args: [...ARGS], input: payloadLines(payload) });
    } catch (error) {
      throw nativeStoreError(what, { error, windows: true });
    }
    const out = parseResult(result?.stdout);
    if (!out) throw nativeStoreError(what, { result, secrets, windows: true });
    if (!out.ok && !out.notFound) throw nativeStoreError(what, { detail: String(out.error || 'unknown error'), secrets, windows: true });
    return out;
  }

  return {
    async get(target) {
      const out = await call({ op: 'get', target }, 'failed to read from Windows Credential Manager');
      if (!out.ok) return null;
      return typeof out.value === 'string' ? out.value.trim() || null : null;
    },

    async set(target, value) {
      const what = 'failed to save to Windows Credential Manager';
      if (typeof value !== 'string') throw nativeStoreError(what, { detail: 'the value must be a string', code: 'NATIVE_INVALID_VALUE' });
      if (Buffer.byteLength(value, 'utf16le') > MAX_BLOB_BYTES) {
        throw nativeStoreError(what, { detail: `value too long (at most ${MAX_BLOB_BYTES / 2} UTF-16 characters)`, code: 'NATIVE_INVALID_VALUE' });
      }
      const out = await call({ op: 'set', target, secret: value }, what);
      if (!out.ok) throw nativeStoreError(what, { detail: 'the helper did not confirm the write', windows: true });
      return true;
    },

    async delete(target) {
      const out = await call({ op: 'delete', target }, 'failed to delete from Windows Credential Manager');
      return out.ok;
    },
  };
}
