# scene: from a source checkout, Draco decoding loads its worker and decoder from CDNs by default

## Summary

When loaders.gl runs from its TypeScript source with no build, a Draco-compressed glTF loads only
if the application passes the decoder files from `modules/scene/src/draco/libs` and turns workers
off. With the default options, the loader fetches its worker from
`unpkg.com/@loaders.gl/scene@beta`. That worker is a published build, not the checked-out code.
With workers off, the loader fetches the decoder from Google's Draco CDN.

## Reproduction

- Model: Khronos glTF-Sample-Assets `Box`, `glTF-Draco/Box.gltf`, which uses
  `KHR_draco_mesh_compression`.
- View: a deck.gl `ScenegraphLayer` in an `OrbitView`, on WebGL2 and WebGPU. The loader runs
  before either backend draws.
- loaders.gl, deck.gl and luma.gl run from source through Vite aliases, with no `dist/`. With
  `recordRequests`, the runner blocks every request to another host and records it, so nothing is
  fetched from off the machine.
- The cases use three loader configurations, one case each:
  1. This project's options set `core.worker: false`, and `modules` names
     `draco_wasm_wrapper_gltf.js` and `draco_decoder_gltf.wasm` in `src/draco/libs` by URL.
  2. loaders.gl's defaults leave `core` and `modules` empty.
  3. The third configuration sets `core.worker: false` and keeps the default decoder locations.
- Command, in this project: `npm run qa -- --case loaders-draco-from-source --case
  loaders-draco-from-source-defaults --case loaders-draco-from-source-no-worker`.

## Actual

| Configuration | Result | Off-machine requests (blocked) |
| --- | --- | --- |
| 1. decoder files by URL, no workers | Loads; the box draws ([WebGL](../results/loaders-draco-from-source/webgl-reference-sheet.png), [WebGPU](../results/loaders-draco-from-source/webgpu-reference-sheet.png)) | None. Fetches `src/draco/libs/draco_wasm_wrapper_gltf.js` and `draco_decoder_gltf.wasm` from the checkout |
| 2. defaults | After the warning `Draco loader worker version is "latest" because __VERSION__ was not injected`, either `Failed to load worker scene:draco (#1 of 1) from https://unpkg.com/@loaders.gl/scene@beta/dist/draco-worker.js` or no outcome at all: in five runs WebGPU reported the error every time, WebGL three times, and twice the WebGL page waited the runner's full 120 s without the load settling or an error | `https://unpkg.com/@loaders.gl/scene@beta/dist/draco-worker.js` |
| 3. no workers, default decoder locations | `Draco decoder could not load either the WebAssembly or JavaScript backend` | `https://www.gstatic.com/draco/versioned/decoders/1.5.7/draco_wasm_wrapper_gltf.js`, `.../draco_decoder_gltf.wasm`, `.../draco_decoder.js` |

Each case's `results/<id>/result.json` holds the requests in `requests` and the messages in
`errors`. The committed result of configuration 2 is a run where both pages reported the error.
The hang was seen only with the worker request blocked. With network access, the published worker
would load and run instead. Why the failed worker load sometimes leaves the load pending was not
investigated.

## Expected

From a source checkout the loader should use the code and the decoder files in the checkout, or
fail with a message that names the option to set, rather than run a published worker of whatever
version npm's `beta` tag points to.

## Cause

- In `modules/scene/src/draco/lib/utils/version.ts`, `VERSION` is `__VERSION__` when a build
  injects it, and `'latest'` otherwise. `getDefaultWorkerURL` in
  `modules/core/src/worker-utils/lib/worker-api/get-worker-url.ts` maps `'latest'` to `NPM_TAG`,
  which is `'beta'` in `modules/core/src/constants/index.ts`. It then builds
  `https://unpkg.com/@loaders.gl/scene@beta/dist/draco-worker.js`. The checkout's
  `modules/scene/package.json` says 5.0.0. The worker would come from whatever release `beta`
  names.
- Without workers, `draco-libraries.ts` points the decoder at
  `https://www.gstatic.com/draco/versioned/decoders/1.5.7/`. That is the same Draco release as the
  vendored files in `src/draco/libs`, whose README pins 1.5.7, so the version matches. The loader
  still fetches the files from Google rather than from the checkout.
- `getDracoLibraryOptions()` in `modules/scene/src/draco/draco-library-options.ts` would point at
  local files. It points at `../../dist/libs/...`, which is a build output, and only when an
  application calls it. The defaults above do not use it. This project does not exercise it.

## Proposed fix

The proposed change is note-sized and mostly for people who run from source. It is one of these:

- When `VERSION` is `'latest'` because there is no build, resolve the worker and decoder URLs to
  the checkout instead of a CDN. The checkout locations are `src/draco/libs` and a source worker
  entry. Alternatively, throw an error that names the option to set.
- Or document, next to `getDracoLibraryOptions`, the options this project passes. Those are the
  decoder URLs from `src/draco/libs` and `core.worker: false`.

## Environment

- loaders.gl master `e21cb590f5deaa4d64d31e767f659aa09ba8e3b4`, deck.gl master
  `52a139b494f200326dc125b179d5fc006ea8dd2c` and luma.gl master
  `aa7dd814892f9bd2f1128e128e12defa290cb064` run from source with Vite 7. glTF-Sample-Assets is
  at `e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea`.
- Headless Chrome 158.0.8127.37 runs on macOS and an Apple M1 Max.
