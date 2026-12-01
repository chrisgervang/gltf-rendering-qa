# webgpu: canvas contexts have no antialiasing

## Summary

A WebGL canvas context antialiases its default framebuffer, because `antialias` defaults to true. A
WebGPU canvas context has no such option and always draws single-sampled. The same deck.gl scene
therefore has jagged geometry edges on WebGPU only. The proposed fix adds `samples` to the canvas
context props and lets models take the sample count from the framebuffer they draw into.

## Reproduction

- Model: Khronos `TextureTransformTest` in its glTF variant, with `KHR_texture_transform` left to
  luma.gl. deck.gl's `ScenegraphLayer` draws it over a dark background, so the quad edges have
  contrast.
- View: an `OrbitView` with Y up looks down at 25 degrees from 20 degrees to the side. The canvas
  is 800 × 600 at device pixel ratio 1.
- Backends: WebGPU, with WebGL as the reference.
- Both variants set the device prop `deviceProps.webgpu.createCanvasContext.samples = 4`. RMSE is
  the normalized root-mean-square error between two images. luma.gl master accepts the prop and
  ignores it. Its before image is identical to a run without the prop, with RMSE 0. The branch
  without the prop is identical to master, also with RMSE 0, so the change is opt-in.
- Command, in this project: `npm run qa -- --case luma-webgpu-msaa`. The case file is
  `cases/luma-webgpu-msaa.json`.

## Actual

WebGPU draws hard stair steps along the quad edges, as in
`../results/luma-webgpu-msaa/webgpu-before-crop.png`. That image is a 120 × 75 pixel crop enlarged
5 times without smoothing. The full frame is `../results/luma-webgpu-msaa/webgpu-before.png`.

## Expected

The edge pixels should be blended, as WebGL draws them. The WebGL reference is
`../results/luma-webgpu-msaa/webgl-after-crop.png`. With the proposed fix, WebGPU draws
`../results/luma-webgpu-msaa/webgpu-after-crop.png`. The side-by-side sheet is
`../results/luma-webgpu-msaa/webgpu-sheet-crop.png`.

| RMSE (0 to 1) | Full frame | Crop |
| --- | --- | --- |
| WebGPU before against after | 0.0181 | 0.0296 |
| WebGL against WebGPU before | 0.0311 | 0.0310 |
| WebGL against WebGPU after | 0.0248 | 0.0100 |

The last two rows were computed by hand with `magick compare -metric RMSE` on the images in the
results folder. The remaining full-frame difference from WebGL is shading and a few marker quads
that WebGPU does not draw, not edges. Those quads belong to a mesh drawn from several nodes, which
is the subject of the `luma-webgpu-shared-mesh` case in this project. The branch leaves WebGL
unchanged, with RMSE 0.

## Cause

In `modules/core/src/webgpu/adapter/webgpu-canvas-context.ts`, the canvas context builds its
default framebuffer from the single-sampled canvas texture and a single-sampled depth texture.
`WebGPUFramebuffer` can already resolve multisampled color attachments into their public views,
but nothing asks for them. `CanvasContextProps` in `modules/core/src/api/adapter/canvas-surface.ts`
has no option for it. Separately, `GPUVectorModel` in `modules/engine/src/model/gpu-vector-model.ts`
follows the attachment formats of the framebuffer it draws into but not its sample count. A
multisampled target would therefore need every pipeline to set `sampleCount` by hand.

## Proposed fix

The patch is `../patches/luma.gl/luma-webgpu-msaa.patch`, on branch `qa/luma-webgpu-msaa`. It
changes 4 files, +57 −4. The fix has two parts:

- `CanvasContextProps.samples` takes 1 or 4 and defaults to 1. With 4, the WebGPU canvas context
  keeps a 4× color target and a 4× depth target at the drawing-buffer size. Each frame's default
  framebuffer draws into them and resolves into the canvas texture.
- `GPUVectorModel` reads the sample count of the framebuffer it draws into, as it already does for
  attachment formats, and builds its pipeline with that count unless the model sets `sampleCount`.

Known limits:

- The API needs a decision between a per-canvas `samples`, as here, and a device-level antialias
  option like WebGL's context attribute. The fix accepts only 1 and 4, the counts WebGPU
  guarantees.
- The fix creates the 4× depth target without `TEXTURE_BINDING` usage. Code that samples the
  canvas depth texture, if any exists, would break with `samples: 4`.
- Only models that go through `GPUVectorModel` pick up the count. Other pipelines drawn into the
  canvas must set `sampleCount` themselves. Post-processing effects, which render the scene into
  their own targets, do not get it. This was not tried here.
- Each canvas holds one 4× color texture and one 4× depth texture in memory, recreated on resize.

## Environment

- luma.gl master `aa7dd814892f9bd2f1128e128e12defa290cb064`, deck.gl master
  `52a139b494f200326dc125b179d5fc006ea8dd2c` and loaders.gl master
  `e21cb590f5deaa4d64d31e767f659aa09ba8e3b4` run from source. All three are from 2026-11-30.
- Headless Chrome 158.0.8127.37 runs on macOS 26.3. WebGPU runs on the Apple M1 Max Metal adapter,
  `metal-3`, and WebGL2 on ANGLE Metal.
