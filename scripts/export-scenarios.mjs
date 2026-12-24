/** Export one reproducible scenario per study region from the running app, plus its sensitivity report.
 *
 *   npm run scenarios                       # all regions in public/data/regions/index.json
 *   npm run scenarios -- paris nairobi      # a subset
 *
 * Needs a preview server on :4173 (`npx vite preview --port 4173 --strictPort`) built from the tree under test, and
 * the system Chrome (the same launch as the Playwright config). Writes pipeline/scenarios/<region>.json, which
 * `uv run python -m starthread_pipeline.alloc.compare` then solves, and docs/evidence/sensitivity-<region>.json.
 * Every file carries the commit, fleet build time, assumption-set id and slot start, so a number can be traced. */
import { chromium } from '@playwright/test';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(new URL('..', import.meta.url).pathname);
const BASE = process.env.STARTHREAD_URL ?? 'http://localhost:4173';
const wanted = process.argv.slice(2);
const index = JSON.parse(readFileSync(resolve(ROOT, 'public/data/regions/index.json'), 'utf8'));
const regions = index.filter((r) => wanted.length === 0 || wanted.includes(r.name));
mkdirSync(resolve(ROOT, 'pipeline/scenarios'), { recursive: true });
mkdirSync(resolve(ROOT, 'docs/evidence'), { recursive: true });

const browser = await chromium.launch({
  channel: process.env.CI ? undefined : 'chrome',
  args: ['--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--enable-unsafe-webgpu'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
page.setDefaultTimeout(240_000); // a loaded workstation reaches the ground in minutes, not seconds
for (const r of regions) {
  const url = `${BASE}/?fly=${r.lat},${r.lon}&q=${encodeURIComponent(r.name)}&p=area&skip=1&diag=1`;
  await page.goto(url);
  await page.locator('#copy').filter({ hasText: 'Every fifteen seconds' }).waitFor();
  await page.click('#sheet-open');
  await page.click('#tab-why');
  await page.locator('#why-region').filter({ hasText: r.name }).waitFor();
  await page.locator('#rungs .rung').nth(4).waitFor();
  const t0 = Date.now();
  const scenario = await page.evaluate(() => globalThis.__starthread.exportScenario());
  const exportMs = Date.now() - t0;
  const sensitivity = await page.evaluate(() => globalThis.__starthread.sensitivity());
  if (!scenario) throw new Error(`${r.name}: no scenario (no ladder problem)`);
  writeFileSync(resolve(ROOT, `pipeline/scenarios/${r.name}.json`), JSON.stringify(scenario));
  writeFileSync(
    resolve(ROOT, `docs/evidence/sensitivity-${r.name}.json`),
    JSON.stringify({ ...sensitivity, modelVersion: scenario.meta.modelVersion, exportMs }, null, 1),
  );
  const c = scenario.problem.counts;
  console.log(
    `${r.name}: ${c.cells} cells, ${c.satellites} satellites, ${c.gateways} gateways, ${scenario.problem.laser.length} laser edges; greedy objective ${scenario.browserResults.greedy.objective.toFixed(1)}; export ${exportMs} ms`,
  );
}
await browser.close();
