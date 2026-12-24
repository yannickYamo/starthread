/** Bottleneck diagnosis by intervention sensitivity: a fixed set of relaxations run on
 * the same slot, the best pair for its interaction, and the whole thing repeated under every assumption set so the
 * brief can say whether the preferred intervention survives the assumptions. Nothing here is a recommendation: the
 * engine reports gains, their non-additivity and their robustness, and writes the brief from those numbers only. */
import { computeLadder, type AssumptionSet, type GatewaySite, type Ladder, type LadderInput } from './ladder';
import { lookAngles } from '../orbital/frames';
import { applyScenario, type ExtraGateway, type Scenario } from './levers';

export type RelaxationKey = 'gateway' | 'beams' | 'laser' | 'mask' | 'priority';

export interface Relaxation {
  key: RelaxationKey;
  label: string;
  scenario: Scenario;
}

/** The fixed relaxation set. `+gateway` is filled in per place from the candidate pool. */
export function relaxations(candidate: ExtraGateway | null, maskDeg: number): Relaxation[] {
  const out: Relaxation[] = [];
  if (candidate)
    out.push({ key: 'gateway', label: `+gateway at ${candidate.name}`, scenario: { extraGateways: [candidate] } });
  out.push({ key: 'beams', label: 'beams ×2', scenario: { beamsMultiplier: 2 } });
  out.push({ key: 'laser', label: 'laser capacity ×2', scenario: { laserMultiplier: 2 } });
  out.push({ key: 'mask', label: `mask ${maskDeg - 5}°`, scenario: { maskDeg: maskDeg - 5 } });
  out.push({ key: 'priority', label: 'place priority ×4', scenario: { homePriority: 4 } });
  return out;
}

export interface Outcome {
  served: number | null;
  allocated: number;
  feasible: number;
  eligible: number;
  visible: number;
}

export interface DiagnosisRow extends Outcome {
  key: RelaxationKey;
  label: string;
  /** percentage points of the region's served share against the baseline; null without a region */
  deltaPp: number | null;
}

export interface PairRow extends Outcome {
  keys: [RelaxationKey, RelaxationKey];
  label: string;
  deltaPp: number | null;
  /** pair gain minus the sum of the two single gains; 0 means additive */
  interactionPp: number | null;
}

export interface SetVerdict {
  assumptionSet: string;
  baseline: Outcome;
  gains: Partial<Record<RelaxationKey, number | null>>;
  /** the relaxation with the largest positive gain, or null when none gains */
  preferred: RelaxationKey | null;
}

export interface Diagnosis {
  assumptionSet: string;
  baseline: Outcome;
  binding: { reason: string; count: number }[];
  gateways: { name: string; utilisation: number }[];
  candidate: ExtraGateway | null;
  single: DiagnosisRow[];
  pair: PairRow | null;
  sets: SetVerdict[];
  robustness: 'robust' | 'sensitive' | 'no-gain' | 'single-set';
  brief: string;
}

const EPS_PP = 0.05;

function outcome(l: Ladder): Outcome {
  return {
    served: l.regionServedFraction,
    allocated: l.allocated,
    feasible: l.feasible,
    eligible: l.eligible,
    visible: l.visible,
  };
}

function pp(after: number | null, before: number | null): number | null {
  return after === null || before === null ? null : Math.round((after - before) * 1000) / 10;
}

/** Sites the model does not count (filed, listed PoPs, or anything outside the counted statuses) ranked by how many
 * of the slot's eligible satellites see them: the pool for "+gateway at the best candidate site". */
