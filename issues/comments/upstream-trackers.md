# Comments for existing upstream trackers

Posted on 2026-11-30 as written below. Each stands alone, without links to this project,
because this project is not published yet.

- 1: https://github.com/visgl/luma.gl/issues/3621#issuecomment-7300826115
- 2: https://github.com/visgl/deck.gl/issues/11146#issuecomment-7300826578
- 3: https://github.com/visgl/deck.gl/issues/9504#issuecomment-7300827127

They promise: the harness published and linked from luma.gl#3621, one issue with before and after
images per bug, a PR where a fix exists, and a write-up of model parameter ownership before its
three patches are proposed.

## 1. visgl/luma.gl#3621, Tracker: glTF extension completeness, glTF 2.1 and conformance

I can take the "WebGL2/WebGPU screenshot/reference-fidelity tests" item. I have a harness that
draws Khronos sample assets through deck.gl's `ScenegraphLayer` on both backends, with luma.gl,
deck.gl and loaders.gl run from source at master, before and after a patch, and reports the image
difference. It has 43 cases so far, on NegativeScaleTest, TwoSidedPlane, MetalRoughSpheres,
AlphaBlendModeTest, CompareNormal, TextureTransformTest, TextureTransformMultiTest, CarConcept,
DamagedHelmet, EnvironmentTest, NodePerformanceTest and Box (Draco). I'll publish it and link it
here.

It found these glTF bugs in luma.gl master (`aa7dd81`). Each will get its own issue with before
and after images, and a PR where I have a fix:

- **WebGPU: a mesh referenced by several nodes is drawn only at its last node**
  (NegativeScaleTest, TextureTransformTest). `parseGLTF` shares one `Model` between the nodes.
  Fix ready.
- **Front faces are not reversed under mirrored nodes** (NegativeScaleTest; glTF 2.0 section
  3.7.4). Fix ready, stacked on the one above.
- **The PBR shaders ignore `baseColorMapEnabled`, `normalMapEnabled` and
  `metallicRoughnessMapEnabled`** (DamagedHelmet, CompareNormal). Fix ready. Related to the
  material-variant specialization item.
- **`KHR_texture_transform`:** with loaders.gl's defaults the transforms are baked into
  `TEXCOORD_2` and up, which luma.gl skips with a warning, so TextureTransformTest and
  TextureTransformMultiTest draw blank panels. With the extension excluded from loaders.gl,
  luma.gl applies offset and scale correctly, but rotation comes out in the opposite direction
  from the Khronos screenshots. No fix yet.
- **Plain `BLEND` materials keep depth writes on.** Not investigated.
- **ClearCoatCarPaint draws unshaded under default lights**, on both backends. Not investigated.

Other luma.gl findings from the same runs are not about glTF extensions and will get their own
issues: a glTF pipeline keeps `depth24plus` in a `depth32float` pass, the prefiltered environment
is blotchy with small bright lights at the default sample count, and the per-draw cost of
uniform handling on glTF scenes.

## 2. visgl/deck.gl#11146, Tracker: HDR color support

A data point for the final scene-to-output pass and the lighting audit. `ScenegraphLayer`'s PBR
output is the linear colour raised to 1/2.2 and clamped per channel, with no exposure and no tone
curve. Under one directional light of intensity 8, the navy material of Khronos NegativeScaleTest
turns pale cyan and the whites flatten at the clamp, the same on WebGL and WebGPU. luma.gl's PBR
module already has exposure and tone mappers behind a define that the layer does not set.

I would rather this be solved by the output transform tracked here than by a new default on the
layer, so I am not opening a separate issue. I can add this scene as a test case for the SDR
path.

## 3. visgl/deck.gl#9504, Tracker: WebGPU

WebGPU-only bugs found while comparing glTF renders on both backends (Khronos sample assets
through `ScenegraphLayer`, deck.gl master `52a139b`). Each will get its own issue with before and
after images. Listing them here so the tracker has them:

- `ScenegraphLayer` WGSL: back faces of double-sided materials are lit as if facing away
  (TwoSidedPlane). Fix ready.
- core: a model's own depth bias is replaced by the layer's polygon offset. Patch exists.
- core: a model's own depth-write setting is forced on, so blended glTF materials write depth.
  Patch exists.
- core: with `ShadowMapEffect`, the shadow pass's `blend: false` and `cullMode: 'none'` stay on
  the models for the screen pass. No fix yet.
- `ShadowMapEffect` with a glTF model fails validation: the model's pipeline keeps `depth24plus`
  in the `depth32float` shadow pass. luma.gl fix ready.
- luma.gl: a glTF mesh referenced by several nodes is drawn only at its last node. luma.gl fix
  ready.
- A WebGPU canvas has no multisampling, so edges are aliased where WebGL's are not. A luma.gl
  patch adds an opt-in sample count.

The second, third and fourth are one design question: whether `Layer` and the passes may
overwrite pipeline parameters that a model sets for itself. I will write that up separately
before proposing the patches.
