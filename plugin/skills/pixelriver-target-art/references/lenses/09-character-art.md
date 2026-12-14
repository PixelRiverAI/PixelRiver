# Character art lens

Character art owns every body in the scene: who the player is, what each enemy does, and how fast the eye can tell
them apart. Without it the scene shows mannequins. Roles blur, threats hide in the background, and the target's
characters become generic stand-ins that read as placeholder art.

## Critical areas of focus

1. **Silhouette at gameplay distance.** Each role reads as a flat black shape at its real on-screen size (often
   1/8-1/12 of frame height). Player, grunt, heavy and elite differ in mass, outline or a signature shape, not in
   texture detail.
2. **Proportions and stylization.** Head-to-body ratio matches the target: realistic 7-7.5 heads, heroic 8,
   stylized action 5-6, chibi 2-3. Hands, feet and heads get pushed 10-20% larger when the camera is far.
3. **Costume design and gear logic.** Every piece has a job and a way to attach (straps, buckles, clips, seams).
   Gear sits where a body can carry it: pouches on the belt and chest, nothing floating, nothing blocking a joint.
4. **Color blocking and role readability.** About 60/30/10 split of main, secondary and accent per character. The
   player owns one accent hue no enemy uses. Enemy factions share a palette; rank changes value or trim.
5. **Value structure.** Body masses separate at a squint: at least 2-3 value steps between torso, legs and head.
   The face or visor is the highest contrast spot on the character.
6. **Material separation.** Cloth, leather, metal, skin and plastic read as different under the scene's light,
   mostly through roughness: skin 0.45-0.6, cloth 0.8-0.95, leather 0.5-0.7, painted metal 0.4-0.6, bare metal
   metalness 1 with roughness 0.25-0.45.
7. **Faces and hands at distance.** Features simplified to big planes: brow shadow, nose plane, jaw, eye whites or
   visor glow. Hands posed and readable as hands, never mitts with fused fingers.
8. **Pose and attitude.** The idle and rest pose show character: weight on one leg, weapon carried a set way,
   chest and shoulders angled. A straight A-pose in the shipped game is a failure.
9. **Topology and deformation.** Clean edge loops at shoulders, elbows, knees, hips and knuckles (3 loops per
   bending joint) so the mesh bends without collapsing or candy-wrapping. Judge it on the grey close-ups of
   `pixelriver rig check`, never on a zoom of a play-size capture.
10. **Polygon and texture budgets.** Web hero 15-40k triangles, enemy 6-20k, crowd 1.5-5k. Hero 2048 px atlas,
    enemies 1024 px, texel density matching the environment at the gameplay camera.
11. **LOD for skinned meshes.** A hand-built or flat-color mesh: LOD1 at about 50%, LOD2 at 25%, on one shared
    skeleton, switching at fixed screen heights. A rigged generated character ships one mesh at its triangle budget
    and saves at distance with an impostor or a lower animation update rate. Skin weights max 4 influences per
    vertex, normalized.
12. **Outfit stages and variants.** Variants share one skeleton and base mesh. Swaps (helmet, armor tier, color
    set) change silhouette or value, not only hue, so a variant still reads in grayscale.

## Critical techniques

- **Silhouette thumbnails**: fill each character black at 64-128 px tall, line them up and cover the names. If
  two can be confused, change a big shape (shoulder pads, helmet crest, backpack), never a decal.
- **Shape language per role**: circles for friendly or soft, squares for sturdy or tanky, triangles for fast or
  dangerous. Apply it to the overall mass first, then repeat it in details (visor cut, pauldron edge).
- **Primary/secondary/tertiary forms**: block the big masses first, then medium gear, then small detail. Small
  detail never breaks up a primary form; at gameplay distance only the first two exist.
- **Big-medium-small rhythm**: alternate busy zones (chest rig) with rest zones (plain trousers). Even detail
  everywhere turns to noise at distance.
- **Color blocking by role**: one hue family per faction plus the player's accent. Test it in a desaturated copy,
  then with a deuteranopia filter.
