/** The place's own cell in a regional solve: the continuity plan the scheduler receives for it, and what the
 * allocation gave it. */
import type { CellAllocation, LadderInput } from './ladder';
import { linkOf, type Problem, type Allocation } from './model';
import type { GreedyOptions } from './greedy';

// Fleet indices persist across slots. The problem's local satellite indices do not.
// `links` are the other stable satellites, longest stay above the mask first (ties: highest elevation): a satellite
// that sets a slot or two later would only move the handover.
export function continuity(input: LadderInput, p: Problem, indices: number[], active?: number): GreedyOptions {
  const stay = input.staySlots;
  if (active === undefined && !stay) return {};
  const row = (input.region?.findIndex((c) => c.h3 === input.homeH3) ?? -1) + 1;
  if (!row) return {};
  const links: number[] = [];
  let prior = -1;
  for (let l = p.cellStart[row]!; l < p.cellStart[row + 1]!; l++) {
    const s = p.linkSat[l]!,
      id = indices[s]!;
    if (linkOf(p, 0, s) < 0) continue;
    if (stay && !stay.get(id)) continue;
    if (id === active) prior = l;
    else if (stay) links.push(l);
  }
  const slots = (l: number) => stay?.get(indices[p.linkSat[l]!]!) ?? 0;
  const el = (l: number) => p.linkEl?.[l] ?? 0;
  links.sort((a, b) => slots(b) - slots(a) || el(b) - el(a));
  return { continuity: { row, links, prior } };
}

// Index 0 is the separate point probe. Geographic cells begin at 1.
export function localAllocation(
  input: LadderInput,
  p: Problem,
  a: Allocation,
  indices: number[],
): CellAllocation | null {
  const index = input.region?.findIndex((c) => c.h3 === input.homeH3) ?? -1;
  if (index < 0) return null;
  const cell = input.region![index]!;
  const row = index + 1;
  const links = [];
  let served = 0;
  for (let l = p.cellStart[row]!; l < p.cellStart[row + 1]!; l++) {
    const amount = a.a[l]!;
    served += amount;
    if (amount > 1e-9) links.push({ i: indices[p.linkSat[l]!]!, amount });
  }
  const demand = p.demand[row]!;
  return {
    h3: cell.h3,
    population: cell.population,
    ...(cell.traffic ? { traffic: cell.traffic } : {}),
    met: demand > 0 ? served / demand : null,
    trafficBySatellite: Object.fromEntries(links.map((l) => [l.i, l.amount])),
    satellites: links.sort((a, b) => b.amount - a.amount).map((l) => l.i),
  };
}
