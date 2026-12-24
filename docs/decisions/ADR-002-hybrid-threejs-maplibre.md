# ADR-002: Three.js painted globe cross-fading into MapLibre GL JS for the ground

## Status

Conditional hybrid selection, mobile qualification unverified (2026-10-14). Desktop: go (p95 one vsync, five descents, heap plateau). Emulated phone (4× CPU, pixel ratio capped at 1.5): every beat within 33.3 ms p95 once the street destination was lowered to zoom 15.5 / pitch 45, the measured cause being the visible tile count (EVIDENCE day 3). Physical phones: not measured; the physical test was waived as a project decision, so the phone claim stays unverified and is not made anywhere. Continuity between the engines is proven by pixel and by satellite id at four sites. The fallback (single-engine MapLibre with Three.js custom layers) is taken only if a measured bottleneck survives one bounded optimisation pass.

## Date

2026-10-13

## Context

The descent needs a free camera three Earth radii out, a toon-shaded Earth with no imagery, an additive atmosphere and a full-frame post pass (orbital phase), then real OpenStreetMap streets, buildings and hillshade at zoom 16-17 (ground phase). No single free engine does both.

## Decision

Three.js (r186) owns beats 1-3; MapLibre GL JS 6.x, lazy-loaded and mounted hidden at beat 2, owns beats 4-5 with its own globe-to-Mercator transition. Handoff happens while both show a globe, with the same palette tokens on both sides and a one-second cross-fade. The MapLibre camera is set with `calculateCameraOptionsFromCameraLngLatAltRotation` then `jumpTo` (MapLibre has no `FreeCameraOptions`; that is Mapbox's API). MapLibre's worker is loaded from its shipped `maplibre-gl-worker.mjs` via `setWorkerUrl`, because Vite 8 splits the inline worker into an empty chunk.

## Alternatives considered

- **CesiumJS**: best physical fly-to and post-process stages, but 1.35 MB gzipped (4.7× MapLibre), default terrain/imagery metered through Cesium ion whose free plan is non-commercial, and no toon/painterly stack.
- **deck.gl GlobeView**: experimental, "no high-precision rendering above zoom 12"; cannot do the doorstep.
- **MapLibre only**: token-free and does globe + terrain + custom layers, but its camera cannot fly 3 Earth radii out and it exposes no full-frame post-process hook. Kept as the fallback.

## Consequences

- Satellites and threads must exist in both engines during the fade (Three.js instanced quads; MapLibre custom layer through its `projectTileFor3D` prelude, with a sphere-occlusion test because the planet writes depth only where it has tiles). Verified: same points on the same pixels at four sites, median 0 px.
- Both engines are placed from one pose. MapLibre's globe zoom is solved in closed form from the camera distance (`zoomForPose`); a flat-earth offset put the centre 9° off and was caught by the continuity test.
- Both engines cap the pixel ratio at 1.5; the painting is flat and the extra pixels cost a DPR-3 phone 4× the fill.
- The Three.js render loop stops once the ground owns the screen.
