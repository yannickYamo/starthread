import type { CountryCells, CountryResult } from '../engine/network/country';

// Geographic reporting groups for the bundled FRA cell centres, including Corsica separately.
// This partition never changes demand, routes or the solver's competition boundary.
export function franceGroups(cells: CountryCells, result: Pick<CountryResult, 'demand' | 'served' | 'cellIndex'>) {
  const group = () => ({ areas: 0, full: 0, partial: 0, demandMbps: 0, servedMbps: 0 });
  const groups = { mainland: group(), corsica: group(), overseas: group() };
  result.cellIndex.forEach((index, i) => {
    const lat = cells.lat[index]!,
      lon = cells.lon[index]!,
      d = result.demand[i]!,
      s = result.served[i]!;
    if (d <= 0) return;
    const g =
      lat < 41 || lat > 52 || lon < -6 || lon > 10
        ? groups.overseas
        : lat < 43.1 && lon > 8
          ? groups.corsica
          : groups.mainland;
    g.areas++;
    g.demandMbps += d;
    g.servedMbps += s;
    if (s >= d - 1e-9) g.full++;
    else if (s > 1e-9) g.partial++;
  });
  return groups;
}
