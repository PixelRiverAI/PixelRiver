// The licence and provider the words that say what made a file name: `pixelriver made --tool` and a run of the
// `custom` recipe (its `tool` input) read them here, the one reader of both. A capability on a provider card
// (`blender.mcp`, `codex-native-image.host`, `agent.code-2d`), or a provider whose card has one capability, names that
// card's provider and its licence entry for the plan in use; any other words name none (the licence is not known, and
// the words are kept as they were said).
import { resolveSource } from '../commands/provenance.mts';
import { loadCards } from './cards.mts';
import { credentialForProvider, readCredentials } from './credentials.mts';
import { pixelriverHome } from './home.mts';
import { licenseFor } from './http.mts';

export type Cards = Parameters<typeof resolveSource>[0];
/** The licence entry a record carries, as a card gives it for a plan. */
export type ToolLicense = { commercial: unknown; summary: unknown; obligations: unknown; source: unknown; checked: unknown; plan: unknown; planKnown: unknown };
export type ToolSource = { provider: string; capability: string; plan: string | null; license: ToolLicense | null };

/**
 * The card a tool's words name, with its licence for the plan the game's credential for that provider records, or null
 * when the words name no capability. `cards`: the loaded cards, when the caller has them (else loaded from the home
 * `env` names and the game's own).
 */
export function toolSource(root: string, tool: string, env: Readonly<Record<string, string | undefined>>, cards?: Cards): ToolSource | null {
  const loaded = cards ?? loadCards({ home: pixelriverHome({ ...env }), projectRoot: root });
  let found: ReturnType<typeof resolveSource> | null;
  try {
    found = resolveSource(loaded, tool);
  } catch {
    found = null;
  }
  if (!found) return null;
  let plan: unknown;
  try {
    plan = readCredentials(pixelriverHome({ ...env }))[credentialForProvider(root, found.provider.id)]?.plan;
  } catch {
    plan = undefined;
  }
  const lic = licenseFor(found.capability, typeof plan === 'string' ? plan : null);
  return {
    provider: found.provider.id, capability: found.capability.id, plan: typeof plan === 'string' ? plan : null,
    license: lic ? { commercial: lic.commercial, summary: lic.summary, obligations: lic.obligations, source: lic.source, checked: lic.checked, plan: lic.plan, planKnown: lic.planKnown } : null,
  };
}
