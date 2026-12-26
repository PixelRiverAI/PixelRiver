# Changelog

Notable changes to PixelRiver, newest first. Versions follow the `version` in the plugin manifests; hosts cache a
plugin by its version, so every release bumps it.

## 0.15.0

### Before you update

- **PixelRiver needs Claude Code 2.1.139 or newer.** It starts its hooks without a shell now, and an older Claude Code runs none of them. Update with `claude update`.
- **Codex asks you to trust PixelRiver's hooks once more.** They have a file of their own now. After the update open `/hooks` and trust the ten PixelRiver entries: until then none of them runs.
- **Games you already have** keep their own starter code and play as before. The new toolkit is for new games.

### From an idea to a first build

- **Your agent writes every interview question,** the first ones too. No idea yet? **Help me find an idea** asks what you enjoy and turns your answers into three games to pick from. Its next questions, the gameplay text and the pictures it suggests follow the game you chose.
- **An order starts the build at once.** Say "make me a game about moths": your agent tells you how it read the idea and builds, while target images come to you for marks. A vague idea still gets the interview.
- **One press approves the design and starts the build.** Write "design only" to hold it. A design that changes after your yes comes back to you.
- **The first playable comes sooner.** Your agent reads about half as much before it writes code and plans milestones that are each a complete game.
- **No invented deadline.** A build has a time budget only when you name a time, and a full game gets its full set of content.
- **A pause holds.** Say "pause" or press Request pause: your agent saves its work and stops until you ask for the build again. Home shows the hold with one **Resume**, and your last word counts wherever you said it.

### Menus and a look of its own

- **New games start from a toolkit, not a sample.** Phaser, Three.js, canvas and Babylon games get the parts that are easy to get wrong: input on every device, focus, saving, sound and scaling. There is no example game and no title, pause or settings screen to copy.
- **Menus that belong to your game.** Your agent designs the title, pause, settings and HUD from your game's own places, tools and verbs. A choice can be a thing in the world, a shape on the canvas or a line of text. In the swap test a reader sees the screens with the name covered and says whether another game could use them. If one could, they go back.
- **Plain is not finished.** Once real art is on screen your agent has the game's own view repainted much richer and builds towards that picture. Before a family of characters is made, first drafts in the running game come to you to pick from.
- **Words that stay readable.** While you build, new games say which words run onto the next thing, over other words or off the screen, at desktop and phone size, also when they are drawn on a canvas.

### Played and judged while it is built

- **Fresh players try your game.** New agents who see only the pictures and the controls play it at the first complete loop and after each batch of content. They say where they got stuck and what was dull, unfair or good.
- **Judges come earlier and are stricter.** The aim is 8 of 10, the graphics score is that of the weakest of three moments, and the final note names what is still weak. More polish goes on only while a fresh judge, choosing blind between the old and the new build, prefers the new one.
- **Done means audited.** A fresh auditor plays the finished build and looks for what breaks in a player's hands. A game that changed since its audit is not called done.

### Studio, the Editor and the Workshop

- **Home opens by itself** when an agent session starts in a game, in one tab. Type `home` to bring it back. Studio → Settings → Home turns this off.
- **Play latest, while your agent builds.** Each finished milestone, and a version whenever its playtests pass, waits in Home to be played. Send a note, change a setting or ask for a game change from there.
- **Notes arrive once and are never lost.** An open Play window goes on when its server starts again, with the note you were writing. If the session ended, the note waits in your browser for the next one. A note no longer brings up the game's pause menu, and its picture no longer comes out blank in 3D games.
- **Your picture beside the game.** Slide the look you picked over the game being played. Pictures your agent shows you open in Home, with what it says of them.
- **You know whose turn it is.** Studio says what your agent is doing in plain words, whether it is busy, waiting for you or gone, and when its helpers are still at work.
- **A whole folder of art in one recipe run.** Parts cut from a sheet, or sounds made in code, wait for you as one item with one **Approve all**. Each can still be set aside, compared or made again alone. The Workshop plays sounds, shows every result of a run by name with its own answer, and says which tool or script made a file.
- **See what a Workshop request may cost** before you send it, step by step. Drafts, marks and choices survive a reload, a lost reply and a second tab.

### Your money

- **Nothing is paid without your words.** In a build you ordered and in one nobody watches, PixelRiver refuses every call that can be charged before it is sent, unless you approved it, gave that service a budget or picked it for that kind of asset. "No paid calls" always wins.
- **A copied project brings no yes.** What you allowed counts on the computer where you said it.
- **Pictures with an OpenAI key or your ChatGPT plan.** Settings says what each can do. With both, you choose once, and your agent asks before it uses a paid key in place of the plan.

### For your agent

- **See a change in seconds.** `pixelriver look` puts scenes of the running game on one sheet, beside a target picture with `--beside`. `pixelriver playtest step` plays move by move: the game stands still while the player thinks.
- **Shorter answers.** `pixelriver status` fits in a dozen lines and names one next step. Help is short, reports open with their verdict and long guides with their contents. After a compaction on Claude Code the agent goes on without reading its rules again.
- **A busy computer no longer fails your game.** A scenario that ran out of time runs again alone. A scene too heavy for software is checked on your graphics card, and a game that hangs only there fails its check.
- **Less paperwork.** A commit ticks the plan tasks its scenarios prove, closing a milestone names everything still owed at once, and records that are behind warn with the one command that puts them right.
- **Turns end faster in games with many assets:** about one second instead of 14 to 17 in a test game with 700 asset runs.

### Codex

- **Fewer permission prompts.** On Windows Studio opens through PixelRiver's gateway, helpers leave commits to the lead agent, and a blocked command says at once what to do.
- **Hands-off builds no longer stand still overnight.** PixelRiver tells you beforehand how to change what Codex waits for. It turns down a request nobody is there to answer, brings it up when you write again and never approves anything for you.

### Handheld games

- Choose a portable player starter, package and verify a playable `.river`, edit a permitted copy offline without source or AI, and prepare a creator feed with a preview of its banner, icon and order. `feed add --source` adds a separate TypeScript ZIP for a remixable release.
- The player SDK adds sounds with loudness and pitch, moving pictures, drawn paths, named layers and bigger levels. A game can fill its own editor with named settings (`pixelriver guide handheld-editor`), and asset packs come in seven groups.

### More fixes

- On a phone, the first tap after a swipe counts, and a second finger can pause while the first steers.
- Players can change their keys and buttons in new games, and hints name the ones that are set.
- A new Phaser game builds its shaders behind the loading text, a Babylon game goes on after a lost graphics device, and the Three.js bloom recipe keeps edges sharp.
- On Windows, a page stuck in an endless loop no longer lives on after its run was stopped.
- `pixelriver init` refuses to make a game inside a copy of PixelRiver's own source.

## 0.14.0

### From the first sketch to a playable game

- **Start in your agent, design in Studio.** Answer three questions one at a time, check the Clarity meter and decide whether to go deeper. Settings opens on your first interview and stays in the top bar. Choose **Settings → Interview mode → In agent** to do the interview in chat.
- **Get ideas without losing your draft.** Use the sparkle beside a field for three suggestions. Keep one, restore your text or ask again. Agent chat opens on desktop and can suggest changes across the brief. Preview and undo edits or allow automatic edits for one message.
- **Choose a look or bring your own.** Search the style gallery or open **Have something else in mind?** Describe a style, attach up to three pictures or do both. Get help with the name and description, or use your agent's built-in ImageGen to compare gameplay previews. The style name and description travel with an exported brief. The pictures stay in your project.
- **Direct the art.** In **Art & Sound Direction**, upload a reference, mark what to keep or change and choose a gameplay frame. Your agent can suggest other targets such as a rival ship or a pause menu. Each paid image needs your request. The interview and design review show the chosen image when available and a summary otherwise.
- **Plan the build.** Set quality, first playthrough length, platform, camera, content, time and spending limits. Keyboard and mouse, gamepad and touch are included in the plan. Save the brief before building or export a new idea from an existing game. Ask for changes and review the next proposal in the same window.
- **Try a build when you're ready.** Build in the background and revisit up to five playable builds in the current session. Restore an earlier playable copy without overwriting project files.

