# Your handheld project

Run `npm install` once in this new folder. Use `npm run dev` to play with touch, a controller or a keyboard. Pim walks to where you tap and leaps over ponds and stones. With a stick or the arrow keys, press A or Space to leap. B or X opens the credits. Bring five stars home and keep away from the moth. In development, the console command `window.river.send({type:'mode',payload:{mode:'edit'}})` stops the game for inspection. Switch back with `mode:'play'`.

## Build your own experience

- Draw no button names (A, L1, START) and no line of button hints on the game's screen while the player app shows them on its second screen. For that screen the app asks for `levelMenu()` again and again and hands the menu back, so `api.frame.levelMenuVisible` goes on for a moment at each question. `lettersHere()` in `src/game.mts` reads both: names stay hidden while the app asks, and show after 3 seconds without a question or once the flag has stayed on for 0.8 seconds, longer than one question can hold it on. Use it for every hint that names a button, never the flag alone, and take the name from `api.input.label()`.
- Replace the sample game in `src/game.mts`, which also draws the art, and the styles in `src/presentation.mts`. Keep the mount in `src/main.mts`. Use any local renderer that fits the player. The contract for game hooks, audio, frame timing, safe insets, input and saves is in `src/player-sdk/types.mts`. Use CSS pixels for picks and bounds. The SDK handles mute, pause and input delivery.
- The game owns its rules. `src/objects.mts` holds the initial stable IDs and typed fields, the level and the guide, which sorts everything for the editor on the device. The running game uses a private copy. The build writes the same defaults to `dist/objects.json` and the guide into `dist/index.html`. For play only, export an empty defaults array and an empty guide, and omit the optional editor hooks. Keep snapshot and restore for progress.
- Implement `validateEdit` for cross-field rules and `apply` for accepted changes. A custom tool returns proposed fields for its own object without changing the game. Use `editor`, `editorTick` and `api.propose` for game-drawn controls. The wish editor uses the plus and minus buttons or the left and right arrows. Wait for the host's apply command before changing the design. Workshop diagnostics stay separate. The SDK uses current bounds to answer frame queries.
- Place only deployable resources under `public/assets/`. Load bundled files with paths relative to the page. A replacement image uses the exact credited asset path that the editor sends. The empty string restores built-in art.
- Give `public/cover.webp` your own scene art. Set the title, ID and positive integer version identically in `public/manifest.json` and `public/river.json`. Update the play hint in the manifest. Review license, credits, ancestry and remix permission. Only an explicit true in both package and feed allows a remix. A kit opens Create first. Check distribution rights before listing any work as a kit.

## What players can change

The sample fills all five groups of the editor on a handheld or phone. `pixelriver guide handheld-editor` explains each part.

| Group | In the sample |
| --- | --- |
| Look | Pim's coat and his walk, the moth's wings, the starlight and the star's picture |
| Place | the layers Meadow and Woods with one spare, six stars with two spare, the start places |
| Moves | walking speed, leap length, the moth's speed and its drawn way |
| Sound | Star caught, Wish granted |
| Rules | stars to collect, when stars come back, what the moth does |

- **A walk of your own.** The slot `walk` takes a strip of 64 × 64 pictures side by side. Four settings say how many there are, how fast they run, how they repeat and which ones stay longer.
- **A sound of your own.** Each sound has a slot, loudness, pitch, start and end. An empty slot plays the sound the game makes itself.
- **Another way for the moth.** `way` holds its points in squares from its start, as in `0,0;6,-1;6,4`.

`pixelriver feed pack` and `pixelriver feed verify` list all of it and say what is missing.

## Trace one editable rule

In the sample, `src/objects.mts` declares the Wish rule (`finish`) with a `goal` of 5 and limits of 2–12.
Open the desktop editor below and choose Edit. **All** shows every object. **In frame** shows those with bounds in
the current view. A star that Pim has caught has no bounds, so it leaves In frame and stays in All. Check the IDs in
`dist/objects.json` against the live list after each build.

Choose **All → Wish → Double goal**. The `double` tool in `src/game.mts` proposes 10. The SDK validates
the fields and calls `apply`, which changes the goal and redraws progress. Doubling again exceeds 12 and the
tool refuses before changing anything. Undo restores 5. Press Play and collect five stars to check the result.
The snapshot stores the number collected separately from the editable goal.

## Test a release

Run `npm run build`, then `pixelriver feed pack dist preview.river`. Choose a fresh filename on every export. Check the archive with `pixelriver feed verify preview.river`. Test offline play, input and resizing with `pixelriver editor open preview.river --own`. The editor uses Playwright installed globally or alongside the CLI and its Chromium browser. To test editing, build a local copy with `"remix": true` in `public/river.json`. Review that permission separately before publishing.

Keep one bundled module under `assets/`, with local CSS and assets. The editor mounts the module into a fresh page with a single `#root` container. Keep required markup and listeners in the game. Never ship source maps, prompts, credentials, saves, test output or this working directory.

## Play on your handheld

Copy the verified `preview.river` to Downloads over USB. Open **Library → Open file → Downloads → preview.river
→ Play** in Pixel River on Android. No publishing or account is needed. A standalone file opens for play only.
For an editable release, grant permission in both the release and its feed, then follow `pixelriver guide handheld`
to host the reviewed files. Choose **Feeds → Add feed → Follow** with the direct HTTPS URL, then open the
release and choose **Remix**.

## Optional source

Use `pixelriver guide handheld` for the source ZIP recipe. Only use `feed add --source` with permission to distribute those files. Review the local inventory and digest before hosting. The normal release omits source.

## Credit

Keep `src/PIXELRIVER-NOTICE.md` with the source and the unaltered badge in the game's credits. The starter is for making a game. Review the PixelRiver License before distributing any templates, tools or kits.
