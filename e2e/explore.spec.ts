import { test, expect, type Page } from '@playwright/test';

/** The paths a visitor can take: URL restoration, skip, reduced motion, coordinates,
 * geocoder failure, geolocation refusal and stale data. The real descent is covered by the skip path; the full
 * 22 s choreography is exercised by the continuity diagnostics in headless Chrome (docs/EVIDENCE.md). */

const PARIS = '/?fly=48.85878,2.3475&q=Rue+de+Rivoli%2C+Paris&p=street';

async function waitForGround(page: Page): Promise<void> {
  await expect(page.locator('#another')).toBeVisible({ timeout: 120000 });
  // two engines, tiles from the network and 11k satellites: on a loaded workstation with software GL this takes minutes
  await expect(page.locator('#copy')).toHaveText(/(?:STARLINK-[1-9]|NORAD [1-9])\d*|No candidate/, {
    timeout: 120_000,
  });
}

test('landing shows the live count and answers a city instantly without the geocoder', async ({ page }) => {
  await page.route('https://photon.komoot.io/**', (route) => route.abort());
  await page.goto('/');
  const meta = (await (await page.request.get('/data/meta.json')).json()) as { count: number };
  const expected = await page.evaluate((count) => count.toLocaleString(), meta.count);
  await expect(page.locator('#count-landing')).toHaveText(expected, { timeout: 30000 });
  await page.fill('#q', 'trom');
  await expect(page.locator('#results button').first()).toHaveText('Tromsø, Norway');
  await page.fill('#q', '48.85, 2.35');
  await expect(page.locator('#results button').first()).toHaveText('48.8500, 2.3500');
});

test('a restored URL with skip reaches the street with the modeled slot and the precision note', async ({ page }) => {
  await page.goto(`${PARIS}&skip=1`);
  await waitForGround(page);
  await expect(page.locator('#small')).toContainText(/Simulated/);
  await expect(page.locator('#readouts')).toContainText('Next decision', { ignoreCase: true });
  await expect(page.locator('.chip.active')).toHaveCount(1);
  await expect(page.locator('#age')).toContainText(/refreshed|\d{4}-\d{2}-\d{2} UTC/);
  await expect(page).not.toHaveURL(/[?&](fly|q|p)=/);
});

test('reduced motion goes straight to the ground', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(PARIS);
  await waitForGround(page);
  await expect(page.locator('#another')).toBeVisible();
});

test('the skip button, and Escape from the address box, land a long flight at once', async ({ page }) => {
  await page.goto('/?diag=1');
  await expect(page.locator('#count-landing')).toHaveText(/\d{2},\d{3}/, { timeout: 60_000 });
  // start a long flight and skip it in the same turn of the page, so a slow test machine cannot let it land first
  const run = (how: 'button' | 'escape') =>
    page.evaluate((how) => {
      type J = {
        start(p: object): void;
        state: string;
        orbit: { yaw: number; pitch: number; flightProgress: number | null };
      };
      const j = (globalThis as unknown as { __starthread: { journey: J } }).__starthread.journey;
      j.orbit.yaw = (-30 * Math.PI) / 180;
      j.orbit.pitch = (30 * Math.PI) / 180;
      j.start({ lat: -33.86, lon: 151.21, label: 'Sydney', precision: 'area' });
      const before = {
        state: j.state,
        progress: j.orbit.flightProgress,
        skipShown: !document.getElementById('skip')!.hidden,
      };
      if (how === 'button') document.getElementById('skip')!.click();
      else {
        (document.getElementById('q') as HTMLInputElement).focus();
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      }
      return { before, after: j.state };
    }, how);
  for (const how of ['button', 'escape'] as const) {
    const r = await run(how);
    expect(r.before).toEqual({ state: 'descent', progress: 0, skipShown: true });
    expect(r.after).toBe('ground');
    await expect(page.locator('#copy')).toHaveText(/(?:STARLINK-[1-9]|NORAD [1-9])\d*|No candidate/);
    await expect(page.locator('#skip')).toBeHidden();
  }
});

test('geolocation refusal is said, not hidden', async ({ page, context }) => {
  await context.grantPermissions([]);
  await page.goto('/');
  await page.click('#locate');
  await expect(page.locator('#landing-msg')).toContainText('Could not read your location', { timeout: 15_000 });
});

