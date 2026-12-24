# Engineering notes

These notes describe how the StarThread code is structured and checked. They cover software quality and reproducibility. Real-world prediction accuracy is evaluated separately in [EVIDENCE.md](EVIDENCE.md).

## Practices and regression protection

| Area               | Practice                                                                                                                                                                                                                                                        |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Release manifest   | The manifest hashes all shipped data by relative path, excluding only the generated manifest. The two fleet files named fleet.bin keep distinct keys. A test with duplicate basenames covers this.                                                              |
| Payload validation | The pipeline rejects malformed records before writing and checks binary magic and version explicitly. Tests cover malformed rows, preserving prior data, and exactly one request on refusal. Ruff disallows assertions in production code.                      |
| Fixtures           | The packed sample is compared byte for byte, excluding the eight-byte build timestamp. Country tests require the shipped datasets. Only the optional raw GP and SupGP integration case depends on locally downloaded inputs.                                    |
| Scheduled jobs     | The scheduled runner requires both fresh payloads, runs the shared gate and restricts data commits to the fleet pair. Deployment is a separate job. Monitoring checks fetch errors, invalid metadata and timestamp skew, with a single open issue per incident. |
| Type safety        | Unsafe assignment, argument and member-access checks are on. Warnings and explicit any are rejected. The same limits apply to application and test code.                                                                                                        |
| Python reference   | Variable creation, beam constraints, routing and objectives are separate functions. All Python functions and tests stay within a complexity of 12. The original problems stay frozen for solver comparisons.                                                    |
| TypeScript size    | Rendering, input validation, scenario construction, events and geometry setup are split by responsibility. Functions are capped at 70 code lines and files at 400.                                                                                              |
| Local checks       | The Python hook receives staged paths explicitly. Checks use locked uv commands and a single compiler run in the build. CI uses the shared check command.                                                                                                       |
| Styles             | Styles are divided by responsibility in cascade order. Entry CSS is included in the size budget.                                                                                                                                                                |

## Verification

- `npm run check` with the production subpath runs ESLint, Prettier, Ruff, Vitest, pytest, TypeScript, Vite and the size budgets. The suite holds 290 unit tests in 53 files (Vitest) and 110 Python tests (pytest). Playwright covers more than 20 browser scenarios.
- The five regional files re-solve with `python -m starthread_pipeline.alloc.compare scenarios/{falklands,nairobi,paris,phoenix,tromso}.json --time-limit 10` from the pipeline environment in Bash. Stored heuristic allocations and throughput optima pass the checker. Paris and Phoenix fairness solves find feasible solutions within the time limit without proving optimality.
- Both textures regenerate byte for byte from the [generator](../pipeline/starthread_pipeline/paint_globe.py). Pillow emits its large-image warning on the NASA source.
- The three workflows parse and their shell steps pass a syntax check. With local command substitutes, the monitor handles fresh, stale, future, nonnumeric, absent, null, malformed and empty metadata, plus issue creation and duplicate suppression.

## Boundaries

- Layout shifts on desktop and mobile are not recorded for the current arrival layout. Attribution should remain clickable after selecting a satellite.
- Hosted jobs, Pages protection, actual token permissions and the dependency registry check are not verified. The monitor assumes a GitHub Pages project URL. Confirm that URL and the protected environment before enabling publishing. Deployment follows the local quality gate and does not wait for the browser job.
- File limits cover executable TypeScript and JavaScript. Python uses complexity, branch and statement limits. The large country and FCC modules still combine several related pipeline operations. A later split should preserve command imports and compare regenerated dataset contents.
- Typed array access still uses non-null assertions in hot paths. Fixture typings describe trusted committed data. External payloads require runtime validation at each boundary. No full branch coverage or mutation score is claimed.
