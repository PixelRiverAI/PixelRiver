// What this machine can do: image providers + Playwright, plus a summary of `pixelriver services status`.
// Never includes secret values.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { errorMessage } from './guards.mts';
import { PROJECT_FILE, findProjectRoot, readProject } from './project.mts';
import { loadCards } from './services/cards.mts';
import { outOfCreditsSetting } from './services/credit-hold.mts';
import { servicesStatus as detectServicesStatus, pathLookup, untrustedRoots } from './services/detect.mts';
import { pixelriverHome } from './services/home.mts';
import { INSTALL_BROWSER_COMMAND, PLAYWRIGHT_INSTALL_STEPS, resolvePlaywright as defaultResolvePlaywright } from './resolve-playwright.mts';
import type { PlaywrightScope } from './resolve-playwright.mts';
import { browserProblem, chromiumState, gameFolderFor, gameSubfolders } from './browser-install.mts';
import { MODEL_UNDISCOVERED, cachedImageModels, codexStatus, imageChoiceOwed, imageScope, projectImageProvider, resolveOpenAIKey } from './image.mts';

const COMFYUI_URL = 'http://127.0.0.1:8188/system_stats';

type ServicesStatusOpts = { home: string; projectRoot: string | null; env: Record<string, string | undefined>; exclude: string[] };

