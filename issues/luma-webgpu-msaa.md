# webgpu: canvas contexts have no antialiasing

## Summary

A WebGL canvas context antialiases its default framebuffer (`antialias` defaults to true); a WebGPU
canvas context has no such option and always draws single-sampled, so the same deck.gl scene has
jagged geometry edges on WebGPU only. The proposed change adds `samples` to the canvas context props
and lets models take the sample count from the framebuffer they draw into.

## Reproduction

- Model: Khronos `TextureTransformTest` (glTF, `KHR_texture_transform` left to luma.gl), drawn by
  deck.gl's `ScenegraphLayer` over a dark background so the quad edges have contrast.
- View: `OrbitView`, Y up, looking down at 25 degrees from 20 degrees to the side; 800 × 600 at
  device pixel ratio 1.
- Backends: WebGPU, with WebGL as the reference.
- Device props on both variants: `deviceProps.webgpu.createCanvasContext.samples = 4`. luma.gl
  master accepts the prop and ignores it: its before image is identical to a run without the prop
  (RMSE 0), and the branch without the prop is identical to master (RMSE 0), so the change is
  opt-in.
- In this project: `npm run qa -- --case luma-webgpu-msaa` (case file `cases/luma-webgpu-msaa.json`).

## Actual

Hard stair steps along the quad edges on WebGPU:
`../results/luma-webgpu-msaa/webgpu-before-crop.png` (a 120 × 75 pixel crop enlarged 5 times
without smoothing; full frame `../results/luma-webgpu-msaa/webgpu-before.png`).

## Expected

Blended edge pixels, as WebGL draws them: reference
`../results/luma-webgpu-msaa/webgl-after-crop.png`. With the proposed change:
`../results/luma-webgpu-msaa/webgpu-after-crop.png` (side by side:
`../results/luma-webgpu-msaa/webgpu-sheet-crop.png`).

| RMSE (0 to 1) | Full frame | Crop |
| --- | --- | --- |
| WebGPU before against after | 0.0181 | 0.0296 |
| WebGL against WebGPU before | 0.0311 | 0.0310 |
| WebGL against WebGPU after | 0.0248 | 0.0100 |

The last two rows were computed by hand with `magick compare -metric RMSE` on the images in the
results folder. The remaining full-frame difference from WebGL is shading and a few marker quads
that WebGPU does not draw (a mesh drawn from several nodes; the `luma-webgpu-shared-mesh` case in
this project), not edges. WebGL is unchanged by the
branch (RMSE 0).

## Cause

`modules/core/src/webgpu/adapter/webgpu-canvas-context.ts`: the canvas context builds its default
framebuffer from the single-sampled canvas texture and a single-sampled depth texture.
`WebGPUFramebuffer` can already resolve multisampled colour attachments into their public views,
but nothing asks for them, and `CanvasContextProps` (`modules/core/src/api/adapter/canvas-surface.ts`)
has no option for it. Separately, `GPUVectorModel` (`modules/engine/src/model/gpu-vector-model.ts`)
follows the attachment formats of the framebuffer it draws into but not its sample count, so a
multisampled target would need every pipeline to set `sampleCount` by hand.

## Proposed fix

`../patches/luma.gl/luma-webgpu-msaa.patch` (branch `qa/luma-webgpu-msaa`, 4 files, +57 −4):

- `CanvasContextProps.samples` (1 or 4, default 1). With 4, the WebGPU canvas context keeps a 4×
  colour target and a 4× depth target at the drawing-buffer size; each frame's default
  framebuffer draws into them and resolves into the canvas texture.
- `GPUVectorModel` reads the sample count of the framebuffer it draws into, as it already does for
  attachment formats, and builds its pipeline with that count unless the model sets `sampleCount`.

Known limits:

- The API needs a decision: a per-canvas `samples` as here, or a device-level antialias option like
  WebGL's context attribute. Only 1 and 4 are accepted (what WebGPU guarantees).
- The 4× depth target is created without `TEXTURE_BINDING` usage, so code that samples the canvas
  depth texture (if any) would break with `samples: 4`.
- Only models that go through `GPUVectorModel` pick up the count; other pipelines drawn into the
  canvas must set `sampleCount` themselves. Effects that render the scene into their own targets
  (post-processing) do not get it; not tried here.
- Memory: one 4× colour and one 4× depth texture per canvas, recreated on resize.

## Environment

- luma.gl master `aa7dd814892f9bd2f1128e128e12defa290cb064`, deck.gl master
  `52a139b494f200326dc125b179d5fc006ea8dd2c`, loaders.gl master
  `e21cb590f5deaa4d64d31e767f659aa09ba8e3b4` (all 2026-11-30), run from source.
- Chrome 158.0.8127.37, headless, macOS 26.3; WebGPU on the Apple M1 Max Metal adapter
  (`metal-3`), WebGL2 on ANGLE Metal.
