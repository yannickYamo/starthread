# Reading the world map

Choose **Coverage → World allocation** for one simulation instant. Colour represents each region’s share of offered traffic allocated. Grey can mean missing gateway routes or constrained resources. It cannot establish an outage. Blank areas lack modeled demand or data. The map uses the current fleet snapshot and the model named beside its timestamp. Run again after moving the clock.

## Population

Local studies and the six detailed country datasets use GHSL. The broader map uses a separate proxy for consistent coverage. The two estimates can disagree, especially at coastlines and borders.

The proxy uses the bundled Natural Earth 5.1.1 administrative boundaries and population estimates (years vary from 2009 to 2020) and NASA Black Marble 2016 night lights. It covers 257 administrative features. Antarctica is excluded. It is unsuitable for estimating actual households or ordering service.

From the pipeline directory, run `python -m starthread_pipeline.world` with the Natural Earth country ZIP and Black Marble JPEG under the raw directory. The generator allocates each rounded population total across H3 R5 cells by area weighted by brightness, with a nonzero floor for dark land. It uses the project's small-island fallback. Bright industrial sites can attract too much population. Unlit settlements and areas with low electricity access can be underestimated. The country source years and totals are in `public/data/world/index.json`.

The R5 shards preserve country fragments. The R3 overview sums the same fragments by logical parent. Only one level contributes to a run. The global solver uses R3 centres and the shared beam, gateway and relay constraints. A coarse cell is a single demand location, so its coverage is an approximation. R2 and R1 displays sum allocated and requested traffic separately before dividing. The local solver uses finer cells and a limited neighbourhood. Neither is measured subscriber performance.

## Traffic and handovers

The default peak assumption is 1% of residents at 5 Mbps. Residential and enterprise profiles divide this baseline 80/20. The 15-minute samples follow solar longitude with peaks at 20:00 and 13:00. The two curves peak at different hours, so the combined profile peaks at about 85% of that figure near 19:45 solar time. They omit civil time zones, daylight saving and holidays. Country settings offer these profiles separately from the fixed scenarios. Window exports average demand and allocation over the samples.

Two illustrative air corridors carry 74 simulated aircraft at 80 Mbps each. Two ocean corridors carry 113 simulated ships at 15 Mbps each. Traffic moves along simplified paths. The world map includes mobile loads over water. Local studies include those loads where the track crosses a represented cell. No live tracking or subscriber data is used.

The ground view counts changes between consecutive assigned satellites and tracks seconds without one. Each slot’s satellite comes from the allocation solved for that slot, under the same rule as the ten-minute forecast. A slot with no qualifying allocated satellite is recorded as a gap, and the best geometric candidate stays on screen labelled as geometry. Where no local allocation is modeled, the history counts the geometric choice. Sampling gaps over three seconds and clock reversals restart this history. The latest twelve transitions are shown. A separate count covers the last hour (240 slots) of modeled demand slots and reports those with zero allocation. It keeps earlier samples across a slot with no demand sample, and only a time seek restarts it. Neither metric estimates a measured terminal outage. See [the handover rule](decisions/ADR-009-modeled-priority-rule.md).

### Why there is no global percentage

The R3 solve concentrates many users into one beam-limited location. This can constrain a region before satellite or gateway capacity runs out. Regrouping the map for display does not undo that limit. We withdrew the global headline and comparisons between density bands pending a resolution sensitivity study. Use the paired place forecast to change load at a fixed resolution.

Country runs start with home and office demand by local time and prioritize larger requests. To reproduce the capacity comparison choose **Model settings → Capacity ceiling (Puchol)**, nadir first and disable competition from neighbouring countries.
