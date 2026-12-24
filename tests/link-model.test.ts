/** The link formulation's new constraints (ADR-016 §2-3, §6), on problems small enough to solve by hand. */
import { describe, expect, it } from 'vitest';
import {
  checkConservation,
  linksFromRows,
  objective,
  type Allocation,
  type Problem,
} from '../src/engine/network/model';
import { solveGreedy, solvePriority } from '../src/engine/network/greedy';

/** One gateway with ample capacity seen by every satellite; cells × satellites as given. */
function problem(o: {
  demand: number[];
  rows: number[][];
  share: number[][];
  sats: number;
  beams?: number;
  beamCap?: number;
  maxBeamsPerCell?: number;
  linkEl?: number[];
}): Problem {
  return {
    demand: Float64Array.from(o.demand),
    weight: Float64Array.from(o.demand.map(() => 1)),
    beams: new Float64Array(o.sats).fill(o.beams ?? 1),
    beamCap: new Float64Array(o.sats).fill(o.beamCap ?? 12),
    background: new Float64Array(o.sats),
    gwCap: Float64Array.from([1e6]),
    ...linksFromRows(o.rows, o.share),
    ...(o.linkEl ? { linkEl: Float32Array.from(o.linkEl) } : {}),
    feeder: new Uint8Array(o.sats).fill(1),
    laser: [],
    maxHops: 2,
    maxBeamsPerCell: o.maxBeamsPerCell ?? Infinity,
  };
}

describe('per-link beam sharing', () => {
  it('a link shared three ways carries at most a third of the beam, and one beam serves three such cells', () => {
    const p = problem({ demand: [12, 12, 12], rows: [[0], [0], [0]], share: [[3], [3], [3]], sats: 1 });
    const { allocation } = solveGreedy(p);
    expect(objective(p, allocation)).toBeCloseTo(12, 9); // 3 cells × 12/3
    expect(Array.from(allocation.a)).toEqual([4, 4, 4]);
    expect(checkConservation(p, allocation)).toEqual([]);
  });
  it('a whole-beam link and a half-beam link compete for one beam: whichever is served first decides', () => {
    // cell 0 (demand 12, share 1) needs the whole beam; cell 1 (demand 6, share 2) needs half of it
    const p = problem({ demand: [12, 6], rows: [[0], [0]], share: [[1], [2]], sats: 1 });
    expect(objective(p, solveGreedy(p, [0, 1]).allocation)).toBeCloseTo(12, 9); // cell 1 then finds no beam left
    expect(objective(p, solveGreedy(p, [1, 0]).allocation)).toBeCloseTo(6, 9); // half a beam left: not enough for cell 0
  });
});

describe('beams per cell', () => {
  it('caps how many satellites serve one cell', () => {
    const rows = [[0, 1, 2]];
    const free = problem({ demand: [10], rows, share: [[1, 1, 1]], sats: 3, beamCap: 3 });
    const capped = { ...free, maxBeamsPerCell: 2 };
    expect(objective(free, solveGreedy(free).allocation)).toBeCloseTo(9, 9); // three beams of 3
    const al = solveGreedy(capped).allocation;
    expect(objective(capped, al)).toBeCloseTo(6, 9); // two beams of 3
    expect(checkConservation(capped, al)).toEqual([]);
  });
});

