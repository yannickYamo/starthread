import type { Continuity } from '../engine/continuity';

export function showHistory(history: Continuity) {
  const summary = document.getElementById('handover-summary')!;
  const seconds = Math.floor(history.observedMs / 1000);
  summary.textContent = seconds
    ? `${history.handovers} handover${history.handovers === 1 ? '' : 's'} · ${(history.outageMs / 1000).toFixed(1)} s without a link / ${seconds} s`
    : 'Waiting for continuous 1× samples';
  const list = document.getElementById('handover-events')!;
  if (!history.events.length || list.dataset['last'] !== String(history.events[0]!.time)) {
    list.dataset['last'] = String(history.events[0]?.time);
    list.replaceChildren(
      ...history.events.map(({ time, from, to }) => {
        const li = document.createElement('li');
        li.textContent = `${new Date(time).toISOString().slice(11, 19)} UTC   ${from ?? 'gap'} → ${to ?? 'gap'}`;
        return li;
      }),
    );
  }
}
