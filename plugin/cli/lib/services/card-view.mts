// What `pixelriver services show <id>` prints of a provider card, for an agent about to use it: how to call it, what it
// costs, its licence and its models. A provider's id gives every capability in about 2 KB, long notes cut with […]; a
// capability's id gives that one whole, with its operations' inputs and options and its request template. The whole card
// is `--json`. A user's or a project's card is untrusted text: every piece goes through visibleText on one line.
import { field, isRecord } from '../guards.mts';
import { THIRD_PARTY_CODE_WARNING, operationLines, runsThirdPartyCode } from './cards.mts';
import type { CardCapability, LoadedCard } from './cards.mts';
import { requestHow } from './detect.mts';
import { visibleText } from './pages.mts';

const CUT = ' […]';
/** Card text on one line, cut after a word (ending in […]) when it is longer than `max`. */
function one(s: unknown, max: number = Infinity): string {
  const t = visibleText(String(s ?? '').replace(/\s+/g, ' ').trim());
  return t.length > max ? `${t.slice(0, max - CUT.length).replace(/[\s,;:(]+\S*$/, '')}${CUT}` : t;
}
const jsonLine = (v: unknown, max?: number) => one(JSON.stringify(v), max);
const texts = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x !== '') : []);

/** What a licence says of selling the game, in a word or two. */
export function licenseWord(license: unknown): string {
  const c = license && typeof license === 'object' ? field(license, 'commercial') : null;
  if (c === true) return 'commercial ok';
  if (c === false) return 'not cleared for commercial use';
  if (c === 'conditional') return 'commercial: conditional';
  return 'license unknown';
}

/** How much of each field a view shows, in characters (none: all of it). A call is shown whole where it can be: a cut one cannot be pasted. */
type Room = { call?: number; then?: number; cost?: number; license?: number; models?: number; notes?: number };

/** The commands PixelRiver has of its own for a capability: shown in place of the bare request. */
const OWN_COMMANDS: Readonly<Record<string, string>> = Object.freeze({
  'openai.image-gen': 'pixelriver image "<prompt>" --out <file.png> --provider openai',
  'openai.image-edit': 'pixelriver image "<the change>" --ref <picture> --out <file.png> --provider openai',
  'codex-native-image.cli': 'pixelriver image "<prompt>" --out <file.png> --provider codex',
});

/** A word of a printed command in single quotes, as Git Bash and PowerShell both take it; a text that holds one stays as it is. */
const quoted = (s: string) => (s.includes("'") ? s : `'${s}'`);

/** The command a capability is called with: its example request, PixelRiver's own command, else how its surface is started. */
function callOf(card: LoadedCard, cap: CardCapability, room: Room): string[] {
  const ex = cap.example;
  const id = one(card.id, 64);
  if (isRecord(ex) && typeof ex.url === 'string') {
    const query = isRecord(ex.query) ? Object.entries(ex.query).map(([k, v]) => ` --query ${one(k)}=${one(v)}`).join('') : '';
    const body = ex.body === undefined ? '' : ` --body ${quoted(JSON.stringify(ex.body))}`;
    const out = typeof ex.out === 'string' ? ` --out ${ex.out}` : '';
    return [one(`pixelriver http ${id} ${String(ex.method ?? 'GET')} ${ex.url}${query}${body}${out} --capability ${cap.id}`, room.call), ...(typeof ex.then === 'string' ? [`then ${one(ex.then, room.then)}`] : [])];
  }
  const own = Object.hasOwn(OWN_COMMANDS, String(cap.id)) ? OWN_COMMANDS[String(cap.id)] : undefined;
  if (own) return [own];
  if (cap.kind === 'audio-understanding' && isRecord(cap.request)) return [`pixelriver listen <clip> --prompt "<question>" --capability ${one(cap.id, 80)}`];
  switch (cap.surface) {
    case 'cli':
    case 'app':
      return [`pixelriver run --app ${id} -- <the program's arguments>`];
    case 'mcp-stdio':
    case 'mcp-remote':
      return [`its MCP tools, once connected: pixelriver services connect ${id}`];
    case 'host-native':
      return ['your host\'s own tools: nothing to call here'];
    case 'library':
    case 'download':
      return [`no call: ${typeof cap.docs === 'string' ? one(cap.docs, 200) : 'its notes say how'}`];
    default: {
      const endpoints = texts(cap.endpoints);
      const more = endpoints.length > 1 ? ` (also ${endpoints.slice(1).map((e) => one(e, 60)).join(', ')})` : '';
      const url = field(cap.request, 'url');
      const [method, path] = (endpoints[0] ?? '').split(' ');
      const how = typeof url === 'string' ? `pixelriver http ${id} ${String(field(cap.request, 'method') ?? 'POST')} ${url}` : requestHow(card, path ? { request: { method, path } } : cap);
      return [one(`${how.endsWith('…') ? `${how.slice(0, -1).trimEnd()} <METHOD> <url>` : how}${more}`, room.call)];
    }
  }
}

