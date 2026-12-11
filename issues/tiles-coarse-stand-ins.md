# tiles-3d: while tiles arrive, coarse ancestors are drawn on top of finer tiles that have already drawn

## Summary

With a camera near the ground over Google Photorealistic 3D Tiles, the first seconds of loading draw tiles from very different levels of the tree at the same place. Three seconds after the tileset loads, the tiles selected within 100 m of the camera are one with 2054 m of geometric error, one with 128 m, one with 8 m, four with 4 m and nine with 2 m. The coarse ones are stand-ins for children that are still loading. Their surfaces are far from the real ground, and where they are higher they cover the fine tiles and anything an application has placed on the ground.

This is the default behavior, and it is right for a map seen from above, where a blurry parent is a fair stand-in. It is wrong for a camera at eye height, for a vehicle on the ground, or for a first-person view: the stand-in buries the scene for several seconds, then pops away. There is no option to say that a tile too coarse for its place on screen should not be drawn.

## Reproduction

- Scene: `scene.html?view=ground` in [gltf-rendering-qa](https://github.com/chrisgervang/gltf-rendering-qa). A `FirstPersonView` camera stands 8 m above an airport apron and looks along it at five posts. The posts are a `ColumnLayer`, 2 m tall and 0.5 m across, standing on the surface of the tiles 20 to 60 m ahead.
- Commits: deck.gl `c95f9d3`, luma.gl `cd8fcdf` and loaders.gl `2c736e5`, master of 2026-12-11.
- The tile options are `maximumScreenSpaceError: 16` and `memoryAdjustedScreenSpaceError: true`. Everything else is the loaders.gl default.
- Commands, in that project, with the three checkouts under `upstream/verify-1211/`:

```sh
V=$PWD/upstream/verify-1211
export QA_DECK_ROOT=$V/deck.gl QA_LUMA_ROOT=$V/luma.gl QA_LOADERS_ROOT=$V/loaders.gl
npm run scene:stills -- --views=ground --at=1,3,4 actual="look=sky,sun" expected="look=sky,sun&coarse=hide"
python3 scripts/coarse-tiles-figure.py
```

`--at` takes stills that many seconds after the tileset root arrives and prints, for each, the coarse tiles being drawn and how many tiles within 100 m of the camera are selected at each depth of the tree. The timing depends on the network, so the seconds vary from run to run. The order of events does not.

## Actual and expected

![Six labeled panels: actual and expected at 1, 3 and 4 seconds](tiles-coarse-stand-ins-check/arrival.jpg)

The figure has six labeled panels, and a red arrow in each marks where the nearest post stands.

- **Actual, 1 s** and **Actual, 3 s**: a smooth, smeared surface covers the apron. None of the five posts can be seen. The arrow points at where the nearest one stands.
- **Actual, 4 s**: the stand-ins are gone and the posts appear.
- **Expected, 1 s**, **Expected, 3 s** and **Expected, 4 s**: the posts and the detailed apron are visible from the first second. Expected is the same page with `&coarse=hide`, which leaves out any tile that has children and more than 64 px of screen-space error.

Expected at 1 s already shows the detailed apron. So the fine tiles had arrived and drawn by then in Actual as well, underneath the stand-ins.

What was selected within 100 m of the camera, by depth in the tree, from one run:

| Still | Depths selected, with the number of tiles | Coarsest tile drawn at the camera |
| --- | --- | --- |
| Actual, 1 s | 12, 17, 20, 21 and 23, one each | 2054 m of geometric error |
| Actual, 3 s | 12, 17 and 22, one each. 23, four. 25, nine | 2054 m |
| Actual, 4 s | 12 and 22, one each. 23, three. 25, ten | 2054 m, no longer covering the apron |
| Expected, 3 s | 23, one. 25, thirteen | none over 64 px near the camera |

With `skipLevelOfDetail: false` the same happens with coarser tiles still: at 1 s the selection within 100 m holds depth 3, with 263 km of geometric error, and depth 8, next to six tiles at depth 23 and two at depth 25. The command is `noskip='look=sky,sun&tiles={"skipLevelOfDetail":false}'`.

## Where it comes from

Two parts of loaders.gl put ancestors and descendants on screen together. Both are in `modules/tiles-3d/src/tileset-3d/common/`.

- `tileset-traverser.ts`, `executeTraversal`: with `skipLevelOfDetail`, which is the default for 3D Tiles, a `REPLACE` tile that has content is selected whether or not the traversal goes on to its children.
- `tileset-3d.ts`, `_updateTiles`: tiles that had drawn stay selected as a fallback while any selected tile has not yet drawn. `_hasDrawnReplacement` releases a fallback once its own replacement has drawn, but a tile with 2 km of error covers so much ground that some branch below it is still pending long after the branch at the camera has drawn.

Nothing clips or orders the two, so the one whose surface is nearer the camera wins. deck.gl's `Tile3DLayer` draws every selected tile. CesiumJS, which this traversal follows, has a stencil pass over the selection depth for the mix that level skipping produces. How it treats the fallback case was not checked.

## What would fix it

Any one of these would do for this case. They are options to discuss, and none is implemented here.

- An option on `Tileset3D` for the most screen-space error a tile may have and still be selected, for example `maximumDrawnScreenSpaceError`. Above it a tile is left out and its place stays empty until finer tiles arrive. `&coarse=hide` does this in the layer, with 64 px.
- Releasing a fallback tile per region: once the descendants of a held tile that are in view have drawn, stop drawing the part of it they cover. This needs clipping or a stencil.
- In `Tile3DLayer`, drawing selected tiles in order of depth in the tree with a depth test that lets a deeper tile win over its ancestor.

## Workaround

An application can leave the stand-ins out itself. This is what `&coarse=hide` does, in `src/scene/main.ts`:

```ts
class WithoutCoarseTiles extends Tile3DLayer {
  filterSubLayer(context) {
    const tile = context.layer.props.tile;
    if (tile && tile.hasChildren && tile._screenSpaceError > 64) {
      // A tile that never draws would keep the tileset holding earlier tiles as its fallback.
      tile.tileDrawn = true;
      return false;
    }
    return super.filterSubLayer(context);
  }
}
```

The check for children matters. The finest tiles of this tileset have 2 m of geometric error, which is more than 64 px a few meters from the camera, and they have nothing finer to wait for.

## Also seen, smaller

- After everything has loaded, parents stay selected whose children are all out of view. In this scene two tiles with 4 m of error remain, 77 m and 138 m from the camera, with no visible effect on the picture. `Tileset3DTraverser.updateTileVisibility` has a cull for this case behind `tile._optimChildrenWithinParent`, which nothing assigns, so it never runs. Turning it on as written throws, because `anyChildrenVisible` calls `child.updateVisibility(frameState)` without the viewport ids. `__scene.stuck()` lists these tiles.
- deck.gl's guide `docs/developer-guide/base-maps/using-with-3d-tiles.md` and its `google-3d-tiles` example pass `maximumMemoryUsage`, which loaders.gl 5 removed in favor of `cacheBytes`. The option is ignored without a warning, so the cache runs at the default 512 MiB.

## Not checked

- WebGPU. Every still here is WebGL.
- Other tilesets. Only Google Photorealistic 3D Tiles were tried.
- A camera far above the ground, where the stand-ins are the expected behavior.
