import { franceGroups } from '../app/france';
import { countryCsv } from '../engine/network/country-csv';
import { mbps, areaOutcomes, metricRows, overTimeLine, outcomeLine, runCaveat } from '../app/country-view';
import type { CountryCells, CountryResult, RunOptions } from '../engine/network/country';
import type { OverTime } from '../engine/network/country-time';
const $ = (id: string) => document.getElementById(id)!;
export function renderResult(
  l: { result: CountryResult & { overTime?: OverTime }; options: RunOptions },
  cells?: CountryCells,
): void {
  const m = l.result.metrics;
  const rows = m.candidateCells ? metricRows(m, l.options) : [];
  const profile = l.options.profileTime !== undefined && !l.result.overTime && m.candidateCells > 0;
  if (profile) {
    const traffic = rows[0]!;
    traffic.label = 'allocated / requested';
    traffic.value = mbps(m.capacityUsedMbps) + ' of ' + mbps(m.demandMbps);
  }
  showBreakdown(l.result, l.options);
  const fill = (id: string, part: typeof rows) =>
    $(id).replaceChildren(
      ...part.flatMap((r) => {
        const dt = document.createElement('dt');
        dt.textContent = r.label;
        const dd = document.createElement('dd');
        dd.textContent = r.value;
        return [dt, dd];
      }),
    );
  fill(
    'country-results',
    rows.filter((r) => !r.more),
  );
  fill(
    'country-results-more',
    rows.filter((r) => r.more),
  );
  const t = l.result.overTime;
  $('country-outcome').textContent = t ? overTimeLine(t) : outcomeLine(l.result.metrics, l.options);
  $('country-caveat').textContent = profile
    ? 'One snapshot · ' +
      (m.neighbours ? 'neighbours compete' : 'country alone') +
      ' · simulated traffic, not measured availability'
    : runCaveat(m.neighbours !== null, t);
  if (cells?.iso3 === 'FRA' && profile) {
    const groups = franceGroups(cells, l.result);
    document.getElementById('country-caveat')!.textContent +=
      ' · Areas fully met (including overseas) ' +
      Object.entries(groups)
        .map(([name, g]) => name + ' ' + g.full + '/' + g.areas)
        .join(' · ');
  }
  const output = $('country-output');
  const firstDisplay = output.hidden;
  output.hidden = false;
  // A long settings form can push the answer below the fold. Leave other tabs and layer switches alone.
  if (firstDisplay && output.getClientRects().length) output.scrollIntoView({ block: 'nearest' });
}

export function downloadCountry(cells: CountryCells, result: CountryResult): void {
  const blob = new Blob([countryCsv(cells, result)], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `starthread-${cells.iso3.toLowerCase()}-cells.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function showBreakdown(r: CountryResult & { overTime?: OverTime }, o: RunOptions) {
  const box = $('country-breakdown');
  box.hidden = !!r.overTime || o.demandModel !== 'population' || !r.metrics.candidateCells;
  if (box.hidden) return;
  const { full, partial, none } = areaOutcomes(r);
  const groups = [
    ['Full', full],
    ['Partial', partial],
    ['None', none],
  ] as const;
  const bar = box.querySelector('.bar')!;
  const labels = box.querySelector('.area-counts')!;
  bar.replaceChildren();
  labels.replaceChildren();
  for (const [label, n] of groups) {
    const segment = document.createElement('span');
    segment.style.flex = String(n);
    bar.append(segment);
    const item = document.createElement('span');
    item.textContent = label + ' · ' + n.toLocaleString();
    labels.append(item);
  }
  const waiting = r.metrics.eligibleCells - r.metrics.coveredCells;
  const priority = o.priority === 'demand' ? 'Largest requests go first. ' : '';
  $('country-explain').textContent =
    priority +
    (waiting > 0 ? waiting.toLocaleString() + ' areas had an eligible satellite but received no allocation.' : '') +
    ' Use the 90-minute run to check for repeated gaps.';
}