### Edit while you play

- Show the Properties panel and selection card independently. Pick overlapping objects and use W, E and R or a controller to move, rotate and scale. Games can expose a temporary level camera and separate player camera settings. Try both in the 2D and 3D examples.
- Compare two game-defined choices with A and B on the same paused frame. Cancel restores the starting version. Keep adds one undoable edit.
- An agent can answer an object note with a proposed edit and before and after values. Apply it in the running game, undo it or keep it. Steer sends directions and checkpoint requests and shows when the agent receives them.
- Codex and Copilot listen in one-minute intervals while Play or Workshop is open. The agent tells you when it stops. The warning includes a message you can copy into chat. Unanswered playtest notes prompt reminders after two minutes, on the agent's next step, when you write and when the session restarts.

### Characters, animation and Workshop

- **Make a four-legged animal.** The `animal-3d` recipe starts with a standing reference, builds a model and rigs it through Meshy or your agent in Blender. It adds idle, walk, run and die clips and checks the result, including motion at the paws.
- **Inspect models with or without animation.** Use the camera angles and **Floor** to see which way a model faces. For rigs, use **Skeleton** and **Weights** to inspect a joint's influence or find missing and invalid weights. Notes keep the view you used. A pose at zero seconds stays selected, clips with identical names are numbered and long joint names no longer block notes.
- **Review related assets together.** Compare sprite animations and palettes, mark views to keep or revise, pin references and see when pinned files change. Edit a suggestion before sending it.
- **Trace a change.** Connections shows which objects share an asset, how often it is placed and which steps may need work. Limit a request to one placement, one consumer or all uses. The agent receives that scope and any recorded cost estimates.

### Spending and services

- PixelRiver blocks paid requests that would exceed a game's service budget at known prices, including queued calls and `pixelriver image`. The agent asks before raising a limit. Calls with unknown or response-based costs can still incur charges. PixelRiver warns when it cannot count a price. Use a credit budget when a provider's dollar conversion is unknown. Cancelling, checking status and downloading paid results remain available.
- When both Codex and an OpenAI key can make pictures, the agent asks once per game which to use. Hands-off builds still use the key after local confirmation. A copied project needs its own confirmation.
- Custom paid runs and reruns follow the same trial and production checks as recipes. If a shipped recipe uses the same kind of tool, the agent explains why it does not fit before spending. A helper stops and reports instead of switching tools on its own.
- `pixelriver keys source` accepts `--plan` for keys held in an environment variable or password manager. Use `--plan unsure` to clear a saved plan. The guide covers optional Codex service approvals and how to find PixelRiver's nine hook entries in `/hooks`.
- PixelRiver prefers newer installed app versions and reports older copies it passed over. An explicit `services app-path` still wins. Blender MCP is reported ready only when its port is listening. The Windows add-on installer uses UTF-8 and explains how to start the server.

### Session and playtest fixes

- If a build refuses a playtest recording, the replay receipt explains why. PixelRiver no longer tries to save the loading screen as the final frame of a replay that never started.
- Home dates its game preview and flags changes since the last build. Requests older than a day move below recent ones. Long idle gaps no longer count toward the time budget. Use `pixelriver budget pause` to adjust time already counted.
- At session start, the agent flags mismatched plugin and launcher versions with update steps. It reports work left uncommitted for more than two hours and commits after checked steps.
- Audio checks wait for tab suspension and resumption to finish. Slow 3D previews no longer trigger another readiness check after the load deadline.

## 0.13.0

### Workshop for game assets

Start with the thing you want to change. Open a character, tile map or prop, see how your agent made it and send back a note on the exact part you mean.

- **Studio, Editor and Workshop** share navigation, search and pinned destinations. Jump from a placed object in Editor to its current pose in Workshop. Return to the running game to try a change. Inspector values and floating controls stay in sync while paused.
- **Assets** replaces the Classic switch and recipe shelf. Search, sort and filter the timeline by date and type. See art already in the game, including files without a recorded recipe. Existing asset links still open the workbench.
- **Ask agent** accepts a brief and multiple references. Request a variation from an existing result, answer a question or choose between options in the same request. Pin feedback to an image point, tile, sprite frame or 3D pose. The note keeps its original target while you preview other frames.
- **History** shows the tool, version, inputs, operation and output for each recorded step. Expand the prompt or repeat instructions when needed. Attach a specific step to a change request.
- **Game objects** let agents bring related views, editable properties, placements and custom steps together in `pixelriver/objects.json`. For example, a hero can have a sprite sheet, a model and a set of gameplay properties. Several placements can share a definition.

### Sprite and 3D animation

- Play a sprite walk frame by frame, overlay neighboring poses with onion skin and check the anchor and timing. Compare source art with cleaned pixel art and inspect the conversion settings.
- Switch actions on a GLB, scrub the timeline or step by 1/30 second. Show the moving skeleton on a rigged model and select a joint to pause. In a game object, a pose note includes the joint name, clip and time. Inspect foot contact from the side.
- Sprite tools support strip extraction, whole-number scaling, placement and frame checks. Model tools support multiple views, rig and motion checks, clip assembly and checks for animated props without a skin.
- Meshy and Tripo service cards describe model operations and costs. Review the expected cost before a paid step and resume an interrupted provider job where supported. Provider charges are separate from PixelRiver.

### Repeatable work

- Asset commands record file hashes, the settings used, measured results and provider details where available. Inspect these records with `pixelriver library` and `pixelriver receipt show`. Keep the receipts for shipped assets with the game.
- Start with a shipped sprite, animated sprite, object or character recipe, capture a process from existing work, or describe custom stages. Repeat a step from saved inputs, branch from an earlier result and compare takes before choosing one. A restored input is checked by its contents even if its size and timestamp stayed the same.
- Choose who approves art. Review agent approvals and set aside or remake a result. Failed checks hold dependent paid steps. The completion audit checks the records behind shipped files. The game wiki can sync those records into asset pages.

### Starting a game

- Before scaffolding a new game, the agent records the design review, the selected look or your decision to skip target images, and your go-ahead. Hands-off development requires an explicit request. Existing games and unattended runs retain their own start paths.
- New projects track font provenance alongside the game. License previews show where notices will go. Phone reports distinguish possible rotation prompts from confirmed play failures.

## 0.12.0

- **`pixelriver image --transparent` checks what it delivered.** A model may ignore or refuse the transparent
  background, so each file is checked (a WebP from its header). One that comes back opaque is recorded as opaque
  (`deliveredBackground` in --json, the sidecar and its provenance record, never carried to a file derived from it)
  and gets a not-transparent warning with the next step, in a run's text and in a batch's item line, log and
  summary.json. The sidecar's `background` field is now `backgroundAsked`, since it is the request.
