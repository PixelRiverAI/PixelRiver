# Audio lens

Audio owns everything the player hears: the space, every source the picture shows, the feedback for every action,
and the music. A scene that matches its target visually still feels dead and cheap when visible rain, machines or
crowds make no sound, every footstep is the same file, or the mix buries the one cue that matters.

## Critical areas of focus

1. **Every visible emitter sounds.** Each source in frame (rain on each surface, water, lamps, engines, fans, fire,
   screens, crowds) has a sound at its position. Coverage target: 100% of emitters a player could point at.
2. **Ambience in layers.** A bed (non-positional, 60-120 s loop), mid layers (positional loops), and sweeteners
   (random one-shots every 3-15 s). No layer loops audibly within 2 minutes of standing still.
3. **Footsteps per surface.** One set per material the player walks on (concrete, wet concrete, metal grate, wood,
   grass, water), 4-6 variants each, triggered on foot contact, plus gear foley on movement.
4. **Weapon and impact layering.** Each weapon or hit is 3-5 layers (transient, body, tail, reflections, mechanics),
   the tail and reflections chosen by the space the player is in.
5. **Spaces sound different.** A reverb send per zone (open exterior, interior room, tunnel, hall) with a crossfade at
   the boundary over 0.5-1 s; sources behind walls are occluded.
6. **Spatialization.** Positional sources panned and attenuated by distance and direction from the listener; the
   listener follows the camera (top-down: listener at the player, facing up-screen).
7. **Mix hierarchy.** Priority order: threats and player feedback, then dialogue and critical cues, then music, then
   ambience. The top tier always cuts through, by ducking and voice limits, not by making it louder.
8. **Loudness targets.** Music at -16 LUFS integrated (±2), every file at most -1 dBTP true peak, variants of one
   sound within 4 LU of each other; master limiter only as a safety net.
9. **Music that follows play.** Separate states for explore, tension, combat and resolution, with transitions on bar
   lines; combat music arrives within 1-2 bars of combat starting and leaves only after a calm hold (4-8 s).
10. **Variation and repetition control.** Pitch ±5-8% and volume ±1-2 dB per play, no immediate repeats, voice caps
    per sound (3-4 instances) so 20 simultaneous hits do not sum to a wall.
11. **Click-free playback.** Every gain change is ramped (5-50 ms); loops are seamless at the loop point; nothing pops
    on start, stop or pause.
12. **Sound matches the picture.** Size, material and distance in the sound agree with what is seen: a big turbine
    hums low and wide, a small lamp buzzes high and narrow.

## Critical techniques

- **Random-interval emitters**: sweeteners (birds, distant alarms, debris, thunder) fire at random intervals within a
  range and at random positions in a ring around the listener, so the world never repeats in a pattern.
- **Shuffle bag**: pick variants from a shuffled list and refill when empty; never the same file twice in a row.
- **Animation-driven foley**: footsteps and cloth fire on foot-contact events from the animation or a stride-distance
  counter, never on a fixed timer; the surface comes from a ground raycast or the tile type under the foot.
- **Weapon layer stack**: transient (sharp click or crack, first 0-20 ms), body (punch at 50-150 Hz, 20-200 ms), tail
  (decay 0.5-2 s, per space: outdoor slap and roll, indoor short dense), reflections (slapback 50-150 ms in alleys and
  halls), mechanics (bolt, shell drop), sub (a 30-60 Hz thump for heavy weapons only).
- **Distance crossfade**: close, mid and far versions of loud sounds (gunfire, explosions) crossfaded by distance; the
  far version loses high frequencies and transient, not just volume.
- **Convolution reverb zones**: one convolution reverb per space type on a send bus; sources send to the zone the
  listener is in; impulse responses short (0.3-1 s interiors, 1.5-3 s halls and canyons).
- **Occlusion and obstruction**: a raycast from listener to source; if blocked, low-pass the source (cutoff from
  20 kHz down to 800-1500 Hz) and drop 6-12 dB. Obstruction (partly blocked) filters the direct sound but keeps the
  reverb.