function costOf(cap: CardCapability, room: Room): string {
  const c = cap.cost;
  if (!isRecord(c)) return 'not on the card';
  const rows = Array.isArray(c.table) ? `; ${c.table.length} priced cases in --json` : '';
  const tier = one(c.tier ?? 'unknown', 40);
  const note = c.note === undefined ? '' : one(c.note, room.cost);
  // a note that opens with the tier says it itself
  return `${note.startsWith(tier) ? note : `${tier}${note ? `: ${note}` : ''}`}${rows}`;
}

function licenseOf(cap: CardCapability, room: Room): string {
  const plans = isRecord(cap.license) && isRecord(cap.license.byPlan) ? Object.entries(cap.license.byPlan) : [];
  if (!plans.length) return 'no terms on the card';
  return plans.map(([plan, l]) => {
    const owed = texts(field(l, 'obligations'));
    // in a short view the terms are said where they hold something back
    const said = room.license !== undefined && field(l, 'commercial') === true && !owed.length ? '' : ` (${one(field(l, 'summary') ?? 'no summary', room.license)})`;
    return `${plan === '*' ? '' : `${one(plan, 40)} plan: `}${licenseWord(l)}${said}${owed.length ? `, owes: ${one(owed.join('; '), room.license)}` : ''}`;
  }).join('; ');
}

/** The models the card names for a capability, the default first, and where the provider lists them all; null when it says nothing. */
function modelsOf(card: LoadedCard, cap: CardCapability, room: Room): string | null {
  const names: string[] = [];
  const add = (v: unknown) => {
    if (typeof v === 'string' && v && !v.includes('{{') && !names.includes(v)) names.push(v);
  };
  for (const op of isRecord(cap.operations) ? Object.values(cap.operations) : []) {
    for (const o of isRecord(op) && Array.isArray(op.options) ? op.options : []) {
      if (!isRecord(o) || o.name !== 'model') continue;
      add(o.default);
      texts(o.values).forEach(add);
    }
  }
  const bodies = [field(cap.example, 'body'), field(cap.request, 'body')].filter(isRecord);
  for (const b of bodies) for (const [k, v] of Object.entries(b)) if (/^model(?:_id)?$|^ai_model$/.test(k)) add(v);
  const from = cap.modelFrom;
  const picks = isRecord(from) && typeof from.match === 'string' ? `the newest that matches ${one(from.match, 80)}` : null;
  const list = isRecord(card.docs) ? card.docs.models : undefined;
  const all = typeof list === 'string' ? one(list, 200) : isRecord(list) ? requestHow(card, {}, { models: true }) : null;
  const parts = [picks, names.length ? one(names.join(', '), room.models) : null, all ? `all: ${all}` : null].filter((x) => x !== null);
  return parts.length ? parts.join('; ') : null;
}

/** One capability as a block: what it is, how it is called, its cost, licence, models and notes. */
function capabilityLines(card: LoadedCard, cap: CardCapability, room: Room): string[] {
  const makes = texts(cap.provides);
  const [call, ...then] = callOf(card, cap, room);
  const models = modelsOf(card, cap, room);
  return [
    `${one(cap.id, 80)}: ${one(cap.kind, 40)}${typeof cap.surface === 'string' ? ` over ${one(cap.surface, 20)}` : ''}${makes.length ? `; makes ${one(makes.join(', '), 160)}` : ''}`,
    `  call: ${call}`,
    ...then.map((t) => `    ${t}`),
    `  cost: ${costOf(cap, room)}`,
    `  license: ${licenseOf(cap, room)}`,
    ...(models ? [`  models: ${models}`] : []),
    ...(cap.notes === undefined ? [] : [`  notes: ${one(cap.notes, room.notes)}`]),
  ];
}

/** A capability of a card with many of them, on one line. */
const capabilityRow = (card: LoadedCard, cap: CardCapability) => `  ${one(cap.id, 80)}: ${one(callOf(card, cap, { call: 110 })[0], 110)} · ${one(costOf(cap, { cost: 60 }), 100)} · ${licenseWord(isRecord(cap.license) && isRecord(cap.license.byPlan) ? Object.values(cap.license.byPlan)[0] : null)}`;

