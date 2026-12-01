// Image-based lighting environments built in code, so no HDR file is needed:
//
//   {"type": "sky-ground", "sky": [1, 0, 0], "ground": [0, 1, 0]}
//     One linear colour above the horizon and another below. With a correct up axis, surfaces
//     facing up take the sky colour and surfaces facing down take the ground colour.
//   {"type": "uniform", "color": [0.5, 0.5, 0.5]}
//     The same colour in every direction: neutral reflections and ambient light.
//
// Both are equirectangular images prefiltered on the GPU by luma.gl's createPrefilteredEnvironment.
// The horizon is the image's middle row; luma treats the image's vertical as +Y.

import type {Device} from '@luma.gl/core';
import {createPrefilteredEnvironment} from '@luma.gl/engine/lighting';

export type EnvironmentSpec =
  | {type: 'none'}
  | {type: 'sky-ground'; sky?: number[]; ground?: number[]; intensity?: number; rotation?: number}
  | {type: 'uniform'; color?: number[]; intensity?: number; rotation?: number};

const WIDTH = 256;
const HEIGHT = 128;

/** The environment as a deck.gl `_imageBasedLightingEnvironment` value, or undefined for none. */
export function createEnvironment(device: Device, spec: EnvironmentSpec | undefined) {
  if (!spec || spec.type === 'none') return undefined;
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
    const environment = createPrefilteredEnvironment(device, {source, size: 64, sampleCount: 256});
    return {...environment.textures, intensity: spec.intensity ?? 1, rotation: spec.rotation ?? 0};
  } finally {
    source.destroy();
  }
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
