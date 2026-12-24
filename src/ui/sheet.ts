/** The side sheet: three contextual surfaces inside Explore, never a dashboard. "My sky" is
 * the complete overhead population, searchable and sortable; "Satellite" is the inspector of one spacecraft; "Ground"
 * is the documented ground network. DOM only; the journey feeds it. */
import { COPY } from './copy';
import type { SelectionView } from '../app/selection';
import type { GroundNode } from '../app/ground-network';
import type { Shell } from '../engine/shells';
import type { Ladder, SatelliteVerdict } from '../engine/network/ladder';
import type { SignalPath } from '../engine/network/path';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
export type Tab = 'sky' | 'sat' | 'ground' | 'fleet' | 'why' | 'mission';
export type SortKey = 'el' | 'az' | 'shell';

const tabs = ['sky', 'sat', 'ground', 'fleet', 'why', 'mission'] as const;
function extraViews(show: boolean) {
  $('tab-fleet').hidden = $('tab-mission').hidden = !show;
  $('more-views').setAttribute('aria-expanded', String(show));
  $('more-views').textContent = show ? 'Less' : 'More';
}
let opener: HTMLElement | null = null;
export function openSheet(tab: Tab, coverage = false): void {
  const modeChanged = document.body.classList.contains('coverage-mode') !== coverage;
  document.body.classList.toggle('coverage-mode', coverage);
  const opening = $('sheet').hidden;
  if (opening && document.activeElement instanceof HTMLElement) opener = document.activeElement;
  if (tab === 'fleet' || tab === 'mission') extraViews(true);
  else if (opening || modeChanged) extraViews(false);
  $('sheet').hidden = false;
  document.body.classList.add('sheet-open'); // phones hide the HUD under the sheet
  for (const t of tabs) {
    $(`tab-${t}`).tabIndex = t === tab ? 0 : -1;
    $(`tab-${t}`).setAttribute('aria-selected', String(t === tab));
    $(`pane-${t}`).hidden = t !== tab;
  }
  if (opening || modeChanged) $(coverage ? 'sheet-close' : 'tab-' + tab).focus();
  $('sheet').scrollTop = 0;
}

export function closeSheet(): void {
  document.body.classList.remove('sheet-open', 'coverage-mode');
  $('sheet').hidden = true;
  opener?.focus();
  opener = null;
}

export function bindSheet(on: {
  tab: (t: Tab) => void;
  close: () => void;
  search: (q: string) => void;
  sort: (k: SortKey) => void;
}): void {
  $('more-views').addEventListener('click', () => {
    const show = $('tab-fleet').hidden;
    if (!show && (!$('pane-fleet').hidden || !$('pane-mission').hidden)) on.tab('sky');
    extraViews(show);
  });
  for (const t of tabs) $(`tab-${t}`).addEventListener('click', () => on.tab(t));
  tabs.forEach((t) =>
    $('tab-' + t).addEventListener('keydown', (event) => {
      const visible = tabs.filter((v) => $('tab-' + v).hidden === false);
      const i = visible.indexOf(t);
      const next = new Map([
        ['ArrowRight', i + 1],
        ['ArrowLeft', i - 1],
        ['Home', 0],
        ['End', visible.length - 1],
      ]).get(event.key);
      if (next === undefined) return;
      event.preventDefault();
      const tab = visible[(next + visible.length) % visible.length]!;
      on.tab(tab);
      $('tab-' + tab).focus();
    }),
  );
  $('sheet-close').addEventListener('click', on.close);
  $('sky-search').addEventListener('input', (e) => on.search((e.target as HTMLInputElement).value));
  $('sky-sort').addEventListener('change', (e) => on.sort((e.target as HTMLSelectElement).value as SortKey));
  $('sheet-open').addEventListener('click', () => on.tab('sky'));
}

export interface SkyModel {
  /** false on the landing, before a place is set: the counts read "—" and the list invites a place */
  placed: boolean;
  aboveHorizon: number;
  aboveMask: number;
  activeId: number | null;
  /** candidates to list, already sorted; `stable` is the ranking rule's first key */
  rows: { i: number; noradId: number; name: string; el: number; az: number; shellDeg: number; stable: boolean }[];
  /** fleet-wide search hits when the box names a satellite that is not overhead */
  searchHits: { i: number; noradId: number; name: string }[];
}

/** Render the overhead list by reconciling rows keyed by NORAD id: a row that keeps its place is updated in place and
 * never re-created or moved, so the list does not flicker once a second and a tap lands on the row the visitor saw. */
