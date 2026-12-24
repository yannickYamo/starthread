import { forecastSlot, pairedSlot, summarize } from '../src/engine/network/forecast';
import { describe, it, expect } from 'vitest';
import { computeLadder, type AssumptionSet, type LadderInput } from '../src/engine/network/ladder';
import { observerEcef } from '../src/engine/orbital/frames';

const A: AssumptionSet = {
  id: 'test',
  title: 'test',
  units: 'Mbps',
  userMaskDeg: { value: 25, provenance: 'assumed', source: '' },
  gatewayMaskDeg: { value: 25, provenance: 'assumed', source: '' },
  beamsPerSatellite: { value: 2, provenance: 'assumed', source: '' },
  mbpsPerBeam: { value: 100, provenance: 'assumed', source: '' },
  tdm: { value: 1, provenance: 'assumed', source: '' },
  gatewayMbpsPerDish: { value: 1000, provenance: 'assumed', source: '' },
  gatewayDefaultDishes: { value: 8, provenance: 'assumed', source: '' },
  laserMbpsPerLink: { value: 500, provenance: 'assumed', source: '' },
  laserNeighbours: { value: 1, provenance: 'assumed', source: '' },
  laserMaxRangeKm: { value: 3000, provenance: 'assumed', source: '' },
  laserHopLimit: { value: 1, provenance: 'assumed', source: '' },
  backgroundWeight: { value: 0.8, provenance: 'assumed', source: '' },
  gatewayStatusesCounted: { value: ['licensed', 'mapped'], provenance: 'assumed', source: '' },
  gsoExclusionDeg: { value: 0, provenance: 'assumed', source: '' }, // off: these fixtures predate the GSO arc
  nadirFootprintCells: { value: 1, provenance: 'assumed', source: '' },
  beamSpreadMax: { value: 1, provenance: 'assumed', source: '' },
  maxBeamsPerCell: { value: null, provenance: 'assumed', source: '' },
  gatewayKaUpGHzFull: { value: 2.1, provenance: 'assumed', source: '' },
  satelliteFeederMbps: { value: null, provenance: 'assumed', source: '' },
};

/** Satellites at 500 km over given sub-points, as the worker's buffer would carry them. */
function fleet(points: [number, number][]): Float32Array {
  const buf = new Float32Array(points.length * 6);
  points.forEach(([lat, lon], i) => buf.set(observerEcef(lat, lon, 500), i * 6));
  return buf;
}

const place = { lat: 0, lon: 0 };

// Geometry at 500 km: the horizon is 21.9° of ground distance away; 25° elevation is about 7.5°; a gateway 1.4° from
// the place is in view of any satellite that serves the place, one 15° away is not.
const near = { id: 'g', name: 'G', lat: 1, lon: 1, status: 'licensed', dishes: 8 };
const far = { id: 'f', name: 'F', lat: 0, lon: 15, status: 'licensed', dishes: 8 };
const whatIf = { maskDeg: 25, disabledGateways: new Set<string>(), demandMultiplier: 1 };

