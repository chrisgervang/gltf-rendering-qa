# gltf: on WebGPU, a mesh drawn from several nodes appears only at the last node

## Summary

On WebGPU, when a glTF mesh is referenced by more than one node, every instance of it is drawn
with the transform of the last node, so the other instances are missing. `parseGLTF` shares one
`Model` between those nodes, and on WebGPU a `Model`'s uniform buffers hold one value for all its
draws in a render pass.

## Reproduction

- Models: Khronos glTF-Sample-Assets `NegativeScaleTest` (`glTF-Binary/NegativeScaleTest.glb`,
  three sphere meshes, each drawn from two nodes) and `TextureTransformTest`
  (`glTF/TextureTransformTest.gltf`: the "correct" marker mesh is drawn from three nodes, the
  "not supported" marker mesh from two).
- View: deck.gl `ScenegraphLayer`, one instance at the origin, `OrbitView` looking at the front
  (+Z) of the model, PBR lighting. The camera and lights are in the case files.
- Backend: WebGPU. WebGL2 draws the same scene correctly.
- Command, in this project:
  `npm run qa -- --case luma-webgpu-shared-mesh --case luma-webgpu-shared-mesh-texture-transform-test`
- Minimal experiment: `node issues/luma-webgpu-shared-mesh-experiment/draw-visits.mjs webgpu all`
  (also `first`, `last`, and `webgl all`); its output is in
  [luma-webgpu-shared-mesh-experiment/output.txt](luma-webgpu-shared-mesh-experiment/output.txt).

## Actual

- [NegativeScaleTest, WebGPU, master](../results/luma-webgpu-shared-mesh/webgpu-before.png): the
  left sphere column (under "1.0") is missing.
- [TextureTransformTest, WebGPU, master](../results/luma-webgpu-shared-mesh-texture-transform-test/webgpu-before.png):
  one of the three "correct" markers and one of the two "not supported" markers are drawn, at the
  position of the last node that references each mesh.

## Expected

- [NegativeScaleTest, WebGL2, master](../results/luma-webgpu-shared-mesh/webgl-before.png) and the
  Khronos screenshot (`Models/NegativeScaleTest/screenshot/screenshot-large.jpg`): both sphere columns.
- [TextureTransformTest, WebGL2, master](../results/luma-webgpu-shared-mesh-texture-transform-test/webgl-before.png)
  and `Models/TextureTransformTest/screenshot/screenshot.jpg`: every marker in place.

## Cause

- `modules/engine/src/gltf/parsers/parse-gltf.ts`, `parseGLTF`: one mesh `GroupNode` is created per
  glTF mesh (`gltfMeshIdToNodeMap`) and the same node is added to every glTF node that references
  the mesh. A node gets its own copy only for lightmaps, `EXT_mesh_gpu_instancing`, morph targets,
  independent skins and published transforms.
- A renderer then draws the same `Model` once per node in one render pass, changing its transform
  uniform in between. deck.gl's `ScenegraphLayer.draw`
  (`modules/mesh-layers/src/scenegraph-layer/scenegraph-layer.ts`) sets
  `scenegraph.sceneModelMatrix` with `model.shaderInputs.setProps` and calls `model.draw` for each
  visit of the scenegraph traversal. luma.gl's own glTF example (`examples/gltf/features/app.ts`,
  `onRender`) does the same with `pbrProjection` (read, not run).
- `GPUVectorModel._draw` (`modules/engine/src/model/gpu-vector-model.ts`) calls
  `updateShaderInputs()` without a command encoder on WebGPU, and `UniformStore.updateUniformBuffer`
  (`modules/core/src/api/portable/uniform-store.ts`) writes the model's single managed buffer per
  uniform block with `Buffer.write`, that is `queue.writeBuffer`. Queue writes run before the command
  buffer that holds the render pass is submitted, so every draw of the model in the pass reads the
  values written last. The comment in `_draw` notes that WebGPU uploads cannot be encoded once the
  pass is open. On WebGL the uniform update is ordered with each draw.
- The experiment wraps `GPUVectorModel.prototype.draw` in the page. In one frame on master, the
  three sphere models are each drawn twice in the same pass, with two different node transforms;
  the draw sequence is the same on WebGL and WebGPU. On WebGPU, drawing both visits gives the same
  image as drawing only the last visit (normalised RMSE 0.0003, the noise level), and drawing only
  the first visit puts the spheres in the left column (RMSE 0.068 against drawing both).

The defect is in luma.gl: deck.gl's draw loop is the natural one for a scenegraph, luma.gl's own
example uses it too, and deck.gl has no way to give a shared `Model` a second uniform buffer.

## Proposed fix

[`patches/luma.gl/luma-webgpu-shared-mesh.patch`](../patches/luma.gl/luma-webgpu-shared-mesh.patch)
(branch `qa/luma-webgpu-shared-mesh`, 1 file, +3 −1): on WebGPU, every node after the first that
references a mesh gets its own copy of it, as nodes with published transforms already did (those
are WebGPU only, so the new condition covers them). WebGL keeps sharing one model per mesh.

After the fix, [NegativeScaleTest on WebGPU](../results/luma-webgpu-shared-mesh/webgpu-sheet.png)
draws both sphere columns (RMSE 0.0476 against master) and
[TextureTransformTest on WebGPU](../results/luma-webgpu-shared-mesh-texture-transform-test/webgpu-sheet.png)
draws all five markers (RMSE 0.0318); both match their WebGL renders. WebGL is unchanged (RMSE 0
for both models).

Known limits:

- Memory and load time on WebGPU: each copy uploads the primitive's vertex and index buffers again,
  and the textures `parsePBRMaterial` uploads for each primitive (they are not cached per image
  today). Materials stay shared. An asset that reuses one textured mesh from hundreds of nodes pays
  for hundreds of copies; assets that use `EXT_mesh_gpu_instancing` are not affected.
- The general fix belongs in `Model`: give each draw of a model in one WebGPU pass its own uniform
  slot, as `GPUVectorModel.drawBatches` already does for vector batches with `BatchUniformBuffer`.
  That would cover any model drawn several times in a pass, not only glTF, but it touches bind-group
  caching and the lifetime of the slots, which is more than this patch should do.
- Code outside `parseGLTF` that draws one luma.gl model several times per WebGPU pass with different
  uniforms is not covered.

## Environment

- luma.gl `aa7dd814892f9bd2f1128e128e12defa290cb064` (master, 2026-11-30), deck.gl
  `52a139b494f200326dc125b179d5fc006ea8dd2c`, loaders.gl `e21cb590f5deaa4d64d31e767f659aa09ba8e3b4`,
  glTF-Sample-Assets `e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea`.
- Chrome 158.0.8127.37, headless, macOS, Apple M1 Max: WebGPU on the Metal adapter (`apple`,
  `metal-3`), WebGL2 on ANGLE's Metal backend.
