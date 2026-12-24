# Phone test recipe (ADR-002 gate)

The hybrid-render go/no-go closes only on physical devices: one mid-range Android and one iPhone, the whole descent, three runs each. Emulation is for profiling, never for the decision (Chrome's Device Mode approximates the viewport and throttles the CPU; it does not reproduce a phone's GPU, memory or thermal behaviour).

## Run it

1. Build and serve on the LAN from the repo root (the phone must be on the same Wi-Fi):

   ```sh
   npm run build && npx vite preview --host --port 4173
   ```

   The command prints a `Network:` URL such as `http://192.168.1.20:4173/`.

2. On the phone, open:

   ```
   http://<lan-ip>:4173/?fly=48.8566,2.3522&perf=1&runs=3
   ```

   The descent runs three times. A report panel appears at the end with frame-time percentiles per beat, heap per run (Chromium only), and WebGL context-loss events. Tap **copy JSON**, or screenshot the panel.

3. Repeat with a second site to cover the globe-to-Mercator transition at a different latitude, e.g. `?fly=69.65,18.96` (Tromsø) and `?fly=-18.14,178.44` (Suva, antimeridian).

4. Save each report as `docs/perf/<device>-<browser>-<site>.json` and add a row to `docs/EVIDENCE.md` with the device model, OS and browser versions, the commit in the report, and the numbers.

## Acceptance (proposed thresholds)

| Measurement          | Threshold                                                                        | Where it is in the report                        |
| -------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------ |
| Animation            | p95 frame time ≤ 33.3 ms in every beat (≥ 30 fps sustained)                      | `phases[].p95Ms`                                 |
| Handoff              | No black frame, jump, scale mismatch or missing-map flash in 9 of 10 runs        | Watch it; `handoffN→groundN` max for the hitch   |
| Satellite continuity | Same points, same pixels, across the cross-fade                                  | Measured in headless Chrome (`docs/EVIDENCE.md`) |
| Memory               | No progressive heap growth across runs; `contextLost` empty                      | `runs[].heapMB`, `contextLost`                   |
| Startup              | First light before 3 s on 4G; the count and element age are readable             | `marks.descent1`                                 |
| Slow network         | Tile failure never leaves an empty canvas (the Three.js globe stays until tiles) | Toggle airplane mode at beat 3                   |
| Accessibility        | `prefers-reduced-motion` skips the descent to the ground (Release A)             | not yet built                                    |

## What to do with a fail

One bounded optimisation pass against the measured bottleneck (the report says which beat), then retest. Only if the architecture itself is the limit do we take the ADR-002 fallback: single-engine MapLibre with Three.js custom layers.
