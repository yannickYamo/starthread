/** Country runs: the footprint search finds exactly the links a brute-force scan finds, every priority
 * gives a feasible allocation, and each of Puchol's levers moves the result in the direction his article reports, on
 * a synthetic Walker shell over a synthetic country. */
import { describe, expect, it } from 'vitest';
import { v, A, boxCountry, shell, country, gateways, OPTS, input } from './country-fixture';
import {
  beamRate,
  maxCell,
  buildCountryProblem,
  runCountry,
  type CountryCells,
  type RunOptions,
} from '../src/engine/network/country';
import { countryCsv } from '../src/engine/network/country-csv';
import { runCountryOverTime } from '../src/engine/network/country-time';
import type { RainGrid } from '../src/engine/network/link-budget';

import { linkFor, linkRules } from '../src/engine/network/rules';
import { assumptionsFor, type Scenario } from '../src/engine/network/levers';
import { checkConservation } from '../src/engine/network/model';
import { site } from '../src/engine/network/geometry';

describe('the footprint search', () => {
  it('finds exactly the links a brute-force scan of every cell and satellite finds', () => {
    const { problem, cellIndex, satIndex } = buildCountryProblem(input({ beamSpreadMax: 10 }));
    const got = new Set<string>();
    cellIndex.forEach((_, c) => {
      for (let l = problem.cellStart[c]!; l < problem.cellStart[c + 1]!; l++)
        got.add(`${c}:${satIndex[problem.linkSat[l]!]}:${problem.share[l]}`);
    });
    const rules = linkRules(assumptionsFor(A, { beamSpreadMax: 10 }), {
      maskDeg: 25,
      disabledGateways: new Set(),
      demandMultiplier: 1,
    });
    const want = new Set<string>();
    cellIndex.forEach((ci, c) => {
      const st = site(country.lat[ci]!, country.lon[ci]!);
      for (let i = 0; i < shell.length / 6; i++) {
        const lk = linkFor(st, [shell[i * 6]!, shell[i * 6 + 1]!, shell[i * 6 + 2]!], rules);
        if (lk) want.add(`${c}:${i}:${lk.share}`);
      }
    });
    expect(want.size).toBeGreaterThan(1000);
    expect(got).toEqual(want);
  });
  it('also at high latitude, where the search wraps in longitude', () => {
    const north = boxCountry(66, 70, 170, 179);
    const i = { ...input(), cells: north };
    const { problem, cellIndex } = buildCountryProblem(i);
    const rules = linkRules(A, { maskDeg: 25, disabledGateways: new Set(), demandMultiplier: 1 });
    let brute = 0;
    cellIndex.forEach((ci) => {
      const st = site(north.lat[ci]!, north.lon[ci]!);
      for (let k = 0; k < shell.length / 6; k++)
        if (linkFor(st, [shell[k * 6]!, shell[k * 6 + 1]!, shell[k * 6 + 2]!], rules)) brute++;
    });
    expect(problem.linkSat.length).toBe(brute);
  });
});

describe('a country run', () => {
  for (const priority of ['demand', 'nadir', 'slant'] as const)
    it(`${priority}: feasible, and the metrics add up`, () => {
      const r = runCountry({ ...input({}, { priority }), keepProblem: true });
      expect(checkConservation(r.problem!, r.allocation!)).toEqual([]);
      const m = r.metrics;
      expect(m.candidateCells).toBe(country.h3.length);
      expect(m.coveredCells).toBe(Array.from(r.served).filter((x) => x > 1e-9).length);
      expect(m.capacityUsedMbps).toBeCloseTo(
        r.served.reduce((a, b) => a + b, 0),
        6,
      );
      expect(m.terminals).toBeCloseTo(m.capacityUsedMbps / 5, 6);
      expect(m.coverage).toBeGreaterThan(0);
      expect(m.coverage).toBeLessThan(1);
    });
  it('the population range filters candidates; the population model asks people × take rate × committed rate', () => {
    const r = runCountry(input({}, { demandModel: 'population', popMin: 1000, popMax: 15000 }));
    const inRange = country.population.filter((p) => p >= 1000 && p <= 15000);
    expect(r.metrics.candidateCells).toBe(inRange.length);
    expect(r.metrics.demandMbps).toBeCloseTo(
      inRange.reduce((a, p) => a + p * 0.01 * 5, 0),
      6,
    );
    expect(r.metrics.servedFraction).not.toBeNull();
  });
  it('never makes a place where nobody lives a candidate, in either model', () => {
    const empty = { ...country, population: country.population.map((p, i) => (i % 3 === 0 ? 0 : p)) };
    for (const demandModel of ['capacity', 'population'] as const) {
      const r = runCountry({ ...input({}, { demandModel }), cells: empty });
      expect(r.metrics.candidateCells).toBe(empty.population.filter((p) => p > 0).length);
      for (const i of r.cellIndex) expect(empty.population[i]).toBeGreaterThan(0);
    }
  });
  it('writes one CSV row per candidate cell', () => {
    const r = runCountry(input());
    const csv = countryCsv(country, r).trim().split('\n');
    expect(csv[0]).toBe(
      'h3,lat,lon,population,demand_mbps,served_mbps,beams,demand_model,samples,samples_with_capacity',
    );
    expect(csv.length - 1).toBe(r.metrics.candidateCells);
  });
});

