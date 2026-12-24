/** The missions: saved scenarios with a question, levers and a result contract written before
 * the run. The contract is checked by the engine's own numbers and shown as met or not met; it is never adjusted
 * after the fact. Missions 4-5 belong to M5. */
import type { Scenario } from '../engine/network/levers';
import type { Outcome, Diagnosis } from '../engine/network/diagnose';
import type { RouteSample } from '../engine/network/scenario-run';

export interface Contract {
  /** one sentence per expectation, in the order checked */
  expectations: string[];
  /** each returns true when met; null when the run cannot test it (reported as "not testable here") */
  checks: ((r: MissionRun) => boolean | null)[];
}

export interface MissionRun {
  baseline: Outcome;
  /** gateways the baseline allocation routed through */
  baselineGateways: number;
  scenario: Outcome | null;
  diagnosis: Diagnosis | null;
  /** the crossing's samples, when the mission is a route */
  route?: RouteSample[] | null;
}

export interface Mission {
  id: string;
  title: string;
  region: string;
  place: { lat: number; lon: number; label: string };
  question: string;
  brief: string;
  scenario: Scenario;
  /** run the diagnosis as part of the mission */
  diagnose: boolean;
  /** a route in time instead of a scenario at one place (the crossing) */
  route?: {
    from: { lat: number; lon: number; label: string };
    to: { lat: number; lon: number; label: string };
    hours: number;
    stepMin: number;
  };
  contract: Contract;
}

const pp = (a: number | null, b: number | null) => (a === null || b === null ? null : 100 * (b - a));

export const MISSIONS: Mission[] = [
  {
    id: 'clinic',
    title: 'The clinic at the edge',
    region: 'nairobi',
    place: { lat: -1.2921, lon: 36.8219, label: 'Nairobi' },
    question: 'What is the gap between visible and delivered where no counted gateway is in reach?',
    brief:
      'Hundreds of satellites pass over Nairobi every slot and the public ground list has no counted site within reach of any of them. The ladder stops at feasible. The scenario adds one what-if gateway at the best uncounted site the model can see; the diagnosis says what else would buy anything.',
    scenario: {},
    diagnose: true,
    contract: {
      expectations: [
        'Baseline: zero satellites feasible and zero served, because no counted gateway is in reach.',
        'Only the +gateway relaxation has a non-zero gain; beams, laser capacity, mask and priority gain nothing.',
        'The preferred intervention is the same under every assumption set.',
      ],
      checks: [
        (r) => r.baseline.feasible === 0 && (r.baseline.served ?? 0) === 0,
        (r) =>
          r.diagnosis
            ? r.diagnosis.single.some((x) => x.key === 'gateway' && (x.deltaPp ?? 0) > 0) &&
              r.diagnosis.single.every((x) => x.key === 'gateway' || Math.abs(x.deltaPp ?? 0) <= 0.05)
            : null,
        (r) => (r.diagnosis ? r.diagnosis.robustness === 'robust' : null),
      ],
    },
  },
  {
    id: 'lights-out',
    title: 'Lights out at the gateway',
    region: 'phoenix',
    place: { lat: 33.4484, lon: -112.074, label: 'Phoenix' },
    question: 'How much service survives the loss of the most-routed gateway when lasers can reroute?',
    brief:
      'Phoenix sits among dozens of licensed FCC sites. The scenario fails the gateway the baseline routes the most traffic through, with the laser hop limit as published. A second run with no laser hops shows what the redundancy is worth.',
    scenario: { disabledGateways: ['top'] },
    diagnose: false,
    contract: {
      expectations: [
        'Baseline: more than one gateway is routed through.',
        'Failing the most-routed gateway changes the served share by less than 1 point (the N-1 case reroutes).',
      ],
      checks: [
        (r) => r.baseline.allocated > 0,
        (r) => (r.scenario ? Math.abs(pp(r.baseline.served, r.scenario.served) ?? 99) < 1 : null),
      ],
    },
  },
  {
    id: 'lowering',
    title: 'The Lowering',
    region: 'paris',
    place: { lat: 48.8566, lon: 2.3522, label: 'Paris' },
    question:
      'The 2026 campaign moved about 4,400 satellites from 550 km to 480 km. The live census shows it largely done. What would this slot look like had it not happened?',
    brief:
      'This is a historical comparison with a labelled counterfactual: the satellites now near 480 km are moved back to 550 km in the model, geometry only. Higher satellites see more ground, so more are visible and eligible; the count of allocated satellites and the served share answer whether that geometry, not capacity, was the limit.',
    scenario: { lowering: { fromAltKm: 480, toAltKm: 550, tolKm: 25, fraction: 1 } },
    diagnose: false,
    contract: {
      expectations: [
        'Counterfactual: more satellites visible and eligible than in the observed slot (a higher shell sees more ground).',
        'The served share changes by less than 5 points: the limit at Paris is feeder capacity, not geometry.',
      ],
      checks: [
        (r) =>
          r.scenario ? r.scenario.visible > r.baseline.visible && r.scenario.eligible >= r.baseline.eligible : null,
        (r) => (r.scenario ? Math.abs(pp(r.baseline.served, r.scenario.served) ?? 99) < 5 : null),
      ],
    },
  },
];

