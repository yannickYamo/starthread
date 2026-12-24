# Validation data

The historical operator-derived CSV is not shipped. The scoring code and synthetic tests are. The `fetch` step below writes it into a directory you choose. Copy it into this directory before scoring.

`starlink-soldout-us-2025.csv`: the H3 resolution-5 areas Starlink's availability map listed as "Sold Out" in the United States, one row per area and archived version of the map's cell file (`starlink.com/public-files/availability-cells.pb`, 12 versions from 2025-01-15 to 2025-04-29, read from the Internet Archive's copies). Only the derived area ids are kept; the map's files are SpaceX's and carry no stated licence. The US list ends on 2025-04-29, when the waitlist gave way to a one-time demand surcharge: later versions are a change of policy, not of capacity, and are not negatives.

Rebuild: `python -m starthread_pipeline.soldout fetch OUT_DIR` (needs `geobuf`), then `python -m starthread_pipeline.soldout score RUN.csv` on a country run exported from Coverage (Export CSV).

Coverage exports keep the original seven columns and append `demand_model`, `samples` and `samples_with_capacity`. For multi-sample runs the traffic and beam columns are means. A hit means the area received more than 1e-9 Mbps in that sample. It says nothing about the intervals between samples. Score the same sampling window and area set across alternatives.

The scorer uses unmet demand fraction for population runs and negative capacity per person for capacity runs. Legacy exports are accepted only when fixed demand and proportional demand can be distinguished within the old rounding precision. Scores tied at the top-N cutoff receive fractional weight, so CSV row order cannot determine precision. Historical precision numbers using row-order tie breaking should be recomputed before comparison.