export function renderSky(m: SkyModel, onPick: (i: number) => void): void {
  $('sky-horizon').textContent = m.placed ? String(m.aboveHorizon) : '—';
  $('sky-mask').textContent = m.placed ? String(m.aboveMask) : '—';
  $('sky-choice').textContent = m.placed && m.activeId !== null ? '1' : '—';
  $('sky-unplaced').hidden = m.placed;
  const list = $('sky-list');
  const byKey = new Map([...list.children].map((c) => [(c as HTMLElement).dataset['key'], c as HTMLElement]));
  const items: { key: string; make: () => HTMLElement; html: string; active: boolean }[] = [
    ...m.searchHits.map((h) => ({
      key: `s${h.noradId}`,
      make: () => hitRow(h, onPick),
      html: hitRowHtml(h),
      active: false,
    })),
    ...m.rows.map((r) => ({
      key: `r${r.noradId}`,
      make: () => skyRow(r, onPick),
      html: skyRowHtml(r),
      active: r.noradId === m.activeId,
    })),
  ];
  items.forEach((it, idx) => {
    let el = byKey.get(it.key);
    if (!el) el = it.make();
    else if (el.innerHTML !== it.html) el.innerHTML = it.html;
    el.classList.toggle('active', it.active);
    if (list.children[idx] !== el) list.insertBefore(el, list.children[idx] ?? null);
  });
  while (list.children.length > items.length) list.lastElementChild?.remove();
  $('sky-empty').hidden = items.length > 0;
}

function hitRowHtml(h: SkyModel['searchHits'][number]): string {
  return `<span class="v">${h.name}</span><span class="mono">${h.noradId}</span><span class="mono dim">not overhead</span>`;
}

function skyRowHtml(r: SkyModel['rows'][number]): string {
  return `<span class="v">${r.name}</span><span class="mono">${r.noradId}</span><span class="mono">EL ${r.el.toFixed(0)}°</span><span class="mono">AZ ${r.az.toFixed(0)}°</span><span class="mono">${r.shellDeg.toFixed(1)}°</span>${r.stable ? '' : '<span class="tag">leaving</span>'}`;
}

function skyRow(r: SkyModel['rows'][number], onPick: (i: number) => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'row';
  b.dataset['key'] = `r${r.noradId}`;
  b.innerHTML = skyRowHtml(r);
  b.addEventListener('click', () => onPick(r.i));
  return b;
}

function hitRow(h: SkyModel['searchHits'][number], onPick: (i: number) => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'row';
  b.dataset['key'] = `s${h.noradId}`;
  b.innerHTML = hitRowHtml(h);
  b.addEventListener('click', () => onPick(h.i));
  return b;
}

export interface InspectorModel extends SelectionView {
  shellDeg: number;
  source: string;
  epochAgeH: number;
  following: boolean;
  aboveMask: boolean;
  preferred: boolean;
  /** geometry to the selected ground site, or null when none is selected */
  site: string | null;
}

const fmt = (n: number | undefined, unit = '', digits = 0): string =>
  n === undefined || Number.isNaN(n) ? '—' : `${n.toFixed(digits)}${unit}`;

export function renderInspector(m: InspectorModel | null, on: { follow: () => void; deselect: () => void }): void {
  $('pane-sat-empty').hidden = m !== null;
  $('pane-sat-body').hidden = m === null;
  if (!m) return;
  $('sat-name').textContent = m.name;
  $('sat-id').textContent = String(m.noradId);
  $('sat-shell').textContent = `${m.shellDeg.toFixed(1)}°`;
  $('sat-alt').textContent = fmt(m.watched?.altKm, ' km');
  $('sat-pos').textContent = m.watched ? `${m.watched.lat.toFixed(2)}°, ${m.watched.lon.toFixed(2)}°` : '—';
  $('sat-source').textContent = `${m.source} · epoch ${m.epochAgeH.toFixed(1)} h old`;
  $('sat-el').textContent = fmt(m.watched?.el, '°');
  $('sat-az').textContent = fmt(m.watched?.az, '°');
  $('sat-range').textContent = fmt(m.watched?.range, ' km');
  const t = m.track;
  const horizon = m.aboveMask
    ? t?.exitS != null
      ? `above 25° · leaves in ${Math.round(t.exitS / 60)} min`
      : 'above 25°'
    : t?.enterS != null
      ? `below 25° · rises in ${Math.round(t.enterS / 60)} min`
      : 'below 25° for the next 20 min';
  $('sat-horizon').textContent = horizon;
  $('sat-pref').hidden = !m.preferred;
  $('sat-site').textContent = m.site ?? 'select a site in Ground to see the geometry';
  const follow = $<HTMLButtonElement>('sat-follow');
  follow.textContent = m.following ? 'Back to my sky' : 'Follow this satellite';
  follow.onclick = on.follow;
  $('sat-deselect').onclick = on.deselect;
}

