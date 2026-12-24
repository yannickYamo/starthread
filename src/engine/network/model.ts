/** One 15-second slot of the allocation problem (ADR-016), the same formulation as
 * `pipeline/starthread_pipeline/alloc/model.py`, so the browser heuristics and the OR-Tools reference solve the
 * same feasible set. Units are whatever the assumption set says (Mbps in the shipped sets).
 *
 *  cells     C demand cells: demand[c], weight[c] ≥ 0
 *  sats      S satellites: beams[s], beamCap[s] per beam, background[s] already carried
 *  gateways  G gateways: gwCap[g]
 *  links     the eligible (cell, satellite) pairs (mask, GSO arc), grouped by cell: cell c owns links
 *            cellStart[c] .. cellStart[c+1]-1, link l reaches satellite linkSat[l]
 *  share     per link, how many cells one beam serves there (TDM × beam spread): traffic ≤ beamCap / share, and the
 *            link occupies 1 / share of a beam
 *  feeder    S×G  satellite s sees gateway g (direct feeder)
 *  feederCap S    optional: what satellite s's own feeder antennas can send down, over all its gateways (Puchol: two
 *            Ka antennas, ~20 Gbps); absent = bounded only by the gateways
 *  laser     directed edges (from, to, cap); a route may use at most maxHops of them
 *  maxBeamsPerCell  at most this many beams on one cell (Infinity when uncapped)
 *  linkRate  optional, per link in (0, 1] (ADR-017): the link budget's beam rate over the ceiling; traffic on the link
 *            ≤ beamCap · linkRate / share. Absent = 1 */

export interface LaserEdge {
  from: number;
  to: number;
  cap: number;
}

export interface Problem {
  demand: Float64Array;
  weight: Float64Array;
  beams: Float64Array;
  beamCap: Float64Array;
  background: Float64Array;
  gwCap: Float64Array;
  /** length C + 1 */
  cellStart: Int32Array;
  /** length L */
  linkSat: Int32Array;
  /** length L, ≥ 1 */
  share: Float64Array;
  /** length L, the satellite's elevation from the cell in degrees: for priority orders and diagnostics only */
  linkEl?: Float32Array;
  /** row-major S×G */
  feeder: Uint8Array;
  /** per satellite, the most its direct feeders carry in total; absent or Infinity = uncapped */
  feederCap?: Float64Array;
  laser: LaserEdge[];
  maxHops: number;
  maxBeamsPerCell: number;
  linkRate?: Float32Array;
}

export interface Allocation {
  /** traffic per link */
  a: Float64Array;
  /** beam assignment per link, 0/1 */
  b: Float64Array;
  /** S×G direct feeder flow */
  y: Float64Array;
  /** laser flow per edge index */
  f: Float64Array;
}

export const C = (p: Problem): number => p.demand.length;
export const S = (p: Problem): number => p.beams.length;
export const G = (p: Problem): number => p.gwCap.length;
export const L = (p: Problem): number => p.linkSat.length;

/** The most one beam carries for its cell on link l to satellite s: beamCap · linkRate / share. */
export const linkCap = (p: Problem, l: number, s: number): number =>
  (p.beamCap[s]! * (p.linkRate ? p.linkRate[l]! : 1)) / p.share[l]!;

/** The cell each link belongs to. */
export function linkCells(p: Problem): Int32Array {
  const out = new Int32Array(L(p));
  for (let c = 0; c < C(p); c++) out.fill(c, p.cellStart[c], p.cellStart[c + 1]);
  return out;
}

/** The link from cell c to satellite s, or -1 when they are not linked. */
export function linkOf(p: Problem, c: number, s: number): number {
  for (let l = p.cellStart[c]!; l < p.cellStart[c + 1]!; l++) if (p.linkSat[l] === s) return l;
  return -1;
}

/** Links from rows of eligible satellites per cell, every link sharing a beam `share` ways (one global TDM factor). */
export function linksFromRows(
  rows: number[][],
  share: number | number[][],
): Pick<Problem, 'cellStart' | 'linkSat' | 'share'> {
  const cellStart = new Int32Array(rows.length + 1);
  rows.forEach((r, c) => (cellStart[c + 1] = cellStart[c]! + r.length));
  return {
    cellStart,
    linkSat: Int32Array.from(rows.flat()),
    share: Float64Array.from(typeof share === 'number' ? rows.flat().map(() => share) : share.flat()),
  };
}

export function served(p: Problem, al: Allocation): Float64Array {
  const out = new Float64Array(C(p));
  for (let c = 0; c < C(p); c++)
    for (let l = p.cellStart[c]!; l < p.cellStart[c + 1]!; l++) out[c] = out[c]! + al.a[l]!;
  return out;
}

