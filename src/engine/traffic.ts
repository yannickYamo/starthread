/** Illustrative offered traffic. Times are quarter-hour samples of local solar time.
 * Mobile terminals follow synthetic corridors, independent of residential population. */
import { latLngToCell, cellToParent, getResolution } from 'h3-js';
import type { RegionCell } from './network/ladder';

import { fixedLoad, quarter, totalLoad, type Mix } from './profile';
export { fixedLoad, quarter, totalLoad, INTERVAL, type Mix } from './profile';
export function movingLoad(ms: number): Map<string, Mix> {
  const loads = new Map<string, Mix>();
  function route(
    kind: 'maritime' | 'aviation',
    count: number,
    hours: number,
    from: [number, number],
    to: [number, number],
    rate: number,
  ) {
    for (let i = 0; i < count; i++) {
      const phase = quarter(ms) / (3600000 * hours) + i / count;
      const t = 1 - Math.abs(2 * (phase - Math.floor(phase)) - 1);
      const id = latLngToCell(from[0] + t * (to[0] - from[0]), from[1] + t * (to[1] - from[1]), 5);
      const m = loads.get(id) ?? fixedLoad(0, 0, ms);
      m[kind] += rate;
      loads.set(id, m);
    }
  }
  route('aviation', 42, 14, [40.64, -73.78], [51.47, -0.45], 80);
  route('aviation', 32, 12, [37.62, -122.38], [40.64, -73.78], 80);
  route('maritime', 65, 320, [25, -77], [34, -17], 15);
  route('maritime', 48, 270, [32, -121], [21, -157], 15);
  return loads;
}

/** Roll up each country separately, including fractional demand. Never mix levels. */
export interface Fragment {
  h3: string;
  country: string;
  population: number;
  load: number;
}
export function aggregate(rows: Fragment[], resolution: number): Fragment[] {
  const result = new Map<string, Fragment>();
  const seen = new Set<string>();
  const source = rows.length ? getResolution(rows[0]!.h3) : resolution;
  for (const row of rows) {
    const key = row.country + ':' + row.h3;
    if (
      seen.has(key) ||
      getResolution(row.h3) !== source ||
      resolution > source ||
      !Number.isFinite(row.population + row.load) ||
      row.population < 0 ||
      row.load < 0
    )
      throw Error('Invalid geographic fragment');
    seen.add(key);
    const h3 = cellToParent(row.h3, resolution);
    const group = row.country + ':' + h3;
    const parent = result.get(group) ?? { country: row.country, h3, population: 0, load: 0 };
    parent.population += row.population;
    parent.load += row.load;
    result.set(group, parent);
  }
  return [...result.values()];
}

export function timedCells(cells: RegionCell[], ms: number): RegionCell[] {
  const mobile = movingLoad(ms);
  return cells.map((c) => {
    const traffic = fixedLoad(c.demandMbps, c.lon, ms);
    const transient = mobile.get(c.h3);
    if (transient) {
      traffic.maritime = transient.maritime;
      traffic.aviation = transient.aviation;
    }
    return { ...c, traffic, demandMbps: totalLoad(traffic) };
  });
}
