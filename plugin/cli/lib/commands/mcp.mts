// `pixelriver mcp`: the PixelRiver gateway MCP server on stdin/stdout (services/mcp-server.mts). Codex starts it from the
// plugin's .codex-mcp.json; Claude Code users who want it register it with `pixelriver services connect pixelriver-gateway
// --host claude`. Only protocol messages go to stdout; this command prints nothing else there.
import { usage } from '../output.mts';
import { runMcpServer } from '../services/mcp-server.mts';
import type { CommandContext } from './index.mts';

const GLOBAL_FLAGS = Object.freeze(['cwd', 'json']);
/** The host that started the gateway (.codex-mcp.json passes codex): Codex gives the server no CODEX_CI to detect it by. */
const HOSTS: readonly unknown[] = Object.freeze(['claude', 'codex', 'copilot']);

/** @param ctx */
export async function run(ctx: CommandContext & { env?: Record<string, string | undefined>; stdin?: NodeJS.ReadableStream; deps?: Record<string, any> }) {
  if (ctx.argv.length) usage('pixelriver mcp takes no arguments (it speaks MCP on stdin/stdout)');
  if (Object.keys(ctx.flags).some((f) => !GLOBAL_FLAGS.includes(f) && f !== 'host')) usage('pixelriver mcp takes only --host <claude|codex|copilot> (and --cwd and --json, which it ignores: it speaks MCP, not CLI output)');
  const host = ctx.flags.host;
  if (host !== undefined && !HOSTS.includes(host)) usage(`--host must be one of: ${HOSTS.join(', ')}`);
  const input = ctx.stdin ?? process.stdin;
  await runMcpServer({ input, output: ctx.stdout, stderr: ctx.stderr, deps: { ...(ctx.deps ?? {}), env: ctx.env ?? process.env, cwd: ctx.cwd, ...(host ? { host } : {}) } });
  if (input === process.stdin) {
    // The client is gone. A call abandoned mid-poll must not keep the process alive: exit soon unless nothing
    // is left running (an unref'd timer fires only while something else still holds the event loop).
    setTimeout(() => process.exit(), 1000).unref();
  }
  return { data: null, silent: true, exitCode: 0 };
}
