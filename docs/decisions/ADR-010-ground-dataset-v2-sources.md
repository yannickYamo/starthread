# ADR-010: Ground dataset v2 is three source files kept apart, with a status vocabulary that never says "operational"

## Status

Accepted (2026-10-15), supersedes the single-source part of ADR-008.

## Context

From the 2026-10-15 source research: the only coordinate-precise, redistributable sources for Starlink and Amazon Leo ground sites are FCC filings (US Government work) and OpenStreetMap (ODbL); Starlink's own PoP table names a city per point of presence; GHSL gives a redistributable population raster for demand. ODbL's share-alike applies to a derived database that mixes OSM rows with others, so sources must stay separate files (OSMF collective-database guideline).

## Decision

- `public/data/ground.json`: OpenStreetMap sites (ADR-008), status `mapped`.
- `public/data/ground-fcc.json`: FCC IBFS earth-station filings for SpaceX and Kuiper Systems, one node per call sign or 0.5 km cluster, statuses `licensed`, `sta` (a granted temporary authority still in force), `filed`; never `built`. The bulk IBFS file stopped updating on 2026-07-16 when the FCC moved to ICFS, and the file says so.
- `pops.json` (an optional pipeline output, written by `pipeline/starthread_pipeline/pops.py`; not in the shipped bundle): Starlink's `pops.csv` PoP codes with the named airport's coordinates from OurAirports (public domain), kind `pop`, precision 25 km, status `listed`. A PoP is a terrestrial point of presence, never a feeder antenna.
- `public/data/regions/*.json`: GHSL GHS-POP 2025 (CC BY 4.0) aggregated to H3 resolution 5 per study region with a background ring; demand = population × take rate × committed rate, both factors in the header.
- The app loads the files separately and labels each node with its source; the model counts a site as a gateway only for the statuses the assumption set lists (`licensed`, `mapped`, `built`), never `filed`.
- `built` and `operational` require imagery evidence or an operator statement and are not emitted by any pipeline.

## Consequences

- US coverage is near-complete to July 2026 (177 SpaceX, 38 Kuiper sites); outside the US only OSM's 35 sites exist. The sheet says absence is not evidence.
- A browser-driven ICFS pull is the next source for post-July filings; Ofcom and other regulators give city-level nodes only.
- The pops.csv licence is unstated, so the derived table is an optional build and is not in the shipped bundle.

## Amendment (2026-10-15)

- `ground-fcc.json` now carries each site's filed frequency ranges and bands (IBFS `freq.dat`, linked through `anten.dat`): Ka 170 sites, E 119, Ku 5, V 2. Gateway capacity in the model uses the filed antenna count where the FCC gives one.
- `peering.json` (an optional pipeline output, written by `pipeline/starthread_pipeline/peering.py`; not in the shipped bundle): PeeringDB's public record for AS14593 (SpaceX Starlink), 61 facilities with coordinates and 78 exchanges with port counts and declared speeds, kept as its own file and attributed; used to explain points of presence, never as feeder capacity.

## Amendment (2026-10-27): regulators outside the United States

- `public/data/ground-regulators.json` (`ground_regulators.py`): Starlink gateways from four national registers with redistributable terms, each site kept with its regulator, reference, bands and precision. Brazil (ANATEL, CC BY 4.0, 41 sites), Australia (ACMA RRL, 40 sites with Ka or E-band assignments; the 2.2 GHz control stations are left out), Canada (ISED TAFL, Open Government Licence – Canada, 20 sites, antenna counts from the licence text), UK (Ofcom WTR, OGL v3, 7 sites named from Ofcom's gateway licence pages). Seven more sites a regulator documents in prose (Nigeria's NCC licences at Ibeju-Lekki and Ikire, Starlink's letter to Norway's Nkom for Åfjord, ComReg's Garrettstown, Arcep's Villenave-d'Ornon, Japan's Hitachinaka, Ofcom's Fawley licence) are placed at the town with a 10 km precision.
- Community-reported sites (Nairobi, Tromsø, Matola, Lobatse, Mexico) are not included: no source carries an open licence or a regulator record. They are leads, not data.
- A regulator site within 3 km of an OpenStreetMap-mapped site supersedes it (`supersedes`), so one gateway is counted once: 10 mapped sites in Australia, Brazil and Canada are replaced.
- Sites of one register within 1 km merge (an address often holds several licences or antenna records). A licensed site is not proof of an operating gateway; a few Brazilian and Australian sites may be rooftops or test sites.
