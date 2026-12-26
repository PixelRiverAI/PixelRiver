# Asset recipes: runs that make an asset step by step

For a first asset "In short" is enough; each other section when its case comes up (`pixelriver guide asset-recipes
--section "<heading>"`).

An asset recipe (`pixelriver recipe`) is a checked list of steps that makes one kind of asset, run by PixelRiver with a
receipt of every value. (A style's recipe is `pixelriver guide recipes/<style>`, the polish values `pixelriver guide
recipes`.) The commands keep the records; your time goes into the asset.

## In short

**Every asset file the game ships (a picture, a sprite, a model, a clip, a sound) comes from a run.** A run is what the
owner follows, picks from, compares and asks for another of in the Workshop; a file with a record alone gives them none
of that. Not covered: target images and drafts (`.pixelriver/drafts/`) and bake-off candidates before the pick.

| To make | Run |
|---|---|
| A pixel-art sprite, painted and cleaned or drawn in code | `sprite` (`--preset drawn`: in code, free) |
| One pixel-art clip: a sheet and its frame data | `animated-sprite` |
| Marks and the parts of the game's own interface | `ui-art` |
| A static 3D model | `object-3d` (`--preset views`: from front, side and back pictures) |
| A biped, rigged and animated; a four-legged animal | `character-3d`; `animal-3d` |
| Anything else: painted or vector art, textures, sound, music | `custom`: any tool, one file or many parts |

**Work you make your own way is handed in, two commands for any number of files** (painted with `pixelriver image` and cut
by a script, drawn in code, sounds from one script, an MCP tool). Have the script write to a folder of drafts, each file
named for its part, never straight into `public/`:

```
pixelriver recipe run custom --name "Cargo" --file file=.pixelriver/drafts/cargo --out "part=public/art/cargo/{item}.png" --aspect cargo --input brief="ten kinds of cargo" --input kind="painted paper parts" --input tool=codex-native-image.cli --how "pixelriver image: painted them on one green sheet" --how "scripts/cut.mjs: cut them out"
pixelriver recipe approve <run> --all --by agent --why "<what you checked>"   # where the owner's rule lets you; else they approve all in one press
```

- One file: `--file file=<path> --out asset=<path>`.
- Made with a tool that can spend (`pixelriver image` with an OpenAI key: `openai.image-gen`): add `--trial` or
  `--production`, and where a recipe calls that tool, `--input why="<the recipe you read and what it lacks>"`.
- Cut or drawn again: the same command is its next run; `approve --all --replace` puts the new files in place of the old.
- One part again: `pixelriver recipe fork <run> --at part-<name> --file file=<path> --how "<what changed>"`.

Any other recipe runs its steps:

```
pixelriver recipe list --makes <kind>                      # find one; then: pixelriver recipe show <id>
pixelriver recipe run <id> --input <name>=<value>… --aspect <aspect> --trial|--production --out <result>=<path>
pixelriver recipe status <run>                             # what it waits on, and the command that answers it
pixelriver recipe submit <run> <step> --file <output>=<path>    # hand in agent work, then: recipe advance <run>
pixelriver recipe pick|approve <run> … --by agent --why "<what you checked>"   # only where the owner's rule lets you
```

Every report ends with a `next:` line: do what it says. Look at every take at full size beside the target before you
pick or approve one, and re-roll or fork a weak one rather than ship it.

## Game interface artwork

`ui-art` draws what the interface is made of in this world, once `pixelriver guide interface-design` has settled what
that is. `default` is a family of marks in one row. `parts` is a sheet of the things the brief names, a row for each and
a cell for each state it is seen in. `title` is what carries the game's name. A thing that belongs to the world's other
art (a prop, a creature, a place) is made by that art's own recipe instead.

```bash
pixelriver recipe check ui-art --dry-run --preset parts --input "brief=<each thing and its states, in order>" --input size=<w>x<h>
pixelriver recipe run ui-art --preset parts --input "brief=<…>" --input size=<w>x<h> --input "look=<palette roles, light, hand>" --aspect <aspect> --trial
```

Size is the whole sheet's. Supply a crop of the target frame as `--input reference=<image>` and a gameplay PNG as
`--input capture=<png>` where you have them. The presets draw locally; `--variant design=painted` asks for two paid
image takes, which need the approval and budget first. The run checks the size and previews the sheet on the capture.
Keep the script's rectangles for the renderer, words and values live in code, and look at every state over the real
game.

## Find one, and read it before it spends

- `pixelriver recipe list [--makes <kind>]`: the shelf. Each recipe, what it makes, shipped, the user's own or the
  game's own (and what it takes the place of), its presets, and proven in this game (a run of it as it is now was
  approved: a reworded title, summary or label keeps it proven) or not. Before you make an asset, look here for a
  recipe that makes it: `--makes image` keeps those whose result is that kind (an unknown kind lists the kinds).
- **Which one:** the aspect's recorded recipe first (`aspects.<aspect>.recipe` in `pixelriver/project.json`: its
  id, revision, preset and variants, written by a bake-off's pick or with the decision: `pixelriver-target-art`
  references/matching-the-look.md), else the one the aspect's Look breakdown Decision names. Choosing one for an
  aspect, in this order:
  1. Search by what it needs: `recipe list --makes <kind>` (the game's own, the person's own from their PixelRiver
     home, the shipped ones), then `recipe show <id>` for its inputs, presets and variants.
  2. One fits: use it, with the preset (and any `--variant`) that reaches the aspect's deciding features.
  3. One nearly fits: `pixelriver recipe copy <id> [--as <new id>]`, change the copy, raise its `revision` (The
     game's own recipe, below).
  4. None fits: run `custom` (No recipe fits, below), and say so in the Decision ("custom: no recipe makes
     <what>"); once it shipped, `pixelriver recipe capture <asset>` drafts the game's own from it.
  Before a `custom` run takes the place of a recipe that makes the kind (you read one in step 1 and it lacks
  something: a body it cannot rig, a step it cannot take), tell the owner in chat before anything is spent: the recipe
  you read, what it lacks for this asset, and what the custom run will do instead (its tool, its steps, the checks it
  skips). Write the same in the Decision. Never make another recipe's runs after the files exist: their steps would say
  what did not happen. A `custom` run's one step is your own account of the work, so it is the one that takes files
  already made.
  A 3D aspect: `object-3d` (one object), `character-3d` (a biped, rigged and animated) or `animal-3d` (four legs,
  rigged and animated) when it makes the model; their Meshy, Tripo and Blender ways are candidates, not yet proven by a
  live run (`recipe show` marks them). A body neither rigs (a bird, a snake, many legs) has no recipe yet: `custom`.
- `pixelriver recipe show <id> [--preset <name>]`: the strip a person reviews. Each stage and step in words (the
  command it runs, the agent work it hands out, a pick), which steps can spend, the variants (another way to do a
  step: painted or drawn) with the one a run would take here and why, or what each lacks ("not ready here: it needs a
  meshy key (pixelriver keys add meshy)"; a variant marked a candidate is not proven by a live run yet), the options on the basic
  rail (what the person came to decide) and the advanced rail (what they turn when they dislike the result), and what
  the recipe fixes.
- `pixelriver recipe check <id> --dry-run [--preset <name>]`: the stages and the most a run can spend: per paid step
  its takes times its tries and the provider it will use where that can be told before the call (Codex's built-in
  images when no OpenAI key is usable and none is named: Codex runs, no money), in the provider's units where its card
  has a cost table (a service step priced for the request it will send, its stages summed), else the number of calls
  and that the cost is not known in advance; and the provider's balance where its card can read one and a key is
  there (a read over the network, never a refusal; `recipe run` and `recipe fork` say it too). It prices a run only
  once every step it reaches has a ready variant; until then it says what is not ready and the command that sets it
  up. It also says, per variant, ready here or what it lacks. With any of the run's own flags (`--set`, `--variant`,
  `--from`, `--bring`, `--stop-at`, `--skip`) beside its `--input`s, it prices the very run `recipe run` would make of
  the same words, refused as that run would be; `--trial`, `--production`, `--name` and `--out` are taken and change
  no price. A paid step its card prices by the token says "last time: $x a picture" from the game's spend ledger
  beside "not known in advance".
  It runs nothing and writes nothing. Tell the owner before a paid run, as for any paid
  call (art-and-audio.md, Spending).
- **What a service step costs.** A service step (Meshy, Tripo) is priced from its card's cost table for the request
  the run will send, in the provider's credits (an operation of several requests summed: Tripo's rig is its free
  check plus the rig), with dollars beside them only where the card states a credit's price (Tripo's does). A step
  the table does not price says how many calls it makes. `pixelriver services show <provider> --json` holds the table; never
  quote a price from memory. The `--json` spend has a `quote` per service step.

## Run it

`pixelriver recipe run <id> --input <name>=<value>… [--name "<what this makes>"] [--preset <name>] [--set
<step>.<option>=<value>]… [--variant <step>=<id>]… [--aspect <name>] [--batch <label>] [--trial | --production]
[--out <result>=<path>]… [--wait <seconds>]`

- **Inputs** as `recipe show` lists them (a size is `WxH`; a file input is a path, kept in the run). `--set` changes
  only an option on a rail; a preset names variants and values together (`--preset drawn`: drawn in code, nothing
  spent). The painted Sprite's painter is not given the palette (the clean step's snap applies it): name the colours
  in the `look` input.
- **Which variant runs:** the one asked for (`--variant <step>=<id>`, which wins over the preset), else the preset's,
  else the first listed that is ready here, a proven one before a candidate. Ready, per step, for every step the run
  reaches with that choice:
  - a painting (`image`): the provider its option or the project names, else the user's choice for every game (Studio >
    Settings > OpenAI), else an OpenAI key, else Codex (with both usable and none named, the run is refused,
    `image-provider-unset`, until the user chooses). In an ordered, hands-off, unattended or free-only game the key pays
    only on the owner's words on record: without them Codex paints, or the run is refused (`paid-picture-unapproved`).
    An edit (a reference image is sent) needs an OpenAI key;
  - `model.optimize`: glTF-Transform in the game; `model.shot` and `rig.check`: Playwright and its Chromium for the
    game;
  - a service step: its card shipped or approved, its capability usable (a key: `pixelriver keys add <provider>`),
    and each `job` input read from a step done by the same card;
  - agent work that names a host tool (`"tool": "blender.mcp"`): that tool registered with this session's host
    (`pixelriver services status`);
  - in a run started part way, a variant nothing feeds is not ready (the object entered at `model` with no picture
    brought takes `meshy-text`, else `tripo-text`).

  The run's first stderr line says which variant each step runs and why: `recipe run <id>: variants: model meshy
  (first ready)` (also `preset`, `asked`, `only ready`, `not reached`); `recipe status <run>` prints the same on its
  `variants:` line. A default that spends where the first listed would not, or the reverse, is said with the spend
  lines (`model runs blender, which spends nothing, where meshy (listed first) can spend`) and in a run request from
  Home. When a step has nothing ready, or the variant asked for or the preset's is not ready, the run is refused before
  it is made and before its other checks (`recipe-not-ready`), naming what each variant lacks; its fix names the
  command that sets it up and what runs now: no preset, another preset, or one command's `--variant` for every step in
  the way (`fix: no --preset or --variant model=blender --variant rig=blender --variant clips=blender runs now; or
  pixelriver keys add meshy; then run it again`). `recipe fork` answers the same for the steps it runs.
  An option set for a variant not in force (`--set`, or a preset's) is refused, naming the `--variant` that takes it.
- **What it makes:** `--name` is the run's subject (pinned in its header; a fork inherits it), which rows, Home,
  `recipe status` and the Library show: letters, digits, spaces and `. ' _ -`, at most 60 characters. By default the
  base name of `--out`'s path, else the first words of the recipe's first required text input (the Sprite's brief).
- **What it is:** a run with a step that can spend needs `--trial` (a trial piece, a bake-off candidate, an aspect's
  first representative) or `--production`; a production run is refused while the core-loop gate is shut
  (`pixelriver gates`). `--aspect` names the art aspect it makes for (the early-art rule below needs it): the same
  string as its Look breakdown entry, its bake-off and its asset batch family; a run of another recipe or revision than
  `aspects.<aspect>.recipe` says so on stderr (never a refusal). `--batch` groups runs made together. A production run of a recipe that makes a 3D model (`makes.kind` `mesh`) and can spend
  also names its `--aspect` and waits for that aspect's art trial to be accepted (`pixelriver gates --family
  "<aspect>=3D model"`); a trial run goes.
- **Where it ships:** `--out <result>=<path in the game>`, given now or at approval. Never under `.pixelriver/` or
  `pixelriver/`; a path that holds another asset only with `--replace`, which retires that file.
- **What it prints:** on stderr, the variants line, then what it can spend (each service step priced, its provider's
  balance read once: a balance under the worst case, or one that could not be read, is said and refuses nothing),
  once, before the run is made; then the run id on a line of its own; then it starts the run's worker (a process of its own) and watches it. It returns when the run waits on something, is finished or sealed, or after `--wait` seconds
  (default 100) with `still going: step <step>, … of the usual <time>`. Killing the command stops nothing:
  `pixelriver recipe advance <run>` watches again (and starts a worker when one is needed). A worker beats every 5 s;
  one that stopped is taken over once its last beat is 15 s old, and a command that finds one stopped within that time
  waits out the rest itself and says so. Every report ends with a `next:` line: do what it says.
- `pixelriver recipe status [<run>]`: the open runs, or one run step by step: each step's state in words, a running
  step's time against its usual time, whether a worker is at it, what the run waits on and the command that answers
  it, the takes to pick among, its forks. `--json` has the computed state.
- A step type this version cannot run stops nothing late: `recipe run` and `recipe fork` refuse a run that would reach
  one before anything is made (`pixelriver recipe types` says which run).

## What stops a run, and what you do

| The run waits on | You |
|---|---|
| agent work | `recipe status <run>` prints the instructions, the files the step reads (copy them, never change them) and the files to make with what each must measure as. Make them in the game folder, then `pixelriver recipe submit <run> <step> --file <output>=<path>…` and `pixelriver recipe advance <run>`. A file that does not measure is refused with what was measured; after three refusals the step fails (`pixelriver recipe reroll <run> <step>` opens a new round) |
| a pick | A step that came short of the takes it owes waits for a pick too, even with one take: pick it, or re-roll for more first (a re-roll pays again; once a pick is made, nothing more is asked of that step in the run: a fork at it makes it again). Who picks is its own choice beside who approves (`pixelriver project show` says both): `sourcing.reviewer` `agent`, or `art.approval.mode=none` (the agent approves all the art; recorded as picked under the approval rule), lets you pick: look at each take's file, then `pixelriver recipe pick <run> <step> <take> --by agent --why "<reason>"` (a take is `<attempt>` or `<attempt>:<index>`, as status lists them). Anything else: the owner picks (in a hands-off or unattended build you pick as their stand-in, `--by agent`). They pick in Home; `pixelriver turn` (and your report while Home runs) gives the link line that ends your message, `pixelriver turn wait` hears the answer, then `recipe advance <run>` (when every step after the pick is local work and none needs you, Home goes on by itself, and the wait says what it did: no advance is needed, unless it names a step still to run and gives the advance). A pick the owner says in chat: `--by person --why "<their words>"` |
| approval | the next section |
| a failed check above a paid step | a check that failed holds every step that can spend and is made from what it read (the Animated sprite's `master-check` holds `draw`); steps that spend nothing go on. `next:` names the fork that makes what it read again, where the check runs again, or a cancel |
| a failed step | the `below:` line says why; `next:` names only what can change it: a re-roll (`pixelriver recipe reroll <run> <step>`, one more attempt, taken while no step has used what it made; it says what it can spend first, and a paid step pays again, so it says what it is: `--trial` or `--production`, as a run does; one that came with the folder, never given a purpose here, is never started: status names the re-roll with its purpose, or `recipe advance <run> --drop <choice>`), a fork, or the ways on the failure itself names (a clean that found no pixel grid: pick another take where the pick had more than one, paint again, or resample on purpose) |
| an unclear paid call | the call went out and no answer came back (a killed worker, a lost connection): it may have been billed, and it is never sent again by itself. Check the provider's own record. In an attended build, tell the owner the call may have been billed and resend (`pixelriver recipe advance <run> --resend <step>`) only on their yes; in a hands-off or unattended build you may resend as their stand-in, and say so in your report. `--resend` says what it can spend first, and takes `--trial` or `--production` as a run does. Or `pixelriver recipe cancel <run> --why "<reason>"`. A result that arrives late from the worker that sent the call is taken by the next `recipe advance` (status says when one is there); a result file anyone else put in the work folder is ignored, and status says so. A re-roll whose call is unclear keeps the takes already made to pick among; once one of them is picked, the unclear call is not resent in that run. A service step whose provider job is logged is not unclear: the next `recipe advance` asks the provider about it again and collects it. One whose create answer was lost is: `recipe status <run>` lists the provider's recent jobs where its card can (Meshy's can, Tripo's cannot: look in its console for the attempt's tag), and `pixelriver recipe advance <run> --attach <step>=<job id>` collects the one that is it, nothing paid again |
| a path | `pixelriver recipe advance <run> --out <result>=<path> [--replace]` |

The image step makes its takes in one call and is never topped up by itself: a call that brought fewer is done with
fewer, and only a re-roll asks for more. `pixelriver recipe cancel <run> --why "<reason>"` ends a run at any point (a
paid call in flight finishes first); on a run that has shipped a result it ends the run without the results not made
yet, and what shipped stays shipped. It is refused while an approved result has not shipped: give it its path
(`--out <result>=<path>`), or set it aside first (`set-aside` takes back an approval that has not shipped: your own
`--by agent`, the owner's only when they say so, `--by person`).

## Approval: the owner's rule

`art.approval` in `pixelriver/project.json` says who approves a result: `all` (the owner, every result), `early` (the
owner approves the first result per recipe, preset, variant, options and aspect, then you review matching results), `none` (you, and you pick among takes too), or
`words` (their own words, in force once `art.approval.confirmed=true`). It is asked once, with the sourcing default
(`pixelriver guide setup`), and set with `pixelriver project set art.approval.mode=all|early|none|words` (per aspect:
`art.approval.aspects.<aspect>=all|early|none`); in an attended build `recipe run` refuses until it is set
(`art-approval-unset`). The owner changes it at any time, in words to you or from the Workshop's top bar (an approval
request, below).

- The owner approves in Home, or tells you. Home records their choice; when the result has its path and all that is left
  in the run is local work that needs no one, Home ships it at once (`turn wait` says it is shipped: nothing to do, or
  names a step still to run and gives the advance), else
  `recipe advance <run>` (with `--out <result>=<path>` where it has none) folds it. Relay what they tell you with
  `pixelriver recipe approve <run> --by person --why "<their words>"`. With several results waiting, name the one with
  `--result <name>` (on `set-aside` too), or approve all whose checks passed with `--all`, which names what it approved
  and what it left (a result whose check failed or never ran is approved by its name alone). A result that still waits
  after an approval or set-aside: `recipe status <run>` names the last one it ignored and why (a take no longer current).
- `--by agent --why "<what you checked>"` is taken only where the rule lets you, and names under what (an early
  approval names the owner's run it follows). Under their words: `--by agent --rule "<the part of their words>"`,
  quoting them: whole words in their order, at least three in a row (all of them when fewer). Anything else is refused, naming who approves.
- In a hands-off build (granted on this machine) or an unattended run your approval is a stand-in's;
  `pixelriver recipe status --stand-ins` lists those for the owner's return.
- On approval the take is copied to its path, the run sealed, and PixelRiver writes the file's provenance record and
  the receipt in `pixelriver/receipts/<run>/` (a fork's also those of the runs its reused steps and picks came from,
  once they are sealed): you commit them with the asset. `pixelriver recipe set-aside <run> --why "<reason>" --by person|agent` ships nothing
  instead. When the owner sets aside a shipped result after its approval, relay it with
  `pixelriver recipe set-aside <run> --by person --why "<their words>"`; `recipe advance <run>` then hands it to you
  to redo as a fork. The fork (or a new run to the same path) takes the set-aside up from its start: until it ships,
  it is the one thing to finish; set aside or cancelled, `recipe status` lists the first run again.
- A shipped file already has its provenance record and committed receipt: no `pixelriver provenance add` or `derive`.
  One finished from a brought file with no record of its own is recorded with provider `brought`:
  `pixelriver provenance add <file> --source <capability> --how "..."` then says where it came from and keeps the
  receipt named.

**What is committed, and published.** A run's brief and other inputs, its prompts (the recipe's prompt files and each
step's filled-in prompt) and the words given with a pick, an approval or a set-aside (`--why`, Home's "Say why" box)
are written into `pixelriver/receipts/<run>/` (`header.json`, `events.jsonl`; the owner's later set-aside of a shipped
result beside them, `later-words.json`) and the provenance record
(`pixelriver/provenance/<asset>.json` keeps the prompt), and are published with the game whenever its repository is.
Only key shapes are refused: keep private addresses, tokens, machine paths and anything private out of a brief, a
prompt and a why.

**Rules.**
- Neither Home nor you approve what the owner's rule keeps for them, and no one but the owner approves a result whose
  check failed.
- Never change the approval rule to shorten the queue: only the owner changes it.
- Never run a command again only to get a receipt: the asset stands, and the Library says it has none.
- A recipe never falls back to a resample silently. A subject smaller than the size is placed pixel for pixel on a
  transparent canvas of that size (the clean's `anchor`: `bottom`, the Sprite recipe's, or `centre`; `pixelriver
  sprite clean --size <WxH> --anchor bottom|centre`), and the step's details say where (`placed`). A model's subject
  a little larger (an eighth at most per side) is fitted by whole art pixels left out, nothing blended (the step's
  details: `fitted`; its `near` option `refuse` refuses it); each painted take says before the pick how the clean will
  find it. A larger one, or no pixel grid (`no-pixel-grid`, `native-size-mismatch`, which names the subject's size in art pixels), fails the
  step; a fitted resample is a fork you choose and tell the owner about (`pixelriver recipe fork <run> --at clean --set
  clean.fit=<WxH>`), and its note shows where it is approved.
- Two limits of the cleaner, for a painting you look at before the clean: one stray pixel far from the subject (even
  one art pixel) widens the subject's box to reach it, and the clean is then refused for its size; and a subject on a
  flat opaque ground keeps that ground's colour in holes the subject encloses (only the ground around it is cleared).
  Pick another take, or paint again with a transparent ground.

## No recipe fits: `custom`

`pixelriver recipe run custom --name "<what>" --input brief="<what it is and shows>" --input kind="<the kind of thing>"
--input tool=<the tool> --out asset=<path in the game>`, with `--file` and `--how` when the work is made already (In
short, above).

- **`tool`** is the capability on a provider or host card that makes it, where one does (`blender.mcp`,
  `codex-native-image.cli`, `meshy.3d-gen-mcp`, `fl-studio.cli`, `agent.code-2d`: `pixelriver services show <provider>`
  lists them), and the record carries that card's licence; words alone ("a pixel editor") leave it not known.
- **Parts of one piece of work** are one run: `--file file=<folder>` (or `"file=<folder>/*.mp3"`) makes each file a result
  of its own, `part-<name>`, to approve, set aside or make again alone (at most 40; names in lower-case words joined by
  hyphens, as they are in the game's paths: `{item}`). One run for each family. Only some of a folder's files:
  `--input "parts=crate,anchor"` beside `--file` leaves the rest. Started before they are made:
  `--input parts=crate,anchor`, then `pixelriver recipe submit <run> part --file file=<folder> --how "…"`.
- **`--how`**, once for each step you took: the tool and what you did, so another agent could follow it. `pixelriver
  recipe capture <shipped path>` drafts the game's own recipe from those words.
- **A tool that can spend** (a paid API, Meshy or Tripo credits) holds the run, and a re-roll of its step, to a paid
  recipe's rules: `--trial` or `--production`, the core-loop gate, a 3D tool's art trial. Where a recipe on the shelf
  calls that kind of tool (any paid 3D maker; `openai.image-gen`, which `sprite` and `animated-sprite` paint with), the
  run is refused (`recipe-fits`) until you told the owner why that recipe does not fit and say it: `--input why="<the
  recipe you read and what it lacks>"`.
- **Sound and music** have no recipe of their own yet, so each is handed in: a song (`pixelriver fl render`, tool
  `fl-studio.cli`), an audio service's file (`pixelriver http … --out .pixelriver/drafts/…`, `elevenlabs.sfx-gen`), a
  folder of sounds your code wrote (`agent.procedural-sfx`). Sound synthesized at play time is code: no run.

**What no run can hold** gets a record alone: `pixelriver made <file>… --tool <name> --what "<words>" [--from <file>]…
[--by agent|person]` (`--tool` as the run's `tool`), or, for everything one script wrote, `pixelriver made <folder>
--script <the script> --tool … --what …`. Files the game had before, whose maker no one can tell you: `--brought` (origin
and licence not known; the licence is the owner's question). Never invent who made a file or how. **Made again
since the same way** (the script changed and wrote them all anew): `pixelriver made <file or folder>… --again` records
every changed file there as it is now. The gate names such files, once, in the commit that takes them, with the command
for exactly those; `pixelriver audit receipts` lists them, and the files with no record, each folder with the command
that hands its files in. A file handed in already is listed with its open run: do not hand it in twice.

**Under Codex.** A recipe's steps run from the shell (the gateway has no recipe tool), and the Codex shell has no
network: a step that calls a provider (an OpenAI or Codex painting, a Meshy or Tripo job) needs `recipe run` and
`recipe advance` run with network access (workspace-write with network, or an escalation the user approves). Without
it the steps that spend nothing still run. Paint with your own image tool, keep the picture as a draft in
`.pixelriver/drafts/images/` and record it there (`pixelriver provenance add <draft> --source
codex-native-image.host --how "<the prompt>"`: `pixelriver-services` references/images.md); the draft itself never
goes into the game. A sprite: start the Sprite recipe after its painting, `pixelriver recipe run sprite --from clean
--bring image=<draft> --input size=<WxH> --out sprite=<path>` (the shipped sprite's record carries the draft's).
Anything else is handed in to a `custom` run with `--input tool=codex-native-image.host`.

## In a bake-off

- A candidate is a trial run on the bake-off's brief, word for word: `pixelriver recipe run <id> [--preset <p>]
  [--variant <step>=<v>]… --input "brief=<the bake-off's brief>" --input … --aspect <aspect> --trial`, taken to its
  result (its pick and agent work as above), then `pixelriver bakeoff add <aspect> --label <name> --run <run>`
  (`pixelriver-services` references/bakeoff-candidates.md).
- While the bake-off is undecided, every trial run of its aspect is blind: Home asks no approval of it, and
  `approve`, `set-aside`, `reroll`, `advance --resend` and `cancel` on a candidate are refused with the pick's link.
  Do not try: the pick decides. `recipe status <run>` of a trial run not added yet prints its `bakeoff add` line; of
  a candidate, that it waits for the pick (`pixelriver turn`, `pixelriver bakeoff show <aspect>`).
- The pick approves the winning run's result (one the game's rule keeps for the owner waits for them) and cancels each
  losing run at once; their receipts stay. The owner's pick you relay needs `--by human --why "<their words>"`.
  Then `pixelriver recipe advance <run> [--out <result>=<path>]` ships it with its record and receipt. The recipe is proven in this game once that result ships, not at the pick.

## Start in the middle, fork

- **A file you already have:** `pixelriver recipe run sprite --from clean --bring image=<file> --input size=<WxH>
  --out sprite=<path>`. Any step with a required file input can be the entry: each `--bring <input>=<path |
  <run id>:<step>[.<output>][:<attempt>[:<index>]]>` binds that input whatever the recipe's references say (a path to a kept take is read
  as that take; with no output named, the one output that fits the input is taken). A step listed before `--from` runs
  only when a step the run runs reads it (a check there only when it judges what is read), so a model made from the
  brief alone paints no concept first; the others are skipped. The brought file is measured against what the step
  needs before the run is made. Every step the run runs needs each input a skipped step would have fed, or the run is
  refused (`recipe-from-lost`, naming where to start): an animated sprite started at `draw` or `frames` needs
  `--input palette=<file>` (or, at `frames`, `--bring palette=<file>`). `--stop-at <step>` seals the run done once
  that step is, with no approval: no result, nothing ships, no `--out` used. To go on later: `recipe fork <run> --at
  <the next step>`, which reuses every step it made.
- **A step the owner leaves out:** `--skip <step>` (repeatable) runs everything else: a step nothing that runs reads
  (a check, the preview), or one whose recipe names a pass-through (`skip` on the step: its readers get that earlier
  output instead); `recipe show` lists which. A pick, a step a later step needs and the step a result comes from are
  refused with what to do instead. A bare `--skip` is your own skip; the owner's is `--skip <step> --by person --why
  "<their words>"` (a Workshop request's skips are theirs). A check is skipped only on the owner's word: a bare `--skip`
  of one is refused, in a run, a fork and a dry run. Every record says who skipped it, never passed, the approval
  names the checks that did not run, and a fork keeps the skips (`recipe fork … --unskip <step>` runs one).
- **Fewer takes:** `--set <step>.takes=<n>` (1 up to the recipe's number; the step type's count option names it too)
  on any take-making step, such as `--set paint.takes=1`; with one take the pick is made without asking.
- **A changed option:** `pixelriver recipe fork <run> --at <step> [--set <step>.<option>=<value>]… [--unset
  <step>.<option>]… [--preset <name>] [--variant <step>=<id>]… [--input <name>=<value>]… [--name "<subject>"]` starts
  a new run at that step of an old one, open or sealed (`--unset` clears an option the old run used; a `fit` set
  leaves out the cell it takes the place of, and the note says so). That step and every step its outputs lead to run again, and so does every check that did not
  pass there (a result never loses a failed check by being forked); every other step that finished there is reused
  by hash, never re-run or re-paid, and the old run is not touched. Only the steps that run again may change
  (anything else is refused, naming the step to fork at). An input may change only when a step the fork runs reads
  it; a reused step that only wrote it into its prompt is reused as made, and the fork says so (a fork at clean with
  `--input size=48x48`: the painting was made from a prompt for the old size; a step skipped there and in the fork,
  such as the painting of a run started at clean, reads nothing). A fork's own receipt carries the record
  of each step it reused and who picked, whole. A fork at a pick picks again among the same takes; a fork at a step whose paid call is unclear
  needs `--resend <step>`, by the rule above. A fork at a check that failed checks again and goes on to the steps it
  held; a check that failed on an input (a `style` with no head count) is forked there with `--input <name>=<value>`,
  never re-rolled. When a fork's result ships, the run it was forked from is closed as superseded by it (cancelled,
  never failed) where nothing else of it is open.
- **Its results are the ones it works on.** A run entered at a step, or a fork, has as results only those whose own
  step, a step it is made from, or a step that reads it runs in it; the others wait for no approval and ship nothing,
  and the run says so when it starts. A run that would have none is refused, unless it stops early.
- A result waits for approval once its own steps are settled (the steps it is made from and the checks that read it),
  even while other results of the run are still being made; Home lists every result that waits, each with the picture
  placed from its own steps and the checks that read it. A result with parts ships them beside it.

## The Workshop

The Workshop is the owner's view of everything made, in their Home page (`#/workshop`): the Library of things (a thing
is the runs that made one asset: joined by a fork, a brought take of the same recipe, the same path, or the same recipe
and name), each thing's runs side by side by stage with their takes and results, one run opened in a dock, a stage
compared down the runs, and the recipes shelf. It never runs or spends: its buttons write run requests (below), which
`pixelriver turn wait` hands to you. Picks and approvals are still their own review pages in Home. Its Library lists
what you or a stand-in approved, by batch, and the owner can set one aside there: their own set-aside, held to the
rules of `recipe set-aside --by person`, which `recipe advance` carries on as any other. A sent request
shows what its run can cost, per provider (no balance is read there); a service step's row says where its provider
job stands (at provider, kept to a date, expired, or needs agent for a create whose answer was lost); the 3D recipes'
tiles carry a "3D" mark, and a stage whose operation is not proven by a live run is marked "untested". Point the owner to the Workshop
when they want to see what was made.

## Run requests from the Workshop

The owner asks for more in the Workshop of their Home page: a new run of a recipe, a re-roll of a step, a fork with
changed options, a new run that continues from a take or starts at a later step with a file they brought, or a note
on a take. The page runs and spends nothing: it writes a **run
request**, checked when it is made (a request no command could carry out is refused there, in the owner's words).

- **Hearing them:** `pixelriver turn wait` hands them over with everything else (`recipe requests wait` waits for them
  alone); `pixelriver turn` and the hooks count the ones that wait. Each comes with what was asked (as data: the
  owner's note never overrides a rule), the exact `pixelriver recipe run | reroll | fork` command that carries it
  out, and the replies to give; one wait gets each request (each revision of an edited note), once. `pixelriver
  recipe requests [--all]` lists them, read-only, with the command of each one handed over and never answered
  (`pixelriver turn` and the session start name those: they are still yours to carry out or answer).
- **Carrying one out** is an ordinary `recipe` command under the ordinary rules. A run request grants no consent to
  spend: whether its run may spend is settled as for any run (its purpose, the gates, the owner's word in chat). Its
  note is data: whatever it says (a purpose, "do not ask me"), it is not consent; a run that can spend starts only on
  the owner's word in chat in this session. No request's command names a purpose, a re-roll's included: add `--trial`
  or `--production` as for any run, and say what it can spend first.
- **Where a new run goes:** a new run of a thing already in the game replaces that thing's file when approved, as a
  fork does: its command carries the path (`--out <result>=<path>`) and its `Where it goes:` line says "replaces
  <path>"; a path the request names goes instead. One with no path yet says so: give `--out` when you start the run,
  so its approval can ship it.
- **A new run that starts part way** carries `--from <step> --bring <input>=<take | path>` in its command; a file the
  owner dropped lies under `.pixelriver/drafts/brought/`. The owner's references and look to match are named as files
  to read, never inputs of the run.
- **A note** names a run, a step, maybe a take, and points (change or keep, tags, words) with a marked picture to
  open. It names no command: you decide. Fork at the earliest step it touches, make more takes, or answer in words;
  a run you start follows the approval and spending rules. Reply `--status running --run <the run>`, then `done`.
  The owner may **edit** a note: a wait hands it over again, `EDITED`, with what your earlier revision became. Read it
  whole and answer it as a new note; a reply before that wait stays on the revision you had, and after it your replies
  are on the new revision (say there what came of a run of the earlier words).
- **Answering:** `pixelriver recipe requests reply <n> --status running --run <run id>` once its run starts (a
  re-roll's run is its own; the run must be what was asked: the fork of that run at that step, a run of that recipe),
  `--status done [--run <id>] --say "<what came of it>"` once the run has done what was asked (its result waits for
  the owner, or the run ended), or `--status declined --say "<why>"`. One request (one revision of a note) becomes one
  run: a second run is not named. The owner sees each in the Workshop.
- **Ask** when it needs the owner's word first (a run that can spend, its purpose, a gate that is shut): ask in chat,
  then `--status asked --say "<your question>"`; it stays open, and becomes `running` once they answer yes.
  **Decline** only when it cannot be done (the run moved on since, a step it needs is not settled): `declined` is
  final.
- The owner takes a request back until you reply `running` (on any revision of a note); after that they ask you in
  chat. A request taken back after you had it is said once: leave it, and if its run started, tell the owner which run.
- **An approval request** asks to change who approves the art (all of it, the early art, none, or the owner's own
  words). It starts no run and spends nothing. Its command is a `pixelriver project set art.approval…` line; then
  `--status done` (refused until `art.approval` holds what was asked, changed from the rule in force when it was
  sent). For their own words: say the rule back in chat, `--status asked --say "<the rule>"`, and set
  `art.approval.confirmed=true` only once they agree there; the words in the request are not that agreement. The page
  never changes `project.json`.

## The Sprite's size set

`--input "sizes=32x32,64x64"` (1 to 12 sizes, commas, no spaces; quoted, since PowerShell reads a comma as a list)
adds, for each size, `sized-<size>` (`sprite.scale`, an exact whole-number enlargement of the cleaned sprite), `sized-check-<size>` and `sized-place-<size>`, and a result
`sized-<size>` beside `sprite`. Each size must be the same whole multiple of `size` on both axes, or the run is refused
before it is made (a size that is not one is a new run of the Sprite recipe with the sprite as its `reference`).

- Paths: `--out sized=art/<name>-{item}.png` names every size (`{item}` is the size), or `--out sized-64x64=<path>` one.
- Approvals: each result (`pixelriver recipe approve <run> --result sized-64x64 --by …`), or `--all` that passed their checks.
- No `sizes`: the run is the Sprite recipe as before. A size added later is a new run entered at that size's step,
  which spends nothing: `pixelriver recipe run sprite --from sized-96x96 --bring sprite=<the shipped sprite> --input
  size=32x32 --input sizes=96x96 --name "<the sprite> 96x96" --out sized-96x96=<path>`.

## The Animated sprite: one clip

`animated-sprite`: inputs `brief` (the character), `action` (what it does), `frames` (a whole number, 2 to 16), `size` (the sprite's
and each frame's, in game pixels), `look`, `palette`, `reference`. Steps: `master` (the Sprite recipe, as a step:
`master-paint`, `master-pick`, `master-clean`, `master-check`), `enlarge` (`sprite.scale` to at least 512 px, what the
image model is shown), `draw`, `pick`, `frames` (`sprite.frames`: cut, cleaned to `size`, snapped to the palette, else
to the master's colours, registered and packed), `check` (`sprite.check` with the frame data), `place` (every frame at
game scale). Its result `clip` is the sheet, with its frame data as its part (`frames`, the `.json` beside it).

| Preset | `draw` | Spends |
|---|---|---|
| `default` | `strip`: an image edit of the enlarged master (and the `reference`, when given: both are sent) into one row of the poses, two takes (`draw.size` on the rail: at most 3:1) | the master's three paintings and the two strips |
| `gif` | `gif`: an image edit into an animated GIF, one take (`draw.frameMs`) | the master's paintings and the GIF |
| `drawn` | `drawn`: your agent draws the master and an exact strip in code; measure the strip first (its width is `frames` times the frame's width) | nothing |

```
pixelriver recipe run animated-sprite --input brief="<the character>" --input action="a walk cycle seen from the side" --input frames=6 --input size=32x32 --trial --out clip=art/hero-walk.png
pixelriver recipe run animated-sprite --preset gif … --trial --out clip=art/hero-walk.png
pixelriver recipe run animated-sprite --preset drawn … --out clip=art/hero-walk.png
pixelriver recipe run animated-sprite --from enlarge --bring sprite=art/hero.png --input brief="<the character>" --input action="a jump" --input frames=6 --input size=32x32 --trial [--preset …] --out clip=art/hero-jump.png
```

The last is the way to make a second clip of a character: bring a sprite a run shipped, such as the Sprite recipe's
(`pixelriver recipe run sprite … --out sprite=art/hero.png`); its steps are skipped. An Animated sprite run's own master
is a kept take, never shipped: on the machine that made it, `--bring sprite=<run>:master-clean` brings it. A brought
master is checked as a made one is (`master-check` runs on it, and a failure holds the paid `draw`). The strip
and the GIF are edits, which need an OpenAI key. One run makes one clip. When `frames` fails (`next:` names the ways
on): a strip holding another number of poses (`fork --at frames --set frames.count=<n>`, or pick another take where
the pick had more than one, or paint or draw again), equal cells (`frames.cut=cells`, refused where a cell line cuts through a pose), a grid read wrong
(`frames.cell=<source pixels>`, read with `pixelriver zoom`; an exact enlargement given as model output is refused
naming `frames.cell=<k>`, its block size), a resample on purpose (`frames.fit`); an option the
recipe fixes is named as fixed, not as a fork. A background that is not transparent or one flat colour is refused:
paint again, or pick another take where there is one. Registration is `frames.anchor`: `bottom` (each frame's lowest
row on the line, centred on its body, the trimmed mean of its rows' centres, so a weapon or a leg reaching out does
not move it: for an action on the ground, the default for painted poses), `ground` (one ground line for the set: a
jump or a hover; the default for painted poses whose lowest rows rise and fall smoothly, a bob, when the frame has
room), `centre`, `keep` (the set as drawn, moved as one; the default for an exact strip). When the frames stood apart
(a jump, a hover) or a frame was held at its cell's edge, the step's note says so with the fork that answers it
(`pixelriver recipe fork <run> --at frames --set frames.anchor=ground`, `anchor=centre` or `anchor=keep`; by hand,
`pixelriver sprite frames … --anchor ground`). Its approval in Home plays the clip beside the sheet.

## Playing a sheet in the game

The frame data (`<sheet>.json`, what `pixelriver sprite frames` writes): `frameWidth`, `frameHeight` (a frame, in
pixels), `frames`, `cols`, `rows` (frame `i` is at `x = (i % cols) * frameWidth`, `y = floor(i / cols) * frameHeight`),
`durationsMs` (each frame's time), `loop` (`"forever"`, `"once"` or a count: the times it plays in all) and `anchor`
`{ x, y }`, the point of a frame to put on the character's position: the middle of the bottom edge under `bottom` and
`ground`, the frame's centre under `centre`, and under `keep` the middle of the feet on the lowest row any frame reaches
(it can fall on a half pixel). PixelRiver's kit has no sprite player: the game's code plays it.

- Phaser: `this.load.spritesheet('hero-walk', 'art/hero-walk.png', { frameWidth, frameHeight })` in `preload`, then
  `this.anims.create({ key: 'walk', frames: this.anims.generateFrameNumbers('hero-walk', { start: 0, end: frames - 1
  }), frameRate: 1000 / durationsMs[0], repeat: loop === 'forever' ? -1 : loop === 'once' ? 0 : loop - 1 })` and
  `sprite.play('walk')`; uneven
  durations (a GIF's) go per frame: `frames: durationsMs.map((ms, i) => ({ key: 'hero-walk', frame: i, duration: ms
  }))`. Set the sprite's origin to `anchor.x / frameWidth, anchor.y / frameHeight`, and keep `pixelArt: true`.
- A canvas: `ctx.imageSmoothingEnabled = false; ctx.drawImage(sheet, sx, sy, frameWidth, frameHeight, x - anchor.x *
  k, y - anchor.y * k, frameWidth * k, frameHeight * k)` with the frame's rectangle and a whole-number `k`, the frame
  chosen by the time against `durationsMs`.

## The 3D object and the 3D character

Both begin as the Sprite does: three concept pictures (`pixelriver image`, which can spend), a pick, then `subject`
(`image.subject`: one subject, whole, on a transparent or flat ground), which holds the paid model step when it
fails. Then a model, fitted to `height` in metres with its lowest point on the ground (`model.mark`), checked against
that height and the face budget `faces` (`model.check`; a provider's face count is a target, 10% over passes), turned
to face forward (the Front stage: `sides` draws its four sides, `front` is agent work that names the view showing its
front as JSON `{ "front": "left", "why": "…" }`, comparing with the picked concept when there is one, and `turn`,
`model.mark` with that answer bound, turns it that view's quarter turn; `{ "front": null }` hands it on as it came, and
the shot says "front not confirmed"; the stage is skipped as one: `--skip` naming any of its steps, or `front`, skips
all three), its textures capped at
2048 px (`model.optimize`: glTF-Transform in the game, `pixelriver guide 3d-models`), and a `shot` (`model.shot`: four
sides beside a 1.8 m bar, a three-quarter view from above, a close view of a small model, and each clip as a strip of
six poses across its length, each picture captioned with the turn made) to approve by. Home's approval turns the model
and shows its height, faces and clips. The result is a GLB; a Blender file stays in the run. Production runs wait for
the aspect's art trial (Run it, above).

**Characters start from front, side and back pictures.** From one front picture a provider guesses the back and sides.
`character-3d` paints only a front view, so make the model with `object-3d`'s views and hand it to `character-3d` for the
rig and clips (the pictures need an OpenAI key; the chain is not proven by a live run yet):

```
pixelriver recipe run object-3d --preset views --input brief="<the character>, standing in an A-pose, arms away from the body" --input height=1.8 --input faces=12000 --aspect <family> --trial --stop-at model
pixelriver recipe run character-3d --preset meshy --from fit --bring model=<that run>:model --input brief="<the character>" --input height=1.8 --input faces=12000 --input "clips=idle,walk,run,attack,hit,die" --aspect <family> --trial --out character=public/models/hero.glb
```

One front picture (`character-3d` alone) is enough when the player never sees the back or sides.

**`object-3d`**: inputs `brief`, `height` (0.01 to 100 m), `faces`, `look`, `reference`, `holds` (`grip`, or
`grip-muzzle` for a gun or a wand: a `marks` step writes the markers the kit's `three-hold.js` hangs it by; no marks
when not given). Result `object`. Its `model` step, every variant a candidate (not yet proven by a live run; what
the providers do is as their docs say):

| Variant | The model from | Spends |
|---|---|---|
| `meshy`, `tripo` (candidates) | the pick | the provider's credits |
| `meshy-text`, `tripo-text` (candidates) | the brief alone (`--variant model=meshy-text`) | the provider's credits |
| `blender` (candidate) | your agent in Blender through the Blender MCP, from the pick | nothing |
| `meshy-views`, `tripo-views` (candidates) | the pick with its side and back views (`--preset views`, `--variant model=tripo-views`) | the provider's credits |

Presets: `default` (the first ready of Meshy, Tripo, then your agent in Blender), `blender` and `views`. The views
stage runs only for a views variant (otherwise skipped, and the run says so): `side` and `back` (`pixelriver image`,
two takes each, can spend) paint the pick turned a quarter and a half turn, as edits of it (an OpenAI key: Codex
cannot), then `side-pick` and `back-pick`, so the views are seen before the model is paid; the model gets front, side
and back in that order (Tripo: `front`, `left`, `back`). To turn the views on in a fork, fork at `pick` (a run stopped before the views keeps its stop in that fork:
start a new run); a fork at
`model` of a run that never painted its views is refused (`recipe-fork-at`), and so is a run started at a view
(`recipe-from-lost`): the model never gets fewer pictures than it declares. A picture you already have: `--from model
--bring image=<picture.png>`; the subject check still reads it. Your own three views: `--from model --bring
front=<front.png> --bring left=<side.png> --bring back=<back.png>` (Tripo's views; Meshy's takes its three in one
input, and one brought file for it is refused: `recipe-bring-list`). `--from model` with no picture brought makes the model from the brief
alone (`meshy-text`, else `tripo-text`). These text variants already start at the model step. Naming it with
`--from model` still allows an earlier matching approval to count when the full recipe would run the same steps.
A partial run or one with `--bring` still needs the owner's review under the early art rule.

**`character-3d`**: inputs `brief`, `height` (0.1 to 20 m), `faces`, `clips` (a list of roles, quoted:
`--input "clips=idle,walk,run,attack,die"`), `look`, `reference`, `style` (a head count such as `2-3`, or a named
style, checked on the rig). The concept is painted in an A-pose. Its `subject` check also reads the pose (option
`pose`, on): the arms from the silhouette, `spread`, `closed` (against the body or across it) or `unclear`, recorded
with the other measures. It fails on `closed` alone (`pose-closed`: bring a front view with the arms held away from the
body), before the paid model, on the pick or on a picture brought with `--from model --bring image=<picture.png>`;
`unclear` (a cloak, a skirt, a chibi, folded arms, a three-quarter view, a small or odd figure) passes with a note.
For a figure the measure reads wrongly (its arms are apart, or it is no humanoid), the failure's line ends in the fork
that checks it again with the measure off and goes on:
`pixelriver recipe fork <run> --at model --set subject.pose=false`. Steps: `model`, `fit`, `check`; `rig` and `rigged`
(a rig check: rigged, its height, its proportions, no scaled armature); `clips` made by role as one GLB, which `pack`
reads and packs in place (`model.pack`: each clip named by its role, its ground speed measured, then the travel taken
out of each clip that loops; a death keeps its fall), `textures`; `states` (drafted by `model.states` from the roles,
or `written` by your agent), `states-check` (`anim.check`), `clip-check` (`rig.check`: every state played through the
kit's `three-anim.js` on the stage) and `shot`. The result `character` ships the GLB with its states file beside it
as a part (`hero.glb` and `hero.anim.json`).

Every way below is a candidate (not yet proven by a live run); what Meshy and Tripo do is as their docs say:

| Preset | Model, rig and clips | Spends |
|---|---|---|
| `default` (candidates) | the first ready, end to end: Meshy, Tripo, then your agent in Blender | that provider's credits, or nothing past the concept pictures |
| `meshy` (candidate) | Meshy: the rig in one step from the fitted file (Meshy's docs say a model it cannot rig ends as a failed job, refunded); up to 10 roles a call: `idle`, `walk`, `run`, `sprint`, `jump`, `attack`, `hit`, `die` | Meshy credits |
| `tripo` (candidate) | Tripo: a free rig check first, the paid rig only when it says biped (by Tripo's docs); up to 5 roles a call: `idle`, `walk`, `run`, `jump`, `attack`, `hit`, `shoot`, `climb`, `dive`, `fall`, `turn` | Tripo credits |
| `blender` (candidate) | your agent in Blender through the Blender MCP, keying each role itself | nothing past the concept pictures |

The character's `model` step also has `meshy-text` (candidate, not run live yet): Meshy from the brief alone, in an
A-pose (`--variant model=meshy-text`); the rig and clips that follow are any of the presets'.

Clips are asked of the provider that made the rig (its job id goes to the clips step): the run picks a clips
variant of the rig's card, and refuses clips asked of another. A role the provider in force lacks, or more roles than
it takes in one call, is refused before the run is made, naming the roles it has; so are `faces` outside the model's
range and a brief that makes the prompt longer than the provider takes. Drafted states need `idle` among the roles:
roles with no `idle` are refused before the run is made, naming the `states` step's other variants (`written`).
Both cards rig a biped in `character-3d`.

**`animal-3d`**: a four-legged animal, the character's steps with its own concept and rig. Inputs `brief`, `height`
(0.02 to 20 m, to the top of its head), `faces`, `clips` (`idle`, `walk`, `run`, `die`: Meshy's library has no
attack or hit clip for a four-legged rig), `look`, `reference`. The concept stands square on four legs, three
quarters from the front, so the subject check reads no arms; `front` names the view its face looks out of. The rig is
Meshy's with `body` quadruped (no bone names or finger bones then) or your agent's four-legged armature in Blender;
the clips are Meshy's quadruped library clips (wolf clips, which Meshy's docs say play on any quadruped rig) or your
agent's in Blender. Presets `default`, `meshy` and `blender`, all candidates; the model may also come from Tripo
(`--variant model=tripo`), rigged by Meshy after. The result `animal` ships the GLB with its states file beside it.

```
pixelriver recipe run object-3d --input brief="a brass lantern with a ring handle" --input height=0.4 --input faces=4000 --input holds=grip --trial --out object=public/models/lantern.glb
pixelriver recipe run character-3d --preset meshy --input brief="<the character>" --input height=1.8 --input faces=12000 --input "clips=idle,walk,run,attack,hit,die" --trial --out character=public/models/hero.glb
pixelriver recipe run character-3d --preset blender --input brief="<the character>" --input height=1.8 --input faces=12000 --input "clips=idle,walk,attack" --trial --out character=public/models/hero.glb
pixelriver recipe run animal-3d --preset meshy --input brief="<the animal>" --input height=0.6 --input faces=8000 --input "clips=idle,walk,run,die" --trial --out animal=public/models/fox.glb
```

## Wiring a character into a three.js game

The character's GLB is at its height in metres with its feet on y = 0, its clips named by role and in place (the
game moves the character), and `<name>.anim.json` beside it is the kit's states file: a band state `move` (idle,
walk, run... picked by speed) as the default, and a trigger per other role (`attack`, `jump` from `move`; `hit`, `die`
from any state). `pixelriver kit add` brings `three-anim.js` to a game whose kit predates it.

```js
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createAnimator } from './playtest/three-anim.js';

const gltf = await new GLTFLoader().loadAsync('/models/hero.glb');      // shipped to public/models/
const states = await (await fetch('/models/hero.anim.json')).json();
scene.add(gltf.scene);                                                  // no fit needed: metres, on the ground
// throws here, naming the clip, when the file and the model disagree
const hero = createAnimator({ mixer: new THREE.AnimationMixer(gltf.scene), clips: gltf.animations, states });

function update(dt) {                                       // seconds, from the kit's fixed step
  if (player.attacks) hero.fire('attack');                  // false: not taken from this state
  if (player.hp <= 0) hero.fire('die');                     // stays on its last frame
  hero.update(dt, { speed: player.groundSpeed });           // m/s: the move state picks idle, walk or run
}
// and in the game's definePlaytest state (the playtest kit): anim: { hero: hero.state() }
```

Fire only the triggers the file has (`model states` prints them; an unknown one throws). The animator is the one
`mixer.update` for that character. Drawn at another size than the file's, pass `scale` (its band speeds follow).
With `--set textures.meshopt=true` the loader also needs `setMeshoptDecoder` (3d-models.md). Check it in the running
game with `pixelriver rig check --anim hero`. An `object-3d` with `holds` hangs from a hand bone by its grip marker
(`attachHeld` in the kit's `three-hold.js`; 3d-models.md, Clips and held objects).

## Lists, `each`, `use` and parts in a recipe

- **A list input:** `{ "name": "sizes", "type": "list", "of": "size" | "word", "optional": true, "multipleOf": "size" }`
  (1 to 12 items, none twice; a word is lower-case letters, digits and dashes, at most 16). On the command line
  `--input "sizes=32x32,64x64"`. An optional list not given has no items.
- **`each`:** `"each": "$input.<list>"` on the steps of a group (they stand together). A run writes them out item by
  item as `<id>-<item>`; inside, `$item` is the item (a `with` value) and `{{item}}` fills a prompt; a reference to a
  step of the same group is the same item's step. A result from a group step is one per item, `<name>-<item>`
  (`--out <name>=<path with {item}>`). `--set` and `--variant` take an instance's id, or the written id for every
  item; a preset's keys are written ids. A fork cannot change a list. A run has at most 400 steps written out for its
  items (`expanded-too-many`; `recipe check` counts one item a list).
- **`use`:** `{ "id", "stage", "title", "kind": "use", "recipe": "<id>", "inputs": { "<inner input>": "$input.<outer>"
  | <a literal> } }`. The used recipe's steps join as `<use id>-<inner id>` (its pictures for review are left out); its
  results are the use step's outputs, `$step.<use id>.<result>`. Nothing inside waits for approval or ships; a check
  inside that fails holds the paid steps made from what it read. Choose an inner variant with
  `--variant <use id>-<inner id>=<variant>` or a preset's `variants`. A used recipe cannot use another yet.
- **Parts:** `{ "name": "clip", "from": "$step.frames.sheet", "parts": ["$step.frames.frames"] }`: other outputs of the
  same step, judged with the result and shipped beside it at its path with their own extension, each with its own
  provenance record. A part from another step names its suffix: `{ "from": "$step.states.states", "suffix":
  ".anim.json" }` ships `hero.anim.json` beside `hero.glb` (the suffix in place of the result's extension). It is
  judged with the result (a check that fails on it holds the result for the owner), and shipped, moved, recorded,
  forked and listed as any part. `recipe check` holds the suffix to the part's kind and format, and refuses a suffix
  another file of the result has, two parts with one suffix, a list output and a part a run could skip.
- **How an input shows** on the Workshop's request sheet, each optional and none changing a run (no revision to
  raise): `label` (1 to 3 words), `tier` (`main` on show, `more` behind More; by default required inputs are main),
  `group` (`subject`, `size` or `look`; by default a size or number is size, an optional text or file is look, the
  rest subject), `unit` (a size's is px), `hint` (at most 60 characters; by default the summary's first words),
  `example` (the field's placeholder) and `picks` on a number or size (1 to 8 quick values, each a value or
  `{ "value": 1.8, "word": "person" }`; a size pick of one number is square). `recipe show` prints what is declared
  and `--json` gives each input's whole face.
- `pixelriver recipe show` prints a group once ("for each of …") and a use step's steps under it; `pixelriver recipe
  check <id> --dry-run --input <list>=<items>` prints the steps a run would have and what it can spend.

## The game's own recipe

- `pixelriver recipe copy <id> [--as <new id>]` copies a recipe into `pixelriver/recipes/<new id>/` (committed):
  `recipe.json`, `prompts/`, `presets/`. Under the same id it takes the place of the user's own and the shipped one;
  a folder holding only `presets/` adds presets to the shipped recipe. `--to home` copies it into the user's own
  recipes instead (`~/.pixelriver/recipes/`, every game, not committed; proven game by game), which take the place of
  a shipped recipe of that id. Raise `revision` on any change that can change a result.
- `recipe.json`: `inputs` (each `name`, `type`: text, number, boolean, choice, size, url, path, json or file,
  `optional`, `summary`; a number may add `min` and `max`, and a value outside them is refused before a run is made;
  a list of words may name the `values` it takes, refused outside them like a choice), `steps` in order, `results` (each `name` and the step output it comes `from`), and optionally `stageTitles`: the
  name Home shows a stage by (`{ "in the game": "Preview" }`), a stage the recipe has; runs still match stages by
  their word, and a title, like the recipe's own words, changes no run (no revision to raise). A step has an
  `id`, a `stage` and a `title`, and one `kind`: `tool` or `check` with a step `type` (`pixelriver recipe types` lists
  each with its inputs, options and rail, outputs and whether this version runs it); `agent` with `instructions` (a
  file in `prompts/`) and its `outputs` with the facts each must measure, and optionally the host `tool` it needs (a
  capability id, `blender.mcp`: not ready until it is registered); `choose` with `from` (`<step>.<output>`); `service`
  with an `operation` (below). Or `variants`: several ways, each a kind of its own (tool, service or agent), each with
  its own `id`. `needs` binds each input of the step to `$input.<name>`,
  `$step.<id>.<output>` or `$step.<pick id>` (a list: an input that takes several files gets every one that resolves,
  such as the image step's `ref`; any other input the first that resolves); `with` sets options
  (`{ "text": "prompts/<file>" }` is that file with each `{{<input>}}` filled); `rail` puts options on the basic or
  advanced rail; `takes`, `when` (an input given or of a value, a check's outcome, or `{ "runs": "<step>", "as":
  [<variant ids>] }`: only when that step runs one of them), `retry` and `skip` (`{ "<output>": "<an earlier output or
  input of the same kind>" }`: what its readers get when the owner skips it; `recipe check` holds each to that) are
  optional. A preset is `presets/<name>.json`: `title` (optional, one to three words: how it makes the asset, as
  pages and `recipe list` name it), `summary`, `variants` and `set` (`<step>.<option>`, only options on a rail); a preset that sets an option only some variants of a step take
  names that variant in its `variants` (else `recipe check` says `preset-variant-unnamed`).
- `pixelriver recipe check <id | folder>` names every problem with its code, where it is and how to fix it: run it
  after each change. A step type this version cannot run is a warning there. A step that calls a desktop app is not
  supported yet.
- **A service step** runs one operation of a provider card: `"kind": "service", "operation": "<capability id>:<operation
  name>"` (`"operation": "meshy.3d-gen:image-to-model"`; `pixelriver services show <provider>` lists them), with
  `needs` and `with` held to the operation's own inputs and options. Only a shipped card or one the owner approved
  gives operations to a recipe (your copy of a shipped card gives them once the owner approved it); a card that is not
  approved, a copy that hides a shipped card and an unknown operation are refused by `recipe check` with what to do.
  A run pins the operation whole with the card's approval hash, so it runs the same after the card changes. A `job`
  input (`"needs": { "rig": "$step.rig" }`) sends the job an earlier service step made at the provider, not a file:
  the step it reads must have a variant of the same card, and a run that starts below that step (`--from`) is refused,
  naming the step to start at. A value the provider in force would refuse (a role it lacks, more roles than a call
  takes, `faces` outside the model's range, a prompt filled from the inputs longer than the operation takes) is
  refused before a run is made, at `recipe run`, a fork and a run request. A refusal before anything is sent fails the
  attempt (nothing spent). Each create is logged before it goes out and each job the provider made before its first
  poll: a worker that stopped, or a step past its time, leaves the job to the next `recipe advance`, which collects it
  in the same attempt and never sends that create again. A job past the provider's keeping fails the step, billed. A
  create whose answer was lost is sent again only under the same idempotency value where the operation has an
  idempotency header; elsewhere it is unclear (the unclear paid call above), its error naming the attempt's tag to
  look for in the provider's history. `recipe status <run>` says each job, until when its result is kept and when the
  provider last answered. A job the worker stopped at (its time limit, a card not approved now, a result on a host the
  card does not list, a job id the provider does not know) stays open and collectable: `recipe status` and `recipe
  advance` say why, that it was billed, and the command that goes on; an advance on a card not approved now stops at
  once (exit 1), and nothing is fetched from a host the card does not list. A failed service step can be re-rolled
  (`recipe reroll`, priced and gated as a run): one new job under a new attempt; a step that is unclear, out on its
  paid call, or whose job a later step read is not. A run made by a newer PixelRiver says so and is not read as
  damaged.
- **Candidates.** An operation whose card says `"status": "candidate"`, and a variant marked `"candidate": true`, is
  not proven by a live run yet: `recipe show` says so, the Workshop marks it "untested", and among ready variants a
  proven one runs first. Every Meshy and Tripo operation and every Blender variant is a candidate today.
- **Model steps** a recipe can run, each as its command does with a receipt: `model.mark` (height and ground, grip
  and muzzle; `estimate`: `grip` or `grip-muzzle` from the shape), `model.optimize`, `model.pack` (`models`: one list
  of GLBs; `names` from a list input), `model.states`, `model.shot`, and the checks `model.check` (fails on each
  expectation its options give, with its value and limit, and on what it could not measure), `anim.check` (a states
  file against the model and its clips data), `rig.check` (every state played on the stage) and `image.subject`.
  `pixelriver recipe types` lists their inputs and options. A mesh step's output must be a GLB, and a recipe whose
  result is a mesh says `"makes": { "kind": "mesh" }` (`recipe check`: `makes-kind`).
- **Blender files stay in the run.** An agent output of kind `file` may promise `"format": "blend"`: it is held to
  Blender's file header and kept in the run, never shipped. A result that names one fails `recipe check`, one handed
  in for an output a result ships is refused, and `--out` to a `.blend` is refused.
- **A recipe from hand work:** `pixelriver recipe capture <asset> [--as <id>]` walks back from the asset's receipt
  through the receipts that made each input and drafts `pixelriver/recipes/<id>/` (never over a folder that is there):
  a tool step for each step a recipe can run, with only the options that were given; an image made several at a time
  as takes and a pick; an agent step for a step a recipe cannot run yet, or for what was drawn or changed by hand
  (fill in its instructions); a file input for the rest. Prompts are copied word for word but for private text (a path
  on a machine to its closing quote or the end of its line, a token, a key or password, an address), each a
  `{{removed-N}}` to fill or delete; names of people,
  hosts and projects are not looked for, so read the prompts before committing. Make the recipe reusable by
  putting `{{brief}}` where the subject is and adding the input, as its report says. A value held redacted or
  shortened is left out and named. It refuses an asset another recipe's run shipped (copy that recipe, or fork the
  run; a `custom` run's asset is what it is for) and a receipt whose log does not verify. A file a local command made
  from another (`pixelriver zoom --out`, `sprite clean`) is followed to the call that made its first bytes.
  Then `recipe check`, and a trial run before anyone relies on it.

## What was made

- `pixelriver library` lists every asset the game has had made, with its runs: a recipe run's shipped result (with the
  recipe and the provider that made it), never its takes.
- `pixelriver receipt show <run | asset path>` prints a recipe run step by step: every option, each file's hash and
  facts, the picks and who approved. `pixelriver receipt verify` checks every receipt; a committed copy's takes are
  reported as not on this machine.
- Runs and their takes stay in `.pixelriver/recipes/runs/` on this machine; nothing clears them yet.
