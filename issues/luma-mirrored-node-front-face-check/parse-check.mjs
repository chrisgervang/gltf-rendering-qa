// Node check of parseGLTF's model sharing and front faces, through Vite SSR with the project's aliases.
//   QA_LUMA_ROOT=$PWD/upstream/qa/luma-mirrored-node-front-face node issues/luma-mirrored-node-front-face-check/parse-check.mjs
// A one-triangle mesh is drawn from several nodes: unmirrored, mirrored by scale, mirrored twice
// (a matrix with a negative determinant above a negative scale), and a second mesh drawn only
// under a mirrored matrix, with luma's NullDevice ('null', the WebGL-like path; reporting 'webgpu'
// trips its GLSL-only shader assembler).
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createServer} from 'vite';

const server = await createServer({
  configFile: resolve(dirname(fileURLToPath(import.meta.url)), '../../vite.config.mjs'),
  server: {middlewareMode: true, hmr: false, ws: false},
  appType: 'custom',
  logLevel: 'error'
});
try {
  const {NullDevice} = await server.ssrLoadModule('@luma.gl/core/test-utils');
  const {createScenegraphsFromGLTF, postProcessGLTF} = await server.ssrLoadModule('@luma.gl/engine/gltf');
  const {ModelNode} = await server.ssrLoadModule('@luma.gl/engine');

  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const json = {
    asset: {version: '2.0'},
    scene: 0,
    scenes: [{nodes: [0, 1, 2, 4]}],
    nodes: [
      {name: 'plain', mesh: 0},
      {name: 'scaled', mesh: 0, scale: [-1, 1, 1]},
      {name: 'mirror-matrix', matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1], children: [3]},
      {name: 'twice', mesh: 0, scale: [1, 1, -1]},
      {name: 'only-mirrored', mesh: 1, matrix: [-2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 5, 0, 0, 1]}
    ],
    meshes: [
      {name: 'triangle', primitives: [{attributes: {POSITION: 0}}]},
      {name: 'triangle-2', primitives: [{attributes: {POSITION: 0}}]}
    ],
    accessors: [{bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0]}],
    bufferViews: [{buffer: 0, byteOffset: 0, byteLength: positions.byteLength}],
    buffers: [{byteLength: positions.byteLength}]
  };
  const gltfWithBuffers = () => ({json: structuredClone(json), buffers: [{arrayBuffer: positions.buffer, byteOffset: 0, byteLength: positions.byteLength}]});

  for (const type of ['null']) {
    const device = new NullDevice({});
    if (type === 'webgpu') Object.defineProperty(device, 'type', {value: 'webgpu'});
    const gltf = postProcessGLTF(gltfWithBuffers());
    const scenegraphs = createScenegraphsFromGLTF(device, gltf, {lights: false});
    const rows = [];
    const ids = new Map();
    scenegraphs.scenes[0].traverse((node, {worldMatrix}) => {
      if (!(node instanceof ModelNode)) return;
      if (!ids.has(node.model)) ids.set(node.model, ids.size + 1);
      rows.push({model: ids.get(node.model), det: Math.sign(worldMatrix.determinant()), frontFace: node.model.parameters.frontFace ?? '(default)'});
    });
    const wrong = rows.filter(r => (r.det < 0) !== (r.frontFace === 'cw'));
    console.log(`device ${type}: ${rows.length} draws, ${ids.size} models; ` + rows.map(r => `#${r.model} det ${r.det} ${r.frontFace}`).join(', ') + `; front face wrong for ${wrong.length}`);
    scenegraphs.destroy();
  }
} finally {
  await server.close();
}
