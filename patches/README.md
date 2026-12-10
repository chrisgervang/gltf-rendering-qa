# Fix patches

Each case has one patch file, `patches/<repo>/<case-id>.patch`. `git format-patch` made it from the
branch `qa/<case-id>` against the master commit in `../versions.json`. `npm run upstream`
recreates the branches from these files, and `npm run upstream -- --check` reports any branch whose
tree no longer matches its patch file. Commit ids differ between machines, because git signs
commits when it is set up to sign. Compare trees, not commit ids.

The fixes were first written against deck.gl `98bcf7f`, luma.gl `7c7b377` and loaders.gl
`e446093`, which were master on 2026-11-29. On 2026-11-30 each fix was rebased alone with
`git am -3` onto master of 2026-11-30, which was deck.gl `52a139b`, luma.gl `aa7dd81` and
loaders.gl `e21cb59`. Between the two bases, deck.gl master changed only `modules/react`. luma.gl
master changed the checked submissions in `webgpu-device.ts` and a README. No patch therefore
needed a manual rebase, and upstream has not already made any of the fixes. The commit messages
were rewritten to describe the change only. The code is unchanged except for one comment in
`luma-upload-changed-uniforms`, which lost a timing figure.

| Case id | Repo | Commits | Size | How it applied on master |
| --- | --- | --- | --- | --- |
| `deck-pbr-view-vector` | deck.gl | 1 | 1 file, +7 −2 | Cleanly |
| `deck-ibl-up-axis` | deck.gl | 1 | 2 files, +30 −7 | Cleanly |
| `deck-material-pipeline-parameters` | deck.gl | 1 | 1 file, +7 | Cleanly |
| `deck-webgpu-depth-bias` | deck.gl | 1 | 1 file, +18 −6 | Cleanly |
| `deck-ibl-up-axis-wgsl` | deck.gl | 2 | 2 files, +47 −8 | Not alone: it edits the GLSL conversion that `deck-ibl-up-axis` adds to `scenegraph-pbr-material.ts`. Stacked on `deck-ibl-up-axis` as 2 commits. Both apply cleanly in that order |
| `deck-ibl-up-axis-from-view` | deck.gl | 1 | 3 files, +78 −10 | Written on deck.gl master of 2026-12-03, `ddee1a4`, whose `modules/mesh-layers` and `modules/core/src/shaderlib` match `52a139b`. It replaces `deck-ibl-up-axis` and `deck-ibl-up-axis-wgsl` and takes the up axis from the view. The branch's unit tests are left out, because the clone has no `test/`. Cleanly |
| `deck-webgl-model-parameters` | deck.gl | 2 | 2 files, +24 −10 | Written on deck.gl master of 2026-12-03, `ddee1a4`, whose `layer.ts`, `layers-pass.ts` and `scenegraph-layer.ts` match `52a139b`. The first commit is deck.gl#11436 at `1787a45f3`, which the fix is stacked on. The second commit is the fix, 2 files, +16 −18. It replaces `deck-material-pipeline-parameters`. The branch's unit tests are left out, because the clone has no `test/`. Cleanly |
| `deck-webgpu-model-depth-parameters` | deck.gl | 2 | 3 files, +39 −16 | The same base and the same first commit. The second commit is the fix, 3 files, +22 −15. It replaces `deck-webgpu-depth-bias` and `deck-webgpu-model-depth-state`. Cleanly |
| `deck-model-parameters` | deck.gl | 3 | 3 files, +44 −18 | Not a separate fix. It is deck.gl#11436, `deck-webgl-model-parameters` and `deck-webgpu-model-depth-parameters`, in that order. The third commit applies on the second without conflicts. Cleanly |
| `deck-wgsl-front-facing` | deck.gl | 1 | 1 file, +5 −1 | Cleanly |
| `deck-webgpu-model-depth-state` | deck.gl | 2 | 3 files, +32 −13 | Not alone: it composes with the per-model parameter snapshot (`ownModelParameters`) that `deck-webgpu-depth-bias` adds to `layer.ts`. Stacked on `deck-webgpu-depth-bias` as 2 commits. Both apply cleanly in that order |
| `deck-scenegraph-texcoord-1` | deck.gl | 1 | 2 files, +18 −2 | Written on master of 2026-11-30 |
| `deck-webgpu-shadow-pass-parameters` | deck.gl | 1 | 1 file, +16 −1 | Written on master of 2026-11-30. Edits the lines `deck-webgpu-depth-bias` edits. That patch needs rebasing onto it |
| `deck-track-uniform-changes` | deck.gl | 1 | 1 file, +3 | Written on master of 2026-11-30. Not a fix. It passes `trackUniformChanges: true` to the glTF models of `ScenegraphLayer`, for `luma-upload-changed-uniforms-pr-3421-track-changes`. luma.gl without that patch ignores the prop |
| `luma-upload-changed-uniforms` | luma.gl | 1 | 3 files, +45 −3 | Cleanly |
| `luma-upload-changed-uniforms-pr-3421` | luma.gl | 1 | 9 files, +389 −58 | Not this project's work. It is [luma.gl#3421](https://github.com/visgl/luma.gl/pull/3421) at `601faafa3`, squashed and credited to its author, so the fix can be measured on top of it. Cleanly |
| `luma-upload-changed-uniforms-on-pr-3421` | luma.gl | 2 | 11 files, +434 −61 | The squashed #3421 commit and the `luma-upload-changed-uniforms` commit on top of it. Cleanly |
| `luma-upload-changed-uniforms-pr-3421-first-version` | luma.gl | 1 | 5 files, +304 −8 | Not this project's work. It is the first commit of [luma.gl#3421](https://github.com/visgl/luma.gl/pull/3421), `3cafbab9f`, credited to its author. Two files conflicted. The upgrade guide keeps master's text, and the three lines for `model.ts` are in `gpu-vector-model.ts` |
| `luma-upload-changed-uniforms-pr-3421-track-changes` | luma.gl | 2 | 14 files, +855 −68 | Not this project's work. The squashed #3421 commit, then the prototype `b43cec628` from the luma.gl branch `perf/skip-unchanged-uniform-uploads`, which adds the opt-in `trackUniformChanges`. Both are credited to their author. The prototype's commit is 6 files, +466 −10. Only `docs/whats-new.md` conflicted. It keeps master's text, with the commit's entry added at the top of the Version 10.0 list |
| `luma-pbr-map-enabled-flags` | luma.gl | 1 | 2 files, +43 −30 | Cleanly |
| `luma-webgpu-shared-mesh` | luma.gl | 1 | 1 file, +3 −1 | Written on master of 2026-11-30 |
| `luma-mirrored-node-front-face` | luma.gl | 2 | 1 file, +54 −5 | Not alone: rewritten on 2026-11-30 to give each winding its own models, it edits the mesh-copy condition that `luma-webgpu-shared-mesh` changes in `parse-gltf.ts`. Stacked on `luma-webgpu-shared-mesh` as 2 commits, and its own commit is +51 −4. Both apply cleanly in that order |
| `luma-webgpu-msaa` | luma.gl | 1 | 4 files, +57 −4 | Cleanly |
| `luma-pipeline-depth-format` | luma.gl | 1 | 1 file, +2 −1 | Cleanly |
| `luma-blend-depth-write` | luma.gl | 1 | 1 file, +3 | Written on master of 2026-11-30. Not for landing alone: see the issue draft |
| `luma-tbn-zero-uv-derivatives` | luma.gl | 1 | 2 files, +16 −2 | Written on master of 2026-11-30 |
| `luma-texture-transform-rotation` | luma.gl | 1 | 3 files, +8 −4 | Written on master of 2026-11-30 |
| `luma-texture-transform-rotation-shared-mesh` | luma.gl | 2 | 4 files, +11 −5 | Not a separate fix: the commit of `luma-texture-transform-rotation` stacked on `luma-webgpu-shared-mesh`, so the TextureTransformTest case draws every marker on WebGPU. Both apply cleanly in that order |
| `loaders-texture-transform-rotation` | loaders.gl | 1 | 1 file, +4 −2 | Written on master of 2026-11-30 |
| `luma-atmosphere-density-samples` | luma.gl | 1 | 1 file, +63 −10 | Written on master of 2026-11-30. For the outdoor scene, not a glTF case. It has no file in `cases/`. See `issues/scene-atmosphere/GAPS.md`, gap 3. Superseded by visgl/luma.gl#4262, and it does not apply to luma.gl master after that merge |
| `luma-atmosphere-haze-veil` | luma.gl | 1 | 1 file, +10 −4 | Written on master of 2026-11-30. For the outdoor scene, not a glTF case. See `issues/scene-atmosphere/GAPS.md`, gap 10. It still applies to luma.gl master at `70f240d`, but the pull request luma.gl#4281 carries one tone map after the sum instead, because the veil loses the color of the light. It edits other lines of the same file as `luma-atmosphere-density-samples`, and the two apply together |

For the stacked cases, a case file can set `"before": "qa/<dependency>"` so that before and
after differ by the case's own commit only. Both `luma-mirrored-node-front-face` cases do. The
case format in the README describes the field.

This table does not show dependencies between fixes in different repositories. One is known.
`luma-mirrored-node-front-face` changes nothing on WebGL in deck.gl unless
`deck-material-pipeline-parameters` is also in place, because deck.gl's Layer replaces each
model's pipeline parameters, front face included, before every WebGL draw. See
`cases/luma-mirrored-node-front-face-with-deck-parameters.json`.