- **`pixelriver http --out x.png` writes only an image there.** It decodes the image a JSON answer holds in any
  vendor's shape (Gemini inlineData parts, a data URL, a base64 field, not only data[].b64_json), and never the input a
  prediction or task echoes back. An image of another type gets its own extension (x.webp, or x.svg for an SVG
  answer), and x.png.webp when a file is already at that name, which stays. An answer with no image (a link, a job, an
  error page, bytes that only claim to be a PNG) is refused (`no-image`) and kept beside the path as x.png.json,
  x.png.txt or x.png.bin; a file already at x.png stays as it was. For a link, the fix gives the GET that fetches it.
- **`pixelriver sprite clean` says when it kept a flat background.** A note, and `background: { colour, cleared: false }`
  in --json; for a sprite, the note says how to clear it (`--fit WxH`, dropping any --size, --cell and --offset).
- **A killed scenario gate no longer holds up the next browser run.** Its record is judged by its process (pid plus
  start time), as the other browser runs' records already were. A long wait asks about a holder about once every
  20 s instead of on every look, which spawned a process check every 5 s on Windows.
- **`pixelriver playtest --max-seconds N`, and `playtest script --max-seconds N`.** The run stops itself at the limit
  instead of being killed by the shell tool's timeout. The limit also covers the wait for the browser, the build and
  the browser launches. At the limit the run cuts what is still running (for a script, the step in progress, a wait or
  a held key included), closes its own browser and server, frees its browser turn and writes the report of what
  finished. What it cut is named and counts as not checked, never as passed. It exits 3, or 1 when something that did
  run failed, and its last line gives the `--sizes` that runs the rest. Pass it about 20 s under the shell tool's
  timeout.
- **Pause waits for the end card in the starter games.** Pausing in the moment between "Time's up!" (or the last hit)
  and the end card, then restarting or quitting, no longer loses the round and its best score. Each starter's game
  adapter answers `runOver()`, and pause is refused until the card shows. The phaser, canvas and three starters ship a
  scenario, `end-card-through-pause.json`, that keeps this true; it sets its own end beat, so a game tuned to a 0 ms
  end card keeps it green. The Babylon.js starter now shows its end card when the end delay is 0.
- **The starters say to keep the menu blur at 0px.** A backdrop blur over the game canvas re-reads it every frame,
  which stalls software rendering and the playtest screenshots. The starter comments, READMEs, the build skill and the
  polish catalog no longer suggest one.
- **A stalled capture names the game's own CSS.** When a screenshot or a kit call times out, `pixelriver playtest`,
  `pixelriver playtest script` and the critic packet ask the page for the CSS filters its canvas is redrawn through
  (a `backdrop-filter` over it, a `filter` on it, or a hidden pause or settings screen that will cover it). One that
  is found is named as the likely cost, with "take it off and run again", instead of a busy machine. A filter that
  changes nothing (`blur(0px)`) is never named. The count of other Chromium processes covers only test browsers,
  never your own Chrome.
- **Longer waits in playtest scripts.** A `wait` step goes up to 120000 ms, so a 60-second round fits in one. A
  committed scenario whose waits add up to its 60 s cap is refused by `pixelriver scenario check`, since it could only
  time out. A script run at several sizes reports the whole run's `durationMs`, each size its own.
- **A script stops at a reload that finds no kit.** When a `reload` or `goto` step in `pixelriver playtest script`
  lands on a page with no usable playtest kit (a game that throws while it boots, an older kit), that step fails with
  the reason and the run stops there. It no longer goes on to later steps that each waited 3 s and then said the kit
  "disappeared during" them, a source edit's wording for a page that never had it.
- **A hands-off build loads the build skill at once.** The one-shot path says to load pixelriver-build first.
  `pixelriver milestone close` warns while pixelriver/project.json has no stage, and `pixelriver scaffold <stack>`
  starts its next steps with `pixelriver project set stage=building` in such a project.
- **`pixelriver budget` fits a build with no image service.** Its critic step says to start the critic packet in the
  background. A hands-off build with no image service is no longer told to make target frames or to match one; the
  written art direction is the bar. A refused early `stage=finishing` names the dimensions still missing a filled
  "Could not raise" row and says what filled means; lint says it once per rule and still says to fix the last round's
  items first.
