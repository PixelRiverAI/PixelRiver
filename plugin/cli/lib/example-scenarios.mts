// The starter's example scenarios (plugin/templates/toolkit/scenarios and scenarios/<stack>): each carries
// `"example": true`, and tests things of the starter's own game by name: its near-win setup, its pressed event, its win action. While the game still has them, an
// example counts in the gate as any scenario does. Once the game has replaced one of them, the example has nothing left
// to test, so it leaves the gate by itself, with a note that says what is gone; it never fails the game for it.
//
// One proof, and nothing else, takes an example out: the running game itself refused a name it uses (refusedName: "unknown
// scenario 'near-win'", "no entity type 'pickup'"). Any other failure of an example is a failure: a wrong state, a missed
// expectation, an uncaught error, an event that never came. That a name is nowhere in the game's files (goneFromGame)
// proves nothing, since a game may build its names from data (`level-${n}`): of an event, which no game refuses, it is
// said as a hint beside a failure. A scenario the game made its own always counts: the field removed, or the file changed
// from the starter's (asShipped) and green before.
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { commentsBlanked } from './lint-drift.mts';
import type { Expect, ParsedStep } from './scenario-spec.mts';

/** What is read of a parsed scenario here (scenario-spec.mts parseScenario). */
type ExampleSpec = { example?: true; proves?: string; inject?: string; steps: ReadonlyArray<ParsedStep>; expect: Expect };

/** What the starters' scenarios said in `proves` before they had the field: a game scaffolded then keeps those files. */
const EXAMPLE_PROVES = /^Template example\b/;

/** Is this scenario one of the starter's examples? */
export const isExample = (spec: { example?: true; proves?: string }): boolean => spec.example === true || EXAMPLE_PROVES.test(spec.proves ?? '');