test('stale elements open in replay', async ({ page }) => {
  await page.route('**/data/meta.json', async (route) => {
    const res = await route.fetch();
    const json = (await res.json()) as { epochAgeH: { median: number } };
    json.epochAgeH.median = 30;
    await route.fulfill({ response: res, json });
  });
  await page.goto(`${PARIS}&skip=1`);
  await expect(page.locator('#livelabel')).toHaveText('replay', { timeout: 60_000 });
  await expect(page.locator('#age')).toHaveText(/^\d{4}-\d{2}-\d{2} UTC$/);
});

test('"Another place" returns to the landing and clears the URL', async ({ page }) => {
  test.slow();
  await page.goto(`${PARIS}&skip=1`);
  await waitForGround(page);
  await page.click('#another');
  await expect(page.locator('#find')).toBeVisible();
  await expect(page).not.toHaveURL(/fly=/);
});

test('a satellite can be selected from the overhead list, followed, and shared by URL', async ({ page }) => {
  test.slow(); // two engines plus the sheet; software GL on CI needs the longer budget
  await page.goto(`${PARIS}&skip=1`);
  await waitForGround(page);
  await page.click('#sheet-open');
  await expect(page.locator('#sky-mask')).not.toHaveText('—');
  await page.locator('#sky-list .row').first().click();
  await expect(page.locator('#sat-name')).toContainText(/STARLINK-[1-9]|NORAD [1-9]/);
  await expect(page.locator('#sat-horizon')).toContainText('25°');
  await expect(page).toHaveURL(/sat=\d+/);
  await page.click('#sat-follow');
  await expect(page.locator('#sat-follow')).toHaveText('Back to my sky');
  await page.click('#sat-follow');
  await expect(page.locator('#sat-follow')).toHaveText('Follow this satellite');
  await page.click('#sat-deselect');
  await expect(page).not.toHaveURL(/sat=/);
});

test('a URL with &sat opens that satellite, and the ground network lists documented sites', async ({ page }) => {
  test.slow();
  await page.goto(`${PARIS}&skip=1&sat=48650`);
  await waitForGround(page);
  await expect(page.locator('#sat-id')).toHaveText('48650', { timeout: 20_000 });
  await page.click('#tab-ground');
  await expect(page.locator('#ground-meta')).toContainText('OpenStreetMap');
  await expect(page.locator('#ground-toggle')).toHaveAttribute('aria-pressed', 'true'); // shown by default on the landing
  await expect(page.locator('#ground-list .row').first()).toContainText('mapped');
  await page.click('#ground-toggle');
  await expect(page.locator('#ground-toggle')).toHaveAttribute('aria-pressed', 'false');
});

test('time can be scrubbed and paused, and is never shown as live when it is not', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#count-landing')).toHaveText(/\d{2},\d{3}/, { timeout: 30_000 });
  await expect(page.locator('#time-label')).toHaveText('1× speed');
  await page.locator('#time-scrub').fill('600');
  await expect(page.locator('#time-label')).toContainText('+10.0 h');
  await expect(page.locator('#live')).toHaveClass(/sim/);
  await page.click('#time-pause');
  await expect(page.locator('#time-label')).toContainText('❚❚');
  await page.click('#time-live');
  await expect(page.locator('#time-label')).toHaveText('1× speed');
});

test('Amazon Leo loads as orbits only, with its own names and the fleet pane', async ({ page }) => {
  await page.goto('/?c=leo');
  await expect(page.locator('#count-landing')).toHaveText(/3\d\d/, { timeout: 30_000 });
  await expect(page.locator('#leo-note')).toBeVisible();
  await page.click('#sheet-open');
  await page.fill('#sky-search', 'KUIPER-00008');
  await expect(page.locator('#sky-list .row').first()).toContainText('KUIPER-00008');
  await page.click('#more-views');
  await page.click('#tab-fleet');
  await expect(page.locator('#fleet-list .row').first()).toContainText('51.9°');
  await expect(page.locator('#coverage-open')).toBeHidden(); // the capacity model is Starlink's
});

test('Amazon Leo at a place shows the satellites above the mask with no modeled slot or link', async ({ page }) => {
  await page.goto('/?c=leo&fly=39.73924,-104.98486&q=Denver&p=area');
  await expect(page.locator('#copy')).toHaveText('Amazon Leo · Orbits only', {
    timeout: 60_000,
  });
  await expect(page.locator('#slotrow')).toBeHidden();
  await expect(page.locator('#chips .chip.active')).toHaveCount(0);
  await expect(page.locator('#chips .chip.next')).toHaveCount(0);
  await expect(page.locator('#thread-legend .lg-modeled').first()).toBeHidden();
  await expect(page.locator('#lg-other')).toHaveText('satellites above 25°');
});

