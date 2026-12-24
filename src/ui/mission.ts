/** The Mission pane: levers, the run's metrics with deltas, the relaxation bars, the robustness line, the brief and
 * the contract check. Pure rendering over a model the app builds; every number comes from the engine. */
import type { Diagnosis, Outcome } from '../engine/network/diagnose';
import type { Mission } from '../app/missions';
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

export interface Fairness {
  cellsReached: number;
  cellsTotal: number;
  jain: number;
}

export interface MissionModel {
  missions: Mission[];
  missionId: string;
  question: string | null;
  regionLine: string;
  leverLines: string[];
  candidates: { id: string; name: string }[];
  routed: { id: string; name: string }[];
  running: boolean;
  progress: string;
  baseline: Outcome | null;
  scenario: Outcome | null;
  baselineFairness: Fairness | null;
  scenarioFairness: Fairness | null;
  diagnosis: Diagnosis | null;
  contract: { text: string; verdict: 'met' | 'not met' | 'not testable' }[];
  slotLine: string;
  /** the region view (from above) is on */
  overview: boolean;
  windowLine: string | null;
  routeLine: string | null;
}

export interface MissionHandlers {
  mission: (id: string) => void;
  lever: () => void;
  run: () => void;
  diagnose: () => void;
  cancel: () => void;
  wipe: (x: number) => void;
  export: () => void;
  view: () => void;
}

const fmt = (x: number | null) => (x === null ? '—' : `${(100 * x).toFixed(0)}%`);
const delta = (a: number | null, b: number | null) =>
  a === null || b === null ? '' : ` (${b - a >= 0 ? '+' : ''}${(100 * (b - a)).toFixed(1)} pts)`;

function metricsRows(b: Outcome, s: Outcome | null, fb: Fairness | null, fs: Fairness | null): string {
  const row = (k: string, bv: string, sv: string) => `<dt>${k}</dt><dd class="mono">${bv}${s ? ` → ${sv}` : ''}</dd>`;
  return [
    row('visible', String(b.visible), String(s?.visible ?? '')),
    row('eligible', String(b.eligible), String(s?.eligible ?? '')),
    row('feasible', String(b.feasible), String(s?.feasible ?? '')),
    row('allocated', String(b.allocated), String(s?.allocated ?? '')),
    row('region served', fmt(b.served), s ? fmt(s.served) + delta(b.served, s.served) : ''),
    ...(fb
      ? [
          row(
            'cells reached',
            `${fb.cellsReached} of ${fb.cellsTotal}`,
            fs ? `${fs.cellsReached} of ${fs.cellsTotal}` : '',
          ),
          row('fairness (Jain)', fb.jain.toFixed(2), fs ? fs.jain.toFixed(2) : ''),
        ]
      : []),
  ].join('');
}

/** Hand-drawn-style bars: baseline, each relaxation, the best pair. */
function bars(d: Diagnosis): string {
  const rows = [
    { label: 'baseline', v: 0, pair: false },
    ...d.single.map((r) => ({ label: r.label, v: r.deltaPp ?? 0, pair: false })),
    ...(d.pair ? [{ label: d.pair.label, v: d.pair.deltaPp ?? 0, pair: true }] : []),
  ];
  const max = Math.max(1, ...rows.map((r) => Math.abs(r.v)));
  const h = 18,
    x0 = 150,
    w = 160;
  const svg = rows
    .map((r, i) => {
      const y = 8 + i * (h + 3);
      const len = (Math.abs(r.v) / max) * w;
      const x = r.v >= 0 ? x0 : x0 - len;
      return `<text x="${x0 - 6}" y="${y + 13}" text-anchor="end" class="bar-label">${r.label}</text>
<rect x="${x}" y="${y}" width="${len}" height="${h - 4}" rx="2" class="bar${r.pair ? ' pair' : ''}${r.v < 0 ? ' neg' : ''}"></rect>
<text x="${x0 + (r.v >= 0 ? len : -len) + (r.v >= 0 ? 4 : -4)}" y="${y + 13}" text-anchor="${r.v >= 0 ? 'start' : 'end'}" class="bar-value">${r.v >= 0 ? '+' : ''}${r.v.toFixed(1)}</text>`;
    })
    .join('\n');
  return `<g>${svg}</g>`;
}

function robustnessLine(d: Diagnosis): string {
  const name = (k: string | null) => (k === null ? 'nothing' : (d.single.find((r) => r.key === k)?.label ?? k));
  const per = d.sets.map((s) => `${s.assumptionSet}: ${name(s.preferred)}`).join(' · ');
  const verdict =
    d.robustness === 'robust'
      ? `same preferred intervention under all ${d.sets.length} sets`
      : d.robustness === 'sensitive'
        ? 'sensitive to assumptions: the preferred intervention differs by set'
        : d.robustness === 'no-gain'
          ? 'no relaxation gains under any set'
          : 'one set only';
  return `${verdict} — ${per}`;
}

