import { describe, it, expect } from 'vitest';
import { nodalRate, raanAt, clusterCircular, planesOf } from '../src/engine/fleet-office/planes';

describe('nodal regression', () => {
  it('matches the textbook rate for a 550 km, 53° orbit (about −4.5° per day) and vanishes at 90°', () => {
    const degPerDay = (nodalRate(550, (53 * Math.PI) / 180) * 86400 * 180) / Math.PI;
    expect(degPerDay).toBeGreaterThan(-4.7);
    expect(degPerDay).toBeLessThan(-4.3);
    expect(Math.abs(nodalRate(550, Math.PI / 2))).toBeLessThan(1e-15);
  });
  it('a sun-synchronous orbit (97.6° at 560 km) precesses about +0.9856° per day', () => {
    const degPerDay = (nodalRate(560, (97.6 * Math.PI) / 180) * 86400 * 180) / Math.PI;
    expect(degPerDay).toBeCloseTo(0.9856, 1);
  });
  it('moves a node to another epoch and wraps into [0, 2π)', () => {
    const r = raanAt(0.01, 2460000, 550, (53 * Math.PI) / 180, 0, 2460001);
    expect(r).toBeGreaterThan(6);
    expect(r).toBeLessThan(2 * Math.PI);
  });
});

describe('planes on the circle', () => {
  it('finds six planes of ten with noise, including one across 0°/360°', () => {
    const vals: { deg: number; i: number }[] = [];
    let i = 0;
    for (const centre of [0, 60, 120, 180, 240, 300])
      for (let k = 0; k < 10; k++) vals.push({ deg: (centre + (k - 4.5) * 0.08 + 360) % 360, i: i++ });
    const p = clusterCircular(vals, 1.5);
    expect(p).toHaveLength(6);
    expect(p.every((x) => x.count === 10)).toBe(true);
    const wrap = p.find((x) => x.raanDeg < 1 || x.raanDeg > 359)!;
    expect(wrap.spreadDeg).toBeLessThan(1);
  });
  it('different epochs collapse into one plane only after the J2 move', () => {
    // two satellites in the same plane, element sets one day apart
    const incl = (53 * Math.PI) / 180;
    const alt = 550;
    const rate = nodalRate(alt, incl);
    const n = Math.sqrt(398600.4418 / (6378.137 + alt) ** 3) * 60; // rad/min
    const f = {
      count: 2,
      epochJd: Float64Array.from([2460000, 2460001]),
      noKozai: Float32Array.from([n, n]),
      ecco: Float32Array.from([0, 0]),
      inclo: Float32Array.from([incl, incl]),
      nodeo: Float32Array.from([1.0, 1.0 + rate * 86400]),
    };
    const p = planesOf(f, [0, 1], 2460001, { gapDeg: 1.5 });
    expect(p.planes).toHaveLength(1);
    expect(p.onStation).toBe(2);
    // without the move the nodes are 4.5° apart: two planes
    expect(
      clusterCircular(
        [
          { deg: 57.3, i: 0 },
          { deg: 57.3 + (rate * 86400 * 180) / Math.PI, i: 1 },
        ],
        1.5,
      ),
    ).toHaveLength(2);
  });
});
