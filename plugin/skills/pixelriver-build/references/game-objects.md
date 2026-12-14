# Game objects in Studio, Workshop and Editor

When a player would point to a thing as a whole, give it a stable identity. A character can own several
sprites, abilities and a controller. A tileset can own its atlas, movement rules and collision data. A level
can bring together a scene, lighting and spawns. Start from the change the owner might ask for.

## Plan the two views together

1. Decide which objects the owner will look for, which parts belong together and which parts deserve their
   own page. Keep the same IDs when names, art and implementation change. Link shared pieces through
   `related` so a change to a shared tileset can be checked against every level that uses it.
2. Pick the most useful first view for Workshop. A running hero benefits from a pose strip. A terrain author
   needs a selectable atlas. For a 3D level pair an orbitable model with an overhead map. A data-only object
   can start with properties and stages. Keep controls to the decisions someone can usefully make.
3. In [Editor](pixelriver-editor.md), wire the live instance through `defineEditor`, placement, type menus,
   properties and its save destination. Use `defineKnobs` for shared tuning. Expose game-specific operations
   such as testing a dash, showing collisions or rebuilding paths as actions or panels in the game.
4. Build the object. Reuse available recipes for the steps they cover. For a missing operation, implement a
   small game-side transform, use a suitable tool or make a manual edit. Record what actually happened after
   each step. Keep normal receipts, provenance and approvals, including `pixelriver made` where applicable.
5. Verify both views and the round trip. Select the live instance, inspect the corresponding view in Workshop,
   try a change, return to Editor and check the affected behavior. Recheck related objects after applying it.

## Declare the catalog

Commit `pixelriver/objects.json` in the game. The example below assumes the named public files exist and
shows sample stage records. Replace them with the game's own inputs, operations, outcomes and checks.

```json
{
  "objects": [
    {
      "id": "scout",
      "name": "Scout",
      "type": "Character",
      "entity": "player-1",
      "description": "A fast runner who crosses shallow water with a short dash.",
      "related": ["crossing"],
      "views": [
        { "id": "run", "name": "Run", "kind": "sprite", "src": "actors/scout-run.png", "columns": 4, "rows": 2, "frames": 8, "fps": 12 },
        { "id": "face", "name": "Portrait", "kind": "image", "src": "actors/scout.png" }
      ],
      "properties": [
        { "id": "speed", "name": "Speed", "value": 6, "min": 2, "max": 10, "step": 0.5, "unit": "m/s" },
        { "id": "dash", "name": "Can dash", "value": true },
        { "id": "trail", "name": "Dash trail", "value": "Dust", "choices": ["Dust", "Spark", "Off"] }
      ],
      "stages": [
        {
          "name": "Align poses",
          "tool": "Sprite packer",
          "operation": "Align and pack poses",
          "input": { "Poses": 8, "Cell": "32 × 32 px", "Foot row": 29, "Columns": 4 },
          "output": { "Sheet": "128 × 64 px", "Rows": 2 },
          "replay": "Repack the source poses with the same foot anchor. Check contact on frames 1 and 5."
        }
      ]
    },
    {
      "id": "banks",
      "name": "River banks",
      "type": "Terrain",
      "related": ["crossing"],
      "views": [
        { "id": "atlas", "name": "Terrain tiles", "kind": "tiles", "src": "tiles/banks.png", "columns": 2, "rows": 2, "labels": ["Grass", "North bank", "South bank", "Water"] }
      ],
      "properties": [{ "id": "wade", "name": "Allow wading", "value": false }],
      "stages": [
        {
          "name": "Map collision",
          "input": { "Cells": 4, "Banks": 2, "Water walkable": false },
          "operation": "Build the collision mask",
          "output": { "Walkable banks": 2, "Gaps at seams": 0 },
          "replay": "Rebuild the mask after changing tile order. Verify the dash clears water and walking stops."
        }
      ]
    },
    {
      "id": "crossing",
      "name": "Stone crossing",
      "type": "Level",
      "related": ["banks", "scout"],
      "views": [
        { "id": "scene", "name": "Level", "kind": "model", "src": "levels/crossing.glb" },
        { "id": "spawns", "name": "Spawn map", "kind": "image", "src": "levels/spawns.webp" }
      ],
      "properties": [{ "id": "fog", "name": "Fog density", "value": 0.3, "min": 0, "max": 1, "step": 0.05 }],
      "stages": [
        {
          "name": "Place encounters",
          "input": { "Spawn count": 3, "Mask": "River", "Avoid": "Dash landing zone" },
          "operation": "Check paths to both banks",
          "output": { "Reachable spawns": 3, "Clear landings": 2 },
          "replay": "Recheck the landing bounds after speed changes. Review enemy sight lines in Editor."
        }
      ]
    }
  ]
}
```

