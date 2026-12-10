// The outdoor scene: Google Photorealistic 3D Tiles under a physical sky, with haze and clouds.
// /scene.html?view=low|high&backend=webgl|webgpu&look=sky,sun,haze,clouds&sunHour=&haze=&cover=&skyExposure=
//   &hazeModel=veil bounds the haze (see look.ts). &hazeExposure= gives the haze its own exposure. &bearing=sun|away|<degrees> turns the camera.
//   &ground=plane draws a flat olive ground in place of the tiles, which needs no key.
// The tiles need a key in a git-ignored .env, VITE_GOOGLE_MAPS_API_KEY. It travels only as the
// X-GOOG-API-KEY request header. `window.__scene` is for the capture script.

import {Deck, MapView} from '@deck.gl/core';
import {Tile3DLayer} from '@deck.gl/geo-layers';
import {SolidPolygonLayer} from '@deck.gl/layers';
import {webgpuAdapter} from '@luma.gl/core/webgpu';
import dracoWrapperUrl from 'qa-loaders-root/modules/scene/src/draco/libs/draco_wasm_wrapper_gltf.js?url';
import dracoWasmUrl from 'qa-loaders-root/modules/scene/src/draco/libs/draco_decoder_gltf.wasm?url';
import {atmosphereProps, HazeExtension, parseLook, skyLayers, sunFor} from './look';

const GOOGLE_3D_TILES_URL = 'https://tile.googleapis.com/v1/3dtiles/root.json';
/** Noon on a clear winter day at the place below. */
const SCENE_TIME = '2025-12-21T20:00:00Z';
/** Two cameras over a small coastal airport: near the ground, and from a few hundred meters up. */
const VIEWS: Record<string, {longitude: number; latitude: number; altitude: number; bearing: number; pitch: number; zoom: number}> = {
  low: {longitude: -121.767, latitude: 36.683, altitude: 35, bearing: 85, pitch: 82, zoom: 20.4},
  high: {longitude: -121.733, latitude: 36.677, altitude: 285, bearing: -128, pitch: 78, zoom: 19.6}
};

const params = new URLSearchParams(location.search);
const backend = params.get('backend') === 'webgpu' ? 'webgpu' : 'webgl';
const look = parseLook(params);
const view = VIEWS[params.get('view') ?? 'low'] ?? VIEWS.low;
/** A flat ground stands in for the tiles, so the haze can be checked without a key. */
const groundPlane = params.get('ground') === 'plane';
const apiKey = groundPlane ? undefined : (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined);
const statusEl = document.getElementById('status')!;
const creditsEl = document.getElementById('credits')!;
const sun = sunFor(SCENE_TIME, view.latitude, view.longitude, look.sunHourOffset);
/** The compass bearing of the sun, in degrees clockwise from north. */
const sunBearing = (Math.atan2(sun.toSun[0], sun.toSun[1]) * 180) / Math.PI;
const bearingParam = params.get('bearing');
const camera = {
  ...view,
  bearing: bearingParam === 'sun' ? sunBearing : bearingParam === 'away' ? sunBearing + 180 : bearingParam !== null && Number.isFinite(Number(bearingParam)) ? Number(bearingParam) : view.bearing
};
const HAZE_EXTENSION = new HazeExtension(look.hazeModel);
const errors: string[] = [];
let credits = '';

const loadOptions = {
  core: {worker: false, fetch: {headers: {'X-GOOG-API-KEY': apiKey ?? ''}}},
  modules: {'draco_wasm_wrapper_gltf.js': dracoWrapperUrl, 'draco_decoder_gltf.wasm': dracoWasmUrl},
  gltf: {excludeExtensions: ['KHR_texture_transform']}
};

