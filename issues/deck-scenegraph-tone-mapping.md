# ScenegraphLayer: PBR output has no exposure or tone mapping

## Summary

`ScenegraphLayer`'s PBR output is the linear colour raised to 1/2.2 and clamped per channel: there
is no exposure setting and no tone curve, so any light level above 1 clips and shifts hues, and a
scene cannot be brought into range the way the Khronos sample viewer or three.js does. luma.gl
already has exposure and three tone mappers behind a define the layer does not set; this issue asks
whether and how the layer should expose them. There is no patch.

## Reproduction

- Model: Khronos glTF-Sample-Assets `NegativeScaleTest` (`glTF-Binary/NegativeScaleTest.glb`); its
  background material has `baseColorFactor` (0.089, 0.179, 0.64), and the model ships a Khronos
  screenshot (`screenshot/screenshot-large.jpg`).
- View: `OrbitView` (orbitAxis Y) at the front of the model, deck.gl master, three light setups:
  1. this project's default lights (white ambient 1, one directional light of intensity 2) and a
     uniform environment of 0.6;
  2. no punctual light and a uniform white environment of radiance 1;
  3. one directional light of intensity 8 from the front and a uniform environment of 0.3.
- Backends: WebGL2 and WebGPU (they agree on colour).
- Commands, in this project: `npm run qa -- --case deck-scenegraph-tone-mapping`,
  `--case deck-scenegraph-tone-mapping-neutral-light`, `--case deck-scenegraph-tone-mapping-bright-light`.
  These are observation cases: master only, beside the Khronos screenshot.

## Actual

Background colour (sRGB) measured in the renders, against the screenshot's (9, 46, 124):

| Setup | Render | Background |
| --- | --- | --- |
| 1. default lights | [sheet](../results/deck-scenegraph-tone-mapping/webgl-reference-sheet.png) | (100, 132, 229), labels clamp to 255 |
| 2. radiance 1 | [sheet](../results/deck-scenegraph-tone-mapping-neutral-light/webgl-reference-sheet.png) | (90, 120, 207) |
| 3. bright light | [sheet](../results/deck-scenegraph-tone-mapping-bright-light/webgl-reference-sheet.png) | (138, 183, 255) |

Setup 2 is the material's own colour: (0.089, 0.179, 0.64) encoded with `pow(c, 1/2.2)` is
(85, 117, 208). So master is not adding light. The screenshot is darker most likely because of the
viewer's HDR environment and tone mapper: the base colour lit at about 0.3 and passed through Khronos
PBR Neutral comes to about (15, 50, 115), close to the screenshot (a calculation, not a render). In setup 3 the
blue channel stops at 255 while red and green keep rising, so the navy material turns pale cyan and
the white sphere and labels flatten at the clamp; nothing in the layer's API can scale the light
back down without changing every light.

## Expected

A way to set exposure and choose a tone curve for `ScenegraphLayer` output, so that bright scenes
roll off instead of clipping per channel, and so that a scene can match a reference viewer such as
the Khronos sample viewer, which has exposure and tone-mapping settings.

## Cause

- luma.gl's `pbrMaterial` (`modules/shaders/src/modules/lighting/pbr-material/pbr-material-glsl.ts`,
  `applySceneColorManagement`, and the same function in `pbr-material-wgsl.ts`) applies
  `pbrScene.exposure`, a tone mapper chosen by `pbrScene.toneMapMode` (Reinhard, Khronos PBR
  Neutral, ACES) and sRGB or linear output only under `#ifdef USE_SCENE_COLOR_MANAGEMENT`. Without
  the define it returns `pow(max(sceneColor, 0.0), 1.0 / 2.2)`.
- `ScenegraphLayer` (`modules/mesh-layers/src/scenegraph-layer/`) never sets
  `USE_SCENE_COLOR_MANAGEMENT` or the `pbrScene` props, so every model takes the fallback.

## Proposed fix

None yet; this needs an API decision. Options:

- a `ScenegraphLayer` prop (for example `toneMapping: {exposure, mode}`) that sets the define and
  the `pbrScene` props on every model;
- a setting on deck.gl's `LightingEffect`, so all PBR layers in a view share exposure and curve;
- turning it on by default with `_lighting: 'pbr'` (Khronos PBR Neutral at exposure 1 leaves colours
  below 0.76 nearly unchanged), which changes the look of existing apps.

Limits of this evidence: the Khronos screenshot's environment and camera cannot be reproduced here,
so the pair with the screenshot shows the size of the difference, not the tone curve alone. The
three setups separate the two: setup 2 shows the base colours come out as authored at radiance 1,
setup 3 shows what happens above it.

## Environment

- deck.gl master `52a139b494f200326dc125b179d5fc006ea8dd2c`, luma.gl master
  `aa7dd814892f9bd2f1128e128e12defa290cb064`, loaders.gl master
  `e21cb590f5deaa4d64d31e767f659aa09ba8e3b4`, run from source; glTF-Sample-Assets
  `e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea`.
- Chrome 158.0.8127.37 (headless) on macOS, Apple M1 Max: WebGL2 on ANGLE's Metal backend, WebGPU
  on the Metal adapter.
