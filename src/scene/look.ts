// An outdoor look built from vis.gl parts: @math.gl/earth/sun for the sun, luma.gl's `atmosphere`
// and `clouds` shader modules, and deck.gl-community's AtmosphereLayer and CloudLayer. The two
// layers and their helpers are copied into this folder, because the published package asks for a
// published deck.gl and this project runs deck.gl from source.
// Every part is a switch, read from `&look=sky,sun,haze,clouds` or `&look=all`.

import {LayerExtension} from '@deck.gl/core';
import {atmosphere} from '@luma.gl/shaders';
import {getSkyDirection, getSunLight, getSunPosition} from '@math.gl/earth/sun';
import {AtmosphereLayer} from './atmosphere-layer';
import {CloudLayer} from './cloud-layer';

export type SceneLook = {
  sky: boolean;
  /** Accepted in `look=`, and unused here: the sun always comes from the scene time. */
  sun: boolean;
  haze: boolean;
  clouds: boolean;
  /** Hours added to the scene's time for the sun, to try other times of day. */
  sunHourOffset: number;
  /** Aerosol multiplier for the sky and the haze. 1 is a clear day. */
  hazeAmount: number;
  /** Cloud cover from 0 to 1. */
  cloudCover: number;
  /** Exposure of the sky and the haze. The module's default is 1. */
  skyExposure: number;
  /** Exposure for the haze over surfaces. It defaults to `skyExposure`. */
  hazeExposure: number;
  /**
   * How the haze is put over a surface. `module` is luma.gl's `atmosphere_getColor`. `veil` bounds
   * the scattered light by how much of the surface the path hides (see `hazePlugin`). `single`
   * adds the scattered light to the surface in linear light and tone maps the sum once.
   */
  hazeModel: 'module' | 'veil' | 'single';
  /**
   * `named` gives the sky layers a blend operation, so luma.gl's WebGL device applies their
   * factors. `factors` leaves it out, as deck.gl-community's layers do (visgl/luma.gl#4267).
   */
  blend: 'named' | 'factors';
};

export const DEFAULT_LOOK: SceneLook = {sky: false, sun: false, haze: false, clouds: false, sunHourOffset: 0, hazeAmount: 1, cloudCover: 0.35, skyExposure: 3, hazeExposure: 3, hazeModel: 'module', blend: 'named'};

export function parseLook(params: URLSearchParams): SceneLook {
  const parts = new Set((params.get('look') ?? '').split(',').filter(Boolean));
  const on = (name: string) => parts.has('all') || parts.has(name);
  const number = (name: string, fallback: number) => (params.has(name) && Number.isFinite(Number(params.get(name))) ? Number(params.get(name)) : fallback);
  return {
    sky: on('sky'),
    sun: on('sun'),
    haze: on('haze'),
    clouds: on('clouds'),
    sunHourOffset: number('sunHour', 0),
    hazeAmount: number('haze', DEFAULT_LOOK.hazeAmount),
    cloudCover: number('cover', DEFAULT_LOOK.cloudCover),
    skyExposure: number('skyExposure', DEFAULT_LOOK.skyExposure),
    hazeExposure: number('hazeExposure', number('skyExposure', DEFAULT_LOOK.skyExposure)),
    hazeModel: params.get('hazeModel') === 'veil' ? 'veil' : params.get('hazeModel') === 'single' ? 'single' : 'module',
    blend: params.get('blend') === 'factors' ? 'factors' : 'named'
  };
}

export type Sun = {
  /** Unit vector toward the sun in east, north, up. */
  toSun: [number, number, number];
  /** Elevation above the horizon in radians. */
  altitude: number;
  /** Direct light, 0 to 255, softened toward white. */
  color: [number, number, number];
};

/** The sun over a place at a time, plus `hourOffset` hours. */
export function sunFor(iso: string, latitude: number, longitude: number, hourOffset: number): Sun {
  const timestamp = Date.parse(iso) + hourOffset * 3_600_000;
  const position = getSunPosition(timestamp, latitude, longitude);
  const light = getSunLight(position.altitude);
  const soften = (c: number) => Math.round(255 * (0.55 + 0.45 * c));
  return {
    toSun: getSkyDirection(position.altitude, position.azimuth),
    altitude: position.altitude,
    color: [soften(light.color[0]), soften(light.color[1]), soften(light.color[2])]
  };
}

export function atmosphereProps(sun: Sun, look: SceneLook) {
  return {enabled: 1, sunDirection: sun.toSun, sunIntensity: 20, haze: look.hazeAmount, rayleigh: 1, planetRadius: 6371000, exposure: look.skyExposure, groundColor: [0.18, 0.17, 0.14]};
}

export function skyLayers(sun: Sun, look: SceneLook, origin: {longitude: number; latitude: number}, timeS: number): unknown[] {
  const coordinateOrigin = [origin.longitude, origin.latitude, 0];
  const layers: unknown[] = [];
  const nameBlendOperation = look.blend === 'named';
  if (look.sky) layers.push(new (AtmosphereLayer as any)({id: 'sky-atmosphere', coordinateOrigin, nameBlendOperation, ...atmosphereProps(sun, look)}));
  if (look.clouds) {
    layers.push(
      new (CloudLayer as any)({
        id: 'sky-clouds',
        coordinateOrigin,
        nameBlendOperation,
        cover: look.cloudCover,
        altitude: 1600,
        thickness: 900,
        scale: 2600,
        density: 0.0022,
        time: timeS,
        velocity: [9, 3],
        sunDirection: sun.toSun,
        // The module returns display color. 1.5 keeps sunlit tops white and leaves shading in them.
        sunColor: sun.color.map(c => (c / 255) * 1.5)
      })
    );
  }
  return layers;
}

