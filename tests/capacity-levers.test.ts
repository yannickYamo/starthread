/** Puchol's levers reach the problem the solvers see (ADR-016): GSO protection removes links near the arc, beam spread
 * raises the share of off-nadir links, the beam cap and the spectrum lever arrive intact. */
import { describe, expect, it } from 'vitest';
import { buildProblem, type AssumptionSet, type LadderInput } from '../src/engine/network/ladder';
import { applyScenario } from '../src/engine/network/levers';
import { observerEcef } from '../src/engine/orbital/frames';
import { footprintCells, site } from '../src/engine/network/geometry';

const v = <T>(value: T) => ({ value, provenance: 'assumed' as const, source: '' });
const A: AssumptionSet = {
  id: 't',
  title: 't',
  units: 'Mbps',
  userMaskDeg: v(25),
  gatewayMaskDeg: v(25),
  beamsPerSatellite: v(48),
  mbpsPerBeam: v(700),
  tdm: v(1),
  gatewayMbpsPerDish: v(10000),
  gatewayDefaultDishes: v(8),
  laserMbpsPerLink: v(2000),
  laserNeighbours: v(1),
  laserMaxRangeKm: v(3000),
  laserHopLimit: v(1),
  backgroundWeight: v(0.8),
  gatewayStatusesCounted: v(['licensed']),
  gsoExclusionDeg: v(10),
  nadirFootprintCells: v(1),
  beamSpreadMax: v(1),
  maxBeamsPerCell: v<number | null>(null),
  gatewayKaUpGHzFull: v(2.1),
  satelliteFeederMbps: v<number | null>(null),
};

// the place on the equator: the geostationary arc passes through its zenith and runs east-west
const place = { lat: 0, lon: 0 };
const overhead = observerEcef(0, 0, 550);
const north = observerEcef(4, 0, 550); // due north, about 50° up: 40° from the arc
const buf = new Float32Array(12);
buf.set(overhead, 0);
buf.set(north, 6);
const gw = { id: 'g', name: 'G', lat: 1, lon: 1, status: 'licensed', dishes: 8, kaUpGHz: 2.1, kaUpNoUmfusGHz: 1.25 };
const input = (a: AssumptionSet = A): LadderInput => ({
  place,
  positions: buf,
  count: 2,
  region: null,
  gateways: [gw],
  assumptions: a,
  whatIf: { maskDeg: 25, disabledGateways: new Set(), demandMultiplier: 1 },
});
const satsLinked = (i: LadderInput) => {
  const { problem, satIndex } = buildProblem(i);
  return Array.from(problem.linkSat).map((s) => satIndex[s]);
};

describe('GSO protection', () => {
  it('drops the satellite in line with the arc and keeps the one 40° from it', () => {
    expect(satsLinked(input())).toEqual([1]);
  });
  it('with protection off both serve', () => {
    expect(satsLinked(applyScenario(input(), { gsoExclusionDeg: 0 }))).toEqual([0, 1]);
  });
});

describe('beam spread', () => {
  const base = applyScenario(input(), { gsoExclusionDeg: 0 });
  it('is off by default: every link shares a beam tdm ways', () => {
    expect(Array.from(buildProblem(base).problem.share)).toEqual([1, 1]);
  });
  it('with spread allowed, the overhead link stays one cell and the slanted one takes its footprint', () => {
    const p = buildProblem(applyScenario(base, { beamSpreadMax: 30 })).problem;
    const expected = Math.floor(footprintCells(site(0, 0), north));
    expect(expected).toBeGreaterThan(1);
    expect(Array.from(p.share)).toEqual([1, expected]);
  });
  it('the spread lever caps it', () => {
    expect(Array.from(buildProblem(applyScenario(base, { beamSpreadMax: 2 })).problem.share)).toEqual([1, 2]);
  });
});

describe('beams per cell and spectrum', () => {
  it('uncapped is Infinity in the problem; a cap arrives as set', () => {
    expect(buildProblem(input()).problem.maxBeamsPerCell).toBe(Infinity);
    expect(buildProblem(applyScenario(input(), { maxBeamsPerCell: 3 })).problem.maxBeamsPerCell).toBe(3);
  });
  it('without UMFUS the gateway keeps 1.25 / 2.1 of its 80 Gbps', () => {
    expect(buildProblem(input()).problem.gwCap[0]).toBe(80000);
    expect(buildProblem(applyScenario(input(), { noUmfus: true })).problem.gwCap[0]).toBeCloseTo(
      (80000 * 1.25) / 2.1,
      6,
    );
  });
  it('every lever is marked what-if in the assumption set it produces', () => {
    const a = applyScenario(input(), { gsoExclusionDeg: 5, beamSpreadMax: 10, maxBeamsPerCell: 6 }).assumptions;
    expect([a.gsoExclusionDeg, a.beamSpreadMax, a.maxBeamsPerCell].map((x) => [x.value, x.provenance])).toEqual([
      [5, 'what-if'],
      [10, 'what-if'],
      [6, 'what-if'],
    ]);
  });
});