- **Gradient mapping on the body**: darken 10-20% toward the feet and lighten toward the head so the eye goes up
  to the face. Painters call it a top-down value ramp.
- **Accent placement near the face**: put the accent (scarf, visor, collar trim) at the head and hands, where the
  player looks during action.
- **Roughness-led material breakup**: separate materials by roughness and specular first, albedo second. Two
  materials of the same color still read when one is matte and one is sheen.
- **Baked AO and cavity in albedo (light)**: a 10-20% multiply AO and cavity pass in stylized albedo keeps forms
  readable when real-time AO is off. Never in a realistic PBR albedo.
- **Face planes and eye sockets**: carve a darker socket and brow shadow even on simple faces; it survives
  distance and keeps the face from going blank.
- **Exaggerated hands**: scale hands 10-15% up on stylized characters and pose fingers in clear groups (thumb,
  index, the other three).
- **Image-to-3D cleanup**: get the face budget from the provider (a triangle target at generation, or its
  retopology), regenerate fused fingers or broken symmetry, and remove baked lighting from the albedo (delighting).
  Never decimate or remesh a textured download locally: the baked maps stop matching the surface.
- **Delighting**: generated albedo often carries baked highlights and shadows. Flatten with a high-pass and a
  levels pass, or regenerate the texture from flat-lit input, before it meets the scene's real lights.
- **Rig-ready rest pose**: model or generate in A-pose (arms 30-45 degrees down) with slightly bent elbows and
  knees, feet shoulder width, fingers spread (rigs with finger bones). It skins and retargets cleaner than a T-pose.
