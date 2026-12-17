// Studio's account preferences and optional connections. The user's key goes only into a separate key page.
import { lstatSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { isRecord } from './guards.mts';
import { recordWritable } from './machine-record.mts';
import { readProject } from './project-root.mts';
import { withFileLock, writeJsonAtomic } from './services/fsutil.mts';
import type { startDetachedPage } from './services/pages.mts';
import { inCodex } from './services/sandbox.mts';

type Mode = 'studio' | 'agent';
type Profile = { mode: Mode; seen: boolean };
type Context = { home: string; env: Record<string, string | undefined> };
const profilePath = (home: string) => path.join(home, 'interview.json');
const validMode = (mode: unknown): mode is Mode => mode === 'studio' || mode === 'agent';

function profile(home: string): Profile | null {
  const file = profilePath(home);
  try {
    const info = lstatSync(file, { throwIfNoEntry: false });
    if (!info) return { mode: 'studio', seen: false };
    if (!info.isFile() || info.nlink !== 1 || info.size > 1024) return null;
    const raw: unknown = JSON.parse(readFileSync(file, 'utf8'));
    if (isRecord(raw) && validMode(raw.mode) && typeof raw.seen === 'boolean') return { mode: raw.mode, seen: raw.seen };
  } catch {
    // An unreadable file cannot grant permission to overwrite an existing preference.
  }
  return null;
}

/** The CLI can read this without loading the provider catalog or starting the services tools. */
export function readInterviewMode(home: string): Mode {
  return profile(home)?.mode ?? 'studio';
}

const refused = (error: string) => ({ ok: false, error } as const);

function updateProfile(home: string, change: { mode: Mode } | { seen: true }) {
  const file = profilePath(home);
  const failed = refused('Could not save this preference. Check your PixelRiver home folder.');
  try {
    mkdirSync(home, { recursive: true, mode: 0o700 });
    return withFileLock(file + '.lock', () => {
      const current = profile(home);
      if (!current) return failed;
      const next = { ...current, ...change };
      writeJsonAtomic(file, next, { mode: 0o600 });
      return 'mode' in change ? { ok: true, mode: change.mode } : { ok: true };
    }, { waitMs: 500, unlocked: () => { throw new Error('Busy'); } });
  } catch {
    return failed;
  }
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
    const provider = form.get('provider');
    if (action === 'interview-connect' && keys.length === 1 && provider && connections.some((p) => p.id === provider)) {
      return connect(root, provider, ctx, start);
    }
  }
  return refused('Check your selection and try again.');
}

async function connect(root: string, name: string, ctx: Context, start?: typeof startDetachedPage) {
  const { home, env } = ctx;
  const noBrowser = refused('Could not open a browser. Ask your agent for secure key setup. Keep keys out of chat.');
  try {
    const { startDetachedPage, openBrowser, ticketFile, ticketMayHoldUrl, updateTicket } = await import('./services/pages.mts');
    const harness = ticketMayHoldUrl(env);
    if (!harness && env.PIXELRIVER_NO_BROWSER === '1') return noBrowser;
    if (!harness && process.platform !== 'win32' && inCodex(env)) {
      return refused('Key entry starts outside Codex on this computer. Ask your agent for the secure setup command.');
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