/** Links as `name url`, as many as fit, then how many more. */
function docsLine(docs: unknown, max: number): string | null {
  const links = isRecord(docs) ? Object.entries(docs).filter((e): e is [string, string] => typeof e[1] === 'string') : [];
  if (!links.length) return null;
  const shown: string[] = [];
  for (const [name, url] of links) {
    const next = `${one(name, 40)} ${one(url, 200)}`;
    if (shown.length && [...shown, next].join(', ').length > max) break;
    shown.push(next);
  }
  return `docs: ${shown.join(', ')}${links.length > shown.length ? ` and ${links.length - shown.length} more in --json` : ''}`;
}

/** What the user does before the first call. */
function accessOf(card: LoadedCard): string {
  const kind = field(card.auth, 'kind');
  if (kind === 'api-key') return `an API key (pixelriver keys add ${one(card.id, 64)})`;
  if (kind === 'oauth-mcp') return `a sign-in through its MCP server (pixelriver services connect ${one(card.id, 64)})`;
  if (kind === 'cli-login') return 'a login in its own program';
  return 'no key';
}

/** The programs and folders this card is looked for on `platform`, and its MCP server entry, each on a line. */
function machineLines(card: LoadedCard, platform: string): string[] {
  const bins = texts(field(card.detect, 'bins'));
  const paths = texts(field(field(card.detect, 'paths'), platform));
  const lines = bins.length || paths.length ? [`looked for: ${one([bins.length ? `${bins.join(', ')} on PATH` : '', ...paths].filter(Boolean).join(', '), 260)}`] : [];
  if (isRecord(card.mcp)) {
    const { match: _match, ...entry } = card.mcp;
    lines.push(`mcp server: ${jsonLine(entry)}`);
  }
  return lines;
}

/**
 * A card as text: of its provider (every capability, about 2 KB), or, with `capability`, of that one capability whole.
 * The first lines carry the warnings, what it needs and where the rest is.
 */
export function cardText(card: LoadedCard, { capability = null, platform = process.platform }: { capability?: string | null; platform?: string } = {}): string {
  const caps = Array.isArray(card.capabilities) ? card.capabilities : [];
  const id = one(card.id, 64);
  const lead = [
    ...(runsThirdPartyCode(card) ? [`warning: ${THIRD_PARTY_CODE_WARNING}`] : []),
    ...(card.review !== undefined && card.review !== 'approved' ? [`unreviewed: nothing on this card runs until the user approves it (pixelriver services approve ${id})`] : []),
  ];
  const chosen = capability === null ? undefined : caps.find((c) => c.id === capability);
  if (chosen) {
    const ops = operationLines({ capabilities: [chosen], review: card.review });
    return [
      ...lead,
      `${one(chosen.id, 80)} of ${one(card.name, 80)} (${id}), needs ${accessOf(card)}`,
      `more: pixelriver services show ${id} --json is the whole card`,
      ...capabilityLines(card, chosen, {}),
      ...(typeof chosen.docs === 'string' ? [`  docs: ${one(chosen.docs, 200)}`] : []),
      ...(isRecord(chosen.request) ? [`  request: ${jsonLine(chosen.request)}`] : []),
      ...(isRecord(chosen.response) ? [`  response: ${jsonLine(chosen.response)}`] : []),
      ...ops,
    ].join('\n');
  }
  const room: Room = caps.length === 1 ? { call: 600, then: 200, cost: 260, license: 120, models: 160, notes: 520 } : { call: 400, then: 160, cost: 110, license: 70, models: 100, notes: 120 };
  // each operation's name, title and marks; its inputs and options are the capability's own view
  const ops = operationLines(card).filter((l) => !l.startsWith('    '));
  const docs = docsLine(card.docs, 120);
  return [
    ...lead,
    `${one(card.name, 80)} (${id}): ${caps.length === 1 ? '1 capability' : `${caps.length} capabilities`}, needs ${accessOf(card)}`,
    `more: pixelriver services show ${caps.length ? one(caps[0].id, 80) : id} prints one capability whole${ops.length ? ', with each operation\'s inputs and options' : ''}; --json is the whole card`,
    ...(caps.length > 3 ? caps.map((c) => capabilityRow(card, c)) : caps.flatMap((c) => capabilityLines(card, c, room))),
    ...ops,
    ...machineLines(card, platform),
    ...(docs ? [docs] : []),
    ...(card.notes === undefined ? [] : [`notes: ${one(card.notes, 160)}`]),
  ].join('\n');
}
