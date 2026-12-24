# ADR-006: Alias satellite.js to a shim that excludes its WASM runtime

## Status

Accepted

## Date

2026-10-14

## Context

satellite.js 7.1.0 is ESM-only and its package barrel re-exports a WASM `BulkPropagator` whose pthreads runtime imports `node:module` and `node:worker_threads`. Vite 8 pulled those into the browser bundle and failed on a top-level await in an IIFE worker. The package `exports` map blocks deep imports, and `sgp4init` is not exported.

## Decision

`vite.config.ts` aliases `satellite.js` to `src/engine/orbital/satellite-shim.ts`, which re-exports only the pure-JS API (`json2satrec`, `propagate`, `sgp4`, `gstime`, transforms) through relative paths into `node_modules`, which bypass the exports map. Satrecs are initialised by rebuilding a minimal OMM record and calling `json2satrec`. Workers use `format: 'es'`.

## Alternatives considered

- **Use the WASM BulkPropagator**: potentially faster, but multi-thread needs SharedArrayBuffer (COOP/COEP, unavailable on Pages) and the measured JS cost (about 4 ms per 1 Hz pass for 11k satellites) does not justify it.
- **Vendor the SGP4 source**: avoids the alias trick but forks a maintained library.

## Consequences

- The shim must be revisited on every satellite.js upgrade (relative paths are version-sensitive). A vitest case loads the shim and propagates the reference fixture, so a broken path fails CI.
