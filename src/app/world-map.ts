import { cellToBoundary, cellToParent } from 'h3-js';
import { makeCells } from '../scene/cells';
import type { CountryCells, CountryResult } from '../engine/network/country';
import type { CountryRequest, CountryResponse } from '../engine/network/country-worker';
import { worldCells, mapTotals } from '../engine/world';
import type { Explorer } from './explorer';
import type { FleetFeed } from './fleet';
import type { OrbitalScene } from './scene';
import type { Journey } from './journey';
import { readRows } from './world-ground';

const el = (id: string) => document.getElementById(id)!;
const style = { zero: '#667786', low: '#9186bb', high: '#47dfc1', alphaLow: 0.85, alphaHigh: 0.65 };

export function bindWorld(scene: OrbitalScene, feed: FleetFeed, explorer: Explorer, journey: Journey) {
  const overlay = makeCells();
  scene.scene.add(overlay.mesh);
  const status = el('world-status');
  const run = el('world-run') as HTMLButtonElement;
  const level = el('world-level') as HTMLSelectElement;
  let current: { cells: CountryCells; result: CountryResult } | null = null;
  let worker: Worker | null = null;
  let generation = 0;
  function clear() {
    generation++;
    worker?.terminate();
    worker = null;
    current = null;
    overlay.clear();
    status.textContent = '';
    run.disabled = false;
    level.hidden = true;
    el('country-study').hidden = false;
    el('world-key').hidden = true;
    el('world-clear').hidden = true;
  }
  const paint = () => paintWorld(overlay, current, level);
  function fail() {
    clear();
    status.textContent = 'Map unavailable. Try again.';
  }
  async function start() {
    clear();
    explorer.countryRun.clear();
    const id = generation;
    run.disabled = true;
    el('country-study').hidden = true;
    el('world-clear').hidden = false;
    status.textContent = 'Preparing global demand…';
    try {
      const input = await worldInput(feed, explorer);
      if (id !== generation) return;
      worker = new Worker(new URL('../engine/network/country-worker.ts', import.meta.url), { type: 'module' });
      worker.onerror = worker.onmessageerror = () => {
        if (id === generation) fail();
      };
      worker.onmessage = ({ data }: MessageEvent<CountryResponse>) => {
        if (id !== generation) return;
        if (data.type === 'error') return fail();
        if (data.type === 'progress') {
          const stage = data.stage === 'links' ? 'Finding links…' : 'Allocating capacity…';
          status.textContent = `${stage} ${Math.round((data.done / Math.max(1, data.total)) * 100)}%`;
          return;
        }
        worker?.terminate();
        worker = null;
        current = { cells: input.request.input.cells, result: data.result };
        run.disabled = false;
        status.textContent = `${input.stamp} UTC · ${input.request.input.assumptions.id}`;
        level.hidden = false;

        paint();
        journey.orbit.setView(14000);
      };
      worker.postMessage(input.request);
    } catch {
      if (id === generation) fail();
    }
  }
  bindControls(run, level, start, paint, clear);
  return clear;
}

function bindControls(
  run: HTMLButtonElement,
  level: HTMLSelectElement,
  start: () => Promise<void>,
  paint: () => void,
  clear: () => void,
) {
  run.onclick = () => void start();
  level.onchange = paint;
  el('world-clear').onclick = clear;
  for (const id of ['country-pick', 'country-run-btn', 'country-layer', 'another', 'sheet-open'])
    el(id).addEventListener(id === 'country-pick' ? 'change' : 'click', clear, true);
}

async function worldInput(feed: FleetFeed, explorer: Explorer) {
  await explorer.understand.ready;
  const rows = await readRows(import.meta.env.BASE_URL + 'data/world/r3.json');
  const last = feed.last;
  const assumptions = explorer.understand.assumptions;
  if (!last || !assumptions) throw Error('No fleet or assumptions');
  const request: CountryRequest = {
    id: 1,
    input: {
      cells: worldCells(rows, last.tMs),
      positions: last.buf,
      count: feed.count,
      gateways: explorer.understand.gatewaySites(),
      assumptions,
      options: {
        priority: 'demand',
        demandModel: 'population',
        popMin: 0,
        popMax: null,
        takeRate: 0.01,
        mbpsPerTerminal: 5,
        maskDeg: 25,
        noUmfus: false,
      },
    },
  };
  return { request, stamp: new Date(last.tMs).toISOString().slice(0, 19).replace('T', ' ') };
}
function paintWorld(
  overlay: ReturnType<typeof makeCells>,
  current: { cells: CountryCells; result: CountryResult } | null,
  level: HTMLSelectElement,
) {
  if (!current) return;
  const values = mapTotals(current.cells, current.result, Number(level.value));
  // Paint only modeled footprints, even when several regions share a parent colour.
  const ids = Array.from(current.result.cellIndex, (i) => current.cells.h3[i]!);
  const shapes = ids.map((id) => ({ boundary: cellToBoundary(id), background: false }));
  const colors = ids.map((id) => {
    const v = values.get(cellToParent(id, Number(level.value)))!;
    return v.served / v.demand;
  });
  overlay.set(shapes, Float32Array.from(colors), null, style);
  el('world-key').hidden = false;
}
