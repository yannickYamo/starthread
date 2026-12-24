import { localOutcome, share } from './coverage';
import type { RegionFile, Understand } from '../app/understand';
import { density } from '../app/local-ground';
import type { Ladder } from '../engine/network/ladder';

const el = (id: string) => document.getElementById(id)!;

/** The place card's three answers, and the Why pane's local figures, from one solved slot. */
export function showLocal(ladder: Ladder | null, model: Understand): void {
  const time = model.positionsMs;
  showSource(ladder, model);
  el('local-results').classList.toggle('no-local', !!ladder && !ladder.local);
  el('traffic-mix').textContent = '';
  el('local-impact').textContent = '';
  const cell = ladder?.local;
  el('cell-strip').hidden = !ladder;
  el('cell-figures').hidden = true;
  el('cell-outcome').textContent = ladder ? 'No population data for this place' : '';
  el('place-verdict').textContent = verdict(ladder);
  const { failures, samples } = model.capacityHistory.record(time, ladder?.feasible ? (cell?.met ?? null) : null);
  el('capacity-history').textContent = samples
    ? `${failures} of ${samples} sampled slots with demand but no allocation`
    : 'No demand samples';
  const stamp = new Date(time).toISOString().slice(0, 19).replace('T', ' ') + ' UTC';
  el('cell-info').textContent = ladder ? 'Local population unavailable · ' + stamp : '';
  if (!cell) return;
  showCapacity(ladder, cell, model.region?.demand.takeRate ?? 0);
  el('cell-info').textContent = `H3 · R5 · ${cell.h3} · ${cell.population.toLocaleString()} people · ${stamp}`;
  showMix(cell);
}

/** The card states the met share once; a sentence replaces the figures only when there is no share to read. */
function showCapacity(ladder: Ladder, cell: NonNullable<Ladder['local']>, takeRate: number) {
  const unknown = ladder.feasible === 0 && ladder.eligible > 0;
  const outcome = unknown ? 'No route in our gateway data · service unknown' : localOutcome(cell.met);
  const figures = !unknown && cell.met !== null && cell.met > 0;
  el('cell-figures').hidden = !figures;
  el('cell-outcome').textContent = figures ? '' : outcome;
  el('cell-met').textContent = share(cell.met);
  el('cell-density').textContent = density(cell.h3, cell.population).toLocaleString(undefined, {
    maximumFractionDigits: 0,
  });
  const serving = cell.satellites.length;
  el('cell-sats').textContent = String(serving);
  el('cell-sats-noun').textContent = serving === 1 ? 'satellite serves' : 'satellites serve';
  const terminals = (cell.population * takeRate).toLocaleString(undefined, { maximumFractionDigits: 0 });
  el('local-impact').textContent =
    `${cell.population.toLocaleString()} residents → ${terminals} modeled subscriptions at ` +
    `${(takeRate * 100).toLocaleString()}% assumed take-up. ${outcome}.`;
}

export function regionDescription(region: RegionFile | null): string {
  if (!region) return 'Point simulation only · No regional demand data';
  return `${region.name} · ${region.cells.length} cells · ${region.demand.takeRate * 100}% assumed take-up · ${region.source.name.split(',')[0]} (${region.source.licence})`;
}

function showMix(cell: NonNullable<Ladder['local']>) {
  if (cell.traffic) {
    const mix = cell.traffic;
    const sum = mix.residential + mix.enterprise + mix.maritime + mix.aviation;
    el('traffic-mix').textContent = sum
      ? Object.entries(mix)
          .map(([k, v]) => k + ' ' + ((100 * v) / sum).toFixed(1) + '%')
          .join(' · ')
      : 'No demand';
  }
}

/** The answer in words, in the project's vocabulary: "can be served", never "is served". */
export function verdict(ladder: Ladder | null): string {
  if (!ladder) return 'Reading the sky…';
  if (!ladder.eligible) return 'No satellite in view right now';
  if (!ladder.feasible) return 'In view · service unknown here';
  const met = ladder.local?.met;
  if (met === undefined || met === null) return 'In view, with a route to the ground';
  if (met >= 1 - 1e-9) return 'Can be served · demand met';
  if (met > 0) return 'Can be served · congested';
  return 'In view · no capacity this slot';
}

function showSource(ladder: Ladder | null, model: Understand) {
  el('cell-source').hidden = !ladder?.local;
  el('cell-source').textContent = model.region?.proxy ? 'Estimated population · night-light proxy' : 'GHSL population';
  const route = ladder?.feasible;
  el('cell-route').textContent = !ladder
    ? ''
    : route
      ? ` · ${route} with a gateway route`
      : ladder.eligible
        ? ' · none with a route in our gateway data'
        : '';
}
