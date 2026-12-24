/** Detail when zooming in: the painted globe is one texture and blurs when the camera
 * comes close, so below a few thousand kilometres the vector map (MapLibre, the same palette ground style as the
 * street scene) is drawn underneath the orbital canvas, posed from the same camera with the closed-form zoom
 * (`zoomForPose`, ADR-002), and the painted sphere fades to its night shade over it. Satellites, threads, orbits,
 * ground sites, cells and picking all stay in the orbital scene, so nothing changes engine under the visitor's
 * cursor; the map only supplies the surface, at any zoom the tiles go to. */
import { mountGround, type GroundScene } from '../ground/map';
import type { CameraPose } from '../scene/camera';
import type { OrbitalScene } from './scene';

/** Above this altitude only the painted globe; below FULL only the map's surface (with the night shade over it). */
export const DETAIL_START_KM = 4000;
export const DETAIL_FULL_KM = 2000;
/** The map is created (hidden) once the camera comes below this, so its first tiles are ready by the blend. */
export const DETAIL_PRELOAD_KM = 6000;

export function detailAlpha(altKm: number): number {
  return Math.min(1, Math.max(0, (DETAIL_START_KM - altKm) / (DETAIL_START_KM - DETAIL_FULL_KM)));
}

export class GlobeDetail {
  private g: GroundScene | null = null;
  private mounting = false;
  private shown = -1;
  private lastKey = '';

  constructor(
    private readonly scene: OrbitalScene,
    private readonly diag: boolean,
  ) {
    // create the map while the page is idle, so the first zoom-in does not stall on MapLibre's start-up
    const preload = () => {
      if (!this.g && !this.mounting) void this.mount({ lat: 20, lon: 0, altKm: 20000, pitchDeg: 0, bearingDeg: 0 });
    };
    if ('requestIdleCallback' in globalThis) requestIdleCallback(preload, { timeout: 6000 });
    else setTimeout(preload, 3000);
  }

  /** the detail map once created */
  get map(): GroundScene | null {
    return this.g;
  }

  /** Every frame the orbital scene draws: the camera's pose, or null when the orbital scene is not the view. */
  frame(pose: CameraPose | null): void {
    if (pose && pose.altKm < DETAIL_PRELOAD_KM && !this.g && !this.mounting) void this.mount(pose);
    const a = pose && this.g ? detailAlpha(pose.altKm) : 0;
    if (this.g && pose && a > 0) {
      // a still view must not re-render the map every frame
      const key = `${pose.lat.toFixed(6)},${pose.lon.toFixed(6)},${pose.altKm.toFixed(3)},${pose.pitchDeg.toFixed(2)},${pose.bearingDeg.toFixed(2)}`;
      if (key !== this.lastKey) {
        this.lastKey = key;
        this.g.setPose(pose);
      }
    }
    if (a !== this.shown) {
      this.g?.setOpacity(a > 0 ? 1 : 0);
      this.scene.setDetail(a);
      this.shown = a;
    }
  }

  private async mount(pose: CameraPose): Promise<void> {
    this.mounting = true;
    try {
      this.g = await mountGround(document.body, pose.lat, pose.lon, { diag: this.diag });
    } finally {
      this.mounting = false;
    }
  }
}
