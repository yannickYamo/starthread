import { Understand } from '../src/app/understand';
import { computeLadder } from '../src/engine/network/ladder';
import type { LadderRequest, LadderResponse } from '../src/engine/network/ladder-worker';
import { A } from './country-fixture';
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { homeId, neighbourhood, density } from '../src/app/local-ground';
import type { CountryCells } from '../src/engine/network/country';
import { worldGround } from '../src/app/world-ground';
import { cellToParent, gridDisk } from 'h3-js';

it('uses the shipped Berkeley population and counts each local demand cell once', () => {
  const doc = JSON.parse(readFileSync('public/data/countries/USA.json', 'utf8')) as { cells: CountryCells };
  const id = homeId({ lat: 37.8715, lon: -122.273 });
  const data = { ...doc.cells, iso3: 'USA', name: 'USA' };
  const region = neighbourhood(data, id)!;
  const home = region.cells.find((c) => c.h3 === id)!;
  expect(home.population).toBeGreaterThan(0);
  expect(density(id, home.population)).toBeGreaterThan(0);
  expect(new Set(region.cells.map((c) => c.h3)).size).toBe(region.cells.length);
  expect(region.cells.reduce((sum, c) => sum + c.demandMbps, 0)).toBeCloseTo(
    region.cells.reduce((sum, c) => sum + c.population, 0) * 0.05,
  );
  expect(neighbourhood(data, homeId({ lat: 0, lon: 0 }))).toBeNull();
});

it('reuses the Earth data but refreshes the allocation after each slot boundary', async () => {
  const last = {
    buf: new Float32Array([6900, 0, 0, 0, 0, 0]),
    tMs: 1000,
    aboveHorizon: 1,
    candidateCount: 1,
    candidates: [],
    watched: null,
  };
  const fetcher = vi.fn(() => Promise.resolve(Response.json([])));
  const solve = vi.fn((request: LadderRequest) => computeLadder(request.input));
  class LocalWorker {
    onmessage?: (event: { data: LadderResponse }) => void;
    postMessage(request: LadderRequest) {
      this.onmessage?.({ data: { id: request.id, ladder: solve(request), ms: 1 } });
    }
  }
  vi.stubGlobal('Worker', LocalWorker);
  vi.stubGlobal('fetch', fetcher);
  try {
    const model = new Understand({ last, count: 1, meta: { count: 1, buildMs: 0 } }, { nodes: [] }, '/');
    model.assumptions = A;
    await model.setPlace({ lat: 0, lon: 0, label: 'point', precision: 'point' });
    expect(solve).toHaveBeenCalledTimes(1);
    const reads = fetcher.mock.calls.length;
    for (const time of [2000, 14999, 15000, 15500, 30000]) {
      last.tMs = time;
      model.onTick(time);
    }
    expect(solve).toHaveBeenCalledTimes(3);
    expect(model.positionsMs).toBe(30000);
    expect(fetcher).toHaveBeenCalledTimes(reads);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('estimates proxy demand as 1% of the estimated residents at 5 Mbps', async () => {
  const id = homeId({ lat: -1.2921, lon: 36.8219 });
  const neighbour = gridDisk(id, 1).find((c) => c !== id)!;
  const far = gridDisk(id, 9).find((c) => !gridDisk(id, 8).includes(c))!;
  const shards = [...new Set(gridDisk(id, 8).map((c) => cellToParent(c, 0)))];
  const rows = [
    [id, 'KEN', 2000],
    [neighbour, 'KEN', 300],
    [neighbour, 'TZA', 100],
    [far, 'KEN', 9000],
  ];
  vi.stubGlobal('fetch', (url: string) =>
    Promise.resolve(Response.json(url.endsWith('index.json') ? { shards } : url.includes(shards[0]!) ? rows : [])),
  );
  try {
    const region = (await worldGround('/', id))!;
    expect(region.proxy).toBe(true);
    expect(region.demand).toEqual({ takeRate: 0.01, mbpsPerTerminal: 5 });
    const demand = Object.fromEntries(region.cells.map((c) => [c.h3, [c.population, c.demandMbps]]));
    expect(demand).toEqual({ [id]: [2000, 100], [neighbour]: [400, 20] });
  } finally {
    vi.unstubAllGlobals();
  }
});

it('reads the stable set at the what-if mask', async () => {
  // A satellite at 550 km on the equator, 11° of arc east of the place and moving east at the circular Earth-fixed
  // rate: below 25° (8.45° of arc) and above 15° (12.22°) and 10° (14.96°).
  const R = 6378.137 + 550,
    rate = Math.sqrt(398600.4418 / R ** 3) - 7.292115e-5,
    a = (11 * Math.PI) / 180;
  const buf = Float32Array.of(R * Math.cos(a), R * Math.sin(a), 0, -rate * R * Math.sin(a), rate * R * Math.cos(a), 0);
  const last = { buf, tMs: 1000, aboveHorizon: 1, candidateCount: 0, candidates: [], watched: null };
  class LocalWorker {
    onmessage?: (event: { data: LadderResponse }) => void;
    postMessage(request: LadderRequest) {
      this.onmessage?.({ data: { id: request.id, ladder: computeLadder(request.input), ms: 1 } });
    }
  }
  vi.stubGlobal('Worker', LocalWorker);
  vi.stubGlobal('fetch', () => Promise.resolve(Response.json([])));
  try {
    const model = new Understand({ last, count: 1, meta: { count: 1, buildMs: 0 } }, { nodes: [] }, '/');
    model.assumptions = A;
    await model.setPlace({ lat: 0, lon: 0, label: 'point', precision: 'point' });
    expect([...model.input!.staySlots!.keys()]).toEqual([]);
    model.setWhatIf({ maskDeg: 15 });
    // at 0.0585505°/s the 15° line (12.22° of arc) is 20.9 s away: one whole slot; the 10° line is 67.6 s away: four
    expect([...model.input!.staySlots!]).toEqual([[0, 1]]);
    model.setWhatIf({ maskDeg: 10 });
    expect([...model.input!.staySlots!]).toEqual([[0, 4]]);
  } finally {
    vi.unstubAllGlobals();
  }
});
