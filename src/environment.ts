// Image-based lighting environments built in code, so no HDR file is needed:
//
//   {"type": "sky-ground", "sky": [1, 0, 0], "ground": [0, 1, 0]}
//     One linear colour above the horizon and another below. With a correct up axis, surfaces
//     facing up take the sky colour and surfaces facing down take the ground colour.
//   {"type": "uniform", "color": [0.5, 0.5, 0.5]}
//     The same colour in every direction: neutral reflections and ambient light.
//   {"type": "lights", "background": [0.02, 0.02, 0.02], "lights": [{"direction": [0, 1, 0], "radius": 2, "color": [300, 300, 300]}]}
//     A dim background with small, very bright discs (radius in degrees, linear radiance), like
//     the lamps of a studio HDR. Directions are in the environment's frame: +Y is up.
//
// All are equirectangular images prefiltered on the GPU by luma.gl's createPrefilteredEnvironment,
// with `sampleCount` importance samples per texel (default 256; luma.gl's own default is 64) and a
// specular cubemap of `size` pixels (default 64). The horizon is the image's middle row; luma treats
// the image's vertical as +Y.

import type {Device} from '@luma.gl/core';
import {createPrefilteredEnvironment} from '@luma.gl/engine/lighting';

type Common = {intensity?: number; rotation?: number; sampleCount?: number; size?: number};
type SmallLight = {direction: number[]; radius?: number; color: number[]};

export type EnvironmentSpec =
  | {type: 'none'}
  | ({type: 'sky-ground'; sky?: number[]; ground?: number[]} & Common)
  | ({type: 'uniform'; color?: number[]} & Common)
  | ({type: 'lights'; background?: number[]; lights?: SmallLight[]} & Common);

const WIDTH = 256;
const HEIGHT = 128;
const SAMPLE_COUNT = 256;

/** The environment as a deck.gl `_imageBasedLightingEnvironment` value, or undefined for none. */
export function createEnvironment(device: Device, spec: EnvironmentSpec | undefined) {
  if (!spec || spec.type === 'none') return undefined;
  const data = spec.type === 'lights' ? lightsImage(spec) : bandsImage(spec);
  // The prefilter samples the source with a linear filter. On WebGPU rgba32float is filterable only
  // with the float32-filterable feature; rgba16float always is.
  const float32 = device.isTextureFormatFilterable('rgba32float');
  const source = device.createTexture({
    id: `qa-environment-${spec.type}`,
    width: WIDTH,
    height: HEIGHT,
    format: float32 ? 'rgba32float' : 'rgba16float',
    data: float32 ? data : toHalfFloats(data),
    sampler: {minFilter: 'linear', magFilter: 'linear', addressModeU: 'repeat', addressModeV: 'clamp-to-edge'}
  } as never);
  try {
    const environment = createPrefilteredEnvironment(device, {source, size: spec.size ?? 64, sampleCount: spec.sampleCount ?? SAMPLE_COUNT});
    return {...environment.textures, intensity: spec.intensity ?? 1, rotation: spec.rotation ?? 0};
  } finally {
    source.destroy();
  }
}

/** sky-ground and uniform: one colour per row. */
function bandsImage(spec: Extract<EnvironmentSpec, {type: 'sky-ground' | 'uniform'}>): Float32Array {
  const data = new Float32Array(WIDTH * HEIGHT * 4);
  for (let y = 0; y < HEIGHT; y++) {
    const color =
      spec.type === 'sky-ground'
        ? y < HEIGHT / 2
          ? (spec.sky ?? [1, 0, 0])
          : (spec.ground ?? [0, 1, 0])
        : (spec.color ?? [0.5, 0.5, 0.5]);
    for (let x = 0; x < WIDTH; x++) data.set([color[0], color[1], color[2], 1], (y * WIDTH + x) * 4);
  }
  return data;
}

/**
 * lights: each texel's direction uses the mapping luma.gl's prefilter samples with
 * (u = atan(z, x) / 2pi + 0.5, v = acos(y) / pi); a texel within a light's radius takes its colour.
 */
function lightsImage(spec: Extract<EnvironmentSpec, {type: 'lights'}>): Float32Array {
  const data = new Float32Array(WIDTH * HEIGHT * 4);
  const background = spec.background ?? [0.02, 0.02, 0.02];
  const lights = (spec.lights ?? []).map(light => {
    const [x, y, z] = light.direction;
    const length = Math.hypot(x, y, z) || 1;
    return {direction: [x / length, y / length, z / length], cosRadius: Math.cos(((light.radius ?? 2) * Math.PI) / 180), color: light.color};
  });
  for (let row = 0; row < HEIGHT; row++) {
    const theta = ((row + 0.5) / HEIGHT) * Math.PI;
    for (let column = 0; column < WIDTH; column++) {
      const phi = ((column + 0.5) / WIDTH - 0.5) * 2 * Math.PI;
      const direction = [Math.sin(theta) * Math.cos(phi), Math.cos(theta), Math.sin(theta) * Math.sin(phi)];
      const color = [...background];
      for (const light of lights) {
        const cos = direction[0] * light.direction[0] + direction[1] * light.direction[1] + direction[2] * light.direction[2];
        if (cos >= light.cosRadius) for (let i = 0; i < 3; i++) color[i] += light.color[i];
      }
      data.set([color[0], color[1], color[2], 1], (row * WIDTH + column) * 4);
    }
  }
  return data;
}

/** IEEE half floats (round toward zero, overflow to infinity) for an rgba16float upload. */
function toHalfFloats(data: Float32Array): Uint16Array {
  const out = new Uint16Array(data.length);
  const f32 = new Float32Array(1);
  const u32 = new Uint32Array(f32.buffer);
  for (let i = 0; i < data.length; i++) {
    f32[0] = data[i];
    const x = u32[0];
    const sign = (x >>> 16) & 0x8000;
    const exponent = ((x >>> 23) & 0xff) - 127 + 15;
    const mantissa = x & 0x7fffff;
    if (exponent <= 0) out[i] = sign;
    else if (exponent >= 31) out[i] = sign | 0x7c00;
    else out[i] = sign | (exponent << 10) | (mantissa >>> 13);
  }
  return out;
}
