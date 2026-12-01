# glTF rendering: correctness, WebGPU parity and performance

Draft of a tracker issue for deck.gl and luma.gl before v10. Nothing here is filed yet.

Every item below was reproduced with `ScenegraphLayer` on a Khronos glTF test model, on current
master of deck.gl, luma.gl and loaders.gl run from source (the commits are in
[`versions.json`](../versions.json)). Each item links to an issue draft with the reproduction, the
before and after images and the cause in the source. To rerun one:
`npm run qa -- --case <case id>`. The images are in `results/<case id>/`.

"RMSE" is the difference between the before and after images (0 to 1) on the backend the fix
targets. Run to run, WebGL images are identical and WebGPU images differ by about 0.0001. Item 7
is a performance fix: its images must not change, and its evidence is time per frame.

## 1. Fixes with evidence and no open design question

In suggested order. "Depends on" means the evidence, or the fix itself, needs the other change.

| # | Repo | Issue draft | Backend | Evidence case and model | RMSE | Depends on |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | luma.gl | [A mesh drawn from several nodes is drawn only at its last node on WebGPU](luma-webgpu-shared-mesh.md) | WebGPU | `luma-webgpu-shared-mesh` (NegativeScaleTest), `luma-webgpu-shared-mesh-texture-transform-test` | 0.048, 0.032 | none |
| 2 | luma.gl | [Front faces under mirrored nodes](luma-mirrored-node-front-face.md) | Both | `luma-mirrored-node-front-face-with-deck-parameters` (WebGL), `luma-mirrored-node-front-face-with-deck-wgsl-front-facing` (WebGPU), NegativeScaleTest | 0.039, 0.039 | 1 (same lines); section 2A to show on WebGL; 3 to show on the WebGPU spheres |
| 3 | deck.gl | [Back faces of double-sided materials are lit as if facing away in WGSL](deck-wgsl-front-facing.md) | WebGPU | `deck-wgsl-front-facing` (TwoSidedPlane) | 0.090 | land with or after 2 |
| 4 | deck.gl | [PBR view vector is wrong on WebGL when the view is offset](deck-pbr-view-vector.md) | WebGL | `deck-pbr-view-vector` (MetalRoughSpheres, map view), `deck-pbr-view-vector-orbit-target` (EnvironmentTest) | 0.018, 0.082 | none |
| 5 | luma.gl | [PBR shaders ignore the map-enabled flags](luma-pbr-map-enabled-flags.md) | Both | `luma-pbr-map-enabled-flags` (DamagedHelmet), `luma-pbr-map-enabled-flags-normal-map` (CompareNormal) | 0.118, 0.018 | none |
| 6 | luma.gl | [A pipeline's depth format should follow the attachment](luma-pipeline-depth-format.md) | WebGPU | `luma-pipeline-depth-format` (AlphaBlendModeTest with `ShadowMapEffect`) | 0.055 | none |
| 7 | luma.gl | [`Model.draw()` re-packs every shader module's uniforms on every draw](luma-upload-changed-uniforms.md) | Both | `luma-upload-changed-uniforms` (CarConcept, 109 draws), `-many-draws` (981 draws), `-node-performance` (NodePerformanceTest, 10,000 draws, WebGL), `-shared-mesh` (NegativeScaleTest, values changed after settling) | same picture: 0 on WebGL, at most 0.0002 on WebGPU | none |

Notes a reviewer should have before opening these:

- **1** gives every extra node its own copy of the mesh on WebGPU. Each copy uploads its vertex
  buffers and textures again. The larger alternative is a uniform slot per draw inside `Model`.
- **2** decides windings once, at load. It does not follow animated changes of scale sign,
  negative determinants inside `EXT_mesh_gpu_instancing` transforms, skinned meshes, or a negative
  scale applied by the renderer. It needs a spec; a parse-level check exists in
  `luma-mirrored-node-front-face-check/`.
- **3** on its own makes the mirrored double-sided sphere in NegativeScaleTest as wrong on WebGPU
  as it already is on WebGL (`deck-wgsl-front-facing-negative-scale`). With 2 it is right.
- **4** affects any view whose target is away from the origin, not only map views.
- **5** changes behaviour: the flags default to off, so code that binds a texture without setting
  the flag loses the map. The glTF parser and luma's `pbr-material.ts` both set it.
- **7** is a performance fix, so its evidence is the same picture plus main-thread time per frame,
  master and fix interleaved over five rounds:

  | Scene | Draws | Backend | master | fix | fix / master |
  | --- | ---: | --- | ---: | ---: | ---: |
  | CarConcept | 109 | WebGL | 11.2 ms | 5.3 ms | 0.47 |
  | CarConcept | 109 | WebGPU | 11.9 ms | 6.1 ms | 0.51 |
  | CarConcept, nine layers | 981 | WebGL | 100.7 ms | 45.7 ms | 0.45 |
  | CarConcept, nine layers | 981 | WebGPU | 108.1 ms | 55.4 ms | 0.51 |
  | NodePerformanceTest | 10,000 | WebGL | 1091 ms | 500.5 ms | 0.46 |

  The round medians of master and fix do not overlap in any row. The machine was loaded during the
  rounds (1-minute load average 6 to 13 on 10 cores), so read the ratios, not the absolute times.
  NodePerformanceTest did not finish loading on WebGPU within 120 s on either branch. Before
  review: a unit test that a module changed with `setProps` uploads on the next draw; the branch's
  commit message says "on WebGPU" but the change applies to both backends; values written straight
  into `moduleUniforms` without `setProps` are no longer picked up, and callers that do this were
  not searched for.

## 2. Needs a decision before a fix can be reviewed

### A. Who owns a model's pipeline parameters (deck.gl)

Design note: [model-parameter-ownership.md](model-parameter-ownership.md). `Layer` and the passes
overwrite parameters that a model owns: depth write, cull mode, front face, depth bias. Three
working patches exist, one per symptom; each is a workaround, not the design.

| Issue draft | Backend | Evidence case | RMSE |
| --- | --- | --- | --- |
| [Material pipeline parameters are lost on WebGL](deck-material-pipeline-parameters.md) | WebGL | `deck-material-pipeline-parameters` (AlphaBlendModeTest), `-cull-mode` (NegativeScaleTest), `-depth-bias` | 0.057, 0.038, 0.130 |
| [A model's own depth bias is overwritten on WebGPU](deck-webgpu-depth-bias.md) | WebGPU | `deck-webgpu-depth-bias` (two coplanar copies of TextureTransformTest) | 0.141 |
| [A model's own depth state is overwritten on WebGPU](deck-webgpu-model-depth-state.md) | WebGPU | `deck-webgpu-model-depth-state` (AlphaBlendModeTest) | 0.052 |

This blocks item 2 above on WebGL: deck.gl drops the clockwise front face before each draw, so
the luma.gl fix alone changes nothing there (`luma-mirrored-node-front-face`, WebGL RMSE 0). The
reverse also holds: on NegativeScaleTest the WebGL parameter fix alone turns one passing cell into
a failing one, because it exposes the winding bug.

### B. Where the environment's up axis is decided (deck.gl or luma.gl)

Issue drafts: [GLSL](deck-ibl-up-axis.md), [WGSL](deck-ibl-up-axis-wgsl.md). In a map view
(Z up) image-based lighting is sampled as if Y were up, and the patches fix that (RMSE 0.094 on
each backend). In a Y-up orbit view master is already right and the same patches turn the
environment the wrong way (`deck-ibl-up-axis-orbit-view`, RMSE 0.092). The up axis has to come
from the view, or be an input to luma's lighting module.

### C. Antialiasing for WebGPU canvases (luma.gl)

Issue draft: [luma-webgpu-msaa.md](luma-webgpu-msaa.md). A WebGPU canvas context has no
multisampling. The patch adds an opt-in `samples` to the canvas context props; with `samples: 4`
the difference from WebGL at an edge falls from 0.031 to 0.010. Open question: per-canvas
`samples`, or a device-level antialias option like WebGL's.

### D. Exposure and tone mapping in ScenegraphLayer (deck.gl)

Issue draft: [deck-scenegraph-tone-mapping.md](deck-scenegraph-tone-mapping.md). There is no
exposure or tone curve, so bright light clips (`deck-scenegraph-tone-mapping-bright-light`). No
patch. Any default changes how existing scenes look.

### E. Which library applies `KHR_texture_transform` (loaders.gl or luma.gl)

Issue draft: [loaders-texture-transform.md](loaders-texture-transform.md). Both libraries implement
the extension and neither result matches the Khronos screenshots, on either backend:

- loaders.gl's default bakes each transform into a new texture coordinate set (`TEXCOORD_2` and
  up). luma.gl binds only sets 0 and 1 and skips the rest with a warning, so the panels of
  TextureTransformTest and TextureTransformMultiTest draw blank (`loaders-texture-transform`,
  `loaders-texture-transform-multi`).
- With `excludeExtensions: ['KHR_texture_transform']` luma.gl applies the transform in the shader.
  Offset and scale match the screenshot; rotation is drawn in the opposite direction
  (`loaders-texture-transform-excluded`, `-multi-excluded`). Both libraries' matrices match the
  sample code in the extension's README, so where the sign goes wrong is not established.
- deck.gl's `ScenegraphLayer` shaders set the second texture coordinate to zero, so `TEXCOORD_1`
  never works whichever library owns the extension.

The decision is which library owns it. Then either luma.gl needs more coordinate sets, or
loaders.gl stops baking by default and the rotation is fixed in luma.gl.

## 3. Reproduced with an issue draft, no fix yet

- luma.gl: [where a frame's CPU time goes after item 7](luma-draw-cost.md). On CarConcept a frame
  still costs 5.3 ms on WebGL and 6.1 ms on WebGPU, about 0.05 ms per draw. In a CPU profile,
  `UniformStore.setUniforms` is 38 % (WebGL) and 33 % (WebGPU) of the time inside `Deck.redraw`,
  and `ShaderInputs.setProps` 22 % and 20 %: deck.gl sets the same layer-wide props on all 109
  models every frame, and luma.gl merges, flattens and compares them per model. On WebGPU,
  `getBindGroups` is 20.5 %: bind groups 0 to 2 are created again on every draw; only the
  material's group has a cache key.
- luma.gl: [diffuse environment light is blotchy when the environment has small bright
  lights](luma-prefilter-sample-count.md). At the default 64 samples rough white spheres come out
  near black with saturated speckles; at the maximum of 1024 they are still mottled. Difference
  from the same power spread over large lights: 0.149 at 64 samples, 0.033 at 1024. The specular
  term is smooth.
- loaders.gl: [from a source checkout, Draco decoding reaches for CDNs by
  default](loaders-draco-from-source.md). With no build to inject a version, the worker URL is
  `unpkg.com/@loaders.gl/scene@beta/dist/draco-worker.js`; with workers off the decoder comes from
  gstatic. The runner blocks both requests, so whether they would succeed was not tested. With the
  worker request blocked, the load sometimes never settles (2 of 5 WebGL runs).

## 4. Found while building the cases, not yet investigated

- luma.gl: plain `BLEND` materials keep depth writes on. Only transmission materials and
  material-variant mappings turn them off.
- deck.gl: nothing draws blended surfaces last, so with depth writes off a blended surface can
  vanish behind one drawn after it (visible in `deck-material-pipeline-parameters`, after).
- deck.gl, WebGPU: with `ShadowMapEffect` on, the shadow pass's `blend: false` and
  `cullMode: 'none'` stay on every model for the screen pass (`deck-webgpu-depth-bias-shadow-pass`).
- deck.gl: `ShadowMapEffect` draws no proper shadow in an `OrbitView`, even without the validation
  errors (`luma-pipeline-depth-format-orbit-view`).
- deck.gl: the `OPAQUE` material in AlphaBlendModeTest is blended on both backends.
- deck.gl, WebGPU: in a map view at coordinates that are not exact in 32-bit floats, the render
  sits a few pixels away from the WebGL render.
- luma.gl: `parsePBRMaterial` uploads a material's textures again for every primitive that uses it.
- ClearCoatCarPaint draws as an unshaded disc under default lights on both backends. Cause unknown.
- luma.gl, WebGPU: building the scene for NodePerformanceTest (10,000 meshes) takes more than
  120 s with the main thread busy. WebGL takes about a minute.
- A WebGL debug message, "uniform block reflection failed for projectUniforms ... wrapLongitude".

## 5. Not verified

- The libraries' own unit tests, lint and type checks were not run for any patch. The project
  uses partial clones without the test folders.
- One machine: Chrome 158 headless, Apple M1 Max, Metal for both WebGL (ANGLE) and WebGPU.
- `GlobeView`, and the up-axis fixes combined with the view-vector fix at zoom 12 and above.
- Memory cost of the per-node mesh copies in item 1.
- Item 7's timings on an idle machine, and on WebGPU at 10,000 draws.
- Why `KHR_texture_transform` rotation is reversed, and whether loaders.gl's baked rotation shows
  the same (it was not rendered; luma.gl skips those coordinate sets).