describe('the five-state ladder', () => {
  it('counts visible, eligible, feasible and allocated with a reason for every exclusion', () => {
    // A overhead; B 12° away (visible, below mask); C 5° away (eligible, sees the near gateway, not needed)
    const positions = fleet([
      [0.5, 0.5],
      [0, 12],
      [5, 0],
    ]);
    const l = computeLadder({ place, positions, count: 3, region: null, gateways: [near], assumptions: A, whatIf });
    expect([l.visible, l.eligible, l.feasible, l.allocated]).toEqual([3, 2, 2, 1]);
    expect(l.delivered).toBe('not claimed');
    const v = Object.fromEntries(l.verdicts.map((x) => [x.i, x]));
    expect(v[1]!.reason).toBe('below mask');
    expect(v[0]!.rung).toBe('allocated');
    expect(v[0]!.gateway).toBe('G');
    expect(v[0]!.hops).toBe(0);
    expect(v[2]!.rung).toBe('feasible');
    expect(v[2]!.reason).toBe('not needed: the place is served by another satellite');
    expect(l.gatewaysUsed[0]!.mbps).toBeCloseTo(5, 9);
  });
  it('a laser within range makes the gateway-less satellite feasible with one hop', () => {
    // A overhead sees no gateway (F is 15° away); B 12° away sees F and is within laser range of A
    const positions = fleet([
      [0.5, 0.5],
      [0, 12],
    ]);
    const l = computeLadder({ place, positions, count: 2, region: null, gateways: [far], assumptions: A, whatIf });
    const a = l.verdicts.find((x) => x.i === 0)!;
    expect(a.rung).toBe('allocated');
    expect(a.hops).toBe(1);
    expect(a.gateway).toBe('F');
    const noLaser = computeLadder({
      place,
      positions,
      count: 2,
      region: null,
      gateways: [far],
      assumptions: { ...A, laserMaxRangeKm: { ...A.laserMaxRangeKm, value: 500 } },
      whatIf,
    });
    expect(noLaser.verdicts.find((x) => x.i === 0)!.reason).toBe('no gateway in view and no laser path');
    expect(noLaser.feasible).toBe(0);
  });
});
describe('ladder counterfactuals', () => {
  it('what-ifs: disabling the only gateway removes feasibility; lowering the mask adds eligible but not feasible', () => {
    const positions = fleet([
      [0.5, 0.5],
      [0, 12],
    ]);
    const base: LadderInput = {
      place,
      positions,
      count: 2,
      region: null,
      gateways: [near],
      assumptions: { ...A, laserMaxRangeKm: { ...A.laserMaxRangeKm, value: 500 } },
      whatIf,
    };
    const off = computeLadder({ ...base, whatIf: { ...whatIf, disabledGateways: new Set(['g']) } });
    expect(off.feasible).toBe(0);
    expect(off.allocated).toBe(0);
    const low = computeLadder({ ...base, whatIf: { ...whatIf, maskDeg: 10 } });
    expect(low.eligible).toBe(2); // B at ~14° clears a 10° mask
    expect(low.feasible).toBe(1); // but sees no gateway and has no laser: eligible is not feasible
  });
  it('without a regional demand file the allocated rung is still modeled for the place alone', () => {
    const positions = fleet([[0.5, 0.5]]);
    const l = computeLadder({
      place,
      positions,
      count: 1,
      region: null,
      gateways: [{ ...near, status: 'mapped', dishes: 0 }],
      assumptions: A,
      whatIf,
    });
    expect(l.allocated).toBe(1);
    expect(l.regionServedFraction).toBeNull();
    expect(l.problem!.gwCap[0]).toBe(8000); // default dishes × Mbps per dish
  });
});

it('reports only demand for the matched H3 row, separate from the point probe', () => {
  const region = [{ ...place, h3: 'home', population: 200, demandMbps: 10, background: false }];
  const input = {
    place,
    region,
    positions: fleet([[0.5, 0.5]]),
    count: 1,
    gateways: [near],
    assumptions: A,
    whatIf,
    homeH3: 'home',
  };
  expect(computeLadder(input).local).toMatchObject({ met: 1, population: 200, satellites: [0] });
  expect(computeLadder({ ...input, homeH3: 'missing' }).local).toBeNull();
  expect(computeLadder({ ...input, gateways: [] }).local?.met).toBe(0);
  expect(computeLadder({ ...input, whatIf: { ...whatIf, demandMultiplier: 0 } }).local?.met).toBeNull();
});

it('keeps a GSO-excluded overhead satellite visible but out of gateway counts', () => {
  const assumptions = { ...A, gsoExclusionDeg: { ...A.gsoExclusionDeg, value: 10 } };
  const l = computeLadder({
    place,
    positions: fleet([[0, 0]]),
    count: 1,
    region: null,
    gateways: [near],
    assumptions,
    whatIf,
  });
  expect([l.visible, l.eligible, l.feasible, l.allocated]).toEqual([1, 0, 0, 0]);
});

