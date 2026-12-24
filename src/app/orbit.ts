/** The landing camera. The first screen is the Earth, the satellites and the ground network, to be explored before
 * any address: drag to turn the globe, wheel or pinch to come closer, an idle drift of 0.2°/s that
 * stops on touch and resumes after 8 s (ART_DIRECTION §11). The pole is ECEF +z, so north stays up. */
import type * as THREE from 'three';
import type { CameraPose } from '../scene/camera';

const R = 6378.137;
/** MapLibre's vertical field of view, which the orbital camera shares so both engines frame the same ground. */
export const BASE_FOV_DEG = 36.87;
const TAN_HALF = Math.tan((BASE_FOV_DEG / 2) * (Math.PI / 180));
/** The camera never goes below this: the satellite shell (about 480 km) always lies between it and the ground, so
 * satellites stay in view. Closer views narrow the field of view instead (a telephoto from orbit). */
export const ALT_FLOOR_KM = 1000;
/** The closest view: about 60 km of ground from top to bottom, a metropolitan area. */
export const MIN_VIEW_KM = 60;
/** The farthest: the whole Earth with room around it. */
export const MAX_VIEW_KM = 4 * R * TAN_HALF * 2;
/** How quickly the view eases to the wheel's target (per second; 12 settles in about a quarter of a second). */
const EASE_PER_S = 12;

/** Camera altitude and field of view for a view `h` km of ground tall (looking straight down). */
export function cameraFor(viewKm: number): { altKm: number; fovDeg: number } {
  const altKm = Math.max(ALT_FLOOR_KM, viewKm / (2 * TAN_HALF));
  return { altKm, fovDeg: (2 * Math.atan(viewKm / (2 * altKm)) * 180) / Math.PI };
}
const IDLE_MS = 8000;
const DRIFT_RAD_PER_S = (0.2 * Math.PI) / 180;

interface Flight {
  from: { yaw: number; pitch: number; view: number };
  to: { yaw: number; pitch: number; view: number };
  t0: number;
  ms: number;
  /** log-view added at mid-flight so a long hop pulls back to show where it goes */
  bump: number;
  done: () => void;
}

const easeInOut = (u: number) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);

function unit(yaw: number, pitch: number): [number, number, number] {
  return [Math.cos(pitch) * Math.cos(yaw), Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch)];
}

/** Spherical interpolation between two directions, returned as yaw and pitch. */
export function slerpAngles(
  a: { yaw: number; pitch: number },
  b: { yaw: number; pitch: number },
  t: number,
): { yaw: number; pitch: number } {
  const p = unit(a.yaw, a.pitch),
    q = unit(b.yaw, b.pitch);
  const d = Math.acos(Math.min(1, Math.max(-1, p[0] * q[0] + p[1] * q[1] + p[2] * q[2])));
  if (d < 1e-9) return { yaw: b.yaw, pitch: b.pitch };
  const A = Math.sin((1 - t) * d) / Math.sin(d),
    B = Math.sin(t * d) / Math.sin(d);
  const x = A * p[0] + B * q[0],
    y = A * p[1] + B * q[1],
    z = A * p[2] + B * q[2];
  return { yaw: Math.atan2(y, x), pitch: Math.atan2(z, Math.hypot(x, y)) };
}

/** Great-circle angle between two directions, radians. */
export function arcBetween(a: { yaw: number; pitch: number }, b: { yaw: number; pitch: number }): number {
  const p = unit(a.yaw, a.pitch),
    q = unit(b.yaw, b.pitch);
  return Math.acos(Math.min(1, Math.max(-1, p[0] * q[0] + p[1] * q[1] + p[2] * q[2])));
}

export class OrbitController {
  yaw = 0.4;
  pitch = 0.35;
  /** the ground the view spans, top to bottom, km: what the visitor zooms */
  viewKm = 2.2 * R * TAN_HALF * 2;
  private targetViewKm = this.viewKm;
  private lastInput = 0;
  private dragging = false;
  private moved = 0;
  private lastX = 0;
  private lastY = 0;
  private pinch: number | null = null;
  private lastT = 0;
  private flight: Flight | null = null;

  constructor(private readonly canvas: HTMLCanvasElement) {
    canvas.addEventListener('pointerdown', this.onDown);
    canvas.addEventListener('pointermove', this.onMove);
    canvas.addEventListener('pointerup', this.onUp);
    canvas.addEventListener('pointercancel', this.onUp);
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
    canvas.addEventListener('touchstart', this.onTouch, { passive: true });
    canvas.addEventListener('touchmove', this.onTouch, { passive: true });
    canvas.addEventListener('touchend', () => (this.pinch = null));
  }

  /** True when the last pointer gesture moved more than a tap would: the following click is a drag, not a pick. */
  get consumedClick(): boolean {
    return this.moved > 6;
  }

  /** Fly to a point and a view in one motion: along the great circle, the zoom eased, pulling back mid-flight on a
   * long hop. Any touch, drag or wheel ends the flight where it is; `done` runs either way. */
  flyTo(latDeg: number, lonDeg: number, viewKm: number, ms: number, done: () => void): void {
    this.flight?.done();
    const to = { yaw: (lonDeg * Math.PI) / 180, pitch: (latDeg * Math.PI) / 180, view: clampView(viewKm) };
    const from = { yaw: this.yaw, pitch: this.pitch, view: this.viewKm };
    const arcKm = arcBetween(from, to) * R;
    const bump = Math.max(0, Math.log(arcKm / Math.max(from.view, to.view, 1)) * 0.6);
    this.flight = { from, to, t0: 0, ms: Math.max(0, ms), bump, done };
    this.lastInput = performance.now();
    if (ms <= 0) this.endFlight(true);
  }

