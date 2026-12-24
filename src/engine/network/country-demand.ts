import type { CountryInput } from './country';
import { fixedLoad, totalLoad } from '../profile';
/** Candidate cells and their demand. */
export function candidates(
  input: CountryInput,
  rate: number,
): { index: number[]; demand: number[]; lat: number[]; lon: number[] } {
  const { cells, options: o, assumptions: a } = input;
  const cap = a.maxBeamsPerCell.value;
  // capacity model: a cell asks for everything its beams could carry (one beam when uncapped, as Puchol's default)
  const ask = rate * (cap ?? 1);
  const index: number[] = [],
    demand: number[] = [],
    lat: number[] = [],
    lon: number[] = [];
  // the country's cells keep their index; the surround's follow, numbered from the country's length
  const n = cells.h3.length;
  const add = (pop: number, i: number, la: number, lo: number) => {
    const offered = cells.offered?.[i];
    if (offered !== undefined ? offered === 0 : pop <= 0 || pop < o.popMin || (o.popMax !== null && pop > o.popMax))
      return;
    index.push(i);
    const peak = pop * o.takeRate * o.mbpsPerTerminal;
    const fixed = o.profileTime === undefined ? peak : totalLoad(fixedLoad(peak, lo, o.profileTime));
    demand.push(o.demandModel === 'capacity' ? ask : (offered ?? fixed));
    lat.push(la);
    lon.push(lo);
  };
  cells.population.forEach((pop, i) => add(pop, i, cells.lat[i]!, cells.lon[i]!));
  input.surround?.population.forEach((pop, j) => add(pop, n + j, input.surround!.lat[j]!, input.surround!.lon[j]!));
  return { index, demand, lat, lon };
}