export function renderGround(
  nodes: GroundNode[],
  enabled: boolean,
  selectedId: string | null,
  meta: string,
  on: { toggle: () => void; pick: (id: string) => void },
): void {
  const t = $<HTMLButtonElement>('ground-toggle');
  t.textContent = enabled ? 'Hide ground network' : 'Show ground network';
  t.onclick = on.toggle;
  t.setAttribute('aria-pressed', String(enabled));
  $('ground-meta').textContent = meta;
  const list = $('ground-list');
  list.replaceChildren(
    ...nodes.map((n) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'row' + (n.id === selectedId ? ' active' : '');
      b.innerHTML = `<span class="v">${n.name}</span><span class="tag">${n.kind}</span><span class="mono dim">${n.status} · ±${n.precisionKm} km${n.dishes ? ` · ${n.dishes} dishes` : ''}</span>`;
      b.addEventListener('click', () => on.pick(n.id));
      return b;
    }),
  );
}

/** The Fleet pane: shells from the live elements; selecting one isolates its satellites in both engines. */
export function renderFleet(
  shells: Shell[],
  total: number,
  selected: number | null,
  prefix: string,
  onPick: (incl: number | null) => void,
): void {
  $('fleet-total').textContent =
    `${total.toLocaleString()} ${prefix === 'KUIPER' ? 'Amazon Leo' : 'Starlink'} satellites in today's elements`;
  const list = $('fleet-list');
  list.replaceChildren(
    ...shells.map((sh) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'row' + (sh.inclDeg === selected ? ' active' : '');
      b.innerHTML = `<span class="v">${sh.inclDeg.toFixed(1)}°</span><span class="mono">${sh.count.toLocaleString()} sats</span><span class="mono">${sh.altP10Km}–${sh.altP90Km} km</span>${sh.belowBand ? `<span class="tag">${sh.belowBand} below band</span>` : ''}`;
      b.addEventListener('click', () => onPick(sh.inclDeg === selected ? null : sh.inclDeg));
      return b;
    }),
  );
}

export interface WhyModel {
  ladder: Ladder | null;
  assumptionTitle: string;
  regionLine: string;
  maskDeg: number;
  demandMultiplier: number;
  disabled: Set<string>;
  /** the allocated satellite's path, or null */
  path: SignalPath | null;
  name: (i: number) => string;
  noradId: (i: number) => number;
}

const RUNGS: { key: 'visible' | 'eligible' | 'feasible' | 'allocated' | 'delivered'; label: string; tag: string }[] = [
  { key: 'visible', label: 'above your horizon', tag: 'geometry' },
  { key: 'eligible', label: 'pass downlink rules', tag: 'model' },
  { key: 'feasible', label: 'route to gateway', tag: 'modeled' },
  { key: 'allocated', label: 'carry a 5 Mbps test terminal here', tag: 'modeled' },
  { key: 'delivered', label: 'carrying your traffic', tag: 'not claimed' },
];

let openRung: (typeof RUNGS)[number]['key'] | null = null;

/** The ladder pane: five rungs with provenance, each opening the satellites it excludes and why; the dials; the path. */
export function renderWhy(
  m: WhyModel,
  on: {
    mask: (d: number) => void;
    demand: (x: number) => void;
    gateway: (id: string) => void;
    pick: (i: number) => void;
  },
): void {
  $('why-assumptions').textContent = m.assumptionTitle;
  $('why-region').textContent = m.regionLine;
  const l = m.ladder;
  $('why-empty').hidden = l !== null;
  $('why-body').hidden = l === null;
  if (!l) return;
  $('why-summary').textContent = COPY.whySummary(l.visible, l.eligible, l.feasible, l.allocated);
  $('why-loss').textContent = COPY.whyLoss(l.visible, l.eligible, l.feasible, m.maskDeg);
  const rungs = $('rungs');
  const focusKey = (document.activeElement as HTMLElement | null)?.dataset?.['rung'];
  rungs.replaceChildren(
    ...RUNGS.map((r) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'rung' + (openRung === r.key ? ' open' : '');
      const n = r.key === 'delivered' ? '—' : String(l[r.key]);
      b.dataset['rung'] = r.key;
      b.setAttribute('aria-expanded', String(openRung === r.key));
      b.setAttribute('aria-controls', 'rung-detail');
      if (r.key !== 'delivered') b.style.setProperty('--share', `${(100 * l[r.key]) / Math.max(1, l.visible)}%`);
      b.innerHTML = `<b>${n}</b><span>${r.label}</span><span class="tag">${r.tag}</span>`;
      b.addEventListener('click', () => {
        openRung = openRung === r.key ? null : r.key;
        renderWhy(m, on);
      });
      return b;
    }),
  );
  if (focusKey) rungs.querySelector<HTMLButtonElement>(`[data-rung="${focusKey}"]`)?.focus({ preventScroll: true });
  renderRungDetail(l, m, on.pick);
  const mask = $<HTMLSelectElement>('why-mask');
  mask.value = String(m.maskDeg);
  mask.onchange = () => on.mask(Number(mask.value));
  const dem = $<HTMLSelectElement>('why-demand');
  dem.value = String(m.demandMultiplier);
  dem.onchange = () => on.demand(Number(dem.value));
  const gws = $('why-gateways');
  const used = l.gatewaysUsed;
  gws.replaceChildren(
    ...used.map((g) => gatewayRow(g.id, `${g.name} · ${(g.mbps / 1000).toFixed(1)} Gbps routed`, false, on.gateway)),
    ...[...m.disabled].map((id) => gatewayRow(id, `${id} · disabled`, true, on.gateway)),
  );
  $('why-gateways-empty').hidden = used.length + m.disabled.size > 0;
  $('why-gateways-empty').textContent =
    l.gatewaysInReach === 0
      ? 'No listed gateway is within reach of these satellites. The list covers the US (FCC filings) and what OpenStreetMap has; absence here is not evidence that none exists.'
      : 'none routed this slot';
  $('why-served').textContent =
    l.regionServedFraction === null
      ? 'the place alone is modeled (no regional demand file here)'
      : `${(100 * l.regionServedFraction).toFixed(0)}% of the region's modeled demand served this slot`;
  renderPath(m.path);
}

