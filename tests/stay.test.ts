import { readFileSync } from 'node:fs';
import { it, expect } from 'vitest';
import { staySlots, STAY_HORIZON } from '../src/engine/network/stay';
import { readFleet } from '../src/engine/fleet/format';
import { satrecFromFleet, sat, jdFromDate } from '../src/engine/orbital/sgp4';
import { eciToEcef, gmst, lookAngles } from '../src/engine/orbital/frames';

/** A satellite on a circular equatorial orbit at 550 km, `psi` degrees of Earth-central angle past the observer at
 * 0°N 0°E, in the Earth-fixed frame: angular rate √(μ/R³) − ω = 1.021899e-3 rad/s. */
function equatorial(psi: number): number[] {
  const R = 6378.137 + 550,
    rate = Math.sqrt(398600.4418 / R ** 3) - 7.292115e-5,
    a = (psi * Math.PI) / 180;
  return [R * Math.cos(a), R * Math.sin(a), 0, -rate * R * Math.sin(a), rate * R * Math.cos(a), 0];
}

it('counts the whole slots a satellite stays above the mask on a circular equatorial pass', () => {
  // The mask is crossed at central angle acos((Re/R)·cos el) − el: 8.4508° for 25°, 14.9566° for 10°. At
  // 0.0585505°/s that is 144.3 s from overhead (9 slots), 281.0 s from −8° (18), 7.7 s from +8° (0), 76.0 s from
  // +4° (5) and, for the 10° mask, 187.1 s from +4° (12). At +9° the satellite is already below 25°.
  const positions = Float32Array.from([0, -8, 8, 9, 4].flatMap(equatorial));
  const place = { lat: 0, lon: 0 };
  expect([...staySlots(positions, 5, place, 25)]).toEqual([
    [0, 9],
    [1, 18],
    [2, 0],
    [4, 5],
  ]);
  expect(staySlots(positions, 5, place, 10).get(4)).toBe(12);
  expect(staySlots(Float32Array.from([...equatorial(0).slice(0, 3), NaN, NaN, NaN]), 1, place, 25).size).toBe(0);
});

it('agrees with SGP4 on which shipped satellites stay above 25° through the next slots', () => {
  const fleet = readFleet(Uint8Array.from(readFileSync('public/data/fleet.bin')).buffer);
  const place = { lat: 34.16973, lon: -113.11857 };
  const start = Math.ceil(fleet.buildMs / 15000) * 15000;
  const records = Array.from({ length: fleet.count }, (_, i) => satrecFromFleet(fleet, i));
  const state = (i: number, ms: number) => {
    const date = new Date(ms);
    const pv = sat.propagate(records[i]!, date);
    if (!pv) return null;
    const { x, y, z } = pv.position;
    return eciToEcef([x, y, z], [pv.velocity.x, pv.velocity.y, pv.velocity.z], gmst(jdFromDate(date)));
  };
  const positions = new Float32Array(fleet.count * 6).fill(NaN);
  for (let i = 0; i < fleet.count; i++) {
    const s = state(i, start);
    if (s) positions.set([...s.r, ...s.v], i * 6);
  }
  const up = (i: number, ms: number) => {
    const s = state(i, ms);
    return !!s && lookAngles(place.lat, place.lon, s.r).el >= 25;
  };
  const stay = staySlots(positions, fleet.count, place, 25);
  const above = records.flatMap((_, i) => (up(i, start) ? [i] : []));
  expect(above.length).toBeGreaterThan(10);
  expect([...stay.keys()]).toEqual(above);
  let off = 0;
  for (const i of above) {
    let slots = 0;
    while (slots < STAY_HORIZON && up(i, start + (slots + 1) * 15000)) slots++;
    expect(stay.get(i)! >= 1).toBe(slots >= 1);
    expect(Math.abs(stay.get(i)! - slots)).toBeLessThanOrEqual(1);
    if (stay.get(i) !== slots) off++;
  }
  // two-body motion without J2 drifts a few hundred metres over a pass: a boundary case may round the other way
  expect(off).toBeLessThanOrEqual(2);
});
