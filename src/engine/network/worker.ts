/** The network worker: runs a diagnosis or one scenario ladder off the main thread, posts progress,
 * and stops when told to. One request at a time; a new request cancels the running one. */
import type { AssumptionSet, LadderInput } from './ladder';
import { diagnose, type Diagnosis } from './diagnose';
import type { Scenario } from './levers';
import {
  scenarioResult,
  windowRun,
  routeRun,
  type ScenarioResult,
  type WindowSlot,
  type RouteSample,
} from './scenario-run';

export type NetworkRequest =
  | { kind: 'diagnose'; id: number; input: LadderInput; sets: AssumptionSet[] }
  | { kind: 'scenario'; id: number; input: LadderInput; scenario: Scenario }
  | {
      kind: 'window';
      id: number;
      input: LadderInput;
      scenario: Scenario;
      snapshots: { tMs: number; positions: Float32Array }[];
    }
  | {
      kind: 'route';
      id: number;
      input: LadderInput;
      samples: { tMs: number; lat: number; lon: number; positions: Float32Array }[];
    }
  | { kind: 'cancel'; id: number };

export type NetworkResponse =
  | { kind: 'progress'; id: number; done: number; total: number }
  | { kind: 'diagnosis'; id: number; result: Diagnosis | null; ms: number }
  | { kind: 'scenario'; id: number; result: ScenarioResult; ms: number }
  | { kind: 'window'; id: number; result: WindowSlot[]; ms: number }
  | { kind: 'route'; id: number; result: RouteSample[]; ms: number };

let current = -1;
const post = (m: NetworkResponse) => (self as unknown as Worker).postMessage(m);
const breathe = () => new Promise<void>((r) => setTimeout(r, 0));

self.onmessage = async (ev: MessageEvent<NetworkRequest>) => {
  const req = ev.data;
  if (req.kind === 'cancel') {
    if (current === req.id) current = -1;
    return;
  }
  current = req.id;
  const t0 = performance.now();
  if (req.kind === 'window') {
    const result = windowRun(req.input, req.snapshots, req.scenario);
    if (current === req.id) post({ kind: 'window', id: req.id, result, ms: performance.now() - t0 });
    return;
  }
  if (req.kind === 'route') {
    const result = routeRun(req.input, req.samples);
    if (current === req.id) post({ kind: 'route', id: req.id, result, ms: performance.now() - t0 });
    return;
  }
  if (req.kind === 'scenario') {
    const result = scenarioResult(req.input, req.scenario);
    if (current === req.id) post({ kind: 'scenario', id: req.id, result, ms: performance.now() - t0 });
    return;
  }
  const result = await diagnose(req.input, req.sets, {
    onProgress: (done, total) => {
      if (current !== req.id) return false;
      post({ kind: 'progress', id: req.id, done, total });
      return true;
    },
    breathe,
  });
  if (current === req.id) post({ kind: 'diagnosis', id: req.id, result, ms: performance.now() - t0 });
};
