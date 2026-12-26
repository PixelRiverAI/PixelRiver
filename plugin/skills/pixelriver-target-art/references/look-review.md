# The look review (a round in the game's Home page, for any content)

`pixelriver targets review` adds a round of items to the game's look review and prints the link line to it in the
game's Home page (`#/review/target-images`): one item on the stage, the strip of them all by round, the notes beside
it. The owner marks each item as they would a playtest frame. **Send round** saves the version to use.
See [game-targets.md](game-targets.md) for the summary, lock and Game Targets.

## Starting a round

- Target frames: first check each frame's scale against its prompt (target-art SKILL.md, scale drift) and its
  style's tells ([style-recipes.md](style-recipes.md) item 3), so the user marks frames that already passed both.
  Compare sizes by number, never by eye: `pixelriver pixel stats <frame.png> --item hero=<x,y,w,h>` prints the hero's
  (or a tile's, a HUD element's) width and height in art pixels and as a share of the frame's height and width;
  measure the same element in the target and quote both shares ("the hero 15.6% of the frame's height against 21%").
  The rect is in the measured image's pixels (the first line's "measured at WxH" when it was resampled to its art
  grid): divide the picture's coordinates by the grid's scale, or give `--height <its own rows>` to read them as
  they are; the share is the same.
- `pixelriver targets review <file|state=file>… --scope "<text>"`. A file's state is its name without its trailing numbers
  (`core-gameplay-2.png` and `--n` takes like `core-gameplay-1-2.png` are core-gameplay); `<state>=<file>` names it.
  `--title <state>="Gameplay: locked horns"` (repeatable) gives the strip and the hand-over a title that says what the
  image shows. Up to 60 images a round,
  200 a review. The scope line names what is being reviewed: "The whole game's look", "Character: the hero",
  "Level: the docks", "UI: the HUD".
- It prints `round <r> added: <n> items · review target-images`, then `sheet: <file>` (a numbered sheet of the
  round's PNG pictures, each under its item number: attach it where your host shows images, so the user can also
  answer in chat by number), then the link line and `next: pixelriver turn wait`.
- A later round adds its items to the same review, numbered on the strip; earlier rounds stay there with their notes
  and your answers. While the user's Home tab is open, the new round appears in it and the link is the plain
  address; nothing is opened or closed. With no tab open, Home starts and opens in the default browser
  (`--no-browser`: open the printed link in your host's own browser pane).
- Then run `pixelriver turn wait` (or `pixelriver targets wait`; in Claude Code in the background: it returns when
  the user sends the round) and keep the conversation going. A host without background commands runs
  `pixelriver targets wait --timeout 8m` again while the round is pending (exit 1, state `pending`).
- If the user answers in chat instead, stop the background `wait` and act on the chat answer; if they later send the
  round too, that is a newer answer: ask which one stands.
- **Telling the user:** the numbered sheet first (attach it with your host's file tool where it has one), a line per
  picture by its number, then "Answer here, or open the review to mark them up", then **the link, alone on the last
  line of your message, in bold, nothing after it**: `**[Your turn: mark 5 target images](<url>)**`, as the command
  printed it. A link buried mid-message gets missed. Keep working while the round is
  pending (a new game's build itself starts after the lock, unless they ordered it), but the message that ends your turn while the round is still unsent ends with the same link line again:
  keep the line from the review's output. The link is never stored (`targets show` prints none), so when you no
  longer have it (after a compaction, in a new session) and the round is still unsent, run `pixelriver targets review` with
  no files (or `pixelriver turn`): it prints the link line again without adding a round.
- An unattended run (`PIXELRIVER_UNATTENDED=1`, `CI=true`) is refused (`targets-unattended`): delegated judging instead
  ([target-frame-judging.md](target-frame-judging.md)).

## Any content: models, animations, audio, video, fonts, text, palettes

The same review takes any content, with the same strip, check or X, notes with marks, Send round and hand-over;
only the stage view differs. Mix kinds in one round when they belong together (the hero's sprite sheet, its model and
its footstep sounds).

| Kind | Files | The stage | A note is anchored at |
|---|---|---|---|
| image | .png .jpg .jpeg .webp .svg | the image, fitted (pixel-crisp when small) | the image |
| animation | .gif; a PNG sheet with `--sheet <file>=<cols>x<rows>[@<fps>]` or `--sheet <file>=<atlas.json>` (Aseprite, TexturePacker; tags become clips); a numbered frame folder with `--frames <folder>[@<fps>]` | play, pause, step a frame, fps, loop, clips, zoom on a checkerboard | the frame (and clip) |
| model | .glb, a self-contained .gltf | orbit and zoom, turntable, lighting presets, wireframe, its animation clips; triangle count | the view (and clip, time) |
| audio | .wav .mp3 .ogg .m4a .flac | a waveform with play, playhead, loop, peak; drag to select a range | the time range |
| video | .webm .mp4 (cutscenes, VFX and UI motion captures) | play, pause, step, loop | the time |
| font | .ttf .otf .woff .woff2 | a sample sheet: letters, digits, sizes, the game's own strings | the sheet |
| text | .md .txt (dialogue, lore, item text, store copy) | the text with line numbers; select lines | the line range |
| palette | .gpl .hex .pal, a JSON colour list | swatches with hex values | the swatches |

Every note's snapshot is a PNG of what the stage shows (the frame, the view, the waveform with the range shaded, the
text), so marks mean the same everywhere. The hand-over names each item's kind and each note's anchor
(`Model 5 …` then `note 2.1 view yaw 30° pitch 15°, clip "walk" at 0:01.2 (like) [keep box at …]: …`;
`Audio 6 (0:04.2) …` then `note 3.1 0:01.0-0:01.8 …`; `note 4.1 at frame 7/12 of clip "run"`; `note 5.1 lines 12-14`).

Limits: 20 MB a file (models and videos 50 MB), 240 frames in a frame folder, 1024 frames in a sheet, 60 items a
round, 200 a review; a long text shows its first 5000 lines. Refusals name the problem: `targets-not-reviewable`
(another kind), `targets-too-large`, `targets-bad-file` (unreadable or malformed), `targets-gltf-external` (a
.gltf with outside buffers: export a .glb), `targets-sheet` and `targets-frames` (a bad `--sheet` or `--frames`).

**When to offer an asset review** (by `control`, game-targets.md §1): when a major asset is first made (the hero's
model or sprite set, a boss, the main theme, the title screen, the HUD font), under `close` ask before going on
with what depends on it; under `normal` offer it in one line and keep building; under `hands-off` don't (the
critic rounds and bake-offs judge it). The user can ask for one any time ("let me look at the hero model").
`--scope "Asset: the hero model"`. A bake-off picks among candidates (pixelriver-services bakeoffs.md); an asset review
gives notes on the one you made.

**Where the results go:** act on the notes like any round (answer in the threads, a round summary). Record the outcome
on the asset's page (`assets/<family>.md` `## Review`: the date, the round, the checks and X's, what you changed);
a note that sets a new bar for that asset becomes game targets in its area, or supersedes earlier ones
(`pixelriver targets add`, `set --state superseded`). To keep a reviewed asset as a reference target, lock it with
`pixelriver targets lock --subject <slug> <files…>`.

