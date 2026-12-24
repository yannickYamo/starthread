/** Understand: the five-state ladder for the current place, recomputed at every 15 s slot boundary and on
 * every what-if, from the live fleet, the ground dataset, the nearest regional demand file and the chosen assumption
 * set. Owns nothing on screen itself; the sheet's "Why" pane renders what this produces. */
import {
  type AssumptionSet,
  type GatewaySite,
  type Ladder,
  type LadderInput,
  type RegionCell,
  type WhatIf,
} from '../engine/network/ladder';
import { CapacityHistory } from '../engine/continuity';
import { timedCells, quarter } from '../engine/traffic';
import { worldGround } from './world-ground';
import { homeId, localGround } from './local-ground';
import { incumbent, slotStart, type Assignment, type SlotState } from '../engine/slot';
import { slotAssignment } from '../engine/network/assignment';
import { staySlots } from '../engine/network/stay';
import { filedKaUplinkGHz } from '../engine/network/spectrum';
import type { LadderRequest, LadderResponse } from '../engine/network/ladder-worker';
import { exportScenario, type ScenarioFile } from '../engine/network/scenario';
import { solveGreedy, solveDemandAware } from '../engine/network/greedy';
import {
  acrossAssumptionSets,
  acrossRegionExtents,
  interventionRobustness,
  type ConvergenceRow,
  type SensitivityRow,
} from '../engine/network/sensitivity';
import type { FleetFeed } from './fleet';
import type { GroundNetwork } from './ground-network';
import type { Place } from '../ui/geocode';

export interface RegionIndexEntry {
  name: string;
  lat: number;
  lon: number;
  radiusKm: number;
  cells: number;
  /** a wider-ring build (`<name>-r2.json`) exists for the convergence check */
  wider?: boolean;
}

export interface RegionFile {
  proxy?: boolean;
  name: string;
  region?: { lat: number; lon: number; radiusKm: number };
  source: { name: string; licence: string; citation?: string };
  demand: { takeRate: number; mbpsPerTerminal: number };
  cells: RegionCell[];
}

const REGION_REACH_KM = 120;

function haversineKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const r = 6371.0088;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180,
    dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(h));
}

export class Understand {
  assumptions: AssumptionSet | null = null;
  assumptionIds: string[] = ['gen2-public-2026-10', 'gen1-puchol-2022'];
  region: RegionFile | null = null;
  regionIndex: RegionIndexEntry[] = [];
  ladder: Ladder | null = null;
  whatIf: WhatIf = { maskDeg: 25, disabledGateways: new Set(), demandMultiplier: 1 };
  private place: Place | null = null;
  private lastSlot = 0;
  private choice: SlotState | null = null;
  private loading = false;
  private pending = false;
  private lastInput: LadderInput | null = null;
  /** simulation time of the positions in the last recompute */
  positionsMs = 0;
  /** the input of the last recompute: what Mission Control runs scenarios against */
  get input(): LadderInput | null {
    return this.lastInput;
  }
  private assumptionCache: AssumptionSet[] = [];
  private readonly indexLoaded: Promise<void>;
  onChange: (l: Ladder | null) => void = () => undefined;

  constructor(
    private readonly feed: Pick<FleetFeed, 'last' | 'count' | 'meta'>,
    private readonly ground: Pick<GroundNetwork, 'nodes'>,
    private readonly base: string,
  ) {
    this.indexLoaded = this.loadIndex().catch(() => {
      this.regionIndex = [];
    });
    this.worker.onmessage = (ev: MessageEvent<LadderResponse>) => this.onLadder(ev.data);
  }

  // declared before `ready`: class fields initialise in order, and a later initialiser would replace the resolver
  private markReady: () => void = () => undefined;
  private readonly worker = new Worker(new URL('../engine/network/ladder-worker.ts', import.meta.url), {
    type: 'module',
  });
  private requestId = 0;
  /** how long the last ladder took in the worker, for diagnostics */
  lastLadderMs = 0;
  /** resolves once the assumption set and the region index are loaded */
  readonly ready: Promise<void> = new Promise((r) => (this.markReady = r));

  async load(id = this.assumptionIds[0]!): Promise<void> {
    const res = await fetch(`${this.base}data/assumptions/${id}.json`);
    if (!res.ok) throw new Error(`assumption set ${id} not found`);
    this.assumptions = (await res.json()) as AssumptionSet;
    this.whatIf.maskDeg = this.assumptions.userMaskDeg.value;
    await this.indexLoaded;
    this.recompute(true);
    this.markReady();
  }

