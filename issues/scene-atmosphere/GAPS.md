# Outdoor scene: gaps in the vis.gl stack for v10

This lists what stands between a deck.gl scene and a believable outdoor look when the look is
built from vis.gl parts, and how each gap could be filled. The scene is `scene.html`: Google
Photorealistic 3D Tiles under a sky, with haze and clouds. The look is in `src/scene/look.ts`.
The gaps about shadows and reflections were seen with a glTF model in the scene, which this page
does not have yet.

Sources read: deck.gl `ec398c7` (10.0.0-alpha.3), luma.gl `67dc397` (10.0.0), deck.gl-community
`7778f21` (10.0.0-alpha.4), math.gl `103abe9`. The page itself runs the commits in `versions.json`. Paths below are relative to each repository.

## Filed upstream on 2026-12-06

| Gap | Issue |
| --- | --- |
| 1. Haze has no WebGPU path | visgl/deck.gl-community#1166 |
| 3. Sky wrong at the horizon | visgl/luma.gl#4230 |
| 4. No shared exposure | visgl/luma.gl#4231 |
| 6. Clouds at far depth | visgl/luma.gl#4232 |

The three luma.gl issues are linked from the v10.1 tracker in a comment on visgl/luma.gl#4224.

Gap 10 was filed on 2026-12-09 as visgl/luma.gl#4266. Gaps 2, 5, 7, 8 and 9 are not filed.

## Upstream on 2026-12-09

The three luma.gl issues were closed by pull requests merged that day. `upstream-2026-12-09.png`
shows this scene before and after, with no change to the scene's own code. The gap texts below
still describe the commits in `versions.json`.

| Gap | Closed by | Change |
| --- | --- | --- |
| 3 | visgl/luma.gl#4262 | Sky samples moved toward the denser low air, and the default exposure is 3 |
| 4 | visgl/luma.gl#4261 | `atmosphere_getSkyRadiance` returns linear sky radiance, and the cloud ambient colors are settings |
| 6 | visgl/luma.gl#4260 | `clouds_getColorToDistance` stops the clouds at a surface distance |

Seen in the scene at luma.gl `70f240d`:

- **Gap 3:** the dark olive band above the horizon is gone, at midday and with a late sun. A flat
  strip below the horizon remains, tan at midday and dark brown late. It is the module's ground
  boundary, drawn where the tiles stop short of the horizon.
- **Gap 4:** nothing changes until a caller uses `atmosphere_getSkyRadiance` and its own tone map.
  This scene does not.
- **Gap 6:** sunlit cloud is white where it was grey. The scene now multiplies the sun color by
  1.5, down from 2.6, which blew the tops out. The slab is still drawn at far depth, because the scene calls
  `clouds_getColor` and has not moved to `clouds_getColorToDistance`.
- **WebGPU:** both views render with no page errors.

Gap 10 is still there at luma.gl `70f240d`, the master commit after those merges. The linear
function covers the sky only, and `atmosphere_getColor` is unchanged.

## What works today

| Part | Built from | Backend | Verdict |
| --- | --- | --- | --- |
| Sun position and color | `@math.gl/earth/sun` | both | Good as is |
| Sky | luma.gl `atmosphere` module, community `AtmosphereLayer` | both | Good overhead, wrong at the horizon |
| Haze on the ground | `atmosphere_getColor` in a layer extension | WebGL only | Best single gain |
| Clouds | luma.gl `clouds` module, community `CloudLayer` | both | Not usable yet |
| Outdoor reflections | An HDR file through `ScenegraphLayer` | both | Subtle, and unrelated to the sky drawn |

## Gaps

Ordered by how much each one limits the picture.

### 1. Haze has no WebGPU path

- **Seen:** haze is the largest gain, and it only runs on WebGL. The WebGPU scene has a sky and no
  aerial perspective, so the ground stays crisp to the horizon.
- **Where:** community `modules/layers/src/extensions/fog-extension/fog-extension.ts` returns no
  shaders unless `device.type === 'webgl'`, and its injections are GLSL only. The haze extension here
  copies that shape.
- **Fill:** add WGSL injections. deck.gl already supports them, with keys such as
  `wgsl:vs:DECKGL_FILTER_GL_POSITION` and `wgsl:fs:DECKGL_FILTER_COLOR` used by the clip and brushing
  extensions. The `atmosphere` module already ships WGSL. A varying for the position in meters has to
  be added to the WGSL vertex output, which is the part to prototype first.
- **Lands in:** deck.gl-community. Small.
- **Alternative:** a screen-space pass. luma.gl has `heightFogPass` and `volumetric-fog` under
  `modules/engine/src/effects/passes/screen-space/`, which rebuild position from depth. I found no
  deck.gl code that runs them, so this needs the effect plumbing first.

