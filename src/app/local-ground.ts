/** A fixed geographic neighbourhood, independent of the fleet. Only use exact cells in the shipped datasets. */
import { cellToBoundary, gridDisk, latLngToCell, cellArea, UNITS } from 'h3-js';
import type { CountryCells } from '../engine/network/country';
import type { RegionFile } from './understand';
import type { CountryIndexEntry } from './country-run';

export const homeId = (p: { lat: number; lon: number }) => latLngToCell(p.lat, p.lon, 5);
export const density = (id: string, population: number) => population / cellArea(id, UNITS.km2);

export function neighbourhood(data: CountryCells, id: string): RegionFile | null {
  if (!data.h3.includes(id)) return null;
  const demand = { takeRate: 0.01, mbpsPerTerminal: 5 };
  const nearby = new Set(gridDisk(id, 8));
  const cells = data.h3.flatMap((h3, i) => {
    if (!nearby.has(h3)) return [];
    const population = data.population[i];
    if (population == null || !Number.isFinite(population) || population < 0) return [];
    return [
      {
        h3,
        lat: data.lat[i]!,
        lon: data.lon[i]!,
        population,
        background: false,
        boundary: cellToBoundary(h3),
        demandMbps: population * demand.takeRate * demand.mbpsPerTerminal,
      },
    ];
  });
  if (!cells.some((c) => c.h3 === id)) return null;
  return {
    name: data.iso3 + ' local · 8 rings · domestic only',
    source: { name: 'GHSL 2025', licence: 'CC BY 4.0' },
    cells,
    demand,
  };
}

export async function localGround(base: string, p: { lat: number; lon: number }): Promise<RegionFile | null> {
  const res = await fetch(base + 'data/countries/index.json');
  if (!res.ok) return null;
  const index = (await res.json()) as CountryIndexEntry[];
  const id = homeId(p);
  let result: RegionFile | null = null;
  for (const {
    iso3,
    bbox: [south, west, north, east],
  } of index) {
    if (p.lat < south || p.lat > north || (west <= east ? p.lon < west || p.lon > east : p.lon < west && p.lon > east))
      continue;
    const r = await fetch(base + 'data/countries/' + iso3 + '.json');
    if (!r.ok) return null;
    const doc = (await r.json()) as { cells: CountryCells; name: string; resolution: number };
    if (doc.resolution !== 5 || !doc.cells.h3.includes(id)) continue;
    if (result) return null; // two country fragments cannot identify this point's jurisdiction
    result = neighbourhood({ ...doc.cells, iso3, name: doc.name }, id);
  }
  return result;
}
