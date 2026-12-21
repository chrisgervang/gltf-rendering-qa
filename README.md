# glTF rendering QA

This project renders glTF rendering fixes in deck.gl and luma.gl before and after, on public
[Khronos glTF sample models](https://github.com/KhronosGroup/glTF-Sample-Assets), against
upstream master run from source. Each fix is a branch, `qa/<case-id>`, in a local clone of the
library it touches. Each case renders the same scene on WebGL2 and WebGPU, once with master, called
"before", and once with that branch, called "after". It saves the images, a side-by-side sheet and
the RMSE between them. RMSE is the normalized root-mean-square error between two images. The
images are meant for the issues and pull requests of the "glTF rendering" tracker.

Everything here is local. These scripts push and publish nothing.

## Setup from nothing

The project needs Node 24, git 2.44 or newer, ImageMagick 7 with its `magick` command, and Google
Chrome. It was tested on macOS with Chrome 158 on an Apple M1 Max.

```sh
npm install          # Vite and puppeteer-core (no browser download), plus the libraries' npm dependencies
npm run upstream     # upstream/: deck.gl, luma.gl, loaders.gl at the baseline and current commits in versions.json, and the qa/* branches
npm run models       # models/glTF-Sample-Assets: the Khronos model folders listed in versions.json
npm run qa -- --case luma-mirrored-node-front-face
```

On disk, `upstream/` takes about 220 MB, `models/` 315 MB and `node_modules/` 220 MB, about
750 MB in all. `upstream/` holds partial, shallow, sparse clones of `modules/` without test data,
plus one worktree per branch.

`@deck.gl/*`, `@luma.gl/*` and `@loaders.gl/*` are never installed from npm. Vite aliases every
entry point in their `package.json` exports maps to the TypeScript source in a checkout. The
aliases are in `scripts/aliases.mjs`, and `npm run aliases` prints the table. Their external npm
dependencies are listed by hand in `package.json`. When master starts importing a new one, the
page fails to load with Vite's "failed to resolve import", and the package has to be added.

## Outdoor scene

`scene.html` is a second page, apart from the glTF cases. It draws Google Photorealistic 3D Tiles
under luma.gl's `atmosphere` sky, with haze and clouds, on the same library checkouts. It is the
reproduction for the sky, haze and cloud issues in `issues/scene-atmosphere/`, and the place to
prototype their fixes.

```sh
cp .env.example .env     # then add a Google Maps key with the Map Tiles API enabled
npm run scene            # then open http://127.0.0.1:5190/scene.html?look=sky,sun,haze
npm run scene:stills     # six looks on two cameras, into scene-stills/
npm run scene:figures    # the annotated figures in issues/scene-atmosphere/
npm run scene:measure    # mean color of bands of rows in a still, or the RMSE between two stills
npm run scene:time       # median draw time on WebGL, to compare a fix with master
npm run atmosphere:samples   # a CPU copy of the sky shader against a dense reference
```

Without a key the sky draws alone. `.env` is ignored by git, the key travels only as a request
header, and the scripts print page errors without URLs.

| Parameter | Values |
| --- | --- |
| `view` | `low` (default) or `high`, two cameras over a small coastal airport. `ground` is a first-person camera 8 m above the apron behind five posts, 2 m tall, that stand on the ground |
| `backend` | `webgl` (default) or `webgpu`. Haze is WebGL only, see deck.gl-community#1166 |
| `look` | Any of `sky`, `sun`, `haze`, `clouds`, comma separated, or `all` |
| `sunHour` | Hours added to noon, for other times of day |
| `haze`, `cover`, `skyExposure` | Aerosol amount (1), cloud cover (0.35), sky exposure (3) |
| `coarse` | `hide` leaves out a tile with children whose screen-space error is over `coarseLimit` pixels (64). See `issues/tiles-coarse-stand-ins.md` |
| `tiles` | JSON that replaces single `Tileset3D` options, for example `{"skipLevelOfDetail":false}` |
| `eye`, `posts` | In the `ground` view: camera height above the ground in meters (8), and `posts=0` to leave the posts out |
| `blend` | `named` (default) gives the sky layers a blend operation. `factors` leaves it out, to reproduce visgl/luma.gl#4267 |
| `hazeExposure` | Exposure for the haze over surfaces alone. It defaults to `skyExposure` |
| `hazeModel` | `veil` or `single` in place of the module's haze. See `src/scene/look.ts` |
| `ground` | `plane` draws a flat olive ground in place of the tiles. It needs no key |

The code is in `src/scene/`. `look.ts` holds the sun, the sky layers and the haze extension. The
other four files are deck.gl-community's `AtmosphereLayer`, `CloudLayer` and their helpers,
copied because the published package pins a published deck.gl. To try a fix in luma.gl or
deck.gl, edit the checkout under `upstream/` and restart the server, or point `QA_LUMA_ROOT` or
`QA_DECK_ROOT` at a worktree. `issues/scene-atmosphere/GAPS.md` lists the gaps and where each
fix would land.

The tiles layer needed six npm packages that the glTF cases do not: `geotiff`, `long`,
`@maplibre/mlt`, `pbf`, `pmtiles` and `compress-utils`.

## Layout

| Path | What |
| --- | --- |
| `versions.json` | `libraries`: the current upstream releases. `baseline`: the master commits of 2026-11-30 that `results/` and `patches/` are built on. The Khronos commit and model folders. Tracked |
| `patches/<repo>/<case-id>.patch` | One fix per file, rebased onto the master commit. `patches/README.md` says how each applied. Tracked |
| `cases/<case-id>.json` | One case per file (format below). Tracked |
| `results/<case-id>/` | What the runner wrote last. Tracked, rewritten by each run |
| `issues/` | `TRACKER.md` (the tracker draft) and one issue draft per fix or finding. Tracked |
| `report/` | The report page, built by `npm run report`. Tracked, rewritten by each build |
| `index.html`, `src/` | The test page |
| `scene.html`, `src/scene/` | The outdoor scene (above) |
| `scripts/` | `upstream.mjs`, `models.mjs`, `qa.mjs` (runner), `report.mjs` (report page), `serve.mjs` (by hand), `server.mjs`, `cases.mjs`, `aliases.mjs` |
| `upstream/<repo>` | Baseline clones, at `versions.json` `baseline`. Ignored by git; never switch their branch |
| `upstream/current/<repo>` | Clones at `versions.json` `libraries`, the current releases that `npm run verify` renders. Ignored by git |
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

The runner exits non-zero when a backend produced no comparison. That happens on a load error, on a
timeout, or when a WebGPU request came back as another device. `QA_TIMEOUT_MS` bounds the wait for
each page and defaults to 120000. `QA_CHROME` overrides the Chrome binary.

The page is `/?case=<id>&backend=webgl|webgpu&variant=before|after`. Add `&interactive` to drag the
camera. The view state then shows under the canvas, ready to paste into a case's `camera`. `/`
alone lists every case.

The Vite servers run without a file watcher, with `server.watch: null`. Without fsevents, the
watcher polled the checkouts at about two cores per server, and an edit under `src/` or `cases/`
reloaded open pages in the middle of a run. A server keeps serving what it first served, so restart
`npm run serve` after editing.

## Checking newer upstream commits

The project tracks two sets of library commits, both in `versions.json`:

- `baseline`, named `initial-2026-11-30`: the master commits that every picture in `results/` was
  drawn on and that every patch in `patches/` applies to. `npm run qa` renders before and after on
  these, so the initial state can always be drawn again.
- `libraries`: the current upstream releases, deck.gl v10.0.0-rc.2, luma.gl 10.0.6 and
  loaders.gl 5.0.11. They are cloned into `upstream/current/`.

`npm run verify -- --out <dir>` renders every case once on `upstream/current/` and prints the RMSE
of each picture against the stored before and after renders. It writes nothing to `results/`. Near
0 against "after" means the fix, or an equivalent one, is in the release. Near 0 against "before"
means the defect is still there. `--set baseline` renders the baseline clones instead, and
`--set verify` the checkouts under `upstream/verify/`. `--deck`, `--luma` and `--loaders` point at
other checkouts, which must sit under `upstream/` so that their imports resolve to this project's
`node_modules`. `--against <dir>` also compares with the pictures of an earlier run. Case ids after
the flags limit the run. The timing cases are skipped.

To compare the initial state with the current releases picture by picture:

```sh
npm run verify -- --out /tmp/verify-current
npm run verify -- --set baseline --out /tmp/verify-baseline --against /tmp/verify-current
```

The second run's `against` column is the RMSE between the baseline and the current picture of
each case. `issues/UPSTREAM.md` records the last such run and the state of each issue.

A verify run sometimes keeps running after its last case is written. When `summary.json` has
every case, stop it.

## How before and after are produced

For each case the runner starts two Vite dev servers, one per variant, as child processes on free
ports. Each server gets the library roots for its variant through the environment variables
`QA_DECK_ROOT`, `QA_LUMA_ROOT` and `QA_LOADERS_ROOT`. It builds its alias table from them and keeps
its own dependency cache. The two variants use these roots:

- before: every library at its master clone, `upstream/<repo>`.
- after: the same, except the case's `repo`, which comes from the worktree of the case's branch,
  `upstream/qa/<case-id>`.

With `base`, a case can move both variants off master for the other repos. With `before`, it can
move "before" to another branch in its own repo, for a fix stacked on another. Only the case's repo
ever differs between the two variants. The runner creates missing worktrees. It checks out nothing
in the master clones and switches no branch, so cases can run one at a time or side by side.

The server injects what it serves into the page, namely the variant, the case, and the branch and
commit of each library. The page refuses a URL whose `variant` or `case` does not match, so a
capture cannot be filed under the wrong name. `result.json` records the same commits.

Chrome is the installed `/Applications/Google Chrome.app`, driven by `puppeteer-core` with a
throwaway profile, a 1:1 device scale and `--force-color-profile=srgb`. Headless Chrome 158 on this
Mac exposes WebGPU on the hardware Metal adapter with no extra flags. WebGL2 runs on ANGLE's Metal
backend. WebGPU needs a secure context, which `http://127.0.0.1` is. Each `result.json` records
the browser version, mode, WebGL renderer and WebGPU adapter.

### When the page is ready

The page loads the model with loaders.gl's `GLTFLoader`, with workers off and the Draco decoder
files from the loaders.gl checkout. It builds the environment if the case has one, then adds the
`ScenegraphLayer`. luma.gl creates the glTF textures synchronously from the decoded images when
the scenegraph is built. After the `onFirstDraw` of every layer, the page forces eight more
redraws, set by `settleFrames`, then reports `window.qa.state = 'ready'`. `window.qa.capture()`
redraws and reads the canvas in the same task, because WebGPU discards the canvas texture when the
task ends. It composites the canvas over the case background at device pixel ratio 1. With the
case's `recordFrames`, `window.qa.frames` holds the settle frames it kept, read the same way.

`window.qa` also carries diagnostics that land in `result.json`:

- The device.
- The model bounds, for choosing a camera.
- The number of models under a mirrored node.
- How many models have each value of the pipeline parameters `frontFace`, `cullMode`,
  `depthWriteEnabled`, `depthCompare`, `depthBias`, `depthBiasSlopeScale` and `blend`. The page
  counts them three times. `modelsAtCreation` is right after luma.gl built the models,
  `modelsWithCaseParameters` is after the case's `modelParameters` were set, and `modelsAfterDraw`
  is after the frames were drawn. With `modelParameters`, each of these also lists the models the
  rules name, in `matched`.
- Every console warning or error and every WebGPU validation error, in `errors`.

Extra layers record the same under `info.extraLayers[i]`.

## Case format

Each case is one JSON file, `cases/<id>.json`. The file name is the id. Here is a minimal case:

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
| `changeAfterSettle` | no | Values an application changes on a scene that has already drawn: `{"materialProps": [...], "lighting": {...}, "pick": {"x", "y", "radius", "unproject3D"}}`, same shapes as `materialProps` and `lighting`; `pick` calls `deck.pickObjectAsync` at that canvas point, in CSS pixels. Applied after the settle frames, followed by `settleFrames` more frames before capture; `info.changedAfterSettle` in `result.json` records what was set, the picked layer and coordinate, and `afterSettleFrames`, the number of settle frames drawn before the change. For fixes that cache uniform uploads: a change the fix fails to upload shows as a difference. With `pick` and `recordFrames`, the frames after the pick show state that one pass leaves on the models |
| `measure` | no | CPU time per frame, taken only with `--measure` (see Timing): `{"frames": 100, "warmup": 20, "rounds": 5, "profile": false}`. `frames` and `warmup` are the page's, `rounds` and `profile` the runner's |
| `cameraStep` | no | A moving camera: `{"rotationOrbit": 0.5}` adds these amounts to the view state before every forced redraw after the first draw. That is before each settle frame, and with `--measure` before each warmup and timed frame. The steps depend only on the frame count, so both variants draw the same view states. The picture is taken after the settle frames, and `info.cameraAtCapture` in `result.json` records its view state. For timing what a moving camera costs, and with `recordFrames` for animations |
| `recordFrames` | no | An integer N. The page keeps every Nth settle frame, counted over the settle frames before and after `changeAfterSettle`, and the runner writes them to `results/<id>/frames/<backend>-<variant>/000.png` and up. Each is read in the task that drew it, like the capture. `info.recordedFrames` in `result.json` gives N, the settle frames drawn and the frames kept. For before and after animations of what only shows over several frames |
| `crop` | no | `[x, y, width, height]` in canvas pixels: also writes cropped images, a cropped sheet and `rmseCrop` |
| `cropScale` | no | Integer: the cropped images are enlarged this many times without smoothing, so single pixels (edges, speckle) are visible. Default 1. `rmseCrop` is unchanged by it |
| `reference` | no | An image in the model's folder, for example `"screenshot/screenshot_large.jpg"` (a Khronos screenshot): also writes `<backend>-reference-sheet.png`, before \| after \| reference, each scaled to the canvas height. The screenshot's camera and lighting are the Khronos viewer's, not the case's |
| `compareBackends` | no | `true`: when both backends are drawn, also writes `backends-<variant>-sheet.png` (WebGL \| WebGPU) and `rmseBackends` in `result.json`, the RMSE between the two backends for each variant. For fixes that bring one backend in line with the other |
| `review` | yes | What a reviewer should look at, and what the expected look is |
| `notes` | no | Free text: why the case is set up as it is, and what it found besides the review. Not used by the runner or the page |

Notes for writing a camera:

- glTF is +Y up. In an orbit view with `"orbitAxis": "Y"` the model stands as authored, and
  `rotationOrbit: 0, rotationX: 0` looks at its +Z front from +Z.
- deck.gl's geospatial frame is +Z up. In a map view, `"orientation": [0, <yaw>, 90]` stands a
  Y-up model upright. A map view at zoom 12 and above puts deck.gl in its offset projection mode.
- `info.modelBounds` in `result.json` holds the model bounds after loading. `npm run serve` with
  `&interactive` shows the view state as you drag.

To add a case, write `cases/<id>.json`, run `npm run qa -- --case <id>`, open
`results/<id>/<backend>-sheet.png`, adjust the camera, rerun, and commit the case with its results.
If the fix needs a model folder that is not checked out, add it to `versions.json` and run
`npm run models`.

## Results

The runner writes these files to `results/<case-id>/`:

| File | What |
| --- | --- |
| `<backend>-before.png`, `<backend>-after.png` | The canvas at device pixel ratio 1, over the background |
| `<backend>-sheet.png` | Both side by side, each captioned with repo, branch and commit |
| `<backend>-diff.png` | ImageMagick `compare` highlight of the pixels that differ |
| `<backend>-{before,after}-crop.png`, `<backend>-sheet-crop.png` | The same, for `crop` |
| `<backend>-reference-sheet.png` | Before, after and the case's `reference` image side by side |
| `backends-<variant>-sheet.png` | WebGL and WebGPU side by side, for `compareBackends` |
| `result.json` | RMSE per backend (`magick compare -metric RMSE`, normalised 0 to 1), commits of every library per variant, browser, GPU, page diagnostics and console messages |
| `frames/<backend>-<variant>/NNN.png` | The settle frames that `recordFrames` kept, in drawing order, over the background. Ignored by git; each run replaces them. The scripts in `issues/*-check/` that build animations read them |
| `timing.json` | With `--measure`: milliseconds per frame for every round and variant, the summary per backend, load averages, commits; with `profile`, the CPU profile summary. Written only by a `--measure` run, so image runs leave it alone |
| `<backend>-<variant>.cpuprofile` | With `measure.profile`: the last round's V8 CPU profile, loadable in Chrome DevTools (Performance panel) |

## Timing

`window.qa.measure({frames, warmup})` times forced redraws once the page is ready. For each frame,
it waits until the GPU has finished the previous one, with a `fenceSync` on WebGL and
`queue.onSubmittedWorkDone()` on WebGPU. It then starts a new task and times `deck.redraw()` alone
with `performance.now()`. The figure is the main-thread cost of one frame, independent of
`requestAnimationFrame` and of GPU back-pressure. That cost covers deck.gl and luma.gl work, and
WebGL calls or WebGPU encoding and submission. The first `warmup` frames are not kept. It returns
the median, quartiles, minimum, maximum and mean, the samples, `drawsPerFrame` and
`otherRedraws`. `drawsPerFrame` counts the ModelNode visits in one traversal of every layer's
scene, which are the draws ScenegraphLayer issues. `otherRedraws` counts the redraws deck.gl did
on its own while measuring. It is 0 when nothing else invalidated the scene. With `cameraStep`,
the page moves the camera in the same task just before it starts the timer, so each timed
`deck.redraw()` draws a new view state. It moves the camera as deck.gl's own frame does before a
redraw: `deck.setProps()` sets the view state, and the layer manager applies the new viewports.
Neither of these is timed. `cameraSteps` in the result counts the steps.

With `--measure`, the runner first draws the case as usual. Then, for each backend, it runs
`rounds` rounds of before then after, in the order A, B, A, B and so on, each in a fresh page. It
writes `timing.json`. For each round, the file holds the page result and the load averages around
it. For each backend, it holds the median of the round medians, the round medians, the pooled
quartiles and `afterOverBefore`. The runner refuses to time while another `scripts/qa.mjs` or a
headless Chrome with this project's profile prefix is running. It records any that start during
the run in `otherQaActivity`. It cannot see other load on the machine. The load averages in
`timing.json` are the only record of that load. In a page that is not cross-origin isolated,
Chrome coarsens `performance.now()` to 0.1 ms. That matters only for frames well under 1 ms.

With `"profile": true`, the V8 sampling profiler runs around each round's measurement, through the
DevTools Profiler domain at a 100 µs interval. `timing.json` then lists the self and inclusive time
per function for each backend and variant. It counts only samples inside deck.gl's `Deck.redraw`
and sums them over the rounds. It gives each time in milliseconds and as a share of that redraw
time. It also lists the top functions overall and the top deck.gl and luma.gl functions. Functions
are named after the script that Vite served. Their file paths are the library sources. Their line
numbers are those of the transformed script and can differ from the TypeScript source by a few
lines. Profiling slows the frames, so read the milliseconds of a profiled run as relative.

Two runs of the same case give byte-identical WebGL images. The WebGPU images of two runs differ in
about 15 pixels on sphere edges, with an RMSE of about 0.0001. Treat an RMSE below 0.001 as no
change.

## Report page

`npm run report` builds one page from what is already in the project: the tracker and the issue
drafts in `issues/`, the case files, and the images and numbers in `results/`. It renders and
measures nothing, so run the cases first. A case belongs to the issue draft whose file name its id
starts with. The build fails when a case has none. The tracker decides the order and the label of
each issue, for example "Fix 2", "Decision A" or "No fix yet".

- Open `report/local.html` from disk. It reads its images from `../results/`.
- `report/index.html` is the same page without `html`, `head` and `body` tags and with images at
  `results/...`. It is for a host that wraps the page and serves `results/` beside it.
- `report/files.json` lists the image files the page refers to.

## Known limits

- ScenegraphLayer's stock PBR output has no exposure or tone mapping, because the layer does not
  enable luma.gl's scene color management. The Khronos screenshots come from a viewer with an HDR
  environment and a tone mapper. Renders here are therefore lighter than the screenshots. Compare
  structure, such as which faces show and where light falls, not exact colors. Under a uniform
  white environment of radiance 1 and no other light, base colors come out as authored. The
  `deck-scenegraph-tone-mapping-neutral-light` case shows this.
- On WebGL, deck.gl master gives the PBR shader the absolute camera position, while positions are
  relative to deck.gl's projection origin. Specular highlights and reflections are therefore wrong
  in a map view at zoom 12 and above and in an orbit view whose target is not the origin. The
  `deck-pbr-view-vector` and `deck-pbr-view-vector-orbit-target` cases show this. Cases about other
  shading on WebGL should keep the map zoom below 12, or keep the orbit target at `[0, 0, 0]` and
  move the model with `placement.translation`.
- In a map view, use coordinates that float32 represents exactly when comparing WebGL with WebGPU,
  for example -122.375, 37.75. At other coordinates the WebGPU render is shifted by a few pixels at
  high zoom. At zoom 20 the shift was about 5 px right and 3 px up. The cause was not investigated.
- A glTF mesh drawn from several nodes is one luma.gl model on luma.gl master. On WebGPU every draw
  of that model in a pass reads the uniforms of its last draw, so only the last node's copy shows.
  In `NegativeScaleTest`, the left sphere column is missing. `qa/luma-webgpu-shared-mesh` fixes it.
  A WebGPU case on such a model that is about something else needs that branch in both variants. A
  deck.gl case sets `"base": {"luma.gl": "qa/luma-webgpu-shared-mesh"}`. A luma.gl case uses a
  branch stacked on it, with `"before": "qa/luma-webgpu-shared-mesh"`.
- On WebGL, deck.gl master's Layer replaces every model's pipeline parameters before each draw, so
  glTF cull mode and front face never reach the GPU. Cases for luma.gl changes that set pipeline
  parameters need `"base": {"deck.gl": "qa/deck-material-pipeline-parameters"}` to show anything on
  WebGL. `modelsAfterDraw` in `result.json` shows what survived.
- The first image-based-lighting up-axis fixes in deck.gl, `deck-ibl-up-axis` and
  `deck-ibl-up-axis-wgsl`, convert from +Z up unconditionally. In a Y-up orbit view, which is the
  default here, master already samples the environment the right way up, and those fixes turn it.
  Their cases use a map view. The fix `deck-ibl-up-axis-from-view` takes the axis from the view and
  is right in map views and in orbit views about Y and Z.
- loaders.gl bakes `KHR_texture_transform` into extra texture coordinates, `TEXCOORD_2` and up,
  that luma.gl does not bind. The page's default loader options leave the extension to loaders.gl.
  A case can leave the extension to luma.gl with
  `"loadOptions": {"gltf": {"excludeExtensions": ["KHR_texture_transform"]}}`. luma.gl then draws
  offsets and scales right but rotations in the opposite direction, and deck.gl's `ScenegraphLayer`
  never passes `TEXCOORD_1`. The `loaders-texture-transform*` cases show this. The models here that
  use the extension are `TextureTransformTest`, `TextureTransformMultiTest`, `CarConcept`,
  `ClearCoatCarPaint` and `CompareBaseColor`.
- Box's `glTF-Draco` variant loads with the page's options, which decode Draco on the main thread
  with the decoder files from the loaders.gl checkout. With loaders.gl's defaults, the worker comes
  from `unpkg.com/@loaders.gl/scene@beta`. Without workers, the decoder comes from Google's Draco
  CDN. The `loaders-draco-from-source*` cases show both. The KTX2 variants have not been tried.
- `NodePerformanceTest`, with 10,000 meshes, loads on WebGL in about a minute per page. On WebGPU
  the page did not report ready within the runner's 120 s, and its main thread was busy in
  JavaScript throughout. This was not investigated.
- Timings depend on everything else the machine is doing. The runner refuses to time while another
  run of this project is going. Other processes are recorded only through the load averages in
  `timing.json`.
- Commits are signed when git is set up to sign, so `qa/*` commit ids differ between machines.
  `npm run upstream -- --check` compares each branch's tree with its patch file.
- To track newer releases, update `libraries` in `versions.json`, delete `upstream/current/` and
  run `npm run upstream`. To move the baseline itself, update `baseline`, delete `upstream/` and run
  `npm run upstream`. It reports a patch that no longer applies and leaves that patch's branch at
  master. Rebase the branch by hand in its worktree and re-export the patch with
  `git -C upstream/<repo> format-patch --stdout master..qa/<id> > patches/<repo>/<id>.patch`.
- `--headed` exists for machines where headless Chrome has no WebGPU adapter. It has not been
  needed or tried here.

## Models and credits

The images under `results/` are renders of sample models from the Khronos
[glTF-Sample-Assets](https://github.com/KhronosGroup/glTF-Sample-Assets) repository, at the commit
in `versions.json`. Reference sheets also show the screenshot shipped in the model's folder. The
models themselves are not in this repository. `npm run models` checks them out. The table gives
each model's license and credit, from its `metadata.json` there:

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
