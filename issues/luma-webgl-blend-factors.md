# webgl: blend factors are ignored unless a blend operation is also set

## Summary

On WebGL, `setDeviceParameters` applies `blendColorSrcFactor`, `blendColorDstFactor`, `blendAlphaSrcFactor` and `blendAlphaDstFactor` only when `blendColorOperation` or `blendAlphaOperation` is also set. A model that sets `blend: true` and the four factors gets blending turned on with whatever blend function the context already had. On WebGPU the same parameters work, because the operation defaults to `'add'`.

The sky layers in deck.gl-community set exactly these parameters. Their shaders write premultiplied color and ask for `'one'` and `'one-minus-src-alpha'`. Under deck.gl the context's blend function is `SRC_ALPHA, ONE_MINUS_SRC_ALPHA`, so on WebGL the cloud color is multiplied by alpha a second time. Every soft cloud edge turns dark gray, and thin cloud darkens the sky behind it. This is likely part of why the clouds looked gray in #4232.

## Reproduction

- Scene: Google Photorealistic 3D Tiles with deck.gl-community's `AtmosphereLayer` and `CloudLayer`, in [gltf-rendering-qa](https://github.com/chrisgervang/gltf-rendering-qa) as `scene.html`. The two layers are copies of the deck.gl-community ones. With `&blend=factors` they set the same blend parameters as the originals. Without it the scene names a blend operation as a workaround.
- Commits: luma.gl `70f240d` and loaders.gl `9809b8e`, master of 2026-12-09. deck.gl is visgl/deck.gl#11455 at `e765b2d`. deck.gl master replaces a model's parameters before each WebGL draw (visgl/deck.gl#11452), which hides this fault behind that one: there the model's factors never reach luma.gl at all.
- Commands, in that project:

```sh
V=$PWD/upstream/verify-1209
export QA_DECK_ROOT=$PWD/upstream/qa/deck-pr-11455 QA_LUMA_ROOT=$V/luma.gl QA_LOADERS_ROOT=$V/loaders.gl
npm run scene:stills -- --views=low blend-before="look=sky,sun,haze,clouds&blend=factors"
QA_LUMA_ROOT=$PWD/upstream/qa/luma-webgl-blend-factors npm run scene:stills -- --views=low blend-after="look=sky,sun,haze,clouds&blend=factors"
QA_LUMA_ROOT=$V/luma.gl npm run scene:stills -- --views=low blend-webgpu="backend=webgpu&look=sky,sun,clouds"
```

## Actual and expected

![Clouds on WebGL before the fix, on WebGL after it, and on WebGPU](luma-webgl-blend-factors-check/clouds-before-after.png)

The figure has three labeled panels. Actual is WebGL on master: the underside and edges of each cloud are dark gray. Expected is WebGL with the change below. Reference is WebGPU on master. Expected and Reference agree.

## Cause

`setDeviceParameters` in `modules/core/src/webgl/adapter/converters/device-parameters.ts`:

```ts
if (parameters.blendColorOperation || parameters.blendAlphaOperation) {
  ...
  gl.blendEquationSeparate(colorEquation, alphaEquation);
  ...
  gl.blendFuncSeparate(colorSrcFactor, colorDstFactor, alphaSrcFactor, alphaDstFactor);
}
```

The factors are read only inside this branch. Nothing warns when they are set and dropped.

## Proposed fix

[`patches/luma.gl/luma-webgl-blend-factors.patch`](../patches/luma.gl/luma-webgl-blend-factors.patch), +10 −1. The branch is entered when any of the two operations or the four factors is set. The operations still default to `'add'` and unset factors still default to `'one'` and `'zero'`, as they do today inside the branch.

A caller can work around it by naming `blendColorOperation: 'add'` and `blendAlphaOperation: 'add'` next to the factors.

## Not checked

- A model drawn by luma.gl alone, with no deck.gl. From the code, it would keep the context default of `ONE, ZERO` and not blend at all.
- The other deck.gl-community layers that set blend factors: `GlobeCloudLayer`, `SkyBodyLayer`, `StarfieldLayer`, `RainLayer` and `WindParticleLayer`.
