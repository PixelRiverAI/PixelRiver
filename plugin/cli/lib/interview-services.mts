// Studio's account preferences and optional connections. The user's key goes only into a separate key page.
import { lstatSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { isRecord } from './guards.mts';
import { accountImageProvider, saveAccountImageProvider } from './image-choice.mts';
import type { AccountProvider } from './image-choice.mts';
import { recordWritable } from './machine-record.mts';
import { readProject } from './project-root.mts';
import { withFileLock, writeJsonAtomic } from './services/fsutil.mts';
import type { startDetachedPage } from './services/pages.mts';
import { inCodex } from './services/sandbox.mts';

type Mode = 'studio' | 'agent';
/** `chosen`: the user picked the mode in Settings (kept since the start of a build asks; `agent` was never a default). */
type Profile = { mode: Mode; seen: boolean; openHome: boolean; chosen?: true };
type Context = { home: string; env: Record<string, string | undefined> };
const profilePath = (home: string) => path.join(home, 'interview.json');
const validMode = (mode: unknown): mode is Mode => mode === 'studio' || mode === 'agent';

function profile(home: string): Profile | null {
  const file = profilePath(home);
  try {
    const info = lstatSync(file, { throwIfNoEntry: false });
    if (!info) return { mode: 'studio', seen: false, openHome: true };
    if (!info.isFile() || info.nlink !== 1 || info.size > 1024) return null;
    const raw: unknown = JSON.parse(readFileSync(file, 'utf8'));
    // openHome came later: a file written before it (or with anything but false there) keeps Home opening at a session start
    if (isRecord(raw) && validMode(raw.mode) && typeof raw.seen === 'boolean') return { mode: raw.mode, seen: raw.seen, openHome: raw.openHome !== false, ...(raw.chosen === true || raw.mode === 'agent' ? { chosen: true as const } : {}) };
  } catch {
    // An unreadable file cannot grant permission to overwrite an existing preference.
  }
  return null;
}

/** The CLI can read this without loading the provider catalog or starting the services tools. */
export function readInterviewMode(home: string): Mode {
  return profile(home)?.mode ?? 'studio';
}

/** The interview the user picked in Studio's settings, or null while they left the default. */
export function chosenInterviewMode(home: string): Mode | null {
  const kept = profile(home);
  return kept?.chosen ? kept.mode : null;
}

/**
 * Whether a person's agent session that starts in a game opens its Home page (Studio → Settings → Home; on unless the
 * user turned it off; an unreadable preference keeps it on).
 */
export function readOpenHomeAtStart(home: string): boolean {
  return profile(home)?.openHome ?? true;
}

const refused = (error: string) => ({ ok: false, error } as const);

function updateProfile(home: string, change: { mode: Mode } | { seen: true } | { openHome: boolean }) {
  const file = profilePath(home);
  const failed = refused('Could not save this preference. Check your PixelRiver home folder.');
  try {
    mkdirSync(home, { recursive: true, mode: 0o700 });
    return withFileLock(file + '.lock', () => {
      const current = profile(home);
      if (!current) return failed;
      const next: Profile = { ...current, ...change, ...('mode' in change ? { chosen: true } : {}) };
      writeJsonAtomic(file, next, { mode: 0o600 });
      return 'mode' in change ? { ok: true, mode: change.mode } : 'openHome' in change ? { ok: true, openHome: change.openHome } : { ok: true };
    }, { waitMs: 500, unlocked: () => { throw new Error('Busy'); } });
  } catch {
    return failed;
  }
}

/**
 * Whether Codex here can make pictures on the user's ChatGPT plan, and what to do where it cannot. `signedIn`: Codex
 * says it is the plan, so with no API key New game uses it without being told (interview-art.mts planByDefault).
 */
async function chatgptPlan(root: string, env: Context['env']): Promise<{ ready: boolean; signedIn?: true; note: string }> {
  const { codexSignIn, codexStatus } = await import('./image.mts');
  const { found, usable, problem } = codexStatus({ env, cwd: root });
  if (!found) return { ready: false, note: 'Install Codex on this computer and sign in with ChatGPT to use this.' };
  if (!usable) return { ready: false, note: problem?.code === 'codex-windows-sandbox-missing' ? 'Turn on Codex’s Windows sandbox to use this. Your agent can help.' : 'Codex cannot be used from this game. Ask your agent to check it.' };
  const signIn = await codexSignIn({ env, cwd: root });
  if (signIn === 'signed-out') return { ready: false, note: 'Sign in to Codex with ChatGPT to use this. Run codex login.' };
  if (signIn === 'api-key') return { ready: false, note: 'Codex is signed in with an API key, which is billed separately. Run codex login and choose ChatGPT.' };
  return { ready: true, ...(signIn === 'chatgpt' ? { signedIn: true as const } : {}), note: signIn === 'chatgpt' ? 'Codex is signed in with ChatGPT.' : 'Could not check how Codex is signed in. Make sure it uses ChatGPT.' };
}

/** What makes pictures in every game, and whether the ChatGPT plan can be chosen. `choice` null: the kept one does not read. */
export async function pictureSettings(root: string, { home, env }: Context) {
  let choice: AccountProvider | 'ask' | null = null;
  try {
    choice = accountImageProvider({ home }) ?? 'ask';
  } catch {
    // the page asks the user to choose again
  }
  return { choice, ...await chatgptPlan(root, env) };
}

const connections = [
  { id: 'openai', name: 'OpenAI', purpose: 'Concept art and sprites', kind: 'image' },
  { id: 'google-gemini', name: 'Google Gemini', purpose: 'Images and variations', kind: 'image' },
  { id: 'meshy', name: 'Meshy', purpose: '3D models and textures', kind: '3d' },
  { id: 'tripo', name: 'Tripo', purpose: '3D characters and rigs', kind: '3d' },
  { id: 'elevenlabs', name: 'ElevenLabs', purpose: 'Voices, effects and music', kind: 'audio' },
] as const;

/** Keep access to the loaded cards on the server. Hook mode reads metadata and does no network or command probes. */
async function inspect(root: string, { home, env }: Context) {
  const { loadCards } = await import('./services/cards.mts');
  const { servicesStatus } = await import('./services/detect.mts');
  const cards = loadCards({ home, projectRoot: root });
  const shipped = connections.flatMap(({ id }) => {
    const card = cards.providers.get(id);
    return card?.layer === 'seed' && card.review === 'approved' ? [card] : [];
  });
  const { rows, errors } = await servicesStatus({ home, env, projectRoot: root, hook: true, cards: shipped });
  const providers = connections.map((provider) => {
    const row = rows.find((r) => r.provider === provider.id && r.surface === 'http');
    // Adding a default key cannot repair a project-specific credential name. Leave it to the full service setup.
    const state = errors.some((e) => e.source === 'keys.json') ? 'unavailable'
      : row?.state === 'ready' ? 'verified' : row?.state === 'unverified' ? 'configured'
        : row?.credential === provider.id && (row.state === 'needs-key' || row.state === 'invalid-key') ? 'missing' : 'unavailable';
    return { ...provider, state };
  });
  return { providers, cards };
}

async function localGame(root: string, home: string) {
  try {
    readProject(root);
    const { homeInside } = await import('./services/relay.mts');
    return !homeInside(home, [root]);
  } catch {
    return false;
  }
}

export async function interviewServices(root: string | null, ctx: Context) {
  if (!root || !await localGame(root, ctx.home)) return { firstUse: false, providers: [] };
  // A game made with an agent or imported from elsewhere says nothing about using Studio's interview.
  const firstUse = profile(ctx.home)?.seen === false;
  try {
    const { providers } = await inspect(root, ctx);
    return { firstUse, providers };
  } catch {
    return { firstUse, providers: [] };
  }
}

/** Called only by the local page's authenticated form handler. The launch token never returns to Studio. */
export async function interviewAction(root: string | null, form: URLSearchParams, ctx: Context, start?: typeof startDetachedPage) {
  const { home, env } = ctx;
  if (!root || !await localGame(root, home) || !recordWritable({ env })) return refused('Open a local game with a separate PixelRiver home folder.');
  const action = form.get('action');
  const keys = [...form.keys()].filter((key) => key !== 'token' && key !== 'action');
  if (form.getAll('action').length === 1) {
    if (action === 'interview-seen' && !keys.length) return updateProfile(home, { seen: true });
    const mode = form.get('mode');
    if (action === 'interview-settings' && keys.length === 1 && validMode(mode)) return updateProfile(home, { mode });
    const open = form.get('open');
    if (action === 'home-open-setting' && keys.length === 1 && (open === 'on' || open === 'off')) return updateProfile(home, { openHome: open === 'on' });
    const provider = form.get('provider');
    if (action === 'interview-pictures' && keys.length === 1 && (provider === 'ask' || provider === 'codex' || provider === 'openai')) {
      const plan = provider === 'codex' ? await chatgptPlan(root, env) : null;
      if (plan && !plan.ready) return refused(plan.note);
      if (provider === 'openai' && !(await inspect(root, ctx)).providers.some((p) => p.id === 'openai' && (p.state === 'verified' || p.state === 'configured'))) {
        return refused('Add an OpenAI API key first.');
      }
      return saveAccountImageProvider(home, provider === 'ask' ? null : provider) ? { ok: true, choice: provider } as const
        : refused('Could not save this preference. Check your PixelRiver home folder.');
    }
    if (action === 'interview-connect' && keys.length === 1 && provider && connections.some((p) => p.id === provider)) {
      return connect(root, provider, ctx, start);
    }
  }
  return refused('Check your selection and try again.');
}

async function connect(root: string, name: string, ctx: Context, start?: typeof startDetachedPage) {
  const { home, env } = ctx;
  const noBrowser = refused('Could not open a browser. Request secure setup in Agent Chat. Keep keys out of chat.');
  try {
    const { startDetachedPage, openBrowser, ticketFile, ticketMayHoldUrl, updateTicket } = await import('./services/pages.mts');
    const harness = ticketMayHoldUrl(env);
    if (!harness && env.PIXELRIVER_NO_BROWSER === '1') return noBrowser;
    if (!harness && process.platform !== 'win32' && inCodex(env)) {
      return refused('Key entry starts outside Codex on this computer. Request the secure setup command in Agent Chat.');
    }
    const { cards, providers } = await inspect(root, ctx);
    if (!providers.some((p) => p.id === name && p.state === 'missing')) return refused('Refresh your connections before adding a key.');
    const { prepareKeyAdd, keyPageArgs, APPROVED_ONLY_FLAG, ticketGame } = await import('./commands/keys.mts');
    const { osBackend } = await import('./services/keystore.mts');
    const { pageFlags } = await prepareKeyAdd({ home, cwd: root, name, providerId: name, cards, os: () => osBackend({ env, home, cwd: root }) });
    const page = await (start ?? startDetachedPage)({
      home, cwd: root, env, kind: 'key', name, args: keyPageArgs({ ...pageFlags, [APPROVED_ONLY_FLAG]: '1', 'from-studio': '1' }),
      payload: { provider: name, card: pageFlags.card, ...ticketGame(root) },
    });
    const browser = await openBrowser(page.url, { cwd: root, env });
    if (browser.ok || (browser.skipped && harness)) return { ok: true };
    updateTicket(ticketFile(home, 'key', name), page.id, { state: 'failed', error: 'Browser unavailable', finishedAt: new Date().toISOString() }, { ifPending: true });
    return noBrowser;
  } catch {
    return refused('Could not open secure key setup. Check your system key store or continue without a key.');
  }
}
