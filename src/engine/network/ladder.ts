import { neighbourSearch } from './neighbours';
import { feederLinks } from './feeder-links';
/** The five-state ladder: visible, eligible, feasible, allocated, delivered, for
 * one place, from the live fleet, the ground dataset, a regional demand file and an assumption set. Visibility is
 * geometric. Eligibility, feasibility and allocation use the shared downlink and routing rules. Delivery is
 * never claimed. Every exclusion carries a reason so the UI can answer "why not this satellite?". */
import { continuity, localAllocation } from './local-allocation';
import type { Mix } from '../traffic';
import { lookAngles, observerEcef, type Vec3 } from '../orbital/frames';
import { type Problem, type LaserEdge, type Allocation, C as cellsOf, linkOf } from './model';
import { site, type Site } from './geometry';
import { feederCapFor, gatewayCapacity, linkFor, linkRules } from './rules';
import { linkFactor } from './link-budget';
import { solveGreedy, GreedyState } from './greedy';

export type Provenance = 'observed' | 'stated' | 'inferred' | 'assumed' | 'modeled' | 'not claimed';

export interface AssumptionValue<T = number> {
  value: T;
  provenance: Provenance;
  source: string;
}

export interface AssumptionSet {
  id: string;
  title: string;
  units: string;
  userMaskDeg: AssumptionValue;
  gatewayMaskDeg: AssumptionValue;
  beamsPerSatellite: AssumptionValue;
  mbpsPerBeam: AssumptionValue;
  tdm: AssumptionValue;
  gatewayMbpsPerDish: AssumptionValue;
  gatewayDefaultDishes: AssumptionValue;
  laserMbpsPerLink: AssumptionValue;
  laserNeighbours: AssumptionValue;
  laserMaxRangeKm: AssumptionValue;
  laserHopLimit: AssumptionValue;
  backgroundWeight: AssumptionValue;
  gatewayStatusesCounted: AssumptionValue<string[]>;
  /** no link within this angle of the geostationary arc, seen from the cell (ADR-016 §4) */
  gsoExclusionDeg: AssumptionValue;
  /** cells one beam covers at nadir */
  nadirFootprintCells: AssumptionValue;
  /** at most this many cells share one beam by spread (1 = no spread) */
  beamSpreadMax: AssumptionValue;
  /** at most this many beams on one cell; null = uncapped */
  maxBeamsPerCell: AssumptionValue<number | null>;
  /** what one satellite's own feeder antennas carry to gateways in total; null = uncapped */
  satelliteFeederMbps: AssumptionValue<number | null>;
  /** each link's beam rate from the Ku link budget (ADR-017); absent or false = every beam at its ceiling */
  linkBudget?: AssumptionValue<boolean>;
  /** the full Ka uplink a gateway site may file, GHz: its spectrum share is its filed Ka uplink over this */
  gatewayKaUpGHzFull: AssumptionValue;
}

export interface RegionCell {
  traffic?: Mix;
  h3: string;
  lat: number;
  lon: number;
  population: number;
  demandMbps: number;
  background: boolean;
  /** hexagon vertices [lat, lon], from the pipeline (region files built after M3) */
  boundary?: [number, number][];
}

export interface GatewaySite {
  id: string;
  name: string;
  lat: number;
  lon: number;
  status: string;
  dishes: number;
  /** filed Ka uplink (GHz), all of it and without 27.5–28.35 GHz (US UMFUS); absent when nothing is filed */
  kaUpGHz?: number;
  kaUpNoUmfusGHz?: number;
}

/** What-ifs the Understand view exposes. */
export interface WhatIf {
  maskDeg: number;
  disabledGateways: Set<string>;
  demandMultiplier: number;
  /** multiplies the place's cell priority (Mission Control's priority lever); 1 when absent */
  homePriority?: number;
  /** US gateways lose 27.5–28.35 GHz (Mission Control's spectrum lever) */
  noUmfus?: boolean;
  /** 'throughput' (default): every region cell weighs 1, so dense cells win; 'share': a cell weighs the region's
   * mean demand over its own, so the scheduler fills small cells first (a fairness policy, not a different solver) */
  policy?: 'throughput' | 'share';
}

