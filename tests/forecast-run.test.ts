import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { it, expect } from 'vitest';
import type { RegionCell, AssumptionSet } from '../src/engine/network/ladder';
import { gatewayCatalogue } from '../scripts/france';
import { forecast } from '../src/engine/network/forecast';
import { readFleet } from '../src/engine/fleet/format';
import { homeId } from '../src/app/local-ground';
import { satrecFromFleet, sat, jdFromDate } from '../src/engine/orbital/sgp4';
import { eciToEcef, gmst, lookAngles } from '../src/engine/orbital/frames';

const data = <T>(path: string) => JSON.parse(readFileSync('public/data/' + path + '.json', 'utf8')) as T;
const bytes = readFileSync('public/data/fleet.bin');
const fleet = readFleet(Uint8Array.from(bytes).buffer);
const original =
  createHash('sha256').update(bytes).digest('hex') ===
  (JSON.parse(readFileSync('docs/evidence/france-2026-12-23.json', 'utf8')) as { fleetSha256: string }).fleetSha256;

const records = Array.from({ length: fleet.count }, (_, i) => satrecFromFleet(fleet, i));
/** Elevation from SGP4 directly, independent of the forecast's own stay estimate. */
function elevation(i: number, place: { lat: number; lon: number }, ms: number): number {
  const date = new Date(ms);
  const pv = sat.propagate(records[i]!, date)!;
  const { x, y, z } = pv.position;
  return lookAngles(place.lat, place.lon, eciToEcef([x, y, z], [0, 0, 0], gmst(jdFromDate(date))).r).el;
}

/** Every link is above the mask from the start of its slot to the end of it. */
function expectLinksAboveMask(links: number[], place: { lat: number; lon: number }, start: number) {
  links.forEach((id, k) => {
    const time = start + k * 15000;
    expect(elevation(id, place, time)).toBeGreaterThanOrEqual(25);
    expect(elevation(id, place, time + 15000)).toBeGreaterThanOrEqual(25);
  });
}

const cases = [
  { region: 'paris', lat: 48.8566, lon: 2.3522, met: 0.07830104535205029, switches: 6 },
  { region: 'phoenix', lat: 33.4484, lon: -112.074, met: 0.636999214063653, switches: 6 },
  { region: 'phoenix', lat: 34.16973, lon: -113.11857, met: 1, switches: 3 },
];

it.each(cases)(
  'checks the 40-slot forecast at $lat, $lon',
  ({ region, lat, lon, met, switches }) => {
    const cells = data<{ cells: RegionCell[] }>('regions/' + region).cells;
    const place = { lat, lon };
    const input = {
      place,
      homeH3: homeId(place),
      region: cells,
      positions: new Float32Array(),
      count: fleet.count,
      gateways: gatewayCatalogue(),
      assumptions: data<AssumptionSet>('assumptions/gen2-public-2026-10'),
      whatIf: { maskDeg: 25, disabledGateways: new Set<string>(), demandMultiplier: 1 },
    };
    const start = Math.ceil(fleet.buildMs / 15000) * 15000;
    const base: (number | undefined)[] = [],
      triple: (number | undefined)[] = [];
    const result = forecast({ fleet, input, cells, start }, (a, b) => {
      base.push(a.active);
      triple.push(b.active);
    });
    expect(base).toHaveLength(40);
    for (const sample of [result.base, result.triple]) {
      expect(sample.met).toBeGreaterThanOrEqual(0);
      expect(sample.met).toBeLessThanOrEqual(1.0000001);
      expect(sample.longest % 15).toBe(0);
      expect(sample.longest).toBeLessThanOrEqual(600);
      expect(sample.switches).toBeLessThan(40);
      if (original) expect(sample).toMatchObject({ switches, longest: 0 });
    }
    if (!original) return;
    expect(result.base.met).toBeCloseTo(met, 9);
    expect(result.triple.met).toBeCloseTo(met === 1 ? 1 : met / 3, 9);
    if (input.homeH3 === '8529b0dbfffffff') {
      // Pin the entire sparse-cell trajectory. Identical counts can conceal churn interrupted by gaps.
      const trajectory = [
        [3746, 14],
        [880, 9],
        [3747, 15],
        [3744, 2],
      ] as const;
      const expected = trajectory.flatMap(([id, count]) => Array<number>(count).fill(id));
      expect(base).toEqual(expected);
      expect(triple).toEqual(expected);
      expectLinksAboveMask(base as number[], place, start);
    }
  },
  180000,
);

it('refreshes the cell demand when the window crosses a quarter hour', () => {
  const cells = data<{ cells: RegionCell[] }>('regions/phoenix').cells;
  const place = { lat: 34.16973, lon: -113.11857 };
  const home = cells.find((c) => c.h3 === homeId(place))!;
  const input = {
    place,
    homeH3: home.h3,
    region: cells,
    positions: new Float32Array(),
    count: fleet.count,
    gateways: gatewayCatalogue(),
    assumptions: data<AssumptionSet>('assumptions/gen2-public-2026-10'),
    whatIf: { maskDeg: 25, disabledGateways: new Set<string>(), demandMultiplier: 1 },
  };
  // six slots before the next quarter hour, thirty-four after it
  const boundary = (Math.floor(fleet.buildMs / 900000) + 1) * 900000;
  const demands: number[] = [];
  forecast({ fleet, input, cells, start: boundary - 90000 }, (base) => demands.push(base.demand));
  // The documented profile at local solar time: 80% residential peaking at 20:00, 20% enterprise at 13:00.
  const profile = (ms: number) => {
    const hour = (((ms / 3600000 + home.lon / 15) % 24) + 24) % 24;
    const near = (peak: number) => 0.5 + 0.5 * Math.cos(((hour - peak) * Math.PI) / 12);
    return home.demandMbps * (0.8 * (0.15 + 0.85 * near(20) ** 2) + 0.2 * (0.2 + 0.8 * near(13) ** 3));
  };
  const before = profile(boundary - 900000),
    after = profile(boundary);
  expect(Math.abs(after - before)).toBeGreaterThan(1e-6 * before);
  demands.forEach((d, k) => expect(d).toBeCloseTo(k < 6 ? before : after, 12));
}, 180000);
