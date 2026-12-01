// Node check of the texture coordinates loaders.gl bakes for KHR_texture_transform, through Vite SSR
// with the project's aliases (loaders.gl from the master clone unless QA_LOADERS_ROOT says otherwise):
//   node issues/luma-texture-transform-rotation-check/baked-uv-check.mjs
// Loads TextureTransformTest and TextureTransformMultiTest with GLTFLoader's default options (the
// extension is baked into new TEXCOORD sets) and, for every transformed texture, compares the baked
// coordinates with the source coordinates put through two matrices, both T * R * S:
//   spec:   u' = cos u + sin v, v' = -sin u + cos v (the extension's text and example JSON, the Khronos
//           sample viewer, three.js, and the test models' expected look)
//   sample: u' = cos u - sin v, v' = sin u + cos v (the README's GLSL sample read as GLSL; KhronosGroup/glTF#1563)
// Images are not loaded; nothing is rendered.
import {readFile} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createServer} from 'vite';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const MODELS = resolve(ROOT, 'models/glTF-Sample-Assets/Models');
const FILES = ['TextureTransformTest/glTF/TextureTransformTest.gltf', 'TextureTransformMultiTest/glTF-Binary/TextureTransformMultiTest.glb'];

/** fetch() for absolute file paths, which is all GLTFLoader asks for here. */
async function fileFetch(url) {
  const path = decodeURIComponent(String(url).replace(/^file:\/\//, ''));
  return new Response(await readFile(path), {headers: {'Content-Type': 'application/octet-stream'}});
}

/** The raw JSON of a .gltf or .glb, as authored. */
async function rawJson(path) {
  const data = await readFile(path);
  if (!path.endsWith('.glb')) return JSON.parse(data.toString('utf8'));
  const length = data.readUInt32LE(12);
  return JSON.parse(data.subarray(20, 20 + length).toString('utf8'));
}

/** [path, textureInfo] for every texture info in a material that carries KHR_texture_transform. */
function transformedTextureInfos(value, path = []) {
  if (!value || typeof value !== 'object') return [];
  const found = [];
  if (Number.isFinite(value.index) && value.extensions?.KHR_texture_transform) found.push([path, value]);
  for (const [key, nested] of Object.entries(value)) if (key !== 'extras') found.push(...transformedTextureInfos(nested, [...path, key]));
  return found;
}

/** The float VEC2 values of an accessor in loaders.gl's GLTFLoader output ({json, buffers}). */
function readVec2(gltf, accessorIndex) {
  const accessor = gltf.json.accessors[accessorIndex];
  if (accessor.componentType !== 5126 || accessor.type !== 'VEC2' || accessor.sparse) throw new Error(`accessor ${accessorIndex}: not a plain float VEC2`);
  const view = gltf.json.bufferViews[accessor.bufferView];
  const buffer = gltf.buffers[view.buffer];
  const start = (buffer.byteOffset || 0) + (view.byteOffset || 0) + (accessor.byteOffset || 0);
  const stride = view.byteStride || 8;
  const data = new DataView(buffer.arrayBuffer);
  const values = new Float32Array(accessor.count * 2);
  for (let i = 0; i < accessor.count; i++) {
    values[2 * i] = data.getFloat32(start + i * stride, true);
    values[2 * i + 1] = data.getFloat32(start + i * stride + 4, true);
  }
  return values;
}

const at = (object, path) => path.reduce((o, key) => o?.[key], object);

function transform({offset = [0, 0], rotation = 0, scale = [1, 1]}, [u, v], sign) {
  const c = Math.cos(rotation);
  const s = Math.sin(rotation);
  const su = scale[0] * u;
  const sv = scale[1] * v;
  // sign +1: spec; sign -1: the README's GLSL sample
  return [c * su + sign * s * sv + offset[0], -sign * s * su + c * sv + offset[1]];
}

const server = await createServer({
  configFile: resolve(ROOT, 'vite.config.mjs'),
  server: {middlewareMode: true, hmr: false, ws: false},
  appType: 'custom',
  logLevel: 'error'
});
try {
  const {load} = await server.ssrLoadModule('@loaders.gl/core');
  const {GLTFLoader} = await server.ssrLoadModule('@loaders.gl/scene/gltf');
  for (const file of FILES) {
    const path = resolve(MODELS, file);
    const authored = await rawJson(path);
    const gltf = await load(path, GLTFLoader, {core: {worker: false, fetch: fileFetch}, gltf: {loadImages: false}});
    console.log(`${file.split('/')[0]}`);
    const totals = {spec: 0, sample: 0, values: 0};
    authored.materials.forEach((material, materialIndex) => {
      for (const [infoPath, authoredInfo] of transformedTextureInfos(material)) {
        const extension = authoredInfo.extensions.KHR_texture_transform;
        const sourceSet = extension.texCoord ?? authoredInfo.texCoord ?? 0;
        const bakedSet = at(gltf.json.materials[materialIndex], infoPath)?.texCoord;
        const primitives = gltf.json.meshes.flatMap(mesh => mesh.primitives).filter(p => p.material === materialIndex);
        let spec = 0;
        let sample = 0;
        let count = 0;
        let example = null;
        for (const primitive of primitives) {
          const source = readVec2(gltf, primitive.attributes[`TEXCOORD_${sourceSet}`]);
          const baked = readVec2(gltf, primitive.attributes[`TEXCOORD_${bakedSet}`]);
          for (let i = 0; i < source.length; i += 2) {
            const uv = [source[i], source[i + 1]];
            const got = [baked[i], baked[i + 1]];
            const a = transform(extension, uv, 1);
            const b = transform(extension, uv, -1);
            spec = Math.max(spec, Math.abs(got[0] - a[0]), Math.abs(got[1] - a[1]));
            sample = Math.max(sample, Math.abs(got[0] - b[0]), Math.abs(got[1] - b[1]));
            count++;
            if (!example && uv[0] > 0.5 && uv[1] < 0.5) example = {uv, baked: got, spec: a, sample: b};
          }
        }
        totals.spec = Math.max(totals.spec, spec);
        totals.sample = Math.max(totals.sample, sample);
        totals.values += count;
        const fmt = pair => `(${pair.map(x => x.toFixed(4)).join(', ')})`;
        console.log(
          `  ${material.name} ${infoPath.join('.')}: rotation ${(extension.rotation ?? 0).toFixed(4)}, TEXCOORD_${sourceSet} -> TEXCOORD_${bakedSet}, ${count} vertices; ` +
            `max |baked - spec| ${spec.toExponential(2)}, max |baked - sample| ${sample.toExponential(2)}` +
            (example && extension.rotation ? `; e.g. ${fmt(example.uv)} baked ${fmt(example.baked)}, spec ${fmt(example.spec)}, sample ${fmt(example.sample)}` : '')
        );
      }
    });
    console.log(`  all: ${totals.values} vertices; max |baked - spec| ${totals.spec.toExponential(2)}, max |baked - sample| ${totals.sample.toExponential(2)}`);
  }
} finally {
  await server.close();
}
