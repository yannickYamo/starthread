# ADR-007: Struct-of-arrays binary artifact with f32 epoch offsets

## Status

Accepted (version 2)

## Date

2026-10-14

## Context

11,154 OMM records as JSON are ~5 MB; gzip brings them to ~1 MB, still too much for a phone-first budget. The browser needs eight numbers per satellite plus provenance.

## Decision

`fleet.bin` is little-endian struct-of-arrays: header (magic `STHR`, version, count, build time, reference JD), then per-satellite `noradId u32`, `epochMin f32` (minutes after the reference JD, ~8 ms precision), `no_kozai f32`, `ecco inclo nodeo argpo mo f32`, `bstar f32`, `source u8`, `rmsCm u16`, `status u8`, and `name u32`. Version 2 replaced the f64 epoch and an unused u16 of version 1. A Python `unpack` mirrors the JS reader for the round-trip test.

## Alternatives considered

- **Gzipped JSON**: 3-4× larger, parse cost on the main thread.
- **Quantized u16 angles**: smaller still, but rounds inclination to 0.005°, enough to perturb SGP4 noticeably over a day; rejected for now.

## Consequences

- 287 KB gzipped on 2026-10-14; the budget is 350 KB. B* quantization was considered and dropped (2026-10-14): it changes a propagation input for the draggiest satellites and would need an accuracy study across regimes for a 37 KB saving that no measurement asks for.
- The JS reader refuses other versions, so a format change is a coordinated pipeline + app change.
