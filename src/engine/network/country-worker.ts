/** Country runs off the main thread: a national problem takes seconds to build and solve. The worker
 * reports progress by stage (and by instant, for a run over time); the page cancels a run by terminating the worker
 * and starting a fresh one. */
import { runCountry, type CountryInput, type CountryResult } from './country';
import { runCountryOverTime, type OverTime } from './country-time';

export interface CountryRequest {
  id: number;
  input: CountryInput;
  /** a run over time: the fleet at each instant (the input's positions are then ignored) */
  overTime?: { snapshots: Float32Array[]; timesMs: number[] };
}

export type CountryResponse =
  | { id: number; type: 'progress'; stage: 'links' | 'solve'; done: number; total: number; instant?: [number, number] }
  | { id: number; type: 'result'; result: CountryResult & { overTime?: OverTime } }
  | { id: number; type: 'error'; message: string };

const post = (m: CountryResponse) => (self as unknown as Worker).postMessage(m);

self.onmessage = (ev: MessageEvent<CountryRequest>) => {
  const { id, input, overTime } = ev.data;
  try {
    const result = overTime
      ? runCountryOverTime(input, overTime.snapshots, overTime.timesMs, (k, n, stage, done, total) =>
          post({ id, type: 'progress', stage, done, total, instant: [k, n] }),
        )
      : runCountry(input, (stage, done, total) => post({ id, type: 'progress', stage, done, total }));
    post({ id, type: 'result', result });
  } catch (e) {
    post({ id, type: 'error', message: e instanceof Error ? e.message : String(e) });
  }
};
