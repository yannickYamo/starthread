/** What a country run shows, as pure functions so the wording is tested: the metric rows with their
 * provenance, the colour scale for the map, and the progress line. */
import type { CountryCells, CountryMetrics, CountryResult, RunOptions } from '../engine/network/country';
import type { OverTime } from '../engine/network/country-time';
import type { CellStyle } from '../scene/cells';
import { PALETTE } from '../palette';

export interface MetricRow {
  label: string;
  value: string;
  /** shown under "more", not in the headline */
  more?: boolean;
}

const pct = (x: number) =>
  x > 0 && x < 0.0005 ? '<0.1%' : x < 1 && x >= 0.995 ? '>99%' : `${(100 * x).toFixed(x < 0.1 ? 1 : 0)}%`;
const int = (x: number) => Math.round(x).toLocaleString('en-US');
export const mbps = (x: number) =>
  x >= 1e6 ? `${(x / 1e6).toFixed(2)} Tbps` : x >= 1e3 ? `${(x / 1e3).toFixed(1)} Gbps` : `${x.toFixed(0)} Mbps`;
const short = (x: number) => (x >= 1e9 ? `${(x / 1e9).toFixed(1)} B` : x >= 1e6 ? `${(x / 1e6).toFixed(1)} M` : int(x));

/** One person in how many: "1 in 250". */
const oneIn = (people: number, of: number) => (of > 0 ? `1 in ${int(people / of)}` : 'none');

/** The run in plain words, outcome first: who could be connected, and where people would wait. Each map cell is
 * about 250 km², and the copy says that rather than naming the grid. */
export function metricRows(m: CountryMetrics, o: RunOptions): MetricRow[] {
  const residents = `${short(m.populationCovered)} of ${short(m.populationCandidates)} (${pct(m.populationCandidates ? m.populationCovered / m.populationCandidates : 0)})`;
  const areas = `${int(m.coveredCells)} of ${int(m.candidateCells)} (${pct(m.coverage)})`;
  const details: MetricRow[] = [
    { label: 'mean per area with capacity', value: `${mbps(m.meanPerCoveredCellMbps)} on average` },
    {
      label: 'capacity used',
      value: `${mbps(m.capacityUsedMbps)}, ${m.theoreticalMbps ? pct(m.capacityUsedMbps / m.theoreticalMbps) : '—'} of the satellites used`,
      more: true,
    },
    {
      label: 'satellites',
      value: `${int(m.satellitesUsed)} used of ${int(m.satellitesInView)} in view, ${int(m.relays)} relays`,
      more: true,
    },
    { label: 'beams', value: `${int(m.beamAssignments)} (${m.beamsInUse.toFixed(0)} beams' worth)`, more: true },
    {
      label: 'ceiling per area',
      value: m.maxCellMbps === null ? 'uncapped' : mbps(m.maxCellMbps),
      more: true,
    },
    {
      label: 'gateways',
      value: `${int(m.gatewaysInReach)} in reach, ${int(m.gatewaysSaturated)} saturated`,
      more: true,
    },
    {
      label: 'neighbours',
      value: m.neighbours
        ? `neighbouring areas received ${mbps(m.neighbours.servedMbps)} in total`
        : 'not modeled (this country alone)',
      more: true,
    },
  ];
  if (m.servedFraction !== null) {
    // Throughput divided by a nominal rate is not a count of connected households.
    return [
      {
        label: 'demand met',
        value: pct(m.servedFraction) + ' (' + mbps(m.capacityUsedMbps) + ' of ' + mbps(m.demandMbps) + ')',
      },
      { label: 'unmet traffic', value: mbps(Math.max(0, m.demandMbps - m.capacityUsedMbps)) },
      { label: 'areas with an eligible satellite', value: int(m.eligibleCells) + ' of ' + int(m.candidateCells) },
      { label: 'areas with any allocation', value: areas },
      { label: 'residents in those areas', value: residents, more: true },
      ...details.map((row) => ({ ...row, more: true })),
    ];
  }
  return [
    {
      label: 'people in areas with capacity',
      value: residents,
    },
    {
      label: 'selected areas with capacity',
      value: areas,
    },
    {
      label: `homes at ${o.mbpsPerTerminal} Mbps`,
      value: `${short(m.terminals)}, ${oneIn(m.populationCandidates, m.terminals)} people`,
    },
    ...details,
  ];
}

