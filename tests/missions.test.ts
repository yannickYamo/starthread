import { describe, it, expect } from 'vitest';
import { MISSIONS, checkContract, missionById } from '../src/app/missions';
import type { Outcome } from '../src/engine/network/diagnose';

const o = (p: Partial<Outcome>): Outcome => ({ served: 0, allocated: 0, feasible: 0, eligible: 0, visible: 0, ...p });

describe('missions', () => {
  it('ships missions 1-5, each with as many checks as expectations, at a study region or along a route', () => {
    expect(MISSIONS.map((m) => m.id)).toEqual(['clinic', 'lights-out', 'lowering', 'launch-day', 'crossing']);
    for (const m of MISSIONS) {
      expect(m.contract.checks).toHaveLength(m.contract.expectations.length);
      expect(m.route ? m.region === '' : ['nairobi', 'phoenix', 'paris'].includes(m.region)).toBe(true);
    }
  });
  it('the crossing checks relays only where the route is far from every counted gateway', () => {
    const m = missionById('crossing')!;
    const s = (km: number, feasible: number, hops: number | null) => ({
      tMs: 0,
      lat: 0,
      lon: 0,
      feasible,
      allocated: feasible ? 1 : 0,
      hops,
      gateway: null,
      nearestGatewayKm: km,
    });
    const ok = checkContract(m, {
      baselineGateways: 0,
      baseline: o({}),
      scenario: null,
      diagnosis: null,
      route: [s(200, 1, 0), s(2000, 1, 2), s(2500, 0, null)],
    });
    expect(ok.map((x) => x.verdict)).toEqual(['met', 'met']);
    const bad = checkContract(m, {
      baselineGateways: 0,
      baseline: o({}),
      scenario: null,
      diagnosis: null,
      route: [s(200, 0, null), s(2000, 1, 0)],
    });
    expect(bad.map((x) => x.verdict)).toEqual(['not met', 'not met']);
  });
});
describe('mission contract outcomes', () => {
  it('a check that needs a run it did not get says "not testable", never "met"', () => {
    const r = checkContract(missionById('lowering')!, {
      baselineGateways: 0,
      baseline: o({ visible: 400 }),
      scenario: null,
      diagnosis: null,
    });
    expect(r.map((x) => x.verdict)).toEqual(['not testable', 'not testable']);
  });
  it('the lowering contract reads the counterfactual against the observed slot', () => {
    const m = missionById('lowering')!;
    const met = checkContract(m, {
      baselineGateways: 0,
      baseline: o({ visible: 400, eligible: 60, served: 0.08 }),
      scenario: o({ visible: 480, eligible: 70, served: 0.09 }),
      diagnosis: null,
    });
    expect(met.map((x) => x.verdict)).toEqual(['met', 'met']);
    const notMet = checkContract(m, {
      baselineGateways: 0,
      baseline: o({ visible: 400, eligible: 60, served: 0.08 }),
      scenario: o({ visible: 390, eligible: 60, served: 0.2 }),
      diagnosis: null,
    });
    expect(notMet.map((x) => x.verdict)).toEqual(['not met', 'not met']);
  });
  it('lights out: a reroute within one point meets the N-1 expectation', () => {
    const m = missionById('lights-out')!;
    const r = checkContract(m, {
      baselineGateways: 3,
      baseline: o({ allocated: 1, served: 0.58 }),
      scenario: o({ allocated: 1, served: 0.575 }),
      diagnosis: null,
    });
    expect(r.map((x) => x.verdict)).toEqual(['met', 'met']);
  });
});

describe('the clinic contract', () => {
  it('a missing +gateway row is "not met", never vacuously met', () => {
    const m = missionById('clinic')!;
    const d = {
      single: [{ key: 'beams', deltaPp: 0 }],
      robustness: 'no-gain',
    } as unknown as import('../src/engine/network/diagnose').Diagnosis;
    const r = checkContract(m, { baselineGateways: 0, baseline: o({}), scenario: null, diagnosis: d });
    expect(r[1]!.verdict).toBe('not met');
  });
});
