/** Mission Control's country run: a form over Puchol's levers, a worker that builds and solves the
 * country's problem with progress and cancel, the result as numbers and on the map, and a CSV of every cell. */
import { countryAt, bindArrows } from './country-selection';
import { countryProgress, countryForm, setCountryBusy } from './country-form';
import { cellToBoundary } from 'h3-js';
import type { OrbitalScene } from './scene';
import type { FleetFeed } from './fleet';
import type { Understand } from './understand';
import { runCountry } from '../engine/network/country';
import type { CountryCells, CountryResult, RunOptions, SurroundCells } from '../engine/network/country';
import type { CountryRequest, CountryResponse } from '../engine/network/country-worker';
import type { OverTime } from '../engine/network/country-time';
import type { RainGrid } from '../engine/network/link-budget';
import { assumptionsFor, type Scenario } from '../engine/network/levers';
import type { AssumptionSet } from '../engine/network/ladder';
import {
  cellScale,
  populationRamp,
  populationScale,
  POPULATION_STYLE,
  progressLine,
  RESULT_STYLE,
  resultRamp,
  type Ramp,
} from './country-view';
import { renderResult, downloadCountry } from '../ui/country-result';
import { areasNear, drawTowns, poll, townPeople, viewFocus, type Towns } from './country-towns';
import type { CellStyle } from '../scene/cells';
import { fetchRainGrid, fetchTowns, type CountryIndexEntry } from './country-data';
import { exportScenario, type ScenarioFile } from '../engine/network/scenario';

export type { CountryIndexEntry } from './country-data';

/** a run over time: one moment every 15 minutes over 90 */
const OVER_TIME_MOMENTS = 7;
/** closer than this to the ground at the centre of the screen, the coverage map shows town-scale parts */
const TOWN_VIEW_KM = 1500;

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
export class CountryRun {
  index: CountryIndexEntry[] = [];
  /** what the map shows: a country's people, its run, or nothing */
  layer: { kind: 'population' | 'result'; iso3: string } | null = null;
  private worker = this.spawn();
  private runId = 0;
  private cells = new Map<string, CountryCells>();
  private surrounds = new Map<string, SurroundCells>();
  private boundaries = new Map<string, { boundary: [number, number][]; background: boolean }[]>();
  /** town-scale parts per country, loaded on the first close view; the areas drawn at that scale now */
  private towns = new Map<string, { towns: Towns; maxQ: number }>();
  private focus: number[] = [];
  private focusKey = '';
  /** follows the view for the town-scale focus, only while a layer is on the map */
  private readonly focusPoll = poll(() => void this.updateFocus(), 500);
  private last: { iso3: string; result: CountryResult & { overTime?: OverTime }; options: RunOptions } | null = null;

  constructor(
    private readonly scene: Pick<OrbitalScene, 'camera' | 'cells' | 'fineCells'>,
    private readonly feed: Pick<FleetFeed, 'last' | 'count' | 'snapshots' | 'meta'>,
    private readonly understand: Pick<Understand, 'whatIf' | 'assumptions' | 'allAssumptionSets' | 'gatewaySites'>,
    private readonly base: string,
    /** frame a selected country */
    private readonly turnTo: (country: CountryIndexEntry | undefined) => void = () => undefined,
  ) {
    $('country-run-btn').addEventListener('click', () => void this.run());
    $('country-cancel').addEventListener('click', () => this.cancel());
    $('country-csv').addEventListener('click', () => {
      if (this.last) downloadCountry(this.cells.get(this.last.iso3)!, this.last.result);
    });
    $('country-clear').addEventListener('click', () => this.clear());
    $('country-settings').addEventListener('input', () => this.invalidateResult());
    $('why-mask').addEventListener('change', () => this.invalidateResult());
    bindArrows(this.layerButtons());
    // a country picked by hand is a request to look at it; opening Coverage leaves the camera alone
    $('country-pick').addEventListener('change', () => {
      this.clear();
      this.status('');
      setCountryBusy(false);
      this.turnTo(this.index.find((c) => c.iso3 === $<HTMLSelectElement>('country-pick').value));
      void this.preview();
    });
    for (const b of this.layerButtons())
      b.addEventListener('click', () => {
        if (b.dataset['layer'] !== 'result') return void this.preview();
        // Service shows the run for the picked country, running it first when there is none
        const iso3 = $<HTMLSelectElement>('country-pick').value;
        if (this.last?.iso3 === iso3) {
          renderResult(this.last, this.cells.get(this.last.iso3));
          this.show({ kind: 'result', iso3 });
        } else if (!$<HTMLButtonElement>('country-run-btn').disabled) void this.run();
      });
  }

