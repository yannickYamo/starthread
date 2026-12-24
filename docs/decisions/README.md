# Architecture decision records

One file per decision, numbered, never deleted. Status moves Proposed → Accepted → Superseded by ADR-NNN. The implemented model is described in [MODEL.md](../MODEL.md). An ADR here is the short, stable record of one choice and the alternatives it beat.

| ADR                                                             | Decision                                                                                         | Status                                         |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ---------------------------------------------- |
| [001](ADR-001-static-site-on-github-pages.md)                   | Fully static site on GitHub Pages, no server, no metered map provider                            | Accepted                                       |
| [002](ADR-002-hybrid-threejs-maplibre.md)                       | Three.js painted globe cross-fading into MapLibre GL JS for the ground                           | Accepted, Phase 0 go/no-go pending             |
| [003](ADR-003-gp-inventory-supgp-merge.md)                      | CelesTrak GP as inventory, SupGP merged by catalogue id, once per 2 h by cron                    | Accepted                                       |
| [004](ADR-004-normalized-units-and-provenance.md)               | Normalized capacity units, relative results, provenance labels on every rung                     | Accepted                                       |
| [005](ADR-005-allocation-formulation-and-solvers.md)            | One network-flow formulation; greedy and demand-aware in the browser, OR-Tools reference offline | Accepted                                       |
| [006](ADR-006-satellite-js-shim.md)                             | Alias satellite.js to a shim that excludes its WASM runtime                                      | Accepted                                       |
| [007](ADR-007-fleet-bin-format.md)                              | Struct-of-arrays binary artifact with f32 epoch offsets                                          | Accepted                                       |
| [008](ADR-008-ground-nodes-from-osm.md)                         | Ground-network nodes from OpenStreetMap with provenance on every node                            | Accepted, single-source part superseded by 010 |
| [009](ADR-009-modeled-priority-rule.md)                         | The highlighted satellite is a modeled preference under a published rule, never an assignment    | Accepted                                       |
| [010](ADR-010-ground-dataset-v2-sources.md)                     | Ground dataset v2: FCC, OSM and PoP files kept apart; no status ever says "operational"          | Accepted                                       |
| [011](ADR-011-validation-by-export-and-matched-objectives.md)   | Allocation validated by re-solving an export, one objective per column, sensitivity across sets  | Accepted                                       |
| [012](ADR-012-mission-control-scenarios-as-input-rewrites.md)   | Mission Control scenarios rewrite the ladder's input, run in a worker, pinned to one slot        | Accepted                                       |
| [013](ADR-013-fleet-office-analytic-models-linked-by-levers.md) | Fleet Office: analytic models on the live elements, linked to the network only through levers    | Accepted                                       |
| [014](ADR-014-detail-map-under-the-orbital-scene.md)            | Zoom detail from the vector map drawn under the orbital scene                                    | Accepted                                       |
| [015](ADR-015-performance-scaling.md)                           | Quality tiers from the machine, governed by measured frame times                                 | Accepted                                       |
| [016](ADR-016-link-formulation-and-puchol-mechanisms.md)        | A link formulation with per-link beam sharing, and Puchol's mechanisms on top of it              | Accepted                                       |
| [017](ADR-017-link-budget-and-rain.md)                          | Each link's beam rate from a Ku link budget, with rain by place                                  | Accepted                                       |
| [018](ADR-018-local-forecast.md)                                | Compare local load with the same sky in a paired ten-minute forecast                             | Accepted                                       |
