import { describe, it, expect } from 'vitest';
import { exportScenario, problemFromScenario } from '../src/engine/network/scenario';
import { solveGreedy } from '../src/engine/network/greedy';
import { linksFromRows, objective, type Problem } from '../src/engine/network/model';

/** The hand-checked toy from the Python spike: four cells, three satellites, two gateways, sat 2 reached by laser. */
function toy(): Problem {
  return {
    demand: Float64Array.from([4, 4, 4, 4]),
    weight: Float64Array.from([1, 1, 1, 1]),
    beams: Float64Array.from([2, 2, 2]),
    beamCap: Float64Array.from([3, 3, 3]),
    background: Float64Array.from([0, 0, 0]),
    gwCap: Float64Array.from([10, 10]),
    ...linksFromRows(
      [
        [0, 1],
        [0, 1, 2],
        [0, 2],
        [1, 2],
      ],
      1,
    ),
    feeder: Uint8Array.from([1, 0, 0, 1, 0, 0]),
    laser: [{ from: 2, to: 0, cap: 5 }],
    maxHops: 2,
    maxBeamsPerCell: Infinity,
  };
}
const meta = {
  modelVersion: 'test',
  assumptionSet: 'test',
  fleetBuildMs: 0,
  constellation: 'starlink',
  region: null,
  place: { lat: 0, lon: 0 },
  whatIf: { maskDeg: 25, disabledGateways: [], demandMultiplier: 1 },
  slotStartMs: 0,
};

describe('scenario export', () => {
  it('writes the problem sparsely and the allocation as non-zero triples that pass the checker', () => {
    const p = toy();
    const { allocation } = solveGreedy(p);
    const f = exportScenario(p, { greedy: allocation }, meta);
    expect(f.schema).toBe(3);
    expect(f.problem.shareRows).toEqual([
      [1, 1],
      [1, 1, 1],
      [1, 1],
      [1, 1],
    ]);
    expect(f.problem.maxBeamsPerCell).toBeNull(); // uncapped is written as null, not Infinity
    expect(f.problem.counts).toEqual({ cells: 4, satellites: 3, gateways: 2 });
    expect(f.problem.eligRows).toEqual([
      [0, 1],
      [0, 1, 2],
      [0, 2],
      [1, 2],
    ]);
    expect(f.problem.feederRows).toEqual([[0], [1], []]);
    expect(f.problem.laser).toEqual([[2, 0, 5]]);
    const g = f.allocations['greedy']!;
    expect(g.a.every(([, , v]) => v > 0)).toBe(true);
    expect(g.b.length).toBe(g.a.length); // one occupied beam per served link
    const served = g.a.reduce((acc, [, , v]) => acc + v, 0);
    expect(served).toBeCloseTo(f.browserResults['greedy']!.objective, 9);
    expect(f.browserResults['greedy']!.violations).toEqual([]);
    expect(JSON.stringify(f).length).toBeLessThan(1700);
  });
  it('round-trips: the problem read back from its export re-solves to the same objective', () => {
    const p = { ...toy(), share: Float64Array.from([1, 2, 1, 1, 3, 1, 1, 2, 1]), maxBeamsPerCell: 2 };
    const { allocation } = solveGreedy(p);
    const f = exportScenario(p, { greedy: allocation }, meta);
    const q = problemFromScenario(JSON.parse(JSON.stringify(f.problem)) as typeof f.problem);
    expect(Array.from(q.share)).toEqual(Array.from(p.share));
    expect(q.maxBeamsPerCell).toBe(2);
    expect(objective(q, solveGreedy(q).allocation)).toBeCloseTo(f.browserResults['greedy']!.objective, 12);
  });
});
