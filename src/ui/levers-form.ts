/** The Mission pane's lever controls as a scenario, and back: reading, resetting and filling the form. */
import type { ExtraGateway, Scenario } from '../engine/network/levers';

const el = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const sel = (id: string) => el<HTMLSelectElement>(id).value;
const num = (id: string): number | undefined => (sel(id) === '' ? undefined : Number(sel(id)));

const SELECTS = [
  'lever-window',
  'lever-batch',
  'lever-mask',
  'lever-demand',
  'lever-beams',
  'lever-tdm',
  'lever-laser',
  'lever-hops',
  'lever-priority',
  'lever-gateway',
  'lever-fail',
  'lever-lowering',
];

/** The scenario the controls describe; `candidates` resolves the +gateway choice to a site. */
export function readScenario(candidates: ExtraGateway[]): Scenario {
  const s: Scenario = {};
  const numeric: [string, keyof Scenario][] = [
    ['lever-mask', 'maskDeg'],
    ['lever-demand', 'demandMultiplier'],
    ['lever-beams', 'beamsMultiplier'],
    ['lever-tdm', 'tdm'],
    ['lever-laser', 'laserMultiplier'],
    ['lever-hops', 'laserHopLimit'],
    ['lever-priority', 'homePriority'],
  ];
  for (const [id, key] of numeric) {
    const v = num(id);
    if (v !== undefined) (s as Record<string, unknown>)[key] = v;
  }
  if (sel('lever-policy') === 'share') s.policy = 'share';
  if (sel('lever-batch') === 'overhead') s.addedPlane = { refIndex: -1, count: 27, altKm: 480 };
  const gw = candidates.find((c) => c.id === sel('lever-gateway'));
  if (gw) s.extraGateways = [gw];
  if (sel('lever-fail')) s.disabledGateways = [sel('lever-fail')];
  const fraction = Number(el<HTMLInputElement>('lever-fraction').value) / 100;
  if (sel('lever-lowering') === 'raise') s.lowering = { fromAltKm: 480, toAltKm: 550, tolKm: 25, fraction };
  if (sel('lever-lowering') === 'lower') s.lowering = { fromAltKm: 550, toAltKm: 480, tolKm: 25, fraction };
  return s;
}

export function resetLevers(): void {
  for (const k of SELECTS) el<HTMLSelectElement>(k).value = '';
  el<HTMLSelectElement>('lever-policy').value = 'throughput';
  el<HTMLInputElement>('lever-fraction').value = '100';
}

/** Fill the form from a mission's scenario; `topRouted` stands in for the "most-routed gateway" placeholder. */
export function applyMissionLevers(s: Scenario, topRouted: string): void {
  const set = (k: string, v: string | number | undefined) => {
    if (v !== undefined) el<HTMLSelectElement>(k).value = String(v);
  };
  set('lever-mask', s.maskDeg);
  set('lever-demand', s.demandMultiplier);
  set('lever-beams', s.beamsMultiplier);
  set('lever-tdm', s.tdm);
  set('lever-laser', s.laserMultiplier);
  set('lever-hops', s.laserHopLimit);
  set('lever-priority', s.homePriority);
  if (s.policy) set('lever-policy', s.policy);
  if (s.lowering) set('lever-lowering', s.lowering.fromAltKm === 480 ? 'raise' : 'lower');
  if (s.disabledGateways?.[0] === 'top') set('lever-fail', topRouted);
  if (s.addedPlane) set('lever-batch', 'overhead');
  if (s.extraGateways?.length) set('lever-gateway', s.extraGateways[0]!.id);
}
