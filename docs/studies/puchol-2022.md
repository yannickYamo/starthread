# Study: Puchol, "Modeling Starlink capacity" (2022), against Starthread's model

Source: Mike Puchol, "Modeling Starlink capacity", Medium, 2 October 2022 (the release of starlink.sx v2.0). Read in full on 2026-10-16; our assumption set `gen1-puchol-2022` had been transcribed from a reproduction because the original blocked fetchers.

The author forbids citing the article or its results in filings with any regulator. We use it only as a learning reference and a modeling baseline, and the UI never presents its numbers as Starlink's.

## What the article models

One snapshot, downlink only, one country at a time:

- **Cells.** H3 resolution 5 (252 km² on average). About 10,000 cells fall in one satellite's field of regard; about 8,000 remain after GSO protection.
- **Satellite.** 48 Ku downlink beams (3 arrays × 8 beams × 2 polarisations). A beam is one 250 MHz channel, at most 700 Mbps to a cell.
- **Feeder.** Two Ka antennas per satellite carry about 20 Gbps when a gateway is in view. That is why a fully used beam averages 417 Mbps (20 Gbps / 48).
- **Gateway.** A gateway site has 9 antennas: 8 active and 1 spare. Two antennas serve one satellite, so a site "can fully serve four satellites". Some regions have only half the Ka spectrum because other licensees have priority there; those gateways run at half capacity.
- **Lasers.** A satellite without a gateway in view relays over its lasers and gets 10 % of normal capacity.
- **GSO protection.** No emission within ±10° of the geostationary arc. This was ±16° before the regulator reduced it.
- **Not modeled.** Nco = 1 (one co-frequency beam per cell, so at most 8 beams on one cell). Sharing with neighbouring countries. In-orbit spares. (Ours now models the neighbours, ADR-016 §11.)

The settings are the levers:

- **TDM share.** 100/50/25/10 %: one beam's time is split across cells.
- **Beam spread.** 1 to 30 cells: off nadir the beam's footprint stretches into an ellipse covering more cells.
- **Beams per cell.** 1 to 8.
- **Priority.** Nadir first, or maximum slant first. Slant makes beam spread matter.
- **Population range.** Which cells are candidates, using Kontur population per H3 cell (ours: GHSL GHS-POP 2025 at 1 km, aggregated to H3).
- **Committed rate per terminal.** 5 Mbps; terminals served = capacity used ÷ committed rate.

## The article's United States results (2022 Gen1, about 2,000 satellites)

| Settings                              | Cells covered | Mean per cell | Terminals at 5 Mbps |
| ------------------------------------- | ------------- | ------------- | ------------------- |
| 1 beam per cell, 100 % TDM, nadir     | 16 %          | ~380 Mbps     | ~450 k              |
| 2 beams, 25 % TDM                     | 35 %          | ~180 Mbps     | ~460 k              |
| 10 % TDM                              | 71 %          | 87 Mbps       | same                |
| Spread 5 cells, 100 % TDM             | 41 %          | ~153 Mbps     | ~460 k              |
| Spread 10                             | 52 %          | ~113 Mbps     |                     |
| Spread unlimited                      | 62 %          | 85 Mbps       | ~388 k              |
| 50 % TDM + spread 5, nadir            | 67 %          | 88 Mbps       | ~430 k              |
| Same, maximum slant                   | 74 %          | 75 Mbps       | ~412 k              |
| Max slant, 6 beams per cell, 25 % TDM | 87 %          | 71 Mbps       | ~450 k              |
| Same, cells of 10 to 49,000 people    | (same served) | 84 Mbps       | same                |

He observes that the uncovered South and Midwest match Starlink's 2022 "expanding in 2023" map, and attributes this to half-spectrum gateways rather than satellite density: the result does not change with the time of day.

## Comparison with Starthread

