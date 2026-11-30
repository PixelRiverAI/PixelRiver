// Minimal argv parser: positionals in `_`, flags as strings or booleans.

/**
 * Flags that never take a value for any command (so they never swallow a following positional). A flag that some
 * command reads with a value (`audio coverage --build current`, `wiki verdict --build <sha>`) is never one; its `--no-X`
 * form (`playtest --no-build`) still reads as `X: false`.
 */
const BOOLEAN_FLAGS = new Set([
  'help', 'version', 'json', 'force', 'strict', 'transparent', 'fast', 'all', 'preview',
]);

const SHORT: Record<string, string | undefined> = { h: 'help', v: 'version' };

export function parseArgs(argv: string[], opts: { boolean?: Iterable<string> } = {}): { _: string[]; flags: Record<string, string | boolean> } {
  const booleans = new Set([...BOOLEAN_FLAGS, ...(opts.boolean ?? [])]);
  const _ = [];
  const flags: Record<string, string | boolean> = {};
  let i = 0;
  while (i < argv.length) {
    const tok = argv[i];
    if (tok === '--') {
      _.push(...argv.slice(i + 1));
      break;
    }
    // a token with a space is text ("--seed now works"), never a flag name
    if (tok.startsWith('--') && tok.length > 2 && !/\s/.test(tok.split('=')[0])) {
      const body = tok.slice(2);
      const eq = body.indexOf('=');
      if (eq >= 0) {
        flags[body.slice(0, eq)] = body.slice(eq + 1);
        i += 1;
        continue;
      }
      // `--no-X` is `X: false`, unless the command declares `no-X` itself as a boolean flag (`services setup
      // --no-questions`): then it stays `no-X: true`, the name the command checks.
      if (body.startsWith('no-') && body.length > 3 && !booleans.has(body)) {
        flags[body.slice(3)] = false;
        i += 1;
        continue;
      }
      const next = argv[i + 1];
      if (!booleans.has(body) && next !== undefined && isValue(next)) {
        flags[body] = next;
        i += 2;
      } else {
        flags[body] = true;
        i += 1;
      }
      continue;
    }
    if (/^-[A-Za-z]$/.test(tok)) {
      flags[SHORT[tok[1]] ?? tok[1]] = true;
      i += 1;
      continue;
    }
    _.push(tok);
    i += 1;
  }
  return { _, flags };
}

/**
 * Every value of a repeatable flag (`parseArgs` keeps only the last), in argv order. Tokens are read the way
 * `parseArgs` reads them: `--name=value`, or `--name value` when the next token is a value; a bare `--name`
 * contributes nothing, and scanning stops at `--`.
 * @param argv the raw argv (flags and positionals)
 * @param name flag name without the dashes
 */
export function collectRepeated(argv: string[], name: string): string[] {
  const out = [];
  const flag = `--${name}`;
  for (let i = 0; i < (argv?.length ?? 0); i++) {
    const tok = argv[i];
    if (tok === '--') break;
    if (typeof tok !== 'string') continue;
    if (tok.startsWith(`${flag}=`)) {
      out.push(tok.slice(flag.length + 1));
    } else if (tok === flag) {
      const next = argv[i + 1];
      if (next !== undefined && isValue(next)) {
        out.push(next);
        i += 1;
      }
    }
    // A value never starts with "--" (see isValue), so another flag's value can never look like ours.
  }
  return out;
}

/**
 * Only `--name` and single-letter `-x` look like flags; anything else ("-5", "- 5 HP on hit", "-") is a value, and so is
 * free text that starts with dashes ("--fast mode breaks": a flag name has no spaces). One dashed word as a value
 * needs the `--flag=--word` form.
 */
function isValue(tok: string) {
  if (tok.startsWith('--') && tok.length > 2) return /\s/.test(tok);
  return !/^-[A-Za-z]$/.test(tok);
}
