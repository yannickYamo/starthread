/** A country run over time (the twin's first step past one slot): the same run at several instants, each from the fleet
 * propagated by the orbital worker, summarised per place as the share of instants it had capacity. The candidates
 * depend only on population, so every instant solves the same places and the per-place series line up. */
import { runCountry, type CountryInput, type CountryMetrics, type CountryResult, type Progress } from './country';

export interface OverTime {
  instants: number;
  /** from the first instant to the last */
  minutes: number;
  /** per candidate place: share of instants with some capacity */
  availability: Float32Array;
  /** people in places served at every instant, at some but not all, and at none */
  peopleAlways: number;
  peopleSometimes: number;
  peopleNever: number;
  /** share of candidate areas with capacity, lowest and highest over the instants */
  coverageMin: number;
  coverageMax: number;
}

export type TimeProgress = (instant: number, of: number, stage: 'links' | 'solve', done: number, total: number) => void;

/** Every numeric metric averaged over the instants; the neighbours' share likewise. */
function meanMetrics(all: CountryMetrics[]): CountryMetrics {
  const n = all.length;
  const out = { ...all[0]! } as Record<string, unknown>;
  for (const k of Object.keys(out)) {
    const v = out[k];
    if (typeof v === 'number')
      out[k] = all.reduce((a, m) => a + ((m as unknown as Record<string, number>)[k] ?? 0), 0) / n;
  }
  // Report the same traffic-weighted ratio as the exported per-cell means.
  if (all[0]!.servedFraction !== null) {
    const demand = all.reduce((sum, m) => sum + m.demandMbps, 0);
    out['servedFraction'] = demand ? all.reduce((sum, m) => sum + m.capacityUsedMbps, 0) / demand : 0;
  }
  const nb = all[0]!.neighbours;
  out['neighbours'] = nb
    ? { cells: nb.cells, servedMbps: all.reduce((a, m) => a + m.neighbours!.servedMbps, 0) / n }
    : null;
  return out as unknown as CountryMetrics;
}

/** Run the country at each fleet snapshot (ECEF positions at `timesMs`); the result's served and beams are the means
 * over the instants, its metrics the averaged metrics, with the per-place availability alongside. */
export function runCountryOverTime(
  input: CountryInput,
  snapshots: Float32Array[],
  timesMs: number[],
  progress?: TimeProgress,
): CountryResult & { overTime: OverTime } {
  if (
    !snapshots.length ||
    snapshots.length !== timesMs.length ||
    timesMs.some((t, i) => !Number.isFinite(t) || (i > 0 && t <= timesMs[i - 1]!))
  )
    throw new Error('Expected one fleet snapshot per strictly increasing sample time');
  const runs = snapshots.map((positions, k) => {
    const p: Progress = (stage, done, total) => progress?.(k, snapshots.length, stage, done, total);
    const options =
      input.options.profileTime === undefined ? input.options : { ...input.options, profileTime: timesMs[k]! };
    return runCountry({ ...input, options, positions, keepProblem: false }, p);
  });
  const first = runs[0]!;
  const Cn = first.served.length;
  const demand = new Float64Array(Cn);
  const served = new Float64Array(Cn),
    beams = new Float64Array(Cn),
    hits = new Float32Array(Cn);
  for (const r of runs)
    for (let c = 0; c < Cn; c++) {
      demand[c] = demand[c]! + r.demand[c]! / runs.length;
      served[c] = served[c]! + r.served[c]! / runs.length;
      beams[c] = beams[c]! + r.beams[c]! / runs.length;
      if (r.served[c]! > 1e-9) hits[c] = hits[c]! + 1;
    }
  let always = 0,
    sometimes = 0,
    never = 0;
  const availability = hits.map((h) => h / runs.length);
  first.cellIndex.forEach((i, c) => {
    const pop = input.cells.population[i]!;
    if (hits[c] === runs.length) always += pop;
    else if (hits[c]! > 0) sometimes += pop;
    else never += pop;
  });
  const cov = runs.map((r) => r.metrics.coverage);
  return {
    cellIndex: first.cellIndex,
    demand: input.options.profileTime === undefined ? first.demand : demand,
    served,
    beams,
    metrics: meanMetrics(runs.map((r) => r.metrics)),
    ms: {
      links: runs.reduce((a, r) => a + r.ms.links, 0),
      solve: runs.reduce((a, r) => a + r.ms.solve, 0),
    },
    overTime: {
      instants: runs.length,
      minutes: (timesMs[timesMs.length - 1]! - timesMs[0]!) / 60000,
      availability,
      peopleAlways: always,
      peopleSometimes: sometimes,
      peopleNever: never,
      coverageMin: Math.min(...cov),
      coverageMax: Math.max(...cov),
    },
  };
}