### 2. Fragment shaders cannot read the camera on WebGL

- **Seen:** the haze needs the camera position in the fragment stage. The extension passes it as a
  flat varying from the vertex shader instead.
- **Where:** deck.gl `modules/core/src/shaderlib/project/project.ts` registers the GLSL module as
  `vs` only. The WGSL `source` is shared by both stages, so WebGPU does not have this limit.
- **Fill:** expose the project uniform block to GLSL fragment shaders, or publish a small fragment
  module with `cameraPosition` and the meters per common unit. The second is the safer change.
- **Lands in:** deck.gl core. Small, but it touches every layer's shader, so it needs a size and
  compile-time check.

### 3. The sky is wrong at the horizon

- **Seen:** a flat tan band sits on the horizon in every still, and a late sun gives a dark band.
  The default exposure of 1 renders a dark sky. This scene uses 3.
- **Where:** luma.gl `modules/shaders/src/modules/lighting/atmosphere/atmosphere.ts`. The module
  states that it is single scattering "without multiple scattering or ozone". It takes 12 view steps
  and 4 sun steps over a 100 km shell, so a horizon ray gets 12 samples across hundreds of
  kilometers. Below the horizon it shades a constant `groundColor`, which is probably the tan band where the tiles end.
- **Fill, in order of cost:**
  1. Distribute the samples by density instead of evenly, so most of them land in the low
     atmosphere.
  2. Add an ozone absorption term and a multiple-scattering approximation. A constant ambient term
     scaled by optical depth is the cheap version. The full version is a precomputed lookup texture.
  3. Raise the default exposure, or document that 1 is for a tone-mapped pipeline.
- **Lands in:** luma.gl. Medium. Step 1 alone may be enough for a ground-level camera, and that has
  not been tried.

### 4. No shared exposure or tone mapping

- **Seen:** the sky, the clouds, the photographic tiles and a PBR model each decide their own
  brightness. The sky needed exposure 3 and the clouds needed their sun color multiplied by 2.6 to
  stop looking like a storm. Changing the time of day means retuning each one.
- **Where:** `atmosphere` and `clouds` each apply `1 - exp(-radiance * exposure)` and return display
  color. `pbr-scene.ts` has its own `exposure`. The community `AtmosphereLayer` forwards its own.
  Nothing ties them together.
- **Fill:** have the modules return linear radiance and apply one exposure and tone curve at the
  end. On WebGPU, luma.gl's `hdr-auto-exposure` pass could own that step. On WebGL, a single shared
  uniform set by a deck.gl effect would do.
- **Lands in:** luma.gl for the module change, deck.gl for the effect. Medium to large, and it
  changes how existing output looks, so it is a v10 decision and not a patch.

### 5. Sun shadows are WebGPU only, slow, and misplaced over tiles

- **Seen:** `ShadowMapEffect` throws on WebGL. On WebGPU, a scene of kilometers of tiles with one
  model drew many times slower with shadows on, and the shadow landed away from the model. No
  timing is recorded here, because it was not taken on a public scene.
- **Where:** deck.gl `modules/core/src/effects/lighting/shadow-map-effect.ts`. The only controls are
  `direction`, `quality` and `shadowColor`.
- **Not diagnosed:** why the draw is that slow and why the shadow is offset. Likely suspects are the
  cascade bounds on a scene that spans kilometers of tiles, and the light direction being given in
  common space while the sun here is east, north, up. Both need a small test scene.
- **Fill:** first a reduced reproduction with one Khronos model over a plane. Then either a control for the
  shadow distance and casters, or a single-cascade mode fitted around named layers. A WebGL path
  would need the same renderer on WebGL2, which is a larger question.
- **Lands in:** deck.gl and luma.gl. Medium, after the diagnosis.

### 6. Clouds draw only at far depth

- **Seen:** clouds are a backdrop. Nothing in the scene can pass through or behind one, and the result
  was grey and blobby even after tuning.
- **Where:** community `modules/layers/src/sky-layers/cloud-layer.ts` says the slab "remains at far
  depth and never writes the depth buffer". luma.gl's `clouds_getColor(camera, rayDirection)` takes
  no distance limit, so it cannot stop at scene geometry.
- **Fill:** give `clouds_getColor` a maximum distance and feed it the scene depth, which makes it a
  screen-space pass like the fog passes. Lighting quality is a separate task: the module needs a
  better phase function and a brighter multiple-scattering term to produce white cumulus.
- **Lands in:** luma.gl and deck.gl-community. Large. For a v10 demo, leaving clouds out is the
  better choice.

### 7. The reflections do not come from the sky

