import { describe, it, expect } from 'vitest';
import { density, decayDays, thermosphereScaleHeightKm } from '../src/engine/fleet-office/decay';

const A = { ballisticM2PerKg: 0.02, solarFactor: 1 };

describe('ballistic decay', () => {
  it('reproduces the table at layer bases and is continuous within a layer', () => {
    expect(density(500)).toBeCloseTo(6.967e-13, 20);
    expect(density(550)).toBeCloseTo(6.967e-13 * Math.exp(-50 / 63.822), 20);
    expect(density(400, 2)).toBeCloseTo(2 * 3.725e-12, 20);
  });
  it('lower orbits decay faster, and a busier Sun shortens every lifetime', () => {
    expect(decayDays(480, A)).toBeLessThan(decayDays(550, A));
    expect(decayDays(480, { ...A, solarFactor: 3 })).toBeLessThan(decayDays(480, A));
  });
  it('lifetime scales inversely with the ballistic coefficient', () => {
    const r = decayDays(450, A) / decayDays(450, { ...A, ballisticM2PerKg: 0.04 });
    expect(r).toBeCloseTo(2, 1);
  });
  it('a 300 km orbit decays in weeks, not years, with a plausible ballistic coefficient', () => {
    const d = decayDays(300, A);
    expect(d).toBeGreaterThan(3);
    expect(d).toBeLessThan(120);
  });
  it('the scale height follows the exospheric temperature: about 40 km at 650 K and 62 km at 1,000 K near 500 km', () => {
    expect(thermosphereScaleHeightKm(650, 500)).toBeGreaterThan(38);
    expect(thermosphereScaleHeightKm(650, 500)).toBeLessThan(43);
    expect(thermosphereScaleHeightKm(1000, 500)).toBeGreaterThan(59);
    expect(thermosphereScaleHeightKm(1000, 500)).toBeLessThan(65);
  });
  it("reproduces SpaceX's statement: lowering 550 → 480 km shortens ballistic decay by more than 80 % at solar minimum", () => {
    const shorter = (T: number) => {
      const a = { ballisticM2PerKg: 0.02, solarFactor: 1, exosphereK: T };
      return 1 - decayDays(480, a) / decayDays(550, a);
    };
    expect(shorter(650)).toBeGreaterThan(0.8);
    expect(shorter(1000)).toBeGreaterThan(0.6);
    expect(shorter(1000)).toBeLessThan(0.8); // at mean activity the gain is smaller: the statement is a solar-minimum one
  });
});