async function defaultProbeHttp(url: string, timeoutMs = 800) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * What to do about Playwright and its Chromium, or null when a Playwright with its browser is there. With the game's
 * own Playwright: the install command (it runs that Playwright). Without one and no game yet (no package.json in the
 * game folder `root`): when a subfolder holds one, the game may sit there; else scaffold and npm install first, and
 * install no browser now (an install then runs whatever Playwright npx finds, a global one of another version, whose
 * build the game's Playwright does not launch). Otherwise the two install steps in the game folder.
 */
export function playwrightAdvice({ available, browserInstalled, scope, root }: { available: boolean; browserInstalled: boolean; scope: PlaywrightScope | null; root: string }): string | null {
  if (available && browserInstalled) return null;
  if (available && scope === 'project') return `in the game folder run: ${INSTALL_BROWSER_COMMAND}`;
  if (!existsSync(path.join(root, 'package.json'))) {
    const subs = gameSubfolders(root);
    if (subs.length) return `no package.json here, but ${subs.slice(0, 3).join(', ')} ${subs.length === 1 ? 'holds one' : 'each hold one'}: if the game sits there, run the commands in that folder (${INSTALL_BROWSER_COMMAND} <folder>)`;
    return `no game here yet: scaffold it (pixelriver scaffold <engine>) and run npm install first; install no browser now (after that, in the game folder: ${INSTALL_BROWSER_COMMAND})`;
  }
  return `in the game folder run: ${PLAYWRIGHT_INSTALL_STEPS}`;
}

/** The default services source: load the cards (seed, user, project) and run the status. */
export function defaultServicesStatus({ home, projectRoot, env, exclude }: ServicesStatusOpts) {
  return detectServicesStatus({ cards: loadCards({ home, projectRoot }), home, projectRoot, env, exclude });
}

/**
 * `{ ready, free, needsKey, top }` from the services status (top = its first 10 rows, best first). A failing
 * status never fails capabilities: the counts are 0 and `error` says why.
 */
async function servicesSummary({ env, cwd, servicesStatus, exclude }: { env: Record<string, string | undefined>; cwd: string; servicesStatus: NonNullable<NonNullable<Parameters<typeof capabilities>[0]>['servicesStatus']>; exclude: string[] }) {
  try {
    const root = findProjectRoot(cwd);
    const projectRoot = existsSync(path.join(root, PROJECT_FILE)) ? root : null;
    const { rows } = await servicesStatus({ home: pixelriverHome(env), projectRoot, env, exclude });
    const list = Array.isArray(rows) ? rows : [];
    const count = (state: string) => list.filter((r) => r?.state === state).length;
    return { ready: count('ready'), free: count('free'), needsKey: count('needs-key'), top: list.slice(0, 10) };
  } catch (err) {
    return { ready: 0, free: 0, needsKey: 0, top: [], error: String(errorMessage(err) ?? err).slice(0, 300) };
  }
}

/**
 * The project's image policy, as `pixelriver image` applies it when no --provider is passed: `provider` is
 * services.imageProvider, `stop` is a "stop" out-of-credits policy for OpenAI (services.openai.onOutOfCredits, else
 * services.onOutOfCredits; `stopKey` names the one that decided: OpenAI only, no automatic switch to Codex), and
 * `error` says why the policy cannot be used (`pixelriver image` then refuses without --provider). Never throws.
 * @param root the project root
 */
export function imagePolicy(root: string): { provider?: string; stop: boolean; stopKey?: string; error?: string } {
  const setting = outOfCreditsSetting(root, 'openai');
  const stop = setting.policy === 'stop';
  const how = stop ? { stopKey: setting.key } : {};
  try {
    // an unreadable project.json: pixelriver image's OpenAI key lookup refuses it (projectImageProvider alone says nothing)
    if (existsSync(path.join(root, PROJECT_FILE))) readProject(root);
    return { provider: projectImageProvider(root), stop, ...how };
  } catch (err) {
    return { stop, ...how, error: String(errorMessage(err) ?? err).slice(0, 300) };
  }
}

/**
 * `image.preferred` (see capabilities): what `pixelriver image` picks under `policy`, else the best provider it supports
 * that is usable here (Gemini and ComfyUI are detected, but pixelriver image does not call them).
 * `lookupFailed`: the OpenAI key lookup threw (an unreadable keys.json…), which pixelriver image runs first unless
 * the project names codex, so it refuses.
 */
function preferredImage(policy: ReturnType<typeof imagePolicy>, { openai, codex, lookupFailed, owed }: { openai: boolean; codex: boolean; lookupFailed: boolean; owed: boolean }) {
  if (policy.error) return null;
  // both usable and the user has not chosen: pixelriver image asks (image-provider-unset), it picks neither
  if (policy.provider === undefined && owed && openai && codex) return null;
  if (policy.provider === 'codex') return codex ? 'codex' : null;
  if (lookupFailed) return null;
  if (policy.provider === 'openai' || policy.stop) return openai ? 'openai' : null;
  return openai ? 'openai' : codex ? 'codex' : null;
}

/**
 * PATH lookups here (codex) and in the services summary skip the same directories as `pixelriver services status`
 * and `pixelriver run` (untrustedRoots(cwd): the project and its git work trees), so all three agree on what is installed.
 *
 * `image.openai` is true when `pixelriver image` could use a key: the vault credential for OpenAI or OPENAI_API_KEY
 * (resolved the same way, so the two agree; the value is read into memory and never shown). `image.codex`
 * follows `pixelriver image` too (`codexStatus`): `CODEX_BIN`, when set, must be an absolute path to an existing file outside
 * the game folder (and then PATH is not consulted), else `codex` on PATH outside the project; on Windows Codex's
 * Windows sandbox must be on (the text form says why a Codex that was found is not usable). `image.model` / `image.fastModel` are
 * the PIXELRIVER_IMAGE_MODEL pin, else the models in the discovery cache (`modelCache` in .pixelriver/services-state.json),
 * else "discovered on first use": no network call is ever made here. `image.preferred` is what `pixelriver image` would
 * use with no --provider under the project's `imagePolicy`: the named provider, or OpenAI only under "stop" (null
 * when that one is not usable here); with no policy, the best provider pixelriver image supports that is usable here
 * (openai > codex), else null (`gemini` and `comfyui` only say whether those were found); null when both are usable
 * and the user has not chosen (image.mts imageChoiceOwed: pixelriver image asks); null too
 * when the policy or the OpenAI key lookup cannot be read (pixelriver image refuses then). The --json shape is pinned, so
 * the policy itself is shown only in the text form.
 *   `home`, `cards` and `backends` are the vault's inputs (default: the PixelRiver home of `env`, the loaded provider cards,
 *   the OS key store / env / secret manager backends).
 */
export async function capabilities({
  env = process.env,
  cwd = process.cwd(),
  which,
  probeHttp = defaultProbeHttp,
  resolvePlaywright = defaultResolvePlaywright,
  servicesStatus = defaultServicesStatus,
  home,
  cards,
  backends,
  now = new Date(),
}: {
    env?: Record<string, string | undefined>; which?: (name: string) => string | null;
    probeHttp?: (url: string) => Promise<boolean>; resolvePlaywright?: (dir: string, opts?: { env?: Record<string, string | undefined>; game?: boolean }) => any; cwd?: string;
    servicesStatus?: (opts: ServicesStatusOpts) => Promise<{ rows: any[] }>;
    home?: string; cards?: { providers: Map<string, any> }; backends?: object; now?: Date;
  } = {}) {
  const exclude = untrustedRoots(cwd);
  const lookup = which ?? pathLookup({ env, exclude });
  // started first: it probes in parallel with the checks below
  const services = servicesSummary({ env, cwd, servicesStatus, exclude });
  const has = (k: string) => typeof env[k] === 'string' && env[k].trim().length > 0;
  const root = findProjectRoot(cwd);
  let vault = null;
  let lookupFailed = false;
  try {
    vault = await resolveOpenAIKey({ root, home: home ?? pixelriverHome(env), env, cards, backends });
  } catch {
    vault = null; // a corrupt keys.json, a locked key store…: not usable now (pixelriver image says why)
    lookupFailed = true;
  }
  const openai = Boolean(vault?.cred);
  const gemini = has('GEMINI_API_KEY') || has('GOOGLE_API_KEY');
  // as pixelriver image: only an absolute CODEX_BIN counts (a bad one is not replaced by a codex on PATH), never one inside
  // the game folder, and on Windows only with Codex's Windows sandbox on
  const codex = codexStatus({ env, cwd, lookup }).usable;
  let comfyui = false;
  try {
    comfyui = Boolean(await probeHttp(COMFYUI_URL));
  } catch {
    comfyui = false;
  }
  const preferred = preferredImage(imagePolicy(root), { openai, codex, lookupFailed, owed: imageChoiceOwed(root, { env, ...(home ? { home } : {}) }) });

  // a game folder with a package.json: its own Playwright first, as install-browser and playtest look it up
  const gameDir = gameFolderFor(cwd);
  let pw = null;
  try {
    pw = existsSync(path.join(gameDir, 'package.json')) ? resolvePlaywright(gameDir, { env, game: true }) : resolvePlaywright(cwd);
  } catch {
    pw = null;
  }
  // the build the next playtest launches: the executable and, from Playwright 1.49, its headless shell
  const browserInstalled = pw ? chromiumState(pw).ready : false;
  // why it is not usable when that is not a plain missing build: an install still running, a half-written or pruned
  // build, another version's builds only (browserProblem)
  const browserIssue = pw && !browserInstalled && pw.scope === 'project' ? browserProblem(pw) : null;

  const pinned = (env.PIXELRIVER_IMAGE_MODEL ?? '').trim();
  const cached = pinned || !openai ? null : cachedImageModels({ root, env, vault, now });

  return {
    image: {
      openai,
      gemini,
      codex,
      comfyui,
      preferred,
      scope: imageScope(env),
      supported: ['openai', 'codex'],
      model: pinned || cached?.model || MODEL_UNDISCOVERED,
      fastModel: pinned || cached?.fastModel || MODEL_UNDISCOVERED,
    },
    playwright: {
      available: Boolean(pw), from: pw?.from ?? null, browserInstalled, scope: pw?.scope ?? null, version: pw?.version ?? null,
      install: browserIssue ?? playwrightAdvice({ available: Boolean(pw), browserInstalled, scope: pw?.scope ?? null, root: gameDir }),
    },
    services: await services,
  };
}
