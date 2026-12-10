# Outdoor scene figures

Annotated figures for sky, haze and cloud issues found while building an outdoor scene with
deck.gl 10. Each shows the sky layers over Google Photorealistic 3D Tiles. The scene is
`scene.html` in this repository, and the figures are rebuilt from it:

```sh
npm run scene:stills     # scene-stills/*.jpg, ignored by git
npm run scene:figures    # the PNG files here, laid out by figures.json
```

The figures linked from the issues are the first ones, at commit `2055d49`. Those came from an
earlier copy of the same scene, so the camera and the sun differ slightly from today's.

`GAPS.md` lists every gap found, filed or not, and how each could be filled.

| Figure | Issue |
| --- | --- |
| `atmosphere-horizon.png` | [luma.gl#4230](https://github.com/visgl/luma.gl/issues/4230), flat band at the horizon and a dark sky at default exposure |
| `haze-exposure.png` | [luma.gl#4231](https://github.com/visgl/luma.gl/issues/4231), sky modules return display color |
| `clouds.png` | [luma.gl#4232](https://github.com/visgl/luma.gl/issues/4232), clouds cannot stop at scene depth and render grey |
| `haze-webgpu.png` | [deck.gl-community#1166](https://github.com/visgl/deck.gl-community/issues/1166), `FogExtension` has no WebGPU path |
| `upstream-2026-12-09.png` | The cloud and late sun views before and after luma.gl#4260, #4261 and #4262, with the scene unchanged |
| `haze-toward-sun.png` | [luma.gl#4266](https://github.com/visgl/luma.gl/issues/4266), `atmosphere_getColor` turns distant surfaces white toward the sun |

`haze-toward-sun.png` came from these two stills, rendered against the upstream master commits of
2026-12-09 (deck.gl `13118ff`, luma.gl `70f240d`, loaders.gl `9809b8e`) checked out under
`upstream/verify-1209/`:

```sh
V=$PWD/upstream/verify-1209
export QA_DECK_ROOT=$V/deck.gl QA_LUMA_ROOT=$V/luma.gl QA_LOADERS_ROOT=$V/loaders.gl
npm run scene:stills -- --views=high module-sun="look=sky,sun,haze&bearing=sun" veil-sun="look=sky,sun,haze&bearing=sun&hazeModel=veil"
npm run scene:figures -- haze-toward-sun
```
