// The test page: draws one glTF model with deck.gl's ScenegraphLayer, configured entirely by a
// case file (cases/<id>.json) and the URL:
//
//   /?case=<id>&backend=webgl|webgpu&variant=before|after[&interactive]
//
// The library code (master or a fix branch) is chosen by the Vite server serving the page
// (scripts/serve.mjs, scripts/qa.mjs); `variant` must match the server's, so a mislabelled
// capture fails instead of being saved under the wrong name.
//
// For scripts it exposes window.qa: {state: 'loading' | 'ready' | 'error', error, info, errors,
// capture()}. `ready` means the model is loaded, its scenegraph and textures created, the first
// draw done and a few more frames drawn. capture() redraws synchronously and returns the canvas,
// composited over the background colour, as a PNG data URL.

import {consoleMessages} from './console-hook';
import {AmbientLight, Deck, DirectionalLight, LightingEffect, MapView, OrbitView} from '@deck.gl/core';
import {ScenegraphLayer} from '@deck.gl/mesh-layers';
import {webgpuAdapter} from '@luma.gl/core/webgpu';
import {ModelNode} from '@luma.gl/engine';
import {load} from '@loaders.gl/core';
import {GLTFLoader} from '@loaders.gl/scene/gltf';
import dracoWrapperUrl from 'qa-loaders-root/modules/scene/src/draco/libs/draco_wasm_wrapper_gltf.js?url';
import dracoWasmUrl from 'qa-loaders-root/modules/scene/src/draco/libs/draco_decoder_gltf.wasm?url';
import {createEnvironment, type EnvironmentSpec} from './environment';

declare const __QA_BUILD__: {variant: string | null; case: string | null; checkouts?: unknown};

type Light = {color?: number[]; intensity?: number; direction?: number[]};
type CaseFile = {
  id: string;
  title: string;
  repo: string;
  model: string;
  backends: string[];
  size?: [number, number];
  background?: string;
  camera:
    | {view: 'orbit'; target?: number[]; rotationOrbit?: number; rotationX?: number; zoom: number; orbitAxis?: 'Y' | 'Z'; fovy?: number}
    | {view: 'map'; longitude: number; latitude: number; zoom: number; pitch?: number; bearing?: number; fovy?: number};
  placement?: {position?: number[]; orientation?: number[]; scale?: number[]; translation?: number[]; sizeScale?: number};
  lighting?: {ambient?: Light; directional?: Light[]};
  environment?: EnvironmentSpec;
  layer?: Record<string, unknown>;
  deviceProps?: Record<string, Record<string, unknown>>;
  loadOptions?: Record<string, unknown>;
  settleFrames?: number;
};

const SETTLE_FRAMES = 8;
const DEFAULT_LIGHTING = {
  ambient: {color: [255, 255, 255], intensity: 1},
  directional: [{color: [255, 255, 255], intensity: 2, direction: [1, -1, -1]}]
};
const MODELS_URL = '/models/glTF-Sample-Assets/Models/';

const params = new URLSearchParams(location.search);
const caseId = params.get('case');
const backend = params.get('backend') === 'webgpu' ? 'webgpu' : 'webgl';
const variant = params.get('variant') ?? __QA_BUILD__.variant ?? 'before';
const interactive = params.has('interactive');

const caseFiles = import.meta.glob<CaseFile>('../cases/*.json', {eager: true, import: 'default'});
const cases = Object.fromEntries(Object.values(caseFiles).map(c => [c.id, c]));

const statusEl = document.getElementById('status')!;
const sceneEl = document.getElementById('scene') as HTMLDivElement;

const qa = {
  state: 'loading' as 'loading' | 'ready' | 'error',
  error: null as string | null,
  /** Non-fatal errors and warnings seen while drawing (console, WebGPU validation). */
  errors: consoleMessages,
  case: caseId,
  backend,
  variant,
  build: __QA_BUILD__,
  info: {} as Record<string, unknown>,
  capture: (): string => {
    throw new Error('not ready');
  }
};
(window as unknown as {qa: typeof qa}).qa = qa;

function setStatus(extra = '') {
  const build = __QA_BUILD__.variant ? `server: ${__QA_BUILD__.variant}` : 'server: master roots';
  statusEl.textContent = `${caseId ?? '(no case)'}  backend=${backend}  variant=${variant}  ${build}  state=${qa.state}${qa.error ? `\n${qa.error}` : ''}${extra ? `\n${extra}` : ''}`;
}

