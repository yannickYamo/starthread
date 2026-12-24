import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { PerspectiveCamera } from 'three';
import { makeCells } from '../src/scene/cells';
import { A } from './country-fixture';
import { CountryRun } from '../src/app/country-run';
import { loadFleet, startFleetFeed } from '../src/app/fleet';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const postMessage = vi.fn();
class TestWorker {
  postMessage = postMessage;
  terminate = vi.fn();
}

function country(fetcher: typeof fetch) {
  vi.useFakeTimers();
  postMessage.mockClear();
  vi.stubGlobal('Worker', TestWorker);
  vi.stubGlobal('fetch', fetcher);
  const elements = new Map<string, ReturnType<typeof element>>();
  function element() {
    return {
      value: '',
      hidden: true,
      disabled: false,
      textContent: '',
      removeAttribute: vi.fn(),
      addEventListener: vi.fn(),
      querySelectorAll: () => [],
    };
  }
  function get(id: string) {
    if (!elements.has(id)) elements.set(id, element());
    return elements.get(id)!;
  }
  vi.stubGlobal('document', { getElementById: get });
  get('country-set').value = A.id;
  get('country-pick').value = 'RWA';
  const run = new CountryRun(
    { camera: new PerspectiveCamera(), cells: makeCells(), fineCells: makeCells() },
    {
      last: { buf: new Float32Array(6), tMs: 1, aboveHorizon: 0, candidateCount: 0, candidates: [], watched: null },
      count: 1,
      meta: { count: 1, buildMs: 1 },
      snapshots: vi.fn(),
    },
    {
      whatIf: { maskDeg: 25, disabledGateways: new Set(), demandMultiplier: 1 },
      assumptions: A,
      gatewaySites: () => [],
      allAssumptionSets: () => Promise.resolve([A]),
    },
    '/',
  );
  return { run, get };
}

it('cancelling during the country fetch cannot dispatch to a replacement worker', async () => {
  let finish!: (res: Response) => void;
  const fetcher = vi.fn(
    () =>
      new Promise<Response>((resolve) => {
        finish = resolve;
      }),
  );
  const { run, get } = country(fetcher);
  const pending = run.run();
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
  expect(get('country-progress').hidden).toBe(false);
  run.cancel();
  expect(get('country-progress').hidden).toBe(true);
  finish(Response.json({ iso3: 'RWA', cells: {} }));
  await pending;
  expect(postMessage).not.toHaveBeenCalled();
  expect(get('country-status').textContent).toBe('cancelled');
  expect(get('country-run-btn').disabled).toBe(false);
});

it('a failed input load releases controls and allows retry', async () => {
  const { run, get } = country(
    vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(Response.json({ iso3: 'RWA', cells: {} })),
  );
  await run.run();
  expect(get('country-status').textContent).toContain('offline');
  expect(get('country-run-btn').disabled).toBe(false);
  await run.run();
  expect(postMessage).toHaveBeenCalledOnce();
});

function stubFleet() {
  const meta = JSON.parse(readFileSync('public/data/meta.json', 'utf8')) as { count: number; buildMs: number };
  const bin = readFileSync('public/data/fleet.bin');
  vi.stubGlobal('fetch', (url: string) =>
    Promise.resolve(url.endsWith('.json') ? Response.json(meta) : new Response(bin)),
  );
  return meta;
}
it('rejects a binary paired with metadata from another build', async () => {
  const meta = stubFleet();
  meta.buildMs++;
  await expect(loadFleet('/')).rejects.toThrow(/do not match/);
});

it('reports HTTP errors before trying to parse the fleet', async () => {
  vi.stubGlobal('fetch', () => Promise.resolve(new Response(null, { status: 503 })));
  await expect(loadFleet('/')).rejects.toThrow(/unavailable/);
});

it('times out an unanswered snapshot request', async () => {
  const meta = stubFleet();
  const loaded = await loadFleet('/');
  expect(loaded.fleet.count).toBe(meta.count);
  vi.useFakeTimers();
  vi.stubGlobal('Worker', TestWorker);
  const feed = startFleetFeed(loaded, { onReady: vi.fn(), onTrack: vi.fn(), onPositions: vi.fn(), onError: vi.fn() });
  const timeout = expect(feed.snapshots([1])).rejects.toThrow(/timed out/);
  await vi.advanceTimersByTimeAsync(60000);
  await timeout;
});

it('requires a deliberate country choice when no dataset covers the place', async () => {
  const fetcher = vi.fn<typeof fetch>();
  const { run, get } = country(fetcher);
  run.index = [
    { name: 'United States', iso3: 'USA', lat: 40, lon: -100, bbox: [25, -125, 49, -65], population: 1, cells: 1 },
  ];
  run.resetPlace();
  await run.open(35.68, 139.69);
  expect(get('country-pick').value).toBe('');
  expect(get('country-run-btn').disabled).toBe(true);
  expect(get('country-status').textContent).toContain('No coverage dataset');
  await run.run();
  expect(fetcher).not.toHaveBeenCalled();
  expect(postMessage).not.toHaveBeenCalled();
});
