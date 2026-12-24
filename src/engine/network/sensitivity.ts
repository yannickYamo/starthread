/** Sensitivity and robustness: the same slot under several assumption sets
 * and region extents, so a conclusion can say which assumptions it survives. A ranking that flips between sets is
 * reported as a flip, never averaged away. */
import { computeLadder, type AssumptionSet, type LadderInput, type RegionCell } from './ladder';

export interface SensitivityRow {
  assumptionSet: string;
  visible: number;
  eligible: number;
  feasible: number;
  allocated: number;
  regionServedFraction: number | null;
  gatewaysUsed: number;
}

/** The ladder under each assumption set, same place, same fleet, same what-ifs. */
export function acrossAssumptionSets(input: LadderInput, sets: AssumptionSet[]): SensitivityRow[] {
  return sets.map((a) => {
    const l = computeLadder({ ...input, assumptions: a, whatIf: { ...input.whatIf, maskDeg: a.userMaskDeg.value } });
    return {
      assumptionSet: a.id,
      visible: l.visible,
      eligible: l.eligible,
      feasible: l.feasible,
      allocated: l.allocated,
      regionServedFraction: l.regionServedFraction,
      gatewaysUsed: l.gatewaysUsed.length,
    };
  });
}

export interface ConvergenceRow {
  label: string;
  cells: number;
  backgroundCells: number;
  allocated: number;
  regionServedFraction: number | null;
}

/** Boundary robustness: the place's answer with the region as given, with its background ring removed, and with a
 * wider ring when one is supplied. A stable `allocated` across the three is what the plan calls converged. */
export function acrossRegionExtents(input: LadderInput, wider: RegionCell[] | null): ConvergenceRow[] {
  const variants: { label: string; region: RegionCell[] | null }[] = [
    { label: 'no background ring', region: input.region ? input.region.filter((c) => !c.background) : null },
    { label: 'as modeled', region: input.region },
  ];
  if (wider) variants.push({ label: 'wider ring', region: wider });
  return variants.map((v) => {
    const l = computeLadder({ ...input, region: v.region });
    return {
      label: v.label,
      cells: v.region?.filter((c) => !c.background).length ?? 0,
      backgroundCells: v.region?.filter((c) => c.background).length ?? 0,
      allocated: l.allocated,
      regionServedFraction: l.regionServedFraction,
    };
  });
}

/** An intervention compared across assumption sets: the effect on the region's served fraction, and whether the sign
 * of the effect is the same under every set (a robust conclusion) or not (reported as such). */
export function interventionRobustness(
  base: LadderInput,
  intervene: (i: LadderInput) => LadderInput,
  sets: AssumptionSet[],
): {
  rows: { assumptionSet: string; before: number | null; after: number | null; deltaPp: number | null }[];
  robust: boolean;
} {
  const rows = sets.map((a) => {
    const b = computeLadder({ ...base, assumptions: a, whatIf: { ...base.whatIf, maskDeg: a.userMaskDeg.value } });
    const afterInput = intervene({ ...base, assumptions: a, whatIf: { ...base.whatIf, maskDeg: a.userMaskDeg.value } });
    const after = computeLadder(afterInput);
    const before = b.regionServedFraction;
    const aft = after.regionServedFraction;
    return {
      assumptionSet: a.id,
      before,
      after: aft,
      deltaPp: before !== null && aft !== null ? Math.round((aft - before) * 1000) / 10 : null,
    };
  });
  const signs = new Set(
    rows.map((r) => (r.deltaPp === null ? 'n' : r.deltaPp > 0.05 ? '+' : r.deltaPp < -0.05 ? '-' : '0')),
  );
  return { rows, robust: signs.size === 1 };
}
