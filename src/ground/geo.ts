/** Placement on the drawn sphere: the orbital scene and the detail map both draw a sphere and treat latitude as a
 * spherical angle, so markers placed by address use these helpers (ART_DIRECTION §6, ADR-014). */
import type { Vec3 } from '../engine/orbital/frames';

export const R_THREE_KM = 6378.137;
/** A point on the drawn sphere (radius `R_THREE_KM`) at a longitude/latitude taken as spherical angles. Both engines
 * draw spheres and treat latitude as a spherical angle, so anything placed by address must use this, never the
 * geodetic ECEF vector: the two differ by up to 21 km in latitude, which is off-screen at street zoom. Physics (look
 * angles, candidates) keeps the geodetic observer in the worker. */
export function sphericalEcef(latDeg: number, lonDeg: number): Vec3 {
  const la = (latDeg * Math.PI) / 180,
    lo = (lonDeg * Math.PI) / 180;
  return [
    R_THREE_KM * Math.cos(la) * Math.cos(lo),
    R_THREE_KM * Math.cos(la) * Math.sin(lo),
    R_THREE_KM * Math.sin(la),
  ];
}

/** `sphericalEcef` lifted `altKm` above the drawn sphere: markers on the ground (sites, cells) at a small height. */
export function sphericalEcefAt(latDeg: number, lonDeg: number, altKm: number): Vec3 {
  const r = sphericalEcef(latDeg, lonDeg);
  const k = (R_THREE_KM + altKm) / R_THREE_KM;
  return [r[0] * k, r[1] * k, r[2] * k];
}
