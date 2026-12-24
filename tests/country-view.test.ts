import { describe, expect, it } from 'vitest';
import {
  cellScale,
  areaOutcomes,
  metricRows,
  outcomeLine,
  overTimeLine,
  populationRamp,
  populationScale,
  progressLine,
  runCaveat,
} from '../src/app/country-view';
import type { CountryMetrics, CountryResult, RunOptions } from '../src/engine/network/country';

const m: CountryMetrics = {
  cellsInCountry: 37000,
  candidateCells: 36000,
  eligibleCells: 34000,
  coveredCells: 5992,
  coverage: 5992 / 36000,
  satellitesInView: 900,
  satellitesUsed: 131,
  relays: 400,
  gatewaysInReach: 60,
  gatewaysSaturated: 5,
  beamAssignments: 5992,
  beamsInUse: 5992,
  capacityUsedMbps: 2.3e6,
  theoreticalMbps: 2.3e6 / 0.99,
  meanPerCoveredCellMbps: 380,
  maxCellMbps: 700,
  terminals: 460000,
  demandMbps: 0,
  servedFraction: null,
  populationCandidates: 3.3e8,
  populationCovered: 1e8,
  neighbours: null,
};
const o: RunOptions = {
  demandModel: 'capacity',
  priority: 'nadir',
  popMin: 0,
  popMax: null,
  takeRate: 0.01,
  mbpsPerTerminal: 5,
  maskDeg: 25,
  noUmfus: false,
};

describe('country run view', () => {
  it('leads with people and homes, Puchol’s statistics behind them', () => {
    const rows = Object.fromEntries(metricRows(m, o).map((r) => [r.label, r.value]));
    expect(rows['people in areas with capacity']).toBe('100.0 M of 330.0 M (30%)');
    expect(rows['selected areas with capacity']).toBe('5,992 of 36,000 (17%)'); // 5,992 / 36,000 cells
    expect(rows['homes at 5 Mbps']).toBe('460,000, 1 in 717 people'); // 3.3e8 / 4.6e5 = 717.4
    expect(rows['mean per area with capacity']).toBe('380 Mbps on average');
    expect(rows['capacity used']).toBe('2.30 Tbps, 99% of the satellites used');
    expect(rows['ceiling per area']).toBe('700 Mbps');
    expect(metricRows(m, o).filter((r) => !r.more)).toHaveLength(4); // the headline
    expect(rows['demand met']).toBeUndefined(); // capacity model: no demand
  });
  it('adds demand and people in the population model', () => {
    const rows = metricRows({ ...m, demandMbps: 4.6e6, servedFraction: 0.5 }, { ...o, demandModel: 'population' });
    expect(rows.find((r) => r.label === 'demand met')!.value).toBe('50% (2.30 Tbps of 4.60 Tbps)');
  });
  it('scales cells by demand served or by the per-cell ceiling', () => {
    const r = {
      served: Float64Array.from([350, 0, 700]),
      demand: Float64Array.from([700, 10, 350]),
      metrics: m,
    } as unknown as CountryResult;
    expect(Array.from(cellScale(r, o))).toEqual([0.5, 0, 1]);
    expect(Array.from(cellScale(r, { ...o, demandModel: 'population' }))).toEqual([0.5, 0, 1]);
  });
  it('says whether neighbours competed', () => {
    const rows = (mm: CountryMetrics) => Object.fromEntries(metricRows(mm, o).map((r) => [r.label, r.value]));
    expect(rows(m)['neighbours']).toBe('not modeled (this country alone)');
    expect(rows({ ...m, neighbours: { cells: 12737, servedMbps: 2.5e6 } })['neighbours']).toBe(
      'neighbouring areas received 2.50 Tbps in total',
    );
    expect(runCaveat(true)).toContain('neighbouring countries competing');
    expect(runCaveat(false)).toContain('this country alone');
  });
  it('reports progress by stage', () => expect(progressLine('solve', 1, 4)).toBe('sharing out the beams: 25%'));
  it('says what the run means for the people on the map', () => {
    expect(outcomeLine(m, o)).toBe(
      'Enough for about 460,000 homes at 5 Mbps each, 1 in 717 people. 30,008 of 36,000 selected areas received no capacity this slot.',
    );
    expect(
      outcomeLine(
        { ...m, coverage: 1, coveredCells: m.candidateCells, servedFraction: 0.5 },
        { ...o, demandModel: 'population' },
      ),
    ).toBe(
      '50% of the demand is met, if 1.0% of people subscribed at 5 Mbps. Every selected area received some capacity this slot.',
    );
  });
  it('says when the fleet is not today’s', () => {
    expect(outcomeLine(m, { ...o, fleetScale: 2 })).toMatch(/^With twice as many satellites: enough for about/);
  });
  it('never names the grid in what people read', () => {
    const text = [
      ...metricRows({ ...m, neighbours: { cells: 1, servedMbps: 1 } }, o).flatMap((r) => [r.label, r.value]),
      outcomeLine(m, o),
      runCaveat(true),
      runCaveat(false),
      populationRamp({ population: [10] }).note,
    ].join(' ');
    expect(text).not.toMatch(/hexagon|\bcells?\b/i);
  });
});

describe('the population layer', () => {
  it('scales people per hexagon on a log scale, 1 at the most populous', () => {
    const s = populationScale({ population: [0, 9, 99, 999] });
    [0, 1 / 3, 2 / 3, 1].forEach((x, i) => expect(s[i]).toBeCloseTo(x, 6));
  });
});

describe('a run over time, in words', () => {
  it('reports observations without inferring continuous availability', () => {
    const t = {
      instants: 7,
      minutes: 90,
      availability: new Float32Array(),
      peopleAlways: 2e8,
      peopleSometimes: 1e8,
      peopleNever: 3e7,
      coverageMin: 0.8,
      coverageMax: 0.9,
    };
    for (const missed of [1, 4, 5, 6, 1000]) {
      expect(overTimeLine({ ...t, peopleAlways: 1000 - missed, peopleSometimes: 0, peopleNever: missed })).toContain(
        `${missed.toLocaleString('en-US')} at none`,
      );
      expect(
        outcomeLine({ ...m, candidateCells: 1000, coveredCells: 1000 - missed, coverage: 1 - missed / 1000 }, o),
      ).toContain('received no capacity');
    }
    expect(outcomeLine({ ...m, candidateCells: 0, coveredCells: 0 }, o)).toMatch(/No populated/);
    expect(overTimeLine(t)).toBe(
      'Across 7 samples in 90 minutes, 200,000,000 people lived in areas with capacity at every sample, 100,000,000 at some samples and 30,000,000 at none.',
    );
    expect(runCaveat(true, t)).toContain('7 moments over 90 minutes');
    expect(progressLine('links', 1, 2, [2, 7])).toBe('moment 3 of 7, finding the satellites in view: 50%');
  });
});

it('separates full, partial and missing allocations and excludes areas without demand', () => {
  expect(areaOutcomes({ demand: Float64Array.of(0, 10, 10, 10), served: Float64Array.of(0, 0, 5, 10) })).toEqual({
    full: 1,
    partial: 1,
    none: 1,
  });
  const rows = metricRows(
    { ...m, demandMbps: 4.6e6, servedFraction: 0.5 },
    { ...o, demandModel: 'population', profileTime: 1 },
  );
  expect(rows.some((row) => row.label.includes('homes'))).toBe(false);
  expect(rows.find((row) => row.label === 'unmet traffic')?.value).toBe('2.30 Tbps');
});
