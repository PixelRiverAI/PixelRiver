# FL Studio songs: `pixelriver fl`

Read this when the user has FL Studio (`pixelriver services status` shows `fl-studio` ready) and wants music as a
real FL project they can open and edit, rendered by FL itself. You write a song file; PixelRiver turns it into a
`.flp` built from the installed FL's own template and presets (it ships none of Image-Line's files), renders it from
the command line and measures it.

FL Studio is a trademark of Image-Line. PixelRiver's writer is unofficial and not made or supported by Image-Line.
Commit the song JSON, not the generated `.flp`, to a public repository.

## Contents

1. The loop
2. The song file
3. Presets
4. Levels and pitch: `fl check`
5. Rendering: `fl render`
6. What the project holds, and the limits

## 1. The loop

1. `pixelriver fl presets` lists the preset families (✓ = checked by render); `pixelriver fl presets <words>`
   finds names (`fl presets square`, `fl presets reeverb hall --kind effect`).
2. Write the song file, `music/<name>.song.json` (section 2). For arps, drums and bass lines, write a small script
   in the game (`music/<name>.song.mjs`) that builds the object and writes the JSON with `JSON.stringify`: the CLI reads
   only the JSON. Compose original music; "in the style of" a game is fine, its melodies are not.
3. `pixelriver fl write music/<name>.song.json` writes `<title>.flp` beside it and names any problem with its place
   in the file (`sections[2].parts.Lead[4].k: …`).
4. `pixelriver fl check music/<name>.song.json`, then `--write`, then `fl check` again (section 4).
5. `pixelriver fl render music/<name>.song.json --format ogg --out music/renders` (section 5), listen, and measure it
   with `pixelriver audio levels` (music at -16 ± 2 LUFS).
6. The game's copy ships through a recipe run (no shipped recipe makes music yet): do steps 1-5 inside the step of
   `pixelriver recipe run custom --input brief="<the song>" --input kind="a music loop" --input tool=fl-studio.cli
   --name "<name>" --out asset=public/audio/<name>.ogg`, then `pixelriver recipe submit <run> make --file
   file=music/renders/<title>.ogg --how "<each step>"` and `pixelriver recipe advance <run>` (`pixelriver guide
   asset-recipes`, No recipe fits). Never copy a render into the game yourself.

When your script makes the JSON, carry the volumes and transposes `fl check --write` set back into the script, or the
next run of it undoes them.

## 2. The song file

```json
{
  "schema": "pixelriver.song/1",
  "title": "Voltage Foundry",
  "artist": "PixelRiver", "genre": "Chiptune", "comments": "Original stage theme",
  "bpm": 160, "beatsPerBar": 4,
  "inserts": [{ "index": 1, "name": "Room", "effects": ["Plugin presets/Effects/Fruity Reeverb 2/Small Studio"], "color": "#38bdf8" }],
  "channels": [
    { "name": "Pulse Lead", "preset": "Channel presets/3x Osc/Square", "insert": 1, "role": "lead", "color": "#38bdf8" },
    { "name": "Tri Bass", "preset": "Channel presets/3x Osc/Pure bass", "transpose": 24, "role": "bass" },
    { "name": "Noise Kick", "preset": "Channel presets/3x Osc/Kick", "role": "kick", "volume": 0.72 }
  ],
  "sections": [
    { "name": "A", "bars": 2, "parts": {
      "Pulse Lead": [{ "line": "B4:.5 E5:.5 F#5:.5 G5:1 F#5:.5 E5:.5 D5:.5 | E5:2 r:2", "v": 0.86, "accent": 0.06, "beats": 8 }],
      "Tri Bass": "E2:.5 E3:.5 E2:.5 E3:.5 C2:.5 C3:.5 D2:.5 D3:.5 | E2:4",
      "Noise Kick": [{ "t": 0, "d": 0.4, "k": "A4", "v": 0.95 }, { "t": 2, "d": 0.4, "k": "A4" }]
    } }
  ],
  "arrangement": ["A", "A"]
}
```

