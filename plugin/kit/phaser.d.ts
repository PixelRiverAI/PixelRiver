// Types for phaser.js: the Phaser 4 binding. Phaser is not imported (the binding only uses the game object).

/** Call right after `new Phaser.Game(config)`. Under the kit it owns the clock; in production it only tracks game time. */
export declare function startPhaser(game: unknown, opts?: { update?: (dtMs: number) => void; fixedDtMs?: number }): void;