  /** a layer is on the map */
  get showing(): boolean {
    return this.layer !== null;
  }

  private revision = 0;

  resetPlace(): void {
    this.clear();
    $<HTMLSelectElement>('country-pick').value = '';
    setCountryBusy(false);
    this.status('');
  }

  async open(lat?: number, lon?: number): Promise<void> {
    $<HTMLDetailsElement>('country-run').open = true;
    const pick = $<HTMLSelectElement>('country-pick');
    if (pick.value) return;
    if (lat === undefined || lon === undefined) return this.status('Choose a country to explore.');
    const revision = ++this.revision;
    this.status('Checking coverage…');
    try {
      const id = await countryAt(this.index, (id) => this.load(id), lat, lon);
      if (revision !== this.revision) return;
      if (!id) return this.status('No coverage dataset matched this location. Choose a country.');
      pick.value = id;
      setCountryBusy(false);
      this.status('');
      await this.preview();
    } catch {
      if (revision === this.revision) this.status('Could not load coverage. Choose a country or reopen Coverage.');
    }
  }

  /** The picked country's population on the map; the camera stays where it is. */
  async preview(): Promise<void> {
    const iso3 = $<HTMLSelectElement>('country-pick').value;
    if (!iso3) return;
    const revision = this.revision;
    const cells = await this.load(iso3).catch(() => null);
    if (revision !== this.revision) return;
    if (!cells) {
      if ($<HTMLSelectElement>('country-pick').value === iso3)
        this.status('Could not load cells. Select People to retry.');
      return;
    }
    if ($<HTMLSelectElement>('country-pick').value !== iso3) return; // the pick changed while loading
    this.show({ kind: 'population', iso3 }, cells);
  }

  private layerButtons(): HTMLButtonElement[] {
    return Array.from($('country-layer').querySelectorAll<HTMLButtonElement>('button[data-layer]'));
  }

  private show(layer: { kind: 'population' | 'result'; iso3: string }, cells?: CountryCells): void {
    if (layer.kind === 'result') {
      this.focus = [];
      this.focusKey = '';
    }
    this.layer = layer;
    this.focusPoll.start();
    for (const b of this.layerButtons()) {
      const selected = b.dataset['layer'] === layer.kind;
      b.tabIndex = selected ? 0 : -1;
      b.setAttribute('aria-checked', String(selected));
    }
    this.legend(
      layer.kind === 'result' && this.last
        ? resultRamp(this.last.result, this.last.options)
        : populationRamp(cells ?? this.cells.get(layer.iso3)!),
    );
    this.draw();
  }

  private legend(r: Ramp): void {
    $('country-ramp').style.background = r.css;
    $('country-ramp-lo').textContent = r.lo;
    $('country-ramp-hi').textContent = r.hi;
    $('country-ramp-note').textContent = r.note;
    $('country-legend').hidden = false;
  }

  async init(): Promise<void> {
    const res = await fetch(`${this.base}data/countries/index.json`);
    this.index = res.ok ? ((await res.json()) as CountryIndexEntry[]) : [];
    const sel = $<HTMLSelectElement>('country-pick');
    sel.replaceChildren(new Option('Choose a country', ''), ...this.index.map((c) => new Option(c.name, c.iso3)));
    $('country-run').hidden = this.index.length === 0;
  }

