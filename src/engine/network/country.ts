/** Country runs (ADR-016 §7-8): Puchol's simulation on every H3 res-5 cell of a country, on the same link
 * formulation and solvers as the regional ladder. One slot, downlink only. With a surround (the other countries' land
 * within one footprint, ADR-016 §9) those cells compete for the same satellites and gateways but are left out of every
 * number, the map and the CSV; without it the country is alone, as in Puchol's simulator, and a satellite over a
 * neighbour has only the border to serve, which inflates border cells.
 *
 * Satellites are matched to cells through a 2° grid of the candidate cells, so a satellite only tests the cells under
 * its footprint; each pair then goes through the same `linkFor` rules as a region (mask, GSO arc, beam spread). */
import { candidates } from './country-demand';
import { laserTopology, type AssumptionSet, type GatewaySite } from './ladder';
import { feederCapFor, gatewayCapacity, linkFor, linkRules } from './rules';
import { elevationDeg, site, type Site } from './geometry';
import { checkConservation, type Allocation, type Problem } from './model';
import { solveGreedy, solvePriority } from './greedy';
import { scaleFleet } from './fleet-scale';
import { linkRateFor, type RainGrid, type Weather } from './link-budget';
import { bucketCells, cellsNear } from './country-search';

export interface CountryCells {
  /** Explicit loads may include mobile terminals in unpopulated cells. */
  offered?: number[];
  iso3: string;
  name: string;
  h3: string[];
  lat: number[];
  lon: number[];
  population: number[];
}

/** The other countries' land within one footprint of the country (`<ISO3>.surround.json`). */
export interface SurroundCells {
  h3: string[];
  lat: number[];
  lon: number[];
  population: number[];
}

export interface RunOptions {
  profileTime?: number;
  /** population: demand = people × take rate × committed rate (ours); capacity: every candidate cell takes all it can
   * get (Puchol's), so the outputs are coverage, capacity per covered cell and terminals at the committed rate */
  demandModel: 'population' | 'capacity';
  /** demand: cells by demand, each from its satellite with most capacity left; nadir / slant: links by elevation,
   * highest or lowest first (Puchol's two modes) */
  priority: 'demand' | 'nadir' | 'slant';
  /** candidate cells: population within [popMin, popMax]; popMax null = unbounded. A place where nobody lives is
   * never a candidate, whatever popMin says: in the capacity model it would take beams nobody uses. */
  popMin: number;
  popMax: number | null;
  takeRate: number;
  /** committed rate per terminal, Mbps (Puchol: 5) */
  mbpsPerTerminal: number;
  maskDeg: number;
  /** US gateways without 27.5–28.35 GHz */
  noUmfus: boolean;
  /** the fleet at this multiple of its size (0.5 to 2; absent = as it is), for "would more satellites help?" */
  fleetScale?: number;
  /** rain exceeded for this % of the year at each place (0.1 or 0.01), with the link budget on; absent = clear sky */
  rainPercent?: number;
}

export interface CountryInput {
  cells: CountryCells;
  /** ECEF km and km/s per satellite, six floats each, NaN rows skipped */
  positions: Float32Array;
  count: number;
  gateways: GatewaySite[];
  assumptions: AssumptionSet;
  options: RunOptions;
  /** neighbours that compete for the satellites; absent = the country alone */
  surround?: SurroundCells;
  /** keep the problem and allocation in the result, for export (small countries) */
  keepProblem?: boolean;
  /** rain fade on the Ku downlink by place (`rain-ku.bin`), needed for a rainy run */
  rain?: RainGrid;
}

