// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// Boot: build code-drawn textures (and load files with this.load.* in preload() if the game has
// any), then hand over to the flow, which shows the title.

import Phaser from 'phaser';
import { flow } from '../core/flow';
import { makeTextures } from './art';
import { setReady } from '../playtest/index.js';

export class BootScene extends Phaser.Scene {
  constructor() {
    super('Boot');
  }

  create(): void {
    makeTextures(this);
    flow.ready();
    setReady(true); // the playtest kit may now pause the clock for a scripted run
  }
}