test('a tap selects a satellite on a touch device', async ({ browser }) => {
  const context = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await page.goto('/?diag=1');
  await expect(page.locator('#count-landing')).toHaveText(/\d{2},\d{3}/, { timeout: 30_000 });
  await page.waitForTimeout(2500);
  // hold the sky still (pause simulation time, stop the idle drift) so the satellite is where it was found
  await page.click('#time-pause');
  await page.evaluate(() => {
    (
      globalThis as unknown as { __starthread: { journey: { orbit: { lastInput: number } } } }
    ).__starthread.journey.orbit.lastInput = performance.now() + 1e9;
  });
  await page.waitForTimeout(1500);
  const spot = await page.evaluate(() => {
    // walk the screen for the first visible satellite via the explorer's own picker
    const ex = (globalThis as { __starthread?: { explorer: { pickOrbital(x: number, y: number): number | null } } })
      .__starthread!.explorer;
    for (let y = 120; y < 700; y += 10)
      for (let x = 40; x < 380; x += 10)
        // a satellite the visitor can actually touch: the globe, not a panel, is under the finger
        if (document.elementFromPoint(x, y)?.id === 'scene' && ex.pickOrbital(x, y) !== null) return [x, y];
    return null;
  });
  expect(spot).not.toBeNull();
  await page.touchscreen.tap(spot![0]!, spot![1]!);
  await expect(page.locator('#sat-name')).toContainText(/STARLINK-[1-9]|NORAD [1-9]|KUIPER-/);
  await context.close();
});

test('the Why pane shows the five rungs with provenance, reasons per satellite, and the what-ifs change the counts', async ({
  page,
}) => {
  test.slow();
  await page.goto('/?fly=48.8566,2.3522&q=Paris&p=area&skip=1');
  await waitForGround(page);
  await expect(page.locator('#place-name')).toContainText('Paris');
  await expect(page.locator('#place-count')).toContainText(/\d+ above 25°/);
  await expect(page.locator('#cell-density')).toBeVisible({ timeout: 30000 });
  await expect(page.locator('#forecast')).toContainText('3× local demand', { timeout: 90000 });
  await page.click('#why-open');
  await expect(page.locator('#why-summary')).toHaveText(/\S/, { timeout: 30000 });
  await expect(page.locator('#why-assumptions')).toContainText('gen2-public-2026-10', { timeout: 30_000 });
  await expect(page.locator('#why-region')).toContainText('paris');
  const rungs = page.locator('#rungs .rung');
  await expect(rungs).toHaveCount(5);
  await expect(rungs.nth(4)).toContainText('not claimed');
  await expect(rungs.nth(0).locator('b')).not.toHaveText('0');
  await rungs.nth(1).click();
  await expect(page.locator('#rung-detail')).toBeVisible();
  const eligibleBefore = Number(await rungs.nth(1).locator('b').textContent());
  await page.selectOption('#why-mask', '10');
  await expect(async () => {
    const after = Number(await page.locator('#rungs .rung').nth(1).locator('b').textContent());
    expect(after).toBeGreaterThan(eligibleBefore);
  }).toPass({ timeout: 20_000 });
});

test('Mission Control runs a mission against the slot, checks its contract, and shows the region from above', async ({
  page,
}) => {
  test.slow();
  await page.goto('/?fly=33.4484,-112.074&q=Phoenix&p=area&skip=1');
  await waitForGround(page);
  await page.click('#sheet-open');
  await page.click('#more-views');
  await page.click('#tab-mission');
  await expect(page.locator('#mission-results')).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('#mission-region')).toContainText('phoenix');
  await page.selectOption('#mission-pick', 'lights-out');
  await expect(page.locator('#mission-levers-line')).toContainText('1 gateway disabled', { timeout: 60_000 });
  await expect(page.locator('#mission-contract')).toBeVisible({ timeout: 120_000 });
  await expect(page.locator('#mission-metrics')).toContainText('→', { timeout: 120_000 });
  await expect(page.locator('#mission-contract .tag')).toHaveCount(2);
  await expect(page.locator('#mission-contract')).not.toContainText('not testable');
  await page.click('#mission-view');
  await expect(page.locator('#mission-view')).toHaveText('Back to the street');
  await expect(page.locator('#mission-wipe')).toBeVisible();
  await page.click('#mission-view');
  await expect(page.locator('#mission-view')).toHaveText('See the region');
  await expect(page.locator('#mission-export')).toBeVisible();
});

