/** Replenishment of one shell over a long horizon: a monthly cohort model on synthetic states. Satellites
 * arrive in launches at the insertion altitude, spend the raising time getting to the shell, serve until they fail at
 * random or reach their design life, then leave. Nothing here is a forecast of the real fleet: the inputs are the
 * fleet-ops assumption set, every one with its provenance, and the output says "synthetic" wherever it is drawn. */

export interface ReplenishInputs {
  /** satellites on station at month 0 */
  onStation: number;
  /** the target the shell is planned for */
  target: number;
  /** ages of the satellites on station at month 0, in months (length onStation, or omitted for uniform ages) */
  agesMonths?: number[];
  designLifeMonths: number;
  randomFailurePerYear: number;
  satellitesPerLaunch: number;
  /** launches per month that go to this shell */
  launchesPerMonth: number;
  /** months from insertion to the shell */
  raisingMonths: number;
  /** a launch that fails loses its whole batch: probability per launch */
  launchFailure?: number;
  months: number;
}

export interface ReplenishMonth {
  month: number;
  onStation: number;
  raising: number;
  retired: number;
  failed: number;
  launched: number;
}

/** Expected values (no randomness): the cohort arithmetic is the explanation the pane shows. */
export function replenish(x: ReplenishInputs): ReplenishMonth[] {
  const pFail = 1 - Math.pow(1 - x.randomFailurePerYear, 1 / 12);
  const life = Math.max(1, Math.round(x.designLifeMonths));
  // cohorts by age in months: index = age
  const cohorts = new Float64Array(life + 1);
  const ages =
    x.agesMonths ?? Array.from({ length: x.onStation }, (_, k) => Math.floor((k / Math.max(1, x.onStation)) * life));
  for (const a of ages) cohorts[Math.min(life, Math.max(0, Math.round(a)))]! += 1;
  const raising: number[] = new Array<number>(Math.max(1, Math.round(x.raisingMonths))).fill(0);
  const out: ReplenishMonth[] = [];
  let retiredTotal = 0,
    failedTotal = 0;
  for (let m = 0; m <= x.months; m++) {
    const onStation = cohorts.reduce((s, v) => s + v, 0);
    out.push({
      month: m,
      onStation,
      raising: raising.reduce((s, v) => s + v, 0),
      retired: retiredTotal,
      failed: failedTotal,
      launched: m === 0 ? 0 : x.launchesPerMonth * x.satellitesPerLaunch * (1 - (x.launchFailure ?? 0)),
    });
    // a month passes: failures, ageing, retirements at design life
    let failed = 0;
    for (let a = 0; a <= life; a++) {
      const f = cohorts[a]! * pFail;
      cohorts[a]! -= f;
      failed += f;
    }
    for (let a = life; a > 0; a--) cohorts[a] = cohorts[a - 1]!;
    cohorts[0] = 0;
    retiredTotal += cohorts[life]!; // reaching the design life this month
    cohorts[life] = 0;
    failedTotal += failed;
    // arrivals: the batch launched raisingMonths ago reaches the shell; a new batch starts raising, capped by the target
    const arriving = raising.shift() ?? 0;
    cohorts[0] += arriving;
    // launch what the target needs at arrival: today's gap, plus the losses expected while this batch is raising
    const lossPerMonth = x.target / life + x.target * (1 - Math.pow(1 - x.randomFailurePerYear, 1 / 12));
    const onAfter = cohorts.reduce((s, v) => s + v, 0);
    const pipeline = raising.reduce((s, v) => s + v, 0);
    const room = Math.max(0, x.target - onAfter - pipeline + lossPerMonth * raising.length);
    raising.push(Math.min(room, x.launchesPerMonth * x.satellitesPerLaunch * (1 - (x.launchFailure ?? 0))));
  }
  return out;
}

/** The launches per month that hold a full shell steady: losses per month over satellites per launch. */
export function steadyCadence(
  target: number,
  designLifeMonths: number,
  randomFailurePerYear: number,
  perLaunch: number,
): number {
  const lossPerMonth = target / designLifeMonths + (target * randomFailurePerYear) / 12;
  return lossPerMonth / perLaunch;
}
