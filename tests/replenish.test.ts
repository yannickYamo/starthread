import { describe, it, expect } from 'vitest';
import { replenish, steadyCadence } from '../src/engine/fleet-office/replenish';

const base = {
  onStation: 1000,
  target: 1000,
  designLifeMonths: 60,
  randomFailurePerYear: 0,
  satellitesPerLaunch: 25,
  launchesPerMonth: 0,
  raisingMonths: 3,
  months: 72,
};

describe('replenishment', () => {
  it('with no launches and uniform ages a shell empties over one design life, a sixtieth a month', () => {
    const r = replenish(base);
    expect(r[0]!.onStation).toBe(1000);
    expect(r[30]!.onStation).toBeCloseTo(500, -1);
    expect(r[61]!.onStation).toBeCloseTo(0, 5);
    expect(r[72]!.retired).toBeCloseTo(1000, 5);
  });
  it('the steady cadence holds the shell within 5 % of its target after the raising delay', () => {
    const c = steadyCadence(1000, 60, 0.01, 25);
    expect(c).toBeCloseTo((1000 / 60 + 10 / 12) / 25, 9);
    const r = replenish({ ...base, randomFailurePerYear: 0.01, launchesPerMonth: c });
    const tail = r.slice(12).map((m) => m.onStation);
    expect(Math.min(...tail)).toBeGreaterThan(940);
    expect(Math.max(...tail)).toBeLessThan(1050);
  });
  it('half the steady cadence lets the shell decline, and a failed launch loses its batch', () => {
    const c = steadyCadence(1000, 60, 0, 25);
    const half = replenish({ ...base, launchesPerMonth: c / 2 });
    expect(half[72]!.onStation).toBeLessThan(700);
    const lossy = replenish({ ...base, launchesPerMonth: c, launchFailure: 0.1 });
    expect(lossy[72]!.onStation).toBeLessThan(replenish({ ...base, launchesPerMonth: c })[72]!.onStation);
  });
  it('random failures add to the losses', () => {
    const r = replenish({ ...base, randomFailurePerYear: 0.12 });
    expect(r[12]!.failed).toBeGreaterThan(50);
  });
});
