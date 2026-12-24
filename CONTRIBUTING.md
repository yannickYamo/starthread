# Contributing

Starthread follows a trunk-based workflow with small, reviewed changes. Automated checks cover code quality and regressions. Reviewers assess modeling assumptions, usability and the evidence behind results.

## Setup

```bash
npm ci                       # app toolchain (Node ≥ 22); installs the pre-commit hook
(cd pipeline && uv sync --locked)  # Python 3.12 pipeline and reference solver
```

## Commands

| Command                                                                                 | What it does                                                                           |
| --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `npm run dev`                                                                           | Vite dev server with the committed fleet artifact                                      |
| `npm run check`                                                                         | The full gate: lint, typecheck, JS tests, Python tests, build, size budget             |
| `npm run lint` / `npm run lint:fix`                                                     | type-aware ESLint and Prettier                                                         |
| `npm test`                                                                              | Vitest covers orbital reference data, network models, UI logic and regression fixtures |
| `npm run test:py`                                                                       | pytest: merge, validation, packing, allocation constraints and reference solver        |
| `cd pipeline && uv run ruff check . && uv run ruff format .`                            | Python lint and format                                                                 |
| `cd pipeline && uv run python -m starthread_pipeline.build_fleet ../raw ../public/data` | Rebuild the artifact from downloaded payloads                                          |
| `npm run test:e2e`                                                                      | Playwright paths against the built site (system Chrome locally)                        |
| `npm run scenarios`                                                                     | Export one scenario + sensitivity report per study region from a preview on :4173      |
| `cd pipeline && uv run python -m starthread_pipeline.alloc.compare scenarios/*.json`    | Re-check and re-solve exported scenarios; gap, fairness, utilisation, runtime table    |

Do not download from CelesTrak more than once per endpoint per 2 hours; the fetch script enforces this by refusing to retry.

## Change discipline

- One logical change per commit; `type: short imperative summary` with a body that says why. Types: `feat`, `fix`, `refactor`, `test`, `docs`, `chore`, `data`.
- Target about 100 changed lines; split anything near 1,000. Separate refactors from behaviour changes.
- Write the failing test first. Bug fixes ship with the reproduction test that failed before the fix.
- A change that moves a number on screen updates `docs/EVIDENCE.md`; a change that decides something writes an ADR in `docs/decisions/`.
- Honesty rules (`docs/MODEL.md` §1) are product requirements, not style: true 1x, dot-size legend, "can serve you", provenance labels, element age on screen.

## Review

Every change is reviewed on five axes (correctness, readability, architecture, security, performance) before merge. Findings carry a severity prefix (Critical, required, Nit, Optional, FYI). Reviewers verify the tests by mutation: invert one condition the change adds, run the suite, confirm it fails. External data (CelesTrak payloads, geocoder results, tiles) is untrusted at the boundary and validated before use.

## Licences

Code is MIT. Textures and copy are CC BY 4.0. Do not vendor AGPL or GPL code (KeepTrack, LEOPath, Celestial, Hypatia's ns-3 module, LENS). Record every data source's licence in the provenance manifest.

## Code health and review

- ESLint enforces a maximum of 70 code lines per function, 400 per file, nesting depth 4 and complexity 16. These limits include test suites. Blank lines and comments do not count. Split helpers by responsibility and keep related assertions together.
- Ruff checks the Python pipeline and its tests for complexity above 12, more than 12 branches or more than 40 statements. Production validation must remain active under optimized Python, so raise explicit exceptions for invalid inputs.
- Keep frozen fixtures read-only during tests. Build new inputs in a temporary directory and compare against the committed expectation. Separate a test with many unrelated expectations into named cases that can fail independently.
- **Every module opens with a doc comment** that says what it is for and which plan or art-direction section it serves; non-obvious decisions get a one-line "why" beside the code, never a restatement of what the code says.
- **Tests are independent of the implementation**: expected values come from hand calculation, the Python reference or a frozen fixture, never from running the code and pasting the answer. New bugs become tests first (the reserved-word shader, the double-sided ribbon, the geodetic roof).
- **Diagnostics are never on by default** and live in `src/diag/`; the product never imports from there except behind `?diag=1` or `?perf=1`.
- Run `npm run check` from the repository root. It includes Python lint and format checks and runs the TypeScript compiler during the build. CI also audits dependencies and runs Playwright separately. The pre-commit hook formats only staged files.
