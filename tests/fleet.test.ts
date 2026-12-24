import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { readFleet } from '../src/engine/fleet/format';
import { satrecFromFleet, sat } from '../src/engine/orbital/sgp4';

const path = new URL('../public/data/fleet.bin', import.meta.url);

describe('fleet.bin artifact', () => {
  const buf = readFileSync(path);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const fleet = readFleet(ab);
  it('decodes the whole set with sane fields', () => {
    const meta = JSON.parse(readFileSync(new URL('../public/data/meta.json', import.meta.url), 'utf8')) as {
      count: number;
      buildMs: number;
    };
    expect(fleet.count).toBeGreaterThan(0);
    expect(fleet.count).toBe(meta.count);
    expect(fleet.buildMs).toBe(meta.buildMs);
    expect(fleet.noradId.length).toBe(fleet.count);
    for (let i = 0; i < fleet.count; i += 997) {
      expect(fleet.noKozai[i]).toBeGreaterThan(0.04);
      expect(fleet.noKozai[i]).toBeLessThan(0.08); // rad/min for LEO
      expect(fleet.inclo[i]).toBeGreaterThan(0.5);
      expect(fleet.inclo[i]).toBeLessThan(1.8);
      expect(fleet.epochJd[i]).toBeGreaterThan(2461000);
    }
  });
  it('initialises every satrec, including analyst ids above 339999, and propagates at epoch', () => {
    let bad = 0,
      big = 0;
    for (let i = 0; i < fleet.count; i++) {
      if (fleet.noradId[i]! > 339999) big++;
      const rec = satrecFromFleet(fleet, i);
      if (rec.error !== sat.SatRecError.None) {
        bad++;
        continue;
      }
      if (i % 500 === 0) {
        const pv = sat.sgp4(rec, 0);
        expect(pv && typeof pv.position === 'object').toBe(true);
      }
    }
    expect(bad).toBe(0);
    expect(big).toBeGreaterThan(0);
  });
});

describe('fleet.bin reader against the committed sample', () => {
  it('decodes epochs, inclinations and mean motions to the values python wrote (survived mutation 2026-10-14)', () => {
    const buf = readFileSync(new URL('../fixtures/fleet_sample.bin', import.meta.url));
    const fleet = readFleet(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
    const expected = JSON.parse(readFileSync(new URL('../fixtures/fleet_sample.json', import.meta.url), 'utf8')) as {
      NORAD_CAT_ID: number;
      epochJd: number;
      inclo: number;
      no_kozai: number;
    }[];
    expect(fleet.count).toBe(expected.length);
    expected.forEach((e, i) => {
      expect(fleet.noradId[i]).toBe(e.NORAD_CAT_ID);
      expect(Math.abs(fleet.epochJd[i]! - e.epochJd)).toBeLessThan(1e-4); // 8.6 s; f32 minutes keep ~8 ms
      expect(Math.abs(fleet.inclo[i]! - e.inclo)).toBeLessThan(1e-6);
      expect(Math.abs(fleet.noKozai[i]! - e.no_kozai)).toBeLessThan(1e-7);
    });
    // 2026-10-13T19:26:54.178656Z is JD 2461327.310349...
    expect(Math.abs(fleet.epochJd[0]! - 2461327.31035)).toBeLessThan(1e-4);
  });
});
