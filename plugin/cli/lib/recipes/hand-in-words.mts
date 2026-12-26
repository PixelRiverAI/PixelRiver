// The words that hand work already made in to a run of the custom recipe (hand-in.mts reads the command they print), for
// each place that finds art outside a run: `pixelriver image` and the other direct commands, `pixelriver made`, the
// audits, the gate and the edit hook. A command names exactly the files it is printed for: a folder may also hold what
// another run or receipt records, and handing that in would give it a second, false record.
import path from 'node:path';
import { argWord } from '../output.mts';
import { isInsideRel, toPosix } from '../paths.mts';
import { CUSTOM_RECIPE, maxItems, MAX_WORD, WORD_RE } from './recipe-file.mts';

/**
 * `tool`: the capability that made the files, when known. `needs`: the flags a run with that tool must have beside
 * (spend.mts handInNeeds), each with a space before it. `name`: what the run makes.
 */
type HandIn = { tool?: string | null; needs?: string; name?: string | null };

const command = (where: string, { tool = null, needs = '', name = null }: HandIn) =>
  `pixelriver recipe run ${CUSTOM_RECIPE}${name ? ` --name ${argWord(name)}` : ''} ${where} --input brief="<what it shows>" --input kind="<what it is>" --input tool=${tool ?? '<capability>'}${needs} --how "<a step you took>"`;

/** Of `files` (project paths), those one run takes: the ones beside the first, of its type and named as a part can be; else the first alone. */
function together(files: readonly string[]): string[] {
  const dir = path.posix.dirname(files[0]);
  const ext = path.posix.extname(files[0]);
  const isPart = (f: string) => {
    const name = path.posix.basename(f, ext);
    return path.posix.dirname(f) === dir && path.posix.extname(f) === ext && name.length <= MAX_WORD && WORD_RE.test(name);
  };
  const parts = files.filter(isPart).slice(0, maxItems('word'));
  return parts.length > 1 && parts.includes(files[0]) ? parts : [files[0]];
}

/** "hand them in as a run …: <command>", for files in the game; the first run's command where they take more than one. */
export function handInWords(files: readonly string[], given: HandIn = {}): string {
  const these = together(files);
  const dir = path.posix.dirname(files[0]);
  const ext = path.posix.extname(files[0]);
  const where = these.length === 1 ? `--file ${argWord(`file=${these[0]}`)} --out ${argWord(`asset=${these[0]}`)}`
    : `--file ${argWord(`file=${dir}/*${ext}`)} --input "parts=${these.map((f) => path.posix.basename(f, ext)).join(',')}" --out ${argWord(`part=${dir}/{item}${ext}`)}`;
  const runs = these.length === files.length ? 'a run the owner can follow' : `runs the owner can follow (the first takes ${these.length} of the ${files.length})`;
  return `hand ${files.length === 1 ? 'it' : 'them'} in as ${runs}: ${command(where, given)}`;
}

/** The `next:` line for pictures made as drafts of the game's own art: how they, or what is cut from them, go in. */
export const draftsNext = (given: HandIn) => `next: into the game through a run the owner can follow: a recipe that makes this kind (pixelriver recipe list), else hand it in: ${command('--file file=<file> --out asset=<path in the game>', given)}; parts cut from it, in one folder: --file file=<folder> --out "part=<folder in the game>/{item}.png"`;

/**
 * The `next:` line for a direct command (`pixelriver image`, `pixelriver http --out`, `sprite clean|frames|scale`,
 * `model optimize`, `fl render`) that wrote into the game outside a recipe run: the first of `files` inside `root` and
 * not under `.pixelriver/` or `pixelriver/`. Such a file has only a one-step receipt; an asset the game ships comes from
 * a recipe run, which takes it as it is. Null when no file is in the game.
 */
export function outsideRunNext(root: string, files: readonly string[], given: HandIn = {}): string | null {
  const rel = files.map((f) => path.relative(root, path.resolve(root, f))).find((r) => isInsideRel(r) && !['.pixelriver', 'pixelriver'].includes(r.split(/[\\/]/)[0].toLowerCase()));
  if (rel === undefined) return null;
  const shown = toPosix(rel);
  return `next: ${shown} is in the game outside a recipe run: make it with a recipe (pixelriver recipe list), or ${handInWords([shown], given)}`;
}
