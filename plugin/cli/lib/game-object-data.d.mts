/** Plain game data shared by Studio, Editor and Workshop. A source here is a checked Home media address, never a project path. */
export type GameView = {
  id: string;
  name: string;
  kind: 'image' | 'sprite' | 'tiles' | 'model';
  src: string | null;
  at?: string;
  fileId?: string;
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
};

export type GameObject = {
  id: string;
  name: string;
  type: string;
  description?: string;
  instances?: string[];
  entity?: string;
  related: string[];
  views: GameView[];
  properties: GameProperty[];
  stages: GameStage[];
};

export type GameCatalog = { objects: GameObject[]; issues: string[] };