/** A scenario file's JSON without its sizes (pixelriver scaffold --orientation sets those of a starter's), as one text; null when it cannot be read. */
function contentOf(file: string): string | null {
  try {
    const { sizes, ...rest }: Record<string, unknown> = Object(JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')));
    return JSON.stringify(rest);
  } catch {
    return null;
  }
}

/**
 * Every example a starter ships or once shipped (contentOf, the first 12 digits of its sha256): a game keeps the files it was
 * made with. A changed or new example adds its own hash and no hash ever goes, so the one it replaces is known here already.
 */
const SHIPPED = new Set((
  '0a4fed3d2643 0ea132579579 0f0ac78bdadc 251dd53cb86b 2ee88c2780af 2f9004374c96 3c80ce573f20 3ec2fabfc4e8 4f79f56766ed ' +
  '525c213a2907 54d1f361d31a 568ab85a8e3e 658c5ccb511c 6a4aca791f39 6a7f87f7314b 6e6afcb525f1 7f0ec0774d8f 809b34943a44 ' +
  '87825a67b3dd 8e84ce3edf75 9c0f92fa889d 9f4bc3f644c4 a9500e946136 b3c80899a7ef bb974cb56ce3 bc1b879be1c4 beac17010ebc ' +
  'c152873c5193 c1ee1b207f49 c5352cc03aec c7dc8a3f7bf4 c906b5bf40fe ca495fd33eed cae3bebfded6 cca313e54b87 d0137cd91e97 ' +
  'd1217b3f9a6b d127c36d3ad9 d44a21e33b30 e48702293614 e51952121de7 ea1754b46ac0 f633f7de7508 ff89731b520c ' +
  '3f127f474443 6a4de9a4431f 834657112b08 b12e5178a0a1 ffefd93d1bd3 ' +
  '8ee4c0b58ca2 972b42e7cddb 8d918f7a8ca6 59689cd16453 b33a96f75679 c21ad61da264 85e106d1a10e d530c42b2603 791616e99c89'
).split(' '));

/** Whether a scenario file still is what a starter ships, or once shipped, its sizes aside. */
export function asShipped(file: string): boolean {
  const own = contentOf(file);
  return own !== null && SHIPPED.has(createHash('sha256').update(own).digest('hex').slice(0, 12));
}

/** The files that can hold a name an example uses: code, pages and data. */
const NAMED_IN = /\.(?:[cm]?[jt]sx?|vue|svelte|html?|json)$/i;
const MAX_FILE_BYTES = 2_000_000;

/**
 * Whether a word stands in the game's files (`rels`, relative to gameDir), code comments aside; each file is read once,
 * at the first question. A word is one with no letter, digit, `_` or `-` on either side, so `win` is not in `window`.
 * True when a file cannot be read or is too big to look at: what is not known is never taken as gone.
 */
export function gameWords(gameDir: string, rels: readonly string[]): (word: string) => boolean {
  let text: string | null = null;
  let unread = false;
  const load = () => {
    const parts: string[] = [];
    for (const rel of rels) {
      if (!NAMED_IN.test(rel)) continue;
      const file = path.join(gameDir, rel);
      try {
        if (statSync(file).size > MAX_FILE_BYTES) {
          unread = true;
          continue;
        }
        const raw = readFileSync(file, 'utf8');
        parts.push(/\.(?:json|html?)$/i.test(rel) ? raw : commentsBlanked(raw));
      } catch {
        unread = true;
      }
    }
    return parts.join('\n');
  };
  return (word) => {
    text ??= load();
    if (unread) return true;
    const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?<![\\w-])${escaped}(?![\\w-])`).test(text);
  };
}

/** What an example names of the game, each with the word that stands for it in the game's files. */
function namesOf(spec: ExampleSpec): Array<{ what: string; name: string; word: string }> {
  const out: Array<{ what: string; name: string; word: string }> = [];
  const add = (what: string, name: unknown, word: unknown = name) => {
    if (typeof name === 'string' && typeof word === 'string' && word && !out.some((x) => x.what === what && x.name === name)) out.push({ what, name, word });
  };
  const expects = (e: Expect | undefined) => {
    for (const x of e?.events ?? []) add('event', x.name);
    for (const id of e?.objectives ?? []) add('objective', id);
    for (const k of [...Object.keys(e?.counters ?? {}), ...Object.keys(e?.countersAtMost ?? {})]) add('event', k);
  };
  if (spec.inject !== undefined) add('setup scenario', spec.inject);
  for (const st of spec.steps) {
    if (st.kind === 'inject') add('setup scenario', st.name);
    else if (st.kind === 'act') add('action', st.id);
    else if (st.kind === 'watch' || st.kind === 'until') {
      add('event', st.event);
      add('objective', st.objective);
    } else if (st.kind === 'expect') expects(st.expect);
    else if (st.kind === 'editor') {
      // a knob's id is "set.path": its last part is the key the game's tuning holds
      if (typeof st.knob === 'string') add('knob', st.knob, st.knob.split('.').at(-1));
      if (typeof st.entity === 'object' && st.entity !== null) add('entity type', st.entity.type);
      add('entity type', st.type);
      add('item', st.item);
      if (st.op === 'action') add('editor action', st.id);
    }
  }
  expects(spec.expect);
  return out;
}

/**
 * The names an example uses that stand nowhere in the game's files: "event 'dash'"; null while they all do. A hint, no
 * proof. `events`: only its events, the one kind of name a running game never refuses, so the one a failure leaves open.
 */
export function goneFromGame(spec: ExampleSpec, has: (word: string) => boolean, { events = false }: { events?: boolean } = {}): string | null {
  const gone = namesOf(spec).filter((x) => (!events || x.what === 'event') && !has(x.word)).map((x) => `${x.what} '${x.name}'`);
  return gone.length ? `the game's files name no ${gone.slice(0, 3).join(', ')}${gone.length > 3 ? ` (and ${gone.length - 3} more it uses)` : ''}` : null;
}

/** The playtest kit's own words for a name the running game does not declare (playtest-core.js, editor-core.js, kit-driver editor steps). */
const REFUSED = /\b(unknown (?:scenario|action|editor action|objective|knob|bot) '[^']+'|no entity type '[^']+'|type '[^']+' has no item '[^']+'|objective "[^"]+" is not declared)/;

/**
 * What the running game refused as a name it does not have, from a failed result's reason, or null. Read only of a run
 * with no uncaught error in it: a game that broke before it declared its setups is no game that replaced them.
 */
export function refusedName(x: { status: string; reason?: string; pageErrors?: readonly string[]; expectations?: ReadonlyArray<{ expectation: string; ok: boolean }> }): string | null {
  if (x.status !== 'fail' || x.pageErrors?.length || x.expectations?.some((e) => e.expectation === 'no uncaught errors' && !e.ok)) return null;
  const m = REFUSED.exec(String(x.reason ?? ''));
  return m ? `the game answers: ${m[1]}` : null;
}

/** The hint beside a failed example: the events it waits for that the game's files do not hold (`why`: goneFromGame), and what to do. */
export const exampleHint = (x: { file: string; why: string }) => `it is a starter's example, and ${x.why}: point it at the game's own, or delete ${x.file}`;

/** The note for the examples that left the gate: what is gone of each, and what to do about it. */
export function exampleNote(list: ReadonlyArray<{ name: string; file: string; why: string }>): string {
  const one = list.length === 1;
  const shown = list.slice(0, 6).map((x) => `${x.name} (${x.why})`).join('; ');
  return `${one ? 'an example scenario' : `${list.length} example scenarios`} of the starter no longer fit${one ? 's' : ''} the game and ${one ? 'is' : 'are'} not counted: ${shown}${list.length > 6 ? `; and ${list.length - 6} more` : ''}. Point ${one ? 'it' : 'each'} at the game's own (and drop its "example" field), or delete ${one ? list[0].file : 'the files'}`;
}
