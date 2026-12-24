import { describe, it, expect } from 'vitest';
import { acrossAssumptionSets, acrossRegionExtents, interventionRobustness } from '../src/engine/network/sensitivity';
import type { AssumptionSet, LadderInput, RegionCell } from '../src/engine/network/ladder';
import { observerEcef } from '../src/engine/orbital/frames';

const v = (value: number) => ({ value, provenance: 'assumed' as const, source: '' });
const A: AssumptionSet = {
  id: 'a',
  title: 'a',
  units: 'Mbps',
  userMaskDeg: v(25),
  gatewayMaskDeg: v(25),
  beamsPerSatellite: v(2),
  mbpsPerBeam: v(100),
  tdm: v(1),
  gatewayMbpsPerDish: v(1000),
  gatewayDefaultDishes: v(8),
  laserMbpsPerLink: v(500),
  laserNeighbours: v(1),
  laserMaxRangeKm: v(3000),
  laserHopLimit: v(1),
  backgroundWeight: v(0.8),
  gatewayStatusesCounted: { value: ['licensed', 'mapped'], provenance: 'assumed', source: '' },
  gsoExclusionDeg: { value: 0, provenance: 'assumed', source: '' }, // off: these fixtures predate the GSO arc
  nadirFootprintCells: { value: 1, provenance: 'assumed', source: '' },
  beamSpreadMax: { value: 1, provenance: 'assumed', source: '' },
  maxBeamsPerCell: { value: null, provenance: 'assumed', source: '' },
  gatewayKaUpGHzFull: { value: 2.1, provenance: 'assumed', source: '' },
  satelliteFeederMbps: { value: null, provenance: 'assumed', source: '' },
};
/** The same fleet under a 40° mask: the satellite 12° away drops below it. */
const B: AssumptionSet = { ...A, id: 'b', userMaskDeg: v(40) };

function fleet(points: [number, number][]): Float32Array {
  const buf = new Float32Array(points.length * 6);
  points.forEach(([lat, lon], i) => buf.set(observerEcef(lat, lon, 500), i * 6));
  return buf;
}
const cell = (h3: string, lat: number, lon: number, background: boolean): RegionCell => ({
  h3,
  lat,
  lon,
  population: 1000,
  demandMbps: 20,
  background,
});
const near = { id: 'g', name: 'G', lat: 1, lon: 1, status: 'licensed', dishes: 8 };
const base: LadderInput = {
  place: { lat: 0, lon: 0 },
  positions: fleet([
    [0.5, 0.5],
    [0, 12],
    [5, 0],
  ]),
  count: 3,
  region: [cell('h', 0, 0, false), cell('b', 0, 1, true)],
  gateways: [near],
  assumptions: A,
  whatIf: { maskDeg: 25, disabledGateways: new Set<string>(), demandMultiplier: 1 },
};

describe('sensitivity across assumption sets', () => {
  it('reports one row per set with that set’s own mask', () => {
    const rows = acrossAssumptionSets(base, [A, B]);
    expect(rows.map((r) => r.assumptionSet)).toEqual(['a', 'b']);
    expect(rows[0]!.eligible).toBe(2);
    expect(rows[1]!.eligible).toBeLessThan(rows[0]!.eligible); // the 40° mask excludes the low satellite
    expect(rows[0]!.allocated).toBe(1);
  });
});

describe('region extents', () => {
  it('lists no-ring, as-modeled and the wider ring with their cell counts', () => {
    const wider = [...base.region!, cell('w', 0, 2, true)];
    const rows = acrossRegionExtents(base, wider);
    expect(rows.map((r) => r.label)).toEqual(['no background ring', 'as modeled', 'wider ring']);
    expect(rows.map((r) => r.backgroundCells)).toEqual([0, 1, 2]);
    expect(rows.every((r) => r.cells === 1)).toBe(true);
    expect(new Set(rows.map((r) => r.allocated)).size).toBe(1); // converged on this toy
  });
  it('works without a region', () => {
    const rows = acrossRegionExtents({ ...base, region: null }, null);
    expect(rows).toHaveLength(2);
    expect(rows[1]!.regionServedFraction).toBeNull();
  });
});

describe('intervention robustness', () => {
  it('a zero-effect intervention is robust with zero deltas', () => {
    const r = interventionRobustness(
      base,
      (i) => ({ ...i, whatIf: { ...i.whatIf, disabledGateways: new Set(['nope']) } }),
      [A, B],
    );
    expect(r.robust).toBe(true);
    expect(r.rows.map((x) => x.deltaPp)).toEqual([0, 0]);
  });
  it('disabling the only gateway drops service under every set', () => {
    const r = interventionRobustness(
      base,
      (i) => ({ ...i, whatIf: { ...i.whatIf, disabledGateways: new Set(['g']) } }),
      [A, B],
    );
    expect(r.robust).toBe(true);
    expect(r.rows.every((x) => x.deltaPp !== null && x.deltaPp < 0)).toBe(true);
  });
});
