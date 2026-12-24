/** Mission Control's levers: a scenario is a set of changes applied to the ladder's input,
 * never to the engine, so every lever is the same formulation with different numbers and the baseline is the input
 * untouched. Each lever names the assumption it overrides so the pane can show its source. */
import type { AssumptionSet, GatewaySite, LadderInput } from './ladder';
import { geodetic } from '../orbital/frames';

export interface ExtraGateway {
  id: string;
  name: string;
  lat: number;
  lon: number;
  dishes: number;
}

/** A counterfactual change of altitude for one shell: the satellites whose altitude lies in [fromAltKm ± tolKm]
 * are moved radially to toAltKm, in order (by index) up to `fraction` of them. Labelled "counterfactual" wherever shown. */
export interface Lowering {
  fromAltKm: number;
  toAltKm: number;
  tolKm: number;
  fraction: number;
}

/** A launch-day batch: `count` satellites evenly phased in the orbital plane of satellite `refIndex` (the plane it
 * flies in at the slot instant), at `altKm`. Geometry only, labelled "added" wherever shown. */
export interface AddedPlane {
  refIndex: number;
  count: number;
  altKm: number;
}

export interface Scenario {
  maskDeg?: number;
  demandMultiplier?: number;
  disabledGateways?: string[];
  extraGateways?: ExtraGateway[];
  /** multiplies beams per satellite (the "+beams" relaxation uses 2) */
  beamsMultiplier?: number;
  /** overrides the assumption set's TDM slots per beam */
  tdm?: number;
  laserHopLimit?: number;
  /** multiplies laser capacity per link */
  laserMultiplier?: number;
  /** multiplies the place's cell priority */
  homePriority?: number;
  lowering?: Lowering;
  addedPlane?: AddedPlane;
  /** the scheduler's priority policy: throughput (default) or share (small cells first) */
  policy?: 'throughput' | 'share';
  /** Puchol's levers (ADR-016): GSO protection angle, cells one beam may spread over, beams per cell (null = uncapped) */
  gsoExclusionDeg?: number;
  beamSpreadMax?: number;
  maxBeamsPerCell?: number | null;
  /** US gateways without 27.5–28.35 GHz (UMFUS priority): each US site's spectrum share drops to its filed Ka uplink
   * outside that band */
  noUmfus?: boolean;
}

export const EMPTY_SCENARIO: Scenario = {};

function scaled(a: AssumptionSet, key: keyof AssumptionSet, value: number | null): AssumptionSet {
  const v = a[key] as { value: number | null; provenance: string; source: string };
  return { ...a, [key]: { ...v, value, provenance: 'what-if' } };
}

/** The assumption set with the scenario's overrides, each marked `what-if` in its provenance. */
export function assumptionsFor(a: AssumptionSet, s: Scenario): AssumptionSet {
  let out = a;
  if (s.beamsMultiplier !== undefined)
    out = scaled(out, 'beamsPerSatellite', a.beamsPerSatellite.value * s.beamsMultiplier);
  if (s.tdm !== undefined) out = scaled(out, 'tdm', s.tdm);
  if (s.laserHopLimit !== undefined) out = scaled(out, 'laserHopLimit', s.laserHopLimit);
  if (s.laserMultiplier !== undefined)
    out = scaled(out, 'laserMbpsPerLink', a.laserMbpsPerLink.value * s.laserMultiplier);
  if (s.gsoExclusionDeg !== undefined) out = scaled(out, 'gsoExclusionDeg', s.gsoExclusionDeg);
  if (s.beamSpreadMax !== undefined) out = scaled(out, 'beamSpreadMax', s.beamSpreadMax);
  if (s.maxBeamsPerCell !== undefined) out = scaled(out, 'maxBeamsPerCell', s.maxBeamsPerCell);
  return out;
}

/** Positions with the lowering counterfactual applied: a radial move of the chosen satellites. */
export function loweredPositions(positions: Float32Array, count: number, l: Lowering): Float32Array {
  const out = Float32Array.from(positions);
  const candidates: number[] = [];
  for (let i = 0; i < count; i++) {
    const x = positions[i * 6]!,
      y = positions[i * 6 + 1]!,
      z = positions[i * 6 + 2]!;
    if (Number.isNaN(x)) continue;
    const alt = geodetic([x, y, z]).altKm;
    if (Math.abs(alt - l.fromAltKm) <= l.tolKm) candidates.push(i);
  }
  const n = Math.round(candidates.length * Math.min(1, Math.max(0, l.fraction)));
  for (const i of candidates.slice(0, n)) {
    const x = positions[i * 6]!,
      y = positions[i * 6 + 1]!,
      z = positions[i * 6 + 2]!;
    const g = geodetic([x, y, z]);
    const r = Math.hypot(x, y, z);
    const k = (r - g.altKm + l.toAltKm) / r;
    out[i * 6] = x * k;
    out[i * 6 + 1] = y * k;
    out[i * 6 + 2] = z * k;
  }
  return out;
}

const OMEGA_E = 7.2921159e-5; // rad/s

/** Positions with a batch added in the plane of `refIndex`: the plane normal is r × (v + ω × r) (the Earth-fixed
 * velocity turned inertial), and the batch is r rotated about it by evenly spaced angles, offset half a step from the
 * reference so no added satellite sits on it. Needs the reference's velocity (the live tick carries it). */
