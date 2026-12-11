# glTF alpha modes: OPAQUE and MASK draw see-through, and textures decode premultiplied

## Summary

The Khronos `AlphaBlendModeTest` model shows three separate faults in a deck.gl `ScenegraphLayer`.

| Fault | Where | Issue |
| --- | --- | --- |
| The PBR shader writes the material's alpha for `OPAQUE` and `MASK` materials. | luma.gl | visgl/luma.gl#4290, fixed by visgl/luma.gl#4291 |
| The default `_lighting: 'flat'` path ignores `alphaMode`. | deck.gl | visgl/deck.gl#11622 |
| `GLTFLoader` decodes images with premultiplied alpha. | loaders.gl | visgl/loaders.gl#4803 |

## Reproduction

`scripts/alpha-modes.mjs` draws the model with PBR and flat lighting, with the default image decode and with `premultiplyAlpha: 'none'`, on WebGL and WebGPU. It saves eight pictures and prints the raw canvas RGBA at named points of the panels. It uses the camera and environment of the case `deck-webgpu-model-depth-state`.

```sh
npm install
npm run upstream
npm run models
# One checkout per library under upstream/verify/, at the commits to test. Never switch a master clone: use worktrees.
for repo in deck.gl luma.gl loaders.gl; do git -C upstream/$repo worktree add --detach ../verify/$repo origin/master; done
npm run alpha-modes -- --out /tmp/alpha-master

# The luma.gl fix.
git -C upstream/luma.gl fetch origin fix/gltf-opaque-alpha
git -C upstream/luma.gl worktree add --detach ../qa/luma-gltf-opaque-alpha FETCH_HEAD
npm run alpha-modes -- --out /tmp/alpha-fix --luma upstream/qa/luma-gltf-opaque-alpha
```

To look at one combination in a browser, run `npm run serve -- --case deck-webgpu-model-depth-state --variant after` and add `&lighting=flat` or `&lighting=pbr`, and `&premultiplyAlpha=none`, to the page address.

## Actual and expected

The model marks its own result. A green check next to "Opaque" and next to "Blend" is a pass. Each "Cutoff" panel should be solid below its green arrow and empty above it. Only the "Blend" panel should fade.

PBR lighting. Left is luma.gl master, middle is the luma.gl fix, right is the fix with straight alpha decoding. The right column is the expected picture and matches the Khronos reference.

![AlphaBlendModeTest with PBR lighting on WebGL and WebGPU](gltf-alpha-modes-check/pbr-sheet.png)

Flat lighting, the layer's default. Top is the default decode, bottom is straight alpha decoding. No panel is cut and the "Opaque" panel fades. The luma.gl fix does not change these pictures.

![AlphaBlendModeTest with flat lighting on WebGL and WebGPU](gltf-alpha-modes-check/flat-sheet.png)

## Measured

`opaqueTop`, the top of the "Opaque" panel, as raw canvas RGBA. It should be opaque blue and yellow stripes, near 90, 209, 252, 255.

| Combination | luma.gl | WebGL | WebGPU |
| --- | --- | --- | --- |
| `pbr` | master | 51, 51, 51, 15 | 85, 204, 238, 15 |
| `pbr` | fix | 48, 50, 51, 255 | 89, 203, 251, 255 |
| `pbr-straight-decode` | fix | 90, 209, 252, 255 | 90, 209, 252, 255 |
| `flat` | master and fix | 0, 17, 17, 15 | 68, 187, 221, 15 |
| `flat-straight-decode` | master and fix | 68, 187, 221, 15 | 68, 187, 221, 15 |

Commits: deck.gl `c95f9d3d65`, luma.gl `cd8fcdf769` and the fix `ad6e8115d9`, loaders.gl `9809b8e`. Headless Chrome on macOS.

## Not checked

- Firefox and Safari. Whether they premultiply in `createImageBitmap` by default was not measured.
- luma.gl and deck.gl 9.x were read, not rendered. By source the behavior is the same there.
- Picking, and the shadow and transmission passes, which use other fragment paths.
- `KHR_materials_variants` on a real model. The parser test uses a fixture.
- `colorSpaceConversion` in the image decode.
- Other models. `AlphaBlendModeTest` is the only one rendered for this.
