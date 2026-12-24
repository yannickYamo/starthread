import { describe, it, expect } from 'vitest';
import {
  diagnose,
  candidateGateways,
  bindingConstraints,
  writeBrief,
  relaxations,
} from '../src/engine/network/diagnose';
import { computeLadder, type AssumptionSet, type LadderInput, type RegionCell } from '../src/engine/network/ladder';
import { observerEcef } from '../src/engine/orbital/frames';

const v = (value: number) => ({ value, provenance: 'assumed' as const, source: '' });
const A: AssumptionSet = {
  id: 'a',
  title: 'a',
  units: 'Mbps',
  userMaskDeg: v(25),
  gatewayMaskDeg: v(25),
  beamsPerSatellite: v(3),
  mbpsPerBeam: v(100),
  tdm: v(1),
  gatewayMbpsPerDish: v(10),
  gatewayDefaultDishes: v(1),
  laserMbpsPerLink: v(500),
  laserNeighbours: v(1),
  laserMaxRangeKm: v(500),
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
const B: AssumptionSet = { ...A, id: 'b', gatewayMbpsPerDish: v(1000) };
/** The same limits with a different laser number: a second set that should agree with A. */
const A2: AssumptionSet = { ...A, id: 'a2', laserMbpsPerLink: v(100) };
function fleet(points: [number, number][]): Float32Array {
  const buf = new Float32Array(points.length * 6);
  points.forEach(([lat, lon], i) => buf.set(observerEcef(lat, lon, 500), i * 6));
  return buf;
}
const cell = (h3: string, lat: number, lon: number): RegionCell => ({
  h3,
  lat,
  lon,
  population: 1000,
  demandMbps: 50,
  background: false,
});
/** One satellite with three beams overhead, a 10 Mbps licensed gateway (feeder-bound) and a filed site next to it. */
const base: LadderInput = {
  place: { lat: 0, lon: 0 },
  positions: fleet([[0.5, 0.5]]),
  count: 1,
  homeH3: 'h',
  region: [cell('h', 0, 0), cell('k', 0.5, 0)],
  gateways: [
    { id: 'g', name: 'G', lat: 1, lon: 1, status: 'licensed', dishes: 1 },
    { id: 'f', name: 'Filed', lat: 1, lon: -1, status: 'filed', dishes: 8 },
  ],
  assumptions: A,
  whatIf: { maskDeg: 25, disabledGateways: new Set<string>(), demandMultiplier: 1 },
};

describe('diagnosis', () => {
  it('ranks uncounted sites in view as gateway candidates', () => {
    const l = computeLadder(base);
    const c = candidateGateways(base, l);
    expect(c.map((x) => x.id)).toEqual(['f']);
    expect(c[0]!.dishes).toBe(8);
  });
  it('offers a named hypothetical site at the place when no listed site is in view', () => {
    const noSites = { ...base, gateways: [] };
    const c = candidateGateways(noSites, computeLadder(noSites));
    expect(c).toHaveLength(1);
    expect(c[0]!.name).toContain('hypothetical');
    expect([c[0]!.lat, c[0]!.lon]).toEqual([0, 0]);
  });
  it('tallies why eligible satellites stop short', () => {
    const l = computeLadder({ ...base, gateways: [] });
    expect(bindingConstraints(l)[0]!.reason).toBe('no gateway in view and no laser path');
  });
  it('finds the feeder as the limit, the gateway as the best relaxation, and says it is robust across sets', async () => {
    const progress: number[] = [];
    const d = await diagnose(base, [A, A2], { onProgress: (n) => void progress.push(n) });
    expect(d).not.toBeNull();
    expect(d!.baseline.served).toBeCloseTo(5 / 100, 3); // a 10 Mbps feeder: 5 to the place, 5 left for 100 Mbps of cells
    expect(d!.gateways[0]).toEqual({ name: 'G', utilisation: 1 });
    const gw = d!.single.find((r) => r.key === 'gateway')!;
    expect(gw.deltaPp).toBeGreaterThan(50);
    expect(d!.single.find((r) => r.key === 'beams')!.deltaPp).toBe(0); // beams do not help while backhaul binds
    expect(d!.pair!.keys[0]).toBe('gateway');
    expect(d!.sets.map((s) => s.preferred)).toEqual(['gateway', 'gateway']);
    expect(d!.robustness).toBe('robust');
    expect(d!.brief).toContain('Baseline served 5%');
    expect(d!.brief).toContain('+gateway at Filed');
    expect(d!.brief).toContain('robust');
    expect(d!.brief).toMatch(/beams ×2, laser capacity ×2, mask 20° and place priority ×4 change nothing/);
    expect(progress.at(-1)).toBe(progress.length);
  });
  it('can be cancelled from the progress callback', async () => {
    const d = await diagnose(base, [A], { onProgress: (n) => n < 3 });
    expect(d).toBeNull();
  });
  it('reports a flip when the sets disagree', async () => {
    // under B the gateway is huge, so the feeder no longer binds and beams become the limit
    const d = await diagnose({ ...base, assumptions: B }, [B, A]);
    expect(d!.sets.map((s) => s.preferred)).toEqual([null, 'gateway']); // B serves everything already
    expect(d!.robustness).toBe('sensitive');
    expect(d!.brief).toContain('Sensitive to assumptions');
  });
});
describe('generated diagnostic brief', () => {
  it('the brief never recommends; it reports numbers and the limit', () => {
    const d = {
      assumptionSet: 'a',
      baseline: { served: 0.5, allocated: 1, feasible: 1, eligible: 2, visible: 3 },
      binding: [{ reason: 'beams exhausted', count: 1 }],
      gateways: [],
      candidate: null,
      single: [
        {
          key: 'beams' as const,
          label: 'beams ×2',
          served: 0.7,
          allocated: 1,
          feasible: 1,
          eligible: 2,
          visible: 3,
          deltaPp: 20,
        },
      ],
      pair: null,
      sets: [],
      robustness: 'single-set' as const,
      brief: '',
    };
    const text = writeBrief(d, A);
    expect(text).not.toMatch(/recommend|should/i);
    expect(text).toContain('beams ×2 +20.0 pts');
    expect(relaxations(null, 25)).toHaveLength(4);
  });
});
