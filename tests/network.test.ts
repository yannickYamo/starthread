import { describe, it, expect } from 'vitest';
import { checkConservation, linksFromRows, objective, type Problem } from '../src/engine/network/model';
import { solveGreedy, solveDemandAware, InfeasibleError, GreedyState } from '../src/engine/network/greedy';

/** The same toy as pipeline/tests/test_alloc.py: 4 cells, 3 satellites, 2 gateways; satellite 2 has no gateway. */
function toy(
  o: Partial<{
    gwCap: number[];
    background: number[];
    laser: [number, number, number][];
    elig: number[][];
    demand: number[];
    weight: number[];
    beams: number[];
    beamCap: number;
    tdm: number;
    maxBeamsPerCell: number;
  }> = {},
): Problem {
  const demand = o.demand ?? [4, 4, 4, 4];
  const beams = o.beams ?? [2, 2, 2];
  const gwCap = o.gwCap ?? [10, 10];
  const Cn = demand.length,
    Sn = beams.length,
    Gn = gwCap.length;
  const rows = Array.from({ length: Cn }, (_, c) => [...Array(Sn).keys()].filter((s) => (o.elig ? o.elig[c]![s]! : 1)));
  const feederRows = [
    [1, 0],
    [0, 1],
    [0, 0],
  ];
  const feeder = new Uint8Array(Sn * Gn);
  for (let s = 0; s < Sn; s++) for (let g = 0; g < Gn; g++) feeder[s * Gn + g] = feederRows[s]?.[g] ?? 0;
  return {
    demand: Float64Array.from(demand),
    weight: Float64Array.from(o.weight ?? demand.map(() => 1)),
    beams: Float64Array.from(beams),
    beamCap: Float64Array.from(beams.map(() => o.beamCap ?? 3)),
    background: Float64Array.from(o.background ?? beams.map(() => 0)),
    gwCap: Float64Array.from(gwCap),
    ...linksFromRows(rows, o.tdm ?? 1),
    feeder,
    laser: (o.laser ?? []).map(([from, to, cap]) => ({ from, to, cap })),
    maxHops: 2,
    maxBeamsPerCell: o.maxBeamsPerCell ?? Infinity,
  };
}

describe('the browser allocation engine agrees with the Python spike on the hand-checked cases', () => {
  it('binding gateways: served 2 + 2 = 4, not 12', () => {
    const p = toy({ gwCap: [2, 2] });
    const { allocation } = solveGreedy(p);
    expect(checkConservation(p, allocation)).toEqual([]);
    expect(objective(p, allocation)).toBeCloseTo(4, 9);
  });
  it('relaxed gateways: the greedy serves 8 because partial beams exhaust occupancy; the reference reaches 12 (M3)', () => {
    const p = toy({ gwCap: [100, 100] });
    const { allocation } = solveGreedy(p);
    expect(objective(p, allocation)).toBeCloseTo(8, 9); // same as the Python greedy; the OR-Tools optimum is 12
    expect(checkConservation(p, allocation)).toEqual([]);
  });
  it('a laser gives the gateway-less satellite a path, and the flow through it is conserved', () => {
    const p = toy({ gwCap: [100, 100], demand: [6, 6, 6, 6], laser: [[2, 0, 2.5]] });
    const { allocation } = solveGreedy(p);
    expect(checkConservation(p, allocation)).toEqual([]);
    expect(objective(p, allocation)).toBeGreaterThanOrEqual(12 - 1e-9); // the reference optimum is 12 + 2.5 (M3 compares)
    const fresh = new GreedyState(p).bestPath(2);
    expect(fresh?.edges).toEqual([0]); // through the one laser edge to satellite 0's gateway
    expect(fresh?.bottleneck).toBeCloseTo(2.5, 9);
  });
  it('an eligibility change with no feeder path changes nothing', () => {
    const a = toy({
      gwCap: [100, 100],
      elig: [
        [1, 1, 0],
        [1, 1, 0],
        [1, 1, 0],
        [1, 1, 0],
      ],
    });
    const b = toy({ gwCap: [100, 100] });
    expect(objective(a, solveGreedy(a).allocation)).toBeCloseTo(objective(b, solveGreedy(b).allocation), 9);
  });
  it('background load reduces what the region gets, and is routed first', () => {
    const p = toy({ gwCap: [100, 100], background: [4, 4, 0] });
    const { allocation } = solveGreedy(p);
    expect(objective(p, allocation)).toBeCloseTo(4, 9);
    expect(checkConservation(p, allocation)).toEqual([]);
  });
  it('background without a feeder path is infeasible, loudly', () => {
    const p = toy({ background: [0, 0, 1] });
    expect(() => solveGreedy(p)).toThrow(InfeasibleError);
  });
  it('demand-aware is never below greedy and stays feasible, deterministically by seed', () => {
    const p = toy({ gwCap: [5, 3], weight: [3, 1, 1, 2] });
    const g = objective(p, solveGreedy(p).allocation);
    const d1 = solveDemandAware(p, 40, 7);
    const d2 = solveDemandAware(p, 40, 7);
    expect(objective(p, d1.allocation)).toBeGreaterThanOrEqual(g - 1e-9);
    expect(checkConservation(p, d1.allocation)).toEqual([]);
    expect(Array.from(d1.allocation.a)).toEqual(Array.from(d2.allocation.a));
  });
  it('the checker reports a hand-broken allocation', () => {
    const p = toy({ gwCap: [2, 2] });
    const { allocation } = solveGreedy(p);
    allocation.y[0] = 50;
    expect(checkConservation(p, allocation)).toContain('gateway capacity exceeded');
  });
});

