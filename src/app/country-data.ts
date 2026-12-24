/** Data a country run loads on demand, beside the country files. */
import type { RainGrid } from '../engine/network/link-budget';
import { decodeTowns, type Towns } from './country-towns';

/** The rain fade grid (ADR-017), for the first rainy run; null when it is missing. */
export async function fetchRainGrid(base: string): Promise<RainGrid | null> {
  const [m, b] = await Promise.all([fetch(`${base}data/rain-ku.json`), fetch(`${base}data/rain-ku.bin`)]);
  if (!m.ok || !b.ok) return null;
  const meta = (await m.json()) as Omit<RainGrid, 'data'>;
  return { ...meta, data: new Uint8Array(await b.arrayBuffer()) };
}

/** A country's town-scale parts (`<ISO3>.towns.bin`) and their largest quantized value; null when missing. */
export async function fetchTowns(
  base: string,
  iso3: string,
  areas: number,
): Promise<{ towns: Towns; maxQ: number } | null> {
  const res = await fetch(`${base}data/countries/${iso3}.towns.bin`);
  if (!res.ok) return null;
  const towns = decodeTowns(await res.arrayBuffer(), areas);
  let maxQ = 1;
  for (const q of towns.q) maxQ = Math.max(maxQ, q);
  return { towns, maxQ };
}

export interface CountryIndexEntry {
  iso3: string;
  name: string;
  cells: number;
  population: number;
  lat: number;
  lon: number;
  bbox: [number, number, number, number];
}
export function frameCountry(orbit: import('./journey').Journey['orbit'], country?: CountryIndexEntry): void {
  if (!country) return;
  const { lat, lon, cells, iso3 } = country;
  const mobile = innerWidth <= 600;
  const extent = iso3 === 'FRA' ? 1200 : Math.sqrt(cells * 250) * 1.6;
  const view = Math.min(
    14000,
    Math.max(300, extent) * Math.max(mobile ? 2.75 : 1.35, (1.2 * innerHeight) / innerWidth),
  );
  // Leave the bottom sheet clear on narrow screens.
  const centre = mobile ? Math.max(-85, lat - (view * 0.16) / 111) : lat;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  orbit.flyTo(centre, lon, view, still ? 0 : 1200, () => undefined);
}
