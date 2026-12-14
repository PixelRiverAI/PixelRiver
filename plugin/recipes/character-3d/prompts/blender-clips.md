Animate this character in Blender, through the Blender MCP: {{brief}}
It stands {{height}} metres tall.
Its clips are the roles the run was given, in their order: its `clips` input, which `pixelriver receipt show <run>` prints on its `inputs:` line. Read them there; the run packs the clips you make under those names, in that order.

This step never spends: do not call a tool that generates (models, images, video) or anything that costs credits; build with the modelling tools only. The MCP's generate_3d, generate_image and generate_video tools are never used here, and no motion is imported from an online library: every clip is keyed in this Blender.

1. Start with the MCP's get_addon_status and get_scene_info. Work in a new scene or a new collection of your own; leave the user's other objects alone.
2. The run hands you the rigged model (a GLB). Import it with the glTF importer and keep its size, its place, its facing and every bone as it is: the clips are packed by the bones' names, so never rename, add or remove a bone.
3. Key one action per role, in the order above, with execute_blender_code (bpy), each named exactly by its role:
   - idle: a breath and a small shift of weight, 2 to 4 seconds, its last pose its first (it loops);
   - walk, run, jog, sprint: one full cycle, left foot and right foot once each, the hips travelling forward (Blender's -Y) at the speed of that gait, its last pose its first but for the travel; the feet planted while they are down, never sliding;
   - jump: crouch, take off, the top, land, back to standing, the hips rising and falling;
   - attack and the other actions: wind up, strike, recover, back to the idle pose, 0.6 to 1.5 seconds;
   - hit: a flinch from the front and back, 0.3 to 0.6 seconds; die: a fall to the ground that stays down.
   Keep elbows and knees bending the way they bend, and no limb rolled about its own length.
4. Look at the key poses of each action with the MCP's look, and fix what reads wrongly.
5. Name it in lower case with hyphens (<name>). Export the mesh, the armature and every action with the glTF exporter as one binary file (GLB), each action a clip of its own name, to `.pixelriver/drafts/models/<name>-clips.glb`, and save a copy of the scene to `.pixelriver/drafts/models/<name>-clips.blend` (save as a copy).
6. Measure it as the run will: `pixelriver model check .pixelriver/drafts/models/<name>-clips.glb` names no error, lists one clip per role in the order above, and gives each moving clip a speed.
7. Hand in both files with the submit command the run printed: `--file clips=<the GLB> --file blend=<the .blend>`, one GLB holding every clip. The run measures them (a rigged GLB; Blender's own file) before it keeps them, then packs the clips by role, takes the travel out of each moving clip after measuring its speed, and drafts the animation states. The .blend stays in the run and is never shipped.
