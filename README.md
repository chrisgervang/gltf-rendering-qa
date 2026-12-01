# glTF rendering QA

Before and after renders of glTF rendering fixes in deck.gl and luma.gl, on public
[Khronos glTF sample models](https://github.com/KhronosGroup/glTF-Sample-Assets), against
upstream master run from source. Each fix is a branch, `qa/<case-id>`, in a local clone of the
library it touches; each case renders the same scene with master ("before") and with that branch
("after") on WebGL2 and WebGPU, and saves the images, a side-by-side sheet and the RMSE between
them. The images are meant for the issues and pull requests of the "glTF rendering" tracker.

Everything here is local: nothing is pushed or published by these scripts.

## Setup from nothing

Needs Node 24, git 2.44 or newer, ImageMagick 7 (`magick`) and Google Chrome. Tested on macOS
with Chrome 158 on an Apple M1 Max.

```sh
npm install          # Vite and puppeteer-core (no browser download), plus the libraries' npm dependencies
npm run upstream     # upstream/: deck.gl, luma.gl, loaders.gl at versions.json, and the qa/* branches
npm run models       # models/glTF-Sample-Assets: the Khronos model folders listed in versions.json
npm run qa -- --case luma-mirrored-node-front-face
```

Disk: about 220 MB for `upstream/` (partial, shallow, sparse clones of `modules/` without test
data, plus one worktree per branch), 315 MB for `models/` and 220 MB for `node_modules/`; about
750 MB in all.

`@deck.gl/*`, `@luma.gl/*` and `@loaders.gl/*` are never installed from npm. Vite aliases every
entry point in their `package.json` exports maps to the TypeScript source in a checkout
(`scripts/aliases.mjs`; `npm run aliases` prints the table). Their external npm dependencies are
listed by hand in `package.json`; when master starts importing a new one, the page fails to load
with Vite's "failed to resolve import" and the package needs adding.

## Layout

| Path | What |
| --- | --- |
| `versions.json` | Library master commits and the Khronos commit and model folders. Tracked |
| `patches/<repo>/<case-id>.patch` | One fix per file, rebased onto the master commit. `patches/README.md` says how each applied. Tracked |
| `cases/<case-id>.json` | One case per file (format below). Tracked |
| `results/<case-id>/` | What the runner wrote last. Tracked, rewritten by each run |
| `issues/` | `TRACKER.md` (the tracker draft) and one issue draft per fix or finding. Tracked |
| `report/` | The report page, built by `npm run report`. Tracked, rewritten by each build |
| `index.html`, `src/` | The test page |
| `scripts/` | `upstream.mjs`, `models.mjs`, `qa.mjs` (runner), `report.mjs` (report page), `serve.mjs` (by hand), `server.mjs`, `cases.mjs`, `aliases.mjs` |
| `upstream/<repo>` | Master clones. Ignored by git; never switch their branch |
| `upstream/qa/<name>` | Worktree of branch `qa/<name>` in its repo. Ignored by git |
| `models/glTF-Sample-Assets` | Sparse checkout of the Khronos repository. Ignored by git |

## Running

```sh
npm run qa                                   # every case in cases/
npm run qa -- --case <id> [--case <id2>]     # some cases
npm run qa -- --case <id> --backend webgpu   # one backend
npm run qa -- --headed                       # a visible Chrome window (not needed on this Mac)
npm run qa -- --case <id> --measure          # also time the case's `measure` (see Timing)
npm run qa -- --case <id> --measure --rounds 1   # with fewer timing rounds than the case asks for
npm run serve -- --case <id> --variant after # serve the page by hand; prints a URL per backend
```

The runner exits non-zero when a backend produced no comparison (load error, timeout, or a
WebGPU request that came back as another device). `QA_TIMEOUT_MS` (default 120000) bounds the
wait for each page; `QA_CHROME` overrides the Chrome binary.

The page is `/?case=<id>&backend=webgl|webgpu&variant=before|after`. Add `&interactive` to drag the
camera; the view state shows under the canvas, ready to paste into a case's `camera`. `/` alone
lists every case.

The Vite servers run without a file watcher (`server.watch: null`): without fsevents the watcher
polled the checkouts at about two cores per server, and an edit under `src/` or `cases/` reloaded
open pages in the middle of a run. A server keeps serving what it first served; restart
`npm run serve` after editing.

## How before and after are produced

For each case the runner starts two Vite dev servers, one per variant, as child processes on free
ports. Each server gets the library roots for its variant through environment variables
(`QA_DECK_ROOT`, `QA_LUMA_ROOT`, `QA_LOADERS_ROOT`) and builds its alias table from them, with its
own dependency cache:

- before: every library at its master clone, `upstream/<repo>`;
- after: the same, except the case's `repo`, which comes from the worktree of the case's branch,
  `upstream/qa/<case-id>`.

A case can move both variants off master for the other repos (`base`) or move "before" to another
branch in its own repo (`before`, for a fix stacked on another); only the case's repo ever
differs between the two. Missing worktrees are created; nothing is checked out in the master clones
and no branch is switched, so cases can run one at a time or side by side.

The server injects what it serves (variant, case, branch and commit of each library) into the page,
and the page refuses a URL whose `variant` or `case` does not match, so a capture cannot be filed
under the wrong name. `result.json` records the same commits.

Chrome is the installed `/Applications/Google Chrome.app`, driven by `puppeteer-core` with a
throwaway profile, a 1:1 device scale and `--force-color-profile=srgb`. Headless Chrome 158 on this
Mac exposes WebGPU on the hardware Metal adapter with no extra flags; WebGL2 runs on ANGLE's Metal
backend. WebGPU needs a secure context, which `http://127.0.0.1` is. Each `result.json` records
the browser version, mode, WebGL renderer and WebGPU adapter.

### When the page is ready

The page loads the model with loaders.gl's `GLTFLoader` (workers off, Draco decoder files from the
loaders.gl checkout), builds the environment if the case has one, then adds the `ScenegraphLayer`.
luma.gl creates the glTF textures synchronously from the decoded images when the scenegraph is built.
After the `onFirstDraw` of every layer, the page forces eight more redraws (`settleFrames`), then reports
`window.qa.state = 'ready'`. `window.qa.capture()` redraws and reads the canvas in the same task
(WebGPU discards the canvas texture when the task ends) and composites it over the case background
at device pixel ratio 1.

