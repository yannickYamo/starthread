import { describe, it, expect } from 'vitest';
import { orbitReference as fx } from './orbit-reference';
import * as sat from 'satellite.js';
import { eciToEcef, gmst, lookAngles, geodeticAltitude } from '../src/engine/orbital/frames';

describe('orbital engine agrees with python-sgp4 reference (WGS72)', () => {
  for (const entry of fx.sats) {
    const rec = sat.json2satrec(entry.omm);
    it(`${entry.omm.OBJECT_NAME} (${entry.omm.NORAD_CAT_ID})`, () => {
      expect(rec.error).toBe(sat.SatRecError.None);
      for (const smp of entry.samples) {
        const date = new Date(smp.iso);
        const pv = sat.propagate(rec, date);
        expect(pv && pv.position).toBeTruthy();
        const p = pv!.position,
          v = pv!.velocity;
        const dr = Math.hypot(p.x - smp.eci_r[0], p.y - smp.eci_r[1], p.z - smp.eci_r[2]);
        expect(dr).toBeLessThan(1.0); // km, ECI position
        const theta = gmst(smp.jd);
        expect(Math.abs(theta - smp.gmst)).toBeLessThan(1e-6);
        expect(Math.abs(theta - sat.gstime(date))).toBeLessThan(2e-6); // our GMST == satellite.js gstime
        const e = eciToEcef([p.x, p.y, p.z], [v.x, v.y, v.z], theta);
        const de = Math.hypot(e.r[0] - smp.ecef_r[0], e.r[1] - smp.ecef_r[1], e.r[2] - smp.ecef_r[2]);
        expect(de).toBeLessThan(1.0); // km, ECEF position
        const dv = Math.hypot(e.v[0] - smp.ecef_v[0], e.v[1] - smp.ecef_v[1], e.v[2] - smp.ecef_v[2]);
        expect(dv).toBeLessThan(1e-3); // km/s, ECEF velocity incl. −ω×r term
        // sanity: ECEF speed must be below ECI speed by roughly ω·r·cos(lat) (~0.4 km/s), not equal to it
        const eciSpeed = Math.hypot(v.x, v.y, v.z),
          ecefSpeed = Math.hypot(...e.v);
        expect(eciSpeed - ecefSpeed).toBeGreaterThan(0.05);
        for (const [name, [az, el, rng]] of Object.entries(smp.look)) {
          const obs = fx.observers.find((o) => o[0] === name);
          if (!obs) throw new Error(`observer ${name} missing`);
          const la = lookAngles(obs[1], obs[2], e.r);
          expect(Math.abs(la.el - el)).toBeLessThan(0.1);
          const dAz = Math.abs(((la.az - az + 540) % 360) - 180);
          expect(dAz).toBeLessThan(0.1);
          expect(Math.abs(la.range - rng)).toBeLessThan(1.0);
          // cross-check against satellite.js' own look angles
          const ref = sat.ecfToLookAngles(
            { latitude: (obs[1] * Math.PI) / 180, longitude: (obs[2] * Math.PI) / 180, height: 0 },
            { x: e.r[0], y: e.r[1], z: e.r[2] },
          );
          expect(Math.abs((ref.elevation * 180) / Math.PI - la.el)).toBeLessThan(0.05);
        }
        const h = geodeticAltitude(e.r);
        expect(h).toBeGreaterThan(200);
        expect(h).toBeLessThan(700);
      }
    });
  }
});

describe('geodetic conversion', () => {
  it('round-trips the observer vector within a metre and matches a known altitude', async () => {
    const { geodetic, observerEcef } = await import('../src/engine/orbital/frames');
    const r = observerEcef(48.8566, 2.3522, 0.5);
    const g = geodetic(r);
    expect(g.lat).toBeCloseTo(48.8566, 6);
    expect(g.lon).toBeCloseTo(2.3522, 6);
    expect(g.altKm).toBeCloseTo(0.5, 6);
    const pole = geodetic([0, 0, 6356.7523 + 100]);
    expect(pole.lat).toBeCloseTo(90, 6);
    expect(pole.altKm).toBeCloseTo(100, 3);
  });
});
