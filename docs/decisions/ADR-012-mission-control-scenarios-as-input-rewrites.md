# ADR-012: Mission Control scenarios are rewrites of the ladder's input, run in a worker, pinned to one slot

## Status

Accepted (2026-10-15).

## Context

ROADMAP M4 asks for a scenario editor, a before/after compare, bottleneck diagnosis including interacting bottlenecks, a generated decision brief with robustness across assumption sets, and three missions with result contracts. The engine already answers one question (the five-state ladder for one place and slot, M2) and has been validated against the reference (M3). Any second engine for "scenarios" would need its own validation.

## Decision

- **A scenario is a set of levers applied to the ladder's input** (`engine/network/levers.ts`): mask, demand, beams, TDM slots, laser capacity and hop limit, place priority, a priority policy (throughput, or share: a cell weighs the region mean over its own demand), an extra what-if gateway, a failed gateway, and a counterfactual altitude change for one shell. The engine is never forked; the baseline is the input untouched. Overridden assumptions carry the provenance `what-if`; an added gateway is counted under its own `what-if` status.
- **Runs happen in a network worker** (`engine/network/worker.ts`) with progress and cancellation, against the input the baseline was computed on. Results stay pinned to that slot; the pane says when the live slot has moved on, and Run or Diagnose starts again from the live slot. A slot boundary never cancels a diagnosis.
- **Diagnosis is intervention sensitivity** (`engine/network/diagnose.ts`): a fixed relaxation set (+gateway at the best uncounted site in view, or a hypothetical site at the place named as such when none is listed; beams ×2; laser ×2; mask −5°; place priority ×4), the best pair with its interaction (non-additivity), and the whole set again under every assumption set. Robustness is "robust" (same preferred intervention under every set), "sensitive" (named per set), "no gain", or "one set".
- **The brief is generated from those numbers only**: baseline, binding constraints by count, saturated gateways, each relaxation's gain in points, zero-effect relaxations stated as results, the pair and its interaction, robustness, units and the count of non-published assumption values. It never recommends.
- **Missions are saved scenarios with a contract written before the run** (`app/missions.ts`): the clinic at the edge (Nairobi), lights out at the gateway (Phoenix), the Lowering (Paris, a labelled counterfactual). Each expectation is checked by the engine's numbers and shown as met, not met, or not testable; contracts are not edited after a run.
- **Compare is one mesh and one uniform**: region cells carry baseline and scenario served fractions as vertex attributes, and a screen-space wipe picks the side. The region is viewed from above through the follow state of the journey ("See the region"); the ground map shows the scenario tint.

## Consequences

- Every Mission Control number is a ladder number on a lever-rewritten input, so M3's validation (checker, export, reference) covers it; the scenario export carries the levers.
- The demand-aware heuristic is not offered as a scheduler lever: M3 found it equal to the greedy on all five regions, and an unwired lever would be dark code.
- A diagnosis costs about 16 ladder runs (15-18 s on a regional slot on a loaded desktop); it runs in the worker with progress and cancel. Phones remain read-only in Mission Control.
- The counterfactual altitude change is geometry only: no change to beams, footprint or orbital period over the slot.
