# Working in this repository

Read `docs/MODEL.md` (what and why), `docs/ART_DIRECTION.md` (how it looks), `docs/decisions/` (what was decided) and `docs/EVIDENCE.md` (what was measured) before changing anything.

Conventions that are not obvious from the code:

- The browser never calls CelesTrak. Only `pipeline/starthread_pipeline/fetch_gp.py` does, once per endpoint per run, and it never retries.
- `satellite.js` resolves to `src/engine/orbital/satellite-shim.ts` (ADR-006). Import from `satellite.js`, not from the shim.
- Positions in the worker and the scene are ECEF kilometres; the scene scales by `KM_TO_UNIT`. Velocities are Earth-fixed (the ω×r term is already removed).
- `fleet.bin` layout lives in `pipeline/starthread_pipeline/pack.py` and `src/engine/fleet/format.ts`; change both and bump the version.
- Capacity numbers are normalized units unless an assumption set is explicitly on. Never print Mbps for a real place.
- Copy lives in `src/ui/copy.ts` once it exists; field-guide voice, no exclamation marks, "slot" not "switch", "can serve you" not "serves you".
- Fleet facts (shells, counts, status) are derived from live elements, never hard-coded.
- Run `npm run check` before saying anything is done. Update `docs/EVIDENCE.md` when a measurement changes and `CHANGELOG.md` when behaviour changes.