/**
 * `atmosphere_getColor` adds the scattered light on top of the surface color with nothing to bound
 * the sum. Toward the sun the module's forward scattering is about 390 times stronger than away
 * from it, so surfaces a few kilometers away come back white. `haze_veil` treats the scattered
 * light as a veil instead: it hides the share of the surface that the path's transmittance says it
 * hides, and shows the sky of an endless path in that direction in its place. The result is a
 * blend of two colors, so it cannot pass white.
 */
const HAZE_VEIL = `
vec3 haze_veil(vec3 surface, vec3 position, vec3 camera) {
  vec3 toSurface = position - camera;
  float distanceM = length(toSurface);
  if (distanceM < 0.001 || atmosphere.enabled < 0.5) return surface;
  AtmosphereSample path = atmosphere_getScattering(camera, toSurface / distanceM, distanceM);
  vec3 veil = vec3(1.0) - path.transmittance;
  // Light scattered along a uniform path is the endless path's light times the veil.
  vec3 endless = path.radiance / max(veil, vec3(1e-6));
  vec3 sky = vec3(1.0) - exp(-endless * atmosphere.exposure);
  return surface * path.transmittance + sky * veil;
}`;

/**
 * One tone map after the sum. With the module's curve `1 - exp(-x * exposure)`, the surface color
 * goes back to linear light, the path attenuates it and adds its scattered light, and the curve is
 * applied once. In closed form that is `1 - (1 - surface)^transmittance * exp(-radiance * exposure)`.
 * A surface far away ends at the sky color of that direction.
 */
const HAZE_SINGLE = `
vec3 haze_single(vec3 surface, vec3 position, vec3 camera) {
  vec3 toSurface = position - camera;
  float distanceM = length(toSurface);
  if (distanceM < 0.001 || atmosphere.enabled < 0.5) return surface;
  AtmosphereSample path = atmosphere_getScattering(camera, toSurface / distanceM, distanceM);
  vec3 dark = pow(clamp(vec3(1.0) - surface, 0.0, 1.0), path.transmittance);
  return vec3(1.0) - dark * exp(-path.radiance * atmosphere.exposure);
}`;

const HAZE_DECLARATIONS: Record<SceneLook['hazeModel'], string> = {module: '', veil: HAZE_VEIL, single: HAZE_SINGLE};
const HAZE_CALLS: Record<SceneLook['hazeModel'], string> = {
  module: 'color = atmosphere_getColor(color, hazePosition, hazeCamera);',
  veil: 'color.rgb = haze_veil(color.rgb, hazePosition, hazeCamera);',
  single: 'color.rgb = haze_single(color.rgb, hazePosition, hazeCamera);'
};

const hazePlugin = (model: SceneLook['hazeModel']) => ({
  name: 'atmosphere-haze',
  module: atmosphere,
  injections: [
    {stage: 'vertex', target: '#decl', glsl: 'out vec3 hazePosition;\nflat out vec3 hazeCamera;'},
    {
      stage: 'vertex',
      target: 'DECKGL_FILTER_GL_POSITION',
      // Common space to meters. The fragment shader has no project uniforms, so the camera rides along.
      glsl: `
  vec3 hazeUnits = max(project_size(vec3(1.0)), vec3(1e-12));
  hazePosition = geometry.position.xyz / hazeUnits;
  hazeCamera = project.cameraPosition / hazeUnits;
`
    },
    {stage: 'fragment', target: '#decl', glsl: `in vec3 hazePosition;\nflat in vec3 hazeCamera;${HAZE_DECLARATIONS[model]}`},
    {
      stage: 'fragment',
      target: 'DECKGL_FILTER_COLOR',
      order: 50,
      glsl: `
#ifdef MODULE_PICKING
  if (picking.isActive < 0.5)
#endif
  ${HAZE_CALLS[model]}
`
    }
  ]
});

/**
 * Aerial perspective from the same atmosphere as the sky: distant ground fades and takes the
 * sky's color. WebGL only, like deck.gl-community's FogExtension, which it is modeled on.
 */
export class HazeExtension extends LayerExtension {
  static extensionName = 'HazeExtension';
  static defaultProps = {hazeAtmosphere: {type: 'object', value: null}};

  constructor(model: SceneLook['hazeModel'] = 'module') {
    super({model});
  }

  // deck.gl calls this with the layer as `this` and the extension as the argument.
  getShaders(this: any, extension: HazeExtension) {
    return this.context.device.type === 'webgl' ? {plugins: [hazePlugin(extension.opts.model)]} : {};
  }

  draw(this: any) {
    if (this.context.device.type !== 'webgl' || !this.props.hazeAtmosphere) return;
    this.setShaderModuleProps({atmosphere: this.props.hazeAtmosphere});
  }
}

