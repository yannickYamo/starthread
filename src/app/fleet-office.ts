/** The Fleet Office: what the elements say about each shell's planes, how the fleet
 * compares with what was filed, how long satellites at a shell's altitude would last without propulsion, and a
 * synthetic replenishment horizon. The one causal link to the network runs through Mission Control: a launch batch is
 * a lever on the same ladder, so the Fleet Office never claims a network effect of its own. */
import type { Fleet } from '../engine/fleet/format';
import type { Shell } from '../engine/shells';
import { planesOf, type Plane } from '../engine/fleet-office/planes';
import { decayDays } from '../engine/fleet-office/decay';
import { replenish, steadyCadence, type ReplenishMonth } from '../engine/fleet-office/replenish';
import * as fo from '../ui/fleet-office';

export interface PlanShell {
  id: string;
  inclDeg: number;
  altKm: number;
  planes: number;
  perPlane: number;
  status: string;
  confidence: string;
  source: string;
}

interface Value<T = number> {
  value: T;
  provenance: string;
  source: string;
}

export interface FleetOps {
  id: string;
  designLifeYears: Value;
  randomFailurePerYear: Value;
  satellitesPerLaunch: Value;
  launchesPerMonth: Value;
  insertionAltKm: Value;
  raisingKmPerDay: Value;
  ballisticM2PerKg: Value;
  exosphereKSolarMin: Value;
  exosphereKMean: Value;
}

export interface FamilyRow {
  inclDeg: number;
  filed: PlanShell[];
  filedTotal: number;
  observed: number;
  shells: number[];
}

export interface ShellDetail {
  shell: Shell;
  planes: Plane[];
  onStation: number;
  offStation: number;
  medianAltKm: number;
  /** the largest plane's spread, degrees: wide when Gen1 and Gen2 planes interleave */
  maxSpreadDeg: number;
  decay: { altKm: number; solarMinDays: number; meanDays: number }[];
  raisingDays: number;
  target: number;
  steady: number;
  horizon: ReplenishMonth[];
  cadence: number;
}

/** Inclination families: filed shells and observed shells within half a degree of each other. */
export function families(plan: PlanShell[], shells: Shell[]): FamilyRow[] {
  const rows: FamilyRow[] = [];
  const find = (incl: number) => rows.find((r) => Math.abs(r.inclDeg - incl) <= 0.5);
  for (const p of plan) {
    const r =
      find(p.inclDeg) ??
      (rows.push({ inclDeg: p.inclDeg, filed: [], filedTotal: 0, observed: 0, shells: [] }), rows.at(-1)!);
    r.filed.push(p);
    r.filedTotal += p.planes * p.perPlane;
  }
  for (const s of shells) {
    const r =
      find(s.inclDeg) ??
      (rows.push({ inclDeg: s.inclDeg, filed: [], filedTotal: 0, observed: 0, shells: [] }), rows.at(-1)!);
    r.observed += s.count;
    r.shells.push(s.inclDeg);
  }
  return rows.sort((a, b) => b.observed - a.observed);
}

export class FleetOffice {
  plan: PlanShell[] = [];
  ops: FleetOps | null = null;
  /** launches per month sent to the selected shell in the synthetic horizon; null = the steady cadence */
  cadence: number | null = null;

  async load(base: string): Promise<void> {
    const get = <T>(url: string, fallback: T): Promise<T> =>
      fetch(url)
        .then((r) => (r.ok ? (r.json() as Promise<T>) : fallback))
        .catch(() => fallback);
    const [plan, ops] = await Promise.all([
      get<{ shells: PlanShell[] }>(`${base}data/fleet-plan.json`, { shells: [] }),
      get<FleetOps | null>(`${base}data/assumptions/fleet-ops-2026-10.json`, null),
    ]);
    this.plan = plan.shells;
    this.ops = ops;
  }

  /** Everything the pane shows for one shell, at the fleet's build time. */
  detail(fleet: Fleet, shell: Shell, family: FamilyRow | null): ShellDetail | null {
    const o = this.ops;
    if (!o) return null;
    const atJd = fleet.buildMs / 86400000 + 2440587.5;
    const p = planesOf(fleet, shell.indices, atJd);
    const decayAt = (altKm: number) => ({
      altKm,
      solarMinDays: decayDays(altKm, {
        ballisticM2PerKg: o.ballisticM2PerKg.value,
        solarFactor: 1,
        exosphereK: o.exosphereKSolarMin.value,
      }),
      meanDays: decayDays(altKm, {
        ballisticM2PerKg: o.ballisticM2PerKg.value,
        solarFactor: 1,
        exosphereK: o.exosphereKMean.value,
      }),
    });
    const life = o.designLifeYears.value * 12;
    // the target: the filed total scaled by this shell's share of its family's observed satellites, else today's count
    const target =
      family && family.filedTotal > 0
        ? Math.round((family.filedTotal * shell.count) / Math.max(1, family.observed))
        : shell.count;
    const steady = steadyCadence(target, life, o.randomFailurePerYear.value, o.satellitesPerLaunch.value);
    const cadence = this.cadence ?? steady;
    const raisingDays = (p.medianAltKm - o.insertionAltKm.value) / o.raisingKmPerDay.value;
    return {
      shell,
      planes: p.planes,
      onStation: p.onStation,
      offStation: p.offStation,
      medianAltKm: p.medianAltKm,
      maxSpreadDeg: Math.max(0, ...p.planes.map((x) => x.spreadDeg)),
      decay: [decayAt(p.medianAltKm), decayAt(o.insertionAltKm.value)],
      raisingDays,
      target,
      steady,
      cadence,
      horizon: replenish({
        onStation: p.onStation,
        target,
        designLifeMonths: life,
        randomFailurePerYear: o.randomFailurePerYear.value,
        satellitesPerLaunch: o.satellitesPerLaunch.value,
        launchesPerMonth: cadence,
        raisingMonths: Math.max(1, Math.round(raisingDays / 30)),
        months: 60,
      }),
    };
  }

  /** Plan against today, and the selected shell's planes, decay and horizon. */
  render(
    fleet: Fleet,
    shells: Shell[],
    selected: number | null,
    on: { rerender: () => void; batch: () => void },
  ): void {
    const fams = families(this.plan, shells);
    fo.renderPlan(fams);
    const shell = shells.find((s) => s.inclDeg === selected) ?? null;
    const family = shell ? (fams.find((f) => f.shells.includes(shell.inclDeg)) ?? null) : null;
    fo.renderShell(shell ? this.detail(fleet, shell, family) : null, {
      cadence: (v) => {
        this.cadence = v;
        on.rerender();
      },
      batch: on.batch,
    });
  }
}