export interface CountryMetrics {
  cellsInCountry: number;
  candidateCells: number;
  /** Areas with a candidate downlink before gateway routing or allocation. */
  eligibleCells: number;
  coveredCells: number;
  /** covered over candidate cells */
  coverage: number;
  satellitesInView: number;
  satellitesUsed: number;
  relays: number;
  gatewaysInReach: number;
  gatewaysSaturated: number;
  /** links with an assigned beam (Puchol's "spot beams assigned") */
  beamAssignments: number;
  /** the same in beams: a link sharing a beam k ways counts 1/k */
  beamsInUse: number;
  capacityUsedMbps: number;
  /** beams × beam capacity of the satellites used */
  theoreticalMbps: number;
  meanPerCoveredCellMbps: number;
  /** the most one cell could get under these settings, or null when the beams per cell are uncapped */
  maxCellMbps: number | null;
  /** capacity used over the committed rate */
  terminals: number;
  demandMbps: number;
  /** served over demand (population model); null in the capacity model */
  servedFraction: number | null;
  populationCandidates: number;
  populationCovered: number;
  /** the surround's candidate cells and what they were served from the same satellites; null when run alone */
  neighbours: { cells: number; servedMbps: number } | null;
}

export interface CountryResult {
  /** per country cell in the run (surround cells excluded): its index in the country's cells */
  cellIndex: Int32Array;
  demand: Float64Array;
  served: Float64Array;
  beams: Float64Array;
  metrics: CountryMetrics;
  ms: { links: number; solve: number };
  /** with the problem (which holds the surround's cells after the country's) */
  problem?: Problem;
  allocation?: Allocation;
  /** with the problem: each problem satellite's index in the fleet */
  satIndex?: Int32Array;
}

export type Progress = (stage: 'links' | 'solve', done: number, total: number) => void;

/** A beam's rate: the beam ceiling, except in the capacity model where, as in Puchol's simulator, every beam of a
 * satellite gets an equal share of what its feeders carry (20 Gbps over 48 beams: 417 Mbps), never more than the
 * ceiling. Our population model keeps the ceiling and lets the feeder constraint decide how many beams open. */
export function beamRate(a: AssumptionSet, o: RunOptions): number {
  const feeder = a.satelliteFeederMbps.value;
  if (o.demandModel !== 'capacity' || feeder === null) return a.mbpsPerBeam.value;
  return Math.min(a.mbpsPerBeam.value, feeder / a.beamsPerSatellite.value);
}

/** The most one cell can get: its beams at their TDM share; in the capacity model with no cap, the one beam a cell
 * asks for; in the population model with no cap, unbounded (null). */
export function maxCell(a: AssumptionSet, o: RunOptions): number | null {
  const cap = a.maxBeamsPerCell.value;
  if (cap !== null) return (beamRate(a, o) / a.tdm.value) * cap;
  return o.demandModel === 'capacity' ? beamRate(a, o) : null;
}

interface Links {
  perCell: { s: number; share: number; el: number; rate: number }[][];
  serving: number[];
}

/** Every (cell, satellite) link the rules allow, satellites in fleet order. */
function findLinks(input: CountryInput, sites: Site[], lat: number[], lon: number[], progress?: Progress): Links {
  const rules = linkRules(input.assumptions, {
    maskDeg: input.options.maskDeg,
    disabledGateways: new Set(),
    demandMultiplier: 1,
  });
  const grid = bucketCells(lat, lon);
  const budget = input.assumptions.linkBudget?.value === true;
  const weather: Weather = { rain: input.rain ?? null, p: input.options.rainPercent ?? null };
  const perCell: Links['perCell'] = sites.map(() => []);
  const serving: number[] = [];
  const p = input.positions;
  for (let i = 0; i < input.count; i++) {
    if (i % 500 === 0) progress?.('links', i, input.count);
    const k = i * 6;
    if (Number.isNaN(p[k]!)) continue;
    const r: [number, number, number] = [p[k]!, p[k + 1]!, p[k + 2]!];
    let any = false;
    cellsNear(grid, p, k, rules.maskDeg, (c) => {
      const lk = linkFor(sites[c]!, r, rules);
      if (!lk) return;
      const o = sites[c]!.o;
      const rate = budget
        ? linkRateFor(weather, lat[c]!, lon[c]!, lk.el, Math.hypot(r[0] - o[0], r[1] - o[1], r[2] - o[2]))
        : 1;
      if (rate <= 0) return; // the link does not close (heavy rain at a low elevation)
      perCell[c]!.push({ s: i, share: lk.share, el: lk.el, rate });
      any = true;
    });
    if (any) serving.push(i);
  }
  return { perCell, serving };
}

