// Temporary capture spec for the luma.gl PR 4156 before and after animation. It is copied into
// modules/engine/test/gltf/gltf/ for one headless run per checkout and deleted afterwards.
//
// It loads one textured quad through GLTFLoader with KHR_texture_transform excluded, so the
// transform stays on the texture info, renders it on WebGL, and writes 280 x 280 PNG frames to
// .playwright-artifacts/anim-4156/ (git-ignored):
//   static/NNN.png    the same glTF without its animation (the authored transform)
//   animated/NNN.png  the glTF with its KHR_animation_pointer rotation, at t = NNN / FPS seconds

import {parse} from '@loaders.gl/core';
import {GLTFLoader} from '@loaders.gl/scene/gltf';
import {Buffer, Texture, type Device} from '@luma.gl/core';
import {getWebGLTestDevice} from '@luma.gl/core/test-utils';
import {ModelNode} from '@luma.gl/engine';
import {createScenegraphsFromGLTF, postProcessGLTF, type GLTFScenegraphs} from '@luma.gl/engine/gltf';
import {pbrMaterial, pbrScene, skin} from '@luma.gl/shaders';
import {Matrix4} from '@math.gl/core/matrix';
import {commands} from 'vitest/browser';
import {expect, test} from 'vitest';

const OUT_DIR = '.playwright-artifacts/anim-4156';
const SIZE = 280;
const TEXTURE_SIZE = 256;
const FPS = 20;
const FRAME_COUNT = 40;

/**
 * The authored transform: a rotation of 0.5 radians about the texture center (offset
 * (-0.179, 0.301)) and a visible shift of (0.1, 0.08) on top of it.
 */
const AUTHORED = {offset: [-0.079, 0.381], rotation: 0.5};
/** Looping rotation keys. The first and last keys equal the authored rotation. */
const KEY_TIMES = [0, 1, 2];
const KEY_ROTATIONS = [AUTHORED.rotation, AUTHORED.rotation + 0.6, AUTHORED.rotation];

/** Quad in clip space with glTF UVs (V down), so the identity transform shows the image upright. */
const POSITIONS = [-0.9, -0.9, 0, 0.9, -0.9, 0, 0.9, 0.9, 0, -0.9, 0.9, 0];
const NORMALS = [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1];
const UVS = [0, 1, 1, 1, 1, 0, 0, 0];
const INDICES = [0, 1, 2, 0, 2, 3];