MISSIONS.push(
  {
    id: 'launch-day',
    title: 'Launch day',
    region: 'paris',
    place: { lat: 48.8566, lon: 2.3522, label: 'Paris' },
    question: 'A batch of 27 satellites joins the plane overhead. Does a fleet change move the network outcome here?',
    brief:
      'The batch is placed evenly in the orbital plane of the satellite highest over the place, at the 480 km shell, as it will be once raised (about 72 days from a 300 km insertion at 2.5 km a day, an inferred rate in the fleet-ops assumptions). Geometry rises; whether service rises depends on what binds. At Paris the M3 comparison found the three gateways in reach saturated.',
    scenario: { addedPlane: { refIndex: -1, count: 27, altKm: 480 } },
    diagnose: false,
    contract: {
      expectations: [
        'More satellites are eligible over the place with the batch than without.',
        'The served share changes by less than 1 point: the gateways in reach bind, so a fleet change does not move the network outcome here.',
      ],
      checks: [
        (r) => (r.scenario ? r.scenario.eligible > r.baseline.eligible : null),
        (r) => (r.scenario ? Math.abs(pp(r.baseline.served, r.scenario.served) ?? 99) < 1 : null),
      ],
    },
  },
  {
    id: 'crossing',
    title: 'The crossing',
    region: '',
    place: { lat: 40.64, lon: -73.78, label: 'New York JFK' },
    question:
      'A seven-hour flight from New York to London. Where along the route can a planner count on a path to the ground?',
    brief:
      "The route is sampled every 15 minutes along the great circle, each sample with the fleet as it will be at that instant (propagated from today's elements). At each sample the place alone is modeled: a path exists when a satellite above the mask reaches a counted gateway directly or within the laser hop limit. One asset, not a fleet; no capacity is claimed for it.",
    scenario: {},
    diagnose: false,
    route: {
      from: { lat: 40.64, lon: -73.78, label: 'JFK' },
      to: { lat: 51.47, lon: -0.45, label: 'LHR' },
      hours: 7,
      stepMin: 15,
    },
    contract: {
      expectations: [
        'Every sample within 1,000 km of a counted gateway has a path to the ground.',
        'Every sample with a path farther than 1,000 km from any counted gateway reaches it through at least one laser hop.',
      ],
      checks: [
        (r) => (r.route ? r.route.filter((x) => x.nearestGatewayKm <= 1000).every((x) => x.feasible > 0) : null),
        (r) =>
          r.route
            ? r.route.filter((x) => x.nearestGatewayKm > 1000 && x.allocated > 0).every((x) => (x.hops ?? 0) >= 1)
            : null,
      ],
    },
  },
);

export function missionById(id: string): Mission | null {
  return MISSIONS.find((m) => m.id === id) ?? null;
}

/** Each expectation with its verdict. */
export function checkContract(
  m: Mission,
  r: MissionRun,
): { text: string; verdict: 'met' | 'not met' | 'not testable' }[] {
  return m.contract.expectations.map((text, i) => {
    const v = m.contract.checks[i]!(r);
    return { text, verdict: v === null ? 'not testable' : v ? 'met' : 'not met' };
  });
}
