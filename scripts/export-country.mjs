/** Export a small country's run as a scenario file, solved in the browser with every priority, so the
 * Python checker re-verifies it and the OR-Tools reference bounds it:
 *
 *   node scripts/export-country.mjs RWA            # Puchol's headline settings (below), the country alone
 *   node scripts/export-country.mjs --neighbours GBR   # the same with the surround competing (country-GBR-surround.json)
 *   uv run python -m starthread_pipeline.alloc.compare scenarios/country-RWA.json --time-limit 300
 *
 * Needs a preview server on :4173 built from the tree under test and the system Chrome. Settings: capacity model,
 * maximum slant first, TDM 25 %, spread up to 5 cells, 6 beams per cell (his 87 % run), the set's GSO angle. */
import { chromium } from '@playwright/test';
import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(new URL('..', import.meta.url).pathname);
const BASE = process.env.STARTHREAD_URL ?? 'http://localhost:4173';
const neighbours = process.argv.includes('--neighbours');
const countries = process.argv.slice(2).filter((a) => a !== '--neighbours');
if (!countries.length) throw new Error('name at least one ISO3 code, e.g. RWA');
mkdirSync(resolve(ROOT, 'pipeline/scenarios'), { recursive: true });

const browser = await chromium.launch({
  channel: process.env.CI ? undefined : 'chrome',
  args: ['--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
page.setDefaultTimeout(240_000);
await page.goto(`${BASE}/?diag=1`);
await page.waitForFunction(() => {
  const s = globalThis.__starthread;
  return s?.feed?.last && s.explorer.understand.assumptions && s.explorer.countryRun.index.length > 0;
});
for (const iso3 of countries) {
  const t0 = Date.now();
  const file = await page.evaluate(
    ([iso3, neighbours]) =>
      globalThis.__starthread.explorer.countryRun.exportScenario(
        iso3,
        { tdm: 4, beamSpreadMax: 5, maxBeamsPerCell: 6 },
        {
          demandModel: 'capacity',
          priority: 'slant',
          popMin: 0,
          popMax: null,
          takeRate: 0.01,
          mbpsPerTerminal: 5,
          maskDeg: 25,
          noUmfus: false,
        },
        neighbours,
      ),
    [iso3, neighbours],
  );
  if (!file) throw new Error(`${iso3}: no scenario`);
  const stem = neighbours ? `country-${iso3}-surround` : `country-${iso3}`;
  writeFileSync(resolve(ROOT, `pipeline/scenarios/${stem}.json`), JSON.stringify(file));
  const c = file.problem.counts;
  const obj = Object.entries(file.browserResults)
    .map(([k, v]) => `${k} ${v.objective.toFixed(0)}`)
    .join(', ');
  console.log(
    `${iso3}: ${c.cells} cells, ${c.satellites} satellites, ${c.gateways} gateways; ${obj}; ${Date.now() - t0} ms`,
  );
}
await browser.close();
