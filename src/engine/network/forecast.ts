/** The 10-minute forecast: 40 consecutive slots of the local allocation from propagated positions, with handovers,
 * allocation gaps and the share of demand met at 1× and 3× local demand. Runs in `forecast-worker.ts`. */
import type { Fleet } from '../fleet/format';
import { satrecFromFleet, sat, jdFromDate } from '../orbital/sgp4';
import { eciToEcef, gmst } from '../orbital/frames';
import { SLOT_MS } from '../slot';
import { timedCells, quarter } from '../traffic';
import { computeLadder, regionalDemand, type LadderInput, type RegionCell, type CellAllocation } from './ladder';
import { solveGreedy } from './greedy';
import { continuity, localAllocation } from './local-allocation';
import { assigned, routed } from './assignment';
import { staySlots } from './stay';

/** The 10-minute forecast for one place: 40 slots, each solved from propagated positions with the regional demand
 * of its quarter hour, at 1× and at 3× local demand. */
export interface ForecastRequest {
  fleet: Fleet;
  input: LadderInput;
  cells: RegionCell[];
  start: number;
}
export interface Sample {
  active: number | undefined;
  demand: number;
  served: number;
}
export function summarize(samples: Sample[]) {
  let switches = 0,
    gap = 0,
    longest = 0,
    demand = 0,
    served = 0;
  let last: number | undefined;
  for (const s of samples) {
    if (last !== undefined && s.active !== undefined && last !== s.active) switches++;
    gap = s.active === undefined ? gap + SLOT_MS / 1000 : 0;
    longest = Math.max(longest, gap);
    last = s.active;
    demand += s.demand;
    served += s.served;
  }
  return { switches, longest, met: demand ? served / demand : null };
}

function propagator(fleet: Fleet) {
  const records = Array.from({ length: fleet.count }, (_, i) => satrecFromFleet(fleet, i));
  return (ms: number) => {
    const date = new Date(ms),
      theta = gmst(jdFromDate(date));
    const positions = new Float32Array(fleet.count * 6).fill(NaN);
    records.forEach((rec, i) => {
      const pv = sat.propagate(rec, date);
      if (!pv) return;
      const { x, y, z } = pv.position,
        v = pv.velocity;
      const fixed = eciToEcef([x, y, z], [v.x, v.y, v.z], theta);
      positions.set(fixed.r, i * 6);
      positions.set(fixed.v, i * 6 + 3);
    });
    return positions;
  };
}

/** The slot solved twice on the same geometry and routes: as given, and with the place's cell at 3× demand (the cell
 * and probe weights follow). `triplePrevious` is the 3× scenario's own previous satellite. */
export function pairedSlot(input: LadderInput, triplePrevious?: number) {
  const l = computeLadder(input);
  const rows = regionalDemand({
    ...input,
    region: input.region!.map((c) => (c.h3 === input.homeH3 ? { ...c, demandMbps: 3 * c.demandMbps } : c)),
  });
  const problem = {
    ...l.problem!,
    demand: Float64Array.from(rows, (r) => r.demand),
    weight: Float64Array.from(rows, (r) => r.weight),
  };
  const triple = localAllocation(
    input,
    problem,
    solveGreedy(problem, undefined, continuity(input, problem, l.satIndex, triplePrevious)).allocation,
    l.satIndex,
  );
  return { base: l.local!, triple: triple!, routed: routed(l) };
}

/** One forecast slot from a complete ladder input: the cell at 1× and 3× local demand, each with the satellite
 * its own allocation assigns. Each scenario carries its own satellite on from the slot `before`. */
export function forecastSlot(input: LadderInput, time: number, before?: { base: Sample; triple: Sample }) {
  const previous = { base: before?.base.active, triple: before?.triple.active };
  const demand = input.region!.find((c) => c.h3 === input.homeH3)!.demandMbps * input.whatIf.demandMultiplier;
  const stay = input.staySlots ?? new Map<number, number>();
  const pair = pairedSlot({ ...input, previousSatellite: previous.base }, previous.triple);
  const sample = (cell: CellAllocation, load: number, previous?: number): Sample => ({
    active: assigned(cell, pair.routed, stay, time, previous),
    demand: load,
    served: (cell.met ?? 0) * load,
  });
  return {
    base: sample(pair.base, demand, previous.base),
    triple: sample(pair.triple, demand * 3, previous.triple),
  };
}

export function forecast(
  { fleet, input, cells, start }: ForecastRequest,
  trace?: (base: Sample, triple: Sample) => void,
) {
  const at = propagator(fleet);
  const base: Sample[] = [],
    triple: Sample[] = [];
  let interval = quarter(start),
    region = timedCells(cells, interval);
  let slot: ReturnType<typeof forecastSlot> | undefined;
  for (let k = 0; k < 40; k++) {
    const time = start + k * SLOT_MS;
    const positions = at(time);
    if (quarter(time) !== interval) {
      interval = quarter(time);
      region = timedCells(cells, interval);
    }
    const stay = staySlots(positions, input.count, input.place, input.whatIf.maskDeg);
    slot = forecastSlot({ ...input, positions, region, staySlots: stay }, time, slot);
    base.push(slot.base);
    triple.push(slot.triple);
    trace?.(slot.base, slot.triple);
  }
  return { base: summarize(base), triple: summarize(triple) };
}