| Field | What it is |
|---|---|
| `title` | names the `.flp` and the renders: no `< > : " / \ \| ? *`, no trailing dot or space |
| `bpm` 10-522, `beatsPerBar` 1-16 | one tempo and metre; a beat is a quarter note (`beatUnit` takes only 4: write 6/8 as 3 beats of eighths, or 2 beats of triplets at the dotted quarter's BPM) |
| `inserts[]` | mixer inserts 1-16: `index`, `name`, `effects` (effect presets, slot 1 first, up to 10), `color` |
| `channels[]` (up to 64) | `name` (unique), `preset`, `insert` (0 = master, else an insert listed above), `volume` (1 = FL's default 78%, 1.28 its top; default 1), `pan` -1..1, `transpose` (semitones on every key, for a preset whose root note is not C5), `color` "#rrggbb", `role`, `level`, `pitched` (section 4) |
| `sections[]` | `name` (unique), `bars`, `parts`: channel name → its notes in that section |
| `arrangement` | section names in play order (up to 999); a section may repeat; a section it never names is still written as patterns, a draft that does not play |

A part is a note line, or a list of notes and note lines:

- **Note:** `{ "t": 0, "d": 1, "k": "C4", "v": 0.8, "pan": 0 }`: start and length in beats from the section's
  start, key (a name, `"C4"` = 60 = middle C, which FL shows as C5; or a number 0-131), velocity 0-1 (0.8),
  pan -1..1. A note must start inside its section; it may ring past the end.
- **Note line:** `"B4:.5 E5:.5 r:1 C4+E4+G4:1 A4:1/3@.9"`: `name:beats` per note, `r` a rest, `+` a chord,
  `a/b` a fraction of a beat (triplets: `1/3`), `@v` that note's velocity, `|` a bar line (ignored). As an object
  it takes `at` (beats into the section), `v`, `gate` (sounding share of each note, 0.95), `accent` (added to notes
  on a whole beat), `pan`, and `beats`: the length the line must fill, so a miscounted bar is an error.

## 3. Presets

A preset is named by its path under FL's `Data/Patches` without `.fst`, as `fl presets` prints it. Instruments come
from `Channel presets/…`, `Packs/Instruments/…` (DirectWave: grand piano, strings, choir, brass, woodwinds, guitars,
basses), `Packs/Drums/…` (FPC kits) and `Plugin presets/Generators/…` (Sytrus, Harmor, FL Keys, …); effects from
`Plugin presets/Effects/…`, and only on inserts.

- ✓ families were checked by render with FL Studio 2026: `Channel presets/3x Osc` (chip leads, `Pure bass`,
  `Kick`, `Snare`, `Closed hat`), `Packs/Instruments`, `Plugin presets/Effects/Fruity Reeverb 2`. Another family is
  written the same way; `fl write` names it, and `fl check` tells whether it sounds (a plugin the user's FL edition
  lacks renders silent).
- A preset saved by FL 25 or newer (LuxeVerb) cannot be used: `fl presets` marks it.
- Some presets sound in another octave than written (`Pure bass` two octaves low): `fl check` finds it.

## 4. Levels and pitch: `fl check`

`pixelriver fl check <song.json>` writes one project per channel with notes (that channel alone, every channel on
the master, no effects) into `.pixelriver/fl/<song>/check/` (the title in lower case, dashes between words), renders them all in one FL run (seconds per minute of
song) and reads each wav:

- **Level**: the RMS where the channel plays (100 ms windows within 40 dB of its loudest), so rests do not count;
  the mean power of the two channels, so a part panned hard to one side reads 3 dB under the same part in the middle.
- **Target**: the channel's `level` (dB), else its `role`'s: lead -22, counter -28, keys -25, pad -30, arp -28.5,
  bass -21, kick -24.5, snare -25, hat -31.5, perc -28 (measured on the two songs PixelRiver was built with, a chiptune
  and an orchestral waltz). On target means within 1.5 dB. With neither, the level is only reported. Give every
  channel a role; a part that must sit above or below its role gets a `level`.
- **Volume**: FL's channel volume knob follows its own curve, measured on FL Studio 2026 (the same for every
  instrument): 1.28 is the top, 1 is 5.2 dB under it, 0.8 is 9.1 dB, 0.5 is 16.1 dB, 0.2 is 26.8 dB. Velocity has
  its own: 0.75 is 7.1 dB under velocity 1, 0.5 is 15 dB, 0.25 is 25 dB. Neither is a square law. `fl check` moves
  each channel's volume along the curve by the dB between its target and its measurement.
- **Pitch** (50 Hz-2 kHz, outside it a note gives no read): up to 48 notes that sound alone (no chord, nothing else of the channel held) and last 0.12 s or more,
  from each section's first play, are read and set against the written key; it is judged from 6 reads. When most
  reads are whole octaves off, the transpose that fixes it is named (never one that would move keys past 0-131 or 48
semitones). Drum roles and `"pitched": false` are not read;
  chords, pedalled piano and pads often give too few reads ("unread"), which is no failure.

`--write` puts the suggested volumes (and an octave transpose the reads agree on) into the song file, keeping the
rest of it; run `fl check` again to confirm (a transposed channel's level moves too). Exit 1 for a silent channel,
one off its keys, one off target (unless `--write` fixed it) or one that would need more than volume 1.28 (raise its
velocities, or lower the others' targets). `--channel <name>` (repeatable) checks only those.

## 5. Rendering: `fl render`

`pixelriver fl render <song.json|project.flp> [--out <dir>] [--format wav,mp3,ogg,flac]` writes the project first
when given a song file, then runs FL's command-line render (FL64.exe `/R /E<formats> /O<dir> <project>`). PixelRiver
starts FL itself, so Git Bash cannot rewrite the switches. A one-minute song renders in about 6 s as wav and mp3;
ogg adds about 15 s. The wav is always
made and read: its length (FL stops at the last note's tail, not the last bar's end), peak, clipping and RMS. Exit 1
for silence, clipping (on either channel), a peak above -1 dBFS (it prints the dB to come down and each channel's
volume that many dB down FL's curve) or a render shorter than
the song's notes (FL rendered one pattern). Inside a game project each rendered file gets a provenance record
(`fl-studio.cli`, with the presets used and FL's license line); the game's copy is a `custom` run's result (section
1, step 6). Close FL Studio before rendering if a render fails or hangs; the trial edition cannot reopen saved
projects, so it cannot render them.

## 6. What the project holds, and the limits

The `.flp` opens in FL for hand editing: song mode (the playlist plays, not one pattern), one pattern per section
and channel named "<section> - <channel>", one playlist track per channel named after it, channels, patterns and
tracks in the song's colours, named inserts, and the title, artist, genre and comments in the project info.

Not written: tempo or metre changes, automation, pitch bends and slides, audio clips, sends between inserts, effects
on the master. Checked on Windows with FL Studio 2026, whose templates are FL 24.2's format; another FL version that
saves projects in another layout is refused (`fl-template-unknown`), and on a Mac the Data folder is looked for in
the app bundle (`Contents/Resources/FL/Data`), unchecked.
