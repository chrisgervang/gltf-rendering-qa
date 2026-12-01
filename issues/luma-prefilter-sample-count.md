# lighting: diffuse environment light is blotchy when the environment has small bright lights

## Summary

`createPrefilteredEnvironment` integrates the diffuse irradiance cubemap with a fixed set of
importance samples per texel read from the full-resolution source, so an environment whose light
comes from a few small, very bright spots gives an irradiance map that is speckled texel by texel. A
rough white dielectric then looks like glossy black plastic with scattered highlights at the default
64 samples, and stays visibly mottled at the maximum of 1024.

## Reproduction

- Model: Khronos glTF-Sample-Assets `MetalRoughSpheresNoTextures` (`glTF-Binary`), every material
  set to a rough white dielectric through `pbrMaterial` props (`baseColorFactor` 0.8,
  `metallicRoughnessValues` [0, 1]); scaled ×1000, front view.
- Light: image-based lighting only (ambient intensity 0, no directional lights). The environment is
  a 256×128 equirectangular float image built in this project: background radiance 0.03 and four
  discs of radius 2° and radiance 150. It is prefiltered with luma.gl's
  `createPrefilteredEnvironment(device, {source, size: 64, sampleCount})`.
- Two copies of the model side by side: left `sampleCount` 64 (luma.gl's default), right 1024 (its
  maximum). `scaleIBLAmbient` [1, 0] keeps only the diffuse environment term; a second case keeps
  only the specular term ([0, 1]); a third spreads the same four lights over 20° discs with the same
  power (radiance 1.515).
- Backends: WebGL2 and WebGPU.
- Command, in this project: `npm run qa -- --case luma-prefilter-sample-count --case
  luma-prefilter-sample-count-specular --case luma-prefilter-sample-count-large-lights`.

## Actual

- [Diffuse term, small lights, WebGL](../results/luma-prefilter-sample-count/webgl-before.png)
  ([WebGPU](../results/luma-prefilter-sample-count/webgpu-before.png)): at 64 samples (left) every
  sphere is near black with a scatter of small saturated spots, the same pattern on every sphere; at
  1024 (right) the spheres are grey with a lumpy, mottled pattern.
- [Specular term, small lights, WebGL](../results/luma-prefilter-sample-count-specular/webgl-before.png):
  smooth on both sides (dark, as expected for a rough dielectric), so the blotches come from the
  diffuse term.

## Expected

[The same power in 20° discs, diffuse term, WebGL](../results/luma-prefilter-sample-count-large-lights/webgl-before.png)
([WebGPU](../results/luma-prefilter-sample-count-large-lights/webgpu-before.png)): diffuse irradiance
barely depends on the size of a light, so the spheres should look like this, smoothly shaded grey.
At 1024 samples (right) they do; at 64 (left) a faint mottling remains.

RMSE between the small-light and the large-light renders, each half against the same half (same
sample count, same geometry), computed by hand with `magick compare -metric RMSE` on 500×560 crops
of the `before` images:

| Samples | WebGL | WebGPU |
| --- | --- | --- |
| 64 (left half) | 0.149 | 0.150 |
| 1024 (right half) | 0.033 | 0.034 |

## Cause

`modules/engine/src/lighting/prefiltered-environment.ts`, `PrefilteredEnvironmentGenerator.prepare`:
`sampleCount` defaults to 64 and is clamped to 1024; the diffuse cubemap is 16×16 per face
(`irradianceSize`). The shader
(`modules/shaders/src/modules/lighting/prefiltered-environment/prefiltered-environment.ts`,
`integrateEnvironmentDirection` in mode 1) draws `sampleCount` cosine-weighted directions from a
Hammersley sequence in each texel's tangent frame and reads the source with
`texture(pbrEnvironmentSource, uv)` at its base level. Each texel's estimate is the mean of those
point samples. A 2° disc covers about 0.004 sr; with 64 cosine-weighted samples a texel facing it
hits it with probability of a few percent, so most texels miss every light (dark) and a few hit one
(a sample of radiance 150 adds about 2.3 to the mean, which saturates). Neighbouring texels rotate
the same pattern differently, so hits and misses alternate texel by texel. 1024 samples leave about
one expected hit per light per texel, still a visible spread.

## Proposed fix

Options, from small to better:

- Raise the default `sampleCount` for the diffuse pass (and allow more than 1024). Cheap, but the
  noise falls only with the square root of the count.
- Filtered importance sampling: give the source a mip chain and read each sample at the level whose
  texel solid angle matches the sample's share of the hemisphere (pdf and sample count). Small bright
  lights are then averaged before they are sampled, and 64 samples become enough. This is the
  standard technique for prefiltering both the diffuse and the specular maps.
- Integrate the diffuse term from a reduced source (a box-downsampled copy of the equirectangular
  image, or spherical harmonics), since a cosine lobe is wide.

An application can work around it today by passing its own `sampleCount` (this project uses 256 by
default) or by prefiltering the diffuse map from a downsampled copy of its HDR and the specular map
from the full one.

## Environment

- luma.gl master `aa7dd814892f9bd2f1128e128e12defa290cb064`, deck.gl master
  `52a139b494f200326dc125b179d5fc006ea8dd2c`, loaders.gl master
  `e21cb590f5deaa4d64d31e767f659aa09ba8e3b4`, run from source; glTF-Sample-Assets
  `e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea`.
- Chrome 158.0.8127.37 (headless) on macOS, Apple M1 Max: WebGL2 on ANGLE's Metal backend, WebGPU
  on the Metal adapter.
