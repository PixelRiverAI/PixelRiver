// `pixelriver capabilities [--json]` and `pixelriver capabilities --host [<id|family>] [--tools <names>] [--json]`
import path from 'node:path';
import { capabilities, defaultServicesStatus, imagePolicy } from '../capabilities.mts';
import { codexCliInfo, codexCliLine } from '../host.mts';
import { MODEL_UNDISCOVERED, codexBillsKey, codexStatus, paidPicture, pictureYes } from '../image.mts';
import { usage } from '../output.mts';
import { findProjectRoot } from '../project.mts';
import type { PlaywrightScope } from '../resolve-playwright.mts';
import { unpaidWhy } from '../services/paid-words.mts';
import { hostProfileResult } from './host.mts';
import type { CommandContext } from './index.mts';

/** The project's image policy as one line under `preferred`, or null with no policy (the --json shape is pinned). */
function policyLine(cwd: string, env: Record<string, string | undefined>) {
  const p = imagePolicy(findProjectRoot(cwd), { env });
  if (p.error) return `  policy: ${p.error}: pixelriver image refuses without --provider`;
  const set = [...(p.provider ? [p.account ? `the user's ${p.provider === 'codex' ? 'ChatGPT plan' : 'OpenAI API key'} for every game (Studio > Settings > OpenAI)` : `services.imageProvider=${p.provider}`] : []), ...(p.stop ? [`${p.stopKey ?? 'services.onOutOfCredits'}=stop`] : [])];
  if (!set.length) return null;
  return `  policy: ${set.join(', ')}: ${p.provider ? `pixelriver image uses only ${p.provider}` : 'pixelriver image uses OpenAI only, never Codex by itself'}`;
}

/** What the codex line says after its label: usable (and who pays), not found, or found but not usable here and why (the text form only). */
function codexLine(usable: boolean, billsKey: boolean, cwd: string, env: Record<string, string | undefined> = process.env) {
  if (usable) return `yes (a sandboxed codex exec that may write only a fresh temp folder of its own; ${billsKey ? 'signed in with an API key, which pays for each picture: codex login and ChatGPT uses a plan instead' : 'uses your Codex plan'})`;
  const { found, problem } = codexStatus({ cwd, env });
  if (!found || !problem) return 'no';
  if (problem.code === 'codex-windows-sandbox-missing') {
    return `found, but ${problem.why} (turn it on with [windows] sandbox = "elevated" or "unelevated" in ${String(env.CODEX_HOME ?? '').trim() ? path.join(env.CODEX_HOME!.trim(), 'config.toml') : '~/.codex/config.toml'}; until then pixelriver image does not use Codex)`;
  }
  return `found, but ${problem.why} (${problem.fix})`;
}

const SCOPE_WORDS: Readonly<Record<PlaywrightScope, string>> = { project: "the game's own", cli: "next to the PixelRiver CLI, not the game's", global: "installed globally, not the game's" };

/** Where the Playwright found is: "1.65.1, the game's own: <path>" (version and scope when known). */
export function playwrightWhere(p: { from: string | null; scope: PlaywrightScope | null; version: string | null }): string {
  const words = [p.version, p.scope ? SCOPE_WORDS[p.scope] : null].filter(Boolean).join(', ');
  return words ? `${words}: ${p.from}` : String(p.from);
}

/** @param ctx */
export async function run(ctx: CommandContext & { env?: Record<string, string | undefined> }) {
  const { cwd, flags } = ctx;
  // --host (or --host <id|family>, the hint a hook passes): the one-line host profile instead of the machine summary
  if (flags.host !== undefined && flags.host !== false) return hostProfileResult(ctx, 'pixelriver capabilities --host');
  if (flags.tools !== undefined) usage('--tools goes with --host: pixelriver capabilities --host --tools <your tool names>');
  const env = ctx.env ?? process.env;
  // the installed Codex CLI: its version against the checked one, hooks and update_plan; never fails the command
  // the rows the services summary saw (text only: the --json shape is pinned): the host's own image tool, when ready
  let seen: Awaited<ReturnType<typeof defaultServicesStatus>>['rows'] = [];
  const servicesStatus = async (opts: Parameters<typeof defaultServicesStatus>[0]) => {
    const r = await defaultServicesStatus(opts);
    seen = Array.isArray(r?.rows) ? r.rows : [];
    return r;
  };
  const [machine, codexCli] = await Promise.all([capabilities({ cwd, env, servicesStatus }), codexCliInfo({ cwd, env }).catch(() => null)]);
  const own = seen.find((r) => r?.state === 'ready' && r.surface === 'host-native' && r.kind === 'image-gen');
  const c = { ...machine, codexCli };
  const yn = (b: unknown) => (b ? 'yes' : 'no');
  const i = c.image;
  const models = i.model === MODEL_UNDISCOVERED && i.fastModel === MODEL_UNDISCOVERED ? `model: ${MODEL_UNDISCOVERED} (newest gpt-image-*)` : `model ${i.model}, --fast ${i.fastModel}`;
  const policy = policyLine(cwd, env);
  // no provider chosen and a key usable: whether the owner's words let it pay (image.mts pictureMaker)
  const said = paidPicture(findProjectRoot(cwd), { env });
  const { words } = said;
  const codexKey = i.codex && await codexBillsKey({ env, cwd });
  const paid = !i.openai || i.preferred === 'openai' || imagePolicy(findProjectRoot(cwd), { env }).provider ? null
    : words === 'ask' && i.codex ? '  choice: not made: both can make pictures, so pixelriver image asks the user once (image-provider-unset); record it with pixelriver project set services.imageProvider=openai (or codex)'
      : words === 'no' ? `  paid: the OpenAI key is not used (${unpaidWhy(said, 'picture')}), so pixelriver image ${i.preferred === 'codex' ? 'uses Codex' : 'refuses'}; if they said otherwise: pixelriver project set with ${pictureYes(said)}` : null;
  const lines = [
    'image generation:',
    `  openai  (stored key or OPENAI_API_KEY):  ${yn(i.openai)}`,
    `  codex   (codex CLI found):               ${codexLine(i.codex, codexKey, cwd, env)}`,
    `  host    (this agent's own image tool):   ${own ? `yes, no key needed (${own.capability}; pixelriver services show ${own.provider})` : 'no'}`,
    `  gemini  (GEMINI_API_KEY/GOOGLE_API_KEY): ${yn(i.gemini)}`,
    `  comfyui (127.0.0.1:8188):                ${yn(i.comfyui)}`,
    `  preferred: ${i.preferred ?? 'none'} (pixelriver image supports: ${i.supported.join(', ')}; ${models})`,
    ...(policy ? [policy] : []),
    ...(paid ? [paid] : []),
    `  scope: ${i.scope === 'targets' ? 'targets only (PIXELRIVER_IMAGE_SCOPE=targets): --purpose asset is refused' : 'targets and assets'}`,
    `playwright: ${c.playwright.available ? `available (${playwrightWhere(c.playwright)})` : 'not found'}; chromium installed: ${yn(c.playwright.browserInstalled)}`,
  ];
  if (c.playwright.install) lines.push(`  install: ${c.playwright.install}`);
  const s = c.services;
  lines.push(`services: ${s.ready} ready, ${s.free} free, ${s.needsKey} need a key (pixelriver services status)`);
  if (c.codexCli) lines.push(codexCliLine(c.codexCli));
  lines.push('host: pixelriver capabilities --host (this session\'s host, effort, orchestration rungs and task-list tool)');
  return { data: c, text: lines.join('\n') };
}