function fail(error: unknown) {
  if (qa.state === 'error') return;
  qa.state = 'error';
  qa.error = error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error);
  setStatus();
}

window.addEventListener('error', event => fail(event.error ?? event.message));
window.addEventListener('unhandledrejection', event => fail(event.reason));

function showIndex() {
  const index = document.getElementById('index')!;
  for (const c of Object.values(cases)) {
    for (const b of c.backends) {
      for (const v of ['before', 'after']) {
        const a = document.createElement('a');
        a.href = `?case=${c.id}&backend=${b}&variant=${v}`;
        a.textContent = `${c.id} / ${b} / ${v}: ${c.title}`;
        index.append(a);
      }
    }
  }
}

function viewFor(c: CaseFile) {
  const camera = c.camera;
  if (camera.view === 'map') {
    return {
      view: new MapView({id: 'main', fovy: camera.fovy, controller: interactive} as never),
      viewState: {longitude: camera.longitude, latitude: camera.latitude, zoom: camera.zoom, pitch: camera.pitch ?? 0, bearing: camera.bearing ?? 0}
    };
  }
  return {
    view: new OrbitView({id: 'main', orbitAxis: camera.orbitAxis ?? 'Y', fovy: camera.fovy ?? 50, controller: interactive} as never),
    viewState: {target: camera.target ?? [0, 0, 0], rotationOrbit: camera.rotationOrbit ?? 0, rotationX: camera.rotationX ?? 0, zoom: camera.zoom}
  };
}

function lightingEffect(c: CaseFile) {
  const {ambient, directional = []} = {...DEFAULT_LIGHTING, ...c.lighting};
  const lights: Record<string, unknown> = {};
  if (ambient) lights.ambient = new AmbientLight({color: ambient.color ?? [255, 255, 255], intensity: ambient.intensity ?? 1} as never);
  directional.forEach((light, i) => {
    lights[`directional${i}`] = new DirectionalLight({
      color: light.color ?? [255, 255, 255],
      intensity: light.intensity ?? 1,
      direction: light.direction ?? [0, 0, -1]
    } as never);
  });
  return new LightingEffect(lights as never);
}

/** Diagnostics of the luma.gl scenegraph: how many models sit under a mirrored node, their front faces. */
function describeScenegraph(scene: {traverse: (cb: (node: unknown, ctx: {worldMatrix: {determinant(): number}}) => void) => void}) {
  const models = {total: 0, mirrored: 0, frontFace: {} as Record<string, number>, cullMode: {} as Record<string, number>};
  scene.traverse((node, {worldMatrix}) => {
    if (!(node instanceof ModelNode)) return;
    const parameters = (node.model as unknown as {parameters: {frontFace?: string; cullMode?: string}}).parameters ?? {};
    models.total++;
    if (worldMatrix.determinant() < 0) models.mirrored++;
    const frontFace = parameters.frontFace ?? '(default)';
    const cullMode = parameters.cullMode ?? '(default)';
    models.frontFace[frontFace] = (models.frontFace[frontFace] ?? 0) + 1;
    models.cullMode[cullMode] = (models.cullMode[cullMode] ?? 0) + 1;
  });
  return models;
}