export function addPlane(
  positions: Float32Array,
  count: number,
  p: AddedPlane,
): { positions: Float32Array; count: number } {
  const k = p.refIndex * 6;
  const r = [positions[k]!, positions[k + 1]!, positions[k + 2]!];
  const vE = [positions[k + 3]!, positions[k + 4]!, positions[k + 5]!];
  const v = [vE[0]! - OMEGA_E * r[1]!, vE[1]! + OMEGA_E * r[0]!, vE[2]!];
  const h = [r[1]! * v[2]! - r[2]! * v[1]!, r[2]! * v[0]! - r[0]! * v[2]!, r[0]! * v[1]! - r[1]! * v[0]!];
  const hn = Math.hypot(h[0]!, h[1]!, h[2]!);
  const rn = Math.hypot(r[0]!, r[1]!, r[2]!);
  if (!(hn > 0) || !(rn > 0)) return { positions, count };
  const u = h.map((x) => x / hn);
  const e = r.map((x) => x / rn);
  const w = [u[1]! * e[2]! - u[2]! * e[1]!, u[2]! * e[0]! - u[0]! * e[2]!, u[0]! * e[1]! - u[1]! * e[0]!]; // u × e, in plane
  const radius = rn - geodetic([r[0]!, r[1]!, r[2]!]).altKm + p.altKm;
  const out = new Float32Array((count + p.count) * 6);
  out.set(positions.subarray(0, count * 6));
  for (let j = 0; j < p.count; j++) {
    const th = (2 * Math.PI * (j + 0.5)) / p.count;
    const c = Math.cos(th),
      sn = Math.sin(th);
    for (let a = 0; a < 3; a++) out[(count + j) * 6 + a] = radius * (c * e[a]! + sn * w[a]!);
  }
  return { positions: out, count: count + p.count };
}

/** The ladder input for a scenario: the baseline input with every lever applied. */
export function applyScenario(base: LadderInput, s: Scenario): LadderInput {
  const gateways: GatewaySite[] = [
    ...base.gateways,
    ...(s.extraGateways ?? []).map((g) => ({ ...g, status: 'what-if' })),
  ];
  const assumptions = assumptionsFor(base.assumptions, s);
  if (s.extraGateways?.length)
    assumptions.gatewayStatusesCounted = {
      ...assumptions.gatewayStatusesCounted,
      value: [...assumptions.gatewayStatusesCounted.value, 'what-if'],
    };
  const disabled = new Set(base.whatIf.disabledGateways);
  for (const id of s.disabledGateways ?? []) disabled.add(id);
  let positions = s.lowering ? loweredPositions(base.positions, base.count, s.lowering) : base.positions;
  let count = base.count;
  if (s.addedPlane) ({ positions, count } = addPlane(positions, count, s.addedPlane));
  return {
    ...base,
    gateways,
    assumptions,
    positions,
    count,
    whatIf: {
      maskDeg: s.maskDeg ?? base.whatIf.maskDeg,
      noUmfus: s.noUmfus ?? base.whatIf.noUmfus,
      disabledGateways: disabled,
      demandMultiplier: s.demandMultiplier ?? base.whatIf.demandMultiplier,
      homePriority: (base.whatIf.homePriority ?? 1) * (s.homePriority ?? 1),
      policy: s.policy ?? base.whatIf.policy,
    },
  };
}

/** One line per lever, for the pane and the brief. */
export function describeScenario(s: Scenario, a: AssumptionSet): string[] {
  const out: string[] = [];
  if (s.maskDeg !== undefined) out.push(`mask ${s.maskDeg}° (set: ${a.userMaskDeg.value}°)`);
  if (s.demandMultiplier !== undefined) out.push(`demand ×${s.demandMultiplier}`);
  if (s.disabledGateways?.length)
    out.push(`${s.disabledGateways.length} gateway${s.disabledGateways.length > 1 ? 's' : ''} disabled`);
  if (s.extraGateways?.length)
    out.push(`+${s.extraGateways.length} gateway at ${s.extraGateways.map((g) => g.name).join(', ')}`);
  if (s.beamsMultiplier !== undefined) out.push(`beams ×${s.beamsMultiplier} (set: ${a.beamsPerSatellite.value})`);
  if (s.tdm !== undefined) out.push(`${s.tdm} TDM slots per beam (set: ${a.tdm.value})`);
  if (s.laserHopLimit !== undefined) out.push(`laser hop limit ${s.laserHopLimit} (set: ${a.laserHopLimit.value})`);
  if (s.laserMultiplier !== undefined) out.push(`laser capacity ×${s.laserMultiplier}`);
  if (s.homePriority !== undefined) out.push(`place priority ×${s.homePriority}`);
  if (s.lowering)
    out.push(
      `counterfactual: ${Math.round(100 * s.lowering.fraction)}% of the ${s.lowering.fromAltKm} km shell moved to ${s.lowering.toAltKm} km`,
    );
  if (s.addedPlane) out.push(`added: ${s.addedPlane.count} satellites at ${s.addedPlane.altKm} km in one plane`);
  if (s.policy === 'share') out.push('policy: share (small cells first)');
  return [...out, ...describeCapacityLevers(s, a)];
}

/** Puchol's levers (ADR-016), one line each. */
function describeCapacityLevers(s: Scenario, a: AssumptionSet): string[] {
  const out: string[] = [];
  if (s.gsoExclusionDeg !== undefined)
    out.push(`GSO protection ±${s.gsoExclusionDeg}° (set: ±${a.gsoExclusionDeg.value}°)`);
  if (s.beamSpreadMax !== undefined) out.push(`beam spread up to ${s.beamSpreadMax} cells`);
  if (s.maxBeamsPerCell !== undefined) out.push(`beams per cell: ${s.maxBeamsPerCell ?? 'uncapped'}`);
  if (s.noUmfus) out.push('US gateways without 27.5–28.35 GHz');
  return out;
}
