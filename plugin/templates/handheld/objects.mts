import { LevelMap } from './player-sdk/level.mts';
import type { Field, Guide, Obj } from './player-sdk/types.mts';

// Shared by the build and the running game. Never include a player's progress here.

const number = (label: string, value: number, min: number, max: number, step = 1, unit?: string): Field =>
  ({ type: 'number', label, value, min, max, step, ...(unit && { unit }) });
const color = (label: string, value: string): Field => ({ type: 'color', label, value });

// A movement is a strip of square pictures side by side and four settings that say how it runs.
// The slot leaves out frames and width, so that a strip of any length fits.
const movement = (name: string, pictures: number, speed: number): Record<string, Field> => ({
  [name]: { type: 'text', label: 'Pictures', value: '', asset: { kind: 'sprite', height: 64, tileWidth: 64, tileHeight: 64 } },
  [name + 'Frames']: number('Number of pictures', pictures, 1, 64),
  [name + 'Speed']: number('Pictures a second', speed, 1, 24),
  [name + 'Loop']: { type: 'enum', label: 'Repeat', value: 'loop', options: ['loop', 'bounce', 'once'] },
  [name + 'Hold']: { type: 'text', label: 'Pictures that stay longer', value: '', max: 120 },
});

// One object for each moment with a sound. An empty file plays the sound the game makes itself.
const sound = (id: string, label: string): Obj => ({ id, kind: 'sound', label, fields: {
  file: { type: 'text', label: 'Sound', value: '', asset: { kind: 'audio' } },
  loudness: number('Loudness', 80, 0, 100, 1, '%'),
  pitch: number('Higher or lower', 0, -12, 12),
  start: number('Start', 0, 0, 60, .01, 's'),
  end: number('End', 0, 0, 60, .01, 's'),
} });

export const settings: Obj[] = [
  { id: 'finish', kind: 'rule', label: 'Wish', tools: [{ id: 'double', label: 'Double goal' }], fields: {
    goal: number('Stars to collect', 5, 2, 12),
    again: number('Stars come back after', 8, 2, 60, 1, 's'),
    touch: { type: 'enum', label: 'The moth touches you', value: 'star', options: ['star', 'start', 'nothing'] },
  } },
  { id: 'hero', kind: 'player', label: 'Pim', fields: {
    x: number('Start across', 3, 0, 23), y: number('Start down', 7, 0, 13),
    color: color('Coat', '#E8604C'), ...movement('walk', 4, 8),
    speed: number('Walking speed', 4, 1, 10, .5, 'squares a second'),
    leap: number('Leap length', 3, 1, 6, .5, 'squares'),
  } },
  { id: 'moth', kind: 'enemy', label: 'Moth', fields: {
    x: number('Start across', 11, 0, 23), y: number('Start down', 6, 0, 13),
    color: color('Wings', '#9A7BD0'),
    way: { type: 'text', label: 'Way', value: '0,0;6,-1;6,4', max: 250 },
    speed: number('Flying speed', 2, 0, 10, .5, 'squares a second'),
  } },
  { id: 'star', kind: 'target', label: 'Star', fields: {
    color: color('Starlight', '#FFD15C'),
    image: { type: 'text', label: 'Picture', value: '', asset: { kind: 'image' } },
  } },
  sound('caught', 'Star caught'),
  sound('granted', 'Wish granted'),
];

const stars = [[6, 7], [7, 4], [3, 11], [13, 3], [18, 5], [20, 11]];

/** The level of a new game. A dot is an empty square. The game asks the same rows what is in the way. */
export const newLevel = () => new LevelMap({
  width: 24, height: 14, extras: true, spares: 1,
  layers: [
    { id: 'meadow', label: 'Meadow', depth: 10, tiles: [
      { code: 'P', label: 'Path', color: '#7A74A6' },
      { code: 'F', label: 'Flowers', color: '#F2A6C0' },
      { code: 'W', label: 'Pond · leap over it', color: '#4E8FCB' },
    ], rows: [
      '........................',
      '....F...........F.......',
      '..................FF....',
      '......WWW...............',
      '.....WWPWW....F.........',
      '......WWW...........F...',
      '..F.....................',
      '..PPPPPPPPPPPP..........',
      '.............PPP........',
      '....F..........PPPPPP...',
      '..........F.........P...',
      '......WWWW..........P...',
      '.....WWWW....F......PP..',
      '........................',
    ] },
    { id: 'woods', label: 'Woods', depth: 20, tiles: [
      { code: 'T', label: 'Tree · in the way', color: '#2F7A6B' },
      { code: 'S', label: 'Stone · leap over it', color: '#A9A6C9' },
    ], rows: [
      'TTTTTTTTTTTTTTTTTTTTTTTT',
      'TT....T.....TT......TTTT',
      'T...........T..........T',
      'T......................T',
      'T............S.........T',
      'T..........S.....T.....T',
      'T......................T',
      'T......................T',
      'T....TT................T',
      'T.....T.....S....S.....T',
      'T..S..........TT.......T',
      'T.............T........T',
      'TT........T...........TT',
      'TTTTTTTTTTTTTTTTTTTTTTTT',
    ] },
  ],
  // Two more stars wait switched off, so that a player can add some.
  sprites: Array.from({ length: 8 }, (_, i) => ({
    id: 'star-' + (i + 1), label: 'Fallen star ' + (i + 1), palette: 'Fallen star', color: '#FFD15C',
    x: stars[i]?.[0] ?? 0, y: stars[i]?.[1] ?? 0, layer: 'woods', enabled: i < stars.length,
  })),
});

/** All that can be changed, as a new game has it. The build writes it to objects.json. */
export const defaults: Obj[] = [...settings, ...newLevel().objects()];

/** How the editor on a device sorts and names all of it. See pixelriver guide handheld-editor. */
export const guide: Guide = {
  sections: {
    finish: 'rules', hero: 'look', 'hero/x': 'place', 'hero/y': 'place', 'hero/speed': 'moves', 'hero/leap': 'moves',
    moth: 'moves', 'moth/x': 'place', 'moth/y': 'place', 'moth/color': 'look',
    star: 'look', caught: 'sound', granted: 'sound',
  },
  stars: ['finish/goal', 'hero/speed', 'hero/leap'],
  about: { star: ['Fallen star'], caught: ['Fallen star'], finish: ['Fallen star', 'moth'] },
  words: {
    'finish/touch': { options: { star: 'You drop a star', start: 'Back to the start', nothing: 'Nothing happens' } },
    'hero/walkLoop': { options: { loop: 'Again and again', bounce: 'Back and forth', once: 'Once' } },
  },
  clips: { hero: [{ id: 'walk', label: 'Walk', slot: 'walk', frames: 'walkFrames', speed: 'walkSpeed', loop: 'walkLoop', hold: 'walkHold' }] },
  sounds: settings.filter(o => o.kind === 'sound').map(o => ({ object: o.id, label: o.label,
    slot: 'file', loudness: 'loudness', pitch: 'pitch', start: 'start', end: 'end' })),
  ways: { moth: 'way' },
  // No change moves Pim or takes his stars away. Only a new start place needs a new start.
  keepsRun: true, restarts: ['hero/x', 'hero/y'],
};
