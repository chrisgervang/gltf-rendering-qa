# scene: from a source checkout, Draco decoding loads its worker and decoder from CDNs by default

## Summary

Running loaders.gl from its TypeScript source (no build), a Draco-compressed glTF loads only when
the application passes the decoder files from `modules/scene/src/draco/libs` and turns workers off.
With the default options the loader fetches its worker from `unpkg.com/@loaders.gl/scene@beta`, a
published build rather than the checked-out code, and with workers off it fetches the decoder from
Google's Draco CDN.

## Reproduction

- Model: Khronos glTF-Sample-Assets `Box`, `glTF-Draco/Box.gltf` (`KHR_draco_mesh_compression`).
- View: deck.gl `ScenegraphLayer`, `OrbitView`; WebGL2 and WebGPU (the loader runs before either).
- loaders.gl, deck.gl and luma.gl from source through Vite aliases (no `dist/`). The runner blocks
  every request to another host and records it (`recordRequests`), so nothing is fetched from off
  the machine.
- Three loader configurations, one case each:
  1. this project's options: `core.worker: false`, `modules` naming
     `draco_wasm_wrapper_gltf.js` and `draco_decoder_gltf.wasm` in `src/draco/libs` by URL;
  2. loaders.gl's defaults (`core` and `modules` left empty);
  3. `core.worker: false` with the default decoder locations.
- Command, in this project: `npm run qa -- --case loaders-draco-from-source --case
  loaders-draco-from-source-defaults --case loaders-draco-from-source-no-worker`.

## Actual

| Configuration | Result | Off-machine requests (blocked) |
| --- | --- | --- |
| 1. decoder files by URL, no workers | Loads; the box draws ([WebGL](../results/loaders-draco-from-source/webgl-reference-sheet.png), [WebGPU](../results/loaders-draco-from-source/webgpu-reference-sheet.png)) | None. Fetches `src/draco/libs/draco_wasm_wrapper_gltf.js` and `draco_decoder_gltf.wasm` from the checkout |
| 2. defaults | After the warning `Draco loader worker version is "latest" because __VERSION__ was not injected`, either `Failed to load worker scene:draco (#1 of 1) from https://unpkg.com/@loaders.gl/scene@beta/dist/draco-worker.js` or no outcome at all: in five runs WebGPU reported the error every time, WebGL three times, and twice the WebGL page waited the runner's full 120 s without the load settling or an error | `https://unpkg.com/@loaders.gl/scene@beta/dist/draco-worker.js` |
| 3. no workers, default decoder locations | `Draco decoder could not load either the WebAssembly or JavaScript backend` | `https://www.gstatic.com/draco/versioned/decoders/1.5.7/draco_wasm_wrapper_gltf.js`, `.../draco_decoder_gltf.wasm`, `.../draco_decoder.js` |

The requests and messages are in each case's `results/<id>/result.json` (`requests`, `errors`).
The committed result of configuration 2 is a run where both pages reported the error. The hang was
seen only with the worker request blocked; with network access the published worker would load and
run instead. Why the failed worker load sometimes leaves the load pending was not investigated.

## Expected

From a source checkout the loader should use the code and the decoder files in the checkout, or
fail with a message that names the option to set, rather than run a published worker of whatever
version npm's `beta` tag points to.

## Cause

- `modules/scene/src/draco/lib/utils/version.ts`: `VERSION` is `__VERSION__` when a build injects
  it, otherwise `'latest'`. `getDefaultWorkerURL` in
  `modules/core/src/worker-utils/lib/worker-api/get-worker-url.ts` maps `'latest'` to `NPM_TAG`
  (`'beta'`, `modules/core/src/constants/index.ts`) and builds
  `https://unpkg.com/@loaders.gl/scene@beta/dist/draco-worker.js`. The checkout's
  `modules/scene/package.json` says 5.0.0; the worker would come from whatever release `beta` names.
- Without workers, `draco-libraries.ts` points the decoder at
  `https://www.gstatic.com/draco/versioned/decoders/1.5.7/`. That is the same Draco release as the
  vendored files in `src/draco/libs` (their README pins 1.5.7), so the version matches; the files
  are still fetched from Google rather than from the checkout.
- `getDracoLibraryOptions()` (`modules/scene/src/draco/draco-library-options.ts`) would point at
  local files, but at `../../dist/libs/...` (a build output) and only when an application calls it;
  the defaults above do not use it. Not exercised here.

## Proposed fix

A note-sized change, mostly for people running from source:

- When `VERSION` is `'latest'` (no build), resolve the worker and decoder URLs to the checkout
  (`src/draco/libs` and a source worker entry) instead of a CDN, or throw with the option to set;
- or document, next to `getDracoLibraryOptions`, the options this project passes (decoder URLs
  from `src/draco/libs`, `core.worker: false`).

## Environment

- loaders.gl master `e21cb590f5deaa4d64d31e767f659aa09ba8e3b4`, deck.gl master
  `52a139b494f200326dc125b179d5fc006ea8dd2c`, luma.gl master
  `aa7dd814892f9bd2f1128e128e12defa290cb064`, run from source with Vite 7; glTF-Sample-Assets
  `e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea`.
- Chrome 158.0.8127.37 (headless) on macOS, Apple M1 Max.
