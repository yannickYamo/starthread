# ADR-015: Quality tiers chosen from the machine and governed by measured frame times

## Status

Accepted (2026-10-15).

## Context

The app scales rendering quality so the app works on different machines. Two WebGL engines, eleven thousand satellites and a vector map can overwhelm a small laptop, an old phone or a busy GPU; a fixed quality either wastes a fast machine or stutters on a slow one.

## Decision

- Three tiers. High: pixel ratio up to 1.5, 3D buildings, the atmosphere. Medium: pixel ratio 1. Low: pixel ratio 0.75, no buildings, no atmosphere. Both engines apply the tier; maps created later start at the tier in force.
- The starting tier comes from the machine's own report: a software renderer (SwiftShader, llvmpipe) or two cores or 2 GB start low; four cores or 4 GB start medium; otherwise high. A browser that reports nothing is not punished.
- A governor samples every frame on one page-wide clock, whichever engine draws. In 2 s windows it takes the 90th-percentile frame time (frames over 250 ms count as 250; gaps over 1 s are a hidden tab). Two windows over 40 ms step down; five under 20 ms step up; a change starts a 6 s cooldown.
- `&quality=low|medium|high` pins a tier for testing; the provenance line shows "rendering <tier> (auto|pinned)", and `__starthread.quality` gives the tier and the last p90.

## Consequences

- Tested as a pure class (`tests/quality.test.ts`): the starting rules, step down after two slow windows but not one, the cooldown, step up only after a sustained fast run, every-frame-slow machines still step down, hidden tabs ignored, pins obeyed.
- On one workstation under heavy contention from other processes on the shared GPU, pinned low drew frames about 35 % faster than pinned high; absolute numbers here are not representative and the physical-device measurement remains open (ADR-002).
- The orbital canvas always fills the window; only its drawing buffer follows the tier.