it('matches independent solves when local demand triples and capacity binds', () => {
  const region = [{ ...place, h3: 'home', population: 200, demandMbps: 60, background: false }];
  const input = {
    place,
    positions: fleet([[0, 0]]),
    count: 1,
    region,
    homeH3: 'home',
    gateways: [near],
    assumptions: A,
    whatIf,
  };
  const pair = pairedSlot(input);
  const independent = computeLadder({ ...input, region: region.map((c) => ({ ...c, demandMbps: 180 })) });
  expect(pair.triple).toEqual(independent.local);
  expect(pair.triple.met!).toBeLessThan(pair.base.met!);
});
it('counts only adjacent switches and reports trailing gaps in seconds', () => {
  const samples = [0, 1, undefined, 0, undefined, undefined].map((active) => ({
    active,
    demand: 2,
    served: active === undefined ? 0 : 2,
  }));
  expect(summarize(samples)).toEqual({ switches: 1, longest: 30, met: 0.5 });
});

/** A 0.05 Mbps home cell under three satellites, all stable, with satellite 2 as the previous one. */
function smallCell() {
  const region = [{ ...place, h3: 'home', population: 1, demandMbps: 0.05, background: false }];
  const input = {
    place,
    positions: fleet([
      [0, 0],
      [0, 1],
      [0, 2],
    ]),
    count: 3,
    region,
    homeH3: 'home',
    gateways: [near],
    assumptions: A,
    whatIf,
    previousSatellite: 2,
    staySlots: new Map([0, 1, 2].map((i) => [i, 1])),
  };
  return { region, input };
}
const was = (active: number) => ({ active, demand: 0, served: 0 });

it('remembers a small cell independently in each load scenario and releases lost links', () => {
  const { input } = smallCell();
  const pair = pairedSlot(input, 1);
  expect(pair.base.satellites).toEqual([2]);
  expect(pair.triple.satellites).toEqual([1]);
  // the forecast carries each scenario's own satellite into the next slot; 0.05 Mbps is met in full, 3× is 0.15
  expect(forecastSlot(input, 0, { base: was(2), triple: was(1) })).toEqual({
    base: { active: 2, demand: 0.05, served: 0.05 },
    triple: { active: 1, demand: 0.05 * 3, served: 0.05 * 3 },
  });
  const leaving = pairedSlot({ ...input, staySlots: new Map([[1, 1]]) }, 2);
  expect(leaving.base.satellites).toEqual([1]);
  expect(leaving.triple.satellites).toEqual([1]);
  expect(computeLadder({ ...input, gateways: [] }).local?.satellites).toEqual([]);
  // The previous satellite has set: the stable satellite that stays longest takes over, and the higher one on a tie
  // (satellite 0 is overhead, satellite 1 a degree east).
  const lost = fleet([
    [0, 0],
    [0, 1],
    [0, 80],
  ]);
  const after = (stay: [number, number][]) =>
    computeLadder({ ...input, positions: lost, staySlots: new Map(stay) }).local?.satellites;
  expect(
    after([
      [0, 2],
      [1, 9],
    ]),
  ).toEqual([1]);
  expect(
    after([
      [0, 9],
      [1, 2],
    ]),
  ).toEqual([0]);
  expect(
    after([
      [0, 4],
      [1, 4],
    ]),
  ).toEqual([0]);
  expect(
    after([
      [0, 0],
      [1, 1],
    ]),
  ).toEqual([1]);
});

it('carries each load scenario’s own satellite through a forecast slot when capacity binds', () => {
  const { region, input } = smallCell();
  // Two satellites, one 100 Mbps beam each for the cell: 70 Mbps fits on the base scenario's satellite; at 3× the
  // cell asks 210 and gets 100 from each, so the 3× scenario keeps its own satellite (equal traffic, within 10%).
  const busy = {
    ...input,
    positions: fleet([
      [0, 0],
      [0, 1],
    ]),
    count: 2,
    region: [{ ...region[0]!, demandMbps: 70 }],
    staySlots: new Map([0, 1].map((i) => [i, 1])),
  };
  expect(forecastSlot(busy, 0, { base: was(0), triple: was(1) })).toEqual({
    base: { active: 0, demand: 70, served: 70 },
    triple: { active: 1, demand: 210, served: 200 },
  });
  expect(forecastSlot(busy, 0, { base: was(1), triple: was(0) }).triple.active).toBe(0);
});