- **Hands that hold**: a rig whose hands stop at the wrist (Meshy's 24 joints) cannot close on a grip. Before
  anything is held, pick finger bones, a loose-fist pose or a hand-with-object mesh (`pixelriver model check` warns
  no-finger-bones when the asset page has a "Holds:" line).
- **Modular outfit kit**: split head, torso, arms, legs, gear on one skeleton; hide the body under clothes to
  avoid poke-through and save triangles.
- **Rim and value separation from background**: check the character against the actual floor and wall values of
  the scene; if they match, the costume changes, not the lighting.

## How a lead works

1. Pull the target's characters into crops (`pixelriver zoom`) at real size. Note role, silhouette, palette, ratio.
2. Silhouette pass: draw or generate black-shape thumbnails for every role and confirm they separate at 1/10 frame.
3. Value and color block: flat colors only, three to five values per character, accent placed. Test grayscale.
4. Proportion pass against the target, measured in heads, beside the environment's doors and railings.
5. Costume and gear detail: attachments, seams, wear on edges that rub (knees, elbows, holsters).
6. Materials: roughness map first, then albedo variation, then normal detail; check under the scene's key light.
7. Topology, UVs, LODs and skinning test: bend every joint to its limit in a test pose before animation sees it.
8. In-engine review at the gameplay camera, in motion, beside every other role.
- Review habits: squint test, flip horizontal, grayscale view, view at 25% size, put the character on the actual
  background, line up all roles side by side, and A/B against the target crop.

## Failure tells

- Player and enemies the same size and value: no role design, every character from one generator prompt.
- Silhouette lost against the floor: costume values match the ground; nobody tested on the real background.
- Waxy, uniformly shiny bodies: one roughness for everything, often the generator's default ~0.5.
- Baked lighting in the albedo, a highlight that does not move with the light: unprocessed image-to-3D output.
- Mitten hands, fused fingers, melted gear: generated mesh not cleaned or fixed with a separate hand model.
- Faces blank at distance: real-scale features with no socket shadow or contrast.
- Gear floating or clipping through the body: pieces placed in a T-pose and never tested in motion.
- Candy-wrapped elbows and collapsing shoulders: no edge loops at joints or auto-weights left uncorrected.
- Triangles spent on buttons while the head is a low-poly block: budget not spent by screen importance.
- Variants that are only recolors and look identical in grayscale: no silhouette or value change per tier.
- Characters in a stiff A-pose in the shipped scene: the rest pose shipped as the idle.
- Proportions that drift between characters (one 6 heads, one 8): assets from different sources, no proportion
  sheet.

## Judging against the target

Crop each character at the same size in both images (`pixelriver zoom`), plus one crop of the character over its
background. Measure: height as a fraction of frame, head-to-body ratio in heads, shoulder width over height, and
sample hex values for main, secondary, accent, skin and the background behind them. Count role-distinguishing
shapes (helmet, pads, pack). Make a grayscale and a black-fill version of both crops and compare silhouettes.

Score 0-10. 10: a character lead signs it off beside the target, roles read at a glance, ratio within 0.5 head,
palette within a few hex steps of value. 7: right roles and palette, with visible gaps (hands, material
separation, one confusable role). 4: present but wrong in a deciding way (wrong ratio, player not distinct, baked
lighting, broken silhouette). 0: missing or a placeholder capsule.

A gap line names the character, the area, the measured difference and the technique, for example: "Ranger reads
at the floor's value (#3a3f44 vs #3d4146): lighten the chest plate two value steps and add a cold rim-color trim
on the helmet edge; re-texture with `pixelriver image` using the target crop as --ref."

## Making it in PixelRiver

- **Concept and turnaround**: `pixelriver image` with the target's character crop as --ref, asking for a flat-lit
  front and side A-pose turnaround on a neutral gray background. Flat lighting is what makes image-to-3D clean.
- **3D model**: Meshy or Tripo image-to-3D via `pixelriver http`, from the front view, with a face target that fits
  the budget above (Meshy: Smart Topology `meshy-t2.5` painted by `meshy-n1`, its advice for game characters; Meshy
  7.1 remeshed for PBR maps or quads). Generate gear and weapons as separate models when the body comes out melted.
- **Rigging**: Meshy rigging via `pixelriver http` on an A-pose humanoid returns a skinned GLB on a standard humanoid
  skeleton. Check it with `pixelriver model check` (triangles, joints, clips, height, hands, map sizes).
- **Face budget and LODs**: request the count from the provider (Meshy `target_polycount`, Tripo `face_limit` or
  its retopology `/v3/mesh/decimate` with `bake: true`), one download per LOD level; `pixelriver model check`
  compares every shipped `.glb` with its raw download and reports local-decimation when a textured model loses
  triangles (`pixelriver-services` references/3d-models.md section 2). Local reduction in Blender suits only
  flat-color or vertex-color meshes. Each download is rigged on its own skeleton, so a rigged generated character
  ships one mesh at its budget: at distance, swap it for an impostor or update its animation less often.
- **Cleanup in Blender** by script (`pixelriver run --app blender`), transforms and rig only: rotate, scale,
  recentre, join, rename; limit weights with `bpy.ops.object.vertex_group_limit_total(limit=4)` and normalize;
  export the GLB under `.pixelriver/` from the step of the recipe run that ships it (a `custom` run where no recipe
  makes it: `pixelriver guide asset-recipes`), never into the game folder.
- **In three.js**: `MeshStandardMaterial` per material zone (skin, cloth, metal) or one atlas with a roughness
  channel in the ORM map; for a hand-built or flat-color mesh only, `THREE.LOD` holding the LOD meshes on one
  shared skeleton through `SkeletonUtils.clone`.
  A cheap rim term via `onBeforeCompile` keeps characters off the background when lighting cannot.
- **Variants**: one GLB, swap materials or toggle child meshes per tier; color sets via a palette texture or
  `material.color` multiplies on a desaturated albedo.
- **2D games (Phaser, canvas)**: same silhouette, ratio and color-blocking rules at sprite size. Generate with
  `pixelriver image` (transparent background), check every frame against a black-fill silhouette sheet
  (`pixelriver sheet`).
- **CC0 fallback**: Kenney and Quaternius-style low-poly packs suit stylized targets only; recolor to the role
  palette and keep one source per game so proportions agree.
- **Many characters**: one asset family per role, each sharing the same proportion sheet and palette in its brief; on
  Claude Code `/pixelriver:asset-fanout`, elsewhere the host's own agents (pixelriver-build
  references/orchestration.md).
- Record what made a role read (`pixelriver wiki learn`) and what failed (`pixelriver wiki tried`).
