import { describe, it, expect } from 'vitest';
import { windowRun, routeRun, greatCircle } from '../src/engine/network/scenario-run';
import type { AssumptionSet, LadderInput } from '../src/engine/network/ladder';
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
  gatewayStatusesCounted: { value: ['licensed'], provenance: 'assumed', source: '' },
  gsoExclusionDeg: { value: 0, provenance: 'assumed', source: '' }, // off: these fixtures predate the GSO arc
  nadirFootprintCells: { value: 1, provenance: 'assumed', source: '' },
  beamSpreadMax: { value: 1, provenance: 'assumed', source: '' },
  maxBeamsPerCell: { value: null, provenance: 'assumed', source: '' },
  gatewayKaUpGHzFull: { value: 2.1, provenance: 'assumed', source: '' },
  satelliteFeederMbps: { value: null, provenance: 'assumed', source: '' },
};
const fleet = (pts: [number, number][]) => {
  const b = new Float32Array(pts.length * 6);
  pts.forEach(([la, lo], i) => b.set(observerEcef(la, lo, 500), i * 6));
  return b;
};
const base: LadderInput = {
  place: { lat: 0, lon: 0 },
  positions: fleet([[0.5, 0.5]]),
  count: 1,
  region: null,
  gateways: [{ id: 'g', name: 'G', lat: 1, lon: 1, status: 'licensed', dishes: 8 }],
  assumptions: A,
  whatIf: { maskDeg: 25, disabledGateways: new Set<string>(), demandMultiplier: 1 },
};

describe('window and route runs', () => {
  it('a window gives one baseline and one scenario per snapshot, from that snapshot', () => {
    const r = windowRun(
      base,
      [
        { tMs: 0, positions: fleet([[0.5, 0.5]]) },
        { tMs: 15000, positions: fleet([[40, 40]]) }, // the satellite has gone: nothing visible
      ],
      { disabledGateways: ['g'] },
    );
    expect(r).toHaveLength(2);
    expect(r[0]!.baseline.allocated).toBe(1);
    expect(r[0]!.scenario.feasible).toBe(0);
    expect(r[1]!.baseline.visible).toBe(0);
  });
  it('a route sample is the place alone at that instant, with the distance to the nearest counted gateway', () => {
    const r = routeRun(base, [
      { tMs: 0, lat: 0, lon: 0, positions: fleet([[0.5, 0.5]]) },
      { tMs: 1, lat: 0, lon: 30, positions: fleet([[0.5, 30.5]]) },
    ]);
    expect(r[0]!.feasible).toBe(1);
    expect(r[0]!.hops).toBe(0);
    expect(r[0]!.gateway).toBe('G');
    expect(r[0]!.nearestGatewayKm).toBeCloseTo(157, -1);
    expect(r[1]!.feasible).toBe(0); // 3,300 km from the only gateway, no relay
  });
  it('the great circle starts and ends at the endpoints and passes north of the rhumb line', () => {
    const p = greatCircle({ lat: 40.64, lon: -73.78 }, { lat: 51.47, lon: -0.45 }, 11);
    expect(p[0]!.lat).toBeCloseTo(40.64, 6);
    expect(p[10]!.lon).toBeCloseTo(-0.45, 6);
    expect(Math.max(...p.map((x) => x.lat))).toBeGreaterThan(51.47);
  });
});