- **The final note says who ran the done audit.** It names who ran each audit run (the auditor or the lead, and at
  which sizes) and quotes the auditor's own result line as the auditor left it: the SubagentStop hook, and `pixelriver
  agent done` on other hosts, keep each auditor's notes at its stop in `.pixelriver/audit/at-stop.jsonl`. A build done
  with a lane open says "done under (or past) the N-hour time budget with Looks open (11 of 13 below the bar)" in the
  note and the last message. The note repeats the done audit's Gamepad line, and lint `done-audit-gamepad` asks for it
  in a game with a gamepad. The note's build time is the minute `project set stage=done` printed.
- **An auditor's fail stands until it is answered.** `pixelriver critic record --audit` refuses a "Result: pass" while
  an auditor's fail stands, whether a later line of the lead's passes it or no line does: a record check until the
  `Known gaps:` line names it or the lead's line cites a capture made after the auditor stopped, a behaviour or
  blocking check until a fresh re-audit passes it. It tells the lead's lines from the auditor's by the auditor's kept
  notes, so a line rewritten in place counts as the lead's. The record keeps what stands, and lint
  `done-audit-overridden` holds a later "Result: pass". Under 2 hours the auditor also checks that each change of the
  last critic round's `Changes built:` line shows in a capture of the audited build, on its one check 9 line.
- **The done audit plays the round.** The behaviour script's last run plays with held keys and a dash. `pixelriver
  audit ready` lists a missing touch-controls run at the phone size (a game without touch controls deletes
  `pixelriver/audit/touch.json`) and a behaviour run that gives no input for 15 s after Play, unless the script's
  `"idle"` field says why. Once the review cap is spent, `pixelriver review status` says so and names the round to
  recheck; check 14 then passes with the gap named while no finding is open.
- **Small command fixes.** `pixelriver wiki tick <page> "<item>" --na "<why>"` marks a task that does not apply.
  `pixelriver critic record --audit` with no flags takes the mode, the reason and the number of auditors from the
  build's last record and says so. `pixelriver wiki learn` says whether a cited starter file is still the starter's,
  so a starter bug can be marked `--pixelriver`. The art direction template covers art drawn in code (never "pending
  (art trial)").

- **The GPU check no longer calls a healthy game's timed card or fade blank on a busy machine.** When a frame looks
  blank on the GPU, the check takes it again and looks at it several times. Those looks now run on the page's own
  clock, which PixelRiver holds while it works the page, so slow page calls and screenshots can no longer let a
  2.5 s card or a fade come and go between two looks. A frame that is really blank still fails at every look. Looks
  that the run's time limit cuts short leave the frame owed to the next run, never failed. A game whose Playwright is
  older than 1.45 (no page clock) gets no retake verdict and is told to update it.
- **A Node that is too old says so.** On a Node older than 24, a new session now tells you and the agent which Node
  it found, where it is, and to install Node 24 or newer and start a new session; before, every hook failed silently.
  A `pixelriver` command run on that Node, directly or through the stable launcher, names the Node's path and gives
  the fix. When no PixelRiver hook has run, the status hint also names an old Node as a cause.
- **The build and new-game skills survive a compaction.** Claude Code gives back only the start of a reloaded skill,
  so both skills are down to about 17 KB. The build skill's first-milestone setup, its full Finishing checklist and
  its commit rules are references (`pixelriver guide first-milestone`, `finishing`, `commits`); the new-game skill's
  design round, services exchange and one-shot path are too (`design-round`, `services-exchange`, `one-shot`). Each
  skill says when to read them. After a compaction, the session-start line names the skill for your stage (and says
  the interview is over when this session ran it), the reference the next step needs, and how to load the references a
  skill names with `pixelriver guide <name> --section`.
- **Fewer bookkeeping calls during a build.** Record commands that need no reading in between (several ticks; wiki
  index, log and lint) go in one shell call. The wiki is linted by `pixelriver milestone close` during a build and once
  per change outside one. A tick marks its task done instead of rebuilding the task list, a milestone runs its new
  scenarios by name, and the close's full gate is the only `--all` run.
- **`pixelriver milestone close` prints each wiki lint error in full** (page, rule and message), up to 50, then how
  many are left, so the agent fixes them without running lint again. Warnings stay a count. `pixelriver wiki sync` no
  longer says to run lint afterwards.
- **A build that waits no longer looks finished.** When a turn ends while a gate, playtest or scenario run keeps
  going, the agent's last line says what is running and that it carries on by itself when it finishes (just above a
  link line that waits, which stays last). On Claude Code, in any build past the design round, PixelRiver's Stop hook
  also shows a line under the turn that names what runs (a gate with how long it has run, another PixelRiver
  command, or the helpers inside their time box) and says the same; none shows under a question to you or a link
  line.
- **The browser download is announced and measured.** Before the first browser install, the agent tells you in one
  line that it downloads a browser of several hundred MB, once. `pixelriver playtest install-browser` then prints each
  folder the install added to Playwright's browser folder, its size on disk and the total; a folder of the build that
  was there before is named and left out of the total. Measured on Windows for Chromium build 1255: 790 MB on disk
  (Chromium 474 MB, its headless shell 312 MB, ffmpeg 4 MB).
- **The agent hands you the steps a command asks of you.** It no longer refuses a step that a PixelRiver command's
  `owner:` line gives you to do.
- **Tiny is a scope you can pick.** The interview's time question offers Tiny by name: about 1 hour for a 1-2 minute
  game, with one critic round, the playtest gate and an independent audit. It starts finishing by 0:42, or earlier
  (from about 0:30) once that critic round is in and what it could not improve is written down, and stops once done,
  so it may end before the hour is up. If you say "stop when done", it starts finishing by 0:36, and your agent
  records that with your words (`pixelriver project set budget.floorAt=<m> --user-approved "…"`).
- **A budget under 2 hours spends less time on structure.** Finishing starts 15 minutes before the end (0:45 of a
  1-hour budget, was 0:53; 1:15 of 1.5 hours), never before the quality floor's default 70% (under 50 minutes the floor
  comes later: 0:21 of 30 minutes); from 2 hours it still starts at 87.5%. Under 2 hours the build gets one
  critic round with no last-round window, no fun pass, one tuning pass and one correctness review. The new cap
  `budget.caps.reviews` (correctness reviews per build: 4, or 1 under 2 hours) shows in `pixelriver budget` and
  `pixelriver status` with the other caps. From the first done audit, its fresh auditor runs only the behaviour and
  security checks (and 14 and 15); your agent writes record checks 9-13 in their short form. `pixelriver watch` names
  the Finishing time instead of 87.5%.
- **`pixelriver budget`'s phase caps add up to the budget.** A 1-hour budget printed 67 minutes of phases. The done
  audit and the ship checks now get at least 15 minutes together within Finishing (all of Finishing when it is
  shorter, under 50 minutes), the done audit at least one auditor's time box while it fits (10 and 5 minutes at 1 hour;
  6 and 3 at 30 minutes), and phases of equal weight print equal minutes.
- **A milestone close under a 2-hour budget needs no production playtest.** `pixelriver milestone close` says to run
  `pixelriver playtest . --sizes auto` at the start of Finishing instead (and again before the done audit, at the sizes
  `pixelriver audit ready` names, when the game changed since), and `pixelriver project set stage=finishing` names
  that playtest. Its line for you then carries a screenshot only when a production playtest of the current code
  exists. From 2 hours nothing changes.
- **`pixelriver milestone close` refuses a `--playable` that says nothing you can play:** a bare pointer such as "see
  plan", a status word such as "done", "TODO" or "n/a", or punctuation only. The text becomes game.md's Current
  status and the line for you, where "M1 is done: see plan." told you nothing.
- **The done audit reads the lead's long runs.** `pixelriver audit ready` lists a blocker while the production
  playtest (check 8) or the `--prod` behaviour run (check 6) is missing, started before the last game change (a run is
  dated by when it started, from its run folder, not by when its report was written), or has not passed every size
  `--sizes auto` names; runs done one size at a time add up, and a `--sizes auto` playtest where one size stalled or
  failed to load still counts for the sizes that loaded and captured. A milestone closed with `--skip-playtest` excuses
  the two runs only while no production run has loaded and captured here. It names the runs of the current code,
  and the done-audit workflow hands them to the auditor, which reads them instead of spending its time box on its own
  4-6 minute runs. A commit of records only after the runs leaves them standing. The auditor never stops a process by
  its command line or a bare pid, which also stopped other sessions' runs.
- **`pixelriver feel check` no longer passes a 0 on its own.** A rate of 0 that would pass, or a count of 0 under a
  ceiling (`rate bonk <= 8`, `count bonk <= 3`), is UNMEASURED unless the row names its scenarios (`… in <scenario>`)
  and a stored run shows the game emits the event, so name the scenarios whose play reaches it: a named smoke run from
  the title passes at 0 without measuring anything, and the note says so. A 0 that misses its target is still a MISS
  (unmeasured while only set-up scenarios' runs hold the event). A target changed since the last full check shows what
  it was (`(target <= 12, was <= 8)`), with "set by agent" in a hands-off build, in `feel check` and in the scenario
  run's feel line, and `pixelriver wiki note final` lists each one under Awaiting your judgment.
- **The commit reminder names the records-only route.** A bare commit's warning now says the gate commits what is
  staged (`git add` first), and that a commit of wiki pages only goes through `pixelriver scenario run --changed
  --commit -m "…"`, which runs nothing while the game is unchanged.
- **`pixelriver critic packet` says it takes minutes, and waits its turn.** Its first line gives the last packet's time
  in this game, or a lower bound from the opening and the sizes, and says to run it in the background and to start no
  other browser run of the game until it ends. It waits its turn like the game's other browser runs (below). Its last
  line is the `critic record` command the round ends with.
- **Browser runs of a game take turns.** The scenario gate and every PixelRiver command that drives the game in a
  browser (`pixelriver critic packet`, `pixelriver playtest` and `playtest script`, `pixelriver targets packet` when it
  runs the game, `pixelriver perf hitch`, `pixelriver perf probe`, `pixelriver sweep`, `pixelriver scene packet`,
  `pixelriver scene variants` (its `--knob`, `--hide` and `--bisect` runs alike), `pixelriver scene fit` (not
  `--apply`, which starts no browser), the bake-off close-ups, `pixelriver hold check`, `pixelriver rig check` and
  `pixelriver feel check --run`) each wait up to 15 minutes while another of them runs in the same game, saying what
  they wait for and once a minute, then refuse (`browser-busy`) and name what still runs. Two browser runs at once
  starve each other: screenshots time out, timed shots come late, frame times show the other run's stalls, and the
  critics scored them. None waits while it holds its turn, and a run inside a gate's commit never waits. What needs no
  running game is refused at once, never after the wait or hidden behind `browser-busy`: `perf hitch`, `perf probe`, a
  sweep, `scene variants`, `scene fit`, the scripted close-ups, `hold check` and `rig check` refuse a game they cannot
  serve (a Babylon Lite game, a `--url` that is not http(s), a `--dir` that is not there, dependencies with no
  `node_modules`, a dev script with no port known); `feel check --run`, and a gate on the working tree, refuse an
  unknown scenario name, a game with no scenarios or a Babylon Lite game. A quick check that waited for the run it
  pre-empted looks at the browser again before it starts; a targets packet that waited for a critic packet or playtest
  reuses its captures instead of running the game again; a gate's "running since" and expected end count from when it
  started running, not from its wait. A run killed outright (a tool's timeout) holds nothing up: once its process is
  gone, the next run neither waits for it nor finds it again.
- **Scripted bake-off close-ups crop the shot they name.** With `--script`, each candidate's close-up is cropped from
  the screenshot step its run stopped at (`--shot`, else the script's first screenshot); before, the first file whose
  name began with the shot's name was taken, so `--shot lamp` could crop `lamp-wide.png`. `--shot` names a step as the
  script writes it, with its label and file placeholders filled in for each candidate. A script with no screenshot
  step of that name is refused at once (`closeups-no-shot`), before any wait, build or browser; it used to run every
  candidate and end in "no close-up rendered" with no reason. A candidate whose run never reached its shot now says
  why. A turntable whose browser gives no page context no longer leaves its file server running.
- **`pixelriver critic record` and `pixelriver review log` name every missing flag at once.** A flag left out comes
  from the game's records when they say it: `--mode` (and, for subagents or single, the `--fallback` reason) from
  `orchestration` in pixelriver/project.json, and for a critic round run as subagents `--agents` from the critic runs
  in .pixelriver/agents.jsonl since the packet. `review log` reads the records once any of the three flags is given,
  never takes a recorded workflow as the `--mode` beside a `--fallback`, and takes `--agents` only from the flag (single
  is 1). The output names each flag it took.
- **A small game writes the pages it needs.** For a game of about 10 minutes of play or less, the interview writes one
  entity page (the player character), keeps every other kind as a row of the content roster, and writes decision
  pages only for a locked look and a title it coined: about 18 wiki pages for a Tiny game instead of about 29. A polish
  milestone of its own is kept for one-shot builds, vertical slices and "make it polished"; otherwise its items go
  into each feature's criteria.
- **A waived critic pass no longer waits at the quality floor.** A build whose `## Critic pass` says "n/a: <reason>"
  (accepted by lint when design/scope.md's Shape of work is no one-shot, vertical slice, polished or full (complete,
  finished) game) may set `stage=finishing` before the floor. `pixelriver status` and `pixelriver budget` say the
  early-finish exception applies and that no critic round is due, instead of telling it to run critic rounds.