/** A UV grid with four corner colors and a large letter F, as a PNG data URI. */
async function makeTextureDataURI(): Promise<string> {
  const canvas = new OffscreenCanvas(TEXTURE_SIZE, TEXTURE_SIZE);
  const context = canvas.getContext('2d')!;
  const half = TEXTURE_SIZE / 2;
  const quadrants: [number, number, string][] = [
    [0, 0, '#d8433b'],
    [half, 0, '#3fa34d'],
    [0, half, '#3a66d6'],
    [half, half, '#e8b923']
  ];
  for (const [x, y, color] of quadrants) {
    context.fillStyle = color;
    context.fillRect(x, y, half, half);
  }
  context.fillStyle = 'rgba(255, 255, 255, 0.55)';
  for (let i = 0; i <= TEXTURE_SIZE; i += 32) {
    context.fillRect(i - 1, 0, 2, TEXTURE_SIZE);
    context.fillRect(0, i - 1, TEXTURE_SIZE, 2);
  }
  // The letter F, drawn with rectangles: a black outline, then white strokes.
  const strokes = [
    [84, 48, 34, 160],
    [84, 48, 100, 34],
    [84, 114, 76, 30]
  ];
  context.fillStyle = '#111111';
  for (const [x, y, w, h] of strokes) context.fillRect(x - 5, y - 5, w + 10, h + 10);
  context.fillStyle = '#ffffff';
  for (const [x, y, w, h] of strokes) context.fillRect(x, y, w, h);
  const blob = await canvas.convertToBlob({type: 'image/png'});
  return `data:image/png;base64,${toBase64(new Uint8Array(await blob.arrayBuffer()))}`;
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

/** The quad's glTF JSON, with or without the rotation animation. */
function makeGLTFJSON(imageURI: string, animated: boolean): string {
  const floatArrays = [POSITIONS, NORMALS, UVS, KEY_TIMES, KEY_ROTATIONS];
  const floats = new Float32Array(floatArrays.flat());
  const indices = new Uint16Array(INDICES);
  const bytes = new Uint8Array(floats.byteLength + indices.byteLength);
  bytes.set(new Uint8Array(floats.buffer), 0);
  bytes.set(new Uint8Array(indices.buffer), floats.byteLength);
  let byteOffset = 0;
  const bufferViews: {buffer: number; byteOffset: number; byteLength: number}[] = [];
  for (const array of floatArrays) {
    bufferViews.push({buffer: 0, byteOffset, byteLength: array.length * 4});
    byteOffset += array.length * 4;
  }
  bufferViews.push({buffer: 0, byteOffset, byteLength: indices.byteLength});
  return JSON.stringify({
    asset: {version: '2.0'},
    extensionsUsed: ['KHR_texture_transform', ...(animated ? ['KHR_animation_pointer'] : [])],
    buffers: [
      {
        byteLength: bytes.byteLength,
        uri: `data:application/octet-stream;base64,${toBase64(bytes)}`
      }
    ],
    bufferViews,
    accessors: [
      {bufferView: 0, componentType: 5126, count: 4, type: 'VEC3', min: [-0.9, -0.9, 0], max: [0.9, 0.9, 0]},
      {bufferView: 1, componentType: 5126, count: 4, type: 'VEC3'},
      {bufferView: 2, componentType: 5126, count: 4, type: 'VEC2'},
      {bufferView: 3, componentType: 5126, count: 3, type: 'SCALAR', min: [0], max: [2]},
      {bufferView: 4, componentType: 5126, count: 3, type: 'SCALAR'},
      {bufferView: 5, componentType: 5123, count: 6, type: 'SCALAR'}
    ],
    images: [{uri: imageURI}],
    // LINEAR filtering and REPEAT wrapping.
    samplers: [{magFilter: 9729, minFilter: 9729, wrapS: 10497, wrapT: 10497}],
    textures: [{source: 0, sampler: 0}],
    materials: [
      {
        emissiveFactor: [1, 1, 1],
        emissiveTexture: {index: 0, extensions: {KHR_texture_transform: AUTHORED}},
        pbrMetallicRoughness: {baseColorFactor: [0, 0, 0, 1], metallicFactor: 0, roughnessFactor: 1}
      }
    ],
    meshes: [
      {
        primitives: [
          {attributes: {POSITION: 0, NORMAL: 1, TEXCOORD_0: 2}, indices: 5, material: 0}
        ]
      }
    ],
    nodes: [{mesh: 0}],
    scenes: [{nodes: [0]}],
    scene: 0,
    ...(animated
      ? {
          animations: [
            {
              channels: [
                {
                  sampler: 0,
                  target: {
                    path: 'pointer',
                    extensions: {
                      KHR_animation_pointer: {
                        pointer: '/materials/0/emissiveTexture/extensions/KHR_texture_transform/rotation'
                      }
                    }
                  }
                }
              ],
              samplers: [{input: 3, output: 4, interpolation: 'LINEAR'}]
            }
          ]
        }
      : {})
  });
}

/** Loads the quad unbaked: GLTFLoader leaves KHR_texture_transform on the texture info. */
async function loadScene(device: Device, json: string): Promise<GLTFScenegraphs> {
  const gltf = postProcessGLTF(
    await parse(json, GLTFLoader, {gltf: {excludeExtensions: ['KHR_texture_transform']}})
  );
  expect(
    gltf.materials[0].emissiveTexture?.extensions?.['KHR_texture_transform'],
    'the loader leaves the transform to luma.gl'
  ).toEqual(AUTHORED);
  return createScenegraphsFromGLTF(device, gltf, {
    modelOptions: {
      modules: [pbrScene, pbrMaterial, skin],
      defines: {USE_SCENE_COLOR_MANAGEMENT: true}
    }
  });
}

/** Renders the scene with an identity camera and returns top-down RGBA rows. */
async function renderFrame(device: Device, scene: GLTFScenegraphs): Promise<Uint8ClampedArray> {
  const color = device.createTexture({
    width: SIZE,
    height: SIZE,
    format: 'rgba8unorm',
    usage: Texture.RENDER | Texture.COPY_SRC
  });
  const depth = device.createTexture({width: SIZE, height: SIZE, format: 'depth24plus', usage: Texture.RENDER});
  const framebuffer = device.createFramebuffer({
    width: SIZE,
    height: SIZE,
    colorAttachments: [color],
    depthStencilAttachment: depth
  });
  const layout = color.computeMemoryLayout({width: SIZE, height: SIZE});
  const readback = device.createBuffer({
    byteLength: layout.byteLength,
    usage: Buffer.COPY_DST | Buffer.MAP_READ
  });
  try {
    const pass = device.beginRenderPass({
      framebuffer,
      clearColor: [0.16, 0.16, 0.18, 1],
      clearDepth: 1
    });
    scene.scenes[0].traverse(node => {
      if (!(node instanceof ModelNode)) return;
      node.model.shaderInputs.setProps({
        lighting: {lights: [{type: 'ambient', color: [0, 0, 0], intensity: 0}], useByteColors: false},
        pbrScene: {exposure: 1, toneMapMode: 0, outputEncoding: 1},
        pbrProjection: {
          modelMatrix: new Matrix4(),
          modelViewProjectionMatrix: new Matrix4(),
          normalMatrix: new Matrix4(),
          camera: [0, 0, 3]
        }
      });
      node.model.draw(pass);
    });
    pass.end();
    device.submit();
    color.readBuffer({width: SIZE, height: SIZE}, readback);
    const pixels = await readback.readAsync(0, layout.byteLength);
    // WebGL reads rows bottom-up. Flip them so row 0 is the top of the image.
    const rgba = new Uint8ClampedArray(SIZE * SIZE * 4);
    for (let y = 0; y < SIZE; y++) {
      const source = (SIZE - 1 - y) * layout.bytesPerRow;
      rgba.set(pixels.subarray(source, source + SIZE * 4), y * SIZE * 4);
    }
    for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
    return rgba;
  } finally {
    readback.destroy();
    framebuffer.destroy();
    color.destroy();
    depth.destroy();
  }
}

async function writePNG(path: string, rgba: Uint8ClampedArray): Promise<void> {
  const canvas = new OffscreenCanvas(SIZE, SIZE);
  canvas.getContext('2d')!.putImageData(new ImageData(rgba, SIZE, SIZE), 0, 0);
  const blob = await canvas.convertToBlob({type: 'image/png'});
  await commands.writeFile(path, toBase64(new Uint8Array(await blob.arrayBuffer())), 'base64');
}

function maxDifference(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  let max = 0;
  for (let i = 0; i < a.length; i++) max = Math.max(max, Math.abs(a[i] - b[i]));
  return max;
}

test('anim-4156: capture static and animated frames', async () => {
  const device = await getWebGLTestDevice();
  expect(device).toBeTruthy();
  const imageURI = await makeTextureDataURI();
  const staticScene = await loadScene(device, makeGLTFJSON(imageURI, false));
  const animatedScene = await loadScene(device, makeGLTFJSON(imageURI, true));
  try {
    const staticFrame = await renderFrame(device, staticScene);
    const frameDifferences: number[] = [];
    for (let frame = 0; frame < FRAME_COUNT; frame++) {
      animatedScene.animator.setTime((frame * 1000) / FPS);
      const animatedFrame = await renderFrame(device, animatedScene);
      const name = String(frame).padStart(3, '0');
      await writePNG(`${OUT_DIR}/static/${name}.png`, staticFrame);
      await writePNG(`${OUT_DIR}/animated/${name}.png`, animatedFrame);
      frameDifferences.push(maxDifference(staticFrame, animatedFrame));
    }
    // eslint-disable-next-line no-console
    console.log(`anim-4156 max |animated - static| per frame: ${frameDifferences.join(' ')}`);
  } finally {
    staticScene.destroy();
    animatedScene.destroy();
  }
});
