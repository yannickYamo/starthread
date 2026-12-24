/** Scenario export: the browser writes the same JSON the Python side reads (`alloc/scenario.py`), with
 * the metadata that produced the slot's problem, so a result on screen can be re-solved by the reference, compared,
 * and checked by the independent conservation checker. */
import type { Allocation, Problem } from './model';
import { objective, jain, checkConservation, linkCells, linksFromRows } from './model';

export interface ScenarioMeta {
  modelVersion: string;
  assumptionSet: string;
  fleetBuildMs: number;
  constellation: string;
  region: string | null;
  place: { lat: number; lon: number };
  whatIf: { maskDeg: number; disabledGateways: string[]; demandMultiplier: number };
  slotStartMs: number;
}

/** Schema 3 (ADR-016): sparse, with per-link beam sharing. Eligibility and feeder visibility are index lists per row,
 * `shareRows` runs parallel to `eligRows`, laser edges and allocations are triples. Schema 2 (one global `tdm`, no
 * cap) still loads: every link shares a beam `tdm` ways. */
export interface ScenarioFile {
  schema: 2 | 3;
  exportedAt: string;
  meta: ScenarioMeta;
  problem: {
    counts: { cells: number; satellites: number; gateways: number };
    demand: number[];
    weight: number[];
    beams: number[];
    beamCap: number[];
    background: number[];
    gwCap: number[];
    /** per cell, the indices of the satellites that may serve it */
    eligRows: number[][];
    /** per cell, parallel to eligRows: how many cells one beam serves on that link (schema 3) */
    shareRows?: number[][];
    /** at most this many beams on one cell; null when uncapped (schema 3) */
    maxBeamsPerCell?: number | null;
    /** per cell, parallel to eligRows: the link budget's rate factor (optional; absent = 1, ADR-017) */
    rateRows?: number[][];
    /** per satellite, what its own feeders carry in total (schema 3, optional) */
    feederCap?: number[];
    /** per satellite, the indices of the gateways it sees */
    feederRows: number[][];
    /** [from, to, capacity] */
    laser: [number, number, number][];
    /** schema 2: every link shares a beam this many ways */
    tdm?: number;
    maxHops: number;
  };
  allocations: Record<string, SparseAllocation>;
  browserResults: Record<string, { objective: number; jain: number; violations: string[] }>;
}

export interface SparseAllocation {
  /** [cell, satellite, traffic] for every non-zero entry */
  a: [number, number, number][];
  /** [cell, satellite] for every occupied beam */
  b: [number, number][];
  /** [satellite, gateway, flow] */
  y: [number, number, number][];
  /** [from, to, flow] */
  f: [number, number, number][];
}

/** The indices of the non-zero entries of each row of a row-major matrix. */
function rows(m: ArrayLike<number>, nRows: number, nCols: number): number[][] {
  const out: number[][] = [];
  for (let r = 0; r < nRows; r++) {
    const row: number[] = [];
    for (let c = 0; c < nCols; c++) if (m[r * nCols + c]) row.push(c);
    out.push(row);
  }
  return out;
}

/** Per cell, the values of its links (satellite indices or shares). */
function perCell(p: Problem, values: ArrayLike<number>): number[][] {
  const out: number[][] = [];
  for (let c = 0; c < p.demand.length; c++)
    out.push(Array.from({ length: p.cellStart[c + 1]! - p.cellStart[c]! }, (_, k) => values[p.cellStart[c]! + k]!));
  return out;
}

/** [cell, satellite, value] for every link with a non-zero value. */
function linkTriples(p: Problem, v: Float64Array): [number, number, number][] {
  const cell = linkCells(p);
  const out: [number, number, number][] = [];
  for (let l = 0; l < v.length; l++) if (v[l]! > 0) out.push([cell[l]!, p.linkSat[l]!, v[l]!]);
  return out;
}

export function sparseAllocation(p: Problem, al: Allocation): SparseAllocation {
  const S = p.beams.length,
    G = p.gwCap.length;
  const y: [number, number, number][] = [];
  for (let s = 0; s < S; s++) for (let g = 0; g < G; g++) if (al.y[s * G + g]! > 0) y.push([s, g, al.y[s * G + g]!]);
  return {
    a: linkTriples(p, al.a),
    b: linkTriples(p, al.b).map(([c, s]) => [c, s]),
    y,
    f: p.laser.map((e, idx) => [e.from, e.to, al.f[idx] ?? 0] as [number, number, number]).filter((x) => x[2] > 0),
  };
}

export function exportScenario(p: Problem, allocations: Record<string, Allocation>, meta: ScenarioMeta): ScenarioFile {
  const C = p.demand.length,
    S = p.beams.length,
    G = p.gwCap.length;
  const file: ScenarioFile = {
    schema: 3,
    exportedAt: new Date().toISOString(),
    meta,
    problem: {
      counts: { cells: C, satellites: S, gateways: G },
      demand: Array.from(p.demand),
      weight: Array.from(p.weight),
      beams: Array.from(p.beams),
      beamCap: Array.from(p.beamCap),
      background: Array.from(p.background),
      gwCap: Array.from(p.gwCap),
      eligRows: perCell(p, p.linkSat),
      shareRows: perCell(p, p.share),
      maxBeamsPerCell: Number.isFinite(p.maxBeamsPerCell) ? p.maxBeamsPerCell : null,
      ...(p.feederCap ? { feederCap: Array.from(p.feederCap) } : {}),
      ...(p.linkRate ? { rateRows: perCell(p, p.linkRate) } : {}),
      feederRows: rows(p.feeder, S, G),
      laser: p.laser.map((e) => [e.from, e.to, e.cap]),
      maxHops: p.maxHops,
    },
    allocations: {},
    browserResults: {},
  };
  for (const [name, al] of Object.entries(allocations)) {
    file.allocations[name] = sparseAllocation(p, al);
    file.browserResults[name] = {
      objective: objective(p, al),
      jain: jain(p, al),
      violations: checkConservation(p, al),
    };
  }
  return file;
}

/** The problem a scenario file describes, rebuilt for the browser's solvers (the inverse of `exportScenario`). */
export function problemFromScenario(f: ScenarioFile['problem']): Problem {
  const { satellites: S, gateways: G } = f.counts;
  const feeder = new Uint8Array(S * G);
  f.feederRows.forEach((row, s) => row.forEach((g) => (feeder[s * G + g] = 1)));
  return {
    demand: Float64Array.from(f.demand),
    weight: Float64Array.from(f.weight),
    beams: Float64Array.from(f.beams),
    beamCap: Float64Array.from(f.beamCap),
    background: Float64Array.from(f.background),
    gwCap: Float64Array.from(f.gwCap),
    ...linksFromRows(f.eligRows, f.shareRows ?? f.tdm ?? 1),
    feeder,
    ...(f.feederCap ? { feederCap: Float64Array.from(f.feederCap) } : {}),
    laser: f.laser.map(([from, to, cap]) => ({ from, to, cap })),
    maxHops: f.maxHops,
    maxBeamsPerCell: f.maxBeamsPerCell ?? Infinity,
    ...(f.rateRows ? { linkRate: Float32Array.from(f.rateRows.flat()) } : {}),
  };
}
