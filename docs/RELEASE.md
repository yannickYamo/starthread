# GitHub release checklist

StarThread is an independent research simulator. The repository and the hosted site are separate publication decisions. The [roadmap](ROADMAP.md) records the remaining acceptance work.

## Suggested repository metadata

- **Name** — `starthread`
- **Description** — Explore Starlink visibility, shared capacity and modeled handovers on a 3D globe. Replay a cross-border traffic experiment from public data.
- **Topics** — `starlink`, `satellite`, `sgp4`, `h3`, `threejs`, `maplibre`, `network-simulation`, `typescript`, `python`, `or-tools`
- **First post** — [Where did those 30,458 homes come from?](blog/building-starthread.md)

## Distribution decision

The research package contains source, tests, the offline simulation inputs and reproducible experiments. It starts with a single commit and excludes development history, raw downloads, internal planning material, browser traces, historical screenshots and optional third-party records. The README illustration is a plotted experiment. [Data and attribution](DATA.md) identifies the sources and limits of the included inputs. The MIT licence applies to code. The project makes no blanket licensing claim for external datasets.

The package supports local research and regression testing. The bundle ships with the attributions listed in [DATA.md](DATA.md). External data keeps its own terms. Anyone redistributing the bundle should check those terms. Hosting remains disabled by default.

## Reproducing the release checks

Use a clean checkout and record its revision, Node and Python versions. Compare the France result with the pinned reference when the fleet hash matches. Test the three README tasks on desktop and mobile using the [phone protocol](PHONE_TEST.md).

```sh
npm ci
uv sync --project pipeline --locked
npm run replay:france
VITE_BASE=/starthread/ npm run check
npm audit --audit-level=high
npm run build
npx playwright install chromium
CI=1 npm run test:e2e
```

The example base path assumes a repository called `starthread`. The second build restores the root path used by Playwright. The [CI workflow](../.github/workflows/ci.yml) runs quality and browser checks separately. Keep the test traces private if they contain location data.

## Before enabling the hosted site

1. Keep `STARTHREAD_PUBLISH` unset through code review. Review branch protections and permissions for the [fleet workflow](../.github/workflows/fleet.yml), which commits the Starlink fleet pair on the default branch.
2. Configure Pages for GitHub Actions. Verify the base path, environment protections, published metadata URL and Issues access. The [monitor](../.github/workflows/monitor.yml) assumes a standard project Pages URL. Adjust it for any custom domain or root site.
3. On staging, exercise the refresh, failed download, freshness alarm and rollback. Confirm that a failure leaves the last good deployment available. Verify the visible fleet date and manifest hashes against the deployed files. The workflow refreshes Starlink orbital data only.
4. After acceptance, set the repository variable `STARTHREAD_PUBLISH` to `true` to allow scheduled publication and monitoring. Verify the first deployment before sharing the URL.
5. To stop future scheduled publication, unset the variable and check active runs. Restore a reviewed, previously verified artifact through the Pages deployment process. Verify the live metadata and document the incident before resuming.

## What the evidence supports

We can claim a repeatable comparison of country-only and competing traffic, constrained relay routing, and sampled continuity under disclosed rules. We cannot claim measured Starlink speeds, subscriber counts, live operator assignments, validated global outage forecasts or superior predictive accuracy. The [evidence log](EVIDENCE.md) includes negative results.