export interface LadderInput {
  /** the satellite assigned to the place's cell in the previous slot; the solve keeps it when it still fits */
  previousSatellite?: number;
  /** whole slots each satellite above the mask stays there (`staySlots`); 1 or more is stable through this slot */
  staySlots?: Map<number, number>;
  homeH3?: string;
  place: { lat: number; lon: number };
  /** ECEF km per satellite index, from the worker's last tick; NaN rows are skipped */
  positions: Float32Array;
  count: number;
  region: RegionCell[] | null;
  gateways: GatewaySite[];
  assumptions: AssumptionSet;
  whatIf: WhatIf;
}

export type ExclusionReason =
  | 'below horizon'
  | 'below mask'
  | 'excluded by downlink rules'
  | 'no gateway in view and no laser path'
  | 'no feeder path with residual capacity'
  | 'beams exhausted'
  | 'satellite capacity exhausted'
  | 'per-beam share used'
  | 'not needed: the place is served by another satellite';

export interface SatelliteVerdict {
  i: number;
  el: number;
  az: number;
  rangeKm: number;
  rung: 'visible' | 'eligible' | 'feasible' | 'allocated';
  reason: ExclusionReason | null;
  /** laser edge count on its feeder route, 0 for a direct gateway, null when none */
  hops: number | null;
  gateway: string | null;
  allocatedMbps: number;
}

export interface CellAllocation {
  traffic?: Mix;
  h3: string;
  population: number;
  met: number | null;
  /** Fleet indices sorted by allocated traffic to this geographic cell. */
  satellites: number[];
  trafficBySatellite: Record<number, number>;
}
export interface Ladder {
  local: CellAllocation | null;
  visible: number;
  eligible: number;
  feasible: number;
  allocated: number;
  delivered: 'not claimed';
  verdicts: SatelliteVerdict[];
  /** gateways the allocation actually routed through, with Mbps */
  gatewaysUsed: { id: string; name: string; mbps: number; capacityMbps: number }[];
  /** region-level served fraction, for the dials; null without a region */
  regionServedFraction: number | null;
  problem: Problem | null;
  state: GreedyState | null;
  /** index of the place's own cell in the problem, or null */
  placeCell: number | null;
  /** satellite indices in problem order */
  satIndex: number[];
  /** listed gateways any satellite of the problem can see; 0 means the list has no site within reach */
  gatewaysInReach: number;
}

/** A satellite farther than this from the region centre sees no cell above any mask; beyond it, satellites are only relays. */
const MAX_SAT_RANGE_KM = 2400;

function pos(positions: Float32Array, i: number): Vec3 {
  return [positions[i * 6]!, positions[i * 6 + 1]!, positions[i * 6 + 2]!];
}

/** Satellites in the problem: those that can serve a cell (within MAX_SAT_RANGE_KM) first, then relays within laser
 * reach of them (hop limit × laser range), which can carry a path to a gateway beyond the region. */
function problemSatellites(input: LadderInput, centre: Vec3): { sats: number[]; nearCount: number } {
  const a = input.assumptions;
  const relayRange = MAX_SAT_RANGE_KM + a.laserHopLimit.value * a.laserMaxRangeKm.value;
  const near: number[] = [],
    relay: number[] = [];
  for (let i = 0; i < input.count; i++) {
    const r = pos(input.positions, i);
    if (Number.isNaN(r[0])) continue;
    const d = Math.hypot(r[0] - centre[0], r[1] - centre[1], r[2] - centre[2]);
    if (d <= MAX_SAT_RANGE_KM) near.push(i);
    else if (d <= relayRange) relay.push(i);
  }
  return { sats: [...near, ...relay], nearCount: near.length };
}

/** Assumed laser topology: each satellite links to its nearest neighbours within range, symmetric edges. */
export function laserTopology(positions: Float32Array, a: AssumptionSet, sats: number[]): LaserEdge[] {
  const edges: LaserEdge[] = [];
  const seen = new Set<string>();
  const add = (f: number, t: number) => {
    const key = `${f}-${t}`;
    if (seen.has(key)) return;
    seen.add(key);
    edges.push({ from: f, to: t, cap: a.laserMbpsPerLink.value });
  };
  const nearest = neighbourSearch(positions, sats, a.laserNeighbours.value, a.laserMaxRangeKm.value);
  sats.forEach((_, u) => {
    for (const { v } of nearest(u)) {
      add(u, v);
      add(v, u);
    }
  });
  return edges;
}