/** Weighted served demand, capped at demand: the one objective both heuristics and the reference maximise. */
export function objective(p: Problem, al: Allocation): number {
  const sv = served(p, al);
  let o = 0;
  for (let c = 0; c < C(p); c++) o += p.weight[c]! * Math.min(p.demand[c]!, sv[c]!);
  return o;
}

/** Jain's fairness index of served/demand across cells. */
export function jain(p: Problem, al: Allocation): number {
  const sv = served(p, al);
  let sum = 0,
    sq = 0;
  for (let c = 0; c < C(p); c++) {
    const x = sv[c]! / Math.max(p.demand[c]!, 1e-9);
    sum += x;
    sq += x * x;
  }
  return sq > 0 ? (sum * sum) / (C(p) * sq) : 0;
}

/** Cell-side constraints: demand, per-beam share, beam occupancy, beams per cell, satellite capacity. */
function checkCells(p: Problem, al: Allocation, tol: number, bad: string[]): { carried: Float64Array } {
  const sv = served(p, al);
  if (sv.some((v, c) => v > p.demand[c]! + tol)) bad.push('served > demand');
  let aboveShare = false,
    cellCapped = false;
  const beamsUsed = new Float64Array(S(p));
  const carried = Float64Array.from(p.background);
  for (let c = 0; c < C(p); c++) {
    let cellBeams = 0;
    for (let l = p.cellStart[c]!; l < p.cellStart[c + 1]!; l++) {
      const s = p.linkSat[l]!;
      if (al.a[l]! > linkCap(p, l, s) * al.b[l]! + tol) aboveShare = true;
      beamsUsed[s] = beamsUsed[s]! + al.b[l]! / p.share[l]!;
      carried[s] = carried[s]! + al.a[l]!;
      cellBeams += al.b[l]!;
    }
    if (cellBeams > p.maxBeamsPerCell + tol) cellCapped = true;
  }
  if (aboveShare) bad.push('traffic without assigned beam or above per-beam share');
  if (beamsUsed.some((v, s) => v > p.beams[s]! + tol)) bad.push('beam occupancy exceeded');
  if (cellCapped) bad.push('beams per cell exceeded');
  if (carried.some((v, s) => v > p.beams[s]! * p.beamCap[s]! + tol))
    bad.push('satellite capacity exceeded (incl. background)');
  return { carried };
}

/** Feeder-side constraints: visibility, gateway capacity, laser capacity, flow conservation at every satellite. */
function checkFeeders(p: Problem, al: Allocation, carried: Float64Array, tol: number, bad: string[]): void {
  const m = S(p),
    k = G(p);
  const gwUsed = new Float64Array(k);
  const yOut = new Float64Array(m);
  let feederWithoutVis = false;
  for (let s = 0; s < m; s++)
    for (let g = 0; g < k; g++) {
      const v = al.y[s * k + g]!;
      if (v > 0 && !p.feeder[s * k + g]) feederWithoutVis = true;
      gwUsed[g] = gwUsed[g]! + v;
      yOut[s] = yOut[s]! + v;
    }
  if (feederWithoutVis) bad.push('direct feeder without visibility');
  if (p.feederCap && yOut.some((v, s) => v > p.feederCap![s]! + tol)) bad.push('satellite feeder capacity exceeded');
  if (gwUsed.some((v, g) => v > p.gwCap[g]! + tol)) bad.push('gateway capacity exceeded');
  const inflow = new Float64Array(m),
    outflow = new Float64Array(m);
  p.laser.forEach((e, idx) => {
    const fl = al.f[idx] ?? 0;
    if (fl > e.cap + tol) bad.push(`laser ${e.from}->${e.to} over capacity`);
    outflow[e.from] = outflow[e.from]! + fl;
    inflow[e.to] = inflow[e.to]! + fl;
  });
  for (let s = 0; s < m; s++)
    if (Math.abs(carried[s]! + inflow[s]! - yOut[s]! - outflow[s]!) > 1e-4)
      bad.push('flow not conserved at a satellite');
}

/** Every constraint of the formulation; returns the names of the violated ones (empty = feasible). Mirrors the Python
 * checker, so an allocation exported from either side can be checked by the other. */
export function checkConservation(p: Problem, al: Allocation, tol = 1e-6): string[] {
  if (al.a.length !== L(p) || al.b.length !== L(p) || al.y.length !== S(p) * G(p) || al.f.length !== p.laser.length)
    return ['allocation dimensions'];
  if ([al.a, al.b, al.y, al.f].some((arr) => arr.some((x) => !Number.isFinite(x) || x < -tol)))
    return ['invalid allocation value'];
  if (al.b.some((x) => Math.min(Math.abs(x), Math.abs(1 - x)) > tol)) return ['nonbinary beam assignment'];
  const bad: string[] = [];
  const { carried } = checkCells(p, al, tol, bad);
  checkFeeders(p, al, carried, tol, bad);
  return [...new Set(bad)];
}
