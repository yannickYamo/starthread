import { describe, it, expect } from 'vitest';
import { altitudeFromMeanMotion, shellsOf } from '../src/engine/shells';
import type { Fleet } from '../src/engine/fleet/format';

describe('shells from live elements', () => {
  it('turns a mean motion into an altitude (15.0 rev/day ≈ 565 km)', () => {
    const radPerMin = (15.0 * 2 * Math.PI) / 1440;
    expect(altitudeFromMeanMotion(radPerMin)).toBeCloseTo(565, -1);
  });
  it('groups by inclination to 0.1° and reports the altitude band and the tail below it', () => {
    const n = 60;
    const inclo = new Float32Array(n);
    const noKozai = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const low = i < 40; // 40 at 53.2°, 20 at 97.6°
      inclo[i] = ((low ? 53.2 : 97.6) * Math.PI) / 180;
      const revPerDay = low ? (i < 36 ? 15.35 : 15.9) : 15.2; // four raising satellites far below the 53.2° band
      noKozai[i] = (revPerDay * 2 * Math.PI) / 1440;
    }
    const fleet = { count: n, inclo, noKozai } as unknown as Fleet;
    const shells = shellsOf(fleet, 10);
    expect(shells.map((s) => s.inclDeg)).toEqual([53.2, 97.6]);
    expect(shells[0]!.count).toBe(40);
    expect(shells[0]!.belowBand).toBe(4);
    expect(shells[0]!.altMedianKm).toBeGreaterThan(400);
  });
});
