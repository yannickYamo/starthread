import { describe, expect, it } from 'vitest';
import { scaleFleet } from '../src/engine/network/fleet-scale';
import { OMEGA_EARTH } from '../src/engine/orbital/frames';

/** A circular orbit at 550 km, 53°, in ECEF at t = 0 (inertial = ECEF at this instant). */
function sat(u: number, raan: number): number[] {
  const a = 6921,
    i = (53 * Math.PI) / 180,
    v = Math.sqrt(398600.4418 / a);
  const cO = Math.cos(raan),
    sO = Math.sin(raan);
  const r = [
    a * (cO * Math.cos(u) - sO * Math.sin(u) * Math.cos(i)),
    a * (sO * Math.cos(u) + cO * Math.sin(u) * Math.cos(i)),
    a * Math.sin(u) * Math.sin(i),
  ];
  const vi = [
    v * (-cO * Math.sin(u) - sO * Math.cos(u) * Math.cos(i)),
    v * (-sO * Math.sin(u) + cO * Math.cos(u) * Math.cos(i)),
    v * Math.cos(u) * Math.sin(i),
  ];
  return [...r, vi[0]! + OMEGA_EARTH * r[1]!, vi[1]! - OMEGA_EARTH * r[0]!, vi[2]!];
}
const N = 400;
const fleet = Float32Array.from(Array.from({ length: N }, (_, k) => sat(k * 0.7, (k % 20) * 0.3)).flat());
const row = (p: Float32Array, j: number) => Array.from(p.subarray(j * 6, j * 6 + 6));

describe('scaling the fleet', () => {
  it('leaves the fleet alone at 1', () => {
    expect(scaleFleet(fleet, N, 1).positions).toBe(fleet);
  });
  it('halves and doubles the count, within a satellite or two', () => {
    expect(Math.abs(scaleFleet(fleet, N, 0.5).count - N / 2)).toBeLessThanOrEqual(2);
    expect(scaleFleet(fleet, N, 2).count).toBe(2 * N);
    expect(Math.abs(scaleFleet(fleet, N, 1.5).count - 1.5 * N)).toBeLessThanOrEqual(2);
  });
  it('puts every twin on its original’s orbit: same radius, speed and plane', () => {
    const { positions: p } = scaleFleet(fleet, N, 2);
    for (let j = 0; j < N; j++) {
      const [x, y, z, vx, vy, vz] = row(p, N + j) as [number, number, number, number, number, number];
      const [ox, oy, oz] = row(fleet, j) as [number, number, number];
      expect(Math.hypot(x, y, z)).toBeCloseTo(Math.hypot(ox, oy, oz), 0);
      // inertial speed and the inclination of the inertial angular momentum
      const vix = vx - OMEGA_EARTH * y,
        viy = vy + OMEGA_EARTH * x;
      expect(Math.hypot(vix, viy, vz)).toBeCloseTo(Math.sqrt(398600.4418 / 6921), 2);
      const hz = x * viy - y * vix;
      const h = Math.hypot(y * vz - z * viy, z * vix - x * vz, hz);
      expect((Math.acos(hz / h) * 180) / Math.PI).toBeCloseTo(53, 1);
      // and not on top of the original
      expect(Math.hypot(x - ox, y - oy, z - oz)).toBeGreaterThan(3000);
    }
  });
});