function gatewayRow(id: string, text: string, disabled: boolean, onToggle: (id: string) => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'row' + (disabled ? ' off' : '');
  b.innerHTML = `<span class="v">${text}</span><span class="tag">${disabled ? 'enable' : 'disable (what-if)'}</span>`;
  b.addEventListener('click', () => onToggle(id));
  return b;
}

function renderRungDetail(l: Ladder, m: WhyModel, onPick: (i: number) => void): void {
  const box = $('rung-detail');
  if (!openRung || openRung === 'delivered') {
    box.hidden = openRung !== 'delivered';
    box.replaceChildren();
    if (openRung === 'delivered')
      box.textContent =
        'Not observable from public orbital data: no public source says which satellite carries a terminal, so no number is claimed here.';
    return;
  }
  const order = ['visible', 'eligible', 'feasible', 'allocated'] as const;
  const idx = order.indexOf(openRung);
  const atRung = l.verdicts.filter((v) => order.indexOf(v.rung) >= idx);
  const excludedNext = idx < 3 ? atRung.filter((v) => order.indexOf(v.rung) === idx) : atRung;
  box.hidden = false;
  const row = (v: SatelliteVerdict) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'row';
    const why =
      v.rung === 'allocated'
        ? `${v.allocatedMbps.toFixed(1)} Mbps via ${v.gateway}${v.hops ? ` · ${v.hops} laser hop${v.hops > 1 ? 's' : ''}` : ''}`
        : (v.reason ?? '');
    b.innerHTML = `<span class="v">${m.name(v.i)}</span><span class="mono">EL ${v.el.toFixed(0)}°</span><span class="mono dim">${why}</span>`;
    b.addEventListener('click', () => onPick(v.i));
    return b;
  };
  const title = document.createElement('p');
  title.className = 'dim small';
  title.textContent =
    idx < 3 ? `${excludedNext.length} of the ${atRung.length} stop here; why:` : `${atRung.length} allocated:`;
  box.replaceChildren(
    title,
    ...excludedNext
      .sort((a, b) => b.el - a.el)
      .slice(0, 40)
      .map(row),
  );
}

function renderPath(p: SignalPath | null): void {
  const box = $('why-path');
  if (!p) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  $('why-path-hops').replaceChildren(
    ...p.hops.map((h) => {
      const li = document.createElement('li');
      li.innerHTML = `<span class="v">${h.from} → ${h.to}</span><span class="tag">${h.kind}</span><span class="mono">${h.oneWayMs === null ? '—' : `${h.oneWayMs.toFixed(1)} ms · ${h.distanceKm.toFixed(0)} km`}</span><span class="dim small">${h.note}</span>`;
      return li;
    }),
  );
  $('why-floor').textContent =
    `${p.floorRttMs.toFixed(1)} ms round-trip light-time floor over the modeled hops; no prediction of your latency`;
  $('why-operator').textContent = p.operatorStatement;
}

/** Amazon Leo is shown as orbits only: the network model's assumption sets are Starlink's, and Amazon has published no
 * elevation mask, beam or capacity figures, so Why and Mission say so instead of running Starlink's numbers. */
export function modelNotRun(): void {
  const text =
    'Amazon Leo is shown as orbits only. Amazon has published no elevation mask, beam or capacity figures, so the network model is not run for it; its FCC-filed US gateways are on the Ground tab.';
  $('why-empty').textContent = text;
  $('mission-empty').textContent = text;
}
