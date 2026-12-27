# deck.gl v10.0.0 and luma.gl 10.0.7

Rendered on 2026-12-26 on deck.gl v10.0.0 (`40de499`) with luma.gl 10.0.7 (`85da05a`) and
loaders.gl 5.0.11, and on deck.gl v10.0.0-rc.3 (`ce359fb`) in the same session, both with
`npm run verify`.

- All 153 pictures drew on both. No page error, and the console messages of every picture are the
  same as on rc.3.
- 133 pictures are identical to rc.3. Another 19 differ by an RMSE under 0.0002, all on WebGPU, as
  between earlier runs.
- One picture differs by 0.00027: `deck-scenegraph-texcoord-1-car-concept` on WebGPU. It is run-to-run
  noise: three more renders on v10.0.0 differ from rc.3 by 0.00028, 0.00004 and 0.00027.
- [deck.gl#11846](https://github.com/visgl/deck.gl/pull/11846), picked depth on WebGPU, changes a value
  no picture shows. In `deck-webgpu-shadow-pass-parameters-pick`, `pickObjectAsync` with
  `unproject3D` on the "Blend" panel returns `[-1.5, 1.1378, 4.2932]` on rc.3 and
  `[-1.5, 1.4516, 0]` on v10.0.0. The panel is in the z = 0 plane, so v10.0.0 is right.
- The only other library changes since rc.3 are peer dependency ranges and version strings.
- The timing cases were not run.

`upstream-v10.0.0/verify-v10-against-rc3.json` is the run on v10.0.0, whose `against` column is the
RMSE to rc.3. `upstream-v10.0.0/verify-rc3.json` is the run on rc.3.

## Where the open items stand online

Checked on 2026-12-26. Since 2026-12-24, deck.gl#11618 was closed without merging. No other item
changed state. `filed.json` and `pulls.json` list the same links.

| Item | Online | State | On v10.0.0 | Next step |
| --- | --- | --- | --- | --- |
| `pbrProjectionUniforms` warning on every page | [deck.gl#11539](https://github.com/visgl/deck.gl/issues/11539); [deck.gl#11618](https://github.com/visgl/deck.gl/pull/11618) was closed in favour of [luma.gl#4396](https://github.com/visgl/luma.gl/pull/4396) | issue open | Still there: every page warns | `ScenegraphLayer` can use luma.gl#4396 once a luma.gl release has it |
| [gltf-alpha-modes](gltf-alpha-modes.md), flat lighting | [deck.gl#11622](https://github.com/visgl/deck.gl/issues/11622), fix in [deck.gl#11691](https://github.com/visgl/deck.gl/pull/11691) | both open | Still there: the pixels `npm run alpha-modes` prints show flat lighting see-through | Wait for the fix to land |
| [deck-scenegraph-tone-mapping](deck-scenegraph-tone-mapping.md) | [deck.gl#11697](https://github.com/visgl/deck.gl/issues/11697) | open | Unchanged | Wait for a design answer |
| [luma-webgpu-msaa](luma-webgpu-msaa.md) | [luma.gl#4253](https://github.com/visgl/luma.gl/pull/4253) | open, waiting for review | Still open: luma.gl#4253 is not in 10.0.7 | Wait for review |
| [luma-upload-changed-uniforms](luma-upload-changed-uniforms.md) | [luma.gl#4247](https://github.com/visgl/luma.gl/pull/4247) cuts allocations only. The prototype numbers are on [luma.gl#3421](https://github.com/visgl/luma.gl/pull/3421#issuecomment-7327461153) | open | Still open: neither luma.gl#4247 nor #4409 is in 10.0.7. Timing not run | [luma.gl#4409](https://github.com/visgl/luma.gl/pull/4409) uploads only changed modules |
| [loaders-texture-transform](loaders-texture-transform.md) | [loaders.gl#4851](https://github.com/visgl/loaders.gl/issues/4851) | open | Still there: loaders.gl is unchanged | Wait for a design answer |
| [luma-prefilter-sample-count](luma-prefilter-sample-count.md) | none | not filed | Still there: the pictures are the same as on rc.3 | Low priority: only environments with a few small, very bright lights. Held |
| [loaders-draco-from-source](loaders-draco-from-source.md) | none; earlier CDN reports are closed (see TRACKER section 6) | not filed | Still there: loaders.gl is unchanged | Low priority: only loaders.gl run from source. Held |
| Depth pick validation error, `RGBA32Float is not blendable`, in `deck-webgpu-shadow-pass-parameters-pick` | none | not filed | Still there: verify records no console difference from rc.3 | Low priority: console only, the picture is right. Held |

# deck.gl v10.0.0-rc.3 and luma.gl 10.0.7

Rendered on 2026-12-24 on deck.gl v10.0.0-rc.3 (`ce359fb`) with luma.gl 10.0.7 (`85da05a`) and
loaders.gl 5.0.11, and on deck.gl v10.0.0-rc.2 with luma.gl 10.0.6 in the same session, both with
`npm run verify`.

- All 153 pictures drew on both. No page error, and the console messages of every picture are the
  same as on rc.2.
- 131 pictures are identical to rc.2. Another 20 differ by an RMSE under 0.0002, as between earlier
  runs.
- Two pictures differ by 0.00028, both on WebGPU: `luma-pipeline-depth-format` and
  `deck-webgpu-depth-bias-shadow-pass`, AlphaBlendModeTest with shadows. 62 pixels change, by at
  most 11 of 255, in one row at the foot of the "Blend" panel. The cause is
  [deck.gl#11857](https://github.com/visgl/deck.gl/pull/11857), shadows on transparent layers: with
  rc.2's `shadow-map.ts` put back into rc.3 both pictures are identical to rc.2. Rendering rc.3
  again gives the same pictures, and so does rc.2 with luma.gl 10.0.7 on these two cases. Nothing
  got worse.
- luma.gl 10.0.7 has [#4358](https://github.com/visgl/luma.gl/pull/4358), #4363 and #4364. It does
  not have [#4409](https://github.com/visgl/luma.gl/pull/4409),
  [#4253](https://github.com/visgl/luma.gl/pull/4253) or
  [#4247](https://github.com/visgl/luma.gl/pull/4247), which are all open.
- deck.gl rc.3 does not have [deck.gl#11785](https://github.com/visgl/deck.gl/pull/11785),
  `ScenegraphLayer` hidden nodes, which is open. No case here covers it.
- The timing cases were not run, so luma.gl#4358's effect on draw cost is not measured.

`upstream-v10.0.0-rc.3/verify-rc3-against-rc2.json` is the run on rc.3, whose `against` column is
the RMSE to rc.2. `upstream-v10.0.0-rc.3/verify-rc2.json` is the run on rc.2.

# deck.gl v10.0.0-rc.2

Rendered on 2026-12-21 on deck.gl v10.0.0-rc.2 (`9dde694`) with luma.gl 10.0.6 and loaders.gl 5.0.11,
and again on v10.0.0-rc.1 in the same session, both with `npm run verify`. The rc.1 checkout was a
temporary worktree passed with `--deck`.

- All 153 pictures drew on both. No page error, and the console messages of every picture are the
  same as on rc.1.
- 134 pictures are identical to rc.1. The other 19 differ by an RMSE of at most 0.00014, all on
  WebGPU. That is noise.
- The code here needed no change for the removed `gl` prop, the callbacks without `gl` or the
  `target` to `framebuffer` rename. Nothing in `src/` uses them.
- Every case that went from "before" to "after" on rc.1 does so on rc.2.

`upstream-v10.0.0-rc.2/verify-rc2-against-rc1.json` is the run on rc.2, whose `against` column is
the RMSE to rc.1. `upstream-v10.0.0-rc.2/verify-rc1.json` is the run on rc.1. The rest of this page
describes rc.1.

# The issues on the current releases

This page records what each issue in this folder looks like on the current releases in
`versions.json` as of 2026-12-19: deck.gl v10.0.0-rc.1 (`233467e`), luma.gl 10.0.6 (`dee01ef`) and loaders.gl
5.0.11 (`fcf37c3`). Every picture in `results/` was drawn on the baseline, the master commits of
2026-11-30. The run was on 2026-12-19, headless Chrome 158 on an Apple M1 Max.

## How it was run

```sh
npm run upstream
npm run verify -- --out /tmp/verify-current
npm run verify -- --set verify --out /tmp/verify-1211 --against /tmp/verify-current   # with deck.gl c95f9d3, luma.gl cd8fcdf and loaders.gl 2c736e5 under upstream/verify/
npm run alpha-modes -- --out /tmp/alpha-current
```

The 2026-12-11 commits are the last ones `npm run verify` was run on before this. Comparing the
two runs shows what changed between 2026-12-11 and the releases.

- `upstream-v10.0.0-rc.1/verify-rc1.json` is the summary of the run on the releases: RMSE against
  the stored before and after pictures.
- `upstream-v10.0.0-rc.1/verify-2026-12-11-against-rc1.json` is the run on the 2026-12-11
  commits. Its `against` column is the RMSE between that picture and the release's.
- Each sheet in `upstream-v10.0.0-rc.1/` shows, from left to right, the stored before, the
  stored after, the 2026-12-11 picture and the release's picture, with a label over each.

## What changed since 2026-12-11

All 153 pictures drew. 127 of them are the same as on 2026-12-11, with an RMSE under 0.002. The
26 that changed all show Khronos AlphaBlendModeTest, and all of them changed for the better. (The
first case of the 2026-12-11 run hit Vite's dependency reload and was drawn again alone.) The
"Opaque" panel is now opaque and each "Cutoff" panel is cut at its arrow, because luma.gl#4291 and
loaders.gl#4803 landed. See `deck-webgpu-model-depth-state-webgpu.png`.

Nothing got worse. The same console messages appear on 2026-12-11 and on the releases:

- Every page warns `Binding pbrProjectionUniforms not set: Not found in shader layout.` The
  stored results from 2026-11-30 have no such warning.
- `deck-webgpu-shadow-pass-parameters-pick` reports a WebGPU validation error during the depth
  pick: `Blending is enabled but color format (TextureFormat::RGBA32Float) is not blendable`. The
  picture is right.
- `loaders-draco-from-source-defaults` still fetches the Draco worker from unpkg. On the releases
  the version is `latest`, where 2026-12-11 asked for `beta`. verify does not block other hosts,
  so the page draws; the qa runner, which does block them, would report the error the case expects.

## Each issue

| Issue | Filed | Evidence | On the releases |
| --- | --- | --- | --- |
| [luma-webgpu-shared-mesh](luma-webgpu-shared-mesh.md) | luma.gl#4137 | NegativeScaleTest, WebGPU | Fixed. Both sphere columns draw, every cell passes. `luma-webgpu-shared-mesh-webgpu.png` |
| [luma-mirrored-node-front-face](luma-mirrored-node-front-face.md) | luma.gl#4138 | NegativeScaleTest, both | Fixed. Every cell passes on both backends. On WebGL the mirrored white sphere is still darker than on WebGPU, as it was in every earlier run. `negscale-webgl-vs-webgpu-rc1.png` |
| [deck-wgsl-front-facing](deck-wgsl-front-facing.md) | deck.gl#11412 | TwoSidedPlane, WebGPU | Fixed. Matches the stored after picture |
| [deck-pbr-view-vector](deck-pbr-view-vector.md) | deck.gl#11413 | MetalRoughSpheres, EnvironmentTest | Fixed. Matches the stored after pictures |
| [luma-pbr-map-enabled-flags](luma-pbr-map-enabled-flags.md) | luma.gl#4139 | DamagedHelmet, CompareNormal | Fixed. Matches the stored after pictures |
| [luma-pipeline-depth-format](luma-pipeline-depth-format.md) | luma.gl#4140 | AlphaBlendModeTest with shadows, WebGPU | Fixed. Shadows draw. `luma-pipeline-depth-format-webgpu.png` |
| [luma-texture-transform-rotation](luma-texture-transform-rotation.md) | luma.gl#4141 | TextureTransformTest, TextureTransformMultiTest | Fixed. Every cell of the multi test passes. `luma-texture-transform-rotation-multi-webgl.png` |
| [deck-scenegraph-texcoord-1](deck-scenegraph-texcoord-1.md) | deck.gl#11415 | MultiUVTest, CarConcept | Fixed. CarConcept now also draws its glass as transmissive. `deck-scenegraph-texcoord-1-car-concept-webgl.png` |
| [luma-tbn-zero-uv-derivatives](luma-tbn-zero-uv-derivatives.md) | luma.gl#4142 | ClearCoatCarPaint | Fixed. The disc is a lit sphere. The highlight is grainy where the stored after picture is smooth, the same as on 2026-12-11. `luma-tbn-zero-uv-derivatives-webgl.png` |
| [deck-webgpu-shadow-pass-parameters](deck-webgpu-shadow-pass-parameters.md) | deck.gl#11416 | NegativeScaleTest with shadows | Fixed. The pick case keeps the panel blended, with the validation error above |
| [luma-blend-depth-write](luma-blend-depth-write.md) | luma.gl#4143 | AlphaBlendModeTest | Fixed in luma.gl: `BLEND` materials turn depth writes off. The "Blend" panel draws over the wall |
| [deck-material-pipeline-parameters](deck-material-pipeline-parameters.md) | deck.gl#11452 | AlphaBlendModeTest, NegativeScaleTest, coplanar TextureTransformTest | Fixed. No z-fighting, every cell passes. `deck-material-pipeline-parameters-depth-bias-webgl.png` |
| [deck-webgpu-depth-bias](deck-webgpu-depth-bias.md) | deck.gl#11453 | coplanar TextureTransformTest, WebGPU | Fixed. `deck-webgpu-depth-bias-webgpu.png` |
| [deck-webgpu-model-depth-state](deck-webgpu-model-depth-state.md) | deck.gl#11454 | AlphaBlendModeTest, WebGPU | Fixed. `deck-webgpu-model-depth-state-webgpu.png` |
| [deck-ibl-up-axis](deck-ibl-up-axis.md), [WGSL](deck-ibl-up-axis-wgsl.md) | deck.gl#11450 | MetalRoughSpheres under a sky and ground environment | Fixed the way `deck-ibl-up-axis-from-view` does it: right in map, orbit and first-person views. The globe (deck.gl#11457) and orthographic (deck.gl#11458) views are right too. `deck-ibl-up-axis-from-view-globe-webgl.png` |
| [luma-webgpu-msaa](luma-webgpu-msaa.md) | [luma.gl#4253](https://github.com/visgl/luma.gl/pull/4253) (pull request) | WebGPU edges | Still open. luma.gl 10.0.6 has no `samples` on canvas contexts. The case picture changed only through the texture transform fix |
| [deck-scenegraph-tone-mapping](deck-scenegraph-tone-mapping.md) | [deck.gl#11697](https://github.com/visgl/deck.gl/issues/11697) | NegativeScaleTest | Unchanged: no exposure or tone mapping |
| [loaders-texture-transform](loaders-texture-transform.md) | [loaders.gl#4851](https://github.com/visgl/loaders.gl/issues/4851) | TextureTransformTest | Still there. luma.gl warns that it skips samplers on `TEXCOORD_2` and up |
| [loaders-draco-from-source](loaders-draco-from-source.md) | not filed | Box, Draco | Still there, see above |
| [luma-prefilter-sample-count](luma-prefilter-sample-count.md) | not filed | MetalRoughSpheres under small lights | Still there. The pictures match the stored ones |
| [gltf-alpha-modes](gltf-alpha-modes.md) | luma.gl#4290, [deck.gl#11622](https://github.com/visgl/deck.gl/issues/11622) (fix in [deck.gl#11691](https://github.com/visgl/deck.gl/pull/11691)), loaders.gl#4803 | AlphaBlendModeTest, `npm run alpha-modes` | PBR fixed, with the default image decode too: the top of the "Opaque" panel reads 90, 209, 252, 255 on both backends. Flat lighting, the layer's default, still draws see-through, and deck.gl#11622 is open. `alpha-modes-rc1.png` |
| [luma-upload-changed-uniforms](luma-upload-changed-uniforms.md), [luma-draw-cost](luma-draw-cost.md) | [luma.gl#3421](https://github.com/visgl/luma.gl/pull/3421) (closed), replaced by [luma.gl#4247](https://github.com/visgl/luma.gl/pull/4247) | timing | Not run: verify skips the timing cases |
| [luma-webgl-blend-factors](luma-webgl-blend-factors.md) | luma.gl#4267 | outdoor scene | Not run. Its patch does not apply to the baseline, and `npm run upstream` leaves its branch at the baseline |
| [tiles-coarse-stand-ins](tiles-coarse-stand-ins.md), [scene-atmosphere](scene-atmosphere/) | loaders.gl#4804 and others | outdoor scene | Not run: the scene needs a Google Maps key |

The two observations from 2026-12-07 are `luma-webgpu-strip-index-format`, which draws on WebGPU
since 2026-12-11, and `luma-webgpu-quantized-normals`, which is unchanged.