- **Ducking (sidechain)**: music and ambience drop 3-6 dB under dialogue and big events, attack about 50 ms, release
  300-500 ms. Duck by bus gain, not by editing files.
- **HDR-style priority**: the loudest important event sets the window; quieter sounds below it fade out instead of
  summing, so a boss roar is not masked by 30 small sounds.
- **Voice limiting and stealing**: cap instances per sound and overall (about 24-32 voices on web); steal the oldest
  or quietest voice.
- **Vertical layering**: music stems (pads, percussion, bass, lead) at one tempo and key, faded in and out by
  intensity; all stems start at the same time and stay sample-locked.
- **Horizontal resequencing**: music as segments (intro, loop A, loop B, combat, outro) with exits on bar or phrase
  lines and transition stingers to cover the cut.
- **Equal-power crossfades**: crossfade with cos and sin gain curves (or `setValueCurveAtTime`) so the level does not
  dip in the middle, for music transitions and loop seams alike.
- **Seamless loop authoring**: cut on a bar boundary (bar seconds = 4 x 60 / BPM), then overlap-add the last 50-200 ms
  into the start with an equal-power fade, and cut at zero crossings.
- **Dry source, wet engine**: record or generate sounds dry and close; the engine adds space with the zone reverb. A
  baked-in reverb cannot change between a hut and a canyon.

## How a lead works

1. Spot the scene: list every visible and implied emitter, every player action and every enemy action, with a source,
   a size and a material for each. This is the event-to-sound table.
2. Ambience first: bed, then positional mid layers, then sweeteners. Stand still for two minutes and listen for loops.
3. Player foley: footsteps per surface, gear, jumps and lands. Then player actions, then enemies and threats.
4. Spaces: reverb zones and occlusion. Walk through every boundary.
5. Music: states, stems or segments, transition rules.
6. Mix: level all files to target first, then set bus gains, ducking, voice caps and priority.
7. Review habits: listen eyes closed (can you tell where you are and what is near?), mute music and check the scene
   still lives, mute SFX and check the music carries mood, play on laptop speakers and on headphones, compare loudness
   with a shipped game of the genre at the same system volume.

## Failure tells

- Silent rain, silent machines, silent waterfalls: emitters added to the picture but not to the sound list.
- One footstep file on every surface, firing on a timer while sliding: no surface detection, no animation events.
- A gunshot that is one thin click with no tail: a single layer, no body or space.
- The same reverb indoors and outdoors, or reverb baked into every file: no zones, wet sources.
- Music that hard-cuts or restarts on every state change: no bar-quantized transitions.
- A loop with an audible gap or click every few seconds: MP3 encoder padding or a cut away from a zero crossing.
- Twenty hits summing into distortion: no voice caps, no limiter headroom, files near 0 dBFS.
- Music masking a telegraph sound: no ducking or priority.
- Clicks on pause and resume: gain set instantly instead of ramped.
- Everything at the same loudness: no hierarchy; the important cue is as loud as the ambience.
- Machine-gun repetition of one hit: no pitch and volume jitter, no shuffle bag.
- Sound starting a second late on first play: buffers decoded on demand instead of preloaded.

## Judging against the target

- A still implies its sound. Crop each emitter region in the target (`pixelriver zoom <target.png> --rect x,y,w,h`)
  and list what it implies: source, size, material, distance, the space's reverb.
- Measure in the game at the same framing: run the scene's setup scenario (`pixelriver scenario run`) and a
  `pixelriver playtest` capture with audio; count the emitters from the list that actually sound, at the right
  position. Check files with `pixelriver audio levels` (music at -16 LUFS ±2, peaks at most -1 dBTP, variants within 4
  LU).
