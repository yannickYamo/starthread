/** The ladder off the main thread: a regional ladder takes about a second on a desktop
 * and several on a loaded laptop, which froze the camera mid-flight and at slot boundaries. Requests carry an id; the
 * caller keeps only the newest answer. The scheduler's state stays here (it is a class, and the screen only needs the
 * problem, the verdicts and the counts). */
import { computeLadder, type Ladder, type LadderInput } from './ladder';

export interface LadderRequest {
  id: number;
  input: LadderInput;
}

export interface LadderResponse {
  id: number;
  ladder: Ladder;
  ms: number;
}

self.onmessage = (ev: MessageEvent<LadderRequest>) => {
  const t0 = performance.now();
  const l = computeLadder(ev.data.input);
  const out: LadderResponse = { id: ev.data.id, ladder: { ...l, state: null }, ms: performance.now() - t0 };
  (self as unknown as Worker).postMessage(out);
};