test('the Fleet Office compares the filed plan with today, and shows a shell’s planes, decay and synthetic horizon', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.locator('#count-landing')).toHaveText(/\d{2},\d{3}/, { timeout: 30_000 });
  await page.click('#sheet-open');
  await page.click('#more-views');
  await page.click('#tab-fleet');
  await expect(page.locator('#fo-plan table tbody tr').first()).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#fo-plan')).toContainText('72×22 at 550 km');
  await expect(page.locator('#fo-plan')).toContainText('inferred', { ignoreCase: true });
  await page.locator('#fleet-list .row', { hasText: '43.0°' }).click();
  await expect(page.locator('#fo-planes-line')).toContainText('planes at a common epoch');
  await expect(page.locator('#fo-planes rect').first()).toBeVisible();
  await expect(page.locator('#fo-decay')).toContainText('near solar minimum');
  await expect(page.locator('#fo-horizon-line')).toContainText('Synthetic, not a forecast');
  await page.selectOption('#fo-cadence', '0');
  await expect(page.locator('#fo-horizon-line')).toContainText('0.00 launches a month');
});

test('a shared link restores the tab, the mission and the simulation time, and marks the projection', async ({
  page,
}) => {
  test.slow();
  await page.goto('/?fly=33.4484,-112.074&q=Phoenix&p=area&skip=1&tab=mission&mission=lights-out&t=-60');
  await expect(page.locator('#pane-mission')).toBeVisible({ timeout: 120_000 });
  await expect(page.locator('#mission-pick')).toHaveValue('lights-out');
  await expect(page.locator('#time-label')).toContainText('−1.0 h');
  await expect(page.locator('#mission-metrics')).toContainText('→', { timeout: 120_000 });
  await expect(page.locator('#projected')).toContainText('projected');
  await expect(page.locator('#provenance')).toContainText('assumptions gen2-public-2026-10');
  await expect(page.locator('#provenance')).toContainText('elements built');
  await page.selectOption('#mission-pick', '');
  await expect(page).not.toHaveURL(/mission=/);
});

test('a ground station can be clicked on the globe and explains itself; Escape lets go of it and of a satellite', async ({
  page,
}) => {
  test.slow();
  await page.goto('/?diag=1&fly=37.49,-121.94&q=Fremont&p=area&skip=1');
  type S = {
    state: string;
    scene: {
      camera: {
        position: {
          constructor: new (x: number, y: number, z: number) => { project(c: unknown): { x: number; y: number } };
        };
      };
    };
    journey: { orbit: { setView(v: number): void; lastInput: number } };
    explorer: { ground: { nodes: { id: string; lat: number; lon: number }[] } };
  };
  await page.waitForFunction(
    () => {
      const s = (globalThis as unknown as { __starthread?: S }).__starthread;
      return s?.state === 'ground' && s.explorer.ground.nodes.length > 200;
    },
    null,
    { timeout: 120_000 },
  );
  await page.evaluate(() => {
    const o = (globalThis as unknown as { __starthread: S }).__starthread.journey.orbit;
    o.setView(150);
    o.lastInput = performance.now() + 1e9;
  });
  await page.waitForTimeout(2500);
  const at = await page.evaluate(() => {
    const s = (globalThis as unknown as { __starthread: S }).__starthread;
    const n = s.explorer.ground.nodes.find((x) => x.id === 'fcc-E240098')!;
    const la = (n.lat * Math.PI) / 180,
      lo = (n.lon * Math.PI) / 180,
      k = (6378.137 + 0.5) / 6378.137;
    const C = s.scene.camera.position.constructor;
    const v = new C(Math.cos(la) * Math.cos(lo) * k, Math.cos(la) * Math.sin(lo) * k, Math.sin(la) * k).project(
      s.scene.camera,
    );
    return [((v.x + 1) / 2) * innerWidth, ((1 - v.y) / 2) * innerHeight] as const;
  });
  await page.mouse.click(at[0] + 3, at[1] - 2);
  const card = page.locator('#ground-card');
  await expect(card).toContainText('The Plaid Mode GW');
  await expect(card).toContainText('40 × 1.85 m');
  await expect(card).toContainText('E and Ka');
  await expect(card).toContainText('assumed');
  await page.mouse.click(5, 450);
  await page.keyboard.press('Escape');
  await expect(card).toBeHidden();
  await page.locator('#tab-sky').click();
  await page.locator('#sky-list .row').first().click();
  await expect(page).toHaveURL(/sat=\d+/);
  await page.mouse.click(5, 450);
  await page.keyboard.press('Escape');
  await expect(page).not.toHaveURL(/sat=/);
});

