# Outdoor scene figures

Annotated figures for sky, haze and cloud issues found while building an outdoor scene with
deck.gl 10. Each shows the sky layers over Google Photorealistic 3D Tiles. There is no runnable
case for these in this repository yet.

| Figure | Issue |
| --- | --- |
| `atmosphere-horizon.png` | [luma.gl#4230](https://github.com/visgl/luma.gl/issues/4230), flat band at the horizon and a dark sky at default exposure |
| `haze-exposure.png` | [luma.gl#4231](https://github.com/visgl/luma.gl/issues/4231), sky modules return display color |
| `clouds.png` | [luma.gl#4232](https://github.com/visgl/luma.gl/issues/4232), clouds cannot stop at scene depth and render grey |
| `haze-webgpu.png` | [deck.gl-community#1166](https://github.com/visgl/deck.gl-community/issues/1166), `FogExtension` has no WebGPU path |
