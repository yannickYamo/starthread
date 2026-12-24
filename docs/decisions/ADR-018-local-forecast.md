# ADR-018 · Compare local load with the same sky

Accepted on 2026-12-23.

The place card reports a paired ten-minute simulation. The paired runs share orbits and limits. Only the home cell’s offered traffic changes. Both runs recompute scheduler priorities. An assignment requires stable geometry, a feasible point route and an area allocation. Suppress the comparison when the current gateway route is unknown or no local traffic is modeled.

A separate worker keeps this calculation off the render thread. A new place or changed assumptions cancel the previous result. The displayed start time identifies the sampled window. The live view applies the same assignment rule to the allocation solved for each slot. During an allocation gap it keeps the best geometric candidate on screen, labelled as geometry. See [the model](../MODEL.md) for definitions and [the evidence](../EVIDENCE.md) for the measured cases.

An R3 global capacity percentage would mix the effects of grid size and network constraints. The map therefore shows relative regional allocations with an explicit warning. A future claim about global capacity requires evidence across solve resolutions.

## Continuity across slots

Each scenario keeps its own incumbent. The home cell keeps its place in the ordinary demand order. At its first beam, a stable incumbent with sufficient capacity takes preference. When the beam cannot stay, the scheduler prefers the stable satellite that stays above the mask longest, with ties going to the highest elevation. That satellite must carry as much as the ordinary winner on a route with that much room. Otherwise the ordinary winner takes the beam. The [model specification](../MODEL.md) describes the capacity checks. Conservation is unchanged.

One function assigns the slot’s satellite for the forecast and for the live history ([`assigned`](../../src/engine/network/assignment.ts)). The satellite is the cell’s leading allocated satellite that has a route and stays above the mask through the slot. The previous slot’s satellite is kept while it carries at least 90% as much. A slot with no qualifying satellite is an allocation gap.

Stability and the order of substitutes come from one estimate ([`staySlots`](../../src/engine/network/stay.ts)). For every satellite above the mask it counts the whole 15-second slots the satellite stays there, by two-body propagation from the tick’s Earth-fixed position and velocity, capped at 40 slots. A satellite is stable when it stays at least one more slot. The estimate applies at a what-if mask too.

Tests pin switch counts together with every sparse-cell assignment so an unassigned interval cannot masquerade as an improvement. `tests/live-forecast.test.ts` steps the live loop and the forecast over the same ten minutes and requires identical satellites per slot, handover counts and gap time for a sparse rural cell and a dense one. `tests/stay.test.ts` checks the estimate against a closed-form circular pass and against SGP4 on the shipped fleet.