  /** Progress of the current flight, 0..1, or null when none. */
  get flightProgress(): number | null {
    if (!this.flight) return null;
    return this.flight.t0 ? Math.min(1, (performance.now() - this.flight.t0) / Math.max(1, this.flight.ms)) : 0;
  }

  /** End the flight: at its destination (`complete`) or where it is now. */
  endFlight(complete: boolean): void {
    const f = this.flight;
    if (!f) return;
    this.flight = null;
    if (complete) {
      this.yaw = f.to.yaw;
      this.pitch = f.to.pitch;
      this.viewKm = this.targetViewKm = f.to.view;
    } else this.targetViewKm = this.viewKm;
    f.done();
  }

  private stepFlight(nowMs: number): void {
    const f = this.flight;
    if (!f) return;
    if (!f.t0) f.t0 = nowMs;
    const u = Math.min(1, (nowMs - f.t0) / Math.max(1, f.ms));
    const e = easeInOut(u);
    const a = slerpAngles(f.from, f.to, e);
    this.yaw = a.yaw;
    this.pitch = a.pitch;
    this.viewKm = this.targetViewKm = clampView(
      Math.exp(
        Math.log(f.from.view) + (Math.log(f.to.view) - Math.log(f.from.view)) * e + f.bump * Math.sin(Math.PI * e),
      ),
    );
    if (u >= 1) this.endFlight(true);
  }

  /** Jump the view (no easing), for diagnostics and restored states. */
  setView(viewKm: number): void {
    this.viewKm = this.targetViewKm = clampView(viewKm);
  }

  private onDown = (e: PointerEvent): void => {
    this.endFlight(false);
    this.dragging = true;
    this.moved = 0;
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    this.lastInput = performance.now();
    this.canvas.setPointerCapture(e.pointerId);
  };

  private onMove = (e: PointerEvent): void => {
    if (!this.dragging) return;
    const dx = e.clientX - this.lastX,
      dy = e.clientY - this.lastY;
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    this.moved += Math.abs(dx) + Math.abs(dy);
    // the ground follows the cursor: one pixel moves the view by its share of the visible ground
    const k = Math.min(0.0045, this.viewKm / (R * Math.max(1, this.canvas.clientHeight)));
    this.yaw -= (dx * k) / Math.max(0.2, Math.cos(this.pitch));
    this.pitch = Math.max(-1.4, Math.min(1.4, this.pitch + dy * k));
    this.lastInput = performance.now();
  };

  private onUp = (): void => {
    this.dragging = false;
    this.lastInput = performance.now();
  };

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    this.endFlight(false);
    // pixel and line deltas both map to a steady factor per notch; the view then eases there
    const delta = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
    this.zoomBy(Math.exp(Math.max(-1, Math.min(1, delta * 0.0018))));
  };

  private onTouch = (e: TouchEvent): void => {
    if (e.touches.length !== 2) return;
    const d = Math.hypot(e.touches[0]!.clientX - e.touches[1]!.clientX, e.touches[0]!.clientY - e.touches[1]!.clientY);
    if (this.pinch) this.zoomBy(this.pinch / d);
    this.pinch = d;
  };

  private zoomBy(f: number): void {
    this.targetViewKm = clampView(this.targetViewKm * f);
    this.lastInput = performance.now();
  }

  /** Ease the view, advance the idle drift and place the camera (altitude and field of view from the view). */
  apply(camera: THREE.PerspectiveCamera, nowMs: number, reducedMotion: boolean): void {
    const dt = this.lastT ? Math.min(0.1, (nowMs - this.lastT) / 1000) : 0;
    this.lastT = nowMs;
    this.stepFlight(nowMs);
    const a = reducedMotion ? 1 : 1 - Math.exp(-EASE_PER_S * dt);
    this.viewKm = Math.exp(Math.log(this.viewKm) + (Math.log(this.targetViewKm) - Math.log(this.viewKm)) * a);
    // idle drift only from afar: close in, a fixed angular rate would race the ground past
    if (!reducedMotion && !this.dragging && nowMs - this.lastInput > IDLE_MS && this.viewKm > 8000)
      this.yaw += DRIFT_RAD_PER_S * dt;
    this.yaw = Math.atan2(Math.sin(this.yaw), Math.cos(this.yaw)); // the drift never winds the longitude up
    const { altKm, fovDeg } = cameraFor(this.viewKm);
    const dist = 1 + altKm / R;
    const c = Math.cos(this.pitch);
    camera.position.set(dist * c * Math.cos(this.yaw), dist * c * Math.sin(this.yaw), dist * Math.sin(this.pitch));
    camera.up.set(0, 0, 1);
    camera.lookAt(0, 0, 0);
    const near = Math.min(0.01, (altKm / R) * 0.25);
    if (camera.near !== near || camera.fov !== fovDeg) {
      camera.near = near;
      camera.fov = fovDeg;
      camera.updateProjectionMatrix();
    }
  }

  /** The view as a pose at the base field of view (looking straight down, north up): the altitude a camera with
   * MapLibre's field of view would need to frame the same ground. The detail map and the descent start from it. */
  pose(): CameraPose {
    return {
      lat: (this.pitch * 180) / Math.PI,
      lon: (this.yaw * 180) / Math.PI,
      altKm: this.viewKm / (2 * TAN_HALF),
      pitchDeg: 0,
      bearingDeg: 0,
    };
  }
}

function clampView(v: number): number {
  return Math.max(MIN_VIEW_KM, Math.min(MAX_VIEW_KM, v));
}