export function regionalDemand(input: LadderInput) {
  const a = input.assumptions;
  // the place is one terminal (5 Mbps) inside its cell; its priority is its cell's, so it is served with its
  // neighbours rather than last because it is small
  const home = input.region?.find((c) => c.h3 === input.homeH3);
  const placeWeight =
    (home ? Math.max(1, (home.demandMbps * input.whatIf.demandMultiplier) / 5) : 1) * (input.whatIf.homePriority ?? 1);
  const cells: { lat: number; lon: number; demand: number; weight: number }[] = [
    { lat: input.place.lat, lon: input.place.lon, demand: 5, weight: placeWeight },
  ];
  const region = input.region ?? [];
  const mean = region.reduce((acc, c) => acc + c.demandMbps, 0) / Math.max(1, region.length);
  const share = (d: number) => (input.whatIf.policy === 'share' && d > 0 ? Math.min(1e3, mean / d) : 1);
  for (const c of region)
    cells.push({
      lat: c.lat,
      lon: c.lon,
      demand: c.demandMbps * input.whatIf.demandMultiplier,
      weight: (c.background ? a.backgroundWeight.value : 1) * share(c.demandMbps),
    });
  return cells;
}

/** Build the slot's problem: region cells (plus the place's own cell) × nearby satellites × counted gateways. */
export function buildProblem(input: LadderInput): {
  problem: Problem;
  satIndex: number[];
  placeCell: number;
  gw: GatewaySite[];
  gatewaysInReach: number;
} {
  const a = input.assumptions;
  const centre = observerEcef(input.place.lat, input.place.lon);
  const { sats: satIndex, nearCount } = problemSatellites(input, centre);
  const cells = regionalDemand(input);
  const gw = input.gateways.filter(
    (g) => a.gatewayStatusesCounted.value.includes(g.status) && !input.whatIf.disabledGateways.has(g.id),
  );
  const Cn = cells.length,
    Sn = satIndex.length,
    Gn = gw.length;
  const rules = linkRules(a, input.whatIf);
  const cellStart = new Int32Array(Cn + 1);
  const linkSat: number[] = [],
    linkShare: number[] = [],
    linkEl: number[] = [],
    linkRate: number[] = [];
  const budget = a.linkBudget?.value === true;
  // the regional model runs in clear sky (ADR-017)
  const rateOf = (st: Site, r: Vec3, el: number) =>
    budget ? linkFactor(el, Math.hypot(r[0] - st.o[0], r[1] - st.o[1], r[2] - st.o[2])) : 1;
  for (let c = 0; c < Cn; c++) {
    const st = site(cells[c]!.lat, cells[c]!.lon);
    for (let s = 0; s < nearCount; s++) {
      const r = pos(input.positions, satIndex[s]!);
      const lk = linkFor(st, r, rules);
      if (!lk) continue;
      linkSat.push(s);
      linkShare.push(lk.share);
      linkEl.push(lk.el);
      linkRate.push(rateOf(st, r, lk.el));
    }
    cellStart[c + 1] = linkSat.length;
  }
  const feeder = feederLinks(gw, satIndex, input.positions, a.gatewayMaskDeg.value);
  const problem: Problem = {
    demand: Float64Array.from(cells.map((c) => c.demand)),
    weight: Float64Array.from(cells.map((c) => c.weight)),
    beams: new Float64Array(Sn).fill(a.beamsPerSatellite.value),
    beamCap: new Float64Array(Sn).fill(a.mbpsPerBeam.value),
    background: new Float64Array(Sn),
    gwCap: Float64Array.from(gw.map((g) => gatewayCapacity(g, a, input.whatIf.noUmfus))),
    cellStart,
    linkSat: Int32Array.from(linkSat),
    share: Float64Array.from(linkShare),
    linkEl: Float32Array.from(linkEl),
    feeder,
    ...feederCapFor(a, Sn),
    laser: laserTopology(input.positions, a, satIndex),
    maxHops: a.laserHopLimit.value,
    maxBeamsPerCell: a.maxBeamsPerCell.value ?? Infinity,
    ...(budget ? { linkRate: Float32Array.from(linkRate) } : {}),
  };
  return { problem, satIndex, placeCell: 0, gw, gatewaysInReach: countGatewaysInReach(feeder, Sn, Gn) };
}

/** How many listed gateways any satellite of the problem can see: zero means the ground list has no site within reach. */
function countGatewaysInReach(feeder: Uint8Array, Sn: number, Gn: number): number {
  let n = 0;
  for (let g = 0; g < Gn; g++) {
    for (let s = 0; s < Sn; s++)
      if (feeder[s * Gn + g]) {
        n++;
        break;
      }
  }
  return n;
}

