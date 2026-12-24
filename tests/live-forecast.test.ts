import { readFileSync } from 'node:fs';
import { it, expect, vi } from 'vitest';
import type { AssumptionSet, RegionCell } from '../src/engine/network/ladder';
import { computeLadder } from '../src/engine/network/ladder';
import type { LadderRequest, LadderResponse } from '../src/engine/network/ladder-worker';
import type { CountryCells } from '../src/engine/network/country';
import { gatewayCatalogue } from '../scripts/france';
import { forecast } from '../src/engine/network/forecast';
import { readFleet } from '../src/engine/fleet/format';
import { satrecFromFleet, sat, jdFromDate } from '../src/engine/orbital/sgp4';
import { eciToEcef, gmst, lookAngles } from '../src/engine/orbital/frames';
import { Continuity } from '../src/engine/continuity';
import { nextSlot, sampledLink, SLOT_MS, type Assignment, type SlotState } from '../src/engine/slot';
import { homeId, neighbourhood } from '../src/app/local-ground';
import { Understand, type RegionFile } from '../src/app/understand';

const data = <T>(path: string) => JSON.parse(readFileSync('public/data/' + path + '.json', 'utf8')) as T;
const fleet = readFleet(Uint8Array.from(readFileSync('public/data/fleet.bin')).buffer);
const records = Array.from({ length: fleet.count }, (_, i) => satrecFromFleet(fleet, i));
const start = Math.ceil(fleet.buildMs / SLOT_MS) * SLOT_MS;

/** The orbital worker's tick: Earth-fixed position and velocity for every satellite. */
function tick(ms: number): Float32Array {
  const date = new Date(ms),
    theta = gmst(jdFromDate(date));
  const buf = new Float32Array(fleet.count * 6).fill(NaN);
  records.forEach((rec, i) => {
    const pv = sat.propagate(rec, date);
    if (!pv) return;
    const { x, y, z } = pv.position;
    const e = eciToEcef([x, y, z], [pv.velocity.x, pv.velocity.y, pv.velocity.z], theta);
    buf.set([...e.r, ...e.v], i * 6);
  });
  return buf;
}

/** The sky list the feed sends: satellites above 25°, highest first. */
function sky(buf: Float32Array, place: { lat: number; lon: number }) {
  const out = [];
  for (let i = 0; i < fleet.count; i++) {
    const la = lookAngles(place.lat, place.lon, [buf[i * 6]!, buf[i * 6 + 1]!, buf[i * 6 + 2]!]);
    if (la.el >= 25) out.push({ i, el: la.el, az: la.az, range: la.range, altKm: 550, stable: false });
  }
  return out.sort((a, b) => b.el - a.el);
}

class LocalWorker {
  onmessage?: (event: { data: LadderResponse }) => void;
  postMessage(request: LadderRequest) {
    this.onmessage?.({ data: { id: request.id, ladder: computeLadder(request.input), ms: 1 } });
  }
}

/** The live view's loop over ten minutes, wired as `main.ts` wires it: the journey picks the slot from the latest
 * assignment and samples the history, then the model solves at each boundary from the slot on screen. Ticks come
 * every 3 s; the fleet moves only at boundaries here because nothing reads positions inside a slot. */
async function live(place: { lat: number; lon: number }, region: RegionFile) {
  const last = { buf: tick(start), tMs: start, aboveHorizon: 0, candidateCount: 0, candidates: [], watched: null };
  const meta = { count: fleet.count, buildMs: fleet.buildMs };
  const model = new Understand({ last, count: fleet.count, meta }, { nodes: gatewayCatalogue() }, '/');
  model.assumptions = data<AssumptionSet>('assumptions/gen2-public-2026-10');
  let assignment: Assignment | null | undefined;
  model.onChange = (l) => {
    assignment = model.assignment(l);
  };
  await model.setPlace({ ...place, label: 'test', precision: 'point' });
  model.region = region; // what setPlace loads in the browser
  model.recompute(true);
  const history = new Continuity();
  const links: (number | null | undefined)[] = [];
  let slot: SlotState | null = null;
  for (let k = 0; k < 40; k++) {
    last.buf = tick(start + k * SLOT_MS);
    const candidates = sky(last.buf, place);
    for (let ms = 0; ms < SLOT_MS; ms += 3000) {
      last.tMs = start + k * SLOT_MS + ms;
      slot = nextSlot(slot, candidates, last.tMs, assignment);
      const link = sampledLink(slot, assignment);
      if (link !== undefined) history.sample(last.tMs, link);
      model.onTick(last.tMs, slot);
      if (ms === 12000) links.push(link);
    }
  }
  return { history, links };
}

const france = data<{ cells: CountryCells }>('countries/FRA').cells;
const rural = { lat: 46.0, lon: 2.0 };
const cases = [
  {
    name: 'a sparse cell in rural France',
    place: rural,
    region: () => neighbourhood({ ...france, iso3: 'FRA', name: 'France' }, homeId(rural))!,
  },
  {
    name: 'a dense cell in Paris',
    place: { lat: 48.8566, lon: 2.3522 },
    region: () => ({ ...data<RegionFile>('regions/paris'), name: 'paris' }),
  },
];

it.each(cases)(
  'counts the same handovers live as the 10-minute forecast for $name',
  async ({ place, region }) => {
    const file = region();
    const cells: RegionCell[] = file.cells;
    const input = {
      place,
      homeH3: homeId(place),
      region: cells,
      positions: new Float32Array(),
      count: fleet.count,
      gateways: gatewayCatalogue(),
      assumptions: data<AssumptionSet>('assumptions/gen2-public-2026-10'),
      whatIf: { maskDeg: 25, disabledGateways: new Set<string>(), demandMultiplier: 1 },
    };
    const forecastLinks: (number | null)[] = [];
    const result = forecast({ fleet, input, cells, start }, (base) => forecastLinks.push(base.active ?? null));
    vi.stubGlobal('Worker', LocalWorker);
    vi.stubGlobal('fetch', () => Promise.resolve(Response.json([])));
    try {
      const { history, links } = await live(place, file);
      expect(links).toEqual(forecastLinks);
      expect(history.handovers).toBe(result.base.switches);
      expect(history.outageMs).toBe(forecastLinks.filter((x) => x === null).length * SLOT_MS);
      // the window is long enough to contain handovers at all
      expect(result.base.switches).toBeGreaterThanOrEqual(2);
    } finally {
      vi.unstubAllGlobals();
    }
  },
  180000,
);
