# How StarThread estimates capacity

A satellite passing overhead answers a geometry question. Connecting a user also requires a radio link, a route to the ground and an allocation of finite resources. Only the operator or an instrumented terminal can verify delivery. This document describes the implemented model.

## From orbit to allocation

```mermaid
flowchart LR
  Fleet[Public elements] --> S[SGP4 at simulation time]
  S --> Links[Eligible radio links]
  Place[Selected point] --> Links
  Ground[H3 population] --> Demand[Requested traffic]
  Ground --> Links
  Links --> Solve[Allocate beams and traffic]
  Demand --> Solve
  Gateways[Gateway and laser graph] --> Solve
  Solve --> Map[Traffic met per cell]
  Solve --> Rank[Local candidate preference]
  Links --> Rank
```

1. **Time and coordinates.** The [orbital worker](../src/engine/orbital/worker.ts) propagates elements with satellite.js. TEME positions rotate into an Earth-fixed frame using Greenwich mean sidereal time. Velocity includes Earth rotation. Ground sites use WGS84 geodetic coordinates. Positions are in kilometres and velocities in km/s. The renderer interpolates motion between updates. Zoom and visual symbol sizes never set a link budget.
2. **Visibility and eligibility.** The horizon count includes objects above 0°. The default candidate threshold is 25°. A candidate downlink must also pass the configured geostationary arc exclusion and, when active, the link budget. A country cell is eligible if at least one candidate link reaches its centre. No gateway has been promised at this stage. See [geometry](../src/engine/network/geometry.ts), [rules](../src/engine/network/rules.ts) and [rain assumptions](decisions/ADR-017-link-budget-and-rain.md).
3. **Feasibility.** A downlink needs a direct feeder path or a permitted path through relays to a counted gateway. The graph approximates laser links by proximity. Each satellite links to its four nearest within range. Links are mutual, so a satellite can carry more than four. Range, hop limit, edge capacity, gateway status, spectrum and dish counts constrain the result. Missing gateways and unobserved laser topology can change it substantially.
4. **Allocation.** The [country solver](../src/engine/network/country.ts) builds a sparse list of candidate links. In the default country case, cells with larger requests go first. The [greedy allocator](../src/engine/network/greedy.ts) prefers a satellite with more remaining capacity, then a route with fewer hops and the widest remaining bottleneck at that depth. It commits traffic without reclaiming it later in the solve. Alternative rankings start near nadir or favour longer slant paths.
5. **Delivery.** The app reports assigned traffic under these assumptions. It has no terminal telemetry, operator beam schedule, subscriber list or guarantee of end-to-end throughput.

## Geography and demand

| View    | Unit of analysis                             | Interpretation                                                                                   |
| ------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Point   | Exact latitude and longitude                 | Elevation, range and a modeled candidate                                                         |
| Local   | H3 resolution 5 and a surrounding study area | Demand and allocation shared by the area. The point probe is separate.                           |
| Country | Populated R5 cells matching the filters      | Domestic totals. Optional nearby foreign cells compete but stay out of the domestic denominator. |
| World   | R3 allocation with R2 and R1 display groups  | Coarse snapshot using a population proxy. Changing display scale regroups the existing flows.    |

H3 provides geographic identifiers. A cell is independent of a steerable beam. Finer town boundaries show population only. For coastal and border cells, see the [geography and provenance guide](WORLD.md).

In the country population scenario, peak load in Mbps is population × assumed terminals per resident × Mbps per terminal. The default is 0.01 × 5 per resident. The time profile splits the peak 80/20 between homes and offices and applies two local solar-time curves sampled every 15 minutes. The home curve peaks at 20:00 and the office curve at 13:00, so the combined profile peaks at about 85% of that figure near 19:45 solar time. For example, 12,000 residents imply 120 modeled terminals and a 600 Mbps baseline before time weighting. The [profile](../src/engine/profile.ts) is illustrative. The global model also includes synthetic maritime and aviation corridors.

The **Capacity ceiling (Puchol)** option asks how much traffic the selected areas could carry under beam constraints. It assigns a synthetic request based on beam rate and beam count. The **population** options estimate traffic wanted. A capacity equivalent at 5 Mbps is an arithmetic conversion, never an observed subscriber count.

## Reading the output

For each area let D be requested traffic and S be the sum of allocations across its satellite links. The [conservation checker](../src/engine/network/model.ts) checks the allocation against demand, link and network constraints. In particular, 0 ≤ S ≤ D. A cell can receive traffic from several satellites.

| Metric                   | Calculation                                                                    | Common misreading                                                          |
| ------------------------ | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------- |
| Demand met               | Sum of S divided by sum of D                                                   | Averaging cell percentages gives small and large requests the same weight. |
| Areas with capacity      | Count with S above 0.000000001 Mbps divided by candidate count                 | A tiny allocation counts. Full demand satisfaction is a separate test.     |
| Residents in those areas | Sum of population in cells with any allocation                                 | This counts residents, including people with no terminal.                  |
| Gaps                     | Slots without an assigned satellite or sampled demand slots without allocation | Neither is a measured outage.                                              |
| 90-minute availability   | Number of positive samples out of seven at 15-minute spacing                   | Events between samples are unknown.                                        |

A country snapshot solves one instant. The 90-minute run reports mean rates and divides summed allocations by summed demand. The map then shows the fraction of samples with some capacity. In the CSV, `samples_with_capacity` is the numerator. For capacity-only runs, `demand_mbps` is the synthetic beam request. Keep the timestamp, selected country, assumptions, data revision and settings with any export.