  /** The region index, fetched once; `setPlace` waits for it so a place restored from the URL at boot still finds
   * its study region however slowly the index loads. */
  private async loadIndex(): Promise<void> {
    const idx = await fetch(`${this.base}data/regions/index.json`);
    this.regionIndex = idx.ok ? ((await idx.json()) as RegionIndexEntry[]) : [];
  }

  /** A new place: find the nearest study region within reach, else model the place alone. */
  async setPlace(p: Place | null): Promise<void> {
    this.requestId++;
    this.pending = false;
    this.loading = true;
    this.lastInput = null;
    this.ladder = null;
    this.place = p;
    this.choice = null;
    this.whatIf.disabledGateways.clear();
    this.region = null;
    this.cached = null;
    this.capacityHistory = new CapacityHistory();
    this.onChange(null);
    await this.indexLoaded;
    if (this.place !== p) return; // a newer place arrived while the index was loading
    if (p && (this.feed.meta.namePrefix ?? 'STARLINK') === 'STARLINK') {
      const near = this.regionIndex.map((r) => ({ r, d: haversineKm(p, r) })).sort((a, b) => a.d - b.d)[0];
      if (near && near.d <= REGION_REACH_KM) {
        const res = await fetch(`${this.base}data/regions/${near.r.name}.json`).catch(() => null);
        const region = res?.ok ? ((await res.json().catch(() => null)) as RegionFile | null) : null;
        if (this.place !== p) return;
        this.region = region;
      } else {
        const region = await localGround(this.base, p).catch(() => null);
        if (this.place !== p) return;
        this.region = region;
      }
    }
    if (p && !this.region && (this.feed.meta.namePrefix ?? 'STARLINK') === 'STARLINK') {
      const estimate = await worldGround(this.base, homeId(p)).catch(() => null);
      if (this.place !== p) return;
      this.region = estimate;
    }
    this.loading = false;
    this.recompute(true);
  }

  gatewaySites(): GatewaySite[] {
    return this.ground.nodes
      .filter((n) => n.kind === 'gateway')
      .map((n) => ({
        id: n.id,
        name: n.name,
        lat: n.lat,
        lon: n.lon,
        status: n.status,
        dishes: n.dishes,
        kaUpGHz: filedKaUplinkGHz(n.frequencies),
        kaUpNoUmfusGHz:
          n.country === 'US' || n.source.includes('FCC')
            ? filedKaUplinkGHz(n.frequencies, true)
            : filedKaUplinkGHz(n.frequencies),
      }));
  }

  /** Every tick: recompute only when a slot boundary passed, so the ladder moves with the real schedule. `choice` is
   * the slot on screen; a solve starts from its satellite (see `incumbent`). */
  onTick(nowMs: number, choice?: SlotState | null): void {
    this.choice = choice ?? null;
    const s = slotStart(nowMs);
    if (s === this.lastSlot || this.pending || this.loading) return;
    this.recompute(false);
  }

  setWhatIf(patch: Partial<WhatIf>): void {
    Object.assign(this.whatIf, patch);
    this.recompute(true);
  }

  toggleGateway(id: string): void {
    if (this.whatIf.disabledGateways.has(id)) this.whatIf.disabledGateways.delete(id);
    else this.whatIf.disabledGateways.add(id);
    this.recompute(true);
  }

  capacityHistory = new CapacityHistory();
  private cached: { time: number; cells: RegionCell[] } | null = null;
  private demandAt(ms: number) {
    if (!this.region) return null;
    const time = quarter(ms);
    if (this.cached?.time !== time) this.cached = { time, cells: timedCells(this.region.cells, time) };
    return this.cached.cells;
  }

  recompute(force: boolean): void {
    if (this.loading) return;
    const last = this.feed.last;
    if (!this.place || !this.assumptions || !last) {
      this.ladder = null;
      this.onChange(null);
      return;
    }
    if (!force && this.pending) return;
    this.pending = true;
    this.lastSlot = slotStart(last.tMs);
    this.positionsMs = last.tMs;
    this.lastInput = {
      // Both follow the what-if mask, so a re-solve at another mask keeps its memory and its stable set in step.
      previousSatellite: incumbent(this.choice, this.lastSlot),
      staySlots: staySlots(last.buf, this.feed.count, this.place, this.whatIf.maskDeg),
      place: this.place,
      homeH3: homeId(this.place),
      positions: last.buf,
      count: this.feed.count,
      region: this.demandAt(last.tMs),
      gateways: this.gatewaySites(),
      assumptions: this.assumptions,
      whatIf: { ...this.whatIf, disabledGateways: new Set(this.whatIf.disabledGateways) },
    };
    const id = ++this.requestId;
    this.worker.postMessage({ id, input: this.lastInput } satisfies LadderRequest);
  }

