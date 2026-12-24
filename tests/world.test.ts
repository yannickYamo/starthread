import { readFileSync } from 'node:fs';
import { cellToLatLng, latLngToCell } from 'h3-js';
import { it, expect } from 'vitest';
import { worldCells, mapTotals } from '../src/engine/world';
import { runCountry } from '../src/engine/network/country';
import type { AssumptionSet, GatewaySite } from '../src/engine/network/ladder';
import { readFleet } from '../src/engine/fleet/format';
import { satrecFromFleet, sat, jdFromDate } from '../src/engine/orbital/sgp4';
import { eciToEcef, gmst } from '../src/engine/orbital/frames';
import type { WorldRow } from '../src/app/world-ground';
import { OPTS } from './country-fixture';

const data = <T>(name: string) => JSON.parse(readFileSync('public/data/' + name + '.json', 'utf8')) as T;

it('allocates a global snapshot and conserves demand and served load at all map levels', () => {
  const bytes = readFileSync('public/data/fleet.bin');
  const fleet = readFleet(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
  const positions = new Float32Array(6 * fleet.count).fill(NaN);
  const date = new Date(fleet.buildMs);
  const theta = gmst(jdFromDate(date));
  for (let i = 0; i < fleet.count; i++) {
    const pv = sat.propagate(satrecFromFleet(fleet, i), date);
    if (pv) positions.set(eciToEcef([pv.position.x, pv.position.y, pv.position.z], [0, 0, 0], theta).r, i * 6);
  }
  const cells = worldCells(data<WorldRow[]>('world/r3'), fleet.buildMs);
  const gateways = data<{ nodes: (GatewaySite & { kind: string })[] }>('ground').nodes.filter(
    (g) => g.kind === 'gateway',
  );
  const r = runCountry({
    cells,
    positions,
    count: fleet.count,
    gateways,
    assumptions: data<AssumptionSet>('assumptions/gen2-public-2026-10'),
    options: { ...OPTS, priority: 'demand', demandModel: 'population' },
  });
  expect(r.served.length).toBeGreaterThan(10000);
  expect(r.metrics.capacityUsedMbps).toBeGreaterThan(0);
  for (const level of [1, 2, 3]) {
    const values = [...mapTotals(cells, r, level).values()];
    expect(values.reduce((s, c) => s + c.demand, 0)).toBeCloseTo(r.metrics.demandMbps, 3);
    expect(values.reduce((s, c) => s + c.served, 0)).toBeCloseTo(r.metrics.capacityUsedMbps, 3);
    expect(values.every((c) => c.served <= c.demand + 1e-6)).toBe(true);
  }
}, 90000);

it('offers 1% of residents 5 Mbps at the profile level and adds the ships and aircraft', () => {
  const id = latLngToCell(46, 2, 3); // central France, away from the synthetic sea and air corridors
  const time = Date.UTC(2026, 0, 1, 12, 0, 0);
  const cells = worldCells([[id, 'FRA', 20000]], time);
  const i = cells.h3.indexOf(id);
  // The documented profile at local solar time: 80% residential peaking at 20:00, 20% enterprise at 13:00.
  const hour = 12 + cellToLatLng(id)[1] / 15;
  const near = (peak: number) => 0.5 + 0.5 * Math.cos(((hour - peak) * Math.PI) / 12);
  const level = 0.8 * (0.15 + 0.85 * near(20) ** 2) + 0.2 * (0.2 + 0.8 * near(13) ** 3);
  expect(cells.population[i]).toBe(20000);
  expect(cells.offered![i]).toBeCloseTo(20000 * 0.01 * 5 * level, 6);
  // every other cell carries only the moving terminals: 74 aircraft at 80 Mbps and 113 vessels at 15 Mbps
  const total = cells.offered!.reduce((sum, x) => sum + x, 0);
  expect(total - cells.offered![i]!).toBeCloseTo(74 * 80 + 113 * 15, 6);
  expect(cells.population.reduce((sum, x) => sum + x, 0)).toBe(20000);
});