`window.qa` also carries diagnostics that land in `result.json`: the device, the model bounds (to
choose a camera), the number of models under a mirrored node, how many models have each value of
the pipeline parameters `frontFace`, `cullMode`, `depthWriteEnabled`, `depthCompare`, `depthBias`,
`depthBiasSlopeScale` and `blend` right after luma.gl built them (`modelsAtCreation`), after the
case's `modelParameters` were set (`modelsWithCaseParameters`) and after the frames were drawn
(`modelsAfterDraw`), and every console warning or error and WebGPU validation error (`errors`).
With `modelParameters`, each of these also lists the models the rules name (`matched`). Extra
layers record the same under `info.extraLayers[i]`.

## Case format

One JSON file per case, `cases/<id>.json`; the file name is the id. A minimal case:

```json
{
  "id": "luma-mirrored-node-front-face",
  "title": "gltf: clockwise front faces under mirrored nodes",
  "repo": "luma.gl",
  "model": "NegativeScaleTest/glTF-Binary/NegativeScaleTest.glb",
  "backends": ["webgl", "webgpu"],
  "camera": {"view": "orbit", "orbitAxis": "Y", "target": [0, 0, 0], "zoom": 6.2, "fovy": 30},
  "review": "What a reviewer should compare, in a sentence or two."
}
```