- **Seen:** a PBR model reflects an unrelated HDR photograph. With a late sun the sky turns orange
  and the reflections stay midday.
- **Where:** luma.gl has `modules/engine/src/lighting/prefiltered-environment.ts`, which prefilters an
  equirectangular texture into specular and diffuse cubemaps. Nothing renders the `atmosphere` module
  into that source texture.
- **Fill:** a helper that draws `atmosphere_getSkyColor` into a small equirectangular target and
  hands it to the prefilter, rerun when the sun moves. Gap 4 matters here, because the source should
  be linear radiance and not display color.
- **Lands in:** luma.gl engine, with a prop on `ScenegraphLayer`. Medium.

### 8. The community layers cannot be installed next to deck.gl source

- **Seen:** `@deck.gl-community/layers` 10.0.0-alpha.4 pins `@deck.gl/*` to exactly
  `10.0.0-alpha.3`. This project runs deck.gl from source, so the four sky files were copied in.
- **Fill:** a caret or prerelease range for the peer dependencies, or publishing the sky layers as
  their own small package.
- **Lands in:** deck.gl-community. Small.

### 9. Photographic tiles ignore the sun

- **Seen:** the Google tiles keep the light baked into their photographs. The ground does not darken
  toward evening and never takes a shadow from the lighting effect.
- **Where:** `Tile3DLayer` draws tiles through `ScenegraphLayer` with `_lighting: 'pbr'`, but the
  tiles are unlit materials, so lights do not apply. This is correct behavior.
- **Fill:** not a bug. A tint is the practical answer: multiply tile color by the sun's color and
  intensity in the same extension that adds haze. That is one more line in the haze injection.
- **Lands in:** the application, or the community extension as an option. Small.

### 10. The haze turns distant surfaces white toward the sun

- **Seen:** with the haze on at midday, hills and far fields toward the sun come back white, as if
  snow covered. `haze-toward-sun.png` shows it, rendered at luma.gl `70f240d`. Measured over the
  ground area of that still, the share of pixels brighter than 80 percent is:

  | Setting | luma.gl `aa7dd81`, 2026-11-30 | luma.gl `70f240d`, 2026-12-09 |
  | --- | --- | --- |
  | No haze | 1.7% | 1.7% |
  | Module's haze, exposure 3 | 22.4% | 20.9% |
  | Module's haze, exposure 1, which also renders a dark sky | 4.1% | 3.7% |
  | Module's haze, `haze` 0.3 | 10.9% | 10.2% |
  | Bounded haze, exposure 3 | 1.8% | 1.8% |

- **Where:** luma.gl `modules/shaders/src/modules/lighting/atmosphere/atmosphere.ts`.
  `atmosphere_getColor` returns `color * transmittance + (1 - exp(-radiance * exposure))`. The two
  terms are tone mapped apart and then added, so nothing bounds the sum. From 285 m up at this
  sun, a level path of 15 km toward the sun has a transmittance of 0.72, 0.64, 0.48 and the added
  term is 0.96, 0.96, 0.95 at exposure 3 with the sampling at `70f240d`. At exposure 1 it is still
  0.67, 0.67, 0.63. Away from the sun the same path adds 0.38, 0.58, 0.75. The older sampling gave
  0.97 in every channel toward the sun.
- **Fill:** treat the scattered light as a veil. For a uniform path, the light scattered in is the
  light of an endless path in that direction times the share of the surface the path hides:
  `sky = 1 - exp(-(radiance / (1 - transmittance)) * exposure)` and
  `color * transmittance + sky * (1 - transmittance)`. The result is a blend of two colors, so it
  cannot pass white. `scene.html?hazeModel=veil` runs it, from `haze_veil` in `src/scene/look.ts`.
  The ground share falls to 1.8 percent. The frame time does not rise: the median of three rounds
  at `70f240d` was 48.3 ms with the module's haze and 46.8 ms bounded.
- **Lands in:** luma.gl, in the GLSL and WGSL copies of `atmosphere_getColor`. Small. The default
  exposure is 3 since visgl/luma.gl#4262, so a caller gets this without setting anything.

## Suggested order

1. Gaps 1 and 8, because they are small and they put haze on both backends.
2. Gap 3 step 1, to see whether the horizon band goes away with better sampling alone.
3. Gap 5 diagnosis, because real shadows are the next largest gain after haze.
4. Gaps 4 and 7 together, as a v10 design question about linear output.
5. Gaps 2 and 9 when the haze extension moves upstream.
6. Gap 6 last.

## Not checked

- Whether luma.gl's screen-space passes can run inside a deck.gl effect today.
- Draw cost of the sky and haze. No timing was taken for the outdoor look.
- Any of this in `GlobeView`.
- A type check of `src/scene/`.
