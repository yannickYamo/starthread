# ADR-001: Fully static site on GitHub Pages, no server, no metered map provider

## Status

Accepted

## Date

2026-10-13

## Context

The product must survive a front-page traffic spike at zero cost, be forkable with one click, and never repeat the failure that ended the only prior "satellite over my house" product: James Darpinian's Street View feature was switched off because Google embedding reached "thousands of dollars per day". GitHub Pages serves 1 GB sites with a 100 GB/month soft bandwidth limit; a full visit transfers 1-3 MB.

## Decision

The app is a static bundle on GitHub Pages. A GitHub Actions cron builds the fleet artifact and deploys the bundle. Every third-party endpoint the browser touches (Photon, OpenFreeMap, AWS Terrarium) is keyless and sends CORS headers. No Google Maps, Mapbox or Cesium ion anywhere on the critical path.

## Alternatives considered

- **Vercel / Netlify**: cron included, but non-commercial terms and smaller bandwidth; no advantage for a static site.
- **Own server (proxy, geocoder, tiles)**: removes rate-limit worries but adds cost, ops and a single point of failure; kept as a documented later step (Cloudflare Worker for SpaceX ephemerides, self-hosted Photon, PMTiles on R2).
- **Metered providers for imagery**: best "real" doorstep, but per-view cost and terms that forbid restyling; rejected because the art direction and the cost model are the same decision.

## Consequences

- `SharedArrayBuffer` is unavailable (Pages cannot set COOP/COEP); the worker uses transferable buffers.
- A Cloudflare Pages mirror is prepared before launch in case the soft limit is exceeded.
- The scheduled workflow commits on every run to avoid GitHub's 60-day auto-disable.
