/** Summaries of Mission Control's multi-instant runs (a window of slots, a route in time), as the pane prints them. */
import type { Outcome } from '../engine/network/diagnose';
import type { Mission } from './missions';
import { greatCircle, type ScenarioResult, type RouteSample, type WindowSlot } from '../engine/network/scenario-run';
import type { RegionCell } from '../engine/network/ladder';
import type { OrbitalScene } from './scene';

export function outcome(r: ScenarioResult | null): Outcome | null {
  return r
    ? { served: r.served, allocated: r.allocated, feasible: r.feasible, eligible: r.eligible, visible: r.visible }
    : null;
}

export function routePoints(route: NonNullable<Mission['route']>, t0: number) {
  const n = Math.round((route.hours * 60) / route.stepMin) + 1;
  return greatCircle(route.from, route.to, n).map(({ lat, lon }, k) => ({
    lat,
    lon,
    tMs: t0 + k * route.stepMin * 60000,
  }));
}

/** A window's scenario as one outcome for the contract: the slot with the median scenario served share. */
export function windowScenario(w: WindowSlot[] | null): Outcome | null {
  if (!w?.length) return null;
  return [...w].sort((a, b) => (a.scenario.served ?? 0) - (b.scenario.served ?? 0))[Math.floor(w.length / 2)]!.scenario;
}

function stat(xs: (number | null)[]): string {
  const v = xs.filter((x): x is number => x !== null);
  if (!v.length) return 'n/a';
  const mean = v.reduce((a, b) => a + b, 0) / v.length;
  return `${(100 * mean).toFixed(1)}% (${(100 * Math.min(...v)).toFixed(1)}–${(100 * Math.max(...v)).toFixed(1)})`;
}

export function windowLine(w: WindowSlot[] | null): string | null {
  if (!w?.length) return null;
  const d = w.map((x) => (x.scenario.served ?? 0) - (x.baseline.served ?? 0));
  return `over ${w.length} slots (${((w.length * 15) / 60).toFixed(1)} min): served ${stat(w.map((x) => x.baseline.served))} → ${stat(w.map((x) => x.scenario.served))}; change ${(100 * Math.min(...d)).toFixed(1)} to ${(100 * Math.max(...d)).toFixed(1)} pts by slot`;
}

export function routeLine(r: RouteSample[] | null): string | null {
  if (!r?.length) return null;
  const ok = r.filter((x) => x.feasible > 0).length;
  const relayed = r.filter((x) => (x.hops ?? 0) >= 1).length;
  const gaps = r.filter((x) => x.feasible === 0).map((x) => `${x.lat.toFixed(0)}° ${x.lon.toFixed(0)}°`);
  return `${ok} of ${r.length} samples have a path to a counted gateway (${((100 * ok) / r.length).toFixed(0)}% of the route's time); ${relayed} of them through laser relays${gaps.length ? `; no path at ${gaps.join(', ')}` : ''}. Geometry and the hop limit only; no capacity is claimed for the aircraft.`;
}

/** The region's cells on the globe: baseline and scenario with the wipe. Cleared when there is no region or no
 * baseline. */
export function showCells(
  scene: OrbitalScene,
  cells: RegionCell[] | null,
  base: Float32Array | null,
  scen: Float32Array | null,
  wipe: number,
): void {
  if (!cells || !base) {
    scene.cells.clear();
    return;
  }
  scene.cells.set(cells, base, scen);
  scene.cells.setWipe(scen ? wipe : 1);
}

/** Which slot the results on screen belong to, and whether the live slot has moved on. */
export function slotLine(runSlot: number, nowSlot: number): string {
  const at = (ms: number) => new Date(ms).toISOString().slice(11, 19);
  if (!runSlot || runSlot === nowSlot) return `slot ${at(nowSlot)} UTC`;
  return `results for the slot at ${at(runSlot)} UTC; the live slot has moved on; Run or Diagnose starts again from the live slot`;
}

/** The strip's "projected" label: null when only the live baseline is on screen. */
export function projectedLabel(route: boolean, scenario: boolean, diagnosis: boolean, levers: string[]): string | null {
  if (route) return 'route over the next hours';
  if (!scenario && !diagnosis) return null;
  if (diagnosis && !scenario) return 'diagnosis relaxations';
  return levers.join(', ') || 'scenario';
}
