// The step types: one contract per PixelRiver command that makes or changes a game asset's bytes, as data. A contract
// names its inputs, its options and its outputs. Inputs and outputs carry a kind (a fact kind of facts.mts, or `any`);
// one name with `list: true` holds alternatives numbered 1…n (n takes of the same thing, or n reference images), while
// different names are parts of one result (a sheet and its frame data); a port marked `optional` may be absent from a
// run (an upload, a render's mp3), every other one is there each time. No name is both an input and an option of one
// type.
//
// Options sit on two rails: `basic` is what the person came to decide, `advanced` what they turn when they dislike the
// result. An option is what the step makes, never how the call is made or awaited (a timeout, a poll interval, a
// retry, a purpose note, leave to write outside the project): those go in a receipt's `details`, so capturing a
// receipt as a recipe never turns them into its defaults. An option's value is the one the command really used,
// resolved, in the grammar its flag accepts (the model it resolved, the merge distance it applied, the grip point it
// wrote whether typed or estimated); how it was arrived at (estimated, detected, from where) and what the command
// measured on the way go in `details`. Types: `text`, `number`, `boolean`, `choice` (one of `values`), `size` (WxH),
// `url` (a receipt keeps it without credentials, query string or fragment), `path` (kept project-relative, or as a
// base name outside the project) and `json` (a structured value: an object or a list). A command passes its whole
// option object every time, every key of its contract (`null` where unset), so the receipt writer holds the contract
// exactly (receipts.mts). A receipt's header keeps a copy of its type's entry as it was, so an old receipt still reads
// after a list changes.
//
// Facts in contracts: an input may say what it `needs` of the file it reads and an output what it `promises` of the
// file it makes, each a map of fact (facts.mts FACT_FIELDS) to a required value: `true` or `false`, a word, a number, or
// a comparison as text (`"<= 20000"`; check.mts factMeets reads them). A need is a literal (a word may name alternatives:
// `"png|gif"`). A promise is a literal, or
// `{ option, default }` where the fact follows one of the step's options (`image`'s format), which the checker reads
// from the step's `with` when that is a literal, or `{ input }` where it follows a recipe input (an agent output's size:
// not known at check time, held to the run's input when the file is measured). `recipe check` refuses a contradiction;
// a fact nothing promises is measured on the file before the step that needs it runs. A type whose one attempt can make
// several takes of an output names the option that sets how many in `count` (a recipe step's `takes` sets it). A
// `check` type measures a file and passes or fails; it makes no output. `paid` marks a type whose run can spend money,
// and `uses` says in words whose account it spends from; `evidence` one whose outputs are pictures for review (a sprite
// placed on a capture), never assets of the game (the Library leaves them out). `fromHome` marks a type whose run may
// start from Home's own start of a run's worker, on the person's click with no agent there (recipe-home.mts
// finishInHome): local work alone (PixelRiver's own code on files of the game, or a headless browser of the game's own
// Playwright on a page served from memory), no provider, no desktop program, no agent. It is opt-in: a type without it
// (a desktop render, a free provider call) and every service operation wait for the agent's `recipe advance`; a paid
// type never has it. `usualSeconds` is how long
// one attempt usually takes (what `recipe status` compares a running step with when this machine has no earlier
// receipt of the type), and `maxSeconds` the longest the stepper lets one run before it ends the attempt.
//
// A recipe binds each input of a step to a reference or a list of references. A `list` input takes every reference of
// its list that resolves, in order; any other input takes the first that resolves.
//
// An option may declare `pattern`, the source of a regular expression its value (as text) must match, where the
// command takes less or more than its type's own grammar (`image`'s size: `auto`, or two numbers of 2 to 5 digits).
import type { FactKind } from './facts.mts';
import { FACES_TOLERANCE } from '../model.mts';
import { ALPHA_THRESHOLD, DEFAULT_MERGE } from '../sprite.mts';

/** What a step type is: a PixelRiver command (`tool`), a capability on a service card through the broker (`service`), or a measurement with a pass line (`check`). */
export type StepKind = 'tool' | 'service' | 'check';
export type PortKind = FactKind | 'any';
/** A fact's required value: `true` or `false`, a word, a number, or a comparison as text (`"<= 20000"`). */
export type FactValue = boolean | number | string;
export type FactMap = Readonly<Record<string, FactValue>>;
/** A promised fact that follows an option: the option's value when the recipe gives a literal, else `default`. */
export type OptionFact = { option: string; default: FactValue };
/**
 * A promised fact that follows a recipe input: the input's value in the run (an agent output's `"size": { "input": "size" }`).
 * With `across` (a size only): that many of it side by side, the width times the number input it names (a strip of
 * frames: `{ "input": "size", "across": "frames" }`).
 */
