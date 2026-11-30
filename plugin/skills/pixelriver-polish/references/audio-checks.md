# Audio checks: levels, coverage and listening

Three commands turn "the audio is fine" into evidence. Run them in the Audio pass and again at
Finishing; cite their output on `audio/direction.md` and `tech/verification.md`.

## Contents

1. Loudness targets and `pixelriver audio levels`
2. Coverage across runs: `pixelriver audio coverage`
3. One run that fires every sound (a kit action)
4. Listening: `pixelriver listen`
5. Fewer variants per sound

## 1. Loudness targets and `pixelriver audio levels`

| What | Target | Flag |
|---|---|---|
| Music (integrated loudness) | -16 LUFS | outside -16 ± 2 LUFS |
| Any file (true peak) | at most -1 dBTP | above -1 dBTP: it clips once the mix sums |
| Variants of one sound (`hit-1`, `hit-2`, `hit-3`) | within 4 LU of each other | spread above 4 LU |
| Sound effects | under the music's perceived level only by intent; keep one sonic level per family | none (judge by ear or `pixelriver listen`) |

- `pixelriver audio levels` measures the project's `public/` and `src/` (or the files and folders you
  name) with ffmpeg's ebur128 filter, run through the ffmpeg card. A file under 0.4 s is measured
  looped, music is told by name or a length of 20 s or more, and `--kind` forces one kind.
- Each flagged file gets a trim, in dB and as a volume factor. Multiply that sound's volume where the
  game plays it by the factor (`play('hit', { volume: 0.6 })`), or bake the trim in with
  `ffmpeg -i in.ogg -af volume=-4.5dB out.ogg`. For music, `-af loudnorm=I=-16:TP=-1.5:LRA=11` does both.
- The template's master limiter only catches runtime overload. It does not fix a +2.7 dBTP file,
  a variant 9 LU louder than its siblings, or music 5 LU too hot.
- A silent or inaudible file (peak at most -70 dBFS) is flagged with no trim: re-export or replace
  it. A clip meant to be silent (an audio unlock) passes when its name says `silent`, `silence`,
  `blank`, `empty`, `mute`, `muted` or `unlock`.
- The result is saved in `.pixelriver/audio/levels.json`. Exit 1 means a file is flagged or unmeasured.
- Sound made in code (no audio file, none fetched, a run heard it): no files to level (no ffmpeg). It
  reports the mix at the speakers of the real-time runs (peak, approximate LUFS, each named sound); a
  peak above -1 dBFS flags. `<audio>`/`<video>` outside Web Audio count too; the line says what it covers
  and why any were not measured.

## 2. Coverage across runs: `pixelriver audio coverage`

No single run reaches every sound. Do not merge reports by hand:

- `pixelriver audio coverage` unions every `report.json` under `.pixelriver/` that has an audio reading.
  Sound made in code: the named sounds lead, and one never played fails it. A report is listed with
  the files and named sounds it started first; one line counts the rest ("4 of the 6 reports …").
  `--since 2h` keeps the recent runs; named reports or run folders restrict it to those.
- One path form is used everywhere: `audio/x.ogg` from a build copy and `public/audio/x.ogg` from a
  dev server are the same file.
- Reports are grouped by the build they ran on. Each build's own union is listed. A file that only
  builds older than the current source started is unproven, like one never started (a report with no
  build key, such as a dev server's, still counts). `--build current` keeps the current source's builds.
- An `.ogg` whose `.mp3` twin started (or the reverse) is a format fallback, not a gap: a browser
  plays one format of a pair.
- The shipped files are the audio files in the game folder's `public/` and `src/` (when those hold
  none: elsewhere in that folder, `dist/` and `build/` aside). The game folder is the one folder the
  reports' builds were made in, else the project root: for a game in a subfolder whose reports do not
  say so (dev-server runs), pass `--dir <game folder>`.
- `--write` puts the result in `tech/verification.md` `## Audio coverage`, as a managed block.
- Exit 1 means a shipped file never started, or started only on older builds, or the runs started
  audio files while that folder ships none (the game is elsewhere: `--dir`). It also fails, exit 1,
  with `no-reports` when no report has an audio reading (run a tour with `--audio-coverage` first)
  and with `no-current-build` when `--build current` finds no report on the current source. A game
  that ships no audio file and started none exits 0.

## 3. One run that fires every sound (a kit action)

Optional, and worth it once a game ships more than about 20 files. Declare a dev-only action that
plays each registered sound once through the game's real play path. It uses the same function, bus
and volume as in play, so a file that fails to load, decode or start shows up:

```ts
definePlaytest({
  actions: {
    'play-every-sound': { apply: () => { queue.push(...ALL_SOUND_NAMES); } }, // the update loop plays one per tick
  },
});
```

```json
{ "steps": [ { "keys": ["Space"] }, { "act": { "id": "play-every-sound" } }, { "tick": 600 } ] }
```

- Run it with `pixelriver playtest script scripts/every-sound.json --preview --audio-coverage`. The first
  key press unlocks audio.
- This proves that every file plays. It does not prove that every event triggers its sound: keep the
  event → sound table on `audio/direction.md`, with each row's call site, and the gameplay tours.

## 4. Listening: `pixelriver listen`

When `pixelriver services status --need audio-understanding` shows a ready judge, nothing stays
"unverified by ear":

```
pixelriver listen sfx/hit-1.wav sfx/hit-2.wav --prompt "Do the hits sound like one family, none clipping?" --prompt "Does any clip have a click or pop at its start or end?"
```

- It takes up to 4 clips from the project, as the judge's card accepts them (OpenAI takes WAV and
  MP3, not OGG: convert with `ffmpeg -i x.ogg x.wav`).
- Each `--prompt` check is scored 0-10. It runs 3 times in different clip orders and gives the
  median and spread per check, plus notes per clip. The cost note is printed first, and every call
  is logged and priced.
- A spread of 3 or more is a noisy check: listen again, or narrow the question.
- Record the medians on `audio/direction.md`, with the saved `.pixelriver/listen/<time>.json` as evidence.

## 5. Fewer variants per sound

- Generate one good file per sound and vary it at play time: pitch ±5-8%, volume ±10%, and a random
  start offset for loops.
- Add a 2nd or 3rd variant only for the sounds heard most often (footsteps, hits, pickups) and when
  jitter alone sounds mechanical.
- Every extra file must be covered by a run and level-matched to its siblings. One build shipped 166
  files and needed eight coverage tours, and 5 of its 26 variant groups differed by more than 6 LU.

**The user's ear on a sound or a track:** the look review plays audio as a waveform; they select a range and note it (`pixelriver targets review theme.ogg jump.wav --scope "Audio: the main theme and the jump"`; pixelriver-target-art references/look-review.md, "Any content").
