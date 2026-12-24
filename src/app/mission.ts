/** Mission Control: one scenario against the current slot, run in the network worker, shown as
 * baseline → scenario metrics, the cell overlay with its wipe, the diagnosis bars and the generated brief. Missions
 * are saved scenarios with a contract checked by the engine's numbers. The baseline is always the Understand
 * ladder's own input, untouched. */
import type { Understand } from './understand';
import type { OrbitalScene } from './scene';
import type { Journey } from './journey';
import { describeScenario, type Scenario, type ExtraGateway } from '../engine/network/levers';
import type { Diagnosis } from '../engine/network/diagnose';
import type { NetworkRequest, NetworkResponse } from '../engine/network/worker';
import { type ScenarioResult, type WindowSlot, type RouteSample } from '../engine/network/scenario-run';
import type { FleetFeed } from './fleet';
import * as runs from './mission-runs';
import { MISSIONS, missionById, checkContract, type Mission } from './missions';
import { renderMission, downloadJson, type MissionModel } from '../ui/mission';
import * as form from '../ui/levers-form';
import { slotStart } from '../engine/slot';
import { writeParam } from './options';
import { setProjected } from '../ui/hud';

const sel = (id: string) => (document.getElementById(id) as HTMLSelectElement).value;

export class MissionControl {
  private readonly worker: Worker;
  private nextId = 1;
  private running: number | null = null;
  private baseline: ScenarioResult | null = null;
  private scenario: ScenarioResult | null = null;
  private diagnosis: Diagnosis | null = null;
  private progress = '';
  private missionId = '';
  private wipe = 0.5;
  /** the scenario actually run, for the export and the contract */
  private ran: Scenario = {};
  private windowSlots: WindowSlot[] | null = null;
  private route: RouteSample[] | null = null;

