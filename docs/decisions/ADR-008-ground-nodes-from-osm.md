# ADR-008: Ground-network nodes come from OpenStreetMap only, with provenance on every node

## Status

Accepted (2026-10-14).

## Context

Explore needs a ground-network layer: gateways, points of presence, TT&C, with a source, a verification date, a coordinate precision and an operational classification per node. Candidate sources: OpenStreetMap objects tagged `operator=SpaceX`/`Starlink` (ODbL); starlink.sx's `gateways.json` (a private compilation, not licensed for reuse); a Hugging Face "starlink-mission-control" file (no provenance); the Starlink geofeed (names the city of each IP prefix's users, which is not a point of presence); FCC IBFS earth-station filings (US only, public domain, not yet ingested).

## Decision

Ship only what we may redistribute and can describe honestly: OSM objects clustered within 3 km into sites, with the OSM ids, the newest edit timestamp, the cluster radius as precision, a dish count, and `status: "mapped"`. "Mapped" is never presented as operational. Sites with fewer than two dishes and no gateway wording are `unknown`. Points of presence and TT&C are absent in this release and the UI says so. Lines from a selected node to satellites above a 25° mask are labelled geometric line of sight, never a link.

## Consequences

- Coverage is incomplete (18 sites on 2026-10-14) and skewed to where mappers are; the sheet says that absence is not evidence.
- The FCC IBFS ingest is the next source, US-only, with its own provenance; it needs a licence note and a completeness flag.
- The 25° gateway mask is an assumption, labelled; Release B replaces it with the assumption-set format.
