/** Link geometry (ADR-016 §4), against expected values derived independently: closed-form spherical geometry for the
 * GSO arc and the footprint, and `lookAngles` for the elevation. */
import { describe, expect, it } from 'vitest';
import {
  elevationDeg,
  footprintCells,
  GEO_RADIUS_KM,
  gsoSeparationDeg,
  gsoSeparationLowerBoundDeg,
  site,
} from '../src/engine/network/geometry';
import { lookAngles, observerEcef, type Vec3 } from '../src/engine/orbital/frames';

const D = Math.PI / 180;
/** A point `alt` km straight above the site (along its geodetic up). */
function above(lat: number, lon: number, alt: number): Vec3 {
  const o = observerEcef(lat, lon);
  return [
    o[0] + alt * Math.cos(lat * D) * Math.cos(lon * D),
    o[1] + alt * Math.cos(lat * D) * Math.sin(lon * D),
    o[2] + alt * Math.sin(lat * D),
  ];
}

describe('elevation', () => {
  it('agrees with lookAngles', () => {
    const r: Vec3 = [4000, 1500, 5000];
    expect(elevationDeg(site(48.85, 2.35), r)).toBeCloseTo(lookAngles(48.85, 2.35, r).el, 9);
  });
});

describe('GSO separation', () => {
  it('is zero for a satellite straight overhead on the equator (the arc passes through the zenith)', () => {
    expect(gsoSeparationDeg(site(0, 30), above(0, 30, 550))).toBeLessThan(0.01);
  });
  it('is zero for a satellite on the line of sight to a geostationary point', () => {
    const st = site(40, -100);
    const geo: Vec3 = [GEO_RADIUS_KM * Math.cos(-95 * D), GEO_RADIUS_KM * Math.sin(-95 * D), 0];
    const r: Vec3 = [0, 1, 2].map((j) => st.o[j]! + 0.03 * (geo[j]! - st.o[j]!)) as Vec3;
    expect(gsoSeparationDeg(st, r)).toBeLessThan(0.01);
  });
  it('at 60°N, a satellite overhead is 90° minus the arc’s highest elevation away', () => {
    // highest arc point, due south: on a sphere el = atan((cos φ − R/r) / sin φ); geodetic and spherical differ
    // by under 0.2° here
    const k = 6378.137 / GEO_RADIUS_KM;
    const elGeo = Math.atan((Math.cos(60 * D) - k) / Math.sin(60 * D)) / D;
    expect(gsoSeparationDeg(site(60, 10), above(60, 10, 550))).toBeCloseTo(90 - elGeo, 0);
  });
});

describe('GSO separation lower bound', () => {
  // seeded LCG so the sample is the same on every run
  let seed = 12345;
  const rand = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  const pairs = Array.from({ length: 4000 }, () => {
    const lat = -70 + 140 * rand(),
      lon = -180 + 360 * rand();
    const st = site(lat, lon);
    // a satellite at 550 km over a point within ±12° of the site, so most are above the horizon
    const r = above(lat + 24 * (rand() - 0.5), lon + 24 * (rand() - 0.5), 550);
    return { st, r };
  });
  it('never exceeds the full search, so skipping the search cannot change a link', () => {
    for (const { st, r } of pairs)
      expect(gsoSeparationLowerBoundDeg(st, r)).toBeLessThanOrEqual(gsoSeparationDeg(st, r) + 1e-9);
  });
  it('clears a 10° exclusion for most mid-latitude links without the search', () => {
    const mid = pairs.filter(({ st }) => Math.abs(Math.asin(st.up[2]) / D) > 30);
    const cleared = mid.filter(({ st, r }) => gsoSeparationLowerBoundDeg(st, r) >= 10).length;
    expect(cleared / mid.length).toBeGreaterThan(0.6);
  });
});

describe('beam footprint', () => {
  it('is one cell straight overhead', () => {
    expect(footprintCells(site(10, 10), above(10, 10, 550))).toBeCloseTo(1, 4); // geodetic up is not quite radial
  });
  it('matches the closed form at 25° elevation from 550 km', () => {
    // spherical triangle: off-nadir η = asin(R cos el / (R + h)); slant ρ = √((R+h)² − (R cos el)²) − R sin el
    const R = 6378.137,
      h = 550,
      el = 25 * D;
    const eta = Math.asin((R * Math.cos(el)) / (R + h));
    const rho = Math.sqrt((R + h) ** 2 - (R * Math.cos(el)) ** 2) - R * Math.sin(el);
    const expected = (rho / h) ** 2 / (Math.sin(el) * Math.cos(eta));
    // place the satellite at that elevation due north of an equatorial site, on the sphere of radius R + h
    const gamma = Math.PI / 2 - el - eta; // central angle
    const r: Vec3 = [(R + h) * Math.cos(gamma), 0, (R + h) * Math.sin(gamma)];
    const st = { o: [R, 0, 0] as Vec3, up: [1, 0, 0] as Vec3 };
    expect(elevationDeg(st, r)).toBeCloseTo(25, 9);
    expect(footprintCells(st, r)).toBeCloseTo(expected, 6);
    expect(expected).toBeGreaterThan(15); // Puchol: up to ~30 cells at maximum steering
  });
});