describe('the capacity model’s beam rate', () => {
  it('splits a satellite’s feeder over its beams, as Puchol: 20 Gbps / 48 = 417 Mbps, never above the ceiling', () => {
    const a = assumptionsFor({ ...A, satelliteFeederMbps: v<number | null>(20000) }, {});
    expect(beamRate(a, OPTS)).toBeCloseTo(20000 / 48, 9);
    expect(beamRate(a, { ...OPTS, demandModel: 'population' })).toBe(700);
    expect(beamRate({ ...a, satelliteFeederMbps: v<number | null>(48000) }, OPTS)).toBe(700);
    expect(beamRate(A, OPTS)).toBe(700); // no feeder cap: the ceiling
  });
  it('the most one cell can get: its capped beams at their share, else one beam (capacity) or unbounded', () => {
    const a = (cap: number | null) => ({ ...A, tdm: v(4), maxBeamsPerCell: v<number | null>(cap) });
    expect(maxCell(a(6), OPTS)).toBeCloseTo((700 / 4) * 6, 9);
    expect(maxCell(a(null), OPTS)).toBe(700);
    expect(maxCell(a(null), { ...OPTS, demandModel: 'population' })).toBeNull();
  });
  it('Puchol’s first run: with the feeder split, a covered cell gets at most 417 Mbps', () => {
    const a = { ...A, satelliteFeederMbps: v<number | null>(20000) };
    const m = runCountry({ ...input(), assumptions: a }).metrics;
    // a few cells get only what is left when a gateway or feeder runs out, so the mean sits just under the ceiling
    expect(m.meanPerCoveredCellMbps).toBeLessThanOrEqual(20000 / 48 + 1e-9);
    expect(m.meanPerCoveredCellMbps).toBeGreaterThan(0.95 * (20000 / 48));
    expect(m.maxCellMbps).toBeCloseTo(20000 / 48, 6);
  });
});

describe('Puchol’s levers move the result the way his article reports', () => {
  const run = (s: Scenario, o: Partial<RunOptions> = {}) => runCountry(input(s, o)).metrics;
  const base = run({});
  it('TDM: a quarter-share beam covers more cells, at less per cell (his 16 % → 35 %)', () => {
    const tdm = run({ tdm: 4 });
    expect(tdm.coverage).toBeGreaterThan(base.coverage);
    expect(tdm.meanPerCoveredCellMbps).toBeLessThan(base.meanPerCoveredCellMbps);
  });
  it('beam spread: more cells covered, less per cell (his 16 % → 41 % → 52 %)', () => {
    const s5 = run({ beamSpreadMax: 5 }, { priority: 'slant' });
    const s1 = run({}, { priority: 'slant' });
    expect(s5.coverage).toBeGreaterThan(s1.coverage);
    expect(s5.meanPerCoveredCellMbps).toBeLessThan(s1.meanPerCoveredCellMbps);
  });
  it('with spread, maximum slant first covers more than nadir first (his 67 % → 74 %)', () => {
    expect(run({ beamSpreadMax: 5 }, { priority: 'slant' }).coverage).toBeGreaterThan(
      run({ beamSpreadMax: 5 }, { priority: 'nadir' }).coverage,
    );
  });
  it('more beams per cell use more of the satellites’ capacity (his 85 % → 87 %)', () => {
    expect(run({ tdm: 4, maxBeamsPerCell: 6 }).capacityUsedMbps).toBeGreaterThan(
      run({ tdm: 4, maxBeamsPerCell: 1 }).capacityUsedMbps,
    );
  });
  it('with only two gateways the country is gateway-bound: capacity sits at their 2 × 80 Gbps ceiling', () => {
    const two = runCountry({ ...input({ tdm: 4, maxBeamsPerCell: 6 }), gateways: gateways.slice(0, 2) }).metrics;
    expect(two.capacityUsedMbps).toBeCloseTo(160000, 3);
    expect(two.gatewaysSaturated).toBe(2);
  });
  it('GSO protection removes links: lifting it never covers fewer cells', () => {
    expect(run({ gsoExclusionDeg: 0 }).coverage).toBeGreaterThanOrEqual(base.coverage);
  });
  it('gateways without 27.5–28.35 GHz never carry more', () => {
    expect(run({ tdm: 4, maxBeamsPerCell: 6, noUmfus: true }).capacityUsedMbps).toBeLessThanOrEqual(
      run({ tdm: 4, maxBeamsPerCell: 6 }).capacityUsedMbps,
    );
  });
});

