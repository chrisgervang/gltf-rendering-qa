// The outdoor scene: Google Photorealistic 3D Tiles under a physical sky, with haze and clouds.
// /scene.html?view=low|high&backend=webgl|webgpu&look=sky,sun,haze,clouds&sunHour=&haze=&cover=&skyExposure=
//   &hazeModel=veil bounds the haze (see look.ts). &hazeExposure= gives the haze its own exposure. &bearing=sun|away|<degrees> turns the camera.
//   &ground=plane draws a flat olive ground in place of the tiles, which needs no key.
//   &view=ground stands a first-person camera a few meters above the apron, behind a row of posts
//   that rest on the ground (issues/tiles-coarse-stand-ins.md).
//   &eye=<meters> sets that camera's height above the ground. &posts=0 leaves the posts out.
//   &tiles={...} replaces single Tileset3D options, for example &tiles={"skipLevelOfDetail":false}.
//   &coarse=hide leaves out a tile whose screen-space error is over &coarseLimit= pixels (default 64)
//   when it has children, so that the ground stays empty until finer tiles arrive.
// The tiles need a key in a git-ignored .env, VITE_GOOGLE_MAPS_API_KEY. It travels only as the
// X-GOOG-API-KEY request header. `window.__scene` is for the capture script.

import {Deck, FirstPersonView, MapView} from '@deck.gl/core';
import {Tile3DLayer} from '@deck.gl/geo-layers';
import {ColumnLayer, SolidPolygonLayer} from '@deck.gl/layers';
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

/**
 * The ground view: a camera `eye` meters above the apron, looking along it, and posts standing on
 * the ground ahead of it. `groundZ` is the height of the tiles' surface there above the WGS84
 * ellipsoid, read from the tiles with `__scene.groundZ()`.
 */
const GROUND = {longitude: -121.76405, latitude: 36.68065, groundZ: 6.4, bearing: 300, pitch: 12, fovy: 50, eye: 8};

const params = new URLSearchParams(location.search);
const groundView = params.get('view') === 'ground';
const eye = Number(params.get('eye')) || GROUND.eye;
const groundZ = params.has('groundZ') ? Number(params.get('groundZ')) : GROUND.groundZ;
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

type TraversedTile = {hasChildren: boolean; children: {_visible?: boolean}[]; _screenSpaceError: number; tileDrawn: boolean; tileset: {memoryAdjustedScreenSpaceError: number}};

/** A tile over the error limit that has children, none of them in view. */
const isStuck = (tile: TraversedTile) =>
  tile.hasChildren && tile._screenSpaceError > tile.tileset.memoryAdjustedScreenSpaceError && !tile.children.some(child => child._visible);

const COARSE_LIMIT_PX = Number(params.get('coarseLimit')) || 64;
/** A stand-in: a tile with children that is drawn with more than `COARSE_LIMIT_PX` of error. */
const isCoarse = (tile: TraversedTile) => tile.hasChildren && tile._screenSpaceError > COARSE_LIMIT_PX;

/**
 * Tile3DLayer that leaves out coarse stand-ins (`&coarse=hide`). loaders.gl draws a parent tile
 * until its children have loaded. Near the camera that parent can be meters off the real
 * surface, and it covers whatever stands on the ground.
 */
class WithoutCoarseTiles extends (Tile3DLayer as any) {
  static layerName = 'WithoutCoarseTiles';

  filterSubLayer(context: {layer: {props: {tile?: TraversedTile}}}): boolean {
    const tile = context.layer.props.tile;
    if (tile && isCoarse(tile)) {
      // A tile that never draws would keep the tileset holding earlier tiles as its fallback.
      tile.tileDrawn = true;
      return false;
    }
    return super.filterSubLayer(context);
  }
}
const TilesLayer: any = params.get('coarse') === 'hide' ? WithoutCoarseTiles : Tile3DLayer;

function fail(message: string) {
  // Tile URLs can carry a session token, so only the message is kept.
  errors.push(String(message).replace(/https?:\/\/\S+/g, '<url>').slice(0, 300));
  statusEl.textContent = errors.join('\n');
}

