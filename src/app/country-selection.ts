import { gridDisk, latLngToCell } from 'h3-js';
import type { CountryIndexEntry } from './country-run';
import type { CountryCells } from '../engine/network/country';

/** A nearby coastal cell alone cannot identify a country across a border. */
export async function countryAt(
  index: CountryIndexEntry[],
  load: (id: string) => Promise<CountryCells>,
  lat: number,
  lon: number,
): Promise<string | null> {
  const cell = latLngToCell(lat, lon, 5);
  const near = new Set(gridDisk(cell, 2));
  const matches: string[] = [];
  for (const c of index) {
    const [south, west, north, east] = c.bbox;
    const inside = west <= east ? lon >= west && lon <= east : lon >= west || lon <= east;
    if (lat < south || lat > north || !inside) continue;
    const { h3 } = await load(c.iso3);
    if (h3.includes(cell)) return c.iso3;
    if (h3.some((h) => near.has(h))) matches.push(c.iso3);
  }
  return matches.length === 1 ? matches[0]! : null;
}

export function bindArrows(buttons: HTMLButtonElement[]): void {
  buttons.forEach((button, i) =>
    button.addEventListener('keydown', (event) => {
      const delta = ({ ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 } as Record<string, number>)[event.key];
      if (!delta) return;
      event.preventDefault();
      const target = buttons[(i + delta + buttons.length) % buttons.length]!;
      target.focus();
      target.click();
    }),
  );
}
