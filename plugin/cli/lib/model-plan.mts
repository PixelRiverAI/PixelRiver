import { modelInventory } from './generation-core.mts';
// Studio's 3D sourcing guidance. A quality choice grants neither a purchase nor an art approval.
import { isRecord } from './guards.mts';

/** Only these choices go into start.build. Never persist the draft, paths or provider instructions. */
export function modelChoices(value: unknown) {
  if (!isRecord(value)) return null;
  const { world, finish, costs } = value;
  if (world !== '3D' && world !== '2.5D' && world !== 'Open') return null;
  if (finish !== 'Blockout' && finish !== 'Crafted' && finish !== 'Polished') return null;
  if (costs !== 'Ask before spending' && costs !== 'No paid generation' && costs !== 'Propose a cost estimate') return null;
  return { world, finish, costs } as const;
}

/** Use the same instruction before design and after a restart. Validate the project record on each read. */
export function modelPlan(value: unknown) {
  const choices = modelChoices(value);
  if (!choices) return null;
  const { world, finish, costs } = choices;
  const quality = finish === 'Blockout' ? 'Prototype' : finish;
  const providers = costs === 'No paid generation' ? 'none'
    : finish === 'Blockout' ? 'local-first' : finish === 'Crafted' ? 'critical-subjects' : 'all-distinctive-subjects';
  const inventory = modelInventory(finish === 'Blockout' ? 'blockout' : finish === 'Crafted' ? 'crafted' : 'polished');
  const sourcing = providers === 'none' ? 'Use local methods and permitted assets only.'
    : providers === 'local-first' ? 'Avoid waiting for provider jobs.'
    : 'Use ready Meshy or Tripo recipes where they improve those subjects. Verify permission, costs and trial gates first.';
  return { world, quality, costs, providers, guidance: 'If using 3D models, follow pixelriver guide 3d-models. ' + inventory + ' ' + sourcing };
}
