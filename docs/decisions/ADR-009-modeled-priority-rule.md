# ADR-009: The highlighted satellite is a modeled preference under a published rule, never an assignment

## Status

Accepted (2026-10-14).

## Context

Which satellite serves a terminal is not observable from public orbital data. Explore still needs one warm thread, because the slot schedule (a decision every 15 s on the UTC clock) is public and worth showing. A highlight without a rule would teach a stronger claim than the evidence supports.

## Decision

Release A ranks the candidates above the 25° mask with one documented, deterministic rule: candidates that will still be above the mask 15 s later come first (the slot's duration), then the highest elevation. The worker computes the stability test by propagating each candidate forward once per tick. At each UTC boundary the ranking is re-applied; the same satellite stays selected when it is still first. Between boundaries the choice is kept unless it drops below the mask. The inspector labels the first candidate "preferred candidate · modeled geometry"; the list marks candidates that are about to leave; the HUD's small print says the real assignment is not observable.

## Consequences

- Release B replaces the rule's second key with feasibility under gateway, beam and routing assumptions; Release C with allocation under contention. The label changes with the release.
- The rule is cheap (about 80 extra propagations per second) and testable; `tests/explore.test.ts` pins retention and re-decision for the geometric rule. The allocation-driven cases are in `tests/slot.test.ts`.

## Amendment (2026-10-15)

The rule kept the same satellite at a boundary when it was still first, so the countdown often reached zero and nothing changed, which read as a bug. The modeled rule is now: at each boundary the terminal hands over to the best other candidate ("next in line", ranked by the same stability-then-elevation key), staying only when no other candidate is above the mask; mid-slot it keeps its satellite unless that drops below the mask. Next in line is drawn teal before the boundary and becomes the amber link at it. Whether a real terminal changes satellite at every boundary is not public; this remains an illustration of the schedule, labelled modeled.

## 2026-12-23 · Prefer recent cell allocations

This supersedes the forced rotation rule. Where a local allocation is modeled, each slot's satellite comes from the allocation solved for that same slot. It is the leading satellite by traffic allocated to the exact geographic H3 cell that has a feasible modeled route for the point and stays above the mask through the slot. While that slot's solve is running, the previous slot's answer stays on screen. A slot with no qualifying satellite is an allocation gap. The best geometric candidate then stays on screen labelled as geometry, and the history records a gap. Where no local allocation is modeled (no population cell, no demand or no route to the ground), choose by geometric rank and keep the choice within the slot unless it disappears. Seeking in time starts a new decision. The alternate is illustrative. This heuristic does not solve a multi-slot handover optimization problem or reveal the operator's assignments.

A continuity preference keeps the previous slot's satellite when it is still stable and carries at least 90% of the leading candidate's local assigned traffic. The 90% threshold is an illustrative engineering assumption. It applies only to consecutive slots. The live history and the ten-minute forecast apply this rule through one function (`assigned` in `src/engine/network/assignment.ts`), so they count the same handovers and gaps. A satellite is stable when it stays above the mask for at least one more whole slot (`staySlots` in `src/engine/network/stay.ts`).