export function candidateGateways(input: LadderInput, ladder: Ladder, n = 2): ExtraGateway[] {
  const counted = new Set(input.assumptions.gatewayStatusesCounted.value);
  const pool = input.gateways.filter((g) => !counted.has(g.status) && !input.whatIf.disabledGateways.has(g.id));
  const eligible = ladder.verdicts.filter((v) => v.rung !== 'visible').map((v) => v.i);
  const score = (g: GatewaySite) =>
    eligible.reduce((acc, i) => {
      const r: [number, number, number] = [
        input.positions[i * 6]!,
        input.positions[i * 6 + 1]!,
        input.positions[i * 6 + 2]!,
      ];
      return acc + (lookAngles(g.lat, g.lon, r).el >= input.assumptions.gatewayMaskDeg.value ? 1 : 0);
    }, 0);
  const ranked: ExtraGateway[] = pool
    .map((g) => ({ g, s: score(g) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .slice(0, n)
    .map(({ g }) => ({
      id: g.id,
      name: g.name,
      lat: g.lat,
      lon: g.lon,
      dishes: g.dishes || input.assumptions.gatewayDefaultDishes.value,
    }));
  if (ranked.length || eligible.length === 0) return ranked;
  // No listed site anywhere in view: the only gateway to try is a hypothetical one at the place itself, named so.
  return [
    {
      id: 'hypothetical-at-place',
      name: 'a hypothetical site at the place (none listed in view)',
      lat: input.place.lat,
      lon: input.place.lon,
      dishes: input.assumptions.gatewayDefaultDishes.value,
    },
  ];
}

/** Why eligible satellites stop short of carrying traffic, tallied by reason. */
export function bindingConstraints(l: Ladder): { reason: string; count: number }[] {
  const tally = new Map<string, number>();
  for (const v of l.verdicts) if (v.reason && v.rung !== 'visible') tally.set(v.reason, (tally.get(v.reason) ?? 0) + 1);
  return [...tally].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count);
}

export interface DiagnoseOptions {
  /** called after every ladder run with done/total; returning false cancels */
  onProgress?: (done: number, total: number) => boolean | void;
  /** a pause between runs so a worker can receive messages */
  breathe?: () => Promise<void>;
}

type Step = () => Promise<boolean>;

interface SetRun {
  base: Ladder;
  rows: DiagnosisRow[];
  pair: PairRow | null;
  candidate: ExtraGateway | null;
}

function row(key: RelaxationKey, label: string, l: Ladder, b: Outcome): DiagnosisRow {
  return { key, label, ...outcome(l), deltaPp: pp(l.regionServedFraction, b.served) };
}

/** "+gateway": the best of the candidate sites, each tried as a what-if gateway. */
async function bestGateway(
  input: LadderInput,
  b: Outcome,
  candidates: ExtraGateway[],
  step: Step,
): Promise<{ row: DiagnosisRow; candidate: ExtraGateway } | null | 'cancelled'> {
  let best: { row: DiagnosisRow; candidate: ExtraGateway } | null = null;
  for (const c of candidates) {
    const l = computeLadder(applyScenario(input, { extraGateways: [c] }));
    if (!(await step())) return 'cancelled';
    const r = row('gateway', `+gateway at ${c.name}`, l, b);
    if (!best || (r.deltaPp ?? -1) > (best.row.deltaPp ?? -1)) best = { row: r, candidate: c };
  }
  return best;
}

/** The two best singles combined, with their interaction (non-additivity). */
async function bestPair(
  input: LadderInput,
  b: Outcome,
  rows: DiagnosisRow[],
  candidate: ExtraGateway | null,
  step: Step,
): Promise<PairRow | null | 'cancelled'> {
  const top = [...rows].sort((x, y) => (y.deltaPp ?? -1) - (x.deltaPp ?? -1)).slice(0, 2);
  if (top.length < 2) return null;
  const all = relaxations(candidate, input.whatIf.maskDeg);
  const sc = top.map((t) => all.find((r) => r.key === t.key)!.scenario);
  const l = computeLadder(applyScenario(applyScenario(input, sc[0]!), sc[1]!));
  if (!(await step())) return 'cancelled';
  const d = pp(l.regionServedFraction, b.served);
  const [t0, t1] = [top[0]!, top[1]!];
  const interactionPp =
    d === null || t0.deltaPp === null || t1.deltaPp === null
      ? null
      : Math.round((d - t0.deltaPp - t1.deltaPp) * 10) / 10;
  return { keys: [t0.key, t1.key], label: `${t0.label} + ${t1.label}`, ...outcome(l), deltaPp: d, interactionPp };
}

/** One assumption set: baseline, the singles (gateway from the candidates), and the pair when asked. */
async function runSet(input: LadderInput, a: AssumptionSet, withPair: boolean, step: Step): Promise<SetRun | null> {
  const baseInput = { ...input, assumptions: a, whatIf: { ...input.whatIf, maskDeg: a.userMaskDeg.value } };
  const base = computeLadder(baseInput);
  if (!(await step())) return null;
  const b = outcome(base);
  const gw = await bestGateway(baseInput, b, candidateGateways(baseInput, base), step);
  if (gw === 'cancelled') return null;
  const rows: DiagnosisRow[] = gw ? [gw.row] : [];
  for (const r of relaxations(null, baseInput.whatIf.maskDeg)) {
    const l = computeLadder(applyScenario(baseInput, r.scenario));
    if (!(await step())) return null;
    rows.push(row(r.key, r.label, l, b));
  }
  const candidate = gw?.candidate ?? null;
  const pair = withPair ? await bestPair(baseInput, b, rows, candidate, step) : null;
  if (pair === 'cancelled') return null;
  return { base, rows, pair, candidate };
}

function preferredOf(rows: DiagnosisRow[]): RelaxationKey | null {
  const best = [...rows].sort((x, y) => (y.deltaPp ?? -1) - (x.deltaPp ?? -1))[0];
  return best && best.deltaPp !== null && best.deltaPp > EPS_PP ? best.key : null;
}

/** The diagnosis: the primary set in full, every other set without the pair, then the verdict and the brief. */
export async function diagnose(
  input: LadderInput,
  sets: AssumptionSet[],
  opts: DiagnoseOptions = {},
): Promise<Diagnosis | null> {
  const primary = sets.find((s) => s.id === input.assumptions.id) ?? input.assumptions;
  const others = sets.filter((s) => s.id !== primary.id);
  const total = 1 + 2 + 4 + 1 + others.length * (1 + 2 + 4);
  let done = 0;
  const step = async () => {
    done += 1;
    if (opts.onProgress?.(done, total) === false) return false;
    if (opts.breathe) await opts.breathe();
    return true;
  };
  const main = await runSet(input, primary, true, step);
  if (!main) return null;
  const verdicts: SetVerdict[] = [
    {
      assumptionSet: primary.id,
      baseline: outcome(main.base),
      gains: Object.fromEntries(main.rows.map((r) => [r.key, r.deltaPp])),
      preferred: preferredOf(main.rows),
    },
  ];
  for (const a of others) {
    const r = await runSet(input, a, false, step);
    if (!r) return null;
    verdicts.push({
      assumptionSet: a.id,
      baseline: outcome(r.base),
      gains: Object.fromEntries(r.rows.map((x) => [x.key, x.deltaPp])),
      preferred: preferredOf(r.rows),
    });
  }
  const prefs = new Set(verdicts.map((v) => v.preferred));
  const robustness: Diagnosis['robustness'] =
    verdicts.length === 1 ? 'single-set' : prefs.size === 1 ? (prefs.has(null) ? 'no-gain' : 'robust') : 'sensitive';
  const d: Diagnosis = {
    assumptionSet: primary.id,
    baseline: outcome(main.base),
    binding: bindingConstraints(main.base),
    gateways: main.base.gatewaysUsed.map((g) => ({
      name: g.name,
      utilisation: g.capacityMbps > 0 ? g.mbps / g.capacityMbps : 0,
    })),
    candidate: main.candidate,
    single: main.rows,
    pair: main.pair,
    sets: verdicts,
    robustness,
    brief: '',
  };
  d.brief = writeBrief(d, primary);
  return d;
}

/** "a, b and c" */
function listOf(items: string[]): string {
  return items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

const fmtPp = (x: number | null) => (x === null ? 'n/a' : `${x >= 0 ? '+' : ''}${x.toFixed(1)} pts`);

/** The decision brief, generated from the numbers above in the plan's format: baseline, binding constraints, each
 * relaxation, the pair and its interaction, robustness across sets, units and the assumption set. */
export function writeBrief(d: Diagnosis, a: AssumptionSet): string {
  const parts: string[] = [];
  parts.push(
    d.baseline.served === null
      ? `Baseline: the place alone is modeled (no regional demand file); ${d.baseline.allocated} of ${d.baseline.eligible} eligible satellites allocated.`
      : `Baseline served ${(100 * d.baseline.served).toFixed(0)}% of weighted demand (${d.baseline.allocated} of ${d.baseline.eligible} eligible satellites allocated).`,
  );
  if (d.binding.length)
    parts.push(
      `Binding constraints: ${d.binding
        .slice(0, 3)
        .map((b) => `${b.reason} (${b.count} satellites)`)
        .join('; ')}.`,
    );
  const busy = d.gateways.filter((g) => g.utilisation >= 0.9);
  if (busy.length)
    parts.push(
      `Feeder capacity is at ${busy.map((g) => `${g.name} (${(100 * g.utilisation).toFixed(0)}%)`).join(', ')}.`,
    );
  if (d.single.length)
    parts.push(`Relaxing one at a time: ${d.single.map((r) => `${r.label} ${fmtPp(r.deltaPp)}`).join('; ')}.`);
  const zero = d.single.filter((r) => r.deltaPp !== null && Math.abs(r.deltaPp) <= EPS_PP);
  if (zero.length)
    parts.push(
      `${listOf(zero.map((r) => r.label))} change${zero.length === 1 ? 's' : ''} nothing in this slot: a result, not a gap.`,
    );
  if (d.pair && d.pair.deltaPp !== null)
    parts.push(
      `${d.pair.label} together ${fmtPp(d.pair.deltaPp)}` +
        (d.pair.interactionPp !== null && Math.abs(d.pair.interactionPp) > EPS_PP
          ? ` (gains are not additive: ${d.pair.interactionPp > 0 ? 'the pair gains' : 'the pair loses'} ${Math.abs(d.pair.interactionPp).toFixed(1)} pts against the sum).`
          : ' (additive).'),
    );
  const names = (k: RelaxationKey | null) => (k === null ? 'nothing' : (d.single.find((r) => r.key === k)?.label ?? k));
  if (d.robustness === 'robust')
    parts.push(
      `Across the ${d.sets.length} assumption sets the preferred intervention is the same (${names(d.sets[0]!.preferred)}): robust.`,
    );
  else if (d.robustness === 'sensitive')
    parts.push(
      `Sensitive to assumptions: ${d.sets.map((s) => `${s.assumptionSet} prefers ${names(s.preferred)}`).join(', ')}.`,
    );
  else if (d.robustness === 'no-gain')
    parts.push(
      `No relaxation gains under any of the ${d.sets.length} sets: the limit is elsewhere (see the binding constraints).`,
    );
  else parts.push('One assumption set only; robustness not assessed.');
  const assumed = Object.values(a).filter(
    (v) =>
      typeof v === 'object' &&
      v !== null &&
      'provenance' in v &&
      (v as { provenance: string }).provenance !== 'published',
  ).length;
  parts.push(
    `Units are ${a.units}; assumption set "${a.id}" is on, with ${assumed} of its values not from a published source.`,
  );
  return parts.join(' ');
}