describe('the checker catches the new violations', () => {
  const p = problem({ demand: [12, 12], rows: [[0], [0]], share: [[2], [2]], sats: 1, maxBeamsPerCell: 1 });
  const ok: Allocation = {
    a: Float64Array.from([6, 6]),
    b: Float64Array.from([1, 1]),
    y: Float64Array.from([12]),
    f: new Float64Array(0),
  };
  it('accepts a feasible allocation', () => expect(checkConservation(p, ok)).toEqual([]));
  it('traffic above a shared link’s cap', () =>
    expect(checkConservation(p, { ...ok, a: Float64Array.from([7, 5]) })).toContain(
      'traffic without assigned beam or above per-beam share',
    ));
  it('more beam fractions than beams', () => {
    const q = { ...p, share: Float64Array.from([1, 2]) }; // 1 + 1/2 beams on a one-beam satellite
    expect(checkConservation(q, { ...ok, a: Float64Array.from([6, 6]) })).toContain('beam occupancy exceeded');
  });
  it('more beams on a cell than the cap', () => {
    const q = problem({ demand: [12], rows: [[0, 1]], share: [[1, 1]], sats: 2, maxBeamsPerCell: 1 });
    const al: Allocation = {
      a: Float64Array.from([6, 6]),
      b: Float64Array.from([1, 1]),
      y: Float64Array.from([6, 6]),
      f: new Float64Array(0),
    };
    expect(checkConservation(q, al)).toContain('beams per cell exceeded');
  });
});

describe('Puchol’s priorities', () => {
  // one satellite with one beam; cell 0 sees it high (80°), cell 1 low (30°)
  const p = problem({ demand: [12, 12], rows: [[0], [0]], share: [[1], [1]], sats: 1, linkEl: [80, 30] });
  it('nadir first serves the cell under the satellite', () => {
    expect(Array.from(solvePriority(p, 'nadir').allocation.a)).toEqual([12, 0]);
  });
  it('maximum slant first serves the cell at the edge of coverage', () => {
    expect(Array.from(solvePriority(p, 'slant').allocation.a)).toEqual([0, 12]);
  });
  it('both pass the checker', () => {
    for (const m of ['nadir', 'slant'] as const)
      expect(checkConservation(p, solvePriority(p, m).allocation)).toEqual([]);
  });
});

describe('a satellite’s own feeder capacity', () => {
  // three cells of demand 10; satellite 0 has 4 beams of 10 (one per cell) and sees two gateways of 100 each
  const base = (): Problem => ({
    ...problem({ demand: [10, 10, 10], rows: [[0], [0], [0]], share: [[1], [1], [1]], sats: 1, beams: 4, beamCap: 10 }),
    gwCap: Float64Array.from([100, 100]),
    feeder: Uint8Array.from([1, 1]),
  });
  it('caps what it sends down across all its gateways: 25, not 30', () => {
    const p = { ...base(), feederCap: Float64Array.from([25]) };
    const al = solveGreedy(p).allocation;
    expect(objective(p, al)).toBeCloseTo(25, 9);
    expect(checkConservation(p, al)).toEqual([]);
    expect(objective(base(), solveGreedy(base()).allocation)).toBeCloseTo(30, 9); // uncapped
  });
  it('counts traffic relayed to it by laser', () => {
    // satellite 1 serves the cells but sees no gateway; it relays to satellite 0, whose feeder carries 25 at most
    const p: Problem = {
      ...problem({
        demand: [10, 10, 10],
        rows: [[1], [1], [1]],
        share: [[1], [1], [1]],
        sats: 2,
        beams: 4,
        beamCap: 10,
      }),
      gwCap: Float64Array.from([100]),
      feeder: Uint8Array.from([1, 0]),
      laser: [{ from: 1, to: 0, cap: 1000 }],
      feederCap: Float64Array.from([25, 25]),
    };
    const al = solveGreedy(p).allocation;
    expect(objective(p, al)).toBeCloseTo(25, 9);
    expect(checkConservation(p, al)).toEqual([]);
  });
  it('the checker catches an overflow', () => {
    const p = { ...base(), feederCap: Float64Array.from([25]) };
    const al: Allocation = {
      a: Float64Array.from([10, 10, 10]),
      b: Float64Array.from([1, 1, 1]),
      y: Float64Array.from([15, 15]),
      f: new Float64Array(0),
    };
    expect(checkConservation(p, al)).toContain('satellite feeder capacity exceeded');
    expect(checkConservation(base(), al)).toEqual([]);
  });
});
