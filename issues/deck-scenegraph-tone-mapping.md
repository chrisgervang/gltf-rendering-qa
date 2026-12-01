# ScenegraphLayer: PBR output has no exposure or tone mapping

## Summary

`ScenegraphLayer`'s PBR output is the linear color raised to 1/2.2 and clamped per channel. There
is no exposure setting and no tone curve. Any light level above 1 therefore clips and shifts hues,
and a scene cannot be brought into range the way the Khronos sample viewer or three.js does.
luma.gl already has exposure and three tone mappers behind a define that the layer does not set.
This issue asks whether and how the layer should expose them. There is no patch.

## Reproduction

- Model: Khronos glTF-Sample-Assets `NegativeScaleTest`, `glTF-Binary/NegativeScaleTest.glb`. Its
  background material has `baseColorFactor` (0.089, 0.179, 0.64). The model ships a Khronos
  screenshot, `screenshot/screenshot-large.jpg`.
- View: an `OrbitView` with orbitAxis Y looks at the front of the model on deck.gl master. The
  cases use three light setups:
  1. This project's default lights, which are a white ambient light of 1 and one directional light
     of intensity 2, with a uniform environment of 0.6.
  2. No punctual light and a uniform white environment of radiance 1.
  3. One directional light of intensity 8 from the front and a uniform environment of 0.3.
- Backends: WebGL2 and WebGPU. They agree on color.
- Commands, in this project: `npm run qa -- --case deck-scenegraph-tone-mapping`,
  `--case deck-scenegraph-tone-mapping-neutral-light` and
  `--case deck-scenegraph-tone-mapping-bright-light`. These are observation cases. They run on
  master only and show the render beside the Khronos screenshot.

## Actual

The table gives the background color in sRGB as measured in the renders. The screenshot's
background is (9, 46, 124).

| Setup | Render | Background |
| --- | --- | --- |
| 1. default lights | [sheet](../results/deck-scenegraph-tone-mapping/webgl-reference-sheet.png) | (100, 132, 229), labels clamp to 255 |
| 2. radiance 1 | [sheet](../results/deck-scenegraph-tone-mapping-neutral-light/webgl-reference-sheet.png) | (90, 120, 207) |
| 3. bright light | [sheet](../results/deck-scenegraph-tone-mapping-bright-light/webgl-reference-sheet.png) | (138, 183, 255) |

Setup 2 is the material's own color. The color (0.089, 0.179, 0.64) encoded with `pow(c, 1/2.2)`
is (85, 117, 208), so master is not adding light. The screenshot is darker most likely because of
the viewer's HDR environment and tone mapper. The base color lit at about 0.3 and passed through
Khronos PBR Neutral comes to about (15, 50, 115), which is close to the screenshot. That value is a
calculation, not a render. In setup 3 the blue channel stops at 255 while red and green keep
rising. The navy material therefore turns pale cyan, and the white sphere and labels flatten at
the clamp. Nothing in the layer's API can scale the light back down without changing every light.

## Expected

`ScenegraphLayer` output needs a way to set exposure and choose a tone curve. Bright scenes would
then roll off instead of clipping per channel. A scene could also match a reference viewer such as
the Khronos sample viewer, which has exposure and tone-mapping settings.

## Cause

- luma.gl's `pbrMaterial` applies `pbrScene.exposure`, a tone mapper and sRGB or linear output only
  under `#ifdef USE_SCENE_COLOR_MANAGEMENT`. `pbrScene.toneMapMode` chooses the tone mapper from
  Reinhard, Khronos PBR Neutral and ACES. The code is `applySceneColorManagement` in
  `modules/shaders/src/modules/lighting/pbr-material/pbr-material-glsl.ts`, and the same function
  in `pbr-material-wgsl.ts`. Without the define, the function returns
  `pow(max(sceneColor, 0.0), 1.0 / 2.2)`.
- `ScenegraphLayer`, in `modules/mesh-layers/src/scenegraph-layer/`, never sets
  `USE_SCENE_COLOR_MANAGEMENT` or the `pbrScene` props, so every model takes the fallback.

## Proposed fix

There is no fix yet, because this needs an API decision. The options are these:

- A `ScenegraphLayer` prop, for example `toneMapping: {exposure, mode}`, that sets the define and
  the `pbrScene` props on every model.
- A setting on deck.gl's `LightingEffect`, so all PBR layers in a view share exposure and curve.
- Turning it on by default with `_lighting: 'pbr'`. Khronos PBR Neutral at exposure 1 leaves
  colors below 0.76 nearly unchanged. This option changes the look of existing apps.

This evidence has limits. The Khronos screenshot's environment and camera cannot be reproduced
here. The pair with the screenshot therefore shows the size of the difference, not the tone curve
alone. The three setups separate the two. Setup 2 shows that the base colors come out as authored
at radiance 1, and setup 3 shows what happens above it.

## Environment

- deck.gl master `52a139b494f200326dc125b179d5fc006ea8dd2c`, luma.gl master
  `aa7dd814892f9bd2f1128e128e12defa290cb064` and loaders.gl master
  `e21cb590f5deaa4d64d31e767f659aa09ba8e3b4` run from source, with glTF-Sample-Assets
  `e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea`.
- Headless Chrome 158.0.8127.37 runs on macOS and an Apple M1 Max. WebGL2 runs on ANGLE's Metal
  backend, and WebGPU on the Metal adapter.
