import { afterEach, it, expect, vi } from 'vitest';
import { debouncedSearch, localCities } from '../src/ui/geocode';
import { writePlaceToUrl } from '../src/app/options';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('settles obsolete queries and keeps decimal coordinates local', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('window', globalThis);
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  const lookup = debouncedSearch();
  const pending = lookup('Paris');
  const coords = lookup('48.85, 2.35');
  const partial = lookup('-48.');
  await vi.runAllTimersAsync();
  expect(await Promise.all([pending, coords, partial])).toEqual([null, null, null]);
  expect(fetcher).not.toHaveBeenCalled();
});

it('strips private links while preserving unrelated state and canonical city centres', () => {
  vi.stubGlobal('location', { href: 'https://example.org/?fly=1,2&q=home&p=house&sat=123' });
  const replaceState = vi.fn();
  vi.stubGlobal('history', { replaceState });
  for (const precision of ['device', 'street', 'point', 'house', 'area'] as const) {
    writePlaceToUrl({ lat: 1, lon: 2, label: 'private', precision });
    expect(String(replaceState.mock.lastCall?.[2])).toBe('https://example.org/?sat=123');
  }
  writePlaceToUrl({ ...localCities('Paris')[0]!, label: 'private' });
  const url = String(replaceState.mock.lastCall?.[2]);
  expect(url).toContain('q=Paris');
  expect(url).not.toContain('private');
});