/** Satellites within laser reach (hop limit × range) of a serving satellite: they can relay to a gateway. */
function relaysFor(input: CountryInput, serving: number[]): number[] {
  const a = input.assumptions;
  const reach = a.laserHopLimit.value * a.laserMaxRangeKm.value;
  const isServing = new Uint8Array(input.count);
  for (const s of serving) isServing[s] = 1;
  const p = input.positions;
  const out: number[] = [];
  for (let i = 0; i < input.count; i++) {
    if (isServing[i] || Number.isNaN(p[i * 6]!)) continue;
    for (const s of serving) {
      const d = Math.hypot(p[i * 6]! - p[s * 6]!, p[i * 6 + 1]! - p[s * 6 + 1]!, p[i * 6 + 2]! - p[s * 6 + 2]!);
      if (d <= reach) {
        out.push(i);
        break;
      }
    }
  }
  return out;
}

function validateDemand(given: CountryInput) {
  const { options } = given;
  if (
    options.profileTime !== undefined &&
    (!Number.isFinite(options.profileTime) || options.demandModel !== 'population')
  )
    throw Error('Invalid traffic profile');
  const loads = given.cells.offered;
  if (
    loads &&
    (options.demandModel !== 'population' ||
      loads.length !== given.cells.h3.length ||
      loads.some((x) => !Number.isFinite(x) || x < 0))
  )
    throw Error('Invalid offered loads');
}

function validateCountryInput(given: CountryInput): void {
  const { options, rain } = given;
  validateDemand(given);
  if (given.positions.length !== given.count * 6) throw new Error('Incomplete fleet snapshot');
  if (!Number.isFinite(options.mbpsPerTerminal) || options.mbpsPerTerminal <= 0)
    throw new Error('The rate per terminal must be positive');
  if (options.rainPercent !== undefined) {
    if (!given.assumptions.linkBudget?.value)
      throw new Error('Rain requires a link budget. Select the 2026 assumptions or clear sky.');
    if (
      !rain ||
      !rain.pPercent.includes(options.rainPercent) ||
      !rain.elevationsDeg.length ||
      rain.data.length !== rain.pPercent.length * rain.elevationsDeg.length * rain.rows * rain.cols
    )
      throw new Error('Missing or incomplete rain data');
  }
}