| Field | Required | Meaning |
| --- | --- | --- |
| `id` | yes | Case id; normally the patch id, which names the branch `qa/<id>` |
| `title` | yes | One line |
| `repo` | yes | `deck.gl`, `luma.gl` or `loaders.gl`: the library whose branch differs between before and after |
| `branch` | no | The after branch in `repo`. Default `qa/<id>`; set it when several cases share one fix. `null` makes an observation case for a defect with no fix yet: only `before` is drawn, with no diff or before/after sheet (pair it with `reference` or `compareBackends`) |
| `before` | no | The before branch in `repo`. Default `master`; `qa/<other-id>` for a fix stacked on another |
| `base` | no | `{"<other repo>": "qa/<id>"}`: branches of other repos used by both variants |
| `model` | yes | Path under `models/glTF-Sample-Assets/Models/`. The folder must be in `versions.json` |
| `backends` | yes | `["webgl", "webgpu"]` or one of them |
| `size` | no | Canvas `[width, height]` in pixels. Default `[800, 600]` |
| `background` | no | CSS colour behind the canvas and in the captures. Default `#d9d9d9` |
| `camera` | yes | `{"view": "orbit", "target", "zoom", "rotationOrbit", "rotationX", "orbitAxis" (default `"Y"`), "fovy" (default 50)}`, model at the origin in cartesian coordinates; or `{"view": "map", "longitude", "latitude", "zoom", "pitch", "bearing", "fovy"}` |
| `placement` | no | `{"position", "orientation", "scale", "translation", "sizeScale"}`: the layer's `getPosition` (`[lng, lat, z]` in a map view), `getOrientation` (`[pitch, yaw, roll]` degrees), `getScale`, `getTranslation`, `sizeScale` |
| `lighting` | no | `{"ambient": {"color", "intensity"}, "directional": [{"color", "intensity", "direction"}]}`. Default: white ambient 1 and one white directional light of intensity 2 travelling `[1, -1, -1]` |
| `environment` | no | Image-based lighting: `{"type": "sky-ground", "sky": [r, g, b], "ground": [r, g, b]}` (linear colours; default red sky, green ground), `{"type": "uniform", "color": [r, g, b]}`, `{"type": "lights", "background": [r, g, b], "lights": [{"direction": [x, y, z], "radius": 2, "color": [r, g, b]}]}` (small discs of linear radiance on a dim background, radius in degrees, +Y up, like the lamps of a studio HDR), or none. Optional `intensity`, `rotation`, `sampleCount` (importance samples per texel in luma.gl's `createPrefilteredEnvironment`; default 256 here, 64 in luma.gl, at most 1024) and `size` (specular cubemap, default 64) |
| `layer` | no | Extra `ScenegraphLayer` props, spread last (for example `{"_lighting": "flat"}`) |
| `modelParameters` | no | Pipeline parameters set on some models as an application would, in the layer's `getScene`, after luma.gl built them and before the layer draws them: `[{"mesh": "<glTF mesh name>", "material": "<glTF material name>", "parameters": {"depthBias": -8}}]`. A rule with both names needs both; a rule with neither applies to every model. Each rule's parameters are spread over the model's own (`model.setParameters({...model.parameters, ...parameters})`) |
| `materialProps` | no | `pbrMaterial` uniforms set on glTF materials as an application would, in `getScene`, after luma.gl built them and before the layer draws them: `[{"material": "<glTF material name>", "props": {"normalMapEnabled": false}}]`; a rule without `material` applies to every material. Each matching luma.gl material gets `material.setProps({pbrMaterial: props})` (materials are shared by the primitives that use them). Applied in every layer of the case; `info.materialsWithCaseProps` in `result.json` lists what was set |
| `extraLayers` | no | More `ScenegraphLayer`s drawn after the main one, each `{"model", "placement", "layer", "modelParameters", "environment"}`. `model` defaults to the case model; `placement` and `layer` are spread over the case's; `modelParameters` is the layer's own; `environment` (same shape as the case's) gives the layer its own image-based lighting. For scenes that need two copies of a model, for example coplanar surfaces, or the same model under two environments side by side |
| `shadowMap` | no | Adds deck.gl's `ShadowMapEffect` on WebGPU (it throws on WebGL, so it is skipped there): `{"direction": [x, y, z], "quality": "low" \| "balanced" \| "cinematic", "shadowColor": [r, g, b, a]}`, direction of travel in deck.gl common space, colour 0 to 1 |
| `deviceProps` | no | Per backend, spread into Deck's `deviceProps`: `{"webgpu": {"createCanvasContext": {"samples": 4}}}` |
| `loadOptions` | no | loaders.gl options, spread over the defaults: `{"gltf": {"excludeExtensions": ["KHR_texture_transform"]}}` |
| `settleFrames` | no | Frames drawn after the first draw before capture. Default 8 |
| `expectError` | no | `true` on an observation case whose finding is that the page fails (for example a loader that cannot fetch what it needs): the runner then counts the page's error, or its never reporting ready (`timeout`), as the expected result instead of a failure. Either is in `result.json` as usual |
| `recordRequests` | no | A regular expression. The runner blocks every request the page makes to another host and records it, and records this server's requests whose URL matches the expression or that fail or return an error status: `requests` per backend and variant in `result.json`. For seeing what a loader fetches and from where, without fetching anything from off the machine |
| `changeAfterSettle` | no | Values an application changes on a scene that has already drawn: `{"materialProps": [...], "lighting": {...}}`, same shapes as `materialProps` and `lighting`. Applied after the settle frames, followed by `settleFrames` more frames before capture; `info.changedAfterSettle` in `result.json` records what was set. For fixes that cache uniform uploads: a change the fix fails to upload shows as a difference |
| `measure` | no | CPU time per frame, taken only with `--measure` (see Timing): `{"frames": 100, "warmup": 20, "rounds": 5, "profile": false}`. `frames` and `warmup` are the page's, `rounds` and `profile` the runner's |
| `crop` | no | `[x, y, width, height]` in canvas pixels: also writes cropped images, a cropped sheet and `rmseCrop` |
| `cropScale` | no | Integer: the cropped images are enlarged this many times without smoothing, so single pixels (edges, speckle) are visible. Default 1. `rmseCrop` is unchanged by it |
| `reference` | no | An image in the model's folder, for example `"screenshot/screenshot_large.jpg"` (a Khronos screenshot): also writes `<backend>-reference-sheet.png`, before \| after \| reference, each scaled to the canvas height. The screenshot's camera and lighting are the Khronos viewer's, not the case's |
| `compareBackends` | no | `true`: when both backends are drawn, also writes `backends-<variant>-sheet.png` (WebGL \| WebGPU) and `rmseBackends` in `result.json`, the RMSE between the two backends for each variant. For fixes that bring one backend in line with the other |
| `review` | yes | What a reviewer should look at, and what the expected look is |
| `notes` | no | Free text: why the case is set up as it is, and what it found besides the review. Not used by the runner or the page |

Notes for writing a camera:

- glTF is +Y up. In an orbit view with `"orbitAxis": "Y"` the model stands as authored and
  `rotationOrbit: 0, rotationX: 0` looks at its front (+Z) from +Z.
- deck.gl's geospatial frame is +Z up. In a map view, `"orientation": [0, <yaw>, 90]` stands a
  Y-up model upright. A map view at zoom 12 and above puts deck.gl in its offset projection mode.
- The model bounds after loading are in `result.json` (`info.modelBounds`), and
  `npm run serve` with `&interactive` shows the view state as you drag.

To add a case: write `cases/<id>.json`, run `npm run qa -- --case <id>`, open
`results/<id>/<backend>-sheet.png`, adjust the camera, rerun, and commit the case with its results.
If the fix needs a model folder that is not checked out, add it to `versions.json` and run
`npm run models`.

## Results

`results/<case-id>/`:

| File | What |
| --- | --- |
| `<backend>-before.png`, `<backend>-after.png` | The canvas at device pixel ratio 1, over the background |
| `<backend>-sheet.png` | Both side by side, each captioned with repo, branch and commit |
| `<backend>-diff.png` | ImageMagick `compare` highlight of the pixels that differ |
| `<backend>-{before,after}-crop.png`, `<backend>-sheet-crop.png` | The same, for `crop` |
| `<backend>-reference-sheet.png` | Before, after and the case's `reference` image side by side |
| `backends-<variant>-sheet.png` | WebGL and WebGPU side by side, for `compareBackends` |
| `result.json` | RMSE per backend (`magick compare -metric RMSE`, normalised 0 to 1), commits of every library per variant, browser, GPU, page diagnostics and console messages |
| `timing.json` | With `--measure`: milliseconds per frame for every round and variant, the summary per backend, load averages, commits; with `profile`, the CPU profile summary. Written only by a `--measure` run, so image runs leave it alone |
| `<backend>-<variant>.cpuprofile` | With `measure.profile`: the last round's V8 CPU profile, loadable in Chrome DevTools (Performance panel) |

## Timing

`window.qa.measure({frames, warmup})` times forced redraws once the page is ready: for each frame
it waits until the GPU has finished the previous one (a `fenceSync` on WebGL,
`queue.onSubmittedWorkDone()` on WebGPU), starts a new task, and times `deck.redraw()` alone with
`performance.now()`. The figure is the main-thread cost of one frame (deck.gl and luma.gl work,
WebGL calls or WebGPU encoding and submission), independent of `requestAnimationFrame` and of GPU
back-pressure. The first `warmup` frames are not kept. It returns the median, quartiles, minimum,
maximum and mean, the samples, `drawsPerFrame` (ModelNode visits in one traversal of every
layer's scene, the draws ScenegraphLayer issues) and `otherRedraws`, the redraws deck.gl did on
its own while measuring (0 when nothing else invalidated the scene).

With `--measure`, the runner first draws the case as usual, then for each backend runs `rounds`
rounds of before then after (A, B, A, B, ...), each in a fresh page, and writes `timing.json`:
per round the page result and the load averages around it; per backend the median of the round
medians, the round medians, the pooled quartiles and `afterOverBefore`. It refuses to time while
another `scripts/qa.mjs` or a headless Chrome with this project's profile prefix is running, and
records any that start during the run (`otherQaActivity`). It cannot see other load on the machine;
the load averages in `timing.json` are the only record of it. `performance.now()` is coarsened to
0.1 ms in a page that is not cross-origin isolated, which matters only for frames well under 1 ms.

With `"profile": true`, the V8 sampling profiler (DevTools Profiler domain, 100 µs interval) runs
around each round's measurement. `timing.json` then lists, per backend and variant, self and
inclusive time per function, counting only samples inside deck.gl's `Deck.redraw` and summed over
the rounds, as milliseconds and as a share of that redraw time; the top functions overall and the
top deck.gl and luma.gl functions. Functions are named by the script Vite served: file paths are
the library sources, line numbers are those of the transformed script and can differ from the
TypeScript source by a few lines. Profiling slows the frames; read the milliseconds of a profiled
run as relative.

Noise: two runs of the same case give byte-identical WebGL images; WebGPU images differ in about 15
pixels on sphere edges (RMSE about 0.0001). Treat an RMSE below 0.001 as no change.

## Report page

`npm run report` builds one page from what is already in the project: the tracker and the issue
drafts in `issues/`, the case files, and the images and numbers in `results/`. It renders and
measures nothing, so run the cases first. A case belongs to the issue draft whose file name its id
starts with; the build fails when a case has none. The tracker decides the order and the label of
each issue ("Fix 2", "Decision A", "No fix yet").

- `report/local.html`: open this one from disk. Its images are read from `../results/`.
- `report/index.html`: the same page without `html`, `head` and `body` tags and with images at
  `results/...`, for a host that wraps the page and serves `results/` beside it.
- `report/files.json`: the image files the page refers to.

## Known limits

- Colours: ScenegraphLayer's stock PBR output has no exposure or tone mapping (luma.gl's scene
  colour management is not enabled by the layer), and the Khronos screenshots come from a viewer with
  an HDR environment and a tone mapper, so renders here are lighter than the screenshots. Compare
  structure (which faces show, where light falls), not exact colours. Under a uniform white
  environment of radiance 1 and no other light, base colours come out as authored
  (`deck-scenegraph-tone-mapping-neutral-light`).
- On WebGL, deck.gl master gives the PBR shader the absolute camera position while positions are
  relative to deck.gl's projection origin, so specular highlights and reflections are wrong in a map
  view at zoom 12 and above and in an orbit view whose target is not the origin
  (`deck-pbr-view-vector`, `deck-pbr-view-vector-orbit-target`). Cases about other shading on WebGL
  should keep the orbit target at `[0, 0, 0]` (move the model with `placement.translation`) or the
  map zoom below 12.
- In a map view, use coordinates that float32 represents exactly (for example -122.375, 37.75) when
  comparing WebGL with WebGPU: elsewhere the WebGPU render is shifted by a few pixels at high zoom
  (seen at zoom 20: about 5 px right, 3 px up; cause not investigated).
- A glTF mesh drawn from several nodes is one luma.gl model on luma.gl master. On WebGPU every draw
  of that model in a pass reads the uniforms of its last draw, so only the last node's copy shows
  (the left sphere column of `NegativeScaleTest` is missing). `qa/luma-webgpu-shared-mesh` fixes it.
  A WebGPU case on such a model that is about something else needs that branch in both variants:
  `"base": {"luma.gl": "qa/luma-webgpu-shared-mesh"}` for a deck.gl case, or a luma.gl branch
  stacked on it with `"before": "qa/luma-webgpu-shared-mesh"`.
- On WebGL, deck.gl master's Layer replaces every model's pipeline parameters before each draw, so
  glTF cull mode and front face never reach the GPU. Cases for luma.gl changes that set pipeline
  parameters need `"base": {"deck.gl": "qa/deck-material-pipeline-parameters"}` to show anything on
  WebGL (`modelsAfterDraw` in `result.json` shows what survived).
- The image-based-lighting up-axis fix in deck.gl converts from +Z up unconditionally. In a Y-up
  orbit view (the default here) master already samples the environment the right way up and the fix
  turns it; up-axis cases should use a map view.
- `KHR_texture_transform`: loaders.gl bakes it into extra texture coordinates (`TEXCOORD_2` and up)
  that luma.gl does not bind, and the page's default loader options leave it to loaders.gl. A case
  can leave the extension to luma.gl with
  `"loadOptions": {"gltf": {"excludeExtensions": ["KHR_texture_transform"]}}`; luma.gl then draws
  offsets and scales right but rotations in the opposite direction, and deck.gl's `ScenegraphLayer`
  never passes `TEXCOORD_1` (`loaders-texture-transform*`). Models here that use the extension:
  `TextureTransformTest`, `TextureTransformMultiTest`, `CarConcept`, `ClearCoatCarPaint`,
  `CompareBaseColor`.
- Draco: Box's `glTF-Draco` variant loads with the page's options, which decode on the main thread
  with the decoder files from the loaders.gl checkout. With loaders.gl's defaults the worker comes
  from `unpkg.com/@loaders.gl/scene@beta`, and without workers the decoder from Google's Draco CDN
  (`loaders-draco-from-source*`). The KTX2 variants have not been tried.
- `NodePerformanceTest` (10,000 meshes) loads on WebGL in about a minute per page; on WebGPU the page
  did not report ready within the runner's 120 s, its main thread busy in JavaScript throughout.
  Not investigated.
- Timings depend on everything else the machine is doing; the runner refuses to time while another
  run of this project is going, but other processes are recorded only through the load averages in
  `timing.json`.
- Commits are signed when git is set up to sign, so `qa/*` commit ids differ between machines.
  `npm run upstream -- --check` compares each branch's tree with its patch file.
- Moving to a newer master: update the commits in `versions.json`, delete `upstream/`, run
  `npm run upstream`. A patch that no longer applies is reported and its branch left at master;
  rebase it by hand in its worktree and re-export it with
  `git -C upstream/<repo> format-patch --stdout master..qa/<id> > patches/<repo>/<id>.patch`.
- `--headed` exists for machines where headless Chrome has no WebGPU adapter. It has not been
  needed or tried here.

## Models and credits

The images under `results/` are renders of sample models from the Khronos
[glTF-Sample-Assets](https://github.com/KhronosGroup/glTF-Sample-Assets) repository, at the commit
in `versions.json`. Reference sheets also show the screenshot shipped in the model's folder. The
models themselves are not in this repository; `npm run models` checks them out. Each model's
license and credit, from its `metadata.json` there:

| Model | License | Credit |
| --- | --- | --- |
| [Alpha Blend Mode Test](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/AlphaBlendModeTest) | CC-BY-4.0 | Ed Mackey (2018) |
| [Box](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/Box) | CC-BY-4.0 | Cesium (2017) |
| [Car Concept](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CarConcept) | CC-BY-4.0, Khronos trademark or logo | Eric Chadwick (2024) |
| [Compare Normal](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CompareNormal) | Khronos trademark or logo, CC0-1.0 | Eric Chadwick and DGG (2024) |
| [Damaged Helmet](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/DamagedHelmet) | CC-BY-4.0, CC-BY-NC-4.0 | ctxwing (2018); theblueturtle_ (2016) |
| [Environment Test](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/EnvironmentTest) | Adobe Stock License | Adobe (2017) |
| [Metal-Rough Spheres](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/MetalRoughSpheres) | CC-BY-4.0 | Ed Mackey (2017) |
| [Metal-Rough Spheres (textureless)](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/MetalRoughSpheresNoTextures) | CC0-1.0 | Krill Gavrilov (2019); CAD Model generated by Draw Harness script using Open CASCADE Technology (2019) |
| [Negative Scale Test](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/NegativeScaleTest) | CC-BY-4.0 | Ed Mackey (2023) |
| [NodePerformanceTest](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/NodePerformanceTest) | CC0-1.0 | Jon Aspeheim (2024) |
| [Texture Transform Multi Test](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/TextureTransformMultiTest) | CC-BY-4.0 | Ed Mackey (2020) |
| [Texture Transform Test](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/TextureTransformTest) | CC0-1.0 | Microsoft (2018) |
| [Two Sided Plane](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/TwoSidedPlane) | CC0-1.0 | Norbert Nopper (2017) |
