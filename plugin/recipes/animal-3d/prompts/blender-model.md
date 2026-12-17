Build this animal as a 3D model in Blender, through the Blender MCP, ready to be rigged: {{brief}}
Its look: {{look}}
It stands {{height}} metres tall and has at most {{faces}} faces.

This step never spends: do not call a tool that generates (models, images, video) or anything that costs credits; build with the modelling tools only. The MCP's generate_3d, generate_image and generate_video tools are never used here, and nothing is imported from an online asset library: every part is modelled in this Blender.

1. Start with the MCP's get_addon_status and get_scene_info. Work in a new scene or a new collection of your own; leave the user's other objects alone.
2. The run hands you the concept picture that was picked (and a reference picture when one was given): follow its build, its proportions and its colours. Model it with execute_blender_code (bpy) as one mesh object, its transforms applied, no armature (the next step rigs it).
3. The pose is the concept's: standing square on all four legs, legs straight and a little apart, the tail held out behind, the head up, mouth closed; the gaps between the legs and between the tail and the legs open, so a rig can bind each part to its own bones. Faces facing outwards, no loose parts floating, no hidden inside faces.
4. Materials on the Principled BSDF's inputs (find the node by its type, never its name). A texture you paint or bake is packed into the file.
5. Its size: {{height}} metres tall in Blender's metres (to the top of its head), its feet at z = 0, centred on the origin, its head facing Blender's -Y (the glTF exporter turns that into +Z, where three.js and the rig steps expect the front). Keep the face count at or under {{faces}}.
6. Look at it with the MCP's look from the front, a side and the back; fix what does not match the concept, and look again.
7. Name it in lower case with hyphens (<name>). Export it with the glTF exporter as one binary file (GLB), the selected object only, with materials, to `.pixelriver/drafts/models/<name>.glb`, and save a copy of the scene to `.pixelriver/drafts/models/<name>.blend` (save as a copy, so the user's own file stays theirs).
8. Measure it as the run will: `pixelriver model check .pixelriver/drafts/models/<name>.glb --height {{height}} --faces {{faces}}` names no error, no height-off, not-grounded or faces-over.
9. Hand in both files with the submit command the run printed: `--file model=<the GLB> --file blend=<the .blend>`. The run measures them (a GLB; Blender's own file) before it keeps them, then fits and checks the model and rigs it. The .blend stays in the run and is never shipped.