## What the user does there

- **One image on the stage at a time**, with a strip of every image (its round, its check or X, its note count).
  The arrow keys and the strip move between images. Side by side and Flip compare it with another image, or with
  the locked look once there is one. In Flip, the reference is read-only. Click it or press Space to return
  to the image being reviewed before marking or adding a note. Hold `Z` to magnify.
- Choose **Almost perfect** (`C`), **Not this** (`X`) or leave an image unmarked for “in between”.
  With **Not this**, the owner can still keep the palette, layout, camera, characters, HUD, lighting or mood.
- **Notes.** The Note tool snapshots the item. Each note holds up to 30 points with words, a box, pen or
  pin (red for change, green for keep) and tags (Like, Dislike, Idea). An item can have many notes.
- **Send round** saves a copy and returns to Home. “Round 2 sent” confirms the save. The owner can
  reopen the review, edit or delete notes and change marks. **Send changes** shares the edits.
  Earlier sent copies stay on disk.
- The first card shows the summary for the latest round you have answered. Replies stay in each note’s thread.
- After a lock the review is read-only and says which image is the look.

## Acting on the hand-over

Use one wait at a time for this review. Keep the result. `pixelriver targets wait --json` returns
feedback directly. For a `mark` answer from `pixelriver turn wait --json`, read `result`. A second
wait can collect a different answer. If you lost the result, confirm the decision in chat.
`targets show` shows current marks. `play notes` can include drafts.

- **Sent.** The oldest pending round comes first. Several sends can arrive together. Read the round
  comments in order. Use the latest sent marks and keep choices. Update notes by number, retain
  unchanged notes and remove those in `deleted`. Earlier items can change too. Read `other` for
  notes without an item. Open `images[].file` and the returned `marked` paths to see the sent version.
- **More.** When `more` is true, run `pixelriver play wait --session <id> --json` for that session
  before deciding. If `superseded` is true, the owner sent this round again. Collect the correction
  before replying. Resolve conflicts in chat.
- **Older sends.** For `targets-send-legacy` ask the owner to check the review, repeat any round
  comment they want to keep and decide whether to **Replace and send**. If locked or ended, keep
  the files and ask again on a new review. If verification fails, preserve the files for recovery.
- **Ended.** Use `pixelriver play stop --session <id>` only at the owner's request after explaining
  that ending a review can release unsent notes and marks. Never end it to get an answer. For
  `sent` with `closed: true` or `ended`, confirm the decision in chat before using it. A timeout leaves
  the review open.
- **Reply** to a current delivered note with `pixelriver play reply <n> --session <id> --status working --say "<plan>"`.
  For `note <n>.<k>` use `--item <k>`. If unavailable, use the summary or chat. Ask questions in chat too.
- **Summarize** each sent round in an open review with its latest `replyTo`
  ([game-targets.md](game-targets.md) section 3).
  Apply confirmed choices to `art/direction.md` and prompts. A review grants no spending permission.
- **Reference changes.** A confirmed choice that changes what the reference game sets (camera,
  scroll direction, layout or where targets sit, a scoring or fail rule; "wrong camera", "change this" on the layout,
  "but keep its camera" from another image) is a departure the user approved. Record it on `design/concept.md`
  `## References and inspirations` next to the `Keep:` list, citing the round on `art/targets/rounds.md`, then in
  `art/direction.md` and the prompts (prompts.md: the spec block carries only departures approved there).
- **A checked image with change marks:** its variation, made with `pixelriver image --ref <image>` plus the marks and note,
  goes into the next round.