test('a country run covers a small country, draws it, exports its cells, and a larger run can be cancelled', async ({
  page,
}) => {
  test.slow();
  await page.goto('/?diag=1');
  // the Coverage button opens the simulation with a country's people on the map before anything is run
  await expect(page.locator('#coverage-open')).toBeVisible({ timeout: 60_000 });
  await page.click('#coverage-open');
  await expect(page.locator('#country-run')).toBeVisible();
  await expect(page.locator('#country-run-btn')).toBeDisabled();
  await page.selectOption('#country-pick', 'USA');
  await expect(page.locator('#country-ramp-note')).toContainText('334.0 M people');
  await expect(page.locator('#coverage-heading')).toBeVisible(); // its own heading, not the Explore tabs
  await expect(page.locator('#tab-sky')).toBeHidden();
  await expect(page.locator('#mission-body')).toBeHidden(); // the coverage view alone
  await expect(page.locator('#country-layer [data-layer="population"]')).toHaveAttribute('aria-checked', 'true');
  await page.selectOption('#country-pick', 'RWA');
  await expect(page.locator('#country-ramp-note')).toContainText('15.8 M people');
  await page.locator('#country-settings summary').click();
  await expect(page.locator('#country-demand')).toHaveValue('profile');
  await page.selectOption('#country-demand', 'capacity');
  await page.selectOption('#country-priority', 'nadir');
  await page.selectOption('#country-tdm', '4');
  await page.selectOption('#country-beams', '6');
  await page.click('#country-layer [data-layer="result"]'); // Service runs the model when nothing has run
  await expect(page.locator('#country-results')).toContainText('people in areas with capacity', { timeout: 120_000 });
  await expect(page.locator('#country-status')).toContainText(/gen2-public-2026-10.*UTC/);
  await expect(page.locator('#country-results')).toContainText('homes at 5 Mbps');
  await expect(page.locator('#country-outcome')).toContainText('homes at 5 Mbps each');
  await expect(page.locator('#country-caveat')).toContainText('neighbouring countries competing');
  await expect(page.locator('#country-results-more')).toContainText('neighbouring areas received');
  await expect(page.locator('#country-layer [data-layer="result"]')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#country-ramp-lo')).toHaveText('no capacity');
  expect(await page.locator('#sheet').innerText()).not.toMatch(/hexagon/i);
  // back to the people, and to the service again
  await page.click('#country-layer [data-layer="population"]');
  await expect(page.locator('#country-ramp-lo')).toHaveText('nobody');
  await page.click('#country-layer [data-layer="result"]');
  await expect(page.locator('#country-ramp-lo')).toHaveText('no capacity');
  // the map stays when the sheet closes
  await page.click('#sheet-close');
  await expect(page.locator('#sheet')).toBeHidden();
  expect(
    await page.evaluate(
      () =>
        (globalThis as { __starthread?: { scene: { cells: { mesh: { visible: boolean } } } } }).__starthread?.scene
          .cells.mesh.visible,
    ),
  ).toBe(true);
  await page.click('#coverage-open');
  const download = page.waitForEvent('download');
  await page.click('#country-csv');
  const csv = await (await download).path();
  const { readFileSync } = await import('node:fs');
  const lines = readFileSync(csv, 'utf8').trim().split('\n');
  expect(lines[0]).toBe(
    'h3,lat,lon,population,demand_mbps,served_mbps,beams,demand_model,samples,samples_with_capacity',
  );
  expect(lines.length).toBeGreaterThan(50);
  await page.selectOption('#country-tdm', '');
  await expect(page.locator('#country-output')).toBeHidden();
  await expect(page.locator('#country-status')).toContainText('Run again');
  // a large country, cancelled while it runs
  await page.selectOption('#country-pick', 'BRA');
  await page.click('#country-run-btn');
  await expect(page.locator('#country-cancel')).toBeVisible();
  await page.click('#country-cancel');
  await expect(page.locator('#country-status')).toHaveText('cancelled');
  await expect(page.locator('#country-run-btn')).toBeEnabled();
});
