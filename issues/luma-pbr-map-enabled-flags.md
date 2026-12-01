# shaders: PBR ignores baseColorMapEnabled, normalMapEnabled and metallicRoughnessMapEnabled

## Summary

luma.gl's `pbrMaterial` has `baseColorMapEnabled`, `normalMapEnabled` and
`metallicRoughnessMapEnabled` uniforms. The glTF parser sets them, but neither the GLSL nor the WGSL
shader reads them. The shaders sample a map whenever its texture is bound. Setting one of these
flags to false on a material changes nothing. `emissiveMapEnabled` and `occlusionMapEnabled` do
work.

## Reproduction

- Models: Khronos glTF-Sample-Assets `DamagedHelmet` at `glTF-Binary/DamagedHelmet.glb`, which has
  one material with every map. `CompareNormal` at `glTF-Binary/CompareNormal.glb` has two spheres of
  nearly the same material, and the right one has a normal map.
- After the glTF is loaded, the application sets the flags on the loaded luma.gl materials:
  `material.setProps({pbrMaterial: {baseColorMapEnabled: false, normalMapEnabled: false,
  metallicRoughnessMapEnabled: false}})` on DamagedHelmet's material, and
  `{normalMapEnabled: false}` on CompareNormal's "Wicker with Normal".
- View: deck.gl `ScenegraphLayer` in an `OrbitView`, with PBR lighting from an ambient light and one
  directional light. The helmet also has a uniform environment.
- Backends: WebGL2 and WebGPU.
- Commands, in this project: `npm run qa -- --case luma-pbr-map-enabled-flags` and
  `npm run qa -- --case luma-pbr-map-enabled-flags-normal-map`. The case option `materialProps`
  makes the `setProps` call.

## Actual

- luma.gl draws DamagedHelmet on [WebGL](../results/luma-pbr-map-enabled-flags/webgl-before.png)
  and [WebGPU](../results/luma-pbr-map-enabled-flags/webgpu-before.png) with its base color, normal
  and metallic-roughness maps, as if the flags were true.
- In CompareNormal on [WebGL](../results/luma-pbr-map-enabled-flags-normal-map/webgl-before.png) and
  [WebGPU](../results/luma-pbr-map-enabled-flags-normal-map/webgpu-before.png), the right sphere
  still shows the wicker and logo relief of its normal map.

## Expected

- DamagedHelmet should be a plain white helmet that keeps its occlusion and emissive maps, whose
  flags are still true. The helmet then uses base color factor 1, metallic and roughness factors 1,
  and interpolated normals. The images are
  [after, WebGL](../results/luma-pbr-map-enabled-flags/webgl-after.png) and
  [sheet, WebGPU](../results/luma-pbr-map-enabled-flags/webgpu-sheet.png).
- In CompareNormal the right sphere should be smooth and match the left one. The images are
  [after, WebGL](../results/luma-pbr-map-enabled-flags-normal-map/webgl-after.png) and
  [sheet, WebGPU](../results/luma-pbr-map-enabled-flags-normal-map/webgpu-sheet.png).

RMSE is the normalized root-mean-square error between two images. RMSE before against after is
0.1180 on WebGL and 0.1188 on WebGPU for DamagedHelmet, and 0.0178 on both for CompareNormal. With
the flags left at their parsed values, the branch draws the same as master. RMSE is 0 on WebGL and
0.00002 on WebGPU, for both models. A temporary case, not kept, checked this.

## Cause

In `modules/shaders/src/modules/lighting/pbr-material/pbr-material-glsl.ts` and
`pbr-material-wgsl.ts`, the shaders guard three lookups only with `#ifdef HAS_BASECOLORMAP`,
`HAS_NORMALMAP` and `HAS_METALROUGHNESSMAP`. The three lookups are the base color lookup in
`pbr_filterColor` and in `pbr_discardMaskedFragment`, the normal-map lookup in `getNormal`, and the
metallic-roughness lookup. The glTF parser defines those macros when the texture exists. The
shaders never read the `*MapEnabled` uniforms in the `pbrMaterial` block for these three maps. The
emissive and occlusion lookups do check `emissiveMapEnabled` and `occlusionMapEnabled`.

## Proposed fix

[`patches/luma.gl/luma-pbr-map-enabled-flags.patch`](../patches/luma.gl/luma-pbr-map-enabled-flags.patch)
is on branch `qa/luma-pbr-map-enabled-flags` and changes 2 files, +43 −30. In both shader languages,
the fix also gates each of the three lookups on its flag. GLSL uses
`if (pbrMaterial.baseColorMapEnabled)`, and WGSL uses `!= 0u`. The gated lookups include the
alpha-cutoff lookup of the base color.

Known limits:

- The flags are uniforms, so the branches are uniform control flow. The WGSL `textureSample` calls
  stay valid inside them. The cost of the extra branches was not measured.
- The fix wires only these three flags. Other `*MapEnabled` flags were not audited.
- The fix changes behavior. The three flags default to `false` in `pbrMaterial.defaultUniforms`.
  The glTF parser and luma.gl's `modules/engine/src/lighting/pbr-material.ts` set them from the
  bound textures. Other code that defines `HAS_BASECOLORMAP`, or one of the other two macros, and
  binds a texture without setting the flag would lose the map after this change. Only luma.gl and
  deck.gl master were searched.

## Environment

- luma.gl master `aa7dd814892f9bd2f1128e128e12defa290cb064`, deck.gl master
  `52a139b494f200326dc125b179d5fc006ea8dd2c` and loaders.gl master
  `e21cb590f5deaa4d64d31e767f659aa09ba8e3b4`, run from source. The models come from
  glTF-Sample-Assets `e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea`.
- Chrome 158.0.8127.37, headless, on macOS on an Apple M1 Max. WebGL2 runs on ANGLE's Metal
  backend, and WebGPU runs on the Metal adapter.
