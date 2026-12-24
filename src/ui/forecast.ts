import type { Understand } from '../app/understand';
import type { Fleet } from '../engine/fleet/format';
import type { Ladder } from '../engine/network/ladder';
import type { forecast, ForecastRequest } from '../engine/network/forecast';
import { slotStart, SLOT_MS } from '../engine/slot';
import { share } from './coverage';

export function forecastCard() {
  const box = document.getElementById('forecast')!;
  let worker: Worker | undefined,
    key = '',
    start = 0;
  return (ladder: Ladder | null, model: Understand, fleet: Fleet) => {
    const input = model.input,
      cells = model.region?.cells,
      time = model.positionsMs;
    if (!input || !cells || !ladder?.local || ladder.local.met === null || !ladder.feasible) {
      worker?.terminate();
      worker = undefined;
      key = '';
      box.title = '';
      box.textContent = !ladder
        ? ''
        : ladder.feasible
          ? 'No forecast without local demand data'
          : 'No forecast without a gateway route';
      return;
    }
    const settings = JSON.stringify([
      input.place,
      input.whatIf,
      [...input.whatIf.disabledGateways],
      input.assumptions.id,
    ]);
    if (settings === key && time >= start - SLOT_MS && time < start + 600000) return;
    worker?.terminate();
    key = settings;
    start = slotStart(time) + SLOT_MS;
    box.textContent = 'Forecasting the next 10 minutes…';
    const job = new Worker(new URL('../engine/network/forecast-worker.ts', import.meta.url), { type: 'module' });
    worker = job;
    job.onerror = () => {
      if (worker === job) box.textContent = 'Forecast unavailable';
      job.terminate();
    };
    job.onmessage = ({ data: { base, triple } }: MessageEvent<ReturnType<typeof forecast>>) => {
      job.terminate();
      if (worker !== job) return;
      box.title = `10 minutes from ${new Date(start).toISOString().slice(11, 19)} UTC, modeled in 15 s slots`;
      box.textContent = forecastText(base, triple);
    };
    job.postMessage({
      fleet,
      input: { ...input, positions: new Float32Array() },
      cells,
      start,
    } satisfies ForecastRequest);
  };
}

type Summary = ReturnType<typeof forecast>['base'];

/** Handovers follow the sky, so the demand comparison reports what demand does change: the share met. */
export function forecastText(base: Summary, triple: Summary): string {
  const handovers = `${base.switches} handover${base.switches === 1 ? '' : 's'}`;
  const gaps = base.longest ? `longest gap ${base.longest} s` : 'no gaps';
  const full = (s: Summary) => (s.met ?? 0) >= 1 - 1e-9;
  const demand =
    full(base) && full(triple) ? 'still fully met' : `demand met ${share(base.met)} → ${share(triple.met)}`;
  return `Next 10 min · ${handovers} · ${gaps}\n3× local demand · ${demand}`;
}
