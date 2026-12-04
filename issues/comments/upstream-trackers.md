# Comments on existing upstream trackers

I posted these comments on 2026-11-30 and have edited them since to carry issue and pull request
numbers. The text below is each comment as it stood on GitHub on 2026-11-30.

- 1: https://github.com/visgl/luma.gl/issues/3621#issuecomment-7300826115
- 2: https://github.com/visgl/deck.gl/issues/11146#issuecomment-7300826578
- 3: https://github.com/visgl/deck.gl/issues/9504#issuecomment-7300827127

The comments make four promises:

- luma.gl#3621 links this project.
- Each bug gets one issue with before and after images.
- Each fix gets a pull request.
- A write-up of model parameter ownership comes before its patches are proposed.

## 1. visgl/luma.gl#3621, the glTF extension and conformance tracker

I can take the "WebGL2/WebGPU screenshot/reference-fidelity tests" item. I have a test runner that draws Khronos sample assets through deck.gl's `ScenegraphLayer` on WebGL2 and WebGPU. It runs luma.gl, deck.gl and loaders.gl from source at master, renders each case before and after a patch, and reports the image difference. It has 66 cases so far, on these models: NegativeScaleTest, TwoSidedPlane, MetalRoughSpheres, AlphaBlendModeTest, CompareNormal, TextureTransformTest, TextureTransformMultiTest, MultiUVTest, ClearCoatCarPaint, CarConcept, DamagedHelmet, EnvironmentTest, NodePerformanceTest and the Draco-compressed Box. The project is [chrisgervang/gltf-rendering-qa](https://github.com/chrisgervang/gltf-rendering-qa).

It found these glTF bugs in luma.gl master at `aa7dd81`. Each has its own issue with before and after images, and a pull request where I have a fix. I last updated this list on 2026-12-04.

- **On WebGPU, a mesh referenced by several nodes is drawn only at its last node.** NegativeScaleTest and TextureTransformTest show it. `parseGLTF` shares one `Model` between the nodes. The issue is #4137 and the fix is #4144. That fix gives each node its own model, and #4153 tracks sharing geometry and textures between them. On WebGL, a `ScenegraphAsset` placed several times still draws such a mesh only at its last node, which is #4191.
- **Front faces are not reversed under mirrored nodes.** NegativeScaleTest shows it, and glTF 2.0 section 3.7.4 requires the reversal. The issue is #4138 and the fix is #4147, which is stacked on #4144. It chooses the winding when the file is parsed, and #4154 tracks a scale that changes sign at run time.
- **The PBR shaders ignore `baseColorMapEnabled`, `normalMapEnabled` and `metallicRoughnessMapEnabled`.** DamagedHelmet and CompareNormal show it. The issue is #4139, and the fix #4145 merged on 2026-12-04. This relates to the material-variant specialization item.
- **`KHR_texture_transform` rotation turns the wrong way.** TextureTransformTest and TextureTransformMultiTest show it. The matrix follows the GLSL sample in the extension's README, which has its sines swapped, as KhronosGroup/glTF#1563 reports. The issue is #4141, and the fix #4156 merged on 2026-12-04. loaders.gl bakes with the same matrix. That issue is visgl/loaders.gl#4693, and its fix visgl/loaders.gl#4694 is merged and released in loaders.gl 5.0.4. The I3S writer had the same rotation, and its fix visgl/loaders.gl#4695 is merged too.
- **With loaders.gl's defaults, the two `KHR_texture_transform` test models draw blank panels.** loaders.gl bakes the transforms into `TEXCOORD_2` and up, and luma.gl skips those sets with a warning. I have not filed this, because it is a question of the default in loaders.gl. The write-up is [loaders-texture-transform.md](https://github.com/chrisgervang/gltf-rendering-qa/blob/main/issues/loaders-texture-transform.md).
- **Plain `BLEND` materials keep depth writes on.** AlphaBlendModeTest shows it. The issue is #4143. Turning depth writes off is only right once blended surfaces are drawn last, so the draw order needs a decision first.
- **Normal mapping divides by zero where texture coordinates do not vary.** This is why ClearCoatCarPaint drew unshaded. The issue is #4142, and the fix #4157 merged on 2026-12-04.

Other findings from the same runs are not about glTF extensions:

