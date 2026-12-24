import { describe, it, expect } from 'vitest';
import { orbitReference as fx } from './orbit-reference';
import * as sat from 'satellite.js';
import { orbitRing } from '../src/engine/orbital/ring';
import { eciToEcef, gmst } from '../src/engine/orbital/frames';
import { jdFromDate } from '../src/engine/orbital/sgp4';

describe('the orbit ring', () => {
  const rec = sat.json2satrec(fx.sats[0]!.omm);
  const t0 = Date.parse(fx.sats[0]!.omm.EPOCH + 'Z');
  const ring = orbitRing(rec, t0);
  const pt = (k: number) => [ring[k * 3]!, ring[k * 3 + 1]!, ring[k * 3 + 2]!];
  it('starts at the satellite and closes after one period', () => {
    const pv = sat.propagate(rec, new Date(t0))!;
    const now = eciToEcef([pv.position.x, pv.position.y, pv.position.z], [0, 0, 0], gmst(jdFromDate(new Date(t0)))).r;
    const first = pt(0),
      last = pt(180);
    expect(Math.hypot(first[0]! - now[0], first[1]! - now[1], first[2]! - now[2])).toBeLessThan(0.01);
    // one period later the satellite is back within a few tens of km (J2 moves the node, drag the phase)
    expect(Math.hypot(first[0]! - last[0]!, first[1]! - last[1]!, first[2]! - last[2]!)).toBeLessThan(60);
  });
  it('goes all the way round the Earth in one plane, at orbital altitude', () => {
    const n = [0, 0, 0];
    const a = pt(0),
      b = pt(45);
    n[0] = a[1]! * b[2]! - a[2]! * b[1]!;
    n[1] = a[2]! * b[0]! - a[0]! * b[2]!;
    n[2] = a[0]! * b[1]! - a[1]! * b[0]!;
    const nn = Math.hypot(n[0], n[1], n[2]);
    let lonSpan = 0,
      prev = Math.atan2(a[1]!, a[0]!);
    for (let k = 0; k <= 180; k++) {
      const p = pt(k);
      const r = Math.hypot(p[0]!, p[1]!, p[2]!);
      expect(r).toBeGreaterThan(6378 + 150);
      expect(r).toBeLessThan(6378 + 2000);
      expect(Math.abs((p[0]! * n[0] + p[1]! * n[1] + p[2]! * n[2]) / nn / r)).toBeLessThan(0.01);
      const lon = Math.atan2(p[1]!, p[0]!);
      let d = lon - prev;
      if (d > Math.PI) d -= 2 * Math.PI;
      if (d < -Math.PI) d += 2 * Math.PI;
      lonSpan += d;
      prev = lon;
    }
    expect(Math.abs(lonSpan)).toBeGreaterThan(1.9 * Math.PI); // a full revolution, not half
  });
});
