/** Illustrative 15 s decisions. Where a local allocation is modeled, it assigns the slot's satellite; the forecast
 * and the live view apply the same rule (`preferred`). Elsewhere geometry chooses from the current sky list. */
import type { Candidate } from './orbital/messages';

export const SLOT_MS = 15_000;

export interface SlotState {
  /** satellite index of the active thread, or -1 when no candidate is above the mask */
  active: number;
  local?: boolean;
  /** the UTC boundary (ms) of the slot `active` was chosen for */
  since: number;
  /** this slot's allocation has been read: `local` says whether it assigned a satellite */
  settled?: boolean;
}

/** Start of the slot that contains `nowMs`. */
export function slotStart(nowMs: number): number {
  return Math.floor(nowMs / SLOT_MS) * SLOT_MS;
}

export interface Preference {
  time: number;
  satellites: readonly number[];
  traffic?: Readonly<Record<number, number>>;
}

export function preferred(
  candidates: readonly Pick<Candidate, 'i' | 'stable'>[],
  now: number,
  cell?: Preference,
  active?: number,
): number | undefined {
  if (!cell) return;
  const age = slotStart(now) - slotStart(cell.time);
  if (age < 0 || age > SLOT_MS) return;
  const available = cell.satellites.filter((i) => candidates.some((c) => c.i === i && c.stable));
  const best = available[0];
  // A 10% switching penalty avoids churn for small changes in allocated traffic.
  if (best !== undefined && active !== undefined && available.includes(active) && cell.traffic) {
    const incumbent = cell.traffic[active] ?? 0;
    const challenger = cell.traffic[best] ?? Infinity;
    if (incumbent >= 0.9 * challenger) return active;
  }
  return best;
}

/** One slot's answer from the allocation: the satellite assigned to the place's cell, or `undefined` when no
 * allocated satellite qualifies (an allocation gap). */
export interface Assignment {
  /** start of the slot the allocation was solved for */
  slot: number;
  active: number | undefined;
}

/** The satellite a solve should try to keep: the allocated link of the same slot (a re-solve) or of the slot before. */
export function incumbent(prev: SlotState | null | undefined, since: number): number | undefined {
  if (!prev?.local || prev.active < 0) return undefined;
  return since === prev.since || since - prev.since === SLOT_MS ? prev.active : undefined;
}

function settle(prev: SlotState | null, candidates: readonly Candidate[], a: Assignment): SlotState {
  const same = prev?.settled && prev.since === a.slot;
  if (a.active !== undefined)
    return same && prev.local && prev.active === a.active
      ? prev
      : { active: a.active, since: a.slot, local: true, settled: true };
  // An allocation gap: the sky's best candidate stays on screen, marked as geometry.
  if (same && !prev.local && candidates.some((c) => c.i === prev.active)) return prev;
  return { active: candidates[0]?.i ?? -1, since: a.slot, local: false, settled: true };
}

/** The slot shown now. With an allocation for this slot, its assignment; while that is still being solved, the
 * previous slot's answer; with no allocation (`null`, or none yet), the best candidate in the sky, kept through its
 * slot unless it drops out. Seeking in time starts a fresh decision. */
export function nextSlot(
  prev: SlotState | null,
  candidates: readonly Candidate[],
  nowMs: number,
  assignment?: Assignment | null,
): SlotState {
  const since = slotStart(nowMs);
  if (assignment?.slot === since) return settle(prev, candidates, assignment);
  if (assignment && prev?.settled && prev.since === assignment.slot && since - prev.since === SLOT_MS) return prev;
  const held = prev && prev.since === since && !prev.settled && candidates.some((c) => c.i === prev.active);
  return held ? prev : { active: candidates[0]?.i ?? -1, since, local: false };
}

/** What the handover history records for a tick: the allocated satellite, `null` for a gap, and `undefined` (no
 * sample) while the slot's allocation is unknown. Where no allocation is modeled it is the geometric choice. */
export function sampledLink(slot: SlotState, assignment: Assignment | null | undefined): number | null | undefined {
  if (assignment === undefined) return undefined;
  if (assignment === null) return slot.active < 0 ? null : slot.active;
  if (!slot.settled) return undefined;
  return slot.local ? slot.active : null;
}

/** Alternate geometric candidate, never a promise of handover. */
export function nextInLine(active: number, candidates: readonly Candidate[]): number {
  return candidates.find((c) => c.i !== active)?.i ?? -1;
}

/** Milliseconds until the next boundary, for the countdown readout. */
export function msToNextSlot(nowMs: number): number {
  return slotStart(nowMs) + SLOT_MS - nowMs;
}
