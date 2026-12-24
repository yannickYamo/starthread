# ADR-005: One network-flow formulation; greedy and demand-aware in the browser, OR-Tools reference offline

## Status

Accepted (toy instances proven 2026-10-14; hop limit in the reference still open)

## Date

2026-10-13

## Context

The engine must be mathematically consistent (beam occupancy and beam capacity are different resources; gateway capacity constrains all traffic sharing the gateway; flow is conserved at relay satellites), fast enough for a phone, and verifiable against an optimum.

## Decision

A single formulation: variables for cell→satellite traffic and beam assignment, satellite→gateway flow and laser edge flow; objective maximize weighted served demand; constraints for demand, beam occupancy, beam capacity with background load, flow conservation, feeder visibility, gateway capacity and laser capacity. Three solvers share it: greedy (baseline), demand-aware local search (browser default), OR-Tools MIP (offline reference, results committed with seeds). Fairness is reported, not optimized, in the primary comparison; a weighted max-min reference is computed separately. Property tests check conservation on every run.

## Alternatives considered

- **Reproduce SpaceX's scheduler**: impossible from public data.
- **In-browser MIP (HiGHS WASM)**: possible later; rejected for now to keep the critical path small and runs cancellable.
- **Different objectives per solver**: rejected because an optimality gap is meaningless across objectives.

## Consequences

- The MIP currently models paths implicitly (no hop limit); a path-based or layered-graph form is required before Release B.
- Background load per satellite and a convergence test across region radii are mandatory for any published local what-if.
