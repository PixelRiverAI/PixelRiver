Rig this animal in Blender, through the Blender MCP: {{brief}}
It stands {{height}} metres tall.

This step never spends: do not call a tool that generates (models, images, video) or anything that costs credits; build with the modelling tools only. The MCP's generate_3d, generate_image and generate_video tools are never used here, and no rig or model is imported from an online asset library: the armature is built in this Blender.

1. Start with the MCP's get_addon_status and get_scene_info. Work in a new scene or a new collection of your own; leave the user's other objects alone.
2. The run hands you the fitted model (a GLB, {{height}} metres tall, feet at the ground, its head facing forward). Import it with the glTF importer and keep its size, its place and its facing.
3. Build one four-legged armature with execute_blender_code (bpy): a root at the ground, hips, a spine of three or more bones to the chest, a neck, the head and a jaw; a tail of three or more bones; for each of the four legs an upper leg, lower leg, a foot (the cannon or paw bone) and toes, the front legs from the shoulders and the hind legs from the hips. Joints sit inside the mesh where the body bends, the hind knees (hocks) bending the way the animal's do. The armature's own scale is 1 and its rotation none: apply them.
4. Bind the mesh to it with automatic weights, then fix what bends wrongly: pose each leg (lifted, bent), the head turned, the spine arched and the tail swung, and look with the MCP's look; repaint weights where the mesh tears, collapses or follows the wrong bone. Put the rest pose back after.
5. Name it in lower case with hyphens (<name>). Export the mesh and the armature with the glTF exporter as one binary file (GLB), skinned, no animation, to `.pixelriver/drafts/models/<name>-rigged.glb`, and save a copy of the scene to `.pixelriver/drafts/models/<name>-rigged.blend` (save as a copy).
6. Measure it as the run will: `pixelriver model check .pixelriver/drafts/models/<name>-rigged.glb --height {{height}} --fail-on armature-scale` names no error, and no height-off or armature-scale.
7. Hand in both files with the submit command the run printed: `--file model=<the GLB> --file blend=<the .blend>`. The run measures them (a rigged GLB; Blender's own file) before it keeps them, then checks the rig and makes its clips. The .blend stays in the run and is never shipped.