/** Initial elevation screen before downlink rules for every satellite above the horizon. */
function observedRungs(input: LadderInput): { verdicts: SatelliteVerdict[]; visible: number; eligible: number } {
  const verdicts: SatelliteVerdict[] = [];
  let visible = 0,
    eligible = 0;
  for (let i = 0; i < input.count; i++) {
    const r = pos(input.positions, i);
    if (Number.isNaN(r[0])) continue;
    const la = lookAngles(input.place.lat, input.place.lon, r);
    if (la.el <= 0) continue;
    visible++;
    const ok = la.el >= input.whatIf.maskDeg;
    if (ok) eligible++;
    verdicts.push({
      i,
      el: la.el,
      az: la.az,
      rangeKm: la.range,
      rung: ok ? 'eligible' : 'visible',
      reason: ok ? null : 'below mask',
      hops: null,
      gateway: null,
      allocatedMbps: 0,
    });
  }
  return { verdicts, visible, eligible };
}

/** Rungs 3-4, modeled: a feeder route on the empty network makes a satellite feasible; traffic to the place's own cell
 * makes it allocated; otherwise the scheduler's recorded reason, or "not needed". */
function modeledRungs(
  verdicts: SatelliteVerdict[],
  problem: Problem,
  satIndex: number[],
  placeCell: number,
  gw: GatewaySite[],
  state: GreedyState,
  allocation: Allocation,
): { feasible: number; allocated: number } {
  const byIndex = new Map(verdicts.map((v) => [v.i, v]));
  const fresh = new GreedyState(problem);
  let feasible = 0,
    allocated = 0;
  satIndex.forEach((si, s) => {
    const v = byIndex.get(si);
    if (!v || v.rung !== 'eligible') return;
    const l = linkOf(problem, placeCell, s);
    if (l < 0) {
      v.reason = 'excluded by downlink rules';
      v.rung = 'visible';
      return;
    }
    const route = fresh.bestPath(s);
    if (!route) {
      v.reason = 'no gateway in view and no laser path';
      return;
    }
    v.rung = 'feasible';
    v.hops = route.edges.length;
    v.gateway = gw[route.gateway]!.name;
    feasible++;
    const got = allocation.a[l]!;
    if (got > 1e-9) {
      v.rung = 'allocated';
      v.allocatedMbps = got;
      allocated++;
    } else
      v.reason =
        (state.reasons.get(placeCell)?.get(s) as ExclusionReason | undefined) ??
        'not needed: the place is served by another satellite';
  });
  return { feasible, allocated };
}

function regionServed(input: LadderInput, problem: Problem, allocation: Allocation): number | null {
  if (!input.region) return null;
  let dem = 0,
    srv = 0;
  for (let c = 1; c < cellsOf(problem); c++) {
    if (input.region[c - 1]!.background) continue;
    dem += problem.demand[c]!;
    for (let l = problem.cellStart[c]!; l < problem.cellStart[c + 1]!; l++) srv += allocation.a[l]!;
  }
  return dem > 0 ? srv / dem : null;
}

/** Compute the ladder for the place. Only satellites admitted to the point row can have a feasible route. */
export function computeLadder(input: LadderInput): Ladder {
  const { verdicts, visible, eligible } = observedRungs(input);
  const { problem, satIndex, placeCell, gw, gatewaysInReach } = buildProblem(input);
  const { allocation, state } = solveGreedy(
    problem,
    undefined,
    continuity(input, problem, satIndex, input.previousSatellite),
  );
  const { feasible, allocated } = modeledRungs(verdicts, problem, satIndex, placeCell, gw, state, allocation);
  const gatewaysUsed = gw
    .map((g, gi) => ({
      id: g.id,
      name: g.name,
      mbps: satIndex.reduce((acc, _si, s) => acc + allocation.y[s * gw.length + gi]!, 0),
      capacityMbps: problem.gwCap[gi]!,
    }))
    .filter((g) => g.mbps > 1e-9)
    .sort((x, y) => y.mbps - x.mbps);
  return {
    visible,
    eligible: eligible - verdicts.filter((v) => v.reason === 'excluded by downlink rules').length,
    feasible,
    allocated,
    delivered: 'not claimed',
    verdicts,
    gatewaysUsed,
    local: localAllocation(input, problem, allocation, satIndex),
    regionServedFraction: regionServed(input, problem, allocation),
    problem,
    state,
    placeCell,
    satIndex,
    gatewaysInReach,
  };
}
