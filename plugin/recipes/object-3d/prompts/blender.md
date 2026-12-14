Build this object as a 3D model in Blender, through the Blender MCP: {{brief}}
Its look: {{look}}
It stands {{height}} metres tall and has at most {{faces}} faces.

This step never spends: do not call a tool that generates (models, images, video) or anything that costs credits; build with the modelling tools only. The MCP's generate_3d, generate_image and generate_video tools are never used here, and nothing is imported from an online asset library: every part is modelled in this Blender.

1. Start with the MCP's get_addon_status and get_scene_info. Work in a new scene or a new collection of your own; leave the user's other objects alone.
2. The run hands you the concept picture that was picked (and a reference picture when one was given): follow its shape, its proportions and its colours. Model it with execute_blender_code (bpy): simple solid shapes first, then the features that must read in the game, in one object (join the parts), with its transforms applied.
3. Materials on the Principled BSDF's inputs (find the node by its type, never its name): base colour, roughness, metallic. A texture you paint or bake is packed into the file.
4. Its size: {{height}} metres tall in Blender's metres, its lowest point at z = 0, centred on the origin, its front facing Blender's -Y (the glTF exporter turns that into +Z). Keep the face count at or under {{faces}}.
5. Look at it with the MCP's look from the front, a side and three-quarters; fix what does not match the concept, and look again.
6. Name the model in lower case with hyphens (<name>). Export it with the glTF exporter as one binary file (GLB), selected objects only, with materials, to `.pixelriver/drafts/models/<name>.glb`, and save a copy of the scene to `.pixelriver/drafts/models/<name>.blend` (save as a copy, so the user's own file stays theirs).
7. Measure it as the run will: `pixelriver model check .pixelriver/drafts/models/<name>.glb --height {{height}} --faces {{faces}}` names no error, no height-off, not-grounded or faces-over.
8. Hand in both files with the submit command the run printed: `--file model=<the GLB> --file blend=<the .blend>`. The run measures them (a GLB; Blender's own file) before it keeps them, then fits, checks and shows the model, and waits for approval. The .blend stays in the run and is never shipped.
