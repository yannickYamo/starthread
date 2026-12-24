import { cellToLatLng, cellToParent } from 'h3-js';
import { movingLoad, fixedLoad, totalLoad, aggregate, type Fragment } from './traffic';
import type { CountryCells, CountryResult } from './network/country';

/** Preserve the physical population even when demand includes terminals at sea. */
export function worldCells(rows: [string, string, number][], time: number): CountryCells {
  const parts: Fragment[] = rows.map(([h3, country, population]) => ({
    h3,
    country,
    population,
    load: totalLoad(fixedLoad(population * 0.05, cellToLatLng(h3)[1], time)),
  }));
  const cells = new Map<string, { population: number; load: number }>();
  function add(h3: string, population: number, load: number) {
    const c = cells.get(h3) ?? { population: 0, load: 0 };
    c.population += population;
    c.load += load;
    cells.set(h3, c);
  }
  for (const c of aggregate(parts, 3)) add(c.h3, c.population, c.load);
  for (const [h, m] of movingLoad(time)) add(cellToParent(h, 3), 0, totalLoad(m));
  const h3 = [...cells.keys()];
  const points = h3.map((id) => cellToLatLng(id));
  return {
    iso3: 'WORLD',
    name: 'Global estimate',
    h3,
    lat: points.map((p) => p[0]),
    lon: points.map((p) => p[1]),
    population: [...cells.values()].map((c) => c.population),
    offered: [...cells.values()].map((c) => c.load),
  };
}

/** Compute ratios after summing traffic so a nearly empty cell never outweighs a city. */
export function mapTotals(
  cells: CountryCells,
  r: Pick<CountryResult, 'cellIndex' | 'served' | 'demand'>,
  level: number,
) {
  const totals = new Map<string, { demand: number; served: number }>();
  r.cellIndex.forEach((index, i) => {
    const id = cellToParent(cells.h3[index]!, level);
    const entry = totals.get(id) ?? { demand: 0, served: 0 };
    entry.demand += r.demand[i]!;
    entry.served += r.served[i]!;
    totals.set(id, entry);
  });
  return totals;
}