  private async load(iso3: string): Promise<CountryCells> {
    const hit = this.cells.get(iso3);
    if (hit) return hit;
    const res = await fetch(`${this.base}data/countries/${iso3}.json`);
    if (!res.ok) throw new Error(`no cell file for ${iso3}`);
    const doc = (await res.json()) as { iso3: string; name: string; cells: Omit<CountryCells, 'iso3' | 'name'> };
    const cells = { iso3: doc.iso3, name: doc.name, ...doc.cells };
    this.cells.set(iso3, cells);
    return cells;
  }

  private rain: RainGrid | null = null;
  private async rainGrid(): Promise<RainGrid | null> {
    return (this.rain ??= await fetchRainGrid(this.base));
  }

  /** The other countries' land within a footprint, required when competition is selected. */
  private async surround(iso3: string): Promise<SurroundCells> {
    if (this.surrounds.has(iso3)) return this.surrounds.get(iso3)!;
    const res = await fetch(`${this.base}data/countries/${iso3}.surround.json`);
    if (!res.ok) throw new Error('Neighbour data unavailable.');
    const { cells: out } = (await res.json()) as { cells: SurroundCells };
    if (!out) throw new Error('Neighbour data unavailable.');
    this.surrounds.set(iso3, out);
    return out;
  }

  /** The assumption set picked in the form (only the selected set is valid). */
  private async assumptionSet(): Promise<AssumptionSet | null> {
    const id = $<HTMLSelectElement>('country-set').value;
    const sets = await this.understand.allAssumptionSets();
    return sets.find((s) => s.id === id) ?? null;
  }

  private invalidateResult(): void {
    if (!this.last && $('country-cancel').hidden) return;
    this.clear();
    this.status('Settings changed. Run again to update the map.');
    void this.preview();
  }