- A glTF pipeline keeps `depth24plus` in a `depth32float` pass. The issue is #4140 and the fix is #4146.
- The prefiltered environment is blotchy with small bright lights at the default sample count. The write-up is [luma-prefilter-sample-count.md](https://github.com/chrisgervang/gltf-rendering-qa/blob/main/issues/luma-prefilter-sample-count.md).
- A `ScenegraphLayer` frame costs about 0.1 ms of main-thread time per draw at master, and most of that is uniform handling. The write-up is [luma-draw-cost.md](https://github.com/chrisgervang/gltf-rendering-qa/blob/main/issues/luma-draw-cost.md). The opt-in `trackUniformChanges` prototype on #3421, extended to `Material`, takes 66 to 73 % off that frame time on CarConcept. The numbers are in [this comment](https://github.com/visgl/luma.gl/pull/3421#issuecomment-7327461153). With the camera moving it takes 62 to 67 %, as [this follow-up](https://github.com/visgl/luma.gl/pull/3421#issuecomment-7356352405) shows.
- In deck.gl, `ScenegraphLayer` never passes `TEXCOORD_1`. The issue is visgl/deck.gl#11415 and the fix is visgl/deck.gl#11435.

## 2. visgl/deck.gl#11146, the HDR color support tracker

Here is a data point for the final scene-to-output pass and the lighting audit. `ScenegraphLayer`'s PBR output is the linear color raised to 1/2.2 and clamped per channel. It has no exposure and no tone curve. Under one directional light of intensity 8, the navy material of Khronos NegativeScaleTest turns pale cyan and the whites clip, the same on WebGL and WebGPU. luma.gl's PBR module already has exposure and tone mappers behind a define that the layer does not set.

I would rather the output transform tracked here solve this than a new default on the layer, so I am not opening a separate issue. I can add this scene as a test case for the SDR path. The write-up and images are in [deck-scenegraph-tone-mapping.md](https://github.com/chrisgervang/gltf-rendering-qa/blob/main/issues/deck-scenegraph-tone-mapping.md) in [chrisgervang/gltf-rendering-qa](https://github.com/chrisgervang/gltf-rendering-qa).

## 3. visgl/deck.gl#9504, the WebGPU tracker

I found these WebGPU-only bugs while comparing glTF renders on WebGL and WebGPU. The renders draw Khronos sample assets through `ScenegraphLayer` at deck.gl master `52a139b`. The write-ups and images are in [chrisgervang/gltf-rendering-qa](https://github.com/chrisgervang/gltf-rendering-qa). I am listing them here so the tracker has them, and I last updated the list on 2026-12-01.

- In `ScenegraphLayer`'s WGSL shader, back faces of double-sided materials are lit as if facing away. TwoSidedPlane shows it. The issue is #11412 and the fix is #11418.
- In core, with `ShadowMapEffect`, the shadow pass's `blend: false` and `cullMode: 'none'` stay on the models for the screen pass. The issue is #11416 and the fix is #11436.
- In core, the layer's polygon offset replaces a model's own depth bias. A patch exists. The write-up is [deck-webgpu-depth-bias.md](https://github.com/chrisgervang/gltf-rendering-qa/blob/main/issues/deck-webgpu-depth-bias.md).
- In core, deck.gl forces depth writes on over a model's own setting, so blended glTF materials write depth. A patch exists. The write-up is [deck-webgpu-model-depth-state.md](https://github.com/chrisgervang/gltf-rendering-qa/blob/main/issues/deck-webgpu-model-depth-state.md).
- `ShadowMapEffect` with a glTF model fails validation, because the model's pipeline keeps `depth24plus` in the `depth32float` shadow pass. The issue is visgl/luma.gl#4140 and the fix is visgl/luma.gl#4146.
- luma.gl draws a glTF mesh referenced by several nodes only at its last node. The issue is visgl/luma.gl#4137 and the fix is visgl/luma.gl#4144.
- A WebGPU canvas has no multisampling, so edges are aliased where WebGL's are not. A luma.gl patch adds an opt-in sample count. The write-up is [luma-webgpu-msaa.md](https://github.com/chrisgervang/gltf-rendering-qa/blob/main/issues/luma-webgpu-msaa.md).

The depth-bias and depth-write items are one design question, together with the same loss on WebGL. The question is whether `Layer` and the passes may overwrite pipeline parameters that a model sets for itself. I will write that up separately before proposing those patches. The draft is [model-parameter-ownership.md](https://github.com/chrisgervang/gltf-rendering-qa/blob/main/issues/model-parameter-ownership.md).
