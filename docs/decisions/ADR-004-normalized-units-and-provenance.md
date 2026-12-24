# ADR-004: Normalized capacity units, relative results, provenance labels on every rung

## Status

Accepted

## Date

2026-10-13

## Context

Which satellite serves a given terminal, beams per satellite, gateway capacity and laser capacity are not public. Puchol's 2022 model says parts of it "depend on non-public information, which SpaceX may never disclose". A dashboard of absolute Mbps for a real place would be attacked, rightly, as invented precision.

## Decision

Every claim sits on one rung of the ladder visible → eligible → feasible → allocated → delivered, and every rung carries a provenance label: observed/public, inferred, or scenario assumption. Capacity is in normalized units (1.0 = one beam-slot) unless a named assumption set is switched on, in which case its name and lowest-confidence parameter are on screen. Scenario results are relative to a baseline. "Delivered" is never computed, only compared against public measurements. Copy says "can serve you", never "serves you", and "slot", never "switch".

## Alternatives considered

- **Absolute Mbps with caveats**: more impressive on first glance; rejected because caveats do not survive screenshots.
- **No allocation at all (v1 plan)**: honest but shallow; rejected because the allocation engine is the engineering differentiator.

## Consequences

- Every number in the UI has a hover with its label and source.
- A recommendation is shown only when it holds across plausible assumption sets; otherwise the UI says the choice is sensitive and draws the fan.
