/** The Fleet Office sections of the Fleet pane: filed plan against today, and for the selected shell its planes,
 * decay times and a synthetic replenishment horizon. Every number is labelled observed, filed, modeled or synthetic. */
import type { FamilyRow, ShellDetail } from '../app/fleet-office';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const years = (days: number) =>
  days === Infinity ? '> 200 years' : days > 730 ? `${(days / 365.25).toFixed(1)} years` : `${Math.round(days)} days`;

export function renderPlan(rows: FamilyRow[]): void {
  if (!rows.some((r) => r.filed.length)) {
    $('fo-plan').textContent = 'The filed-plan file did not load; only today’s elements are shown above.';
    return;
  }
  $('fo-plan').innerHTML =
    `<table class="fo"><thead><tr><th>incl.</th><th>filed</th><th>in today's elements</th></tr></thead><tbody>` +
    rows
      .map((r) => {
        const filed = r.filed.length
          ? r.filed
              .map(
                (p) =>
                  `<span title="${p.source}">${p.planes}×${p.perPlane} at ${p.altKm} km${p.confidence !== 'published' ? ' <span class="tag">inferred</span>' : ''}</span>`,
              )
              .join('<br>')
          : '<span class="dim">none in this plan</span>';
        return `<tr><td class="mono">${r.inclDeg.toFixed(1)}°</td><td class="small">${filed}${r.filedTotal ? `<br><b>${r.filedTotal.toLocaleString()}</b>` : ''}</td><td class="mono">${r.observed.toLocaleString()}${r.filedTotal ? ` <span class="dim">(${Math.round((100 * r.observed) / r.filedTotal)}%)</span>` : ''}</td></tr>`;
      })
      .join('') +
    '</tbody></table>';
}

/** One cell per plane, filled by its count against the fullest plane. */
function planeStrip(d: ShellDetail): string {
  const max = Math.max(1, ...d.planes.map((p) => p.count));
  const n = d.planes.length;
  const w = 300 / Math.max(1, n);
  return d.planes
    .map((p, k) => {
      const h = (28 * p.count) / max;
      return `<rect x="${(k * w).toFixed(2)}" y="${(30 - h).toFixed(1)}" width="${Math.max(0.6, w - 0.6).toFixed(2)}" height="${h.toFixed(1)}" class="plane"><title>RAAN ${p.raanDeg.toFixed(1)}° · ${p.count} satellites · spread ${p.spreadDeg.toFixed(2)}°</title></rect>`;
    })
    .join('');
}

/** The synthetic horizon as a line chart: on station, raising, with the target as a rule. */
function horizonChart(d: ShellDetail): string {
  const H = 90,
    W = 300;
  const max = Math.max(d.target, ...d.horizon.map((m) => m.onStation + m.raising)) * 1.05;
  const x = (m: number) => (m / 60) * W;
  const y = (v: number) => H - (v / max) * H;
  const line = (f: (m: ShellDetail['horizon'][number]) => number) =>
    d.horizon.map((m, k) => `${k ? 'L' : 'M'}${x(m.month).toFixed(1)},${y(f(m)).toFixed(1)}`).join('');
  return `<line x1="0" x2="${W}" y1="${y(d.target).toFixed(1)}" y2="${y(d.target).toFixed(1)}" class="target"/>
<path d="${line((m) => m.onStation)}" class="on"/><path d="${line((m) => m.raising)}" class="raising"/>
<text x="4" y="${Math.max(9, y(d.target) - 3).toFixed(1)}" class="lbl">target ${d.target.toLocaleString()}</text>
<text x="${W - 4}" y="${H - 4}" text-anchor="end" class="lbl">60 months · synthetic</text>`;
}

function insertionLife(d: { solarMinDays: number; meanDays: number }): string {
  return Math.abs(d.solarMinDays - d.meanDays) < 1
    ? `${years(d.meanDays)} (below 300 km the model uses the mean-activity table, so the two agree)`
    : `${years(d.solarMinDays)} near solar minimum and ${years(d.meanDays)} at mean activity`;
}

export function renderShell(
  d: ShellDetail | null,
  on: { cadence: (v: number | null) => void; batch: () => void },
): void {
  $('fo-shell').hidden = !d;
  if (!d) return;
  $('fo-shell-title').textContent = `${d.shell.inclDeg.toFixed(1)}° shell, median ${d.medianAltKm} km`;
  $('fo-planes').innerHTML = planeStrip(d);
  const counts = d.planes.map((p) => p.count).sort((a, b) => a - b);
  $('fo-planes-line').textContent =
    `${d.planes.length} planes at a common epoch (J2 nodal drift applied), median ${counts[Math.floor(counts.length / 2)] ?? 0} satellites per plane; ${d.onStation.toLocaleString()} on station, ${d.offStation.toLocaleString()} raising, lowering or decaying.` +
    (d.maxSpreadDeg > 2
      ? ` Some groups span up to ${d.maxSpreadDeg.toFixed(1)}°, wider than one plane keeps: neighbouring planes merge here, so the count is a lower bound.`
      : '');
  const [here, insertion] = d.decay;
  $('fo-decay').textContent =
    `Without propulsion, a satellite at ${here!.altKm} km would fall in about ${years(here!.solarMinDays)} near solar minimum and ${years(here!.meanDays)} at mean activity; one at the ${insertion!.altKm} km insertion altitude in ${insertionLife(insertion!)}. Raising from ${insertion!.altKm} km takes about ${Math.round(d.raisingDays)} days. Modeled: exponential thermosphere, assumed ballistic coefficient.`;
  const cad = $<HTMLSelectElement>('fo-cadence');
  cad.onchange = () => on.cadence(cad.value === '' ? null : Number(cad.value));
  $('fo-horizon').innerHTML = horizonChart(d);
  const end = d.horizon.at(-1)!;
  $('fo-horizon-line').textContent =
    `Synthetic, not a forecast: ${d.cadence.toFixed(2)} launches a month to this shell (steady: ${d.steady.toFixed(2)}) leave ${Math.round(end.onStation).toLocaleString()} on station after five years; ${Math.round(end.retired).toLocaleString()} retired at design life and ${Math.round(end.failed).toLocaleString()} failed on the way.`;
  $<HTMLButtonElement>('fo-batch').onclick = on.batch;
}
