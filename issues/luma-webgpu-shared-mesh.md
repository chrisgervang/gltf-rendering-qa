# gltf: on WebGPU, a mesh drawn from several nodes appears only at the last node

## Summary

On WebGPU, when more than one node references a glTF mesh, every instance of the mesh is drawn
with the transform of the last node. The other instances are missing. `parseGLTF` shares one
`Model` between those nodes. On WebGPU, a `Model`'s uniform buffers hold one value for all its
draws in a render pass.

## Reproduction

- Models: Khronos glTF-Sample-Assets `NegativeScaleTest` and `TextureTransformTest`.
  `NegativeScaleTest` is `glTF-Binary/NegativeScaleTest.glb`, with three sphere meshes, each drawn
  from two nodes. `TextureTransformTest` is `glTF/TextureTransformTest.gltf`. Its "correct" marker
  mesh is drawn from three nodes, and its "not supported" marker mesh from two.
- View: a deck.gl `ScenegraphLayer` draws one instance at the origin with PBR lighting. An
  `OrbitView` looks at the +Z front of the model. The camera and lights are in the case files.
- Backend: WebGPU. WebGL2 draws the same scene correctly.
- Command, in this project:
  `npm run qa -- --case luma-webgpu-shared-mesh --case luma-webgpu-shared-mesh-texture-transform-test`
- Minimal experiment: `node issues/luma-webgpu-shared-mesh-experiment/draw-visits.mjs webgpu all`.
  It also runs with `first`, `last`, and `webgl all`. Its output is in
  [luma-webgpu-shared-mesh-experiment/output.txt](luma-webgpu-shared-mesh-experiment/output.txt).

## Actual

- [NegativeScaleTest, WebGPU, master](../results/luma-webgpu-shared-mesh/webgpu-before.png): the
  left sphere column, under "1.0", is missing.
- [TextureTransformTest, WebGPU, master](../results/luma-webgpu-shared-mesh-texture-transform-test/webgpu-before.png):
  one of the three "correct" markers and one of the two "not supported" markers are drawn, each at
  the position of the last node that references its mesh.

## Expected

- [NegativeScaleTest, WebGL2, master](../results/luma-webgpu-shared-mesh/webgl-before.png) and the
  Khronos screenshot `Models/NegativeScaleTest/screenshot/screenshot-large.jpg` show both sphere
  columns.
- [TextureTransformTest, WebGL2, master](../results/luma-webgpu-shared-mesh-texture-transform-test/webgl-before.png)
  and `Models/TextureTransformTest/screenshot/screenshot.jpg` show every marker in place.

## Cause

- `parseGLTF` in `modules/engine/src/gltf/parsers/parse-gltf.ts` creates one mesh `GroupNode` per
  glTF mesh in `gltfMeshIdToNodeMap`. It adds the same node to every glTF node that references the
  mesh. A node gets its own copy only for lightmaps, `EXT_mesh_gpu_instancing`, morph targets,
  independent skins and published transforms.
- A renderer then draws the same `Model` once per node in one render pass and changes its transform
  uniform between the draws. deck.gl's `ScenegraphLayer.draw` in
  `modules/mesh-layers/src/scenegraph-layer/scenegraph-layer.ts` sets `scenegraph.sceneModelMatrix`
  with `model.shaderInputs.setProps` and calls `model.draw` for each visit of the scenegraph
  traversal. `onRender` in luma.gl's own glTF example, `examples/gltf/features/app.ts`, does the
  same with `pbrProjection`. That example was read, not run.
- On WebGPU, `GPUVectorModel._draw` in `modules/engine/src/model/gpu-vector-model.ts` calls
  `updateShaderInputs()` without a command encoder. `UniformStore.updateUniformBuffer` in
  `modules/core/src/api/portable/uniform-store.ts` writes the model's single managed buffer per
  uniform block with `Buffer.write`, which is `queue.writeBuffer`. Queue writes run before the
  command buffer that holds the render pass is submitted, so every draw of the model in the pass
  reads the values written last. The comment in `_draw` notes that WebGPU uploads cannot be encoded
  once the pass is open. On WebGL the uniform update is ordered with each draw.
- The experiment wraps `GPUVectorModel.prototype.draw` in the page. In one frame on master, each of
  the three sphere models is drawn twice in the same pass, with two different node transforms. The
  draw sequence is the same on WebGL and WebGPU. RMSE is the normalized root-mean-square error
  between two images. On WebGPU, drawing both visits gives the same image as drawing only the last
  visit, with an RMSE of 0.0003, which is the noise level. Drawing only the first visit puts the
  spheres in the left column, with an RMSE of 0.068 against drawing both.

The defect is in luma.gl. deck.gl's draw loop is the natural one for a scenegraph, and luma.gl's
own example uses it too. deck.gl has no way to give a shared `Model` a second uniform buffer.

## Proposed fix

The patch is
[`patches/luma.gl/luma-webgpu-shared-mesh.patch`](../patches/luma.gl/luma-webgpu-shared-mesh.patch),
on branch `qa/luma-webgpu-shared-mesh`. It changes 1 file, +3 −1. With the fix, on WebGPU every
node after the first that references a mesh gets its own copy of the mesh, as nodes with published
transforms already did. Nodes with published transforms exist only on WebGPU, so the new condition
covers them. WebGL keeps sharing one model per mesh.

After the fix, [NegativeScaleTest on WebGPU](../results/luma-webgpu-shared-mesh/webgpu-sheet.png)
draws both sphere columns, with an RMSE of 0.0476 against master.
[TextureTransformTest on WebGPU](../results/luma-webgpu-shared-mesh-texture-transform-test/webgpu-sheet.png)
draws all five markers, with an RMSE of 0.0318. Both match their WebGL renders. WebGL is
unchanged, with an RMSE of 0 for both models.

Known limits:

- Memory and load time grow on WebGPU. Each copy uploads the primitive's vertex and index buffers
  again. It also uploads again the textures that `parsePBRMaterial` uploads for each primitive,
  because luma.gl does not cache them per image today. Materials stay shared. An asset that reuses
  one textured mesh from hundreds of nodes pays for hundreds of copies. Assets that use
  `EXT_mesh_gpu_instancing` are not affected.
- The general fix belongs in `Model`. Each draw of a model in one WebGPU pass would get its own
  uniform slot, as `GPUVectorModel.drawBatches` already does for vector batches with
  `BatchUniformBuffer`. That fix would cover any model drawn several times in a pass, not only glTF
  models. It touches bind-group caching and the lifetime of the slots, which is more than this
  patch should do.
- Code outside `parseGLTF` that draws one luma.gl model several times per WebGPU pass with different
  uniforms is not covered.

## Environment

- Commits: luma.gl `aa7dd814892f9bd2f1128e128e12defa290cb064` on master as of 2026-11-30, deck.gl
  `52a139b494f200326dc125b179d5fc006ea8dd2c`, loaders.gl `e21cb590f5deaa4d64d31e767f659aa09ba8e3b4`
  and glTF-Sample-Assets `e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea`.
- Browser: headless Chrome 158.0.8127.37 on macOS and an Apple M1 Max. WebGPU runs on the Metal
  adapter, identified as `apple` and `metal-3`. WebGL2 runs on ANGLE's Metal backend.