  constructor(
    private readonly understand: Understand,
    private readonly scene: OrbitalScene,
    private readonly journey: Journey,
    private readonly meta: { modelVersion: string; constellation: string },
    private readonly feed: FleetFeed,
  ) {
    this.worker = new Worker(new URL('../engine/network/worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (ev: MessageEvent<NetworkResponse>) => this.onMessage(ev.data);
    this.worker.onerror = (e) => {
      this.running = null;
      this.progress = `the run failed in the network worker (${e.message || 'no message'}); the baseline on screen is unchanged`;
      this.render();
    };
  }

  /** A new ladder on the main thread: the baseline changed (slot, place or what-if), so results are stale. */
  onLadder(): void {
    // A run in progress or a result on screen keeps the slot it was computed on (baseline and scenario come from the
    // same input); the pane then says the results are from an earlier slot. A new place always starts over.
    const placeChanged = this.understand.input?.place !== this.runPlace;
    if (!placeChanged && (this.running !== null || this.scenario || this.diagnosis)) {
      this.render();
      return;
    }
    this.baseline = null;
    this.scenario = null;
    this.diagnosis = null;
    this.cancel();
    this.refreshBaseline();
  }

  /** the place and slot the baseline on screen was computed for */
  private runPlace: unknown = null;
  private runSlot = 0;

  private post(req: NetworkRequest): void {
    this.worker.postMessage(req);
  }

  private refreshBaseline(): void {
    const input = this.understand.input;
    if (!input) {
      this.render();
      return;
    }
    const id = this.nextId++;
    this.runInput = input;
    this.runPlace = input.place;
    this.runSlot = slotStart(this.simNow());
    this.post({ kind: 'scenario', id, input, scenario: {} });
    this.pending.set(id, 'baseline');
    this.render();
  }

  private readonly pending = new Map<number, 'baseline' | 'scenario'>();

  /** Simulation time: the instant of the positions the ladder uses (the clock may be scrubbed or paused). */
  private simNow(): number {
    return this.feed.last?.tMs ?? Date.now();
  }
  /** the ladder input the baseline was computed on; every scenario and diagnosis runs against the same one */
  private runInput: import('../engine/network/ladder').LadderInput | null = null;

  /** The levers as a scenario, read from the pane's controls. */
  readScenario(): Scenario {
    return form.readScenario(this.candidates());
  }

  /** Uncounted sites the model can see from this slot's eligible satellites (the +gateway pool). */
  candidates(): ExtraGateway[] {
    const input = this.understand.input;
    const l = this.understand.ladder;
    if (!input || !l) return [];
    const counted = new Set(input.assumptions.gatewayStatusesCounted.value);
    return input.gateways
      .filter((g) => !counted.has(g.status))
      .slice(0, 400)
      .map((g) => ({
        id: g.id,
        name: g.name,
        lat: g.lat,
        lon: g.lon,
        dishes: g.dishes || input.assumptions.gatewayDefaultDishes.value,
      }));
  }

  private routed(): { id: string; name: string }[] {
    return (this.understand.ladder?.gatewaysUsed ?? []).map((g) => ({ id: g.id, name: g.name }));
  }

  /** Pick a mission: its levers go into the controls; the place itself is the journey's business (the pane says where). */
  pickMission(id: string): void {
    this.missionId = missionById(id) ? id : '';
    writeParam('mission', this.missionId || null);
    const m = missionById(id);
    form.resetLevers();
    this.scenario = null;
    this.diagnosis = null;
    this.route = null;
    this.windowSlots = null;
    if (m?.route) {
      if (this.understand.input) this.startMission(m);
    } else if (m) {
      this.autoRun = m.id;
      if (this.understand.region?.name !== m.region)
        this.journey.jump({ lat: m.place.lat, lon: m.place.lon, label: m.place.label, precision: 'area' });
      else if (this.baseline) this.startMission(m);
    }
    this.render();
  }

  /** A mission waiting for its region's baseline; it runs once, when the baseline arrives. */
  private autoRun: string | null = null;

  private startMission(m: Mission): void {
    this.autoRun = null;
    if (m.route) {
      this.runRoute(m);
      return;
    }
    form.applyMissionLevers(m.scenario, this.routed()[0]?.id ?? '');
    this.run();
    this.diagnoseAfter = m.diagnose;
  }

  private diagnoseAfter = false;

  /** The highest eligible satellite over the place: the plane a launch-day batch joins. */
  private overheadIndex(): number | null {
    const v = (this.understand.ladder?.verdicts ?? [])
      .filter((x) => x.rung !== 'visible')
      .sort((a, b) => b.el - a.el)[0];
    return v ? v.i : null;
  }

  private resolve(s: Scenario): Scenario {
    if (s.addedPlane?.refIndex !== -1) return s;
    const ref = this.overheadIndex();
    if (ref === null) {
      const rest = { ...s };
      delete rest.addedPlane;
      return rest;
    }
    return { ...s, addedPlane: { ...s.addedPlane, refIndex: ref } };
  }

  run(): void {
    this.ensureCurrentSlot();
    const input = this.runInput;
    if (!input) return;
    this.cancel();
    this.ran = this.resolve(this.readScenario());
    this.windowSlots = null;
    const id = this.nextId++;
    this.running = id;
    const slots = Number(sel('lever-window') || '1');
    if (slots > 1) {
      this.progress = `propagating ${slots} slots…`;
      void this.feed
        .snapshots(Array.from({ length: slots }, (_, k) => this.runSlot + k * 15000))
        .then((bufs) => {
          if (this.running !== id) return;
          this.progress = `running ${slots} slots…`;
          this.post({
            kind: 'window',
            id,
            input,
            scenario: this.ran,
            snapshots: bufs.map((positions, k) => ({ tMs: this.runSlot + k * 15000, positions })),
          });
          this.render();
        })
        .catch(() => this.propagationFailed(id));
    } else {
      this.pending.set(id, 'scenario');
      this.progress = 'running…';
      this.post({ kind: 'scenario', id, input, scenario: this.ran });
    }
    this.render();
  }

  /** From the Fleet Office: the launch batch lever on the current place, run at once. */
  testBatch(): void {
    this.missionId = '';
    form.resetLevers();
    (document.getElementById('lever-batch') as HTMLSelectElement).value = 'overhead';
    if (this.understand.input) this.run();
    else this.render();
  }

  /** The crossing: samples along the route in time, each with the fleet at its instant. */
  private runRoute(m: Mission): void {
    const input = this.understand.input;
    if (!input || !m.route) return;
    this.cancel();
    const pts = runs.routePoints(m.route, this.simNow());
    const n = pts.length;
    const id = this.nextId++;
    this.running = id;
    this.route = null;
    this.progress = `propagating ${n} instants along the route…`;
    void this.feed
      .snapshots(pts.map((p) => p.tMs))
      .then((bufs) => {
        if (this.running !== id) return;
        this.progress = `modeling ${n} route samples…`;
        this.post({
          kind: 'route',
          id,
          input,
          samples: pts.map((p, k) => ({ ...p, positions: bufs[k]! })),
        });
        this.render();
      })
      .catch(() => this.propagationFailed(id));
    this.render();
  }

  private propagationFailed(id: number) {
    if (this.running !== id) return;
    this.running = null;
    this.progress = 'The orbital positions could not be computed. Try again.';
    this.render();
  }

  async diagnose(): Promise<void> {
    this.ensureCurrentSlot();
    const input = this.runInput;
    if (!input) return;
    this.cancel();
    const sets = await this.understand.allAssumptionSets().catch(() => null);
    if (!sets) {
      this.progress = 'the assumption sets did not load; no diagnosis without them';
      this.render();
      return;
    }
    const id = this.nextId++;
    this.running = id;
    this.progress = 'diagnosing 0%';
    this.post({ kind: 'diagnose', id, input, sets });
    this.render();
  }

  cancel(): void {
    if (this.running === null) return;
    this.post({ kind: 'cancel', id: this.running });
    this.running = null;
    this.progress = '';
  }

  setWipe(x: number): void {
    this.wipe = x;
    this.scene.cells.setWipe(x);
  }

  private onMessage(m: NetworkResponse): void {
    if (m.kind === 'progress') {
      if (m.id === this.running)
        this.progress = `diagnosing ${Math.round((100 * m.done) / m.total)}% (${m.done}/${m.total} runs)`;
    } else if (m.kind === 'scenario') this.onScenario(m);
    else if (m.id !== this.running) return;
    else {
      this.running = null;
      if (m.kind === 'window') {
        this.windowSlots = m.result;
        this.progress = `${m.result.length} slots in ${(m.ms / 1000).toFixed(1)} s`;
      } else if (m.kind === 'route') {
        this.route = m.result;
        this.progress = `${m.result.length} route samples in ${(m.ms / 1000).toFixed(1)} s`;
      } else {
        this.diagnosis = m.result;
        this.progress = m.result ? `diagnosis in ${(m.ms / 1000).toFixed(1)} s` : 'cancelled';
      }
    }
    this.render();
  }

  private onScenario(m: Extract<NetworkResponse, { kind: 'scenario' }>): void {
    const what = this.pending.get(m.id);
    this.pending.delete(m.id);
    if (what === 'baseline') {
      this.baseline = m.result;
      const pending = this.autoRun ? missionById(this.autoRun) : null;
      if (pending && this.understand.region?.name === pending.region) this.startMission(pending);
    } else if (m.id === this.running) {
      this.scenario = m.result;
      this.running = null;
      this.progress = `scenario in ${m.ms.toFixed(0)} ms`;
      if (this.diagnoseAfter) {
        this.diagnoseAfter = false;
        void this.diagnose();
      }
    }
    this.updateOverlay();
  }

  /** A country run's cells take the map while they are shown (set by the explorer). */
  overlayOverride: () => boolean = () => false;

  private updateOverlay(): void {
    if (this.overlayOverride()) return;
    // the demand cells belong to Mission Control: drawn only while its tab is open
    if (document.getElementById('pane-mission')?.hidden !== false) {
      this.scene.cells.clear();
      return;
    }
    runs.showCells(
      this.scene,
      this.understand.region?.cells ?? null,
      this.baseline?.cellServed ?? null,
      this.scenario?.cellServed ?? null,
      this.wipe,
    );
  }

  private model(): MissionModel {
    const m = missionById(this.missionId);
    const input = this.understand.input;
    const base = runs.outcome(this.baseline);
    const region = this.understand.region;
    const here =
      m && region && m.region !== region.name
        ? ` · this mission is set at ${m.place.label}; you are over ${region.name}`
        : '';
    return {
      missions: MISSIONS,
      missionId: this.missionId,
      question: m ? `${m.question} ${m.brief}` : null,
      regionLine: region
        ? `region ${region.name}, ${region.cells.length} cells${here}`
        : 'no study region within 120 km: the place alone is modeled',
      leverLines: input ? describeScenario(this.readScenario(), input.assumptions) : [],
      candidates: this.candidates().map((c) => ({ id: c.id, name: c.name })),
      routed: this.routed(),
      running: this.running !== null,
      progress: this.progress,
      baseline: base,
      scenario: runs.outcome(this.scenario),
      baselineFairness: this.baseline,
      scenarioFairness: this.scenario,
      diagnosis: this.diagnosis,
      contract:
        m && base
          ? checkContract(m, {
              baseline: base,
              baselineGateways: this.baseline?.gatewaysUsed.length ?? 0,
              scenario: runs.outcome(this.scenario) ?? runs.windowScenario(this.windowSlots),
              diagnosis: this.diagnosis,
              route: this.route,
            })
          : [],
      slotLine: runs.slotLine(this.runSlot, slotStart(this.simNow())),
      overview: this.journey.overview,
      windowLine: runs.windowLine(this.windowSlots),
      routeLine: runs.routeLine(this.route),
    };
  }

  /** A run asked for after the slot moved on starts from the current slot: new baseline, then the run. */
  private ensureCurrentSlot(): void {
    if (this.runInput && this.runSlot === slotStart(this.simNow()) && this.runInput === this.understand.input) return;
    this.cancel();
    this.baseline = null;
    this.scenario = null;
    this.diagnosis = null;
    this.refreshBaseline();
  }

  render(): void {
    this.updateOverlay();
    const levers = this.understand.input ? describeScenario(this.ran, this.understand.input.assumptions) : [];
    setProjected(runs.projectedLabel(!!this.route, !!(this.scenario ?? this.windowSlots), !!this.diagnosis, levers));
    renderMission(this.model(), {
      mission: (id) => this.pickMission(id),
      lever: () => this.render(),
      run: () => this.run(),
      diagnose: () => void this.diagnose(),
      cancel: () => {
        this.cancel();
        this.render();
      },
      wipe: (x) => this.setWipe(x),
      export: () => this.export(),
      view: () => void this.toggleView(),
    });
  }

  /** The region from above (the orbital scene, where the cell overlay and its wipe are drawn), or back to the street. */
  async toggleView(): Promise<void> {
    const place = this.understand.input?.place;
    if (this.journey.overview) this.journey.hideOverview();
    else if (place) await this.journey.showOverview(place.lat, place.lon);
    this.render();
  }

  /** The run as JSON: scenario, outcomes, diagnosis, window or route, assumption set and slot, for the CLI to reproduce. */
  private export(): void {
    const record = {
      schema: 1,
      exportedAt: new Date().toISOString(),
      ...this.meta,
      assumptionSet: this.understand.input?.assumptions.id ?? null,
      region: this.understand.region?.name ?? null,
      slotStartMs: this.runSlot,
      mission: this.missionId || null,
      scenario: this.ran,
      baseline: runs.outcome(this.baseline),
      result: runs.outcome(this.scenario),
      diagnosis: this.diagnosis,
      window: this.windowSlots,
      route: this.route,
      contract: this.model().contract,
    };
    downloadJson(
      `starthread-mission-${this.missionId || 'scenario'}-${this.runSlot}.json`,
      JSON.stringify(record, null, 1),
    );
  }
}