function bindMissionControls(m: MissionModel, on: MissionHandlers) {
  const pick = $<HTMLSelectElement>('mission-pick');
  if (pick.options.length !== m.missions.length + 1) {
    pick.replaceChildren(
      new Option('free scenario', ''),
      ...m.missions.map((x) => new Option(`${x.title} · ${x.place.label}`, x.id)),
    );
    pick.onchange = () => on.mission(pick.value);
  }
  pick.value = m.missionId;
  $('mission-empty').hidden = m.baseline !== null;
  $('mission-body').hidden = m.baseline === null;
  $('mission-question').hidden = !m.question;
  $('mission-question').textContent = m.question ?? '';
  $('mission-region').textContent = m.regionLine;
  $('mission-levers-line').textContent = m.leverLines.length ? m.leverLines.join(' · ') : 'baseline: no lever set';
  fillSelect('lever-gateway', 'none', m.candidates);
  fillSelect('lever-fail', 'none', m.routed);
  for (const id of [
    'lever-mask',
    'lever-demand',
    'lever-beams',
    'lever-tdm',
    'lever-laser',
    'lever-hops',
    'lever-priority',
    'lever-policy',
    'lever-gateway',
    'lever-fail',
    'lever-lowering',
  ])
    $<HTMLSelectElement>(id).onchange = on.lever;
  const fr = $<HTMLInputElement>('lever-fraction');
  fr.oninput = () => {
    $('lever-fraction-v').textContent = `${fr.value}%`;
    on.lever();
  };
  $<HTMLButtonElement>('mission-run').onclick = on.run;
  $<HTMLButtonElement>('mission-diagnose').onclick = on.diagnose;
  $<HTMLButtonElement>('mission-cancel').onclick = on.cancel;
  $<HTMLButtonElement>('mission-run').disabled = m.running;
  $<HTMLButtonElement>('mission-diagnose').disabled = m.running;
  $('mission-cancel').hidden = !m.running;
  $('mission-progress').textContent = m.progress;
}

export function renderMission(m: MissionModel, on: MissionHandlers): void {
  bindMissionControls(m, on);
  const results = $('mission-results');
  results.hidden = !m.baseline && !m.routeLine;
  if (m.baseline)
    $('mission-metrics').innerHTML = metricsRows(m.baseline, m.scenario, m.baselineFairness, m.scenarioFairness);
  const wipe = $<HTMLInputElement>('mission-wipe');
  wipe.oninput = () => on.wipe(Number(wipe.value) / 100);
  wipe.parentElement!.hidden = !m.scenario;
  $('mission-window').hidden = !m.windowLine;
  $('mission-window').textContent = m.windowLine ?? '';
  $('mission-route').hidden = !m.routeLine;
  $('mission-route').textContent = m.routeLine ?? '';
  const c = $('mission-contract');
  c.hidden = m.contract.length === 0;
  c.innerHTML = m.contract
    .map(
      (x) =>
        `<span class="tag ${x.verdict === 'met' ? 'ok' : x.verdict === 'not met' ? 'bad' : ''}">${x.verdict}</span> ${x.text}`,
    )
    .join('<br>');
  const box = $('mission-diagnosis');
  box.hidden = !m.diagnosis;
  if (m.diagnosis) {
    $('mission-bars').innerHTML = bars(m.diagnosis);
    $('mission-robustness').textContent = robustnessLine(m.diagnosis);
    $('mission-brief').textContent = m.diagnosis.brief;
  }
  const view = $<HTMLButtonElement>('mission-view');
  view.textContent = m.overview ? 'Back to the street' : 'See the region';
  view.onclick = on.view;
  $('mission-export').hidden = !m.baseline;
  $<HTMLButtonElement>('mission-export').onclick = on.export;
  $('mission-note').textContent =
    `${m.slotLine} · modeled on the public formulation; no result here is an operator statement.`;
}

function fillSelect(id: string, none: string, items: { id: string; name: string }[]): void {
  const sel = $<HTMLSelectElement>(id);
  const current = sel.value;
  sel.replaceChildren(new Option(none, ''), ...items.map((x) => new Option(x.name, x.id)));
  if ([...sel.options].some((o) => o.value === current)) sel.value = current;
}

/** Save a JSON text through the browser. */
export function downloadJson(name: string, text: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
