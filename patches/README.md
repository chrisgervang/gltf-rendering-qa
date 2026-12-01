# Fix patches

One patch file per case, `patches/<repo>/<case-id>.patch`, made with `git format-patch` from the
branch `qa/<case-id>` against the master commit in `../versions.json`. `npm run upstream`
recreates the branches from these files, and `npm run upstream -- --check` reports any branch whose
tree no longer matches its patch file. Commit ids differ between machines (commits are signed when
git is set up to sign), so compare trees, not commit ids.

The fixes were first written against deck.gl `98bcf7f`, luma.gl `7c7b377` and loaders.gl
`e446093` (master on 2026-11-29). They were rebased onto master of 2026-11-30 (deck.gl `52a139b`,
luma.gl `aa7dd81`, loaders.gl `e21cb59`) on 2026-11-30, each alone, with `git am -3`. Between the
two bases deck.gl master changed only `modules/react`, and luma.gl master changed
`webgpu-device.ts` (checked submissions) and a README, so no patch needed a manual rebase and none
is already fixed upstream. Commit messages were rewritten to describe the change only; code is
unchanged except one comment in `luma-upload-changed-uniforms`, which lost a timing figure.

| Case id | Repo | Commits | Size | How it applied on master |
| --- | --- | --- | --- | --- |
| `deck-pbr-view-vector` | deck.gl | 1 | 1 file, +7 −2 | Cleanly |
| `deck-ibl-up-axis` | deck.gl | 1 | 2 files, +30 −7 | Cleanly |
| `deck-material-pipeline-parameters` | deck.gl | 1 | 1 file, +7 | Cleanly |
| `deck-webgpu-depth-bias` | deck.gl | 1 | 1 file, +18 −6 | Cleanly |
| `deck-ibl-up-axis-wgsl` | deck.gl | 2 | 2 files, +47 −8 | Not alone: it edits the GLSL conversion that `deck-ibl-up-axis` adds to `scenegraph-pbr-material.ts`. Stacked on `deck-ibl-up-axis` (2 commits); both apply cleanly in that order |
| `deck-wgsl-front-facing` | deck.gl | 1 | 1 file, +5 −1 | Cleanly |
| `deck-webgpu-model-depth-state` | deck.gl | 2 | 3 files, +32 −13 | Not alone: it composes with the per-model parameter snapshot (`ownModelParameters`) that `deck-webgpu-depth-bias` adds to `layer.ts`. Stacked on `deck-webgpu-depth-bias` (2 commits); both apply cleanly in that order |
| `deck-scenegraph-texcoord-1` | deck.gl | 1 | 2 files, +18 −2 | Written on master of 2026-11-30 |
| `deck-webgpu-shadow-pass-parameters` | deck.gl | 1 | 1 file, +16 −1 | Written on master of 2026-11-30. Edits the lines `deck-webgpu-depth-bias` edits; that patch needs rebasing onto it |
| `luma-upload-changed-uniforms` | luma.gl | 1 | 3 files, +45 −3 | Cleanly |
| `luma-upload-changed-uniforms-pr-3421` | luma.gl | 1 | 9 files, +389 −58 | Not this project's work. It is [luma.gl#3421](https://github.com/visgl/luma.gl/pull/3421) at `601faafa3`, squashed and credited to its author, so the fix can be measured on top of it. Cleanly |
| `luma-upload-changed-uniforms-on-pr-3421` | luma.gl | 2 | 11 files, +434 −61 | The squashed #3421 commit and the `luma-upload-changed-uniforms` commit on top of it. Cleanly |
| `luma-pbr-map-enabled-flags` | luma.gl | 1 | 2 files, +43 −30 | Cleanly |
| `luma-webgpu-shared-mesh` | luma.gl | 1 | 1 file, +3 −1 | Written on master of 2026-11-30 |
| `luma-mirrored-node-front-face` | luma.gl | 2 | 1 file, +54 −5 | Not alone: rewritten on 2026-11-30 to give each winding its own models, it edits the mesh-copy condition that `luma-webgpu-shared-mesh` changes in `parse-gltf.ts`. Stacked on `luma-webgpu-shared-mesh` (2 commits; its own commit is +51 −4); both apply cleanly in that order |
| `luma-webgpu-msaa` | luma.gl | 1 | 4 files, +57 −4 | Cleanly |
| `luma-pipeline-depth-format` | luma.gl | 1 | 1 file, +2 −1 | Cleanly |
| `luma-blend-depth-write` | luma.gl | 1 | 1 file, +3 | Written on master of 2026-11-30. Not for landing alone: see the issue draft |
| `luma-tbn-zero-uv-derivatives` | luma.gl | 1 | 2 files, +16 −2 | Written on master of 2026-11-30 |
| `luma-texture-transform-rotation` | luma.gl | 1 | 3 files, +8 −4 | Written on master of 2026-11-30 |
| `luma-texture-transform-rotation-shared-mesh` | luma.gl | 2 | 4 files, +11 −5 | Not a separate fix: the commit of `luma-texture-transform-rotation` stacked on `luma-webgpu-shared-mesh`, so the TextureTransformTest case draws every marker on WebGPU. Both apply cleanly in that order |
| `loaders-texture-transform-rotation` | loaders.gl | 1 | 1 file, +4 −2 | Written on master of 2026-11-30 |

For the stacked cases, a case file can set `"before": "qa/<dependency>"` so that before and
after differ by the case's own commit only (see the README's case format). Both
`luma-mirrored-node-front-face` cases do.

Dependencies between fixes in different repos are not visible in this table. One is known:
`luma-mirrored-node-front-face` changes nothing on WebGL in deck.gl unless
`deck-material-pipeline-parameters` is also in place, because deck.gl's Layer replaces each
model's pipeline parameters (front face included) before every WebGL draw. See
`cases/luma-mirrored-node-front-face-with-deck-parameters.json`.
