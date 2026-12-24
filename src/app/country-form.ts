/** Translate the Coverage form into model inputs and scenario overrides (ADR-016). */
import type { RunOptions } from '../engine/network/country';
import type { Scenario } from '../engine/network/levers';
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const num = (id: string): number | null => {
  const v = $<HTMLInputElement | HTMLSelectElement>(id).value.trim();
  return v === '' ? null : Number(v);
};

/** Read the form: the run options and the levers over the assumption set. */
export function countryForm(maskDeg: number, time: number): { options: RunOptions; scenario: Scenario } {
  const sel = (id: string) => $<HTMLSelectElement>(id).value;
  const scenario: Scenario = {};
  const tdm = num('country-tdm');
  const spread = num('country-spread');
  const exclusion = num('country-gso');
  if (tdm !== null) scenario.tdm = tdm;
  if (spread !== null) scenario.beamSpreadMax = spread;
  if (exclusion !== null) scenario.gsoExclusionDeg = exclusion;
  const beams = sel('country-beams');
  if (beams !== '') scenario.maxBeamsPerCell = beams === 'none' ? null : Number(beams);
  const weather = num('country-weather');
  const profile = sel('country-demand') === 'profile';
  const options: RunOptions = {
    ...(profile ? { profileTime: time } : {}),
    demandModel: profile ? 'population' : (sel('country-demand') as RunOptions['demandModel']),
    priority: sel('country-priority') as RunOptions['priority'],
    popMin: num('country-popmin') ?? 0,
    popMax: num('country-popmax'),
    takeRate: 0.01,
    mbpsPerTerminal: num('country-cir') ?? 5,
    maskDeg,
    noUmfus: $<HTMLInputElement>('country-umfus').checked,
    fleetScale: Number(sel('country-fleet')) || 1,
    ...(weather !== null ? { rainPercent: weather } : {}),
  };
  return { options, scenario };
}

export function setCountryBusy(on: boolean): void {
  $<HTMLButtonElement>('country-run-btn').disabled = on || !$<HTMLSelectElement>('country-pick').value;
  $('country-cancel').hidden = !on;
  const progress = $<HTMLProgressElement>('country-progress');
  progress.hidden = !on;
  progress.removeAttribute('value');
  $<HTMLSelectElement>('country-pick').disabled = on;
  for (const el of $('country-settings').querySelectorAll<HTMLInputElement | HTMLSelectElement>('input,select'))
    el.disabled = on;
}

export function countryProgress(stage: 'links' | 'solve', done: number, total: number, instant?: [number, number]) {
  const [index, count] = instant ?? [0, 1];
  const fraction = done / Math.max(1, total);
  const step = stage === 'links' ? fraction * 0.5 : 0.5 + fraction * 0.5;
  $<HTMLProgressElement>('country-progress').value = (index + step) / count;
}
