/** Keep the Coverage export aligned with the offline sold-out scorer (ADR-011). */
import type { OverTime } from './country-time';
import type { CountryCells, CountryResult } from './country';

/** One row per candidate cell, for the CSV export (Puchol's export, plus our demand). */
export function countryCsv(cells: CountryCells, r: CountryResult & { overTime?: OverTime }): string {
  const rows = ['h3,lat,lon,population,demand_mbps,served_mbps,beams,demand_model,samples,samples_with_capacity'];
  r.cellIndex.forEach((i, c) =>
    rows.push(
      [
        cells.h3[i],
        cells.lat[i],
        cells.lon[i],
        cells.population[i],
        r.demand[c],
        r.served[c],
        r.beams[c],
        r.metrics.servedFraction === null ? 'capacity' : 'population',
        r.overTime?.instants ?? 1,
        r.overTime ? Math.round(r.overTime.availability[c]! * r.overTime.instants) : Number(r.served[c]! > 1e-9),
      ].join(','),
    ),
  );
  return rows.join('\n') + '\n';
}
