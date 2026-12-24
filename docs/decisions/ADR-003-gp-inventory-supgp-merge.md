# ADR-003: CelesTrak GP as inventory, SupGP merged by catalogue id, fetched once per 2 h by cron

## Status

Accepted

## Date

2026-10-13 (merge rule confirmed with live data 2026-10-14)

## Context

CelesTrak updates every 2 hours and, since 2026-03-26, enforces one successful download per update for the Starlink group (a second request returns HTTP 403); more than 50 errors in 2 hours gets an IP firewalled. SupGP is fitted forward from SpaceX's public ephemerides with 0.15-0.20 km RMS; GP is fitted to past observations. New satellites have 6-digit (and temporary 9-digit analyst) catalogue numbers, so the TLE format cannot carry them; OMM JSON can. Space-Track needs a login and SpaceX's raw ephemerides send no CORS header.

## Decision

A GitHub Actions job fetches GP then SupGP once each, stops on any non-200 and keeps the previous artifact. GP is the inventory; for each id the SupGP record is used when its epoch is newer or equal, with `source` recorded per satellite. The merge counts (GP-only, SupGP-only, overlap, merged) are published in the manifest on every run. The browser never contacts CelesTrak.

## Alternatives considered

- **SupGP only**: on 2026-10-14 it was actually a superset of GP (11,154 vs 11,100), but the inventory must not depend on the fitted set's coverage on any given day.
- **Browser-side fetch**: CORS allows it, but thousands of visitors would each count as a CelesTrak client and hit the per-update rule; rejected outright.
- **SpaceX raw ephemerides**: better still (72 h at 60 s steps with covariance), but no CORS, 11,000 files; a possible Cloudflare Worker later.

## Consequences

- Element age is always shown; the "live" badge degrades after 4 h; a monitor job opens an issue when the artifact is stale.
- Analyst ids above 339,999 are stored as u32; python-sgp4 needs a placeholder satnum for them (metadata only).