/** The country's problem: candidate cells × serving satellites and relays × counted gateways. */
export function buildCountryProblem(
  given: CountryInput,
  progress?: Progress,
): { problem: Problem; cellIndex: number[]; satIndex: number[]; relays: number } {
  validateCountryInput(given);
  const input = { ...given, ...scaleFleet(given.positions, given.count, given.options.fleetScale ?? 1) };
  const a = input.assumptions;
  const { index, demand, lat, lon } = candidates(input, beamRate(a, input.options));
  const sites = index.map((_, c) => site(lat[c]!, lon[c]!));
  const { perCell, serving } = findLinks(input, sites, lat, lon, progress);
  const relays = relaysFor(input, serving);
  const satIndex = [...serving, ...relays];
  const local = new Map(satIndex.map((si, s) => [si, s]));
  const cellStart = new Int32Array(index.length + 1);
  const linkSat: number[] = [],
    share: number[] = [],
    linkEl: number[] = [],
    linkRate: number[] = [];
  perCell.forEach((links, c) => {
    for (const lk of links) {
      linkSat.push(local.get(lk.s)!);
      share.push(lk.share);
      linkEl.push(lk.el);
      linkRate.push(lk.rate);
    }
    cellStart[c + 1] = linkSat.length;
  });
  const gw = input.gateways.filter((g) => a.gatewayStatusesCounted.value.includes(g.status));
  const gwSites = gw.map((g) => site(g.lat, g.lon));
  const Sn = satIndex.length,
    Gn = gw.length;
  const feeder = new Uint8Array(Sn * Gn);
  const p = input.positions;
  satIndex.forEach((si, s) => {
    const r: [number, number, number] = [p[si * 6]!, p[si * 6 + 1]!, p[si * 6 + 2]!];
    for (let g = 0; g < Gn; g++) feeder[s * Gn + g] = elevationDeg(gwSites[g]!, r) >= a.gatewayMaskDeg.value ? 1 : 0;
  });
  const problem: Problem = {
    demand: Float64Array.from(demand),
    weight: new Float64Array(index.length).fill(1),
    beams: new Float64Array(Sn).fill(a.beamsPerSatellite.value),
    beamCap: new Float64Array(Sn).fill(beamRate(a, input.options)),
    background: new Float64Array(Sn),
    gwCap: Float64Array.from(gw.map((g) => gatewayCapacity(g, a, input.options.noUmfus))),
    cellStart,
    linkSat: Int32Array.from(linkSat),
    share: Float64Array.from(share),
    linkEl: Float32Array.from(linkEl),
    feeder,
    ...feederCapFor(a, Sn),
    laser: laserTopology(input.positions, a, satIndex),
    maxHops: a.laserHopLimit.value,
    maxBeamsPerCell: a.maxBeamsPerCell.value ?? Infinity,
    // the budget's rate is a share of the beam ceiling; the capacity model's beams already run below it (feeder split)
    ...(a.linkBudget?.value
      ? {
          linkRate: Float32Array.from(linkRate, (f) =>
            Math.min(1, (f * a.mbpsPerBeam.value) / beamRate(a, input.options)),
          ),
        }
      : {}),
  };
  return { problem, cellIndex: index, satIndex, relays: relays.length };
}

/** Per cell: served traffic and beams; per satellite: carried traffic; beam assignments and beams in use. */
function linkTotals(problem: Problem, al: Allocation, mainCells: number) {
  const Cn = problem.demand.length;
  const served = new Float64Array(Cn),
    beams = new Float64Array(Cn),
    carried = new Float64Array(problem.beams.length),
    mainCarried = new Float64Array(problem.beams.length);
  let beamAssignments = 0,
    beamsInUse = 0;
  for (let c = 0; c < Cn; c++)
    for (let l = problem.cellStart[c]!; l < problem.cellStart[c + 1]!; l++) {
      const s = problem.linkSat[l]!;
      served[c] = served[c]! + al.a[l]!;
      beams[c] = beams[c]! + al.b[l]!;
      carried[s] = carried[s]! + al.a[l]!;
      if (c >= mainCells) continue;
      mainCarried[s] = mainCarried[s]! + al.a[l]!;
      if (al.b[l]! > 0 && al.a[l]! > 1e-9) {
        beamAssignments++;
        beamsInUse += 1 / problem.share[l]!;
      }
    }
  return { served, beams, carried, mainCarried, beamAssignments, beamsInUse };
}

/** Covered cells, capacity, demand and population over the candidate cells. */
function cellTotals(
  input: CountryInput,
  problem: Problem,
  served: Float64Array,
  cellIndex: number[],
  mainCells: number,
) {
  let eligible = 0,
    covered = 0,
    capacity = 0,
    demand = 0,
    popCand = 0,
    popCov = 0;
  for (let c = 0; c < mainCells; c++) {
    if (problem.cellStart[c + 1]! > problem.cellStart[c]!) eligible++;
    const v = served[c]!;
    const pop = input.cells.population[cellIndex[c]!]!;
    popCand += pop;
    demand += problem.demand[c]!;
    capacity += v;
    if (v > 1e-9) {
      covered++;
      popCov += pop;
    }
  }
  let neighbours = 0;
  for (let c = mainCells; c < served.length; c++) neighbours += served[c]!;
  return { eligible, covered, capacity, demand, popCand, popCov, neighbours };
}