The local candidate is reconsidered at 15-second UTC boundaries. The live **Handovers & gaps** history and the ten-minute forecast apply one [assignment rule](../src/engine/network/assignment.ts). The slot’s satellite is the cell’s leading allocated satellite that has a route and stays above the mask through the slot. The previous slot’s satellite is kept while it carries at least 90% as much. A slot with no qualifying satellite is an allocation gap. The live view takes each slot’s satellite from the allocation solved for that same slot. While that solve is running, the previous slot’s answer stays on screen. During an allocation gap the best geometric candidate stays on screen, labelled as geometry, and the history records a gap. Where no local allocation is modeled (no population cell, no demand or no route to the ground), geometry chooses and the history counts that choice. See the [current rule and its history](decisions/ADR-009-modeled-priority-rule.md).

## Comparison with the 2022 article

Scope here is Mike Puchol’s [October 2022 description](https://mikepuchol.com/modeling-starlink-capacity-843b2387f501) of starlink.sx v2.0. Later versions of that service have not been benchmarked.

| Question                           | Puchol’s published experiment                                                     | StarThread                                                                                   |
| ---------------------------------- | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| How much can one country carry?    | Vary beam count, time sharing, spread, priority and population filters.           | Retain those controls and compare an explicit traffic request with the capacity scenario.    |
| Who competes at the border?        | One country per run. The article warns this can be optimistic.                    | Toggle nearby foreign demand, then report domestic results separately.                       |
| How does a relay reach the ground? | The described simulator discounts capacity for satellites served via laser links. | Search a finite graph and charge traffic to each traversed edge and gateway.                 |
| What changes over time?            | Country snapshots and scenario comparisons.                                       | Add sampled country windows, solar-time demand curves and a separate local handover history. |

**Broader experiments are the demonstrated improvement.** The [historical reconstruction](studies/puchol-2022.md) used two archived fleets bracketing the article and an approximation to its gateway list. The [October 27 evidence](EVIDENCE.md) records unresolved differences in beam spread and slant results. Our later US validation also lost to a population-only baseline. No matched independent test has established better prediction than Puchol.

## Verification and limits

Run `npm run replay:france` to reproduce the [case study](evidence/france-2026-12-23.json). Its [implementation](../scripts/france.ts) holds time, fleet, domestic demand and assumptions fixed, adds the supplied neighbouring cells, and checks area and traffic totals. The chosen time is a reproducible example within the original displayed second. The fleet fingerprint only identifies the orbital binary. Preserve the repository revision for all other inputs.

The [Python reference](../pipeline/starthread_pipeline/alloc/reference.py) uses a layered graph to enforce the hop limit. It can bound or prove optimality on suitable problems. Compare the same objective and inspect the solver status. A feasible solution, a proven optimum and an accurate prediction are three different claims. The France study uses a greedy solve and makes no optimality claim.

## What the place forecast counts

The [forecast worker](../src/engine/network/forecast.ts) starts at the next 15-second UTC boundary and solves 40 slots. It propagates the full fleet with SGP4 and updates traffic at quarter-hour boundaries. The second solve triples only the selected R5 cell’s offered Mbps and recomputes demand-dependent priorities. It reuses the first solve’s geometry and network limits. This is a load sensitivity experiment. Increasing population, adoption and per-terminal usage could each increase load.

The scheduler remembers the last selected fleet index separately for each load case. It remaps the index into the new slot’s link table. When the home cell reaches its normal turn, its first beam can stay with that satellite if both the point and cell have a link, the satellite is stable and the beam and residual route can carry the ordinary winner’s requested first-beam amount. When the beam cannot stay, the scheduler prefers the stable satellite that stays above the mask longest, with ties going to the highest elevation. That satellite must carry as much as the ordinary winner on a route with that much room. Otherwise the ordinary winner takes the beam. No capacity is held back from higher-priority cells. New forecast windows start without a prior assignment.

Stability and the order of substitutes come from one [estimate](../src/engine/network/stay.ts). For every satellite above the mask it counts the whole 15-second slots the satellite stays there, capped at 40. It propagates two-body motion from the tick’s Earth-fixed position and velocity. A satellite is stable when it stays at least one more slot. The forecast and the live view both use the estimate, at a what-if mask too. Tests in `tests/stay.test.ts` compare it with a closed-form circular pass and with SGP4 on the shipped fleet.

For each scenario the model considers satellites carrying area traffic that also have a point downlink and a feasible route. The satellite must be stable at the scenario mask. Routing is evaluated at the start of each slot. An incumbent retains its place within 10% of the highest stable allocation. A switch requires two consecutive assigned slots with different satellite IDs. Gaps are consecutive unassigned slots times 15 seconds. The traffic fraction divides summed area allocations by summed requests across the window. The point probe and area allocation are separate.

The live view applies the same rule to the allocation solved for each slot. When no allocation qualifies it keeps the best geometric candidate on screen, labelled as geometry. That candidate never fills a gap in the forecast or in the live history. Tests in `tests/live-forecast.test.ts` step the live loop and the forecast over the same ten minutes and require identical satellites per slot, handover counts and gap time for a sparse rural cell and a dense one. Neither the forecast nor the animation observes operator handovers. Solver ordering and ties can change the assignment. The comparison only isolates the response to changing one demand input in this model.

## France reporting boundary

The FRA dataset includes overseas areas. We group selected demand cell centres after solving. Centres outside 41–52° N and 6° W–10° E are overseas. Within this box, centres south of 43.1° N and east of 8° E represent Corsica. This partition is specific to the bundled FRA cells. It is an approximation for reporting and leaves the routing graph intact.