- Check structure in code: footsteps per surface, reverb zones, occlusion, ducking, music states present.
- Score 0-10: 10, an audio director signs it off beside the target (every emitter sounds and sits in its space, the
  hierarchy holds, levels pass, music follows play); 7, right with gaps (a few emitters missing or a flat space); 4,
  present but wrong in a deciding way (silent major source, one footstep set, clipping, music cutting); 0, no audio.
- A gap line names the emitter or event, what is missing ("waterfall at frame right: no sound; target implies a wide,
  low roar, positional, loudest at the bridge"), the technique and the PixelRiver method.

## Making it in PixelRiver

- **Web Audio graph**: one `AudioContext`, resumed on the first user gesture (autoplay policy). Buses as `GainNode`s
  (master, music, sfx, ambience, ui) into a `DynamicsCompressorNode` as a safety limiter. Ramp every gain with
  `setTargetAtTime(v, t, 0.01-0.05)`; never set `.value` while playing.
- **Playback**: decode every SFX into an `AudioBuffer` at load (`decodeAudioData`); play each one-shot on a new
  `AudioBufferSourceNode` (they are cheap and single-use). Loops use `loop = true` with `loopStart`/`loopEnd` for
  sample-accurate seams; `HTMLAudioElement` loops leave gaps.
- **Formats**: OGG Vorbis or Opus for loops (gapless), with an MP3 fallback trimmed by `loopStart`/`loopEnd` past the
  encoder padding; test the seam in Safari.
- **Spatial**: `PannerNode` with `panningModel: 'equalpower'` for many sources (HRTF only for a few hero sources; it
  costs more), `distanceModel: 'inverse'`, `refDistance` at the size of the source, `rolloffFactor` tuned per sound.
  Update listener and panner positions each frame with short ramps to avoid zipper noise.
- **Reverb and occlusion**: `ConvolverNode` per zone on a send, impulse responses from CC0 sources or generated as
  decaying noise; occlusion with a `BiquadFilterNode` low-pass and gain driven by the raycast.
- **Music timing**: schedule on `audioContext.currentTime` with a lookahead (a 25 ms timer scheduling 100 ms ahead);
  quantize transitions to the next bar; start all stems with the same `start(t)` time.
- **ElevenLabs SFX** via `pixelriver http elevenlabs POST https://api.elevenlabs.io/v1/sound-generation` with
  `--out` (always the full URL; `pixelriver services show elevenlabs` prints each call's example):
  `model_id: "eleven_text_to_sound_v3"` (the API default v2 is being removed), `text` naming the
  source, material, perspective and "dry, no reverb, no music" ("single footstep, boot on wet concrete, close, dry"),
  `duration_seconds` 0.5-30 (40 credits a second), `prompt_influence` 0.4-0.7, and `loop: true` for ambience beds and
  hums. Generate 2-3 candidates per sound, keep one, vary it at play time.
- **ElevenLabs music** via `POST https://api.elevenlabs.io/v1/music` with `model_id: "music_v2_5"` (the API default
  music_v1 is being removed; a composition plan for it is `chunks`, not `sections`), `prompt` (genre, instruments,
  BPM, key, mood; never artists or shows), `music_length_ms`, `force_instrumental`. It has no loop or stems flag:
  state the BPM in the prompt, cut on a bar line and crossfade the seam yourself; for intensity layers, generate calm
  and combat versions at the same BPM and key and crossfade them. Music on self-serve plans covers indie games only:
  tell the user.
- **Post**: ffmpeg via `pixelriver run --app ffmpeg` for trims, fades and `loudnorm=I=-16:TP=-1.5:LRA=11` on music;
  then `pixelriver audio levels` until nothing is flagged. Choose between generated, CC0 (Kenney, freesound CC0) and
  synthesized sounds for a family with `pixelriver bakeoff`.
- Does not work in a browser: true geometric acoustics and per-voice DSP at console scale; use zone reverbs, a raycast
  low-pass and voice caps instead. iOS may mute Web Audio with the ring switch unless
  `navigator.audioSession.type = 'playback'` is set where supported.