- **No image key, still a look to pick and a target to lock.** With nothing that can generate images, the interview
  offers the Style Browser, where 82 of the 112 styles show a picture an agent built in code. `pixelriver targets lock
  play=frame.svg` takes a self-contained SVG drawn in code as the lead: Playwright's Chromium draws it into
  `frame.svg.png` at its own size and that PNG is locked, so the compare sheet and target checks work with no key. It
  never writes over another picture, a refused lock leaves no PNG, and with no Playwright it says how to get it. The
  interview builds M1 with a settled SVG lead pending; the build locks it right after the M1 scaffold, once Chromium
  is there, and writes its Game Targets.
- **With no image key, the interview draws you a target frame.** When nothing can generate images and you take part
  in the interview, the agent's default is one gameplay frame drawn in code: a self-contained SVG at the game's view
  size with the player, a threat, a pickup and the HUD at gameplay scale, in the palette. You mark it in the look
  review like a generated frame. The build locks it in M1 once Chromium is installed, measures each gameplay object
  against what is around it, and writes Game Targets from it (a Tiny game: 3-5 targets and one scorer at Finishing),
  which the game is scored against. A hands-off one-shot build keeps the written art direction.
- **Code-drawn art starts from a value plan.** The no-key art method sorts the screen into 3-5 value groups first:
  every gameplay kind at least 20 L* from anything it can be in front of, no play-lane decoration brighter or more
  saturated than a pickup, no large bright shape behind moving objects, and background detail lower in contrast and
  saturation than the gameplay. The art direction template asks for that play-lane line under Silhouettes and
  readability, which the critic reads, and for a value plan below it (`- Value plan (L*): background … · play lane …
  · player … · threats … · pickups …`), read off the target frame and measured on a capture with `pixelriver pixel
  stats --item`. `pixelriver pixel stats` prints the frame's RMS contrast and its L* spread, and for each `--item` how
  far its pixels sit from a ring around it (the mean L* distance and the share 20 or more apart).
- **Art trial and Target match no longer keep their template lines ("Not run yet", "Not filled yet") through
  sign-off.** Each template line gives its exit: "n/a: drawn in code, no bulk spend; look judged in the critic round",
  "n/a: no target frame", or a link to /targets/game-targets.md once the Game Targets check is complete. `pixelriver
  wiki lint` fails the untouched line at Finishing (`art-record-placeholder`; a warning in an onboarded game). With no
  art trial recorded, `pixelriver gates` says "art trial: none needed (drawn in code)" once the Art trial section says
  "n/a: drawn in code …" or every `--family` it is given is drawn in code, never while one of them spends. The new-game
  example builds its code-drawn art in a content milestone instead of an art trial.
- **Design pages point at the code's knobs.** The art direction template keeps every gameplay timing, speed and
  position as a knob row on design/feel.md `## Tuning`, linked from the art page and never restated there.
  `tuning-unnamed` is now an error at Finishing (a warning in an onboarded game) unless the row says
  "not in code: <why>".
- **Claude Code at high effort is no longer nudged to xhigh** (in the terminal and in the desktop app): high is a
  measured setting too. In
  `pixelriver capabilities --host --json`, `measuredEffort` is now a list of levels (`[]` when the host names none).
- **The first message says your effort plainly.** When it is a setting PixelRiver was measured at, that is the whole
  line. A Tiny build names only high, the setting a Tiny build was measured at, quotes no share of a week (those
  figures come from longer builds) and offers no Ultracode or xhigh; its hands-off read-back says what Tiny includes
  in one line.
- **A hands-off build loads the build skill.** After a no-questions interview your agent now loads `pixelriver-build`
  and follows it, as the interactive path does, and `pixelriver project set stage=building` ends with that step.
  Before, a hands-off one-shot built without the build loop's rules.
- **`pixelriver guide` with a skill's name says it is a skill.** `pixelriver guide pixelriver-wiki` (any PixelRiver
  skill, also as `pixelriver:<name>`) says to load that skill with your host's skill tool and lists its references
  (exit 2, `guide-is-skill`). Before, it said only that no reference has that name.