/** Gateways some satellite of the problem sees, and how many of those carry their full capacity. */
function gatewayTotals(problem: Problem, al: Allocation) {
  const Sn = problem.beams.length,
    Gn = problem.gwCap.length;
  let inReach = 0,
    saturated = 0;
  for (let g = 0; g < Gn; g++) {
    let flow = 0,
      seen = false;
    for (let s = 0; s < Sn; s++) {
      flow += al.y[s * Gn + g]!;
      if (problem.feeder[s * Gn + g]) seen = true;
    }
    if (seen) inReach++;
    if (seen && flow >= problem.gwCap[g]! * (1 - 1e-6)) saturated++;
  }
  return { inReach, saturated };
}

/** Puchol's outputs and ours from a solved country problem. */
export function countryMetrics(
  input: CountryInput,
  problem: Problem,
  al: Allocation,
  cellIndex: number[],
  relays: number,
): { metrics: CountryMetrics; served: Float64Array; beams: Float64Array } {
  const a = input.assumptions;
  // the country's cells come first in the problem (candidates), the surround's after them
  const n = input.cells.h3.length;
  let mainCells = 0;
  while (mainCells < cellIndex.length && cellIndex[mainCells]! < n) mainCells++;
  const t = linkTotals(problem, al, mainCells);
  const c = cellTotals(input, problem, t.served, cellIndex, mainCells);
  const g = gatewayTotals(problem, al);
  let used = 0,
    theoretical = 0;
  // a satellite shared with the neighbours counts for the country in proportion to the country's traffic on it
  t.mainCarried.forEach((v, s) => {
    if (v <= 1e-9) return;
    used++;
    theoretical += (problem.beams[s]! * problem.beamCap[s]! * v) / t.carried[s]!;
  });
  const Cn = mainCells;
  const metrics: CountryMetrics = {
    cellsInCountry: input.cells.h3.length,
    candidateCells: Cn,
    eligibleCells: c.eligible,
    coveredCells: c.covered,
    coverage: Cn ? c.covered / Cn : 0,
    satellitesInView: problem.beams.length - relays,
    satellitesUsed: used,
    relays,
    gatewaysInReach: g.inReach,
    gatewaysSaturated: g.saturated,
    beamAssignments: t.beamAssignments,
    beamsInUse: t.beamsInUse,
    capacityUsedMbps: c.capacity,
    theoreticalMbps: theoretical,
    meanPerCoveredCellMbps: c.covered ? c.capacity / c.covered : 0,
    maxCellMbps: maxCell(a, input.options),
    terminals: c.capacity / input.options.mbpsPerTerminal,
    demandMbps: c.demand,
    servedFraction: input.options.demandModel === 'population' ? (c.demand > 0 ? c.capacity / c.demand : 0) : null,
    populationCandidates: c.popCand,
    populationCovered: c.popCov,
    neighbours: input.surround ? { cells: cellIndex.length - mainCells, servedMbps: c.neighbours } : null,
  };
  return { metrics, served: t.served.slice(0, mainCells), beams: t.beams.slice(0, mainCells) };
}

/** Build, solve with the chosen priority, and measure. */
export function runCountry(input: CountryInput, progress?: Progress): CountryResult {
  const t0 = performance.now();
  const { problem, cellIndex, satIndex, relays } = buildCountryProblem(input, progress);
  const t1 = performance.now();
  const opts = { recordReasons: false, onProgress: (d: number, t: number) => progress?.('solve', d, t) };
  const pr = input.options.priority;
  const { allocation } = pr === 'demand' ? solveGreedy(problem, undefined, opts) : solvePriority(problem, pr, opts);
  const violations = checkConservation(problem, allocation);
  if (violations.length) throw new Error(`Invalid allocation: ${violations.join(', ')}`);
  const t2 = performance.now();
  const { metrics, served, beams } = countryMetrics(input, problem, allocation, cellIndex, relays);
  return {
    cellIndex: Int32Array.from(cellIndex.slice(0, served.length)),
    demand: problem.demand.slice(0, served.length),
    served,
    beams,
    metrics,
    ms: { links: t1 - t0, solve: t2 - t1 },
    ...(input.keepProblem ? { problem, allocation, satIndex: Int32Array.from(satIndex) } : {}),
  };
}
