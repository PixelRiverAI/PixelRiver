// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// The one door to the playtest kit (src/playtest/): every other file imports the kit's names from here, so a stack
// without a kit gives this one file its own version. The kit is dev-only; production builds drop it.

export { defineEditor, defineKnobs, definePlaytest, EDITOR_BUILD, emit, now, random, removeEditor, setReady, startLoop } from '../playtest/index.js';
