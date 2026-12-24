/** The detail map (ADR-014): MapLibre GL JS, lazy-loaded, drawn under the orbital canvas with the palette ground style
 * and place names, posed from the orbital camera with the closed-form zoom so the two engines frame the same ground.
 * It never takes input and draws no satellites, threads or markers: the orbital scene owns those and all picking. */
import type * as maplibregl from 'maplibre-gl';
import type { CameraPose } from '../scene/camera';
import { groundStyle } from './style';
import { R_THREE_KM } from './geo';
import { PALETTE } from '../palette';
import { currentSettings, type TierSettings } from '../app/quality';

export interface GroundScene {
  map: maplibregl.Map;
  container: HTMLDivElement;
  /** Put the map camera at a pose (camera position + look direction). */
  setPose(pose: CameraPose): void;
  setOpacity(a: number): void;
  /** Performance scaling: the map's pixel ratio and whether 3D buildings draw. */
  setQuality(s: TierSettings): void;
  destroy(): void;
}

/** Both engines render at most 1.5 device pixels per CSS pixel (ADR-002: the painting is flat, so extra pixels buy nothing). */
export const MAX_PIXEL_RATIO = 1.5;

/** Pre-load the MapLibre chunk and its worker while the page is idle. */
export function preloadGround(): void {
  const go = () => {
    void import('maplibre-gl');
    void import('maplibre-gl/dist/maplibre-gl.css');
  };
  if ('requestIdleCallback' in globalThis) requestIdleCallback(go, { timeout: 2000 });
  else setTimeout(go, 500);
}

/** MapLibre's globe camera sits `cameraToCenterDistance` pixels from the centre point along the pitched direction,
 * with the planet drawn `worldSize / (2π cos lat)` pixels in radius (vertical_perspective_transform.ts). Our pose puts
 * the eye `altKm` from the ground point on a sphere of radius `R_THREE_KM`, so the two agree when
 * cameraToCenterDistance / radiusPx = altKm / R_THREE_KM. Solving for zoom gives the same frame in both engines. */
export function zoomForPose(
  map: Pick<maplibregl.Map, 'getVerticalFieldOfView' | 'getCanvas'>,
  pose: CameraPose,
): number {
  const fov = (map.getVerticalFieldOfView() * Math.PI) / 180;
  const heightPx = map.getCanvas().clientHeight;
  const cameraToCenterDistance = (0.5 / Math.tan(fov / 2)) * heightPx;
  const radiusPx = (cameraToCenterDistance * R_THREE_KM) / pose.altKm;
  const worldSize = radiusPx * 2 * Math.PI * Math.cos((Math.min(Math.abs(pose.lat), 85.051129) * Math.PI) / 180);
  return Math.log2(worldSize / 512);
}

export async function mountGround(
  parent: HTMLElement,
  lat: number,
  lon: number,
  opts: { diag?: boolean } = {},
): Promise<GroundScene> {
  const maplibre = await import('maplibre-gl');
  await import('maplibre-gl/dist/maplibre-gl.css');
  // Vite 8 splits MapLibre's inline worker into an empty chunk ("Worker failed to load"); use the separate worker file.
  const { default: workerUrl } = await import('../../node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs?url');
  maplibre.setWorkerUrl(workerUrl);
  const container = document.createElement('div');
  container.id = 'ground-detail'; // its layer, under the orbital canvas, is set in the page CSS
  Object.assign(container.style, {
    position: 'fixed',
    inset: '0',
    opacity: '0',
    pointerEvents: 'none',
    background: PALETTE.spaceDeep,
  });
  parent.appendChild(container);
  const map = new maplibre.Map({
    container,
    style: groundStyle({ buildings: 'on', labels: true }),
    center: [lon, lat],
    zoom: 4,
    interactive: false,
    attributionControl: false,
    fadeDuration: 0,
    maxPitch: 70,
    canvasContextAttributes: { preserveDrawingBuffer: opts.diag === true, antialias: false },
    pixelRatio: Math.min(devicePixelRatio, MAX_PIXEL_RATIO),
  });
  // Keep the source links above the orbital canvas. MapLibre updates the
  // attribution as tile sources change, even when its own canvas is behind WebGL.
  const credits = new maplibre.AttributionControl({ compact: false });
  const bar = credits.onAdd(map);
  bar.id = 'map-credits';
  bar.hidden = true;
  parent.appendChild(bar);
  map.on('style.load', () => map.setProjection({ type: 'globe' }));
  await new Promise<void>((resolve) => map.once('load', () => resolve()));
  const scene: GroundScene = {
    map,
    container,
    setPose: (pose) =>
      map.jumpTo({
        center: [pose.lon, pose.lat],
        pitch: pose.pitchDeg,
        bearing: pose.bearingDeg,
        zoom: zoomForPose(map, pose),
      }),
    setOpacity: (a) => {
      container.style.opacity = String(a);
      bar.hidden = a <= 0;
    },
    setQuality: (s) => {
      map.setPixelRatio(Math.min(devicePixelRatio, s.pixelRatio));
      if (map.getLayer('building')) map.setLayoutProperty('building', 'visibility', s.buildings ? 'visible' : 'none');
    },
    destroy: () => {
      credits.onRemove();
      map.remove();
      container.remove();
    },
  };
  scene.setQuality(currentSettings()); // a map created after a quality change starts at the current tier
  return scene;
}
