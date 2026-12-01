# shaders: PBR ignores baseColorMapEnabled, normalMapEnabled and metallicRoughnessMapEnabled

## Summary

luma.gl's `pbrMaterial` has `baseColorMapEnabled`, `normalMapEnabled` and
`metallicRoughnessMapEnabled` uniforms, and the glTF parser sets them, but neither the GLSL nor the
WGSL shader reads them: a map is sampled whenever its texture is bound. Setting one of these flags
to false on a material changes nothing (`emissiveMapEnabled` and `occlusionMapEnabled` do work).

## Reproduction

- Models: Khronos glTF-Sample-Assets `DamagedHelmet` (`glTF-Binary/DamagedHelmet.glb`, one
  material with every map) and `CompareNormal` (`glTF-Binary/CompareNormal.glb`, two spheres of
  nearly the same material, the right one with a normal map).
- After the glTF is loaded, the application sets the flags on the loaded luma.gl materials:
  `material.setProps({pbrMaterial: {baseColorMapEnabled: false, normalMapEnabled: false,
  metallicRoughnessMapEnabled: false}})` on DamagedHelmet's material, and
  `{normalMapEnabled: false}` on CompareNormal's "Wicker with Normal".
- View: deck.gl `ScenegraphLayer` in an `OrbitView`, PBR lighting (ambient, one directional light;
  a uniform environment for the helmet).
- Backends: WebGL2 and WebGPU.
- Commands, in this project: `npm run qa -- --case luma-pbr-map-enabled-flags` and
  `npm run qa -- --case luma-pbr-map-enabled-flags-normal-map` (the case option `materialProps`
  makes the `setProps` call).

## Actual

- DamagedHelmet ([WebGL](../results/luma-pbr-map-enabled-flags/webgl-before.png),
  [WebGPU](../results/luma-pbr-map-enabled-flags/webgpu-before.png)): drawn with its base colour,
  normal and metallic-roughness maps, as if the flags were true.
- CompareNormal ([WebGL](../results/luma-pbr-map-enabled-flags-normal-map/webgl-before.png),
  [WebGPU](../results/luma-pbr-map-enabled-flags-normal-map/webgpu-before.png)): the right sphere
  still shows the wicker and logo relief of its normal map.

## Expected

- DamagedHelmet: a plain white helmet (base colour factor 1, metallic and roughness factors 1,
  interpolated normals) that keeps its occlusion and emissive maps, whose flags are still true
  ([after, WebGL](../results/luma-pbr-map-enabled-flags/webgl-after.png);
  [sheet, WebGPU](../results/luma-pbr-map-enabled-flags/webgpu-sheet.png)).
- CompareNormal: the right sphere smooth, matching the left one
  ([after, WebGL](../results/luma-pbr-map-enabled-flags-normal-map/webgl-after.png);
  [sheet, WebGPU](../results/luma-pbr-map-enabled-flags-normal-map/webgpu-sheet.png)).

RMSE before against after: DamagedHelmet 0.1180 (WebGL) and 0.1188 (WebGPU), CompareNormal 0.0178
on both. With the flags left at their parsed values the branch draws the same as master
(RMSE 0 on WebGL, 0.00002 on WebGPU, both models; checked with a temporary case, not kept).

## Cause

`modules/shaders/src/modules/lighting/pbr-material/pbr-material-glsl.ts` and
`pbr-material-wgsl.ts`: the base colour lookup (in `pbr_filterColor` and in
`pbr_discardMaskedFragment`), the normal-map lookup in `getNormal` and the metallic-roughness lookup
are guarded only by `#ifdef HAS_BASECOLORMAP`, `HAS_NORMALMAP` and `HAS_METALROUGHNESSMAP`, which
the glTF parser defines when the texture exists. The `*MapEnabled` uniforms in the `pbrMaterial`
block are never read for these three maps. The emissive and occlusion lookups do check
`emissiveMapEnabled` and `occlusionMapEnabled`.

## Proposed fix

[`patches/luma.gl/luma-pbr-map-enabled-flags.patch`](../patches/luma.gl/luma-pbr-map-enabled-flags.patch)
(branch `qa/luma-pbr-map-enabled-flags`, 2 files, +43 −30): each of the three lookups, in both
shader languages, is also gated on its flag (`if (pbrMaterial.baseColorMapEnabled)` in GLSL,
`!= 0u` in WGSL), including the alpha-cutoff lookup of the base colour.

Known limits:

- The flags are uniforms, so the branches are uniform control flow; the WGSL `textureSample` calls
  stay valid inside them. The cost of the extra branches was not measured.
- Only these three flags are wired. Other `*MapEnabled` flags were not audited.
- Behaviour change: the three flags default to `false` in `pbrMaterial.defaultUniforms`. The glTF
  parser and luma.gl's `modules/engine/src/lighting/pbr-material.ts` set them from the bound
  textures, but other code that defines `HAS_BASECOLORMAP` (or the other two) and binds a texture
  without setting the flag would lose the map after this change. Only luma.gl and deck.gl master
  were searched.

## Environment

- luma.gl master `aa7dd814892f9bd2f1128e128e12defa290cb064`, deck.gl master
  `52a139b494f200326dc125b179d5fc006ea8dd2c`, loaders.gl master
  `e21cb590f5deaa4d64d31e767f659aa09ba8e3b4`, run from source; glTF-Sample-Assets
  `e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea`.
- Chrome 158.0.8127.37 (headless) on macOS, Apple M1 Max: WebGL2 on ANGLE's Metal backend, WebGPU
  on the Metal adapter.