| Mechanism              | Article                                 | Starthread now                                                                             | Action                                                                           |
| ---------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| Cells                  | H3 res 5, a whole country               | H3 res 5, a 150 km study region plus a background ring (5 regions)                         | Built (M8): country runs in Mission Control, in a worker                         |
| Time                   | One snapshot, static                    | Live fleet, recomputed every 15 s slot                                                     | Keep: our advantage                                                              |
| Beams, beam ceiling    | 48 × 700 Mbps                           | Same                                                                                       | None                                                                             |
| **Gateway capacity**   | ~10 Gbps per antenna, ~80 Gbps per site | **2.5 Gbps per antenna (20 Gbps per site): we misread "20 Gbps" as per site**              | **Corrected to 10 Gbps in both sets (2026-10-16); findings re-run below**        |
| Half-spectrum gateways | Applied where regulators publish it     | Not modeled                                                                                | Built (M8): share from each site's filed Ka uplink; "no 27.5–28.35 GHz" what-if  |
| Lasers                 | 10 % of capacity, no topology           | Explicit topology: four nearest within 2,600 km, mutual links, 2 hops, capped links        | Keep ours; the gen1 set's 2 Gbps link cap reproduces his 10 %                    |
| GSO protection         | ±10° exclusion                          | Not modeled; eligibility is the elevation mask only                                        | Built (M8): a link needs ±10° from the arc, seen from the cell                   |
| TDM                    | Share 100/50/25/10 %                    | `tdm` = k cells per beam at 1/k each                                                       | Built (M8): per-link share; 100/50/25/10 % in Mission                            |
| Beam spread            | 1 to 30 cells from the steering angle   | Not modeled                                                                                | Built (M8): footprint from range, elevation and steering; spread up to the lever |
| Beams per cell         | Cap 1 to 8                              | No cap                                                                                     | Built (M8): beams-per-cell constraint, 1 to 8 or uncapped                        |
| Priority               | Nadir or maximum slant                  | Demand-weighted greedy and a demand-aware heuristic, checked against an OR-Tools reference | Built (M8): link-ordered greedy, nadir or maximum slant first                    |
| Demand                 | Population only selects candidate cells | demand = population × 1 % take rate × 5 Mbps                                               | Built (M8): both models; population range filters candidates                     |
| Output                 | Covered %, mean per cell, terminals     | Ladder (visible → allocated), served %, Jain fairness, bottleneck diagnosis                | Built (M8): coverage, mean per covered cell, terminals, beams, capacity used     |
| Export                 | CSV per cell                            | Scenario JSON with both allocations                                                        | Built (M8): per-cell CSV from a country run                                      |

## What a population-based simulation needs

1. **Correct the inputs (done for gateways).** Re-run the M3 to M5 findings that depend on gateway capacity.
2. **Physics in eligibility.** The GSO arc, and beam spread from the steering angle.
3. **His levers in Mission Control.** TDM share, spread, beams per cell, priority, population range, committed rate, each labelled as assumed.
4. **Country runs.** H3 res 5 for a whole country in a worker, with progress and cancel. GHSL population per res-5 cell is in the demand pipeline (planned with Kontur; built with GHSL). The US has about 37,000 cells.
5. **A regression test.** His settings on a 2022 Gen1 fleet should land near his table. Run on 2026-10-27 (`scripts/puchol-2022.mjs`, EVIDENCE): CelesTrak element files archived by the Internet Archive on 10 August and 6 December 2022 bound his fleet, propagated to his date; his gateway list is still unknown, so the FCC sites filed by then stand in. Without them, the test can only check the direction of each lever, not his numbers.

Some things neither model can know: which cells SpaceX serves, the real beam scheduler, delivered speeds. Puchol says so too: the simulation "does not represent" Starlink's actual capability. The ladder's "delivered" rung stays not claimed.

## Built (M8, 2026-10-16)

Every mechanism above is now in Starthread (ADR-016), with two additions the comparison surfaced: a satellite's own feeder capacity (his 20 Gbps), and his equal split of that feeder over the beams in the capacity model. His United States settings run on today's fleet in Mission Control, 12 to 35 s each; the table and its readings are in EVIDENCE (2026-10-16, M8). Every lever moves the result the way he reports. The numbers are not a reproduction of his: today about 1,040 satellites are in view of the US, against a total fleet of about 2,000 in 2022. A UK run under his 87 % settings is solved exactly by the reference: the greedy is 5.7 % below the optimum, nadir first 4.8 %, maximum slant first 13.8 %.

Since then: the neighbours compete (ADR-016 §11), empty land is never a candidate (§12), and the fleet can be halved or doubled (§13).

Still not modeled: Nco = 1 (he does not model it either), the 10 % service he gave satellites with no gateway at any distance (ours relay at most two laser hops), and the in-orbit spares.
