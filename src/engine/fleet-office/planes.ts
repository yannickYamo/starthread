/** Orbital planes at a common epoch. Each satellite's right ascension of the ascending node
 * drifts under J2 at a rate set by its own altitude and inclination, so elements with different epochs are moved to
 * one instant before they are grouped; otherwise a plane smears by up to a degree per day of epoch spread. Grouping
 * is one-dimensional on the circle: a new plane starts wherever the sorted nodes leave a gap wider than the threshold. */
import { altitudeFromMeanMotion } from '../shells';

const J2 = 1.08262668e-3;
const R_E = 6378.137;
const MU = 398600.4418;
const TWO_PI = 2 * Math.PI;

/** Nodal regression (rad/s) of a near-circular orbit: dΩ/dt = −3/2 n J2 (R⊕/p)² cos i. */
export function nodalRate(altKm: number, inclRad: number, ecc = 0): number {
  const a = R_E + altKm;
  const n = Math.sqrt(MU / (a * a * a));
  const p = a * (1 - ecc * ecc);
  return -1.5 * n * J2 * (R_E / p) ** 2 * Math.cos(inclRad);
}

/** RAAN (rad, [0, 2π)) moved from its epoch to `atJd`. */
export function raanAt(
  nodeoRad: number,
  epochJd: number,
  altKm: number,
  inclRad: number,
  ecc: number,
  atJd: number,
): number {
  const r = nodeoRad + nodalRate(altKm, inclRad, ecc) * (atJd - epochJd) * 86400;
  return ((r % TWO_PI) + TWO_PI) % TWO_PI;
}

export interface Plane {
  /** mean RAAN at the common epoch, degrees */
  raanDeg: number;
  count: number;
  /** spread of the members' RAAN around the mean, degrees (max − min on the circle) */
  spreadDeg: number;
  indices: number[];
}

/** Group angles (degrees) on the circle: sorted, split at gaps wider than `gapDeg`, the wrap-around gap included. */
export function clusterCircular(values: { deg: number; i: number }[], gapDeg: number): Plane[] {
  if (values.length === 0) return [];
  const v = [...values].sort((a, b) => a.deg - b.deg);
  // start after the widest gap so no plane straddles the cut
  let widest = 0,
    start = 0;
  for (let k = 0; k < v.length; k++) {
    const next = k + 1 < v.length ? v[k + 1]!.deg : v[0]!.deg + 360;
    const gap = next - v[k]!.deg;
    if (gap > widest) {
      widest = gap;
      start = (k + 1) % v.length;
    }
  }
  const ordered = [...v.slice(start), ...v.slice(0, start).map((x) => ({ ...x, deg: x.deg + 360 }))];
  const planes: Plane[] = [];
  let cur: { deg: number; i: number }[] = [ordered[0]!];
  const flush = () => {
    const mean = cur.reduce((s, x) => s + x.deg, 0) / cur.length;
    planes.push({
      raanDeg: ((mean % 360) + 360) % 360,
      count: cur.length,
      spreadDeg: cur[cur.length - 1]!.deg - cur[0]!.deg,
      indices: cur.map((x) => x.i),
    });
  };
  for (let k = 1; k < ordered.length; k++) {
    if (ordered[k]!.deg - ordered[k - 1]!.deg > gapDeg) {
      flush();
      cur = [];
    }
    cur.push(ordered[k]!);
  }
  flush();
  return planes.sort((a, b) => a.raanDeg - b.raanDeg);
}

export interface FleetElements {
  count: number;
  epochJd: Float64Array;
  noKozai: Float32Array;
  ecco: Float32Array;
  inclo: Float32Array;
  nodeo: Float32Array;
}

/** The planes of one shell: its satellites on station (within `bandKm` of the shell's median altitude), nodes moved
 * to `atJd`, grouped with the gap threshold. Satellites off station are counted apart: they drift through planes. */
export function planesOf(
  f: FleetElements,
  indices: number[],
  atJd: number,
  opts: { bandKm?: number; gapDeg?: number } = {},
): { planes: Plane[]; onStation: number; offStation: number; medianAltKm: number } {
  const band = opts.bandKm ?? 25;
  const alts = indices.map((i) => altitudeFromMeanMotion(f.noKozai[i]!));
  const sorted = [...alts].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
  const on: { deg: number; i: number }[] = [];
  indices.forEach((i, k) => {
    if (Math.abs(alts[k]! - median) > band) return;
    const r = raanAt(f.nodeo[i]!, f.epochJd[i]!, alts[k]!, f.inclo[i]!, f.ecco[i]!, atJd);
    on.push({ deg: (r * 180) / Math.PI, i });
  });
  return {
    planes: clusterCircular(on, opts.gapDeg ?? 0.4),
    onStation: on.length,
    offStation: indices.length - on.length,
    medianAltKm: Math.round(median),
  };
}