async function run(c: CaseFile) {
  if (__QA_BUILD__.variant && __QA_BUILD__.variant !== variant) {
    throw new Error(`this server runs the "${__QA_BUILD__.variant}" libraries, the URL asks for "${variant}"`);
  }
  if (__QA_BUILD__.case && __QA_BUILD__.case !== c.id) {
    throw new Error(`this server runs the libraries for case "${__QA_BUILD__.case}", the URL asks for "${c.id}"`);
  }
  const [width, height] = c.size ?? [800, 600];
  const background = c.background ?? '#d9d9d9';
  Object.assign(sceneEl.style, {width: `${width}px`, height: `${height}px`, background});

  const loadOptions = {
    core: {worker: false},
    modules: {'draco_wasm_wrapper_gltf.js': dracoWrapperUrl, 'draco_decoder_gltf.wasm': dracoWasmUrl},
    ...c.loadOptions
  };
  const gltf = load(MODELS_URL + c.model, GLTFLoader, loadOptions as never);
  const {view, viewState} = viewFor(c);
  let firstDraw = false;
  let scenegraphRoot: Parameters<typeof describeScenegraph>[0] | null = null;

  const deck: Deck = new Deck({
    parent: sceneEl,
    width,
    height,
    useDevicePixels: 1,
    deviceProps: {
      type: backend,
      adapters: backend === 'webgpu' ? [webgpuAdapter] : [],
      ...c.deviceProps?.[backend]
    },
    views: [view],
    initialViewState: viewState,
    controller: interactive,
    layers: [],
    effects: [lightingEffect(c)],
    onDeviceInitialized: device => {
      qa.info.device = {type: device.type, info: device.info};
      const handle = (device as unknown as {handle?: EventTarget}).handle;
      if (device.type === 'webgpu' && handle?.addEventListener) {
        handle.addEventListener('uncapturederror', (event: Event) => {
          qa.errors.push(`webgpu: ${(event as unknown as {error: {message: string}}).error.message}`.slice(0, 2000));
        });
      }
      void start(device);
    },
    onViewStateChange: ({viewState: next}) => {
      if (interactive) setStatus(`viewState: ${JSON.stringify(roundAll(next))}`);
      return next;
    },
    onError: (error: Error) => fail(error)
  } as never);

  async function start(device: Parameters<typeof createEnvironment>[0]) {
    const environment = createEnvironment(device, c.environment);
    const scenegraph = await gltf;
    const layer = new ScenegraphLayer({
      id: 'model',
      data: [{}],
      scenegraph,
      getPosition: c.placement?.position ?? [0, 0, 0],
      getOrientation: c.placement?.orientation ?? [0, 0, 0],
      getScale: c.placement?.scale ?? [1, 1, 1],
      getTranslation: c.placement?.translation ?? [0, 0, 0],
      sizeScale: c.placement?.sizeScale ?? 1,
      _lighting: 'pbr',
      _imageBasedLightingEnvironment: environment,
      getScene: (scenegraphs: {scenes: Parameters<typeof describeScenegraph>[0][]; modelBounds?: unknown; extensionSupport?: Map<string, unknown>}) => {
        const scene = scenegraphs.scenes[0];
        scenegraphRoot = scene;
        qa.info.modelBounds = scenegraphs.modelBounds;
        qa.info.extensionSupport = scenegraphs.extensionSupport ? Object.fromEntries(scenegraphs.extensionSupport) : undefined;
        qa.info.modelsAtCreation = describeScenegraph(scene);
        return scene;
      },
      onFirstDraw: () => {
        firstDraw = true;
      },
      ...c.layer
    } as never);
    deck.setProps({layers: [layer]});

    // Wait for the first draw, then draw a few more frames so every pipeline and texture is in use.
    await new Promise<void>((resolve, reject) => {
      let settled = 0;
      const started = performance.now();
      const tick = () => {
        if (qa.state === 'error') return reject(new Error(qa.error ?? 'error'));
        if (performance.now() - started > 60_000) return reject(new Error('no first draw within 60 s'));
        if (firstDraw) {
          deck.redraw('qa-settle');
          settled++;
        }
        if (settled >= (c.settleFrames ?? SETTLE_FRAMES)) return resolve();
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });

    const canvas = sceneEl.querySelector('canvas')!;
    qa.info.canvas = {width: canvas.width, height: canvas.height, devicePixelRatio: window.devicePixelRatio};
    if (scenegraphRoot) qa.info.modelsAfterDraw = describeScenegraph(scenegraphRoot);
    qa.capture = () => {
      // WebGPU discards the canvas texture when the task ends: redraw and read in the same task.
      deck.redraw('qa-capture');
      const out = document.createElement('canvas');
      [out.width, out.height] = [canvas.width, canvas.height];
      const ctx = out.getContext('2d')!;
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, out.width, out.height);
      ctx.drawImage(canvas, 0, 0);
      return out.toDataURL('image/png');
    };
    if (qa.state !== 'error') {
      qa.state = 'ready';
      setStatus(interactive ? 'interactive: drag to move the camera; the view state shows here' : '');
    }
  }
}

function roundAll(value: unknown): unknown {
  if (typeof value === 'number') return Math.round(value * 1e4) / 1e4;
  if (Array.isArray(value)) return value.map(roundAll);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => ['target', 'zoom', 'rotationOrbit', 'rotationX', 'longitude', 'latitude', 'pitch', 'bearing'].includes(key))
        .map(([key, v]) => [key, roundAll(v)])
    );
  }
  return value;
}

setStatus();
if (!caseId) {
  statusEl.textContent = 'Pick a case:';
  showIndex();
} else if (!cases[caseId]) {
  fail(new Error(`no case "${caseId}" in cases/`));
  showIndex();
} else {
  run(cases[caseId]).catch(fail);
}
