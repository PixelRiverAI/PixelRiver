# Level design and readability lens

Level design owns where the player goes, what they can do at each spot, and how they know it: the path, the spaces
for play, the metrics and the teaching. Without it a beautiful scene is a maze or a hallway, and the player searches
or fights the space instead of the game.

## Critical areas of focus

1. **Critical path readability**: from any point the way forward is identifiable within 2-3 seconds of looking; at
   least two cues (light, color, shape, motion) point at it.
2. **Affordance language**: every interactive kind (climbable, breakable, pickup, door, hazard) has one consistent
   visual rule used in every scene, with no false positives on non-interactive props.
3. **Landmarks and wayfinding**: one large, unique form per space visible from most of it, plus a global landmark
   visible from multiple spaces, so the player knows where they are and where they have been.
4. **Sightlines and reveals**: each space opens with a framed view of its goal or set piece; reveals happen through
   a controlled opening (doorway, crest, corner) at a planned moment.
5. **Metrics**: every gap, ledge, cover piece and corridor follows the game's measured metrics (from the character's
   real jump, height and speed), never eyeballed per room.
6. **Cover design**: cover comes in two heights (half and full) at consistent sizes and spacing, so the player can
   always reach the next piece in 1-2 seconds of movement under fire.
7. **Combat arenas**: each fight space has 2-3 routes, flanks for both sides, a high ground with a cost, and a
   readable retreat; enemies enter from visible spawn points, not behind the player.
8. **Pacing beats**: tension and release alternate; a combat or challenge beat of 1-3 minutes is followed by 20-60 s
   of calm (exploration, story, reward) before the next.
9. **Gating and teaching**: each mechanic is introduced safely, tested, combined and then twisted; gates (locked door,
   ability check) are visible before they open.
10. **Breadcrumbing**: pickups, lights, enemies or moving elements lead the eye and feet along the route in steps of
    5-15 m, ending at the next landmark or goal.
11. **Orientation recovery**: dead ends are short and pay off with a reward; a player who turns around sees the way
    back framed, and one-way drops are clearly one way.
12. **Readable hazards**: every danger zone is marked before it harms (color, light, VFX, sound) and has a clear
    edge the player can judge from the gameplay camera.

## Critical techniques

- **Leading lines**: floor seams, pipes, cables, railings, curbs and light strips converging on the goal. The detail:
  align them with the camera's view direction so the eye slides along them.
- **Lighting the path**: the critical path is 1-2 stops brighter or a warmer temperature than side areas; exits get a
  pool of light. The detail: the brightest thing in the frame should be the goal or the next step, not decoration.
- **Color coding (yellow paint and its kin)**: one accent color marks climbable or interactive edges (paint, tape,
  cloth, wear). The detail: use it only on interactive things, everywhere, or the rule breaks.
- **Shape language for affordance**: ledges with a lip and a clean top, breakables with cracks and a distinct
  material, pickups that float, spin or glow. The detail: decide the rule once and write it in the wiki.
- **Weenies (Disney landmarks)**: a tall, unique, lit form at the end of a route that pulls the player toward it.
  The detail: show it early, hide it, then reveal it closer.
- **Framing and reveals**: doorways, arches and crests that frame the next goal as the player passes. The detail:
  stop the camera's view on a narrow opening first, then widen; the reveal lands in under 1 s of rounding the corner.
- **Gating with visible goals**: show the destination before the path to it (a platform across a gap). The detail:
  seeing the goal first turns "where do I go" into "how do I get there".
- **Breadcrumb trails**: coins, ammo, light pools or a fleeing creature placed at 5-15 m steps along the route. The
  detail: the last crumb sits at the goal so the trail ends in a reward.
- **Metrics gym**: a test level with every gap, ledge, cover and corridor at its standard size. The detail: build it
  before any real level and keep it as the reference for every room.
- **Standard metrics (third-person, 1.8 m character)**: half cover about 1.0-1.1 m (waist), full cover 1.8-2.2 m,
  cover pieces 2-4 m wide and 3-8 m apart; corridors 2.5-3 m solo, 4-6 m for combat; doors 1.2-2 m wide; jump gaps
  at 70-80% of max jump distance for safe jumps and 90-95% for skill jumps; climbable ledges clearly inside grab
  reach and blocking walls clearly above it, never within 20 cm of the limit. The detail: replace these numbers with
  the game's own measured ones.
- **Kishotenketsu teaching**: introduce a mechanic safely, develop it, twist it, then combine it. The detail: each
  step adds one variable; never introduce two new things in the same beat.
- **Combat arena shape**: a figure-eight or loop layout with cover on flanks and an elevated position. The detail:
  give enemies cover too, place their entrances in view, and keep one line of sight to the exit.
- **Pacing graph**: plot intensity over time across the level and check for peaks and valleys. The detail: the
  biggest peak sits at 70-85% of the level, followed by a short release before the end.
