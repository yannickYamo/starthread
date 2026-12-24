import { describe, it, expect } from 'vitest';
import { cameraFor, ALT_FLOOR_KM, MIN_VIEW_KM, BASE_FOV_DEG } from '../src/app/orbit';

describe('the free view lens', () => {
  it('flies the camera down at the base lens until the floor, then narrows the lens instead', () => {
    const far = cameraFor(10000);
    expect(far.fovDeg).toBeCloseTo(BASE_FOV_DEG, 6);
    expect(far.altKm).toBeGreaterThan(ALT_FLOOR_KM);
    const city = cameraFor(MIN_VIEW_KM);
    expect(city.altKm).toBe(ALT_FLOOR_KM); // above the satellite shell: satellites stay between camera and ground
    expect(city.fovDeg).toBeLessThan(5);
    // the ground framed is the view asked for, whichever regime
    for (const v of [MIN_VIEW_KM, 300, 666, 5000]) {
      const c = cameraFor(v);
      expect(2 * c.altKm * Math.tan(((c.fovDeg / 2) * Math.PI) / 180)).toBeCloseTo(v, 6);
    }
  });
});

describe('satellites over a close view', () => {
  it('counts only the satellites above the mask over the point', async () => {
    const { countAboveMask } = await import('../src/app/overhead');
    const { observerEcef } = await import('../src/engine/orbital/frames');
    const buf = new Float32Array(3 * 6);
    buf.set(observerEcef(0, 0, 500), 0); // overhead
    buf.set(observerEcef(0, 3, 500), 6); // about 60° up
    buf.set(observerEcef(0, 30, 500), 12); // below the horizon
    expect(countAboveMask(buf, 3, 0, 0)).toBe(2);
    expect(countAboveMask(buf, 3, 0, 0, 80)).toBe(1);
  });
});

describe('the flight to a place', () => {
  it('takes the short way along the great circle, even when the drift has wound the longitude several turns', async () => {
    const { slerpAngles, arcBetween } = await import('../src/app/orbit');
    const from = { yaw: 7 * Math.PI + 0.1, pitch: 0.3 }; // three and a half turns of drift
    const to = { yaw: (2.35 * Math.PI) / 180, pitch: (48.86 * Math.PI) / 180 };
    const arc = arcBetween(from, to);
    expect(arc).toBeLessThan(Math.PI);
    let path = 0;
    let prev = from;
    for (let k = 1; k <= 100; k++) {
      const p = slerpAngles(from, to, k / 100);
      path += arcBetween(prev, p);
      prev = p;
    }
    expect(path).toBeCloseTo(arc, 6); // no detour, no spin
    expect(arcBetween(prev, to)).toBeLessThan(1e-9);
  });
  it('lands on the place at the arrival view, and an interruption stops it where it is', async () => {
    const { OrbitController } = await import('../src/app/orbit');
    const canvas = {
      addEventListener: () => undefined,
      setPointerCapture: () => undefined,
      clientHeight: 800,
    } as unknown as HTMLCanvasElement;
    const camera = {
      position: { set: () => undefined },
      up: { set: () => undefined },
      lookAt: () => undefined,
      near: 0.01,
      fov: 36.87,
      updateProjectionMatrix: () => undefined,
    } as unknown as import('three').PerspectiveCamera;
    const o = new OrbitController(canvas);
    let landed = 0;
    o.flyTo(48.86, 2.35, 800, 3000, () => landed++);
    for (let t = 0; t <= 3200; t += 16) o.apply(camera, 1000 + t, false);
    expect(landed).toBe(1);
    expect(o.pose().lat).toBeCloseTo(48.86, 6);
    expect(o.pose().lon).toBeCloseTo(2.35, 6);
    expect(o.viewKm).toBeCloseTo(800, 6);
    const o2 = new OrbitController(canvas);
    let done = 0;
    o2.flyTo(-33.9, 151.2, 800, 3000, () => done++);
    for (let t = 0; t <= 1000; t += 16) o2.apply(camera, 1000 + t, false);
    o2.endFlight(false);
    expect(done).toBe(1);
    expect(o2.flightProgress).toBeNull();
    expect(Math.abs(o2.pose().lat - -33.9)).toBeGreaterThan(1); // stopped short, not snapped to the end
  });
});
