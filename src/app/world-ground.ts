import { cellToBoundary, cellToLatLng, cellToParent, gridDisk } from 'h3-js';
import type { RegionFile } from './understand';
export type WorldRow = [string, string, number];
export async function readRows(url: string): Promise<WorldRow[]> {
  const response = await fetch(url);
  if (!response.ok) throw Error('Population data unavailable');
  return (await response.json()) as WorldRow[];
}

/** Each R5 fragment occurs once. Only combine countries for shared network allocation. */
export function combine(rows: WorldRow[], filter?: Set<string>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const [id, , population] of rows) {
    if (filter && !filter.has(id)) continue;
    if (!Number.isFinite(population) || population < 0) throw Error('Invalid population');
    counts.set(id, (counts.get(id) ?? 0) + population);
  }
  return counts;
}

export async function worldGround(base: string, id: string): Promise<RegionFile | null> {
  const nearby = new Set(gridDisk(id, 8));
  const shards = new Set([...nearby].map((c) => cellToParent(c, 0)));
  const url = base + 'data/world/';
  const index = await fetch(url + 'index.json');
  if (!index.ok) return null;
  const { shards: available } = (await index.json()) as { shards: string[] };
  const data = await Promise.all(
    [...shards].filter((k) => available.includes(k)).map((k) => readRows(url + k + '.json')),
  );
  const counts = combine(data.flat(), nearby);
  if (!counts.has(id)) return null;
  const cells = [...counts].map(([h3, population]) => {
    const [lat, lon] = cellToLatLng(h3);
    return { h3, lat, lon, population, background: false, demandMbps: population * 0.05, boundary: cellToBoundary(h3) };
  });
  return {
    name: 'Global proxy · 8 rings',
    proxy: true,
    source: { name: 'Natural Earth + NASA lights 2016', licence: 'population estimate' },
    cells,
    demand: { takeRate: 0.01, mbpsPerTerminal: 5 },
  };
}
