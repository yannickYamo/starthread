/** The satellite one slot's allocation assigns to the place's cell. The 10-minute forecast and the live view both
 * call `assigned`, so they count the same handovers and the same gaps. */
import { preferred, slotStart, type Assignment } from '../slot';
import type { CellAllocation, Ladder, LadderInput } from './ladder';

/** Satellites with a modeled route to the ground for the place. */
export function routed(ladder: Pick<Ladder, 'verdicts'>): { i: number }[] {
  return ladder.verdicts.filter((v) => v.rung === 'allocated' || v.rung === 'feasible');
}

/** The cell's leading allocated satellite that has a route and stays above the mask through the slot; the previous
 * slot's satellite is kept while it carries at least 90% as much. `undefined` is an allocation gap. */
export function assigned(
  cell: CellAllocation,
  routes: readonly { i: number }[],
  stay: ReadonlyMap<number, number>,
  time: number,
  previous?: number,
): number | undefined {
  const candidates = routes.map(({ i }) => ({ i, stable: (stay.get(i) ?? 0) >= 1 }));
  return preferred(candidates, time, { time, satellites: cell.satellites, traffic: cell.trafficBySatellite }, previous);
}

/** The live view's assignment for the slot a ladder was solved in. `null` where no local allocation is modeled: no
 * population cell, no demand in it, or no route to the ground (the forecast is not offered there either). */
export function slotAssignment(ladder: Ladder, input: LadderInput, time: number): Assignment | null {
  const cell = ladder.local;
  if (!cell || cell.met === null || !ladder.feasible || !input.staySlots) return null;
  return {
    slot: slotStart(time),
    active: assigned(cell, routed(ladder), input.staySlots, time, input.previousSatellite),
  };
}
