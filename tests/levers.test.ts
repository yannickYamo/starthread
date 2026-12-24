import { describe, it, expect } from 'vitest';
import { jainIndex } from '../src/engine/network/scenario-run';
import {
  applyScenario,
  loweredPositions,
  describeScenario,
  assumptionsFor,
  addPlane,
} from '../src/engine/network/levers';
import { computeLadder, type AssumptionSet, type LadderInput } from '../src/engine/network/ladder';
import { observerEcef, geodetic } from '../src/engine/orbital/frames';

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
function fleet(points: [number, number, number?][]): Float32Array {
  const buf = new Float32Array(points.length * 6);
  points.forEach(([lat, lon, alt], i) => buf.set(observerEcef(lat, lon, alt ?? 500), i * 6));
  return buf;
}
const far = { id: 'f', name: 'F', lat: 0, lon: 15, status: 'licensed', dishes: 8 };
const base: LadderInput = {
  place: { lat: 0, lon: 0 },
  positions: fleet([
    [0.5, 0.5],
    [0, 12],
  ]),
  count: 2,
  region: null,
  gateways: [far],
  assumptions: A,
  whatIf: { maskDeg: 25, disabledGateways: new Set<string>(), demandMultiplier: 1 },
};

describe('levers rewrite the input, not the engine', () => {
  it('the empty scenario is the baseline', () => {
    const l0 = computeLadder(base);
    const l1 = computeLadder(applyScenario(base, {}));
    expect([l1.visible, l1.eligible, l1.feasible, l1.allocated]).toEqual([
      l0.visible,
      l0.eligible,
      l0.feasible,
      l0.allocated,
    ]);
  });
  it('an extra gateway is counted under its own what-if status', () => {
    // with the laser range cut, satellite A has no path; a what-if gateway under it restores one
    const noLaser = applyScenario(base, { laserMultiplier: 1, extraGateways: [] });
    noLaser.assumptions = { ...A, laserMaxRangeKm: v(500) };
    expect(computeLadder(noLaser).feasible).toBe(0);
    const withGw = applyScenario(noLaser, { extraGateways: [{ id: 'x', name: 'X', lat: 1, lon: 1, dishes: 8 }] });
    const l = computeLadder(withGw);
    expect(l.feasible).toBe(1);
    expect(l.gatewaysUsed[0]!.name).toBe('X');
    expect(withGw.assumptions.gatewayStatusesCounted.value).toContain('what-if');
  });
  it('assumption overrides are marked what-if and keep the rest', () => {
    const a = assumptionsFor(A, { beamsMultiplier: 2, tdm: 4, laserHopLimit: 3, laserMultiplier: 0.5 });
    expect(a.beamsPerSatellite.value).toBe(4);
    expect(a.beamsPerSatellite.provenance).toBe('what-if');
    expect(a.tdm.value).toBe(4);
    expect(a.laserHopLimit.value).toBe(3);
    expect(a.laserMbpsPerLink.value).toBe(250);
    expect(a.mbpsPerBeam).toBe(A.mbpsPerBeam);
  });
  it('disabled gateways and the mask compose with the base what-ifs', () => {
    const i = applyScenario(
      { ...base, whatIf: { ...base.whatIf, disabledGateways: new Set(['q']) } },
      { disabledGateways: ['f'], maskDeg: 10, homePriority: 4 },
    );
    expect([...i.whatIf.disabledGateways].sort()).toEqual(['f', 'q']);
    expect(i.whatIf.maskDeg).toBe(10);
    expect(i.whatIf.homePriority).toBe(4);
    expect(base.whatIf.disabledGateways.size).toBe(0); // the baseline is untouched
  });
});
describe('orbital and scheduling levers', () => {
  it('the lowering moves only the chosen shell, radially, by the fraction asked', () => {
    const p = fleet([
      [0, 0, 550],
      [10, 10, 550],
      [20, 20, 480],
      [30, 30, 550],
    ]);
    const out = loweredPositions(p, 4, { fromAltKm: 550, toAltKm: 480, tolKm: 20, fraction: 2 / 3 });
    const alt = (buf: Float32Array, i: number) => geodetic([buf[i * 6]!, buf[i * 6 + 1]!, buf[i * 6 + 2]!]).altKm;
    expect(alt(out, 0)).toBeCloseTo(480, 0);
    expect(alt(out, 1)).toBeCloseTo(480, 0);
    expect(alt(out, 2)).toBeCloseTo(480, 0); // untouched, already there
    expect(alt(out, 3)).toBeCloseTo(550, 0); // beyond the fraction
    const g0 = geodetic([p[0]!, p[1]!, p[2]!]),
      g1 = geodetic([out[0]!, out[1]!, out[2]!]);
    expect(g1.lat).toBeCloseTo(g0.lat, 3);
    expect(g1.lon).toBeCloseTo(g0.lon, 3);
    expect(p[0]).not.toBe(out[0]); // a copy
  });
  it('describes every lever in words with the overridden value', () => {
    const lines = describeScenario(
      {
        maskDeg: 20,
        extraGateways: [{ id: 'x', name: 'X', lat: 0, lon: 0, dishes: 8 }],
        lowering: { fromAltKm: 480, toAltKm: 550, tolKm: 20, fraction: 1 },
        policy: 'share',
      },
      A,
    );
    expect(lines).toHaveLength(4);
    expect(lines[0]).toContain('20°');
    expect(lines[2]).toContain('counterfactual');
  });
  it('the share policy weighs a cell by the region mean over its own demand', () => {
    const cell = (h3: string, d: number) => ({ h3, lat: 0, lon: 0, population: 1, demandMbps: d, background: false });
    const region = [cell('a', 10), cell('b', 30)];
    const input = { ...base, region };
    const l = computeLadder(applyScenario(input, { policy: 'share' }));
    expect(Array.from(l.problem!.weight.slice(1))).toEqual([2, 2 / 3]);
    expect(Array.from(computeLadder(input).problem!.weight.slice(1))).toEqual([1, 1]);
  });
  it("Jain's index is 1 for equal shares and 1/n when one cell takes all", () => {
    expect(jainIndex([0.5, 0.5, 0.5])).toBeCloseTo(1, 9);
    expect(jainIndex([1, 0, 0, 0])).toBeCloseTo(0.25, 9);
    expect(jainIndex([0, 0])).toBe(0);
  });
});
describe('launch geometry', () => {
  it('a launch batch lands evenly phased in the reference plane, at the asked altitude', () => {
    // a satellite over the equator moving north-east in a 53° plane (Earth-fixed velocity = inertial − ω × r)
    const r = observerEcef(0, 0, 500);
    const sp = 7.61;
    const inc = (53 * Math.PI) / 180;
    const vi = [0, sp * Math.cos(inc), sp * Math.sin(inc)];
    const w = 7.2921159e-5;
    const vE = [vi[0]! + w * r[1], vi[1]! - w * r[0], vi[2]!];
    const pos = Float32Array.from([...r, ...vE]);
    const out = addPlane(pos, 1, { refIndex: 0, count: 4, altKm: 480 });
    expect(out.count).toBe(5);
    for (let j = 1; j <= 4; j++) {
      const q: [number, number, number] = [out.positions[j * 6]!, out.positions[j * 6 + 1]!, out.positions[j * 6 + 2]!];
      expect(geodetic(q).altKm).toBeGreaterThan(470);
      expect(geodetic(q).altKm).toBeLessThan(500);
      // in the plane: perpendicular to the normal r × v_inertial
      const n = [r[1] * vi[2]! - r[2] * vi[1]!, r[2] * vi[0]! - r[0] * vi[2]!, r[0] * vi[1]! - r[1] * vi[0]!];
      const dot = (n[0]! * q[0] + n[1]! * q[1] + n[2]! * q[2]) / Math.hypot(...n) / Math.hypot(...q);
      expect(Math.abs(dot)).toBeLessThan(1e-4);
      // the plane reaches 53° of latitude and no further
      expect(Math.abs(geodetic(q).lat)).toBeLessThanOrEqual(53.3);
    }
    // evenly phased: neighbours 90° apart
    const a = [out.positions[6]!, out.positions[7]!, out.positions[8]!];
    const b = [out.positions[12]!, out.positions[13]!, out.positions[14]!];
    const cos =
      (a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!) /
      Math.hypot(a[0]!, a[1]!, a[2]!) /
      Math.hypot(b[0]!, b[1]!, b[2]!);
    expect(cos).toBeCloseTo(0, 3);
    expect(
      applyScenario({ ...base, positions: pos, count: 1 }, { addedPlane: { refIndex: 0, count: 4, altKm: 480 } }).count,
    ).toBe(5);
  });
});