describe('neighbours that compete (the surround)', () => {
  // the box split at -95°: the west half is the country, the east half its neighbour's land
  const whole = boxCountry(36, 42, -100, -90);
  const pick = (west: boolean) => {
    const idx = whole.lon
      .map((lo, i) => [lo, i] as const)
      .filter(([lo]) => lo < -95 === west)
      .map(([, i]) => i);
    return {
      h3: idx.map((i) => whole.h3[i]!),
      lat: idx.map((i) => whole.lat[i]!),
      lon: idx.map((i) => whole.lon[i]!),
      population: idx.map((i) => whole.population[i]!),
    };
  };
  const west: CountryCells = { iso3: 'WST', name: 'Westland', ...pick(true) };
  const east = pick(false);
  const alone = runCountry({ ...input(), cells: west });
  const shared = runCountry({ ...input(), cells: west, surround: east, keepProblem: true });

  it('counts only the country in every number, the map and the CSV', () => {
    expect(alone.metrics.neighbours).toBeNull();
    expect(shared.metrics.neighbours!.cells).toBe(east.h3.length);
    expect(shared.metrics.neighbours!.servedMbps).toBeGreaterThan(0);
    expect(shared.metrics.candidateCells).toBe(west.h3.length);
    expect(shared.served.length).toBe(west.h3.length);
    expect(Math.max(...shared.cellIndex)).toBeLessThan(west.h3.length);
    expect(countryCsv(west, shared).trim().split('\n')).toHaveLength(west.h3.length + 1);
    const total = Array.from(shared.served).reduce((a, b) => a + b, 0);
    expect(shared.metrics.capacityUsedMbps).toBeCloseTo(total, 6);
  });

  it('is one feasible allocation over the country and the surround together', () => {
    expect(shared.problem!.demand.length).toBe(west.h3.length + east.h3.length);
    expect(checkConservation(shared.problem!, shared.allocation!)).toEqual([]);
    const all = shared.allocation!.a.reduce((x, y) => x + y, 0);
    expect(all).toBeCloseTo(shared.metrics.capacityUsedMbps + shared.metrics.neighbours!.servedMbps, 3);
    // beams assigned count the country's links only
    const p = shared.problem!;
    let assigned = 0;
    for (let l = 0; l < p.cellStart[west.h3.length]!; l++)
      if (shared.allocation!.b[l]! > 0 && shared.allocation!.a[l]! > 1e-9) assigned++;
    expect(shared.metrics.beamAssignments).toBe(assigned);
  });

  it('takes from the border what a satellite over the neighbour gave it when the country was alone', () => {
    const border = (r: typeof alone) => {
      let sum = 0,
        n = 0;
      r.cellIndex.forEach((i, c) => {
        if (west.lon[i]! > -96.5) {
          sum += r.served[c]!;
          n++;
        }
      });
      return sum / n;
    };
    expect(border(shared)).toBeLessThan(border(alone));
    expect(shared.metrics.capacityUsedMbps).toBeLessThanOrEqual(alone.metrics.capacityUsedMbps + 1e-6);
  });
});

describe('the fleet size', () => {
  it('more satellites serve more of the country, fewer serve less', () => {
    const at = (fleetScale: number) => runCountry(input({}, { fleetScale })).metrics;
    const half = at(0.5),
      today = at(1),
      double = at(2);
    expect(half.satellitesInView).toBeLessThan(today.satellitesInView);
    expect(double.satellitesInView).toBeGreaterThan(today.satellitesInView);
    expect(half.capacityUsedMbps).toBeLessThan(today.capacityUsedMbps);
    expect(double.capacityUsedMbps).toBeGreaterThan(today.capacityUsedMbps);
  });
});

