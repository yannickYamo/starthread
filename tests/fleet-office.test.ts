import { describe, it, expect } from 'vitest';
import { families, type PlanShell } from '../src/app/fleet-office';
import type { Shell } from '../src/engine/shells';

const plan = (incl: number, planes: number, per: number): PlanShell => ({
  id: `p${incl}-${planes}`,
  inclDeg: incl,
  altKm: 550,
  planes,
  perPlane: per,
  status: 'authorized',
  confidence: 'published',
  source: 's',
});
const shell = (incl: number, count: number): Shell => ({
  inclDeg: incl,
  count,
  altMedianKm: 480,
  altP10Km: 470,
  altP90Km: 490,
  belowBand: 0,
  indices: [],
});

describe('filed plan against today', () => {
  it('groups filed and observed shells into inclination families within half a degree', () => {
    const rows = families(
      [plan(53.0, 72, 22), plan(53.2, 72, 22), plan(97.6, 6, 58), plan(33, 28, 120)],
      [shell(53.2, 4900), shell(53.0, 90), shell(97.3, 1500), shell(70, 900)],
    );
    const f53 = rows.find((r) => Math.abs(r.inclDeg - 53) < 0.5)!;
    expect(f53.filedTotal).toBe(2 * 72 * 22);
    expect(f53.observed).toBe(4990);
    expect(rows.find((r) => r.inclDeg === 97.6)!.observed).toBe(1500);
    expect(rows.find((r) => r.inclDeg === 70)!.filedTotal).toBe(0); // observed, nothing filed in this plan
    expect(rows.find((r) => r.inclDeg === 33)!.observed).toBe(0); // filed, nothing flying
  });
});