export type InputFact = { input: string; across?: string };
export type PromiseValue = FactValue | OptionFact | InputFact;
export type PromiseMap = Readonly<Record<string, PromiseValue>>;
export type StepInput = { name: string; kind: PortKind; list?: boolean; optional?: boolean; needs?: FactMap };
export type StepOutput = { name: string; kind: PortKind; list?: boolean; optional?: boolean; promises?: PromiseMap };
export type OptionType = 'text' | 'number' | 'boolean' | 'choice' | 'size' | 'url' | 'path' | 'json';
/**
 * One option of a step type. A number option may declare `integer` (whole numbers only) and a range (`min`, `max`, both
 * inclusive): the ones its command enforces, read before a run is made and by the executor. For the pages that show it,
 * an option may also declare its `unit` (`px`, `ms`, `m`, `%`, `×`), the `default` its command uses when it is not given
 * (a value, or `auto` with a short `note` on how the command decides), and a `hint` (at most 60 characters) said on hover.
 */
export type StepOption = { name: string; flag?: string; type: OptionType; values?: readonly string[]; pattern?: string; integer?: true; min?: number; max?: number; rail: 'basic' | 'advanced'; summary: string; unit?: string; default?: string | number | boolean; note?: string; hint?: string };
/**
 * A step type. `replaces`: the options a value of an option takes the place of, by that option's name (its command takes
 * one or the other): a fork that sets the option drops those it inherits, and says so.
 */
export type StepType = { id: string; kind: StepKind; command: string; summary: string; inputs: readonly StepInput[]; options: readonly StepOption[]; outputs: readonly StepOutput[]; count?: string; oneRequired?: readonly string[]; replaces?: Readonly<Record<string, readonly string[]>>; paid?: true; uses?: string; evidence?: true; fromHome?: true; usualSeconds?: number; maxSeconds?: number };

/** A sprite's native size: at most SPRITE_SIDE_MAX pixels a side (a size from an input is held to it before a run exists). */
export const SPRITE_SIDE_MAX = 4096;
/** An inline colour list as the `colours` option takes it in a recipe: #rrggbb (the # optional) joined by commas, spaces or semicolons. */
export const COLOURS_PATTERN = '^#?[0-9A-Fa-f]{6}([ ,;]+#?[0-9A-Fa-f]{6})*$';
/** A model shot's size as the size option takes it: WxH, each side 256 to 4096 (model-stage.mts parseShotSize). */
export const SHOT_SIZE = '^(25[6-9]|2[6-9][0-9]|[3-9][0-9]{2}|[1-3][0-9]{3}|40[0-8][0-9]|409[0-6])x(25[6-9]|2[6-9][0-9]|[3-9][0-9]{2}|[1-3][0-9]{3}|40[0-8][0-9]|409[0-6])$';
export const SPRITE_SIZE = '^([1-9][0-9]{0,2}|[1-3][0-9]{3}|40[0-8][0-9]|409[0-6])x([1-9][0-9]{0,2}|[1-3][0-9]{3}|40[0-8][0-9]|409[0-6])$';