- Each object requires `id`, `name` and a game-defined `type`. IDs use up to 64 letters (A–Z, a–z), digits,
  underscores or dashes, beginning with a letter or digit. Object IDs are unique across the game.
  View IDs and property IDs are unique within their own list. `related` holds other object IDs.
- View sources use forward slashes relative to `public/`. Use ordinary local files without links. Images
  accept PNG, JPEG, WebP and GIF up to 32 MiB. Models use one self-contained GLB up to 128 MiB with a
  JSON chunk up to 4 MiB. Keep the
  catalog under 1 MiB, with up to 512 objects, 16 views per object and up to 1,024 distinct media files
  totaling 256 MiB. Export lighter previews when the full game exceeds that budget.
- Sheets run left to right, top to bottom. Use equal-sized cells, 1–128 columns and rows, up to 4,096 cells.
  `frames` defaults to the whole sheet. `fps` defaults to 12 and accepts integers from 1 to 60. Tile
  `labels` follow that same cell order. For irregular atlases, export a uniform preview and record the mapping.
- Each property takes a number, boolean or short string. For a slider include both `min` and `max`, optionally
  a positive `step` that reaches the current value from `min`. For a menu supply up to 32 distinct `choices`
  including the current string value. Generate
  the catalog values from gameplay data where possible. Update them after saving changes to the source of truth.
- Each stage takes `name`, `input`, `operation` and `output`. Give it a short action name. Identify the
  actual `tool` (provider, app or script, up to 80 characters) and its `version` when known (up to 64).
  Keep `operation` short, like “Text to 3D”. Record the actual `input` settings and measured `output`
  as separate maps of 1–24 named values. Use readable labels up to 64 characters and values that are
  numbers, booleans or single lines of up to 2,000 characters. Include units and the prompt when safe.
  Leave secrets, signed URLs, private identifiers and unknown settings out. Older single-line input and
  output descriptions still work. When revising an object, refresh the record and views together.
  `run` can name an actual recipe run ID. Use `replay` for guidance, including what needs a person, a service
  or a new decision. These fields describe the work and never execute. Keep up to 64 properties, 64 stages
  and 64 related IDs per object. Use short single-line text.

## Connect the live instance

Editor matches each catalog object's ID to the stable ID returned by `entities.list()`. When these differ,
set `entity` to the live ID, as a string even for numeric IDs. Only one catalog object may bind each entity.
For repeated placements on a map, keep the shared object and add up to 512 other stable IDs in
`instances`, for example `"instances": ["pearl-1", "pearl-2"]`. Leave out the primary ID. Editor opens a
placement in the current scene and a request from that selection identifies the instance. Distinguish
changes to that placement from changes to the shared model, sprite sheet or tuning.
For the scout, merge these fields into the existing editor declaration in the game.

```js
// In types.scout.props
const poseProps = {
  workshopView: { value: "run", readOnly: true },
  workshopFrame: { value: 1, type: "int", readOnly: true }
}

// In entities.get(id), return these with the other scout properties.
const pose = {
  workshopView: scout.clipId,
  workshopFrame: scout.frameIndex + 1
}
```

`workshopView` names the view ID. `workshopFrame` is the one-based frame or tile. For animated models
use `workshopClip` (action name) and `workshopTime` (integer milliseconds) instead. Report the current
pose from the game when selected. Keep the declaration and its getters together.

## Follow up on a request

Workshop property edits are proposals. Read the request with the object and selected view, frame, tile or
stage. Compare the proposed values to the latest game state. If the owner asks to change just pose 4,
preserve the other poses, timing and origin unless the change requires otherwise. For a shoreline tile,
check its neighbors, mask and movement rules. For a level, check navigation and spawn visibility in play.
Apply approved changes at their real source, regenerate dependent previews, update the recorded steps
and report the checks through the original request.