  /** What a ladder assigns the slot it was solved in (`slotAssignment`); `undefined` while there is no ladder. */
  assignment(l: Ladder | null): Assignment | null | undefined {
    return l && this.lastInput ? slotAssignment(l, this.lastInput, this.positionsMs) : undefined;
  }

  /** The worker's answer: kept only if it is the newest request's (a newer place or what-if supersedes it). */
  private onLadder(r: LadderResponse): void {
    if (r.id !== this.requestId) return;
    this.pending = false;
    this.ladder = r.ladder;
    this.lastLadderMs = r.ms;
    this.onChange(this.ladder);
  }

  /** The current place's label, for sentences such as "routed for Paris". */
  placeLabel(): string {
    return this.place?.label.split(',')[0] ?? 'this place';
  }

  /** Every published assumption set, fetched once. */
  async allAssumptionSets(): Promise<AssumptionSet[]> {
    if (this.assumptionCache.length === 0)
      this.assumptionCache = await Promise.all(
        this.assumptionIds.map(async (id) => {
          const res = await fetch(`${this.base}data/assumptions/${id}.json`);
          if (!res.ok) throw new Error(`assumption set ${id} not found`);
          return (await res.json()) as AssumptionSet;
        }),
      );
    return this.assumptionCache;
  }

  /** The wider-ring build of the current region (`<name>-r2.json`), when the pipeline produced one. */
  private async widerRegion(): Promise<RegionCell[] | null> {
    if (!this.region || !this.regionIndex.find((r) => r.name === this.region?.name)?.wider) return null;
    const res = await fetch(`${this.base}data/regions/${this.region.name}-r2.json`);
    return res.ok ? timedCells(((await res.json()) as RegionFile).cells, this.positionsMs) : null;
  }

  /** Sensitivity and robustness of the current slot: the ladder under every assumption set, the region
   * with and without its background ring, and the three what-ifs judged across sets. Reads what the sheet shows; it
   * does not change the screen. */
  async sensitivity(): Promise<SensitivityReport | null> {
    const input = this.lastInput;
    if (!input || !this.ladder) return null;
    const sets = await this.allAssumptionSets();
    const wider = await this.widerRegion();
    const topGateway = this.ladder.gatewaysUsed[0]?.id ?? null;
    const interventions = {
      lowerMask: interventionRobustness(
        input,
        (i) => ({ ...i, whatIf: { ...i.whatIf, maskDeg: i.whatIf.maskDeg - 5 } }),
        sets,
      ),
      disableTopGateway: topGateway
        ? interventionRobustness(
            input,
            (i) => ({ ...i, whatIf: { ...i.whatIf, disabledGateways: new Set([topGateway]) } }),
            sets,
          )
        : null,
      doubleDemand: interventionRobustness(
        input,
        (i) => ({ ...i, whatIf: { ...i.whatIf, demandMultiplier: i.whatIf.demandMultiplier * 2 } }),
        sets,
      ),
    };
    return {
      region: this.region?.name ?? null,
      slotStartMs: this.lastSlot,
      assumptionSets: acrossAssumptionSets(input, sets),
      extents: acrossRegionExtents(input, wider),
      topGateway,
      interventions,
    };
  }
}

export interface SensitivityReport {
  region: string | null;
  slotStartMs: number;
  assumptionSets: SensitivityRow[];
  extents: ConvergenceRow[];
  topGateway: string | null;
  interventions: {
    lowerMask: ReturnType<typeof interventionRobustness>;
    disableTopGateway: ReturnType<typeof interventionRobustness> | null;
    doubleDemand: ReturnType<typeof interventionRobustness>;
  };
}

/** The current slot as a reproducible scenario file, with the greedy and demand-aware allocations embedded. */
export function scenarioOf(
  u: Understand,
  meta: { modelVersion: string; fleetBuildMs: number; constellation: string; place: { lat: number; lon: number } },
): ScenarioFile | null {
  const l = u.ladder;
  if (!l?.problem || !u.assumptions) return null;
  const p = l.problem;
  return exportScenario(
    p,
    { greedy: solveGreedy(p).allocation, demandAware: solveDemandAware(p, 40, 0).allocation },
    {
      ...meta,
      assumptionSet: u.assumptions.id,
      region: u.region?.name ?? null,
      whatIf: {
        maskDeg: u.whatIf.maskDeg,
        disabledGateways: [...u.whatIf.disabledGateways],
        demandMultiplier: u.whatIf.demandMultiplier,
      },
      slotStartMs: slotStart(u.positionsMs),
    },
  );
}