const STEP_TYPE_LIST: readonly StepType[] = [
  {
    id: 'image',
    usualSeconds: 60,
    maxSeconds: 600,
    kind: 'tool',
    command: 'pixelriver image',
    summary: 'make pictures from a prompt, optionally from reference images and a markup layer',
    inputs: [
      { name: 'ref', kind: 'image', list: true, optional: true },
      { name: 'markup', kind: 'image', optional: true },
    ],
    options: [
      { name: 'prompt', type: 'text', rail: 'basic', summary: 'what to draw (the text of --prompt-file when the prompt came from a file)' },
      { name: 'size', flag: '--size', type: 'size', pattern: '^(auto|[0-9]{2,5}x[0-9]{2,5})$', rail: 'basic', summary: 'the picture size asked for, WxH or auto', unit: 'px', hint: 'Canvas the image model paints' },
      { name: 'n', flag: '--n', type: 'number', integer: true, min: 1, max: 10, rail: 'basic', summary: 'how many alternatives to make' },
      { name: 'transparent', flag: '--transparent', type: 'boolean', rail: 'basic', summary: 'ask for a see-through background' },
      { name: 'format', flag: '--format', type: 'choice', values: ['png', 'webp', 'jpeg', 'gif', 'svg'], rail: 'basic', summary: 'the file format written (from --out\'s extension when not given)' },
      { name: 'frames', flag: '--frames', type: 'number', integer: true, min: 2, max: 16, rail: 'basic', summary: 'the frames of an animated GIF' },
      { name: 'purpose', flag: '--purpose', type: 'choice', values: ['target', 'asset'], rail: 'basic', summary: 'a target picture or a game asset' },
      { name: 'provider', flag: '--provider', type: 'choice', values: ['openai', 'codex'], rail: 'advanced', summary: 'the provider that made it' },
      { name: 'model', flag: '--model', type: 'text', rail: 'advanced', summary: 'the model really used', hint: 'Image model' },
      { name: 'fast', flag: '--fast', type: 'boolean', rail: 'advanced', summary: 'prefer a faster, smaller model' },
      { name: 'quality', flag: '--quality', type: 'text', rail: 'advanced', summary: 'the quality level passed to the model', default: 'auto', note: 'the model\'s', hint: 'Detail asked of the image model' },
      { name: 'complexity', flag: '--complexity', type: 'text', rail: 'advanced', summary: 'the complexity level passed to the model' },
      { name: 'frameMs', flag: '--frame-ms', type: 'number', integer: true, min: 20, max: 2000, rail: 'advanced', summary: 'milliseconds per frame of an animated GIF', unit: 'ms', hint: 'Time each frame shows' },
      { name: 'svgModel', flag: '--svg-model', type: 'text', rail: 'advanced', summary: 'the text model that wrote an SVG' },
    ],
    outputs: [{ name: 'image', kind: 'image', list: true, promises: { format: { option: 'format', default: 'png' } } }],
    count: 'n',
    paid: true,
    uses: 'your OpenAI account, or Codex when that is what is set up',
  },
  {
    id: 'http',
    usualSeconds: 30,
    maxSeconds: 600,
    kind: 'service',
    command: 'pixelriver http',
    summary: 'call a provider\'s API through the key broker and write its answer to a file',
    inputs: [
      { name: 'dataFile', kind: 'any', optional: true },
      { name: 'upload', kind: 'any', list: true, optional: true },
      { name: 'taskUpload', kind: 'any', list: true, optional: true },
    ],
    options: [
      { name: 'target', type: 'text', rail: 'basic', summary: 'the provider card or credential called' },
      { name: 'method', type: 'text', rail: 'basic', summary: 'the HTTP method' },
      { name: 'url', type: 'url', rail: 'basic', summary: 'the path or URL called' },
      { name: 'body', flag: '--body', type: 'json', rail: 'basic', summary: 'the JSON body sent (or the JSON of --data-file)' },
      { name: 'form', flag: '--form', type: 'json', rail: 'basic', summary: 'the form fields sent, an uploaded file by its name' },
      { name: 'task', type: 'json', rail: 'basic', summary: 'the remembered request that created the task this call downloads' },
      { name: 'query', flag: '--query', type: 'json', rail: 'advanced', summary: 'the names of the query fields added to the URL, never their values (a key or token may be one)' },
      { name: 'header', flag: '--header', type: 'json', rail: 'advanced', summary: 'the names of the extra headers sent, never their values (a key or token may be one)' },
      { name: 'contentType', flag: '--content-type', type: 'text', rail: 'advanced', summary: 'the content type of the body' },
    ],
    outputs: [{ name: 'file', kind: 'any', list: true }],
    paid: true,
  },
  {
    id: 'sprite.clean',
    fromHome: true,
    usualSeconds: 2,
    maxSeconds: 60,
    kind: 'tool',
    command: 'pixelriver sprite clean',
    summary: 'turn image-model pixel art into a native-size sprite: one colour per cell, a clean edge',
    // it decodes a PNG only (decodePng)
    inputs: [
      { name: 'image', kind: 'image', needs: { format: 'png' } },
      { name: 'palette', kind: 'any', optional: true },
    ],
    options: [
      { name: 'size', flag: '--size', type: 'size', pattern: SPRITE_SIZE, rail: 'basic', summary: 'the native sprite size the grid must give', unit: 'px', hint: 'Sprite size in game pixels' },
      { name: 'anchor', flag: '--anchor', type: 'choice', values: ['bottom', 'centre'], rail: 'advanced', summary: 'where a subject smaller than the size is placed on a transparent canvas of that size (bottom centre, or centre); unset, a smaller one is refused', hint: 'Where a smaller subject sits' },
      { name: 'near', flag: '--near', type: 'choice', values: ['fit', 'refuse'], rail: 'advanced', summary: 'a painting whose art comes out over the size: a little over (an eighth at most per side) fitted by leaving out whole rows and columns of art pixels, nothing blended; more resampled at a whole-number cell, and said so; or refused', default: 'fit', hint: 'Art over the size' },
      { name: 'fit', flag: '--fit', type: 'size', pattern: SPRITE_SIZE, rail: 'basic', summary: 'the sprite size to fit the subject to, by a whole-number cell', unit: 'px', hint: 'Resample to this size: not true pixel art' },
      { name: 'colours', flag: '--palette', type: 'text', pattern: COLOURS_PATTERN, rail: 'basic', summary: 'the inline colour list snapped to (null when the palette is a file: the input palette)' },
      { name: 'cell', flag: '--cell', type: 'text', rail: 'advanced', summary: 'the pixel cell forced, N or WxH (decimals allowed)', unit: 'px', default: 'auto', note: 'detected', hint: 'Size of one art pixel in the painting' },
      { name: 'offset', flag: '--offset', type: 'text', rail: 'advanced', summary: 'where the forced grid starts, X,Y', hint: 'Where the forced grid starts' },
      { name: 'sample', flag: '--sample', type: 'choice', values: ['mode', 'centre'], rail: 'advanced', summary: 'how a cell\'s colour is picked', default: 'mode', hint: 'How a cell\'s colour is picked' },
      { name: 'merge', flag: '--merge', type: 'number', min: 0, max: 1, rail: 'advanced', summary: 'the OKLab distance below which colours merged, as applied', default: 'auto', note: `${DEFAULT_MERGE} if noisy`, hint: 'How close two colours merge' },
      { name: 'alphaThreshold', flag: '--alpha-threshold', type: 'number', integer: true, min: 1, max: 255, rail: 'advanced', summary: 'the alpha from which a cell is opaque', default: ALPHA_THRESHOLD, hint: 'Alpha from which a pixel is solid' },
    ],
    // it encodes a PNG whose every pixel is clear or opaque (cleanSprite's alpha threshold)
    outputs: [{ name: 'sprite', kind: 'image', promises: { format: 'png', alpha: 'binary' } }],
    // --fit picks its own whole-number cell (from the top-left of the subject), so a forced cell and its offset go
    // (size, anchor and near the executor leaves out itself: the recipe sets them)
    replaces: { fit: ['cell', 'offset'] },
  },
  {
    id: 'sprite.check',
    fromHome: true,
    usualSeconds: 1,
    maxSeconds: 30,
    kind: 'check',
    command: 'pixelriver sprite check',
    summary: 'measure a sprite, or a sheet with its frame data: it passes with 1-bit alpha, its native size (or its frames\' count and size) as asked, no pixel off the palette when one is given, and for a clip no empty frame and no subject on a side edge of its cell',
    // checkSprite decodes a PNG only; frame data is the JSON sprite frames writes
    inputs: [
      { name: 'image', kind: 'image', needs: { format: 'png' } },
      { name: 'palette', kind: 'any', optional: true },
      { name: 'frames', kind: 'data', optional: true, needs: { format: 'json' } },
    ],
    options: [
      { name: 'size', type: 'size', pattern: SPRITE_SIZE, rail: 'basic', summary: 'the native size the sprite must have (with frame data: the size of each frame)' },
      { name: 'count', type: 'number', integer: true, min: 1, max: 4096, rail: 'basic', summary: 'with frame data: how many frames the clip must have' },
    ],
    outputs: [],
  },
  {
    id: 'sprite.place',
    fromHome: true,
    evidence: true,
    usualSeconds: 2,
    maxSeconds: 60,
    kind: 'tool',
    command: 'pixelriver sprite place',
    summary: 'draw a sprite at game scale on a capture of the game (the newest playtest screenshot, else a plain ground): a picture to review, not the running game',
    // it decodes PNGs only (decodePng); a capture not given is found, and named in the step's details; with frame data
    // the sprite is a sheet, and the picture is the clip on its ground (a cell a frame) with its own frame data, `clip`
    inputs: [
      { name: 'sprite', kind: 'image', needs: { format: 'png' } },
      { name: 'capture', kind: 'image', optional: true, needs: { format: 'png' } },
      { name: 'frames', kind: 'data', optional: true, needs: { format: 'json' } },
    ],
    options: [{ name: 'scale', flag: '--scale', type: 'number', integer: true, min: 1, max: 64, rail: 'basic', summary: 'the whole number the sprite is scaled by (from the capture and the game\'s pixel view when not given)', unit: '×', default: 'auto', note: 'from the capture', hint: 'Game scale of the placed preview' }],
    outputs: [
      { name: 'placed', kind: 'image', promises: { format: 'png' } },
      { name: 'clip', kind: 'data', optional: true, promises: { format: 'json' } },
      // on a capture: the sprite (a clip's frames, as a sheet with its frame data) with a margin, enlarged by a whole number
      { name: 'inset', kind: 'image', optional: true, promises: { format: 'png' } },
      { name: 'insetClip', kind: 'data', optional: true, promises: { format: 'json' } },
    ],
  },
  {
    id: 'sprite.frames',
    fromHome: true,
    usualSeconds: 5,
    maxSeconds: 120,
    kind: 'tool',
    command: 'pixelriver sprite frames',
    summary: 'turn an animated GIF, a strip of poses or a list of frames into one PNG sheet with its frame data, cleaning model output on one art-pixel size and registering the frames on one ground',
    // a GIF, one PNG strip, or several PNG frames in order (a list); the palette as sprite clean takes it
    inputs: [
      { name: 'source', kind: 'image', list: true, needs: { format: 'png|gif' } },
      { name: 'palette', kind: 'any', optional: true },
    ],
    options: [
      { name: 'count', flag: '--count', type: 'number', integer: true, min: 2, max: 64, rail: 'basic', summary: 'how many frames: the poses in a strip (a GIF\'s or a list\'s own count otherwise)', default: 'auto', note: 'the frames asked', hint: 'Poses cut from the strip' },
      { name: 'size', flag: '--size', type: 'size', pattern: SPRITE_SIZE, rail: 'basic', summary: 'the frame size in art pixels (model output is cleaned to it)', unit: 'px', hint: 'Frame size in game pixels' },
      { name: 'fit', flag: '--fit', type: 'size', pattern: SPRITE_SIZE, rail: 'advanced', summary: 'the frame size to fit the poses to, by one whole-number cell: a resample on purpose', unit: 'px', hint: 'Resample to this size: not true pixel art' },
      { name: 'colours', flag: '--palette', type: 'text', pattern: COLOURS_PATTERN, rail: 'advanced', summary: 'the inline colour list snapped to (null when the palette is a file: the input palette)' },
      { name: 'anchor', flag: '--anchor', type: 'choice', values: ['bottom', 'ground', 'centre', 'keep'], rail: 'advanced', summary: 'how frames sit in their cells: each on its own lowest row, one ground for the set, centred, or as drawn', hint: 'How frames stand in their cells' },
      { name: 'cut', flag: '--cut', type: 'choice', values: ['gutters', 'cells'], rail: 'advanced', summary: 'how a strip of model output is cut: at the empty columns between poses, or into equal cells', default: 'gutters', hint: 'How a strip is cut into poses' },
      { name: 'cell', flag: '--cell', type: 'number', min: 1, max: 256, rail: 'advanced', summary: 'the art pixel\'s size in source pixels, when the grid is read wrong', unit: 'px', default: 'auto', note: 'detected', hint: 'Size of one art pixel in the strip' },
      { name: 'frameMs', flag: '--frame-ms', type: 'number', integer: true, min: 20, max: 60000, rail: 'advanced', summary: 'milliseconds a frame for PNG sources', unit: 'ms', hint: 'Time each frame shows' },
      { name: 'cols', flag: '--cols', type: 'number', integer: true, min: 1, rail: 'advanced', summary: 'frames per row of the sheet', default: 'auto', note: 'one row', hint: 'Frames per row of the sheet' },
    ],
    outputs: [
      { name: 'sheet', kind: 'image', promises: { format: 'png' } },
      { name: 'frames', kind: 'data', promises: { format: 'json' } },
    ],
    // --fit picks its own whole-number cell (size the executor leaves out itself: the recipe sets it)
    replaces: { fit: ['cell'] },
  },
  {
    id: 'sprite.scale',
    fromHome: true,
    usualSeconds: 1,
    maxSeconds: 30,
    kind: 'tool',
    command: 'pixelriver sprite scale',
    summary: 'enlarge a sprite by a whole number, nearest-neighbour: every pixel a block, nothing blended',
    // it decodes a PNG only (decodePng)
    inputs: [{ name: 'sprite', kind: 'image', needs: { format: 'png' } }],
    options: [
      { name: 'by', flag: '--by', type: 'number', integer: true, min: 1, max: 64, rail: 'basic', summary: 'the whole number the sprite is enlarged by, as used', unit: '×' },
      { name: 'size', flag: '--size', type: 'size', pattern: SPRITE_SIZE, rail: 'basic', summary: 'the size asked for: the same whole multiple of the sprite on both axes' },
      { name: 'atLeast', flag: '--at-least', type: 'number', integer: true, min: 1, max: 4096, rail: 'basic', summary: 'the short side to reach: the smallest whole factor that does' },
    ],
    outputs: [{ name: 'sprite', kind: 'image', promises: { format: 'png' } }],
    // the factor: one of the three must be given
    oneRequired: ['by', 'size', 'atLeast'],
  },
  {
    id: 'model.optimize',
    fromHome: true,
    usualSeconds: 30,
    maxSeconds: 600,
    kind: 'tool',
    command: 'pixelriver model optimize',
    summary: 'shrink a model\'s textures (and optionally quantize its vertex data) without changing its triangles',
    // glTF-Transform reads and writes a .glb (model optimize refuses any other); it is loaded from the game, and a game
    // without it is not ready for this step (executors/model-optimize.mts gltfTransformReady)
    inputs: [{ name: 'model', kind: 'mesh', needs: { format: 'glb' } }],
    options: [
      { name: 'max', flag: '--max', type: 'number', integer: true, min: 256, max: 8192, rail: 'basic', summary: 'the longest texture edge kept, in pixels', unit: 'px', hint: 'Longest texture edge kept' },
      { name: 'meshopt', flag: '--meshopt', type: 'boolean', rail: 'basic', summary: 'quantize the vertex data with Meshopt', default: false, hint: 'Smaller file: vertex data packed' },
      { name: 'normalMax', flag: '--normal-max', type: 'number', integer: true, min: 256, max: 8192, rail: 'advanced', summary: 'the longest normal-map edge kept, in pixels', unit: 'px', hint: 'Longest normal-map edge kept' },
      { name: 'quality', flag: '--quality', type: 'number', integer: true, min: 50, max: 100, rail: 'advanced', summary: 'the WebP quality of the other maps', hint: 'WebP quality of the other maps' },
    ],
    outputs: [{ name: 'model', kind: 'mesh', promises: { format: 'glb' } }],
  },
  {
    id: 'model.mark',
    fromHome: true,
    usualSeconds: 2,
    maxSeconds: 60,
    kind: 'tool',
    command: 'pixelriver model mark',
    summary: 'write grip and muzzle markers, a real-size scale, a standing height and a lift to the ground, or a quarter turn that brings its front forward into a model',
    // it edits a .glb's JSON chunk (glb-mark.mts); `front`, when bound, is the answer of the step that named which view
    // of the model's four sides shows its front: the model is turned by that view's quarter turn (none named: handed on
    // as it came, its front not confirmed)
    inputs: [
      { name: 'model', kind: 'mesh', needs: { format: 'glb' } },
      { name: 'front', kind: 'data', optional: true, needs: { format: 'json' } },
    ],
    options: [
      { name: 'grip', flag: '--grip', type: 'text', rail: 'basic', summary: 'the grip point written, x,y,z in the file\'s own units' },
      { name: 'muzzle', flag: '--muzzle', type: 'text', rail: 'basic', summary: 'the muzzle point written, x,y,z in the file\'s own units' },
      { name: 'estimate', flag: '--from-estimate', type: 'choice', values: ['grip', 'grip-muzzle'], rail: 'basic', summary: 'the markers estimated from its shape where no point is given: the grip alone, or the grip and the muzzle' },
      { name: 'scale', flag: '--scale', type: 'number', min: 0.001, max: 1000, rail: 'basic', summary: 'the scale written by a root node (not 1)' },
      { name: 'height', flag: '--height', type: 'number', min: 0.01, max: 1000, rail: 'basic', summary: 'the standing height the model is scaled to, in metres', unit: 'm' },
      { name: 'ground', flag: '--ground', type: 'boolean', rail: 'basic', summary: 'move the model so its lowest point is on the ground' },
    ],
    outputs: [{ name: 'model', kind: 'mesh', promises: { format: 'glb' } }],
  },
  {
    id: 'fl.render',
    usualSeconds: 60,
    maxSeconds: 900,
    kind: 'tool',
    command: 'pixelriver fl render',
    summary: 'render a song or an FL Studio project to audio with FL Studio',
    inputs: [{ name: 'source', kind: 'any' }],
    options: [{ name: 'formats', flag: '--format', type: 'text', rail: 'basic', summary: 'the audio formats rendered, as --format takes them (wav,mp3): wav always first' }],
    outputs: [
      { name: 'wav', kind: 'audio' },
      { name: 'mp3', kind: 'audio', optional: true },
      { name: 'ogg', kind: 'audio', optional: true },
      { name: 'flac', kind: 'audio', optional: true },
      { name: 'project', kind: 'any', optional: true },
    ],
  },
  {
    id: 'model.pack',
    fromHome: true,
    usualSeconds: 5,
    maxSeconds: 120,
    kind: 'tool',
    command: 'pixelriver model pack',
    summary: 'pack the clips of models that share one skeleton into one model, each clip named, with each clip\'s ground speed measured (and its travel taken out)',
    // the models whose clips are packed, read whole by one attempt: the first gives the mesh and the skeleton (and its own
    // clips), each further one its clips only
    inputs: [{ name: 'models', kind: 'mesh', list: true, needs: { format: 'glb' } }],
    options: [
      { name: 'names', flag: '--names', type: 'json', rail: 'basic', summary: 'the clips\' names in order, a list of role words (- leaves that clip out)' },
      { name: 'inPlace', flag: '--in-place', type: 'boolean', rail: 'basic', summary: 'take the travel out of each clip that loops, after measuring its speed' },
      { name: 'height', flag: '--height', type: 'number', min: 0.01, max: 1000, rail: 'basic', summary: 'the standing height the packed model is fitted to, in metres', unit: 'm' },
      { name: 'ground', flag: '--ground', type: 'boolean', rail: 'basic', summary: 'move the packed model so its lowest point is on the ground' },
    ],
    outputs: [
      { name: 'model', kind: 'mesh', promises: { format: 'glb' } },
      { name: 'clips', kind: 'data', promises: { format: 'json' } },
    ],
  },
  {
    id: 'model.states',
    fromHome: true,
    usualSeconds: 2,
    maxSeconds: 60,
    kind: 'tool',
    command: 'pixelriver model states',
    summary: 'draft a character\'s animation states file from its clips\' roles and measured speeds',
    // the packed model and the clips data model pack wrote with it
    inputs: [
      { name: 'model', kind: 'mesh', needs: { format: 'glb' } },
      { name: 'clips', kind: 'data', needs: { format: 'json' } },
    ],
    options: [],
    outputs: [{ name: 'states', kind: 'data', promises: { format: 'json' } }],
  },
  {
    id: 'model.check',
    fromHome: true,
    usualSeconds: 2,
    maxSeconds: 120,
    kind: 'check',
    command: 'pixelriver model check',
    summary: 'measure a model against what the recipe expects of it: its standing height and the ground, its faces against a budget, a rig, its proportions, its clips, what it holds, its clips\' speeds; it fails on an error, on each expectation it misses or could not measure, and on the warning codes listed',
    // model check reads a .glb (describeGlb, rigOf); the game's wiki is not read: the options are the expectations
    inputs: [{ name: 'model', kind: 'mesh', needs: { format: 'glb' } }],
    options: [
      { name: 'height', flag: '--height', type: 'number', min: 0.01, max: 1000, rail: 'basic', summary: 'the standing height expected, in metres (height-off past 1.5x either way)', unit: 'm', hint: 'Height it must stand' },
      { name: 'grounded', type: 'boolean', rail: 'basic', summary: 'its lowest point must be on the ground (not-grounded)' },
      { name: 'faces', flag: '--faces', type: 'number', integer: true, min: 1, max: 10000000, rail: 'basic', summary: 'the face budget (faces-over past its tolerance: a provider\'s count is a target, not a cap)', hint: 'Face budget' },
      { name: 'facesTolerance', flag: '--faces-tolerance', type: 'number', min: 0, max: 1000, rail: 'advanced', summary: 'the percent over the face budget allowed (10 when not given)', unit: '%', default: FACES_TOLERANCE, hint: 'Faces allowed over the budget' },
      { name: 'rigged', type: 'boolean', rail: 'basic', summary: 'whether it must have a skin (true) or must have none (false)' },
      { name: 'style', flag: '--style', type: 'text', rail: 'basic', summary: 'the proportions as a style (chibi, realistic…) or a head count (proportion-off)' },
      { name: 'heads', flag: '--heads', type: 'text', pattern: '^[0-9]+(\\.[0-9]+)?(\\s*(-|to)\\s*[0-9]+(\\.[0-9]+)?)?$', rail: 'advanced', summary: 'the head count the style wants, e.g. 2-3 or 7 (proportion-off)' },
      { name: 'clips', flag: '--clips', type: 'text', rail: 'advanced', summary: 'the clips it must have, comma-separated, | between alternatives (clips-missing)' },
      { name: 'holds', flag: '--holds', type: 'text', rail: 'advanced', summary: 'what the model is when held (pistol, sword): its grip and muzzle markers, its size in the hand; on a rig, what it holds (held-markers-missing, held-scale-off, no-finger-bones)' },
      { name: 'speeds', flag: '--speeds', type: 'text', rail: 'advanced', summary: 'each clip the game plays and its body speed in m/s (clip-speed-off, speeds-unreadable)' },
      { name: 'failOn', flag: '--fail-on', type: 'text', pattern: '^[a-z]+(-[a-z]+)*(\\s*,\\s*[a-z]+(-[a-z]+)*)*$', rail: 'basic', summary: 'the further warning codes it fails on, comma-separated (armature-scale, clip-twist, large-model…)' },
    ],
    outputs: [],
  },
  {
    id: 'anim.check',
    fromHome: true,
    usualSeconds: 2,
    maxSeconds: 120,
    kind: 'check',
    command: 'pixelriver model check --states',
    summary: 'check a character\'s animation states file against its model: every state\'s clip there, the bands\' speeds against the clips\' measured speeds; it fails on an error and on the warning codes listed',
    // the band speeds are held to the clips data when it is bound (model pack's), else measured on the model
    inputs: [
      { name: 'model', kind: 'mesh', needs: { format: 'glb' } },
      { name: 'states', kind: 'data', needs: { format: 'json' } },
      { name: 'clips', kind: 'data', optional: true, needs: { format: 'json' } },
    ],
    options: [
      { name: 'failOn', flag: '--fail-on', type: 'text', pattern: '^[a-z]+(-[a-z]+)*(\\s*,\\s*[a-z]+(-[a-z]+)*)*$', rail: 'basic', summary: 'the warning codes it fails on, comma-separated (anim-band-speed, clips-scale-stale…)' },
    ],
    outputs: [],
  },
  {
    id: 'image.subject',
    fromHome: true,
    usualSeconds: 1,
    maxSeconds: 30,
    kind: 'check',
    command: 'pixelriver pixel subject',
    summary: 'measure a picture before anything is spent on it: one subject, whole, on a transparent or flat ground; with pose, a figure whose arms are held away from the body for a rig',
    // pictureSubject decodes a PNG only
    inputs: [{ name: 'image', kind: 'image', needs: { format: 'png' } }],
    options: [
      { name: 'pose', type: 'boolean', rail: 'advanced', summary: 'also measure the figure\'s arms from its silhouette (spread, closed or unclear) and fail when they are against the body or across it (pose-closed); for a figure to rig, off for one that is no humanoid', hint: 'Check the arms are apart for a rig' },
    ],
    outputs: [],
  },
  {
    id: 'model.shot',
    fromHome: true,
    evidence: true,
    usualSeconds: 10,
    maxSeconds: 180,
    kind: 'tool',
    command: 'pixelriver model shot',
    summary: 'draw a model\'s four sides, and a second picture of it three-quarter from above as a game camera sees it, on PixelRiver\'s neutral stage beside a 1.8 m bar on a metre grid, and each clip as a strip of six poses across its length from that view: pictures to review, not the running game',
    // the stage loads a binary glTF only (its page serves the one file: no external buffers or textures); in a recipe run
    // the pictures say whether a step of the run named its front and turned it forward (model-shot.mts)
    inputs: [{ name: 'model', kind: 'mesh', needs: { format: 'glb' } }],
    options: [
      { name: 'size', flag: '--size', type: 'size', pattern: SHOT_SIZE, rail: 'basic', summary: 'the picture\'s size, WxH: the four views in a row when it is twice as wide as tall, else two by two', unit: 'px', hint: 'Review picture size' },
      { name: 'clip', flag: '--clip', type: 'text', rail: 'basic', summary: 'the clip the model is posed on (none: its rest pose)', hint: 'Clip the model is posed on' },
      { name: 'at', flag: '--at', type: 'number', min: 0, rail: 'advanced', summary: 'the time on the clip, in seconds', unit: 's' },
    ],
    outputs: [
      { name: 'shot', kind: 'image', promises: { format: 'png' } },
      // one list, so each picture has its own take key (a take's key names its index, not its output): the
      // three-quarter view first, then a small model's close view, then a strip a clip; each one's words are in the record's details.labels
      { name: 'views', kind: 'image', list: true, promises: { format: 'png' } },
    ],
  },
  {
    id: 'rig.check',
    fromHome: true,
    usualSeconds: 20,
    maxSeconds: 300,
    kind: 'check',
    command: 'pixelriver rig check',
    summary: 'play a character\'s clips on PixelRiver\'s neutral stage (every state of its states file through the kit\'s animation runtime, else every clip) and measure its rig: it fails when nothing was measured, when a state is never entered, and on the rig findings it is told to fail on',
    inputs: [
      { name: 'model', kind: 'mesh', needs: { format: 'glb', rigged: true } },
      { name: 'states', kind: 'data', optional: true, needs: { format: 'json' } },
    ],
    options: [{ name: 'failOn', type: 'text', rail: 'basic', summary: 'the rig findings that fail it, comma-separated: rig-twist, rig-bend, rig-lean, rig-crank, rig-backwards, rig-override (none: they are warnings)' }],
    outputs: [],
  },
  {
    // work PixelRiver could not see (Blender through its MCP, a host's own image tool, a file written by hand), recorded
    // after the fact by `pixelriver made`: who did it is the receipt's `who`, the tool and the words are its details. No
    // recipe runs it (it has no executor): a recipe captured from it holds an agent step instead
    id: 'hand',
    kind: 'tool',
    command: 'pixelriver made',
    summary: 'record files made outside a run, with a tool or a script PixelRiver did not run: the tool, what was done, the files it was made from',
    inputs: [{ name: 'from', kind: 'any', list: true, optional: true }],
    options: [],
    outputs: [{ name: 'file', kind: 'any', list: true }],
  },
];

/** The step type of hand work recorded after the fact (`pixelriver made`). */
export const HAND_STEP = 'hand';

/** Every step type, by id. */
export const STEP_TYPES: ReadonlyMap<string, StepType> = new Map(STEP_TYPE_LIST.map((t) => [t.id, t]));

/** The step type with this id, or null. */
export function stepType(id: unknown): StepType | null {
  return typeof id === 'string' ? (STEP_TYPES.get(id) ?? null) : null;
}