- **Choke points and gates**: narrow spaces before arenas so the player enters at a known spot with a framed view.
  The detail: a choke is also a save, a breather and a reveal point.
- **Negative space for readability**: keep the play space clear of noise so interactive elements pop. The detail:
  dress the boundaries heavily and the playable center lightly.

## How a lead works

1. Write the level beats: goals, mechanics taught, pacing graph, set pieces.
2. Paper or top-down map: routes, landmarks, sightlines, arenas, gates and the critical path.
3. Gray-box at measured metrics; play it start to end with placeholder enemies and pickups.
4. Path readability pass: leading lines, lighting, color coding, breadcrumbs; fix every spot a tester hesitated.
5. Combat tuning: cover spacing, spawn visibility, flank routes; play each arena at least five times.
6. Hand off to art with metrics locked and the readability cues listed as must-keeps.
7. Art pass review: check that dressing did not block paths, hide affordances, or add false positives.
8. Review habits: blind playtest (watch a fresh player and log every stop or wrong turn), grayscale capture (the path
   still reads in value), top-down overlay (routes and sightlines), play at speed, and A/B against the target's path
   cues crop by crop.

## Failure tells

- Player stops and spins the camera at a junction: no lead cue on the critical path.
- Decoration brighter or more saturated than the exit: path lighting and accent color misused.
- A climbable-looking ledge the player cannot climb: affordance rule broken by set dressing.
- Cover at odd heights (chest-high but not full) or spaced too far apart: no metrics.
- Enemies spawning behind the player or out of sight: arena entrances not designed.
- Corridors 1.5 m wide in a third-person game: camera clipping, no metrics gym.
- Flat intensity all level long: no pacing beats or breathers.
- New mechanic introduced inside a combat encounter: teaching order skipped.
- No landmark: every room looks the same and the player loses orientation.
- Hazards that look like the floor until they hurt: danger not marked before harm.
- Long dead ends with nothing in them: orientation and reward ignored.

## Judging against the target

Crop with `pixelriver zoom` the same rects from target and capture: (a) the exit or goal and its light, (b) the path
from the player to it, (c) cover and interactive pieces near the player, (d) the landmark. Measure: the goal's value
and saturation vs the frame average (sample hex; the goal should be among the 10% brightest or the accent color), the
count of lead cues pointing at the goal, cover heights as a fraction of the player's height (half about 0.55-0.6, full
above 1.0), corridor width in player widths, and whether the landmark's silhouette is in frame and matches the target.
A grayscale `pixelriver compare` checks the path reads in value alone. Score 0-10: 10, a level design lead signs it
off beside the target (path, affordances, cover and landmark read as the target's); 7, the path reads with one weak
cue or a cover metric off; 4, the space exists but the way forward or the affordances read wrong; 0, no readable path.
A gap line names the region, the cue and the fix: "exit door at 0.3 brightness, no lead; target has a lit doorway and
yellow-painted rails; add a warm spot light over the door and paint the rail tops in the accent yellow".

## Making it in PixelRiver

- **Metrics from the game**: read jump height and distance, run speed and character height from the game's own tuning
  constants; write them into the wiki as the level metrics, and build a metrics gym as a setup scenario.
- **Gray-box**: three.js `BoxGeometry` in meters with simple colliders, or Phaser tilemaps sized to the tile grid;
  play it with `pixelriver playtest` and commit scenarios that walk the critical path (`pixelriver scenario run`
  proves the route stays passable after art passes).
- **Readability checks**: capture the target framing and a grayscale pass with `pixelriver compare` and
  `pixelriver sheet`; measure goal brightness with `pixelriver zoom` crops.
- **Path lighting**: three.js `SpotLight` or `PointLight` over exits, warmer than the fill; light strips as
  emissive meshes with bloom from the postprocessing library tuned to hit only emissives.
- **Affordance markers**: one accent material (paint stripe texture or emissive edge) applied by code to every object
  tagged climbable or interactive, so the rule is enforced by data, not by hand.
- **Landmarks and weenies**: a hero asset made with Meshy or Tripo (via `pixelriver http`) from a `pixelriver image`
  render that used a target crop as --ref, or a Blender model by script (`pixelriver run --app blender`), lit to stand
  out against the sky.
- **Breadcrumbs and pacing**: pickups and enemy placement in data (JSON or arrays), placed along the path at 5-15 m
  steps; log beat times with the playtest kit's declared objectives to check the pacing graph.
- **2D (Phaser or canvas)**: camera look-ahead toward the goal, parallax landmarks on a back layer, accent tiles for
  interactive edges, and arrows or light cones only where the target uses them.
- **Browser limits**: no navmesh editor; author routes and spawn points as data and check reachability with scenarios.
  Keep the gray-box scale identical to the art scale so no metrics drift.