type Asset = {copyright?: string};
type Tile = {content?: {gltf?: {asset?: Asset; json?: {asset?: Asset}}}};
/** Google requires the data attributions of the tiles on screen to be shown. */
function onTraversalComplete(selectedTiles: Tile[]) {
  const counts = new Map<string, number>();
  for (const tile of selectedTiles) {
    const gltf = tile.content?.gltf;
    for (const credit of ((gltf?.asset ?? gltf?.json?.asset)?.copyright ?? '').split(';')) {
      const c = credit.trim();
      if (c) counts.set(c, (counts.get(c) ?? 0) + 1);
    }
  }
  credits = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c).join('; ');
  creditsEl.textContent = credits ? `Google · ${credits}` : 'Google';
  return selectedTiles;
}

function fail(message: string) {
  // Tile URLs can carry a session token, so only the message is kept.
  errors.push(String(message).replace(/https?:\/\/\S+/g, '<url>').slice(0, 300));
  statusEl.textContent = errors.join('\n');
}

function layers(timeS: number): unknown[] {
  const haze = look.haze ? {extensions: [HAZE_EXTENSION], hazeAtmosphere: {...atmosphereProps(sun, look), exposure: look.hazeExposure}} : {};
  const tiles = apiKey
    ? [
        new Tile3DLayer({
          id: 'google-3d-tiles',
          data: GOOGLE_3D_TILES_URL,
          loadOptions: {...loadOptions, tileset: {maximumScreenSpaceError: 16, maximumMemoryUsage: 1024, memoryAdjustedScreenSpaceError: true, onTraversalComplete}},
          // Photogrammetry is already lit, so it draws flat.
          _subLayerProps: {scenegraph: {_lighting: 'flat', ...haze}},
          onTileError: (_tile: unknown, _url: string, message: string) => fail(message),
          onError: (error: Error) => {
            fail(error.message);
            return true;
          }
        } as never)
      ]
    : [];
  // A square 110 km wide at sea level, in the olive of dry grassland.
  const half = 0.5;
  const plane = groundPlane
    ? [
        new SolidPolygonLayer({
          id: 'ground-plane',
          data: [[[camera.longitude - half, camera.latitude - half], [camera.longitude + half, camera.latitude - half], [camera.longitude + half, camera.latitude + half], [camera.longitude - half, camera.latitude + half]]],
          getPolygon: (d: number[][]) => d,
          getFillColor: [96, 104, 72],
          material: false,
          ...haze
        } as never)
      ]
    : [];
  return [...skyLayers(sun, look, camera, timeS), ...tiles, ...plane];
}

if (!apiKey && !groundPlane) fail('No VITE_GOOGLE_MAPS_API_KEY in .env: the sky draws without the tiles.');

const deck = new Deck({
  parent: document.getElementById('scene') as HTMLDivElement,
  deviceProps: {
    type: backend,
    adapters: backend === 'webgpu' ? [webgpuAdapter] : [],
    createCanvasContext: backend === 'webgpu' ? {samples: 4} : undefined
  },
  useDevicePixels: 1,
  views: [new MapView({id: 'map', controller: {dragMode: 'rotate'}, farZMultiplier: 50, nearZMultiplier: 0.01} as never)],
  initialViewState: {
    longitude: camera.longitude,
    latitude: camera.latitude,
    position: [0, 0, camera.altitude],
    bearing: camera.bearing,
    pitch: camera.pitch,
    zoom: camera.zoom,
    maxPitch: 85,
    minZoom: 12,
    maxZoom: 23
  },
  layers: layers(0),
  onError: (error: Error) => fail(error.message)
} as never);

declare global {
  interface Window {
    __scene: {deck: Deck; backend: () => string | undefined; tilesLoaded: () => boolean; errors: string[]; credits: () => string};
  }
}
window.__scene = {
  deck,
  backend: () => (deck as unknown as {device?: {type: string}}).device?.type,
  tilesLoaded: () => {
    const layer = (deck as any).layerManager?.getLayers().find((l: any) => l.state?.tileset3d);
    return apiKey ? Boolean(layer?.state.tileset3d.isLoaded()) : true;
  },
  errors,
  credits: () => credits
};
