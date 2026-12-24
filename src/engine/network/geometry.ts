/** Link geometry for the capacity model (ADR-016 §4): the elevation of a satellite from a ground site, its angular
 * separation from the geostationary arc as seen from that site (GSO protection), and how many res-5 cells its beam
 * covers there (beam spread). Plain vector maths on ECEF km, cheap enough for a country's links in a worker. */
import { observerEcef, type Vec3 } from '../orbital/frames';

/** Radius of the geostationary orbit, km. */
export const GEO_RADIUS_KM = 42164.17;
const DEG = 180 / Math.PI;

/** A ground site prepared once: its ECEF position and the geodetic up vector (the same frame as `lookAngles`). */
export interface Site {
  o: Vec3;
  up: Vec3;
}

export function site(latDeg: number, lonDeg: number): Site {
  const lat = latDeg / DEG,
    lon = lonDeg / DEG;
  return {
    o: observerEcef(latDeg, lonDeg),
    up: [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)],
  };
}

/** Elevation (degrees) of an ECEF point from a site; agrees with `lookAngles(...).el`. */
export function elevationDeg(st: Site, r: Vec3): number {
  const dx = r[0] - st.o[0],
    dy = r[1] - st.o[1],
    dz = r[2] - st.o[2];
  return Math.asin((dx * st.up[0] + dy * st.up[1] + dz * st.up[2]) / Math.hypot(dx, dy, dz)) * DEG;
}

/** Cosine of the angle at the site between the direction to the satellite and to the GEO point at longitude λ. */
function cosToGeo(st: Site, ux: number, uy: number, uz: number, lam: number): number {
  const gx = GEO_RADIUS_KM * Math.cos(lam) - st.o[0],
    gy = GEO_RADIUS_KM * Math.sin(lam) - st.o[1],
    gz = -st.o[2];
  return (ux * gx + uy * gy + uz * gz) / Math.hypot(gx, gy, gz);
}

/** The coarse scan's 91 steps of 2°, as cosines and sines, so each sample is a rotation instead of two trig calls. */
const STEP = 2 / DEG;
const SCAN_COS = Float64Array.from({ length: 91 }, (_, j) => Math.cos((j - 45) * STEP));
const SCAN_SIN = Float64Array.from({ length: 91 }, (_, j) => Math.sin((j - 45) * STEP));

/** Smallest angle (degrees) at the site between the satellite and any point of the geostationary arc. A coarse scan
 * over ±90° of the site's longitude finds the nearest arc point to 2°; a golden-section search refines it. With
 * `stopBelowDeg`, the scan returns as soon as one arc point is closer than that (the minimum can only be smaller). */
export function gsoSeparationDeg(st: Site, r: Vec3, stopBelowDeg = -1): number {
  const dx = r[0] - st.o[0],
    dy = r[1] - st.o[1],
    dz = r[2] - st.o[2];
  const n = Math.hypot(dx, dy, dz);
  const ux = dx / n,
    uy = dy / n,
    uz = dz / n;
  const lon0 = Math.atan2(st.o[1], st.o[0]);
  const c0 = Math.cos(lon0),
    s0 = Math.sin(lon0);
  const gz = -st.o[2];
  const stopCos = stopBelowDeg > 0 ? Math.cos(stopBelowDeg / DEG) : 2;
  let best = lon0,
    bestCos = -2;
  for (let j = 0; j < 91; j++) {
    const gx = GEO_RADIUS_KM * (c0 * SCAN_COS[j]! - s0 * SCAN_SIN[j]!) - st.o[0],
      gy = GEO_RADIUS_KM * (s0 * SCAN_COS[j]! + c0 * SCAN_SIN[j]!) - st.o[1];
    const c = (ux * gx + uy * gy + uz * gz) / Math.hypot(gx, gy, gz);
    if (c > stopCos) return Math.acos(Math.min(1, c)) * DEG;
    if (c > bestCos) {
      bestCos = c;
      best = lon0 + (j - 45) * STEP;
    }
  }
  let lo = best - STEP,
    hi = best + STEP;
  const g = (Math.sqrt(5) - 1) / 2;
  for (let i = 0; i < 30; i++) {
    const a = hi - g * (hi - lo),
      b = lo + g * (hi - lo);
    if (cosToGeo(st, ux, uy, uz, a) > cosToGeo(st, ux, uy, uz, b)) hi = b;
    else lo = a;
  }
  const c = Math.max(bestCos, cosToGeo(st, ux, uy, uz, (lo + hi) / 2));
  return Math.acos(Math.min(1, c)) * DEG;
}

/** A lower bound (degrees) on `gsoSeparationDeg`, in a few operations: every direction from the site to the
 * geostationary circle has its z component between -o_z / d_min and -o_z / d_max (the nearest and farthest circle
 * points), and the angle between two directions is at least the difference of their arcsines of z. When this bound
 * clears the exclusion the full search cannot fail it, so `linkFor` skips the search for most satellites. */
export function gsoSeparationLowerBoundDeg(st: Site, r: Vec3): number {
  const dx = r[0] - st.o[0],
    dy = r[1] - st.o[1],
    dz = r[2] - st.o[2];
  const decSat = Math.asin(dz / Math.hypot(dx, dy, dz));
  const rxy = Math.hypot(st.o[0], st.o[1]),
    oz = st.o[2];
  const near = Math.hypot(GEO_RADIUS_KM - rxy, oz),
    far = Math.hypot(GEO_RADIUS_KM + rxy, oz);
  const a = Math.asin(-oz / near),
    b = Math.asin(-oz / far);
  const lo = Math.min(a, b),
    hi = Math.max(a, b);
  return (decSat < lo ? lo - decSat : decSat > hi ? decSat - hi : 0) * DEG;
}

/** How many cells one beam covers on this link: about `nadirCells` at nadir (Puchol: "just over one H3 cell"),
 * stretched off nadir by the slant range squared over the altitude squared, the ground obliquity (1 / sin el) and
 * a phased array's broadening when steered (1 / cos η, η the off-nadir angle at the satellite). */
export function footprintCells(st: Site, r: Vec3, nadirCells = 1): number {
  const dx = st.o[0] - r[0],
    dy = st.o[1] - r[1],
    dz = st.o[2] - r[2];
  const rho = Math.hypot(dx, dy, dz);
  const rs = Math.hypot(r[0], r[1], r[2]);
  const h = rs - Math.hypot(st.o[0], st.o[1], st.o[2]); // the site's own radius: straight overhead, ρ = h
  const cosEta = -(dx * r[0] + dy * r[1] + dz * r[2]) / (rho * rs);
  const sinEl = Math.sin(elevationDeg(st, r) / DEG);
  if (sinEl <= 0 || cosEta <= 0) return Infinity;
  return Math.max(1, (nadirCells * (rho / h) ** 2) / (sinEl * cosEta));
}
