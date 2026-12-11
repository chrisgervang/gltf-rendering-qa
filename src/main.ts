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
import {AmbientLight, Deck, DirectionalLight, FirstPersonView, LightingEffect, MapView, OrbitView, OrthographicView, ShadowMapEffect, _GlobeView as GlobeView} from '@deck.gl/core';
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
type Placement = {position?: number[]; orientation?: number[]; scale?: number[]; translation?: number[]; sizeScale?: number};
/** Pipeline parameters an application sets on the models of one glTF mesh or material. */
type ModelParameterRule = {mesh?: string; material?: string; parameters: Record<string, unknown>};
/** pbrMaterial props (uniforms) an application sets on one glTF material, or on every material without `material`. */
type MaterialPropsRule = {material?: string; props: Record<string, unknown>};
/** Another ScenegraphLayer drawn after the main one: the case's model (or `model`) again, optionally with its own environment. */
type ExtraLayer = {model?: string; placement?: Placement; layer?: Record<string, unknown>; modelParameters?: ModelParameterRule[]; environment?: EnvironmentSpec};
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
    | {view: 'map'; longitude: number; latitude: number; zoom: number; pitch?: number; bearing?: number; fovy?: number}
    /** The other deck.gl views: `viewProps` go to the view's constructor and `viewState` is passed as is. */
    | {view: 'globe' | 'first-person' | 'orthographic'; viewState: Record<string, unknown>; viewProps?: Record<string, unknown>};
  placement?: Placement;
  lighting?: {ambient?: Light; directional?: Light[]};
  /** ScenegraphLayer's _lighting prop. 'flat' is the layer's default; the cases use 'pbr' unless they say otherwise. */
  scenegraphLighting?: 'flat' | 'pbr';
  environment?: EnvironmentSpec;
  layer?: Record<string, unknown>;
  modelParameters?: ModelParameterRule[];
  materialProps?: MaterialPropsRule[];
  extraLayers?: ExtraLayer[];
  shadowMap?: {direction: number[]; quality?: string; shadowColor?: number[]};
  deviceProps?: Record<string, Record<string, unknown>>;
  loadOptions?: Record<string, unknown>;
  settleFrames?: number;
  /** Applied once the scene has settled, followed by settleFrames more frames before capture. `pick` calls deck.pickObjectAsync at a canvas point. */
  changeAfterSettle?: {materialProps?: MaterialPropsRule[]; lighting?: {ambient?: Light; directional?: Light[]}; pick?: {x: number; y: number; radius?: number; unproject3D?: boolean}};
  /** Keeps every Nth settle frame in window.qa.frames, counted over every settle, for animations. */
  recordFrames?: number;
  /** For window.qa.measure(): frames timed after `warmup` untimed ones. `rounds` and `profile` are the runner's. */
  measure?: {frames?: number; warmup?: number; rounds?: number; profile?: boolean};
  /** Added to the view state before each forced redraw after the first draw (settle and measure frames), for a moving camera. */
  cameraStep?: Record<string, number>;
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
  /** With the case's recordFrames: the kept settle frames, as PNG data URLs. */
  frames: [] as string[],
  capture: (): string => {
    throw new Error('not ready');
  },
  measure: (_options?: {frames?: number; warmup?: number}): Promise<FrameTimes> => {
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
  if (camera.view === 'globe' || camera.view === 'first-person' || camera.view === 'orthographic') {
    const View = {globe: GlobeView, 'first-person': FirstPersonView, orthographic: OrthographicView}[camera.view];
    return {view: new View({id: 'main', controller: interactive, ...camera.viewProps} as never), viewState: camera.viewState};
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

/** ShadowMapEffect (WebGPU only; deck.gl throws on WebGL) for a case's `shadowMap`. */
function shadowMapEffects(c: CaseFile) {
  if (!c.shadowMap) return [];
  if (backend !== 'webgpu') {
    qa.info.shadowMap = 'not added: ShadowMapEffect requires WebGPU';
    return [];
  }
  return [new ShadowMapEffect({direction: c.shadowMap.direction, quality: c.shadowMap.quality, shadowColor: c.shadowMap.shadowColor} as never)];
}

type Scene = {id: string; children?: unknown[]; traverse: (cb: (node: unknown, ctx: {worldMatrix: {determinant(): number}}) => void) => void};
type LumaModel = {id: string; material?: {id: string} | null; parameters?: Record<string, unknown>; setParameters(parameters: Record<string, unknown>): void};

/** Pipeline parameters counted in the diagnostics. */
const DIAGNOSTIC_PARAMETERS = ['frontFace', 'cullMode', 'depthWriteEnabled', 'depthCompare', 'depthBias', 'depthBiasSlopeScale', 'blend'];

/**
 * Each model once, with whether its first node is mirrored (a model can be drawn from several
 * nodes) and its glTF mesh name: luma.gl puts each primitive's ModelNode in a GroupNode named after
 * the mesh, and ScenegraphLayer names every model after the layer.
 */
function forEachModel(scene: Scene, callback: (model: LumaModel, mirrored: boolean, mesh: string | undefined) => void) {
  const meshOf = new Map<unknown, string>();
  const walk = (group: {id: string; children?: unknown[]}) => {
    for (const child of group.children ?? []) {
      if (child instanceof ModelNode) meshOf.set(child, group.id);
      else if ((child as {children?: unknown[]}).children) walk(child as {id: string; children?: unknown[]});
    }
  };
  walk(scene);
  const seen = new Set<unknown>();
  scene.traverse((node, {worldMatrix}) => {
    if (!(node instanceof ModelNode) || seen.has(node.model)) return;
    seen.add(node.model);
    callback(node.model as unknown as LumaModel, worldMatrix.determinant() < 0, meshOf.get(node));
  });
}

/** `mesh` is a glTF mesh name, `material` a glTF material name; a rule with both needs both, a rule with neither names every model. */
function ruleMatches(rule: ModelParameterRule, model: LumaModel, mesh: string | undefined) {
  if (rule.mesh !== undefined && mesh !== rule.mesh) return false;
  return rule.material === undefined || model.material?.id === rule.material;
}

/** Sets each rule's parameters over what luma.gl gave the matching models, as an application would, before the layer draws them. */
function applyModelParameterRules(scene: Scene, rules: ModelParameterRule[]) {
  forEachModel(scene, (model, _mirrored, mesh) => {
    const parameters = Object.assign({}, ...rules.filter(rule => ruleMatches(rule, model, mesh)).map(rule => rule.parameters));
    if (Object.keys(parameters).length) model.setParameters({...model.parameters, ...parameters});
  });
}

/**
 * Sets each rule's props on the pbrMaterial module of the matching luma.gl materials (glTF
 * materials are shared by their primitives), as an application would, before the layer draws
 * them. Returns what was set, per material, for the diagnostics.
 */
function applyMaterialProps(scene: Scene, rules: MaterialPropsRule[]) {
  const applied = new Map<unknown, {material: string; props: Record<string, unknown>}>();
  forEachModel(scene, model => {
    const material = model.material as {id: string; setProps(props: Record<string, unknown>): void} | null | undefined;
    if (!material || applied.has(material)) return;
    const props = Object.assign({}, ...rules.filter(rule => rule.material === undefined || rule.material === material.id).map(rule => rule.props));
    if (!Object.keys(props).length) return;
    material.setProps({pbrMaterial: props});
    applied.set(material, {material: material.id, props});
  });
  return [...applied.values()];
}

/**
 * Diagnostics of the luma.gl scenegraph: how many models sit under a mirrored node, and for each
 * pipeline parameter in DIAGNOSTIC_PARAMETERS how many models have each value. `matched` lists the
 * models the case's modelParameters rules name, with those parameters.
 */
function describeScenegraph(scene: Scene, rules: ModelParameterRule[] = []) {
  const counts: Record<string, Record<string, number>> = Object.fromEntries(DIAGNOSTIC_PARAMETERS.map(key => [key, {}]));
  const models = {total: 0, mirrored: 0, ...counts, matched: [] as Record<string, unknown>[]};
  forEachModel(scene, (model, mirrored, mesh) => {
    const parameters = model.parameters ?? {};
    models.total++;
    if (mirrored) models.mirrored++;
    for (const key of DIAGNOSTIC_PARAMETERS) {
      const value = parameters[key] === undefined ? '(default)' : String(parameters[key]);
      counts[key][value] = (counts[key][value] ?? 0) + 1;
    }
    if (rules.some(rule => ruleMatches(rule, model, mesh))) {
      const own = Object.fromEntries(DIAGNOSTIC_PARAMETERS.map(key => [key, parameters[key] ?? '(default)']));
      models.matched.push({mesh, material: model.material?.id, ...own});
    }
  });
  if (!rules.length) delete (models as Partial<typeof models>).matched;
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
    ...c.loadOptions,
    // &premultiplyAlpha=none decodes images with straight alpha, as glTF stores them.
    ...(params.get('premultiplyAlpha') ? {imagebitmap: {premultiplyAlpha: params.get('premultiplyAlpha')}} : {})
  };
  const gltf = load(MODELS_URL + c.model, GLTFLoader, loadOptions as never);
  const {view, viewState} = viewFor(c);
  /** The view state drawn now, and how many cameraStep steps led to it. */
  const camera = {viewState: viewState as Record<string, unknown>, steps: 0};
  /** cameraStep: moves the camera one step before a forced redraw. Steps depend only on the frame count, so every variant draws the same view states. */
  const stepCamera = () => {
    if (!c.cameraStep) return;
    const next = {...camera.viewState};
    for (const [key, delta] of Object.entries(c.cameraStep)) next[key] = ((next[key] as number) ?? 0) + delta;
    camera.viewState = next;
    camera.steps++;
    deck.setProps({initialViewState: next} as never);
    // Apply the new viewports to the layers, as Deck._onRenderFrame does before it redraws.
    // Otherwise the next animation frame would redraw once more on its own.
    (deck as unknown as {layerManager: {updateLayers(): void} | null}).layerManager?.updateLayers();
  };
  /** Layers (main, then extraLayers) whose first draw has not happened yet. */
  const awaitingFirstDraw = new Set<string>();
  const scenegraphRoots = new Map<string, Scene>();
  /** The lighting effect first; changeAfterSettle replaces it. */
  const effects: unknown[] = [lightingEffect(c), ...shadowMapEffects(c)];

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
    effects,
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
    // The main layer records its diagnostics in qa.info; each extra layer in qa.info.extraLayers[i].
    const makeLayer = (id: string, graph: unknown, placement: Placement | undefined, props: Record<string, unknown> | undefined, rules: ModelParameterRule[], record: Record<string, unknown>) => {
      awaitingFirstDraw.add(id);
      return new ScenegraphLayer({
        id,
        data: [{}],
        scenegraph: graph,
        getPosition: placement?.position ?? [0, 0, 0],
        getOrientation: placement?.orientation ?? [0, 0, 0],
        getScale: placement?.scale ?? [1, 1, 1],
        getTranslation: placement?.translation ?? [0, 0, 0],
        sizeScale: placement?.sizeScale ?? 1,
        // &lighting=flat or &lighting=pbr overrides the case.
        _lighting: params.get('lighting') ?? c.scenegraphLighting ?? 'pbr',
        _imageBasedLightingEnvironment: environment,
        getScene: (scenegraphs: {scenes: Scene[]; modelBounds?: unknown; extensionSupport?: Map<string, unknown>}) => {
          const scene = scenegraphs.scenes[0];
          scenegraphRoots.set(id, scene);
          record.modelBounds = scenegraphs.modelBounds;
          record.extensionSupport = scenegraphs.extensionSupport ? Object.fromEntries(scenegraphs.extensionSupport) : undefined;
          record.modelsAtCreation = describeScenegraph(scene, rules);
          if (rules.length) {
            applyModelParameterRules(scene, rules);
            record.modelsWithCaseParameters = describeScenegraph(scene, rules);
          }
          if (c.materialProps?.length) record.materialsWithCaseProps = applyMaterialProps(scene, c.materialProps);
          return scene;
        },
        onFirstDraw: () => {
          awaitingFirstDraw.delete(id);
        },
        ...props
      } as never);
    };
    const layers = [makeLayer('model', scenegraph, c.placement, c.layer, c.modelParameters ?? [], qa.info)];
    const extraRecords: Record<string, unknown>[] = [];
    for (const [i, extra] of (c.extraLayers ?? []).entries()) {
      const graph = extra.model && extra.model !== c.model ? await load(MODELS_URL + extra.model, GLTFLoader, loadOptions as never) : scenegraph;
      extraRecords.push({model: extra.model ?? c.model, ...(extra.environment ? {environment: extra.environment} : {})});
      const ownEnvironment = extra.environment ? {_imageBasedLightingEnvironment: createEnvironment(device, extra.environment)} : {};
      layers.push(makeLayer(`extra-${i}`, graph, {...c.placement, ...extra.placement}, {...c.layer, ...extra.layer, ...ownEnvironment}, extra.modelParameters ?? [], extraRecords[i]));
    }
    if (extraRecords.length) qa.info.extraLayers = extraRecords;
    deck.setProps({layers});

    /** The canvas over the background, as a PNG data URL. WebGPU discards the canvas texture when the task ends, so call it in the task that drew. */
    const snapshot = () => {
      const canvas = sceneEl.querySelector('canvas')!;
      const out = document.createElement('canvas');
      [out.width, out.height] = [canvas.width, canvas.height];
      const ctx = out.getContext('2d')!;
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, out.width, out.height);
      ctx.drawImage(canvas, 0, 0);
      return out.toDataURL('image/png');
    };
    /** Settle frames drawn so far, over every settle; recordFrames keeps every Nth. */
    let settleFramesDrawn = 0;

    // Wait for the first draw, then draw a few more frames so every pipeline and texture is in use.
    const settle = () =>
      new Promise<void>((resolve, reject) => {
        let settled = 0;
        const started = performance.now();
        const tick = () => {
          if (qa.state === 'error') return reject(new Error(qa.error ?? 'error'));
          if (performance.now() - started > 60_000) return reject(new Error('no first draw within 60 s'));
          if (!awaitingFirstDraw.size) {
            stepCamera();
            deck.redraw('qa-settle');
            if (c.recordFrames && settleFramesDrawn % c.recordFrames === 0) qa.frames.push(snapshot());
            settleFramesDrawn++;
            settled++;
          }
          if (settled >= (c.settleFrames ?? SETTLE_FRAMES)) return resolve();
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
    await settle();

    // changeAfterSettle: values an application changes on a scene that has already drawn.
    const change = c.changeAfterSettle;
    if (change) {
      const record: Record<string, unknown> = {afterSettleFrames: settleFramesDrawn};
      if (change.materialProps?.length) {
        record.materialProps = [...scenegraphRoots.values()].map(root => applyMaterialProps(root, change.materialProps!));
      }
      if (change.lighting) {
        effects[0] = lightingEffect({...c, lighting: change.lighting});
        deck.setProps({effects: [...effects]});
        record.lighting = change.lighting;
      }
      if (change.pick) {
        const {x, y, radius = 0, unproject3D = false} = change.pick;
        const picked = await deck.pickObjectAsync({x, y, radius, unproject3D});
        record.pick = {...change.pick, layer: picked?.layer?.id ?? null, coordinate: picked?.coordinate ? roundAll(picked.coordinate) : null};
      }
      qa.info.changedAfterSettle = record;
      await settle();
    }

    const canvas = sceneEl.querySelector('canvas')!;
    qa.info.canvas = {width: canvas.width, height: canvas.height, devicePixelRatio: window.devicePixelRatio};
    if (c.cameraStep) qa.info.cameraAtCapture = {steps: camera.steps, viewState: roundAll(camera.viewState)};
    const mainRoot = scenegraphRoots.get('model');
    if (mainRoot) qa.info.modelsAfterDraw = describeScenegraph(mainRoot, c.modelParameters);
    extraRecords.forEach((record, i) => {
      const root = scenegraphRoots.get(`extra-${i}`);
      if (root) record.modelsAfterDraw = describeScenegraph(root, c.extraLayers![i].modelParameters);
    });
    if (c.recordFrames) qa.info.recordedFrames = {every: c.recordFrames, settleFrames: settleFramesDrawn, kept: qa.frames.length};
    qa.capture = () => {
      deck.redraw('qa-capture');
      return snapshot();
    };
    qa.measure = options => measureFrames(deck, device, scenegraphRoots, {...c.measure, ...options}, c.cameraStep ? stepCamera : undefined);
    if (qa.state !== 'error') {
      qa.state = 'ready';
      setStatus(interactive ? 'interactive: drag to move the camera; the view state shows here' : '');
    }
  }
}

/** Main-thread milliseconds per forced redraw, from window.qa.measure(). */
type FrameTimes = {
  frames: number;
  warmup: number;
  /** ModelNode visits in one traversal of every layer's scene: the draws ScenegraphLayer issues per frame. */
  drawsPerFrame: number;
  ms: {median: number; p25: number; p75: number; min: number; max: number; mean: number};
  /** Redraws deck.gl did on its own during the measurement (expected 0). */
  otherRedraws: number;
  /** With cameraStep: the camera steps taken during the measurement, one before each frame. */
  cameraSteps?: number;
  samples: number[];
};

/**
 * Times `frames` forced redraws after `warmup` untimed ones. Each frame waits until the GPU has
 * finished the previous one (a fence on WebGL, onSubmittedWorkDone on WebGPU), starts in a new
 * task, and times deck.redraw() alone, so the figure is the main-thread cost of one frame and does
 * not depend on requestAnimationFrame or on GPU back-pressure. `beforeFrame` (the cameraStep) runs
 * in the same task just before the timer starts.
 */
async function measureFrames(
  deck: Deck,
  device: {type: string},
  roots: Map<string, Scene>,
  {frames = 60, warmup = 10}: {frames?: number; warmup?: number},
  beforeFrame?: () => void
): Promise<FrameTimes> {
  let drawsPerFrame = 0;
  for (const root of roots.values()) root.traverse(node => void (node instanceof ModelNode && drawsPerFrame++));
  // Counts every draw deck.gl does while measuring, to report any it did on its own.
  const internals = deck as unknown as {_drawLayers: (...args: unknown[]) => unknown};
  const drawLayers = internals._drawLayers;
  let drawn = 0;
  internals._drawLayers = function (this: unknown, ...args: unknown[]) {
    drawn++;
    return drawLayers.apply(this, args);
  };
  const nextTask = () => new Promise<void>(resolve => setTimeout(resolve, 0));
  const gpuIdle = async () => {
    if (device.type === 'webgpu') {
      await (device as unknown as {handle: GPUDevice}).handle.queue.onSubmittedWorkDone();
      return;
    }
    const gl = (device as unknown as {gl: WebGL2RenderingContext}).gl;
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)!;
    gl.flush();
    // A fence's status only changes between tasks.
    while (gl.clientWaitSync(sync, 0, 0) === gl.TIMEOUT_EXPIRED) await new Promise(resolve => setTimeout(resolve, 1));
    gl.deleteSync(sync);
  };
  const samples: number[] = [];
  for (let i = 0; i < warmup + frames; i++) {
    await gpuIdle();
    await nextTask();
    beforeFrame?.();
    const t0 = performance.now();
    deck.redraw('qa-measure');
    const t1 = performance.now();
    if (i >= warmup) samples.push(t1 - t0);
  }
  await gpuIdle();
  internals._drawLayers = drawLayers;
  const otherRedraws = drawn - (warmup + frames);
  const sorted = [...samples].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))];
  const round = (x: number) => Math.round(x * 1000) / 1000;
  return {
    frames,
    warmup,
    drawsPerFrame,
    ms: {
      median: round(at(0.5)),
      p25: round(at(0.25)),
      p75: round(at(0.75)),
      min: round(sorted[0]),
      max: round(sorted[sorted.length - 1]),
      mean: round(samples.reduce((a, b) => a + b, 0) / samples.length)
    },
    otherRedraws,
    ...(beforeFrame ? {cameraSteps: warmup + frames} : {}),
    samples: samples.map(round)
  };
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
