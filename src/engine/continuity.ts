/** Sampled link history for one place: handovers between satellites and time without a link. No inference across
 * clock seeks or missing observations. */
export class Continuity {
  private previous: { time: number; id: number | null } | null = null;
  events: { time: number; from: number | null; to: number | null }[] = [];
  handovers = 0;
  outageMs = 0;
  observedMs = 0;
  sample(time: number, id: number | null) {
    const prev = this.previous;
    this.previous = { time, id };
    if (!prev) return;
    const delta = time - prev.time;
    if (delta < 0 || delta > 3000) {
      this.events = [];
      this.handovers = 0;
      this.outageMs = 0;
      this.observedMs = 0;
      return;
    }
    if (!delta) return;
    this.observedMs += delta;
    if (prev.id === null) this.outageMs += delta;
    if (prev.id === id) return;
    if (prev.id !== null && id !== null) this.handovers++;
    this.events.unshift({ time, from: prev.id, to: id });
    if (this.events.length > 12) this.events.pop();
  }
}

/** Counts model slots with demand over the last hour (240 slots). Re-solving a what-if in the same slot replaces
 * its sample; a slot with no demand sample (`met` null) adds none and keeps the earlier ones. Only a seek (a slot
 * out of sequence) starts over. A failure is a slot whose demand received no allocation at all. */
export class CapacityHistory {
  private slots = new Map<number, boolean>();
  private last: number | null = null;
  record(time: number, met: number | null) {
    const slot = Math.floor(time / 15000);
    if (this.last !== null && (slot < this.last || slot > this.last + 1)) this.slots.clear();
    this.last = slot;
    if (met === null) this.slots.delete(slot);
    else this.slots.set(slot, met === 0);
    for (const old of this.slots.keys()) {
      if (old > slot - 240) break;
      this.slots.delete(old);
    }
    const failures = [...this.slots.values()].filter(Boolean).length;
    return { failures, samples: this.slots.size };
  }
}
