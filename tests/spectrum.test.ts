import { describe, expect, it } from 'vitest';
import { filedKaUplinkGHz } from '../src/engine/network/spectrum';
import type { AssumptionSet, GatewaySite } from '../src/engine/network/ladder';
import { gatewayCapacity, spectrumShare } from '../src/engine/network/rules';

// the plan most SpaceX gateway filings list (e.g. 'Anotha One' GW): Ka 17.8–18.6, 18.8–19.3 down; 27.5–29.1, 29.5–30 up
const PLAN = [
  { direction: 'down' as const, lowGHz: 17.8, highGHz: 18.6 },
  { direction: 'down' as const, lowGHz: 18.8, highGHz: 19.3 },
  { direction: 'up' as const, lowGHz: 27.5, highGHz: 29.1 },
  { direction: 'up' as const, lowGHz: 29.5, highGHz: 30.0 },
  { direction: 'up' as const, lowGHz: 81, highGHz: 86 }, // E band, not Ka
];

describe('filed Ka uplink', () => {
  it('sums the uplink ranges inside 27.5–30 GHz: 1.6 + 0.5 = 2.1 GHz', () => expect(filedKaUplinkGHz(PLAN)).toBe(2.1));
  it('without the UMFUS band (27.5–28.35): 0.75 + 0.5 = 1.25 GHz', () =>
    expect(filedKaUplinkGHz(PLAN, true)).toBe(1.25));
  it('counts overlapping ranges once', () =>
    expect(
      filedKaUplinkGHz([
        { direction: 'up', lowGHz: 28, highGHz: 29 },
        { direction: 'both', lowGHz: 28.5, highGHz: 29.5 },
      ]),
    ).toBe(1.5));
  it('is undefined when nothing in Ka uplink is filed', () => {
    expect(filedKaUplinkGHz(undefined)).toBeUndefined();
    expect(filedKaUplinkGHz(PLAN.slice(0, 2))).toBeUndefined();
  });
});

describe('gateway capacity', () => {
  const a = {
    gatewayDefaultDishes: { value: 8 },
    gatewayMbpsPerDish: { value: 10000 },
    gatewayKaUpGHzFull: { value: 2.1 },
  } as unknown as AssumptionSet;
  const site = (o: Partial<GatewaySite>): GatewaySite => ({
    id: 'g',
    name: 'g',
    lat: 0,
    lon: 0,
    status: 'licensed',
    dishes: 8,
    ...o,
  });
  it('a site filing the full plan has full capacity: 8 × 10 Gbps', () =>
    expect(gatewayCapacity(site({ kaUpGHz: 2.1, kaUpNoUmfusGHz: 1.25 }), a)).toBe(80000));
  it('without UMFUS it keeps 1.25 / 2.1 of it', () =>
    expect(gatewayCapacity(site({ kaUpGHz: 2.1, kaUpNoUmfusGHz: 1.25 }), a, true)).toBeCloseTo(
      (80000 * 1.25) / 2.1,
      6,
    ));
  it('a site with nothing filed is assumed full, with or without the lever', () => {
    expect(spectrumShare(site({}), a)).toBe(1);
    expect(spectrumShare(site({}), a, true)).toBe(1);
  });
});
