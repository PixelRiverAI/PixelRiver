import type { GameImpact, GameObject, GameScope } from './game-object-data.d.mts';

export declare const objectImpact: (objects: GameObject[], id: string, only?: GameScope) => GameImpact[];
