# ADR-011: Allocation results are validated by re-solving an export, under one objective at a time, across assumption sets

## Status

Accepted (2026-10-15). Extends ADR-005 (the formulation and the three solvers).

## Context

ROADMAP M3 asks that the heuristics the browser runs be compared with the exact reference on the study regions, that the comparison be an optimality gap and nothing else, and that every number reproduce from a file. Three things made the earlier spike comparison loose: the reference ignored the laser hop limit the browser enforces (so it solved a larger feasible set), throughput and fairness were sometimes read side by side as if one solver were "better", and the browser's numbers lived only on screen.

## Decision

- **Same feasible set.** The reference MIP encodes the hop limit with a layered graph (`alloc/reference.py`): traffic carried by a satellite starts in layer 0, each laser edge moves it up a layer, a feeder may leave from any layer up to the limit. Edge capacities and conservation hold on the real graph, so the reference searches exactly the routes the browser's scheduler may use. A test shows the limit binding (0 served at one hop, 3 at two).
- **One objective per column.** Weighted throughput is the objective of the heuristics and of the reference column they are compared against. Weighted max-min fairness is solved by the reference as its own question and reported as a floor (the least-served fraction over the cells that have demand and at least one eligible satellite; a cell no satellite can serve would otherwise pin the floor at zero and say nothing about the rest, so the table counts such cells separately), never as a gap against the throughput solvers. Throughput breaks ties among max-min optima at one thousandth of the floor. The comparison table has no column that mixes them.
- **Occupancy means use.** The MIP pays a release penalty on every beam variable (10⁻⁷ of the weighted demand spread over all beams), too small to move either objective, so an occupied beam in a reference solution carries traffic and the utilisation column compares like with like. Tests pin both refinements.
- **Beam occupancy and traffic are separate variables** (`b` and `a`) with separate constraints: a beam is occupied whether or not it is full; traffic needs an occupied beam and respects the per-beam share, the satellite capacity net of background, the feeder visibility, the laser edge capacities, the gateway capacity and flow conservation. One checker (`check_conservation`, mirrored in TypeScript) lists each violated constraint by name; every allocation passes it or the table says **violations**.
- **Every number reproduces from an export.** The browser writes the slot's problem, metadata (commit, fleet build time, constellation, assumption set, region, what-ifs, slot start) and its own allocations as one JSON (`__starthread.exportScenario()`, `npm run scenarios`). `alloc/compare.py` re-checks the embedded allocations with the independent checker, re-runs both heuristics, solves the reference under both objectives, and reports gap, Jain, utilisation (beam occupancy, satellite capacity with background, gateway capacity) and runtime. A browser objective that does not match the re-checked allocation is reported as not reproducing. The problem's SHA-256 fingerprint ties a result to its input.
- **Sensitivity is reported, never averaged.** `engine/network/sensitivity.ts` runs the same slot under every assumption set, with the region's background ring removed and with a wider ring where the pipeline built one, and judges the three what-ifs across sets: an intervention is robust when the sign of its effect is the same under every set, otherwise it is reported as a flip. `__starthread.sensitivity()` returns this for the current slot; the export script saves it beside each scenario.

## Consequences

- A greedy-versus-reference gap is now an optimality statement about the browser's own feasible set; a lower gap is not a claim about the real network.
- The max-min floor answers "how badly is the worst cell served" and is kept out of any ranking of solvers.
- Regional MIPs take seconds to minutes with SCIP; the compare command has a per-solve time limit and reports `feasible` rather than `optimal` when it binds. The browser never runs the reference.
- Wider-ring convergence depends on a `<region>-r2.json` build; the regions index flags which regions have one, and the sensitivity report says "as modeled" only when no wider build exists.