function layers(timeS: number): unknown[] {
  const haze = look.haze ? {extensions: [HAZE_EXTENSION], hazeAtmosphere: {...atmosphereProps(sun, look), exposure: look.hazeExposure}} : {};
  const tiles = apiKey
    ? [
        new TilesLayer({
          id: 'google-3d-tiles',
          data: GOOGLE_3D_TILES_URL,
          // Pickable in the ground view, so that `__scene.groundZ` can read the surface height.
          pickable: groundView,
          loadOptions: {...loadOptions, tileset: {maximumScreenSpaceError: 16, memoryAdjustedScreenSpaceError: true, ...JSON.parse(params.get('tiles') ?? '{}'), onTraversalComplete}},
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
  return [...skyLayers(sun, look, camera, timeS), ...tiles, ...plane, ...(groundView && params.get('posts') !== '0' ? [posts()] : [])];
}

/** Five posts, 2 m tall and 0.5 m across, standing on the ground 20 to 60 m ahead of the camera. */
function posts() {
  const along = (GROUND.bearing * Math.PI) / 180;
  const data = [20, 30, 40, 50, 60].map((distance, i) => {
    const side = (i - 2) * 3;
    const east = Math.sin(along) * distance + Math.cos(along) * side;
    const north = Math.cos(along) * distance - Math.sin(along) * side;
    return {position: [GROUND.longitude + east / (111320 * Math.cos((GROUND.latitude * Math.PI) / 180)), GROUND.latitude + north / 110540, groundZ], color: [[230, 60, 40], [240, 170, 30], [60, 170, 80], [50, 120, 220], [150, 80, 200]][i]};
  });
  return new ColumnLayer({
    id: 'posts',
    data,
    diskResolution: 12,
    radius: 0.25,
    extruded: true,
    getPosition: (d: {position: number[]}) => d.position,
    getElevation: 2,
    getFillColor: (d: {color: number[]}) => d.color,
    material: false
  } as never);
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
  views: [
    groundView
      ? new FirstPersonView({id: 'map', controller: true, fovy: GROUND.fovy, near: 0.5, far: 60000} as never)
      : new MapView({id: 'map', controller: {dragMode: 'rotate'}, farZMultiplier: 50, nearZMultiplier: 0.01} as never)
  ],
  initialViewState: groundView
    ? {longitude: GROUND.longitude, latitude: GROUND.latitude, position: [0, 0, groundZ + eye], bearing: GROUND.bearing, pitch: GROUND.pitch}
    : {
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
    __scene: {
      deck: Deck;
      backend: () => string | undefined;
      tilesLoaded: () => boolean;
      errors: string[];
      credits: () => string;
      stuck: () => object[];
      coarse: () => object[];
      nearDepths: () => Record<string, number>;
      tilesStarted: () => boolean;
      groundZ: (x: number, y: number) => number | null;
    };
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
  credits: () => credits,
  /**
   * The stuck parents among the selected tiles: over the error limit, with children, none of them
   * in view. Each is drawn in place of children that the camera cannot see.
   */
  stuck: () => {
    const tileset = (deck as any).layerManager?.getLayers().find((l: any) => l.state?.tileset3d)?.state.tileset3d;
    if (!tileset) return [];
    return tileset.selectedTiles
      .filter((tile: any) => isStuck(tile))
      .map((tile: any) => ({
        depth: tile.depth,
        geometricErrorM: Math.round(tile.lodMetricValue * 100) / 100,
        screenSpaceErrorPx: Math.round(Math.min(tile._screenSpaceError, 1e6)),
        distanceM: Math.round(tile._distanceToCamera),
        children: tile.children.length,
        childrenLoaded: tile.children.filter((child: any) => child.contentAvailable).length
      }));
  },
  /** The coarse stand-ins among the selected tiles, nearest first. */
  coarse: () => {
    const tileset = (deck as any).layerManager?.getLayers().find((l: any) => l.state?.tileset3d)?.state.tileset3d;
    if (!tileset) return [];
    return tileset.selectedTiles
      .filter((tile: any) => isCoarse(tile))
      .sort((a: any, b: any) => a._distanceToCamera - b._distanceToCamera)
      .map((tile: any) => ({
        depth: tile.depth,
        geometricErrorM: Math.round(tile.lodMetricValue * 100) / 100,
        screenSpaceErrorPx: Math.round(Math.min(tile._screenSpaceError, 1e6)),
        distanceM: Math.round(tile._distanceToCamera)
      }));
  },
  /** How many selected tiles within 100 m of the camera there are at each depth of the tree. */
  nearDepths: () => {
    const tileset = (deck as any).layerManager?.getLayers().find((l: any) => l.state?.tileset3d)?.state.tileset3d;
    const counts: Record<string, number> = {};
    for (const tile of tileset?.selectedTiles ?? []) if (tile._distanceToCamera < 100) counts[tile.depth] = (counts[tile.depth] ?? 0) + 1;
    return counts;
  },
  /** Whether the tileset root has arrived, which is when the timed stills start counting. */
  tilesStarted: () => Boolean((deck as any).layerManager?.getLayers().find((l: any) => l.state?.tileset3d)),
  /** The height of the tiles' surface at a screen point, in meters above the ellipsoid. */
  groundZ: (x: number, y: number) => (deck as any).pickObject({x, y, unproject3D: true, layerIds: ['google-3d-tiles']})?.coordinate?.[2] ?? null
};
