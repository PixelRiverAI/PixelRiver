# Cartoon Cel 3D: the style recipe

The recipe a lead starts from for the `toon-cel` style (`pixelriver styles show toon-cel`): three.js lit in 2-3 hard
bands, shadows tinted toward a set hue (blue or violet, never black), a dark outline round every silhouette, saturated
flat bases. Read it with [code-art.md](../code-art.md) section 3 (Three.js: toon shading and outlines, with the
snippets) and [style-recipes.md](../style-recipes.md) (measuring a game that is not pixel art).

## 1. The value key

The atlas key: `mean luminance 100-200 · near-black (luminance < 40) at most 12% of pixels` (its own gallery frames,
a sunset, measure 115-126 and 6-9% near-black). Copy it to `art/direction.md` as `- Value key (gameplay): …`, or the
target's own numbers (style-recipes.md step 4). A frame far over the near-black cap has black shadows or outlines too
thick: tint the shadow band and thin the hull before anything else.

## 2. Shading

- **Bands:** `MeshToonMaterial` with a 3-step gradient map `[0, 150, 255]` and `NearestFilter`: hard terminators, no
  ramp. A soft Lambert or a `LinearFilter` map is the "smooth gradients" this style avoids.
- **Tinted shadows:** each material gets its own shadow colour on the indirect light (code-art.md, `toon(color,
  shade)`): pick it from the target's shadow on that material (`pixelriver pixel sample <target> --at roof-shade=x,y`),
  shifted toward the set hue. A coloured gradient map does nothing (three reads its red channel) and a violet ambient
  over an orange base multiplies to brown.
- **Light:** one warm key (a `DirectionalLight`), the white `AmbientLight` tuned until a capture's shadow band reads the
  picked hex, an optional rim. Specular as hard cartoon shapes or none.

## 3. Outlines

- **Closed meshes:** the normal-extruded hull of code-art.md (`hullOf`): welded, averaged normals, the `normal`
  attribute (`objectNormal` does not exist in a `MeshBasicMaterial` program), width a share of the view distance
  (on screen it is width x frame height / (2 tan(fov / 2)) px: 0.004-0.008 is 2.5-6 px at 720p with a 50-60° fov).
  Never `hull.scale` (off-centre parts drift, boxes lose their edges).
- **Planes, cards, double-sided and open parts** (awnings, bunting, flags, leaves): no hull, which draws as a dark
  sheet from behind; `LineSegments2` edge lines (`EdgesGeometry` at 40°, `linewidth` 2-3 px) or a screen-space edge
  pass on depth and normals.
- **Colour:** the darkest tint of the palette (e.g. `#2a1838`), not pure black.

## 4. Checklist (a capture at 1x)

- Every silhouette has its line: characters, props, stalls, awnings, lanterns, thin parts.
- The shadow band of each main material is its picked shadow hex, within a few levels (`pixelriver pixel sample` on
  the capture and the target).
- 2-3 bands per surface, hard edges; no smooth ramp anywhere but the sky.
- The near-black share and the mean in the key (`pixelriver pixel stats <capture> --style toon-cel`).

## 5. What goes on art/direction.md

The value key line, each material's base and shadow hex, the shadow hue, the outline colour and width, the gradient
steps, and which parts take lines instead of a hull.
