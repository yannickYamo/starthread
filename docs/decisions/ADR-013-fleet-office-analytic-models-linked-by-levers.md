# ADR-013: The Fleet Office is analytic models on the live elements, linked to the network only through levers

## Status

Accepted (2026-10-15).

## Context

ROADMAP M5 asks for a shell census with plane grouping at a common epoch, occupancy against the plan, replenishment and orbit raising over long horizons on synthetic states, and fleet interventions judged by whether they move a network outcome. Two temptations had to be refused: presenting a model's future as telemetry, and giving the Fleet Office its own notion of "service".

## Decision

- **Planes at a common epoch.** Each satellite's node is moved to the fleet's build time with its own J2 nodal rate (altitude, inclination, eccentricity), then nodes are grouped on the circle wherever the sorted values leave a gap wider than 0.4°. Only satellites within 25 km of the shell's median altitude are grouped; the rest are counted as raising, lowering or decaying. Where groups are wider than 2°, the pane says the count is a lower bound.
- **The plan is a data file with a confidence per row** (`public/data/fleet-plan.json`): Gen1 shells from FCC 21-48 as published; Gen2 plane configurations as inferred from the 2022 amendment and FCC 22-91, with the 2026 relocation (FCC DA 26-36) noted. Plan and observed shells are compared by inclination family (within 0.5°), because lowered shells keep their inclination and filings overlap.
- **Decay is an exponential thermosphere** (Vallado's table below 300 km; above it an isothermal atomic-oxygen profile at the exospheric temperature, H = kT∞/(m_O g)). Absolute lifetimes depend on the assumed ballistic coefficient; the altitude ratio does not, and it reproduces SpaceX's statement that moving from 550 to 480 km shortens ballistic decay by more than 80 % near solar minimum (T∞ ≈ 650 K), while giving 60-80 % at mean activity. A test pins both.
- **Replenishment is an expected-value cohort model**, monthly, from the fleet-ops assumption set (design life, random failures, satellites per launch, cadence, raising rate), each value with its provenance. Its output is labelled "synthetic, not a forecast" wherever drawn.
- **Fleet changes reach the network only as levers** on Mission Control's ladder: a launch batch (satellites evenly phased in the plane of the satellite highest over the place, at a chosen altitude) and the counterfactual shell altitude (M4). The Fleet Office's "Test a launch batch" button opens Mission with that lever; the answer, including "no, the gateways in reach bind", comes from the same engine.
- **Time is a snapshot request.** The orbital worker propagates the whole fleet at chosen instants (positions and Earth-fixed velocities), which serves Mission Control's window lever (several slots), the launch batch on later slots, and the crossing (a route sampled in time).

## Consequences

- Retirement and random failure cannot be told apart from one element set; the census counts them together as "raising, lowering or decaying", and the replenishment model treats them as separate assumptions.
- The 53° family mixes Gen1 and Gen2 planes within fractions of a degree; its plane count is a lower bound and is said to be.
- Launch day places the batch at its final altitude; the 73-day raise from 300 km is reported from the assumption set, not simulated slot by slot.