- **PixelRiver output is read whole.** The skills tell your agent not to cut `pixelriver` output
  with tail, head, grep, cut or sed (a milestone close's lint lines were cut), to use `--json` when it needs a value,
  and to print a long reference one section at a time (`pixelriver guide <name> --section "<heading>"`).
- **The review and target-check workflows hand their result to the CLI.** They no longer start a recorder agent to
  write it. After a review workflow, `pixelriver review log --round <n> --from <the workflow's output file>` checks the
  result and writes result.json. After `/pixelriver:target-check`, its `recordCommand` passes the run's output file to
  `pixelriver targets score`, which reads it as it reads a JSON list of scores and checks every score before it
  records any. Each run starts one agent fewer: the target check runs at most 5, and the review keeps its cap of 9 and
  gives the freed place to its skeptics (`pixelriver review packet --max-agents` now takes 6 to 30). The
  `pixelriver:recorder` agent is gone: the plugin ships eight agents.
- **The status line records what a build costs.** Once you set it up (`pixelriver statusline setup --yes`),
  `pixelriver statusline` also records each Claude Code session's cost, at API list price as Claude Code reports it,
  in `.pixelriver/usage.json`, and the final note and `pixelriver budget` show the build's total ("Claude Code
  cost"). Without the status line no cost is shown.
- **The game's hand-over fits print runs.** Under `claude -p` and the Agent SDK, whose background shells end with the
  run, `pixelriver wiki note final` no longer tells the agent to start the dev server in the background: it gives you
  the command, the folder and the URL. Elsewhere it adds that when that shell stops later and the URL still answers,
  the server still runs, so no second one is started.
- **PixelRiver says which copy runs.** `pixelriver detect` and `pixelriver init` name the PixelRiver copy that ran them
  (`cli` in `--json`). In a game folder and in an empty one, the session start warns in one line when a bare
  `pixelriver` in the session's shell runs another PixelRiver copy than the session's plugin. It names the stable
  launcher when that runs this plugin (for the agent and the helper prompts it writes), else the `node` command for the
  agent's own commands, and says that helpers told to try bare `pixelriver` run the other copy until you remove it. In
  an empty folder, the session start also says how to call the PixelRiver CLI wherever a bare `pixelriver` may not run
  it (every host but Claude Code outside Windows).
- **Image and language services checked against their docs (2026-12-03).** Leonardo's and fal's own MCP servers,
  which you sign in to in the browser and which bill your Leonardo or fal account, are now registered by
  `pixelriver services connect leonardo` / `fal` (Leonardo's new server needs no API plan). PixelLab makes sound effects
  and music, and Stability makes music with Stable Audio 3.0, each with its documented prices and limits. fal,
  Stability and PixelLab balances show in `pixelriver services balance`. New prices and models on the cards: fal (Nano
  Banana 2 and Pro, FLUX 2, Seedream 4.5), Stability (every model and tool, read from its pricing page), Recraft
  (V4.1 by default), Retro Diffusion (RD Lite, Core and Pro; commercial use allowed; Low-Poly 3D), Gemini (Gemini 4,
  the Decisions API, speech, docs at aistudio.google.com), Anthropic (current models and terms; `anthropic-version`
  2026-10-21 refuses `temperature`), xAI (grok-4.7, docs at docs.grok.com), Groq (gpt-oss in place of the Llama
  models), Mistral (Large 4 and retirement dates), Cloudflare Clef, OpenRouter's key fields and Jev 1.14 (it reads
  PNG and JPEG). Spend estimates price vendor-prefixed model ids such as `openai/gpt-oss-20b` at their own rates.
- **Setup puts services that suit your game first.** Among the accounts setup asks about, one that fits the game's
  style now comes before one that covers more needs but does not fit (a 3D game sees its 3D vendors before a
  pixel-art tool that also makes sound).
- **Notes you send from the Play window can be replayed.** The window now records your input from the moment the game
  loads (keys, mouse and touch on the game, touch controls, gamepad, the game's menus; moving the mouse while it is
  still loading is fine), and each note carries it up to the moment you pressed F2, with the build you were playing
  kept for it. Your agent runs `pixelriver play replay <n>` to replay it in a fresh browser on that exact build and see
  whether the game ends up where you saw it (verified), or where it first went another way (diverged); `--current`
  tries the same input on the game as it is now, and `pixelriver play export-replay <n> --name <scenario>` turns it into
  a regression scenario candidate, whose steps after the replayed input act on the game as usual (a key you were still
  holding at the note is let go as the replay ends). Nothing you type into a note or a text field is recorded. A note
  says why it has no replay when it cannot have one (an older kit, a game without the new input adapter, a resize, a
  live edit, a run over 10 minutes); its words and picture still go to your agent. The canvas, three.js and Phaser
  starters record out of the box (the Babylon.js Lite starter has no playtest kit yet); an older game needs
  `pixelriver kit add` and the starter's input module.
- **Scene fitting.** `pixelriver scene fit <scene> --config <fit.json>` tunes up to four of your game's knobs toward a
  scene's target on a frozen build: a bounded, repeatable search that keeps a change only when it beats the measured
  noise and leaves no named part of the frame worse, checks the winner on shots it was not fitted to, puts every knob
  back and edits nothing. It writes a proposal with a sheet (target, before, after); `--apply <proposal.json>` writes
  the values into the knobs' JSON file and refuses when anything the fit measured has changed since.
- **The feel contract measures how the game moves.** A game names numeric signals in its playtest kit definition
  (`definePlaytest({ motion: { signals: { "player.y": { unit: "wu", read } } } })`; units wu, px, deg, their speeds per
  second, or 1) and `pixelriver/motion.json` defines checks over them: jump height, time to apex, response latency,
  stopping distance, camera overshoot and settling time, each bounded by the game's own events. A scenario's
  `{"motion": {"start": ["jump-height"]}}` step samples those signals after every fixed step (nothing runs otherwise),
  and a feel row `motion jump-height` with a target such as `2.5-3.0 wu` passes or misses in `pixelriver feel check`
  with its value, windows, scenario, seed, frames and trace file. A row stays unmeasured, never green, when a trace is
  missing, interrupted by a setup or reload, incomplete, from a failed run, or stale (the game, the scenario or the
  check changed since); a changed target is judged again on the same trace. Older kits keep working: their motion rows
  say `pixelriver kit add` updates the kit.
- **Audio and OpenAI models moved ahead of their shutdowns.** ElevenLabs music and sound effects now name
  `music_v2_5` and `eleven_text_to_sound_v3` in every example and note (the API still defaults to `music_v1` and
  `eleven_text_to_sound_v2`, both being removed early in 2027), and a music composition plan is written as `chunks`.
  `eleven_v4_turbo` is priced at its half-credit rate. The OpenAI vision judge now picks GPT-6's terra tier
  (`gpt-6.1-terra`) instead of staying on `gpt-5.4-mini`, since GPT-6 has no mini. Transcription points to
  `gpt-transcribe`, priced at its own per-minute rate. OpenAI text-to-speech is marked deprecated (its models shut down
  on 2027-01-06 and the replacement is Realtime-only):
  use ElevenLabs, Gemini speech or a local voice model for new lines.
- **Asking about selected words quotes all of them.** In the game wiki, a drag that paused on its way showed the
  "Ask to change this" bubble early, and a press on it right after letting go asked about the words selected at the
  pause. The bubble now asks about the selection as it is when you press it.
- **The GPU check no longer fails a healthy fade when the GPU browser is slow to start.** A frame that looked blank on
  the GPU is taken again over the wall time SwiftShader took to reach it. That time now counts from the page's ready
  moment and from each step before the shot, so a GPU browser that takes seconds longer to open its page or to take
  its first screenshot still looks after a boot fade, a fade from a setup, or a card from a click has ended, instead of
  calling the game blank.
- **The hold check stops when the game stops answering its state read.** A game step that stalls the page now ends
  the check after the state read's 5 s, with a note that says so, instead of waiting it out in silence and then
  another 10 s on the first aim.
- **Meshy moves to its API v2.** The Meshy card now uses Meshy's API v2 (generally available since 2026-12-02; Meshy
  plans to switch off the v1 routes on 2027-03-15): the example request names its texture model (`texture_model`),
  polls `GET /openapi/v2/tasks/<id>` and reads `output.model_urls`, Smart Topology is chosen by `ai_model`
  (`meshy-t2.5`), and the spend ledger prices v2 calls, one-call text-to-3D, rigging checks, text-to-motion and relief.
  A free Meshy plan can now generate through Meshy's own sign-in MCP server (`pixelriver services connect meshy`). A
  character without finger bones is told it can be re-rigged by Meshy with `include_fingers: true`.
