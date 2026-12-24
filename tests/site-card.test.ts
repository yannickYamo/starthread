import { describe, it, expect } from 'vitest';
import { siteCard, type SiteContext } from '../src/app/site-card';
import type { GroundNode } from '../src/app/ground-network';

const fremont: GroundNode = {
  id: 'fcc-E240098',
  kind: 'gateway',
  operator: 'SpaceX',
  name: 'The Plaid Mode GW',
  lat: 37.49206,
  lon: -121.93672,
  precisionKm: 0.01,
  status: 'licensed',
  dishes: 40,
  source: 'FCC IBFS',
  licence: 'US Government work (public domain)',
  antennas: [{ count: 40, diameterM: 1.85 }],
  bands: ['E', 'Ka'],
  frequencies: [
    { band: 'Ka', direction: 'down', lowGHz: 17.8, highGHz: 18.6 },
    { band: 'Ka', direction: 'up', lowGHz: 27.5, highGHz: 29.1 },
    { band: 'E', direction: 'down', lowGHz: 71, highGHz: 76 },
    { band: 'E', direction: 'up', lowGHz: 81, highGHz: 86 },
  ],
  callSign: 'E240098',
  fileNumbers: ['SESLIC2024061901254'],
  filedDate: '2024-06-18',
  grantedDate: '2025-05-20',
};
const ctx = (over: Partial<SiteContext> = {}): SiteContext => ({
  around: { facilities: [], exchanges: [] },
  inView: 12,
  maskDeg: 25,
  routed: null,
  modelRan: false,
  ...over,
});
const value = (card: ReturnType<typeof siteCard>, label: string) => card.rows.find((r) => r.label === label);

describe('a ground site, explained', () => {
  it('shows a gateway’s filed antennas, bands and ranges, each marked as filed', () => {
    const c = siteCard(fremont, ctx());
    expect(c.title).toBe('The Plaid Mode GW');
    expect(value(c, 'antennas')).toEqual({ label: 'antennas', value: '40 × 1.85 m', kind: 'filed' });
    expect(value(c, 'bands')!.value).toBe('E and Ka');
    expect(value(c, 'uplink')!.value).toBe('Ka 27.5–29.1 GHz, E 81.0–86.0 GHz');
    expect(value(c, 'downlink')!.value).toBe('Ka 17.8–18.6 GHz, E 71.0–76.0 GHz');
    expect(value(c, 'call sign')!.value).toBe('E240098');
    expect(value(c, 'dates')!.value).toBe('filed 2024-06-18 · granted 2025-05-20');
  });
  it('marks the mask as assumed and what is in view and in use as modeled, never as observed links', () => {
    const c = siteCard(fremont, ctx({ routed: { mbps: 2500, capacityMbps: 40000, place: 'Fremont' }, modelRan: true }));
    expect(value(c, 'elevation mask')).toEqual({
      label: 'elevation mask',
      value: '25° (assumed; not in the filing)',
      kind: 'assumed',
    });
    expect(value(c, 'satellites in view')!.value).toContain('geometry, not links');
    expect(value(c, 'links in use')).toEqual({
      label: 'links in use',
      value: '2.5 of 40.0 Gbps routed for Fremont this slot',
      kind: 'modeled',
    });
    expect(value(siteCard(fremont, ctx({ modelRan: true })), 'links in use')!.value).toBe(
      'none routed for the current place this slot',
    );
    expect(value(siteCard(fremont, ctx()), 'links in use')!.value).toContain('choose a place');
  });
});
describe('point of presence card', () => {
  it('explains a point of presence’s code and lists the facilities and exchanges in its metro', () => {
    const pop: GroundNode = {
      id: 'pop-snjecax1',
      kind: 'pop',
      name: 'San Jose (SJC) PoP',
      code: 'snjecax1',
      iata: 'SJC',
      prefixes: 63,
      lat: 37.362,
      lon: -121.929,
      precisionKm: 25,
      status: 'listed',
      dishes: 0,
      source: 'Starlink pops.csv',
      licence: '',
    };
    const sv1: GroundNode = {
      id: 'fac-1',
      kind: 'facility',
      name: 'Equinix SV1/SV5/SV10',
      lat: 37.2422,
      lon: -121.7826,
      precisionKm: 0.1,
      status: 'declared',
      dishes: 0,
      source: 'PeeringDB',
      licence: '',
    };
    const c = siteCard(
      pop,
      ctx({
        around: {
          facilities: [sv1],
          exchanges: [
            {
              id: 'ix-155',
              name: 'SFMIX',
              longName: 'San Francisco Metropolitan Internet Exchange',
              city: 'San Francisco',
              country: 'US',
              ports: 1,
              speedGbps: 200,
            },
          ],
        },
      }),
    );
    expect(value(c, 'site code')!.value).toMatch(/^snjecax1 \(Starlink's name for this PoP/);
    expect(c.facilities).toEqual([{ id: 'fac-1', name: 'Equinix SV1/SV5/SV10', km: 19 }]);
    expect(c.exchanges[0]).toEqual({
      name: 'SFMIX',
      longName: 'San Francisco Metropolitan Internet Exchange',
      speedGbps: 200,
      ports: 1,
    });
    expect(value(c, 'elevation mask')).toBeUndefined(); // gateways only
  });
});