const FLEET_WORDS: Record<number, string> = { 0.5: 'half as many', 1.5: '50% more', 2: 'twice as many' };
const RAIN_WORDS: Record<number, string> = { 0.1: 'in heavy rain', 0.01: 'in a storm' };

/** "With twice as many satellites, in heavy rain: " when the run is not today's fleet in clear sky. */
function conditions(o: RunOptions): string {
  const fleet = FLEET_WORDS[o.fleetScale ?? 1];
  const rain = o.rainPercent !== undefined ? RAIN_WORDS[o.rainPercent] : undefined;
  const parts = [fleet && `with ${fleet} satellites`, rain].filter(Boolean) as string[];
  if (!parts.length) return '';
  const s = parts.join(', ');
  return `${s[0]!.toUpperCase()}${s.slice(1)}: `;
}

/** The sentence above the numbers: what the run means for the people on the map. */
export function outcomeLine(m: CountryMetrics, o: RunOptions): string {
  if (!m.candidateCells) return 'No populated areas match these settings.';
  const missing = m.candidateCells - m.coveredCells;
  const wait = missing
    ? ` ${int(missing)} of ${int(m.candidateCells)} selected areas received no capacity this slot.`
    : ' Every selected area received some capacity this slot.';
  const lead = conditions(o);
  if (o.profileTime !== undefined && m.servedFraction !== null)
    return `${lead}${pct(m.servedFraction)} of requested traffic met`;
  if (m.servedFraction !== null)
    return `${lead}${pct(m.servedFraction)} of the demand is met, if ${pct(o.takeRate)} of people subscribed at ${o.mbpsPerTerminal} Mbps.${wait}`;
  return `${lead}${lead ? 'enough' : 'Enough'} for about ${short(m.terminals)} homes at ${o.mbpsPerTerminal} Mbps each, ${oneIn(m.populationCandidates, m.terminals)} people.${wait}`;
}

/** Each observation records any allocation in an area, without inferring service between samples. */
export function overTimeLine(t: OverTime): string {
  const all = t.peopleAlways + t.peopleSometimes + t.peopleNever;
  if (!all) return 'No populated areas match these settings.';
  return `Across ${t.instants} samples in ${Math.round(t.minutes)} minutes, ${int(t.peopleAlways)} people lived in areas with capacity at every sample, ${int(t.peopleSometimes)} at some samples and ${int(t.peopleNever)} at none.`;
}

/** Per candidate cell, 0..1 for the map: share of demand served (population model) or of the most one cell could get
 * (capacity model; the best-served cell when uncapped). */
export function cellScale(r: CountryResult & { overTime?: OverTime }, o: RunOptions): Float32Array {
  if (r.overTime) return Float32Array.from(r.overTime.availability);
  const top = r.metrics.maxCellMbps ?? Math.max(1e-9, ...r.served);
  return Float32Array.from(r.served, (v, c) =>
    o.demandModel === 'population' ? (r.demand[c]! > 0 ? Math.min(1, v / r.demand[c]!) : 0) : Math.min(1, v / top),
  );
}

export function progressLine(
  stage: 'links' | 'solve',
  done: number,
  total: number,
  instant?: [number, number],
): string {
  const what = stage === 'links' ? 'finding the satellites in view' : 'sharing out the beams';
  const at = instant ? `moment ${instant[0] + 1} of ${instant[1]}, ` : '';
  return `${at}${what}: ${total ? Math.round((100 * done) / total) : 0}%`;
}

