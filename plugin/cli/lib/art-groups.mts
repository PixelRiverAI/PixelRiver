const group = <const Id extends string>(id: Id, ...words: string[]) => ({ id, words });

/** What art can be, in the order of the app. The first tag of a pack names its group, because installed apps
 * refuse a feed with a word they do not know. The words help a search, and tell where a pack without one belongs.
 * The app sorts by the same table, so change both or neither. */
export const ART_GROUPS = [
  group('characters', 'character', 'hero', 'player', 'friend', 'companion', 'animal', 'pet', 'person'),
  group('enemies', 'enemy', 'monster', 'villain', 'opponent', 'creature'),
  group('things', 'thing', 'item', 'object', 'prop', 'pickup'),
  group('ground', 'floor', 'tile', 'block', 'terrain', 'land'),
  group('skies', 'sky', 'background', 'backdrop', 'scenery'),
  group('sounds', 'sound', 'noise', 'effect', 'sfx'),
  group('music', 'song', 'tune', 'melody', 'soundtrack', 'track'),
];
/** A sound of this length or longer is music. */
export const MUSIC_FROM_MS = 15_000;
