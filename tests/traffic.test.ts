import { preferred } from '../src/engine/slot';
import { input } from './country-fixture';
import { runCountryOverTime } from '../src/engine/network/country-time';
import { it, expect } from 'vitest';
import { gridDisk, latLngToCell } from 'h3-js';
import { aggregate, fixedLoad, INTERVAL, movingLoad, totalLoad } from '../src/engine/traffic';
import { Continuity, CapacityHistory } from '../src/engine/continuity';

it('conserves population and demand across R6 to R3 without merging border fragments', () => {
  const rows = gridDisk(latLngToCell(37.87, -122.27, 6), 1).flatMap((h3) =>
    ['a', 'b'].map((country) => ({ h3, country, population: 3000, load: 72 })),
  );
  for (const level of [6, 5, 4, 3]) {
    const parents = aggregate(rows, level);
    for (const country of ['a', 'b']) {
      const group = parents.filter((c) => c.country === country);
      expect(group.reduce((s, r) => s + r.population, 0)).toBe(21000);
      expect(group.reduce((s, r) => s + r.load, 0)).toBe(504);
    }
  }
  expect(() => aggregate([...rows, ...aggregate(rows, 4)], 3)).toThrow();
  expect(() => aggregate([...rows, rows[0]!], 3)).toThrow();
});

it('updates once a quarter hour with longitude and separate office and household peaks', () => {
  const at = (hour: number) => fixedLoad(100, 0, hour * 3600000);
  expect(at(13).enterprise).toBeGreaterThan(at(20).enterprise);
  expect(at(20).residential).toBeGreaterThan(at(13).residential);
  expect(at(13)).toEqual(fixedLoad(100, 15, 12 * 3600000 + INTERVAL - 1));
  expect(at(0)).toEqual(at(24));
});

it('moves ships and aircraft without losing or creating traffic', () => {
  const a = movingLoad(0),
    b = movingLoad(INTERVAL);
  expect([...a.keys()]).not.toEqual([...b.keys()]);
  for (const m of [a, b]) {
    expect([...m.values()].reduce((s, row) => s + totalLoad(row), 0)).toBe(74 * 80 + 113 * 15);
  }
});

it('counts only changes between satellites as handovers, closing gaps and resetting on seeks', () => {
  const h = new Continuity();
  [1, 1, 2, null, null, 3].forEach((id, i) => h.sample(i * 1000, id));
  expect(h.handovers).toBe(1);
  expect(h.outageMs).toBe(2000);
  expect(h.observedMs).toBe(5000);
  expect(h.events).toHaveLength(3);
  h.sample(60000, 4);
  expect(h.observedMs).toBe(0);
  expect(h.events).toHaveLength(0);
  h.sample(59000, 5);
  expect(h.handovers).toBe(0);
});

it('retains the incumbent for small allocation changes, but moves for a substantial improvement', () => {
  const sky = [1, 2].map((i) => ({ i, stable: true }));
  const choice = (amount: number) =>
    preferred(sky, 15000, { satellites: [2, 1], time: 15000, traffic: { 1: amount, 2: 100 } }, 1);
  expect(choice(91)).toBe(1);
  expect(choice(89)).toBe(2);
});
it('keeps geometry gaps separate from zero allocations and missing demand', () => {
  const h = new CapacityHistory();
  expect(h.record(0, 0)).toEqual({ failures: 1, samples: 1 });
  expect(h.record(200, 1)).toEqual({ failures: 0, samples: 1 });
  expect(h.record(15000, 0)).toEqual({ failures: 1, samples: 2 });
  expect(h.record(30000, null)).toEqual({ failures: 1, samples: 2 });
  expect(h.record(90000, 1)).toEqual({ failures: 0, samples: 1 });
});
it('keeps earlier capacity samples across a slot with no demand sample and counts only zero allocations as failures', () => {
  const h = new CapacityHistory();
  expect(h.record(0, 1)).toEqual({ failures: 0, samples: 1 });
  expect(h.record(15000, 0)).toEqual({ failures: 1, samples: 2 });
  expect(h.record(30000, null)).toEqual({ failures: 1, samples: 2 });
  expect(h.record(45000, 0.5)).toEqual({ failures: 1, samples: 3 });
  expect(h.record(60000, 0.999)).toEqual({ failures: 1, samples: 4 });
  // a what-if re-solved in the same slot replaces that slot's sample
  expect(h.record(61000, 0)).toEqual({ failures: 2, samples: 4 });
  // a seek starts over
  expect(h.record(15000, 1)).toEqual({ failures: 0, samples: 1 });
});
it('keeps one hour of capacity samples', () => {
  const h = new CapacityHistory();
  let last = { failures: 0, samples: 0 };
  for (let slot = 0; slot < 300; slot++) last = h.record(slot * 15000, slot < 100 ? 0 : 1);
  // slots 60..299 remain: 40 of them (60..99) had no allocation
  expect(last).toEqual({ failures: 40, samples: 240 });
});
it('recomputes country demand for each snapshot, including the CSV mean', () => {
  const snapshot = input({}, { demandModel: 'population', profileTime: 0 });
  const times = [0, 12 * 3600000];
  const result = runCountryOverTime(snapshot, [snapshot.positions, snapshot.positions], times);
  const i = result.cellIndex[0]!;
  const peak = snapshot.cells.population[i]! * snapshot.options.takeRate * snapshot.options.mbpsPerTerminal;
  const loads = times.map((t) => totalLoad(fixedLoad(peak, snapshot.cells.lon[i]!, t)));
  expect(loads[0]).not.toBeCloseTo(loads[1]!);
  expect(result.demand[0]).toBeCloseTo((loads[0]! + loads[1]!) / 2);
  expect(result.metrics.eligibleCells).toBeGreaterThanOrEqual(result.metrics.coveredCells);
  expect(result.metrics.eligibleCells).toBeLessThanOrEqual(result.metrics.candidateCells);
  expect(result.metrics.servedFraction).toBeCloseTo(result.metrics.capacityUsedMbps / result.metrics.demandMbps, 12);
});
