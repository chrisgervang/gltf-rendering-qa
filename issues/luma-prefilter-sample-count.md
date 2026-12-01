# lighting: diffuse environment light is blotchy when the environment has small bright lights

## Summary

`createPrefilteredEnvironment` integrates the diffuse irradiance cubemap with a fixed set of
importance samples per texel, read from the full-resolution source. An environment whose light
comes from a few small, very bright spots therefore gives an irradiance map that is speckled texel
by texel. At the default 64 samples, a rough white dielectric then looks like glossy black plastic
with scattered highlights. At the maximum of 1024 samples it stays visibly mottled.

## Reproduction

- Model: Khronos glTF-Sample-Assets `MetalRoughSpheresNoTextures`, `glTF-Binary`. The case sets
  every material to a rough white dielectric through `pbrMaterial` props, with `baseColorFactor`
  0.8 and `metallicRoughnessValues` [0, 1]. The model is scaled ×1000 and seen from the front.
- Light: image-based lighting only, with ambient intensity 0 and no directional lights. The
  environment is a 256×128 equirectangular float image that this project builds. It has background
  radiance 0.03 and four discs of radius 2° and radiance 150. luma.gl's
  `createPrefilteredEnvironment(device, {source, size: 64, sampleCount})` prefilters it.
- Two copies of the model stand side by side. The left copy uses `sampleCount` 64, luma.gl's
  default, and the right copy uses 1024, its maximum. `scaleIBLAmbient` [1, 0] keeps only the
  diffuse environment term. A second case keeps only the specular term, with [0, 1]. A third case
  spreads the same four lights over 20° discs with the same power, at radiance 1.515.
- Backends: WebGL2 and WebGPU.
- Command, in this project: `npm run qa -- --case luma-prefilter-sample-count --case
  luma-prefilter-sample-count-specular --case luma-prefilter-sample-count-large-lights`.

## Actual

- Diffuse term, small lights, on [WebGL](../results/luma-prefilter-sample-count/webgl-before.png)
  and [WebGPU](../results/luma-prefilter-sample-count/webgpu-before.png). At 64 samples, on the
  left, every sphere is near black with a scatter of small saturated spots. The pattern is the same
  on every sphere. At 1024 samples, on the right, the spheres are gray with a lumpy, mottled
  pattern.
- Specular term, small lights, on
  [WebGL](../results/luma-prefilter-sample-count-specular/webgl-before.png). Both sides are smooth
  and dark, as expected for a rough dielectric, so the blotches come from the diffuse term.

## Expected

Diffuse irradiance barely depends on the size of a light. The spheres should therefore look like
the renders with the same power in 20° discs, which show the diffuse term on
[WebGL](../results/luma-prefilter-sample-count-large-lights/webgl-before.png) and
[WebGPU](../results/luma-prefilter-sample-count-large-lights/webgpu-before.png) as smoothly shaded
gray spheres. At 1024 samples, on the right, they do. At 64 samples, on the left, a faint mottling
remains.

RMSE is the normalized root-mean-square error between two images. The table gives the RMSE between
the small-light and the large-light renders. Each half is compared with the same half, at the same
sample count and with the same geometry. The RMSE was computed by hand with
`magick compare -metric RMSE` on 500×560 crops of the `before` images:

| Samples | WebGL | WebGPU |
| --- | --- | --- |
| 64 (left half) | 0.149 | 0.150 |
| 1024 (right half) | 0.033 | 0.034 |

## Cause

In `PrefilteredEnvironmentGenerator.prepare` in
`modules/engine/src/lighting/prefiltered-environment.ts`, `sampleCount` defaults to 64 and is
clamped to 1024. The diffuse cubemap is 16×16 per face, set by `irradianceSize`. The shader is
`integrateEnvironmentDirection` in mode 1, in
`modules/shaders/src/modules/lighting/prefiltered-environment/prefiltered-environment.ts`. It draws
`sampleCount` cosine-weighted directions from a Hammersley sequence in each texel's tangent frame.
It reads the source at its base level with `texture(pbrEnvironmentSource, uv)`. Each texel's
estimate is the mean of those point samples.

A 2° disc covers about 0.004 sr. With 64 cosine-weighted samples, a texel facing the disc hits it
with a probability of a few percent. Most texels therefore miss every light and stay dark, and a
few hit one. A sample of radiance 150 adds about 2.3 to the mean, which saturates. Neighboring
texels rotate the same pattern differently, so hits and misses alternate texel by texel. 1024
samples give each texel about one expected hit per light, which still leaves a visible spread.

## Proposed fix

The options, from small to better, are these:

- Raise the default `sampleCount` for the diffuse pass, and allow more than 1024. This is cheap,
  but the noise falls only with the square root of the count.
- Use filtered importance sampling. Give the source a mip chain, and read each sample at the level
  whose texel solid angle matches the sample's share of the hemisphere. That share follows from the
  pdf and the sample count. Small bright lights are then averaged before they are sampled, and 64
  samples become enough. This is the standard technique for prefiltering both the diffuse and the
  specular maps.
- Integrate the diffuse term from a reduced source, since a cosine lobe is wide. The reduced source
  can be a box-downsampled copy of the equirectangular image, or spherical harmonics.

An application can work around it today by passing its own `sampleCount`, as this project does
with 256 by default. It can also prefilter the diffuse map from a downsampled copy of its HDR and
the specular map from the full one.

## Environment

- luma.gl master `aa7dd814892f9bd2f1128e128e12defa290cb064`, deck.gl master
  `52a139b494f200326dc125b179d5fc006ea8dd2c` and loaders.gl master
  `e21cb590f5deaa4d64d31e767f659aa09ba8e3b4` run from source, with glTF-Sample-Assets
  `e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea`.
- Headless Chrome 158.0.8127.37 runs on macOS and an Apple M1 Max. WebGL2 runs on ANGLE's Metal
  backend, and WebGPU on the Metal adapter.