  async run(): Promise<void> {
    if (!$<HTMLSelectElement>('country-pick').value) return;
    this.invalidateResult();
    const id = ++this.runId;
    setCountryBusy(true);
    this.status('loading cells');
    this.turnTo(this.index.find((c) => c.iso3 === $<HTMLSelectElement>('country-pick').value));
    try {
      const last = this.feed.last;
      if (!last) throw new Error('The fleet is unavailable.');
      const iso3 = $<HTMLSelectElement>('country-pick').value;
      const { options, scenario } = countryForm(this.understand.whatIf.maskDeg, last.tMs);
      const neighbours = $<HTMLInputElement>('country-neighbours').checked;
      const timed = $<HTMLSelectElement>('country-time').value === 'over';
      const gateways = this.understand.gatewaySites();
      const a = await this.assumptionSet();
      if (id !== this.runId) return;
      if (!a) throw new Error('The selected model or fleet is unavailable.');
      const [cells, surround, rain] = await Promise.all([
        this.load(iso3),
        neighbours ? this.surround(iso3) : null,
        options.rainPercent !== undefined ? this.rainGrid() : null,
      ]);
      if (id !== this.runId) return;

      const overTime = timed ? await this.overTimeSnapshots(last.tMs) : null;
      if (id !== this.runId) return;
      const req: CountryRequest = {
        ...(overTime ? { overTime } : {}),
        id,
        input: {
          cells,
          positions: Float32Array.from(last.buf),
          count: this.feed.count,
          gateways,
          assumptions: assumptionsFor(a, scenario),
          options,
          ...(surround ? { surround } : {}),
          ...(rain ? { rain } : {}),
        },
      };
      this.worker.onmessage = (ev: MessageEvent<CountryResponse>) =>
        this.onMessage(ev.data, iso3, options, last.tMs, a.id);
      this.worker.onerror = this.worker.onmessageerror = () => this.workerFailed(id);
      this.worker.postMessage(req);
    } catch (e) {
      if (id !== this.runId) return;
      setCountryBusy(false);
      this.status(`The run failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** For a run over time, the fleet every 15 minutes over the next 90 (seven moments), from the orbital worker. */
  private async overTimeSnapshots(t0: number): Promise<CountryRequest['overTime'] | null> {
    this.status('working out where the satellites will be');
    const timesMs = Array.from({ length: OVER_TIME_MOMENTS }, (_, k) => t0 + k * 15 * 60_000);
    return { snapshots: await this.feed.snapshots(timesMs), timesMs };
  }

  private onMessage(m: CountryResponse, iso3: string, options: RunOptions, time: number, model: string): void {
    if (m.id !== this.runId) return;
    if (m.type === 'progress') {
      countryProgress(m.stage, m.done, m.total, m.instant);
      return this.status(progressLine(m.stage, m.done, m.total, m.instant));
    }
    setCountryBusy(false);
    if (m.type === 'error') return this.status(`The run failed: ${m.message}`);
    this.last = { iso3, result: m.result, options };
    const t = m.result.ms;
    const date = new Date(time).toISOString().slice(0, 23).replace('T', ' ');
    this.status(`${model} · ${date} UTC · computed in ${((t.links + t.solve) / 1000).toFixed(1)} s`);
    this.show({ kind: 'result', iso3 });
    renderResult(this.last, this.cells.get(this.last.iso3));
  }

  /** A small country's run as a scenario file, solved here on the main thread with every priority, for the Python
   * checker and reference (`scripts/export-scenarios.mjs --country`). */
  async exportScenario(
    iso3: string,
    scenario: Scenario,
    options: RunOptions,
    neighbours = false,
  ): Promise<ScenarioFile | null> {
    const a = this.understand.assumptions;
    const last = this.feed.last;
    if (!a || !last) return null;
    const input = {
      cells: await this.load(iso3),
      ...(neighbours ? { surround: await this.surround(iso3) } : {}),
      positions: Float32Array.from(last.buf),
      count: this.feed.count,
      gateways: this.understand.gatewaySites(),
      assumptions: assumptionsFor(a, scenario),
      options,
      keepProblem: true,
    };
    const runs = (['demand', 'nadir', 'slant'] as const).map((priority) =>
      runCountry({ ...input, options: { ...options, priority } }),
    );
    const r = runs[0]!;
    return exportScenario(
      r.problem!,
      { greedy: r.allocation!, nadir: runs[1]!.allocation!, slant: runs[2]!.allocation! },
      {
        modelVersion: __COMMIT__,
        assumptionSet: a.id,
        fleetBuildMs: this.feed.meta.buildMs,
        constellation: 'starlink',
        region: neighbours ? `country:${iso3}+surround` : `country:${iso3}`,
        place: { lat: 0, lon: 0 },
        whatIf: { maskDeg: options.maskDeg, disabledGateways: [], demandMultiplier: 1 },
        slotStartMs: last.tMs,
      },
    );
  }

  private workerFailed(id: number) {
    if (id !== this.runId) return;
    this.cancel();
    this.status('The simulation worker failed. Try again.');
  }

  /** Stop the run: the worker is replaced, so nothing from the cancelled run can arrive. */
  cancel(): void {
    this.runId++;
    this.worker.terminate();
    this.worker = this.spawn();
    setCountryBusy(false);
    this.status('cancelled');
  }

  private spawn(): Worker {
    return new Worker(new URL('../engine/network/country-worker.ts', import.meta.url), { type: 'module' });
  }

  /** The layer on the globe: every cell by its people, or the run's cells by what they got; in a close view the
   * areas near the centre are drawn at town scale instead (`country-towns.ts`). False when there is nothing to draw. */
  draw(): boolean {
    const l = this.layer;
    const cells = l && this.cells.get(l.iso3);
    if (!l || !cells) return false;
    let b = this.boundaries.get(l.iso3);
    if (!b) {
      b = cells.h3.map((h) => ({ boundary: cellToBoundary(h), background: false }));
      this.boundaries.set(l.iso3, b);
    }
    const fine = new Set(this.focus);
    // per country area: its value on the map, or undefined when it is not drawn (not a candidate in a run)
    const value = new Map<number, number>();
    if (l.kind === 'result' && this.last?.iso3 === l.iso3) {
      const scale = cellScale(this.last.result, this.last.options);
      this.last.result.cellIndex.forEach((i, c) => value.set(i, scale[c]!));
    } else populationScale(cells).forEach((v, i) => value.set(i, v));
    const coarse = [...value.keys()].filter((i) => !fine.has(i));
    const style = l.kind === 'result' && this.last?.iso3 === l.iso3 ? RESULT_STYLE : POPULATION_STYLE;
    this.scene.cells.set(
      coarse.map((i) => b[i]!),
      Float32Array.from(coarse, (i) => value.get(i)!),
      null,
      style,
    );
    this.scene.cells.setWipe(1);
    this.drawTowns(l.iso3, value, style);
    const t = this.towns.get(l.iso3);
    if (style === POPULATION_STYLE) this.legend(populationRamp(cells, fine.size && t ? townPeople(t.maxQ) : undefined));
    return true;
  }

  /** The town-scale parts of the focused areas (see `drawTowns`). */
  private drawTowns(iso3: string, value: Map<number, number>, style: CellStyle): void {
    const t = this.towns.get(iso3);
    const cells = this.cells.get(iso3);
    if (!t || !cells) return this.scene.fineCells.clear();
    drawTowns(this.scene.fineCells, cells, t, this.focus, value, style, style === RESULT_STYLE);
  }

  /** Every half second: which areas the view is close to; redraw when that changes. */
  private async updateFocus(): Promise<void> {
    const l = this.layer;
    const cells = l && this.cells.get(l.iso3);
    if (l?.kind === 'result') return; // Service is calculated once per R5 cell. Finer boundaries imply false precision.
    const f = cells ? viewFocus(this.scene.camera) : null;
    if (!l || !cells || !f || f.km > TOWN_VIEW_KM) {
      if (this.focus.length) {
        this.focus = [];
        this.focusKey = '';
        if (l) this.draw();
      }
      return;
    }
    const radius = Math.min(170, Math.max(55, 0.65 * f.km * Math.tan((this.scene.camera.fov * Math.PI) / 360)));
    const key = `${l.iso3}:${l.kind}:${f.lat.toFixed(1)}:${f.lon.toFixed(1)}:${Math.round(radius / 40)}`;
    if (key === this.focusKey) return;
    this.focusKey = key;
    if (!(await this.loadTowns(l.iso3)) || this.layer !== l || this.focusKey !== key) return;
    this.focus = areasNear(cells, f.lat, f.lon, radius);
    this.draw();
  }

  private async loadTowns(iso3: string): Promise<boolean> {
    const n = this.cells.get(iso3)?.h3.length;
    if (!this.towns.has(iso3) && n) {
      const t = await fetchTowns(this.base, iso3, n);
      if (t) this.towns.set(iso3, t);
    }
    return this.towns.has(iso3);
  }

  clear(): void {
    this.revision++;
    if (!$('country-cancel').hidden) this.cancel();
    this.layer = null;
    this.focusPoll.stop();
    this.last = null;
    this.status('');
    for (const b of this.layerButtons()) {
      b.setAttribute('aria-checked', 'false');
      b.tabIndex = b.dataset['layer'] === 'population' ? 0 : -1;
    }
    this.focus = [];
    this.focusKey = '';
    this.scene.cells.clear();
    this.scene.fineCells.clear();
    $('country-output').hidden = true;
    $('country-legend').hidden = true;
  }

  private status(s: string): void {
    $('country-status').textContent = s;
  }
}
