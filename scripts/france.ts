import { franceGroups } from '../src/app/france';
/** Offline France case study. The app refreshes the fleet, so print the input identity with every replay. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import type { GroundDataset } from '../src/app/ground-network';
import { readFleet } from '../src/engine/fleet/format';
import { eciToEcef, gmst } from '../src/engine/orbital/frames';
import { satrecFromFleet, sat, jdFromDate } from '../src/engine/orbital/sgp4';
import { runCountry, type CountryInput, type CountryCells, type SurroundCells } from '../src/engine/network/country';
import { filedKaUplinkGHz } from '../src/engine/network/spectrum';
import { areaOutcomes } from '../src/app/country-view';

const data = <T>(key: string) => JSON.parse(readFileSync('public/data/' + key + '.json', 'utf8')) as T;
const original = 'd5e031d38ddcc739bea1f36bd28990a8b7d0964bc769fcfe24bec1866794d56e';

export function gatewayCatalogue() {
  const sites = ['ground', 'ground-fcc', 'ground-regulators']
    .flatMap((file) => data<GroundDataset>(file).nodes)
    .filter((n) => (n.operator ?? 'SpaceX') === 'SpaceX');
  const replaced = new Set(sites.flatMap((n) => n.supersedes ?? []));
  return sites
    .filter((n) => n.kind === 'gateway' && !replaced.has(n.id))
    .map((n) => ({
      ...n,
      dishes: n.dishes || (n.antennas ?? []).reduce((a, x) => a + x.count, 0),
      kaUpGHz: filedKaUplinkGHz(n.frequencies),
    }));
}

function propagate(fleet: ReturnType<typeof readFleet>, date: Date) {
  const positions = new Float32Array(fleet.count * 6).fill(NaN);
  const theta = gmst(jdFromDate(date));
  for (let i = 0; i < fleet.count; i++) {
    const pv = sat.propagate(satrecFromFleet(fleet, i), date);
    if (!pv) continue;
    const { x, y, z } = pv.position;
    const v = pv.velocity;
    const state = eciToEcef([x, y, z], [v.x, v.y, v.z], theta);
    positions.set(state.r, i * 6);
    positions.set(state.v, i * 6 + 3);
  }
  return positions;
}

function measure(input: CountryInput) {
  const result = runCountry(input);
  const { demandMbps, capacityUsedMbps, candidateCells, eligibleCells, coveredCells, servedFraction } = result.metrics;
  const { full, partial, none } = areaOutcomes(result);
  assert.equal(full + partial + none, candidateCells);
  assert.equal(full + partial, coveredCells);
  assert(coveredCells <= eligibleCells);
  assert(Math.abs(result.served.reduce((sum, value) => sum + value, 0) - capacityUsedMbps) < 1e-5);
  assert(servedFraction !== null && Math.abs(servedFraction - capacityUsedMbps / demandMbps) < 1e-10);
  return {
    neighbours: !!input.surround,
    geography: franceGroups(input.cells, result),
    demandMbps,
    capacityUsedMbps,
    servedFraction,
    candidateCells,
    eligibleCells,
    full,
    partial,
    none,
  };
}

export function replayFrance() {
  const bytes = readFileSync('public/data/fleet.bin');
  const hash = createHash('sha256').update(bytes).digest('hex');
  const fleet = readFleet(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
  const date = hash === original ? new Date('2026-12-23T20:53:25.500Z') : new Date(fleet.buildMs);
  const input: CountryInput = {
    cells: data<{ cells: CountryCells }>('countries/FRA').cells,
    positions: propagate(fleet, date),
    count: fleet.count,
    gateways: gatewayCatalogue(),
    assumptions: data('assumptions/gen2-public-2026-10'),
    options: {
      profileTime: date.getTime(),
      priority: 'demand',
      demandModel: 'population',
      popMin: 0,
      popMax: null,
      takeRate: 0.01,
      mbpsPerTerminal: 5,
      maskDeg: 25,
      noUmfus: false,
    },
  };
  const shared = measure({ ...input, surround: data<{ cells: SurroundCells }>('countries/FRA.surround').cells });
  const alone = measure(input);
  return { fleetSha256: hash, originalFleet: hash === original, utc: date.toISOString(), shared, alone };
}
