# gltf: front faces are not reversed under mirrored nodes

## Summary

luma.gl draws every glTF triangle with a counter-clockwise front face. Under a node whose global
transform has a negative determinant, such as a negative scale, luma.gl culls single-sided meshes
from the wrong side and lights double-sided ones from the inside. In the Khronos `NegativeScaleTest`
the "scale -1.0" row shows red X marks instead of green checks. The mirrored spheres are lit
differently from the unmirrored ones.

## Reproduction

- Model: Khronos glTF-Sample-Assets `NegativeScaleTest` at `glTF-Binary/NegativeScaleTest.glb`.
  Its README explains each part of the test.
- View: deck.gl `ScenegraphLayer` with one instance at the origin, an `OrbitView` looking at the
  front of the model on +Z, and PBR lighting with a uniform environment.
- Backends: WebGL2 and WebGPU. Two deck.gl defects hide this one, so the cases put a deck.gl fix
  under both variants. On WebGL, deck.gl master replaces each model's pipeline parameters before
  every draw and drops both cull mode and front face. That fix is on branch
  `qa/deck-material-pipeline-parameters`. On WebGPU, deck.gl's WGSL shader never flips the normal of
  a back face, so double-sided shading does not depend on the front face. That fix is on branch
  `qa/deck-wgsl-front-facing`.
- The luma.gl "before" is `qa/luma-webgpu-shared-mesh`, described in
  [luma-webgpu-shared-mesh.md](luma-webgpu-shared-mesh.md). Without that branch, WebGPU draws only
  one of the two sphere columns.
- Commands, in this project:
  `npm run qa -- --case luma-mirrored-node-front-face-with-deck-parameters` runs on WebGL2 and
  WebGPU. `npm run qa -- --case luma-mirrored-node-front-face-with-deck-wgsl-front-facing` runs on
  WebGPU. `npm run qa -- --case luma-mirrored-node-front-face` runs on deck.gl master. There the
  check marks change on WebGPU, and nothing changes on WebGL.

## Actual

- [WebGL2](../results/luma-mirrored-node-front-face-with-deck-parameters/webgl-before.png) and
  [WebGPU](../results/luma-mirrored-node-front-face-with-deck-wgsl-front-facing/webgpu-before.png)
  show red X marks under "front" and "back" in the "scale -1.0" row. The white sphere in the right
  column is flat. The dark blue and metal spheres in the left column have no highlight. In this
  model the white sphere is mirrored in the right column. The other two are mirrored in the left
  column, because their parent node has a negative scale too.

## Expected

Both rows should show green checks, and both sphere columns should be lit alike, as in the Khronos
screenshot at `Models/NegativeScaleTest/screenshot/screenshot-large.jpg`. The images after the fix
are [WebGL2](../results/luma-mirrored-node-front-face-with-deck-parameters/webgl-after.png) and
[WebGPU](../results/luma-mirrored-node-front-face-with-deck-wgsl-front-facing/webgpu-after.png).

## Cause

- glTF 2.0 section 3.7.4 says that when the determinant of a node's global transform is negative,
  the winding of its triangles is clockwise.
- `createGLTFModel` in `modules/engine/src/gltf/gltf/create-gltf-model.ts` sets depth, cull mode and
  material parameters but never `frontFace`. So every model keeps luma.gl's default `'ccw'`.
  `parseGLTF` in `modules/engine/src/gltf/parsers/parse-gltf.ts` does not look at node determinants.
  Under a mirrored node the outside faces are clockwise on screen. `cullMode: 'back'` removes them,
  so the check boxes in the second row show their back face, which is an X. For double-sided
  materials the shader flips the normal of what it takes for a back face, which turns the outside
  normals inward.
- Front face is pipeline state. It lives in `Model.parameters` and, on WebGPU, in
  `primitive.frontFace`. So one model cannot be drawn with both windings. `parseGLTF` shares one
  model between all nodes that reference a mesh. `NegativeScaleTest` draws each of its three sphere
  meshes from a mirrored and an unmirrored node. So setting the front face on the shared model fixes
  one column and breaks the other.

## Proposed fix

[`patches/luma.gl/luma-mirrored-node-front-face.patch`](../patches/luma.gl/luma-mirrored-node-front-face.patch)
is on branch `qa/luma-mirrored-node-front-face`. The branch has two commits, stacked on
`luma-webgpu-shared-mesh`. Its own commit changes `parse-gltf.ts`, +51 −4, in two ways:

- `getMirroredGLTFNodeIds` finds the mirrored nodes from the node hierarchy. It carries the sign of
  each local determinant down each tree. The local determinant comes from the matrix, or from the
  product of the scale factors.
- Each shared mesh takes the winding of the first node that draws it. When that node is mirrored,
  the mesh is created with `frontFace: 'cw'` through `modelOptions.parameters`. A node of the other
  winding gets its own copy of the mesh, created with its own front face. Unmirrored meshes are
  created exactly as before.

RMSE is the normalized root-mean-square error between two images. In these results the luma.gl
before is `qa/luma-webgpu-shared-mesh`:

- WebGL2 with deck.gl's parameter fix: RMSE 0.0386.
- WebGPU with deck.gl's WGSL fix: RMSE 0.0389.
- WebGPU on deck.gl master: RMSE 0.0380, from the check marks only.
- WebGL on deck.gl master: RMSE 0, because deck.gl drops the front face.

The after images match the Khronos screenshot in which faces show and where light falls. Colors are
lighter because the layer does no tone mapping. A Node check of `parseGLTF` with luma.gl's
`NullDevice` covers a node mirrored by a matrix, a node mirrored twice by a mirroring matrix above a
negative scale, and a mesh drawn only under a mirrored node. Its output is in
[luma-mirrored-node-front-face-check](luma-mirrored-node-front-face-check/output.txt).

Known limits:

- The fix decides windings once, from the authored transforms. It does not follow an animation that
  changes the sign of a scale, negative determinants among `EXT_mesh_gpu_instancing` transforms,
  skinned meshes or a mirroring transform added by the renderer. The winding of a skinned mesh
  follows the joint matrices. A negative `getScale` in deck.gl is one such renderer transform.
- On WebGL, each node whose winding differs from its mesh's first node gets its own copy. Copies are
  not shared between such nodes. On WebGPU, `luma-webgpu-shared-mesh` already copies every reused
  mesh per node.
- The patch is stacked on `luma-webgpu-shared-mesh` because both edit the same mesh-copy condition.
  The logic does not depend on that branch. Applied to master alone with `git apply --3way`, its
  commit conflicts only in that condition list.
- Through deck.gl, WebGL needs deck.gl to keep the model's parameters, which
  `deck-material-pipeline-parameters` does. The double-sided half on WebGPU needs
  `deck-wgsl-front-facing`.

## Environment

- luma.gl master `aa7dd814892f9bd2f1128e128e12defa290cb064` from 2026-11-30, deck.gl
  `52a139b494f200326dc125b179d5fc006ea8dd2c`, loaders.gl `e21cb590f5deaa4d64d31e767f659aa09ba8e3b4`
  and glTF-Sample-Assets `e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea`.
- Chrome 158.0.8127.37, headless, on macOS on an Apple M1 Max. WebGPU runs on the Metal adapter,
  `apple` and `metal-3`. WebGL2 runs on ANGLE's Metal backend.
