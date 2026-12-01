# gltf: front faces are not reversed under mirrored nodes

## Summary

luma.gl draws every glTF triangle with a counter-clockwise front face, so under a node whose global
transform has a negative determinant (a negative scale) single-sided meshes are culled from the
wrong side and double-sided ones are lit from the inside. In the Khronos `NegativeScaleTest` the
"scale -1.0" row shows red X marks instead of green checks, and the mirrored spheres are lit
differently from the unmirrored ones.

## Reproduction

- Model: Khronos glTF-Sample-Assets `NegativeScaleTest` (`glTF-Binary/NegativeScaleTest.glb`).
  Its README explains each part of the test.
- View: deck.gl `ScenegraphLayer`, one instance at the origin, `OrbitView` looking at the front
  (+Z) of the model, PBR lighting with a uniform environment.
- Backends: WebGL2 and WebGPU. Two deck.gl defects hide this one, so the cases put deck.gl fixes
  under both variants: on WebGL, deck.gl master replaces each model's pipeline parameters before
  every draw, dropping both cull mode and front face (`qa/deck-material-pipeline-parameters`); on
  WebGPU, its WGSL shader never flips the normal of a back face, so double-sided shading does not
  depend on the front face (`qa/deck-wgsl-front-facing`).
- luma.gl "before" is `qa/luma-webgpu-shared-mesh` (see
  [luma-webgpu-shared-mesh.md](luma-webgpu-shared-mesh.md)): without it, WebGPU draws only one of
  the two sphere columns.
- Commands, in this project:
  `npm run qa -- --case luma-mirrored-node-front-face-with-deck-parameters` (WebGL2 and WebGPU),
  `npm run qa -- --case luma-mirrored-node-front-face-with-deck-wgsl-front-facing` (WebGPU), and
  `npm run qa -- --case luma-mirrored-node-front-face` (deck.gl master: the check marks change on
  WebGPU, nothing changes on WebGL).

## Actual

- [WebGL2](../results/luma-mirrored-node-front-face-with-deck-parameters/webgl-before.png) and
  [WebGPU](../results/luma-mirrored-node-front-face-with-deck-wgsl-front-facing/webgpu-before.png):
  red X marks under "front" and "back" in the "scale -1.0" row. The white sphere in the right column
  is flat, and the dark blue and metal spheres in the left column have no highlight (in this model
  the white sphere is mirrored in the right column, the other two in the left column, because their
  parent node has a negative scale too).

## Expected

Green checks in both rows and both sphere columns lit alike, as in the Khronos screenshot
(`Models/NegativeScaleTest/screenshot/screenshot-large.jpg`). After the fix:
[WebGL2](../results/luma-mirrored-node-front-face-with-deck-parameters/webgl-after.png),
[WebGPU](../results/luma-mirrored-node-front-face-with-deck-wgsl-front-facing/webgpu-after.png).

## Cause

- glTF 2.0 section 3.7.4: when the determinant of a node's global transform is negative, the winding
  of its triangles is clockwise.
- `modules/engine/src/gltf/gltf/create-gltf-model.ts`, `createGLTFModel`, sets depth, cull mode and
  material parameters but never `frontFace`, so every model keeps luma.gl's default `'ccw'`.
  `modules/engine/src/gltf/parsers/parse-gltf.ts`, `parseGLTF`, does not look at node determinants.
  Under a mirrored node the outside faces are clockwise on screen: `cullMode: 'back'` removes them
  (the check boxes in the second row show their back face, an X), and for double-sided materials the
  shader flips the normal of what it takes for a back face, turning the outside normals inward.
- Front face is pipeline state (`Model.parameters`, the WebGPU `primitive.frontFace`), so one model
  cannot be drawn with both windings, and `parseGLTF` shares one model between all nodes that
  reference a mesh. `NegativeScaleTest` draws each of its three sphere meshes from a mirrored and an
  unmirrored node, so setting the front face on the shared model fixes one column and breaks the
  other.

## Proposed fix

[`patches/luma.gl/luma-mirrored-node-front-face.patch`](../patches/luma.gl/luma-mirrored-node-front-face.patch)
(branch `qa/luma-mirrored-node-front-face`): two commits, stacked on `luma-webgpu-shared-mesh`. Its
own commit changes `parse-gltf.ts` (+51 −4):

- `getMirroredGLTFNodeIds` finds the mirrored nodes from the node hierarchy: the sign of each local
  determinant (the matrix, or the product of the scale factors) carried down each tree.
- Each shared mesh takes the winding of the first node that draws it and is created with
  `frontFace: 'cw'` (through `modelOptions.parameters`) when that node is mirrored. A node of the
  other winding gets its own copy of the mesh, created with its own front face. Unmirrored meshes
  are created exactly as before.

Results (luma.gl before is `qa/luma-webgpu-shared-mesh`): WebGL2 with deck.gl's parameter fix,
RMSE 0.0386; WebGPU with deck.gl's WGSL fix, RMSE 0.0389; WebGPU on deck.gl master, RMSE 0.0380
(check marks only); WebGL on deck.gl master, RMSE 0 (deck.gl drops the front face). The after images
match the Khronos screenshot in which faces show and where light falls; colours are lighter because
the layer does no tone mapping. A Node check of `parseGLTF` with luma.gl's `NullDevice`
([luma-mirrored-node-front-face-check](luma-mirrored-node-front-face-check/output.txt)) covers a node
mirrored by a matrix, a node mirrored twice (a mirroring matrix above a negative scale) and a mesh
drawn only under a mirrored node.

Known limits:

- Windings are decided once, from the authored transforms. An animation that changes the sign of a
  scale, negative determinants among `EXT_mesh_gpu_instancing` transforms, skinned meshes (whose
  winding follows the joint matrices) and a mirroring transform added by the renderer (a negative
  `getScale` in deck.gl) are not followed.
- On WebGL, each node whose winding differs from its mesh's first node gets its own copy; copies are
  not shared between such nodes. On WebGPU every reused mesh is already copied per node by
  `luma-webgpu-shared-mesh`.
- It is stacked on `luma-webgpu-shared-mesh` because both edit the same mesh-copy condition. The
  logic does not depend on it; applied to master alone (`git apply --3way`) its commit conflicts
  only in that condition list.
- Through deck.gl, WebGL needs deck.gl to keep the model's parameters
  (`deck-material-pipeline-parameters`), and the double-sided half on WebGPU needs
  `deck-wgsl-front-facing`.

## Environment

- luma.gl `aa7dd814892f9bd2f1128e128e12defa290cb064` (master, 2026-11-30), deck.gl
  `52a139b494f200326dc125b179d5fc006ea8dd2c`, loaders.gl `e21cb590f5deaa4d64d31e767f659aa09ba8e3b4`,
  glTF-Sample-Assets `e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea`.
- Chrome 158.0.8127.37, headless, macOS, Apple M1 Max: WebGPU on the Metal adapter (`apple`,
  `metal-3`), WebGL2 on ANGLE's Metal backend.
