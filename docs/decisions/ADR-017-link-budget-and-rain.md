# ADR-017: Each link's beam rate from a Ku link budget, with rain by place

## Status

Accepted (2026-10-27). Amends ADR-016 (the formulation gains a per-link rate).

## Context

Every beam carried its ceiling (700 Mbps) whatever the geometry or the weather. A twin should derive the rate from what decides the modulation: the satellite's power at the ground, the path, the terminal and the rain. The parameters come from filings and measurements, with the remaining ones assumed and labelled (research note of 2026-10-27, kept out of the repository):

| Parameter                           | Value                                                | Provenance                                                   |
| ----------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------ |
| Ku power-flux density at the ground | −122 dBW/m²/MHz, held constant from nadir to slant   | filed (FCC 2016, Attachment A)                               |
| Beam EIRP ceiling                   | 36.7 dBW                                             | published estimate (del Portillo 2019, as quoted)            |
| Channel                             | 240 MHz occupied, OFDM, 228.9 Msym/s net             | measured (Humphreys et al. 2023)                             |
| Terminal G/T at boresight           | 9.5 dB/K (33.2 dBi, 250 K)                           | gain filed, noise temperature assumed                        |
| Terminal scan loss                  | 10 · 0.7 · log10(sin el), fits 33.2 → 30.6 dBi       | fit to filed end points                                      |
| Gas and cloud                       | 0.24 dB at zenith, scaled by 1/sin el                | ITU-R, computed                                              |
| Coding                              | DVB-S2X ladder, 13 steps, 1 dB implementation margin | standard (EN 302 307-1/-2); Starlink's own set is not public |
| Rain                                | ITU-R P.618 at 11.7 GHz, circular polarisation       | standard, computed with ITU-Rpy (MIT)                        |

## Decision

1. **A per-link rate factor.** A link carries at most `beamCap · rate / share` (ADR-016 §2 with `rate` in (0, 1]). Beam occupancy is unchanged: a link still takes 1/share of a beam whatever it carries. TypeScript and Python mirror it (`linkRate`, `rate`), the checker tests it, and scenario files carry `rateRows`.
2. **The factor** is the budget's beam rate over the clear-sky zenith rate at 550 km (704 Mbps, which is Puchol's 700). Range costs little because the flux is held constant; elevation costs through scan loss and the longer air path (about 450 Mbps at 25° in clear sky). In the capacity model, where a beam already runs at the feeder split (417 Mbps), the factor applies to the ceiling and is capped by the split: `min(1, factor · 700 / 417)`.
3. **Rain by place, as a setting.** "Weather" is clear sky (default), heavy rain (each place's attenuation exceeded for 0.1 % of the year, about 9 hours) or a storm (0.01 %, about 53 minutes). The pipeline computes P.618 on a 1° grid from 70° S to 80° N for four elevations; the browser interpolates in elevation. A rainy run is each place's own bad hours, not one storm over the whole country, and the copy says "in heavy rain", never a date. A link that does not close (a storm at a low elevation) is dropped.
4. **On in the 2026 set, off in Puchol's.** His table gives every beam the same rate, so the Puchol 2022 set keeps it off to stay comparable.
5. **The regional ladder** uses the same factor in clear sky.

## Consequences

- On today's US slot, clear sky changes nothing in the capacity model (the feeders bind before the beams at every elevation above 25°) and costs the population model 1.8 % of its capacity. A storm costs 25 % in the capacity model and 47 % in the population model (EVIDENCE 2026-10-27).
- The feeder link (Ka) is not budgeted: its clear-sky Es/N0 is 34–40 dB, far above the top code, and rain only bites at 28.5 GHz in the tropics. Its rain fade is a known limitation.
- Gen2 beams may be faster (estimates of 1.3 Gbps); the budget is calibrated on the Gen1 filing, so the 2026 set's 700 Mbps ceiling stays as the reference.
- Rain is a percentile, not weather: no time correlation and no spatial extent of a storm.