it('rejects malformed allocations before comparing flow bounds', () => {
  const p = toy({});
  const { allocation } = solveGreedy(p);
  for (const [field, value] of [
    ['a', NaN],
    ['b', 0.5],
    ['y', -1],
    ['a', Infinity],
  ] as const) {
    const copy = allocation[field].slice();
    copy[0] = value;
    expect(checkConservation(p, { ...allocation, [field]: copy })).not.toEqual([]);
  }
  expect(checkConservation(p, { ...allocation, a: allocation.a.slice(1) })).toContain('allocation dimensions');
});

it('keeps the widest path when two shortest laser routes meet at one feeder', () => {
  const edges: [number, number, number][] = [
    [3, 1, 1],
    [3, 2, 8],
    [1, 0, 10],
    [2, 0, 10],
  ];
  for (const laser of [edges, [...edges].reverse()]) {
    const p = {
      ...toy({ beams: [2, 2, 2, 2], background: [0, 0, 0, 0], laser }),
      feeder: Uint8Array.of(1, 0, 0, 0, 0, 0, 0, 0),
    };
    const state = new GreedyState(p);
    const route = state.bestPath(3)!;
    expect(route.bottleneck).toBe(8);
    expect(route.edges.map((i) => laser[i]![1])).toEqual([2, 0]);
    state.commit(3, route, 8);
    expect(state.bestPath(3)?.bottleneck).toBe(1);
    p.maxHops = 1;
    expect(state.bestPath(3)).toBeNull();
  }
});

/** One cell asking 100, two single-beam satellites, each with its own gateway. */
function pair(beamCap: [number, number], gwCap: [number, number]): Problem {
  return {
    demand: Float64Array.of(100),
    weight: Float64Array.of(1),
    beams: Float64Array.of(1, 1),
    beamCap: Float64Array.from(beamCap),
    background: Float64Array.of(0, 0),
    gwCap: Float64Array.from(gwCap),
    ...linksFromRows([[0, 1]], 1),
    feeder: Uint8Array.of(1, 0, 0, 1),
    laser: [],
    maxHops: 0,
    maxBeamsPerCell: Infinity,
  };
}

describe('continuity in the greedy scheduler', () => {
  const traffic = (p: Problem, continuity: { links: number[]; prior: number }) => [
    ...solveGreedy(p, undefined, { continuity: { row: 0, ...continuity } }).allocation.a,
  ];
  it('keeps the previous satellite, or the first stable substitute, when it can carry the whole first beam', () => {
    const p = pair([150, 200], [1000, 1000]);
    expect([...solveGreedy(p).allocation.a]).toEqual([0, 100]); // the ordinary winner has the most capacity left
    expect(traffic(p, { links: [], prior: 0 })).toEqual([100, 0]);
    expect(traffic(p, { links: [0], prior: -1 })).toEqual([100, 0]);
    expect(traffic(p, { links: [1, 0], prior: -1 })).toEqual([0, 100]);
  });
  it('does not keep a satellite whose beam carries less than the ordinary winner would', () => {
    // satellite 0 could carry 50 of the 100: keeping it would split the cell over two beams
    expect(traffic(pair([50, 200], [1000, 1000]), { links: [], prior: 0 })).toEqual([0, 100]);
  });
  it('does not keep a satellite whose route to the ground has less room', () => {
    // satellite 0 has the beam capacity but its gateway has 30 left
    expect(traffic(pair([150, 200], [30, 1000]), { links: [], prior: 0 })).toEqual([0, 100]);
  });
});
