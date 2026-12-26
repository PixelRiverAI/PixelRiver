/** Plain game data shared by Studio, Editor and Workshop. A source here is a checked Home media address, never a project path. */
export type GameView = {
  id: string;
  name: string;
  kind: 'image' | 'sprite' | 'tiles' | 'model';
  src: string | null;
  at?: string;
  fileId?: string;
  digest?: string;
  columns?: number;
  rows?: number;
  frames?: number;
  fps?: number;
  labels?: string[];
};

export type GameProperty = {
  id: string;
  name: string;
  value: string | number | boolean;
  min?: number;
  max?: number;
  step?: number;
  choices?: string[];
  unit?: string;
};

/** Older receipts describe the entire input or output in one line. */
export type StageValues = string | Record<string, string | number | boolean>;

/** A game-authored receipt. Replay is guidance for the agent, never an executable action. */
export type GameStage = {
  name: string;
  tool?: string;
  version?: string;
  input: StageValues;
  operation: string;
  output: StageValues;
  replay?: string;
  run?: string;
  estimate?: { amount: number; unit: string };
};

/** One input of the declaring object. Steps index its own history, starting at one. */
export type GameUse = {
  object: string;
  role?: string;
  instances?: string[];
  count?: number;
  steps?: number[];
};

/** All affected inputs of a consumer. Unmapped means at least one input has no declared step list. */
export type GameImpact = { id: string; via: string[]; depth: number; steps: number[]; unmapped: boolean };

export type GameScope = { scope: 'all' | 'instance' | 'consumer'; target?: string };
export type ObjectScope = GameScope & {
  object: string;
  revision: string;
  /** The selected sprite or image as reviewed. Older briefs and requests without a picture omit this. */
  reviewed?: { view: string; digest: string };
};

export type GameObject = {
  id: string;
  name: string;
  type: string;
  description?: string;
  instances?: string[];
  entity?: string;
  related: string[];
  uses?: GameUse[];
  comparison?: { name: string; property: string; before: string; after: string };
  views: GameView[];
  properties: GameProperty[];
  stages: GameStage[];
};

export type GameCatalog = {
  objects: GameObject[];
  issues: string[];
  revision?: string;
  look?: {
    name?: string;
    references: { object: string; view: string; digest: string; state: 'current' | 'changed' | 'missing' }[];
    error?: string;
  };
};