- **Meshy game models follow Meshy's own advice.** The default request is now Smart Topology (`meshy-t2.5`) at the
  game's face budget, painted by Meshy N1 (`meshy-n1`: clean colour, few seams), for 15 credits instead of 30.
  Meshy 7.1 with PBR maps and a remesh stays the choice for realistic or close-up models, quads and multi-image input.
- **Sign in instead of a key.** Where a vendor runs its own sign-in MCP server that bills your plan (Meshy, Rodin),
  `pixelriver services setup` offers it beside the API key: no key, and for Meshy it works on the Free plan too.
- **Tripo, Rodin and Scenario cards are current.** Tripo: prices for rigging, retargeting, texturing, conversion,
  segmentation, part completion, splats and multiview images, the cheaper P1 text-to-model, rigging v3.0 and the
  retired v2.5 model; an out-of-balance answer (403, code 2010) no longer marks a good key invalid, and a full
  concurrency queue (429, code 2000) waits and retries. Rodin: Gen-2.5 (the tier must be sent), the balance, and the
  credits each submission reports recorded in the spend ledger. Scenario: its plans and its 101 3D models, a second
  route to Tripo, Rodin, Meshy and Tencent on a Scenario plan.
- **A Rodin job it refused is no longer taken for a job.** Rodin answers a refused submission with HTTP 201 and the
  error in the body; `pixelriver http` now fails it (out of credits, plan too low, too many tasks running, or the
  vendor's error) instead of returning it as a success, and the spend ledger marks the call refused. A card can name
  that field for any vendor (`limits.bodyError`).

## 0.11.0

- **Reload latest with nothing new keeps the build number.** A rebuild that comes out byte for byte the build you are
  playing keeps that build (no new number, no reload) and the Play window says "No changes since build N". A fix your
  agent marked before it no longer counts toward "Reload with fixes". `pixelriver play` reopening on an unchanged game
  keeps the build number too.
- **Your notes are heard while Play or Home is open.** `pixelriver play wait` and `pixelriver turn wait` record that
  they listen while they run. The Stop hook (every host, every project) holds the end of a turn while the Play window or
  a Home tab is open and nothing listens, until the agent starts `pixelriver turn wait` (in the background on Claude
  Code); never in an unattended, print or SDK run. `pixelriver turn wait` keeps waiting while a Home tab is open. The
  `pixelriver watch` monitor now starts with each Claude Code session and says when notes wait with nothing listening.
  The Play window says over its Notes when a note was not picked up, and the sent toast says when nothing listens.
- **The Files tab groups by what each file is.** Player, Enemies, Bosses, World, Effects, UI, Music, Sound: from the
  game wiki's asset pages (the page whose Files section names a file), else from the file's path. A chip or a group's
  heading filters with one click; each file shows its family (Robot sprites, Player Sprite). "Type" groups by kind as
  before, and the window remembers the choice.
- **The starters come with the PixelRiver Editor in place.** A game scaffolded with Phaser, three.js or plain canvas
  opens the Play window with its Tweaks tab working from the first commit: every tuning value is a knob in Tune
  (Keep changes writes `src/core/tuning.json`, which the game reads back, in production too), the example's pickups
  are things Play | Edit picks, moves and adds, each with a menu item that acts as the game would (Collect), fps and a
  game number are Live readouts, and the test actions that start, win, lose and restart a run are Live buttons. A
  committed `editor-surface.json` scenario proves it acts on play, and the starter's README says how to replace it
  with the game's own. All of it stays out of production builds; Babylon Lite has no editor yet.
- **Tweaks says when a game shares nothing yet.** A game with the playtest kit that declares nothing to tune or edit
  keeps its Tweaks tab in the Play window: it says what Tune, Play | Edit and Live would give you, and one button asks
  your agent to add them (a kit too old for the editor asks for `pixelriver kit add`). `pixelriver play` tells your
  agent too.
- **The first milestone closes with the editor in place.** In a game with the playtest kit, `pixelriver milestone close
  M1` is refused while the game declares nothing to the PixelRiver Editor (no knobs, entity types, readouts or
  labelled test actions, so the Play window's Tweaks tab would be empty) or while a feel value of design/feel.md or
  design/controls.md is still a plain constant, not a knob. It names those values and says what to declare, and that
  `pixelriver editor knobs <file> --write` turns a tuning file of plain constants into live knobs; `--skip-editor
  "<why>"` closes it anyway and logs the reason, and later milestones warn (so does a kind of thing with no menu
  items). Every close prints what the game declares, and its line for you says what Tweaks and Play | Edit hold
  ("Tweaks tunes 24 values and Play | Edit (F8) moves the player and places pickups").
- **`pixelriver status` shows the editor.** An `editor:` line says what a game with the playtest kit declares to the
  PixelRiver Editor (knobs, entity types and their items, readouts, actions), or what to do when it declares nothing;
  `--json` has it as `editor`.
- **Done audit check 15: the editor.** The done audit gains a check: a game that declares nothing to the editor
  fails it as a blocker, and `pixelriver audit ready` names one before an auditor starts. The rest are record checks:
  the feel values are knobs, each kind of thing the game places is an entity type with its items, readouts and
  labelled actions exist, and a committed scenario with editor steps passes (a game without the playtest kit: n/a).
- **`pixelriver editor` shows what a game gives the PixelRiver Editor.** It lists each knob set and each kind of thing
  on the stage (with its menu items) and where it is declared, readouts, actions, panels and what ships, names the feel
  values that are still plain constants, and says what to add next. `pixelriver editor knobs <file>` turns a tuning
  file of plain `export const` values into live knobs that the Play window's Tune tab changes while you play, kept in
  a JSON file beside it: a dry run first, `--write` applies it, and every place that reads a value keeps working.
- **Scenarios can drive the PixelRiver Editor.** A scenario or playtest-script step `{"editor": {...}}` does one thing
  the Play window's Tweaks tab or Edit mode does: set a knob, move or change a thing on the stage, add or remove one,
  run an item from its menu, or press an editor action (a thing named by its id, or as `{"type": "pickup", "nth": 0}`).
  An unknown knob or thing, a value the editor refuses or clamps to its limits, an item that is not possible, or a game
  hook that throws fails the step and says why, so a committed scenario proves that what the owner edits acts on play.
  `pixelriver perf hitch` and `perf probe --scenario` play the step too, as a setup whose frames are not gameplay.
- **Wiki lint checks the editor.** From the first milestone's close, in a game with the playtest kit, `pixelriver wiki
  lint` warns (an error at Finishing, a warning in an onboarded game) when the game declares nothing to the PixelRiver
  Editor (`editor-empty`), when a feel value on design/feel.md or design/controls.md is a plain constant, not a knob
  (`feel-not-knob`; "not a knob: <why>" on its row answers it), when the content roster lists kinds but nothing can be
  placed (`editor-no-types`; "entity types: n/a: <why>" on tech/verification.md answers it), and when an entity type
  has no menu items (`editor-items-missing`; `items: []` says it has none). Feel rows are compared with knob specs
  (`{ value: 300, min: 0 }`) too, under a key path, a constant's name or the knob's full id (`tuning.player.maxSpeed`),
  and with the value Keep changes saved for a knob when there is one, since that is the value the game runs. A knob
  schema imported from a JSON file or a module's default export is read, and a `defineEditor` built at run time counts
  as declared.
- **Your agent builds with the PixelRiver Editor from the first playable commit.** The build guidance makes it a rule,
  each with the check that holds it: the feel values are knobs, every kind of thing the game places is an entity type
  with its menu items, test actions are labelled Live buttons, numbers worth watching are readouts, and a committed
  scenario drives the editor. The plan the interview writes says so too (in the first milestone the core feel values
  are knobs in Tune, the first placed kind is editable in Edit mode with its items, the test actions are Live buttons
  and the key numbers readouts; each later kind the same), the read-back tells you in one line what the editor will
  let you do (or, on a stack without the playtest kit, that there is none yet), the helpers your agent starts get the
  same rule in their prompt and wiki brief, a missed feel target says to tune its knobs live in Tune, and at the
  first milestone your agent tells you what Tweaks holds. The wiki's feel tables name the knob behind each value, and
  onboarding an existing game lists a missing editor surface among its gaps and next steps. Settings stay the
  starter's own screen unless a game chooses a shipped one.
- **The checkpoint answer keeps its paragraphs.** Words typed over several lines in the Play window's "Is this fun
  yet?" card showed each line break as a `\u{000A}` chip once sent; they now read as typed, and so does your agent's
  reply under them.
- **Notes on single pictures in a bake-off.** In a blind pick, each picture (an in-game shot, or one file of the asset
  alone, such as one parallax layer) has a Note button (N for the one shown). The note keeps its candidate and
  picture, goes with your pick or your tie, and your agent gets it with the real candidate and file it is about.
- **Mute in the Play window.** Mute in the tools row (and in full screen) silences the game in the window only, never
  your computer's volume, and stays muted across reloads and restarts. A game that declares its own mute to the
  playtest kit (`definePlaytest({ sound })`, as the Phaser, three.js and canvas starters now do) follows it both ways:
  its M key or Settings switch moves the window's Mute, and the window's sets the game's.
- **The Play window's toolbar fits a wider system font.** Where its row has no room (a wider font, as on Linux or a
  Mac), it folds its key hints, then its words, then the focus pill's words, and Playback no longer runs under the
  "Click the game to play" pill.
- **Find a file in Files.** The Files tab's Find box shows from seven files on and matches every word against a file's
  name, folders and what it was made from (its prompt), so "player jump" finds a sheet named `torso.png`. Loaded keeps
  the files the game has fetched. In Edit mode, an object whose type declares its file as an `asset` prop has "Show in
  Files" on its card.
- **Home's agent line stays put.** The "Running <command>" line in Home's top bar no longer wraps onto a second line
  and pushes the page down each time a command starts or ends: it stays one line, a long command is cut short, and the
  whole line is its tooltip.
- **The wiki in Home.** Home's header has a Wiki link that opens the game's wiki as a readable book: its pages, with
  their pictures, sprites at pixel scale, the sounds and music to play (the music keeps playing while you read on), 3D
  models to turn, videos and the captures its checks cite, a contents list and search. Big pictures load small copies
  where they show small (kept in `.pixelriver/cache/wiki-thumbs/`), a picture that doesn't load says so with its path,
  Try again and a link to chat with your agent. A page over 4 MB is listed with its size. From a page, a section, a
  line you select or a picture you mark up, you can request a change, an addition, a removal or an answer. In the Wiki,
  the page shows what your agent does about each request as it happens, and you can answer its questions or take a
  request back before your agent picks it up. Your agent gets them through `pixelriver turn wait` (`pixelriver wiki
  edits wait` waits for them alone), replies with `pixelriver wiki edits reply`, and links you to a page with
  `pixelriver wiki open`; `pixelriver turn` counts the ones that wait.
- **Look review: 3D models and short sounds.** In a look review or a blind pick in Home, a 3D model fills its view on
  a high-DPI screen instead of showing too large and cut off. A sound's time, range and ruler read in ms under a
  second and in seconds under ten ("12 / 70 ms", which read "0:00.0 / 0:00.1"), and a range of a few ms can be
  selected on a short sound effect (it had to be at least 20 ms).

## 0.10.1

- **README banner.** The README opens with the PixelRiver banner: the logo and the pixel-river wordmark.

## 0.10.0

The first public release.

- **What PixelRiver is.** A plugin for Claude Code, Codex and GitHub Copilot that helps an AI agent build a game: an
  interview, target images, a game wiki, starter projects, playtests, critic rounds and a done audit.
- **What is in the box.** Skills, a zero-dependency Node CLI (`pixelriver`), agents, workflows and hooks, four starter
  projects (Phaser, three.js, canvas and Babylon.js Lite), the playtest kit, service cards, and a style atlas of 112
  art styles with example pictures.
- **License: PixelRiver License 1.1.** This release changes the license from 1.0 to 1.1. PixelRiver is free to use,
  including for games you sell. You may not redistribute PixelRiver or a changed version of it, train AI models on it,
  or use it to build a competing product. It is source-available, not open source. The files are LICENSE,
  TRADEMARKS.md and LICENSE-FAQ.md.
- **The credit.** Every public release of a game made with PixelRiver shows the PixelRiver logo and the words "Made
  with PixelRiver" on its credits page, linked to https://pixelriver.ai where links work. The starters have a Credits
  screen with the badge. `pixelriver ship-check` reports `credit-missing` when a build shows no credit: a warning
  before the finishing gate, an error at it. `ship.credit` in `pixelriver/project.json` records one of the license's
  two exceptions (a project with no screens of its own, or written terms from Pixel River Inc.); it waives nothing, and
  the agent sets it only on the owner's words.
- **Notices.** `pixelriver init` prints a three-line license note once per project. Starter source files open with a
  one-line notice, and `PIXELRIVER-NOTICE.md` sits beside the playtest kit.
- **Style atlas.** `pixelriver styles show "<words>"` finds a style by its name, an alias or a search word.
- **Hosts.** Claude Code is the primary host. Codex is supported. GitHub Copilot is experimental: its manifest and hooks
  follow its documented formats and pass PixelRiver's tests, but no game has been built in a live Copilot session yet.
  Cursor and Gemini CLI are not supported: PixelRiver detects them and says so.
- **A cloned game brings no yes.** A hands-off build, keep-going, paid approval, an allowance or workflow consent in a
  game's `pixelriver/project.json` counts only once you give it on your machine (`pixelriver project set` records it in
  `~/.pixelriver/projects.json` for that folder); until then the Stop hook does not keep going, no paid call is
  approved, and session start names what is not confirmed. A finished game's learnings reach your other games without
  asking only when `pixelriver init` made it on your machine, and session start counts them rather than naming them.
- **Install.** From GitHub with each host's plugin commands, or from the zip of a GitHub release.
- **Known limits.** Node.js 24 or newer is required. The Babylon.js Lite starter is a preview. Its test suite passes
  on Windows 11 and on Linux (Ubuntu 24.04, Node 24 and 26); games have been built end to end only on Windows, and
  macOS is not tested yet.
- **Playtest kit types.** The TypeScript declarations of the kit's three.js helpers (`three-pose`, `three-hold`,
  `three-warmup`) ask of each argument only the members the helper reads, so a stand-in object type-checks and a real
  three.js object fits. `lightPool`'s declaration uses `NoInfer`: a game that type-checks with `tsc` needs
  TypeScript 5.4 or newer.
