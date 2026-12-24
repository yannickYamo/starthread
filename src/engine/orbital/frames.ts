/** Frame transforms used by the worker and the renderer. Units: km, km/s, radians. */
export const OMEGA_EARTH = 7.292115e-5; // rad/s
export const A_E = 6378.137,
  F_E = 1 / 298.257223563,
  E2 = F_E * (2 - F_E);
export type Vec3 = [number, number, number];

/** IAU-82 GMST (Vallado gstime), identical to satellite.js gstime. */
export function gmst(jdUt1: number): number {
  const t = (jdUt1 - 2451545.0) / 36525.0;
  let temp = -6.2e-6 * t ** 3 + 0.093104 * t ** 2 + (876600.0 * 3600 + 8640184.812866) * t + 67310.54841;
  temp = (((temp / 240.0) * Math.PI) / 180) % (2 * Math.PI);
  return temp < 0 ? temp + 2 * Math.PI : temp;
}

/** ECI (TEME) → ECEF for position and velocity. v_ecef = R·v_eci − ω × r_ecef. */
export function eciToEcef(r: Vec3, v: Vec3, theta: number): { r: Vec3; v: Vec3 } {
  const c = Math.cos(theta),
    s = Math.sin(theta);
  const re: Vec3 = [c * r[0] + s * r[1], -s * r[0] + c * r[1], r[2]];
  const rv: Vec3 = [c * v[0] + s * v[1], -s * v[0] + c * v[1], v[2]];
  // ω × r with ω = (0,0,Ω): (−Ω·y, Ω·x, 0)
  const ve: Vec3 = [rv[0] + OMEGA_EARTH * re[1], rv[1] - OMEGA_EARTH * re[0], rv[2]];
  return { r: re, v: ve };
}

export function observerEcef(latDeg: number, lonDeg: number, hKm = 0): Vec3 {
  const lat = (latDeg * Math.PI) / 180,
    lon = (lonDeg * Math.PI) / 180;
  const N = A_E / Math.sqrt(1 - E2 * Math.sin(lat) ** 2);
  return [
    (N + hKm) * Math.cos(lat) * Math.cos(lon),
    (N + hKm) * Math.cos(lat) * Math.sin(lon),
    (N * (1 - E2) + hKm) * Math.sin(lat),
  ];
}

/** Azimuth (deg, from north clockwise), elevation (deg), range (km) from an observer to an ECEF point. */
export function lookAngles(
  latDeg: number,
  lonDeg: number,
  rSat: Vec3,
  hKm = 0,
): { az: number; el: number; range: number } {
  const lat = (latDeg * Math.PI) / 180,
    lon = (lonDeg * Math.PI) / 180;
  const o = observerEcef(latDeg, lonDeg, hKm);
  const d: Vec3 = [rSat[0] - o[0], rSat[1] - o[1], rSat[2] - o[2]];
  const south = Math.sin(lat) * Math.cos(lon) * d[0] + Math.sin(lat) * Math.sin(lon) * d[1] - Math.cos(lat) * d[2];
  const east = -Math.sin(lon) * d[0] + Math.cos(lon) * d[1];
  const up = Math.cos(lat) * Math.cos(lon) * d[0] + Math.cos(lat) * Math.sin(lon) * d[1] + Math.sin(lat) * d[2];
  const range = Math.hypot(south, east, up);
  const el = (Math.asin(up / range) * 180) / Math.PI;
  const az = (((Math.atan2(-east, south) + Math.PI) * 180) / Math.PI) % 360;
  return { az, el, range };
}

/** Geodetic altitude (km) of an ECEF point on the WGS84 ellipsoid (iterative). */
export function geodeticAltitude(r: Vec3): number {
  const p = Math.hypot(r[0], r[1]);
  let lat = Math.atan2(r[2], p * (1 - E2));
  let h = 0;
  for (let i = 0; i < 5; i++) {
    const N = A_E / Math.sqrt(1 - E2 * Math.sin(lat) ** 2);
    h = p / Math.cos(lat) - N;
    lat = Math.atan2(r[2], p * (1 - (E2 * N) / (N + h)));
  }
  return h;
}

/** Geodetic latitude, longitude (degrees) and altitude (km) of an ECEF point, WGS84, Bowring's one-step iteration. */
export function geodetic(r: Vec3): { lat: number; lon: number; altKm: number } {
  const [x, y, z] = r;
  const lon = Math.atan2(y, x);
  const p = Math.hypot(x, y);
  const e2 = E2;
  let lat = Math.atan2(z, p * (1 - e2));
  for (let k = 0; k < 3; k++) {
    const sin = Math.sin(lat);
    const N = A_E / Math.sqrt(1 - e2 * sin * sin);
    lat = Math.atan2(z + e2 * N * sin, p);
  }
  const sin = Math.sin(lat);
  const N = A_E / Math.sqrt(1 - e2 * sin * sin);
  // near the poles p/cos(lat) is 0/0; the vertical form is exact there
  const altKm = Math.abs(lat) < 1.4 ? p / Math.cos(lat) - N : Math.abs(z) / Math.abs(sin) - N * (1 - e2);
  return { lat: (lat * 180) / Math.PI, lon: (lon * 180) / Math.PI, altKm };
}
