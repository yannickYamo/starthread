import { expect, test } from '@playwright/test';

test('search results fit both phone gutters', async ({ page }) => {
  await page.route('https://photon.komoot.io/**', (route) => route.abort());
  await page.goto('/');
  await expect(page.locator('#coverage-open')).toBeVisible({ timeout: 60000 });
  await page.fill('#q', 'Paris');
  await expect(page.locator('#results button').first()).toBeVisible();
  for (const width of [320, 375, 390, 430]) {
    await page.setViewportSize({ width, height: 640 });
    const bounds = await page.locator('#find').boundingBox();
    expect(bounds!.x).toBeGreaterThanOrEqual(12);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width - 12);
  }
});

test('keyboard users can switch tabs and return to Explore', async ({ page }) => {
  await page.goto('/');
  const open = page.locator('#sheet-open');
  await expect(page.locator('#coverage-open')).toBeVisible({ timeout: 60000 });
  await open.press('Enter');
  await expect(page.locator('#tab-sky')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#tab-sat')).toBeFocused();
  await expect(page.locator('#tab-sat')).toHaveAttribute('aria-selected', 'true');
  await page.locator('#sheet-close').press('Enter');
  await expect(open).toBeFocused();
});

test('tablet users can change simulation time and return from country coverage', async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto('/');
  await expect(page.locator('#coverage-open')).toBeVisible({ timeout: 60000 });
  await expect(page.locator('#time-scrub')).toBeVisible();
  await page.locator('#coverage-open').press('Enter');
  await expect(page.locator('#country-pick')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#coverage-open')).toBeFocused();
  await page.locator('#sheet-open').press('Enter');
  await expect(page.locator('#tab-sky')).toBeFocused();
});

test('world snapshot, regional aggregation and local history', async ({ page }) => {
  await page.goto('/?fly=35.6762,139.6503&q=Tokyo&p=area&skip=1');
  await expect(page.locator('#cell-source')).toContainText('proxy', { timeout: 90000 });
  await page.click('#why-open');
  await page.locator('#slot-history summary').click();
  await expect(page.locator('#handover-summary')).toContainText(/\d+ handovers?\b/, { timeout: 20000 });
  await page.click('#sheet-close');
  await page.click('#coverage-open');
  await expect(page.locator('#country-run-btn')).toBeDisabled();
  await page.click('#world-run');
  await expect(page.locator('#world-key')).toBeVisible({ timeout: 90000 });
  await expect(page.locator('#world-status')).toContainText('UTC');
  await expect(page.locator('#country-study')).toBeHidden();
  await expect(page.locator('#world-summary')).toHaveText('Regional allocation · coarse grid');
  await page.selectOption('#world-level', '1');
  await page.click('#world-clear');
  await expect(page.locator('#country-study')).toBeVisible();
  await expect(page.locator('#world-key')).toBeHidden();
});

for (const width of [390, 1280]) {
  test(`place details stay anchored through the forecast at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/?fly=48.8566,2.3522&q=Paris&p=area');
    await expect(page.locator('#copy')).toHaveText(/STARLINK-|NORAD /, { timeout: 60000 });
    const position = () => page.locator('#copy').evaluate((el) => el.getBoundingClientRect().top);
    const before = await position();
    await expect(page.locator('#forecast')).toContainText('3× local demand', { timeout: 90000 });
    expect(Math.abs((await position()) - before)).toBeLessThan(3);
    // The chips are redrawn every tick, so scroll their container, which stays in the document.
    await page.locator('#chips').evaluate((el) => el.scrollIntoView({ block: 'nearest' }));
    // Network-independent layout fixture when offline tiles supply no source links.
    const clear = await page.evaluate(() => {
      let bar = document.getElementById('map-credits');
      if (!bar) {
        bar = document.createElement('div');
        bar.id = 'map-credits';
        bar.className = 'maplibregl-ctrl-attrib';
        document.body.appendChild(bar);
      }
      bar.hidden = false;
      if (!bar.querySelector('a')) {
        const link = document.createElement('a');
        link.href = '#';
        link.textContent = 'OpenFreeMap © OpenMapTiles Data from OpenStreetMap';
        bar.replaceChildren(link);
      }
      const rect = bar.querySelector('a')!.getBoundingClientRect();
      const panel = document.querySelector('#hud .panel')!.getBoundingClientRect();
      const target = document.elementFromPoint(rect.left + 4, rect.top + 4);
      return (panel.bottom <= rect.top || panel.right <= rect.left) && !!target?.closest('a');
    });
    expect(clear).toBe(true);
  });
}
