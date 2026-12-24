/** One scenario run reduced to what Mission Control draws: the outcome, per-cell served fractions, gateways and
 * fairness. Shared by the network worker and the tests. */
import { computeLadder, type LadderInput } from './ladder';
import { applyScenario, type Scenario } from './levers';
import type { Outcome } from './diagnose';

/** What the pane needs from a scenario run: the outcome, the per-cell served fractions for the globe tint, and the
 * gateways routed through. Satellite verdicts stay in the worker; the Why pane keeps its own ladder on the main thread. */
export interface ScenarioResult extends Outcome {
  /** served fraction per region cell (problem order minus the place's own cell), for the cell overlay */
  cellServed: Float32Array;
  gatewaysUsed: { id: string; name: string; mbps: number; capacityMbps: number }[];
  gatewaysInReach: number;
  /** region cells (not background) receiving any traffic, and Jain's index over their served fractions */
  cellsReached: number;
  cellsTotal: number;
  jain: number;
}

/** Jain's fairness index over served fractions: 1 when every cell gets the same share, 1/n when one gets it all. */
export function jainIndex(x: ArrayLike<number>): number {
  let s = 0,
    q = 0;
  for (let i = 0; i < x.length; i++) {
    s += x[i]!;
    q += x[i]! * x[i]!;
  }
  return q > 0 ? (s * s) / (x.length * q) : 0;
}

export function scenarioResult(input: LadderInput, scenario: Scenario): ScenarioResult {
  const l = computeLadder(applyScenario(input, scenario));
  const n = input.region?.length ?? 0;
  const cellServed = new Float32Array(n);
  if (l.problem && l.state) {
    const C = l.problem.demand.length;
    for (let c = 1; c < C && c - 1 < n; c++) {
      const d = l.problem.demand[c]!;
      cellServed[c - 1] = d > 0 ? Math.min(1, Math.max(0, d - l.state.unmet[c]!) / d) : 0;
    }
  }
  const own = (input.region ?? []).map((c, i) => (c.background ? -1 : cellServed[i]!)).filter((v) => v >= 0);
  return {
    cellsReached: own.filter((v) => v > 1e-9).length,
    cellsTotal: own.length,
    jain: jainIndex(own),
    served: l.regionServedFraction,
    allocated: l.allocated,
    feasible: l.feasible,
    eligible: l.eligible,
    visible: l.visible,
    cellServed,
    gatewaysUsed: l.gatewaysUsed,
    gatewaysInReach: l.gatewaysInReach,
  };
}

export interface WindowSlot {
  tMs: number;
  baseline: Outcome;
  scenario: Outcome;
}

/** The same scenario over consecutive slots (Mission Control's window): one baseline and one scenario per snapshot. */
export function windowRun(
  base: LadderInput,
  snapshots: { tMs: number; positions: Float32Array }[],
  scenario: Scenario,
): WindowSlot[] {
  return snapshots.map(({ tMs, positions }) => {
    const input = { ...base, positions };
    const b = computeLadder(input);
    const s = computeLadder(applyScenario(input, scenario));
    const o = (l: typeof b): Outcome => ({
      served: l.regionServedFraction,
      allocated: l.allocated,
      feasible: l.feasible,
      eligible: l.eligible,
      visible: l.visible,
    });
    return { tMs, baseline: o(b), scenario: o(s) };
  });
}

export interface RouteSample {
  tMs: number;
  lat: number;
  lon: number;
  feasible: number;
  allocated: number;
  /** laser hops on the allocated satellite's feeder route, null when none */
  hops: number | null;
  gateway: string | null;
  /** great-circle distance to the nearest counted gateway, km */
  nearestGatewayKm: number;
}

function gcKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const r = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * r) / 2) ** 2 +
    Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.sqrt(h));
}

/** A route in time (the crossing): the place alone at each sample, the fleet as it is at that sample's instant. */
export function routeRun(
  base: LadderInput,
  samples: { tMs: number; lat: number; lon: number; positions: Float32Array }[],
): RouteSample[] {
  const counted = new Set(base.assumptions.gatewayStatusesCounted.value);
  const gws = base.gateways.filter((g) => counted.has(g.status));
  return samples.map((x) => {
    const l = computeLadder({ ...base, place: { lat: x.lat, lon: x.lon }, region: null, positions: x.positions });
    const v = l.verdicts.find((y) => y.rung === 'allocated') ?? null;
    return {
      tMs: x.tMs,
      lat: x.lat,
      lon: x.lon,
      feasible: l.feasible,
      allocated: l.allocated,
      hops: v?.hops ?? null,
      gateway: v?.gateway ?? null,
      nearestGatewayKm: gws.reduce((m, g) => Math.min(m, gcKm(x, g)), Infinity),
    };
  });
}

/** Points along the great circle from `a` to `b`, one per sample, with fractions 0..1. */
export function greatCircle(
  a: { lat: number; lon: number },
  b: { lat: number; lon: number },
  n: number,
): { lat: number; lon: number }[] {
  const r = Math.PI / 180;
  const v = (p: { lat: number; lon: number }) => [
    Math.cos(p.lat * r) * Math.cos(p.lon * r),
    Math.cos(p.lat * r) * Math.sin(p.lon * r),
    Math.sin(p.lat * r),
  ];
  const p = v(a),
    q = v(b);
  const d = Math.acos(Math.min(1, p[0]! * q[0]! + p[1]! * q[1]! + p[2]! * q[2]!));
  return Array.from({ length: n }, (_, k) => {
    const f = n === 1 ? 0 : k / (n - 1);
    const A = Math.sin((1 - f) * d) / Math.sin(d),
      B = Math.sin(f * d) / Math.sin(d);
    const x = A * p[0]! + B * q[0]!,
      y = A * p[1]! + B * q[1]!,
      z = A * p[2]! + B * q[2]!;
    return { lat: Math.atan2(z, Math.hypot(x, y)) / r, lon: Math.atan2(y, x) / r };
  });
}