/** The line under the numbers: what the run is and is not. */
export function runCaveat(neighbours: boolean, t?: OverTime): string {
  if (t)
    return `Modeled at ${t.instants} moments over ${Math.round(t.minutes)} minutes using propagated orbits${neighbours ? ', with neighbouring countries competing' : ', this country alone'}. Summary metrics are sample averages. Not Starlink’s measured service.`;
  return neighbours
    ? 'Modeled for one 15-second slot, with neighbouring countries competing for the same satellites. Not Starlink’s measured service.'
    : 'Modeled for one 15-second slot with this country alone, which flatters its border regions. Not Starlink’s measured service.';
}

/** People per cell, dim bronze to bright cream on a log scale (a res-5 cell holds from nobody to about two million); the
 * warm orange is kept for places the run leaves without capacity. */
export const POPULATION_STYLE: CellStyle = {
  low: PALETTE.satShadow,
  high: PALETTE.paper,
  alphaLow: 0.35,
  alphaHigh: 0.95,
};
/** The run: orange where nothing is served (the pain the map is for), then dim to bright teal by what a place got. */
export const RESULT_STYLE: CellStyle = {
  zero: PALETTE.campfire,
  low: '#2C5F5A',
  high: PALETTE.signal,
  alphaLow: 0.7,
  alphaHigh: 0.9,
};

/** Per cell, 0..1: log10(1 + people) over log10(1 + the most populous cell). */
export function populationScale(c: Pick<CountryCells, 'population'>): Float32Array {
  const top = Math.log10(1 + Math.max(0, ...c.population));
  return Float32Array.from(c.population, (p) => (top > 0 ? Math.log10(1 + Math.max(0, p)) / top : 0));
}

export interface Ramp {
  css: string;
  lo: string;
  hi: string;
  note: string;
}

function rgba(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

function gradient(st: CellStyle): string {
  const ramp = `${rgba(st.low, st.alphaLow)}, ${rgba(st.high, st.alphaHigh)}`;
  return st.zero
    ? `linear-gradient(to right, ${rgba(st.zero, st.alphaLow)} 0 14%, ${rgba(st.low, st.alphaLow)} 14%, ${rgba(st.high, st.alphaHigh)})`
    : `linear-gradient(to right, ${ramp})`;
}

/** The legend under the population map; in a close view, the town-scale parts' top (people per 5 km²). */
export function populationRamp(c: Pick<CountryCells, 'population'>, townTop?: number): Ramp {
  const total = c.population.reduce((a, b) => a + b, 0);
  const top = Math.max(0, ...c.population);
  return {
    css: gradient(POPULATION_STYLE),
    lo: 'nobody',
    hi: townTop === undefined ? `${short(top)} per 250 km²` : `${short(townTop)} per 5 km²`,
    note: `${short(total)} people. The brighter, the more people.`,
  };
}

/** The legend under the run's map. */
export function resultRamp(r: CountryResult & { overTime?: OverTime }, o: RunOptions): Ramp {
  if (r.overTime)
    return { css: gradient(RESULT_STYLE), lo: 'no samples', hi: 'all samples', note: 'Share of samples with capacity' };
  const top =
    o.demandModel === 'population'
      ? '100% met'
      : r.metrics.maxCellMbps === null
        ? `${mbps(Math.max(0, ...r.served))} (best place)`
        : `${mbps(r.metrics.maxCellMbps)} per area`;
  return {
    css: gradient(RESULT_STYLE),
    lo: 'no capacity',
    hi: top,
    note: '', // the outcome sentence says what orange means
  };
}

/** Classify once per selected area. Missing and excluded cells must never count as outages. */
export function areaOutcomes(result: Pick<CountryResult, 'served' | 'demand'>) {
  let full = 0,
    partial = 0,
    none = 0;
  result.demand.forEach((d, i) => {
    if (d <= 0) return;
    const delivered = result.served[i]!;
    if (delivered <= 1e-9) none++;
    else if (delivered >= d - 1e-9) full++;
    else partial++;
  });
  return { full, partial, none };
}
