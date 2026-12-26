// What an aspect's name says about it, shared by bake-offs (its audio kind when `bakeoff new` has no --kind) and
// `pixelriver wiki lint` (which aspects need a Look breakdown on art/direction.md). No imports: lint loads it without the
// bake-off machinery.

/** The kinds of an audio bake-off (bakeoff.json `kind`, or its candidates' kinds). */
export const AUDIO_KINDS = Object.freeze(['sfx-gen', 'music-gen', 'voice-tts']);
/** Capability kinds that generate images. */
export const IMAGE_KIND_RE = /^(?:image-gen|image-edit|sprite|texture)/;

/**
 * Audio aspects by name (a whole word between dashes): `sfx`, `jump-sfx`, `menu-music`, `music`, `bgm`, `voice`,
 * `jingle`, `ambience`, `light-chimes`, `stinger`, `fanfare`, `vo`… An aspect named like this gets its audio kind when
 * `bakeoff new` has no --kind.
 */
const AUDIO_ASPECT_WORDS: readonly (readonly [RegExp, string])[] = Object.freeze([
  [/(?:^|-)(?:sfx|sound|sounds|sound-effects?|ambience|ambiences|ambient|ambiance|soundscape|soundscapes|chime|chimes|stinger|stingers|foley)(?:-|$)/, 'sfx-gen'],
  [/(?:^|-)(?:music|bgm|jingle|jingles|soundtrack|soundtracks|fanfare|fanfares|theme-song|theme-songs)(?:-|$)/, 'music-gen'],
  [/(?:^|-)(?:voice|voices|voiceover|voiceovers|voice-over|narration|vo)(?:-|$)/, 'voice-tts'],
]);
/**
 * Words that name audio only beside words that say where it plays (`title-theme`, `boss-theme`, `menu-loop`,
 * `act1-track`, `victory-sting`, `score`), never beside a visual word (`ui-theme`, `race-track`, `score-hud`).
 */
const AUDIO_MAYBE_RE = /^(?:theme|themes|loop|loops|track|tracks|score|sting|stings|tune|tunes)$/;
const AUDIO_PLACE_RE = /^(?:title|menu|main|boss|midboss|level|levels|act|acts|act\d+|stage|world|zone|area|battle|fight|victory|defeat|win|lose|game|over|gameover|end|ending|credits|intro|outro|opening|shop|pause|final|night|day|calm|tense|chase|combat|explore|exploration|overworld|dungeon|cave|town|\d+|[a-z]?\d+)$/;
/** The audio kind an aspect's name implies, or null. */
export function audioKindOf(aspect: unknown) {
  const name = String(aspect).toLowerCase();
  const sure = AUDIO_ASPECT_WORDS.find(([re]) => re.test(name))?.[1];
  if (sure) return sure;
  const parts = name.split('-').filter(Boolean);
  return parts.some((p) => AUDIO_MAYBE_RE.test(p)) && parts.every((p) => AUDIO_MAYBE_RE.test(p) || AUDIO_PLACE_RE.test(p)) ? 'music-gen' : null;
}