describe('a run over time', () => {
  it('rejects inconsistent samples and invalid rates', () => {
    expect(() => runCountryOverTime(input(), [], [])).toThrow(/snapshot/);
    expect(() => runCountryOverTime(input(), [shell, shell], [1, 1])).toThrow(/sample time/);
    expect(() => runCountryOverTime(input(), [shell.slice(6)], [1])).toThrow(/Incomplete/);
    expect(() => runCountry(input({}, { mbpsPerTerminal: 0 }))).toThrow(/positive/);
  });
  it('gives each place the share of moments it had capacity, and splits the people three ways', () => {
    const gone = new Float32Array(shell.length).fill(NaN);
    const half = shell.map((v, k) => (Math.floor(k / 6) % 2 ? NaN : v));
    const r = runCountryOverTime(input(), [shell, half, gone], [0, 15 * 60_000, 30 * 60_000]);
    const one = runCountry(input());
    const t = r.overTime;
    expect(t.instants).toBe(3);
    const exported = countryCsv(country, r).trim().split('\n').slice(1);
    expect(exported.map((row) => row.split(',').slice(-3).join(','))).toEqual(
      Array.from(t.availability, (x) => `capacity,3,${Math.round(x * 3)}`),
    );
    expect(t.minutes).toBe(30);
    expect(t.peopleAlways).toBe(0); // nobody is served when the fleet is gone
    expect(t.peopleAlways + t.peopleSometimes + t.peopleNever).toBeCloseTo(one.metrics.populationCandidates, 3);
    for (const a of t.availability) expect([0, 1 / 3, 2 / 3]).toContainEqual(expect.closeTo(a, 6));
    // served is the mean over the moments
    const halfRun = runCountry({ ...input(), positions: half });
    r.served.forEach((v, c) => expect(v).toBeCloseTo((one.served[c]! + halfRun.served[c]!) / 3, 6));
    expect(t.coverageMin).toBe(0);
    expect(t.coverageMax).toBeCloseTo(one.metrics.coverage, 9);
  });
});

describe('the link budget', () => {
  const lb = { ...A, linkBudget: v(true) };
  const run = (o: Partial<RunOptions> = {}, rain?: RainGrid) =>
    runCountry({
      ...input({}, { demandModel: 'population', ...o }),
      assumptions: lb,
      keepProblem: true,
      ...(rain ? { rain } : {}),
    });
  it('gives each link its own rate, at most the ceiling, lower at low elevation, and stays feasible', () => {
    const r = run();
    const p = r.problem!;
    expect(p.linkRate).toBeDefined();
    let low = 0,
      high = 0;
    p.linkRate!.forEach((f, l) => {
      expect(f).toBeGreaterThan(0);
      expect(f).toBeLessThanOrEqual(1);
      if (p.linkEl![l]! < 30) low = Math.max(low, f);
      if (p.linkEl![l]! > 80) high = Math.min(high || 1, f);
    });
    expect(low).toBeLessThan(high);
    expect(checkConservation(p, r.allocation!)).toEqual([]);
    // the same links at their ceilings carry more
    expect(runCountry({ ...input({}, { demandModel: 'population' }) }).metrics.capacityUsedMbps).toBeGreaterThan(
      r.metrics.capacityUsedMbps,
    );
  });

  const storm: RainGrid = {
    lat0: -70,
    lon0: -180,
    stepDeg: 1,
    rows: 150,
    cols: 360,
    pPercent: [0.1, 0.01],
    elevationsDeg: [25, 40, 60, 90],
    dbPerStep: 0.25,
    data: new Uint8Array(2 * 4 * 150 * 360).fill(24), // 6 dB everywhere, every level
  };
  for (const priority of ['nadir', 'slant', 'demand'] as const)
    for (const demandModel of ['population', 'capacity'] as const)
      it(`${priority} conserves flow in a storm under the ${demandModel} model`, () => {
        const req = input(
          { tdm: 4, beamSpreadMax: 5, maxBeamsPerCell: 6 },
          { demandModel, priority, rainPercent: 0.01 },
        );
        const r = runCountry({
          ...req,
          assumptions: { ...req.assumptions, linkBudget: v(true) },
          rain: storm,
          keepProblem: true,
        });
        expect(checkConservation(r.problem!, r.allocation!)).toEqual([]);
        expect(r.metrics.capacityUsedMbps).toBeGreaterThan(0);
        expect(r.metrics.capacityUsedMbps).toBeLessThanOrEqual(r.metrics.demandMbps + 1e-6);
      });
  it('carries less traffic in a storm', () => {
    const clear = run().metrics.capacityUsedMbps;
    expect(run({ rainPercent: 0.01 }, storm).metrics.capacityUsedMbps).toBeLessThan(clear);
  });
  it('rejects incomplete and incompatible rain inputs', () => {
    expect(() => run({ rainPercent: 0.01 })).toThrow(/rain data/);
    expect(() => run({ rainPercent: 0.01 }, { ...storm, data: storm.data.slice(1) })).toThrow(/rain data/);
    expect(() => runCountry({ ...input({}, { rainPercent: 0.01 }), rain: storm })).toThrow(/link budget/);
  });
});
