/** The simulation clock: the whole page propagates to `now()`, which is wall time plus an
 * offset the visitor can scrub, at a rate they can set. Live means offset 0 and rate 1; anything else is shown in the
 * warm colour so a scrubbed view can never be mistaken for live (ART_DIRECTION §7). Scrubbing is bounded to the
 * elements' useful life, about three days either way; history beyond that is a different feature (replay). */
export const SCRUB_LIMIT_MS = 3 * 24 * 3600 * 1000;

export class SimClock {
  private baseOffset = 0;
  get replay() {
    return this.baseOffset !== 0;
  }
  useReplay(buildMs: number) {
    this.baseOffset = buildMs - Date.now();
    this.live();
  }
  private rate = 1;
  private anchorWall = Date.now();
  private anchorSim = Date.now();
  onChange: () => void = () => undefined;

  now(): number {
    return this.anchorSim + (Date.now() - this.anchorWall) * this.rate;
  }

  get isLive(): boolean {
    return !this.replay && this.rate === 1 && Math.abs(this.now() - Date.now()) < 1500;
  }

  get offset(): number {
    return this.now() - Date.now() - this.baseOffset;
  }

  get speed(): number {
    return this.rate;
  }

  /** Jump relative to the live or replay clock, keeping the current rate. */
  setOffset(ms: number): void {
    const clamped = Math.max(-SCRUB_LIMIT_MS, Math.min(SCRUB_LIMIT_MS, ms));
    this.anchorWall = Date.now();
    this.anchorSim = this.anchorWall + this.baseOffset + clamped;
    this.onChange();
  }

  /** 0 pauses, 1 is live pace, 30 is thirty times faster. */
  setRate(rate: number): void {
    this.anchorSim = this.now();
    this.anchorWall = Date.now();
    this.rate = rate;
    this.onChange();
  }

  live(): void {
    this.rate = 1;
    this.setOffset(0);
  }
}
