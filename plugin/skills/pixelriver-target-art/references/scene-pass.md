# Scoped expert passes: the interview's experts for one part of the game

The new-game interview calls its experts once, for the whole game. A scoped pass calls the same experts for one
part, at any point in the build: a new level or area, a feature or mechanic, an asset family, a character, a boss, a
UI screen or an effect. The commands carry it; this page is the why and the order.

## Contents

1. When to open one
2. The pass, step by step
3. The scoped interview
4. Targets with regions
5. The asset plan
6. Framing and staging
7. Reviews, the stop rule and closing
8. How it fits a milestone
9. Budget mode

## 1. When to open one

Open a pass when the build first needs a part the game-wide pass did not cover in depth: the user asks for a new
level, area, boss, screen, effect or feature (`pixelriver wiki request` and the prompt hook point at it), a place lead
is locked that no scene covers (`pixelriver status --full` names it under "look pass owed"), or a milestone builds a section
whose lead has only a few game-wide targets. One part, one scene: its record is the scene in
`pixelriver/targets/scenes.json` (the same store scene reviews use), never a second list.

## 2. The pass, step by step

| Step | Command | What it settles |
|---|---|---|
| Open | `pixelriver scene open <slug> --kind <kind> --title "<name>" --milestone M<n>` | the record, one plan task, the experts by kind, the questions |
| Interview | `pixelriver scene scope <slug>`, then `pixelriver scene note <slug> --q <n> "<answer>"` | shot, scope, light, what stays, aim, stop rule, budgets |
| Lead | adopt a locked lead (`--from-state <state>`) or narrow look-review rounds, then `pixelriver targets lock` | the image the pass is judged against |
| Regions | `pixelriver scene regions <slug> --add <name>=x,y,w,h --px` | the parts that matter, named once |
| Targets | `pixelriver targets add --scene <slug> <targets.json>` | GT-<slug>-NN, each with a region, linked to the plan task |
| Assets | `pixelriver scene assets <slug> --add "<need>" --source … --why "…"` | where each part comes from, before building |
| Framing | `pixelriver scene set <slug> --script <file> --shot <name>` | the capture that is scored |
| Rounds | a scene round from its packet (`pixelriver scene packet <slug>`, then `pixelriver scene record <slug> <packet folder>`): its reviewers score the pass's own targets; or a target check (`pixelriver targets packet --scene`) | the scores and the gaps |
| Close | `pixelriver scene close <slug>` | refused until met, or until the user's call is recorded |

`pixelriver scene show <slug>` derives the stage from these facts every time and prints the one next command. Follow it.

## 3. The scoped interview

Each kind has its own 4-7 questions (an area or level: which shot the lead sets, what is in scope, palette and
light, what stays, the aim, the stop rule, budgets). `pixelriver scene scope` prefills each from what the game already
says: the lead and its caption in `art/direction.md`, wiki lines that name the part, Game Targets that cite it, the
aim, stop rules in scenes.json and the owner's words in brief.md, project.json's budget, control and orientation.

The project's control decides what to ask: `close` asks the user every question (the prefill is your proposal);
`normal` asks only what the facts do not answer and records the rest as your assumptions while you keep building;
`hands-off` asks nothing. Record the user's words with `--by user`; your own answers are marked assumptions in
the scene's "Scene: <Title>" block in `pixelriver/sources/brief.md`, where the user can see and change them.

## 4. Targets with regions

A scene's own targets go deeper than the game-wide list: one checkable statement per part, importance 1-3, a
`subject` naming the scene and a `region` naming one of its regions (`frame` for the whole frame). Name the regions on the lead first, then
add the targets: ids `GT-<slug>-NN` are given, and each target is linked to the pass's plan task. A region named only
in a statement's text gets a hint: move it into the field. The source is the scene's lead; a target that states a px
size, share, grid or hex colour measures it there and says so, `"source": {"kind": "image", "ref": "measured: the
falls 40% of the frame width"}` (the lead is filled in), or `pixelriver targets add` warns that it is not measured. Then each `pixelriver scene regions` run prints every region's
closeness beside the targets it carries, so a round's numbers point at targets.

## 5. The asset plan

Before building, record where each part comes from: `reuse:` an asset, kit or service that already made its kind
(the cheapest and most consistent), `method:` one credible method, or `bakeoff` when 2-3 credible methods differ
([matching-the-look.md](matching-the-look.md)); a bake-off entry prints the `pixelriver bakeoff new` that opens it. `--for`
names the regions or targets an entry serves; the plan flags every target no entry covers.

## 6. Framing and staging

The scored framing is a playtest script whose first screenshot matches the lead. When the lead shows a cast (the
player mid-action, an enemy on a platform), stage it declaratively with a `{"stage": {...}}` step: the game's
`definePlaytest({ stage })` hook places the player, poses, stages enemies by id and holds the camera
(pixelriver-build references/playtest-kit.md, staging a framing). Run `pixelriver kit add` first: a kit copy older than
`stage()` refuses the key and the game throws while it loads (`pixelriver scene show` says so when it finds one, and `pixelriver playtest script`, `pixelriver scenario run`, `pixelriver scene packet` and `scene variants` refuse a staging step on it before any browser starts). A lead that composites parts the level spreads out is
scored at one real place in the level; record which one in the interview's shot answer.

## 7. Reviews, the stop rule and closing

Review rounds and gap waves run as in [scene-review.md](scene-review.md), with the lens set the kind needs (every lens
for a level or area; fewer for a character, family, screen, effect or feature). A feature, effect, boss or screen
also gets a scoped critic round on its dimensions (`/pixelriver:critic-round` with `"scope"`). The pass is met when all its
targets are scored and together meet the aim (game-targets.md §1, the default too; one with only `decision` targets is
judged on those), when its stop rule is met (the
user's, recorded with `pixelriver scene set <slug> --stop-gain <n> --why "<their words>"`), or on a recorded call. Then
`pixelriver scene close` and tick its plan task. Met by its stop rule alone, tell the user and ask whether to move on (hands-off: decide and say
why), then close it on the answer: `pixelriver scene close <slug> --why "<their answer>" --by user`. A pass reopened
with `pixelriver scene open` starts over: the call that closed it no longer counts, and its stop rule counts only the rounds
recorded after the reopen (so does a first open of a scene that already had rounds).

## 8. How it fits a milestone

The pass is linked to the milestone that builds its part, and its plan task sits there. Graybox and mechanics of the
part go ahead while the interview, lead, targets and asset plan are settled; its art waits for its lead, the same rule
as the game-wide core loop. `pixelriver milestone close` warns while a pass linked to it is still open: close it, or say in
the close why it stays a known gap.

## 9. Budget mode

Under a time budget: adopt an existing lead (no image rounds), write importance 2-3 targets only, run one review
round at the milestone's end with the lens groups the top targets touch, and record what remains as a known gap.
