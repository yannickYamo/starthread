/** Frame-time recorder for the descent (ADR-002 go/no-go). Enabled by `?perf=1`; writes `__starthreadPerf` and an
 * on-screen report so a phone run needs no DevTools. Every number is from this device and this commit; the report
 * says which. Thresholds: p95 ≤ 33.3 ms sustained, no context loss, no heap growth. */

export interface PhaseStats {
  name: string;
  frames: number;
  seconds: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
  /** frames longer than 33.3 ms (dropped below 30 fps) */
  over33: number;
  /** frames longer than 50 ms (visible hitch) */
  over50: number;
}

export interface PerfReport {
  commit: string;
  url: string;
  userAgent: string;
  viewport: { w: number; h: number; dpr: number };
  startedAt: string;
  marks: Record<string, number>;
  phases: PhaseStats[];
  overall: PhaseStats;
  /** usedJSHeapSize in MB at each mark, when the browser exposes it (Chromium only). */
  heapMB: Record<string, number>;
  contextLost: string[];
  runs: { run: number; streetAtS: number; heapMB: number | null }[];
}

export interface PerfRecorder {
  mark(name: string): void;
  heapNow(): number | null;
  endRun(run: number): void;
  finish(): PerfReport;
  readonly contextLost: string[];
}

function stats(name: string, deltas: number[], seconds: number): PhaseStats {
  const s = [...deltas].sort((a, b) => a - b);
  const q = (p: number) => (s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))]! : 0);
  return {
    name,
    frames: s.length,
    seconds: Math.round(seconds * 10) / 10,
    p50Ms: Math.round(q(0.5) * 10) / 10,
    p95Ms: Math.round(q(0.95) * 10) / 10,
    maxMs: Math.round((s[s.length - 1] ?? 0) * 10) / 10,
    over33: s.filter((d) => d > 33.4).length,
    over50: s.filter((d) => d > 50).length,
  };
}

export function startPerf(commit: string, canvases: HTMLCanvasElement[]): PerfRecorder {
  const t0 = performance.now();
  const times: number[] = [];
  const marks: Record<string, number> = {};
  const heapMB: Record<string, number> = {};
  const runs: PerfReport['runs'] = [];
  const contextLost: string[] = [];
  const heapNow = (): number | null => {
    const m = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
    return m ? Math.round(m.usedJSHeapSize / 1048576) : null;
  };
  for (const c of canvases)
    c.addEventListener('webglcontextlost', () =>
      contextLost.push(`${c.id} @ ${((performance.now() - t0) / 1000).toFixed(1)}s`),
    );
  let raf = 0;
  const loop = (t: number) => {
    times.push(t);
    raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);
  const mark = (name: string) => {
    marks[name] = Math.round(performance.now() - t0) / 1000;
    const h = heapNow();
    if (h !== null) heapMB[name] = h;
  };
  mark('start');
  return {
    contextLost,
    heapNow,
    mark,
    endRun(run) {
      runs.push({ run, streetAtS: Math.round(performance.now() - t0) / 1000, heapMB: heapNow() });
    },
    finish() {
      cancelAnimationFrame(raf);
      mark('end');
      const names = Object.keys(marks);
      const phases: PhaseStats[] = [];
      for (let i = 0; i < names.length - 1; i++) {
        const a = marks[names[i]!]! * 1000 + t0,
          b = marks[names[i + 1]!]! * 1000 + t0;
        const d: number[] = [];
        for (let k = 1; k < times.length; k++) if (times[k]! > a && times[k]! <= b) d.push(times[k]! - times[k - 1]!);
        phases.push(stats(`${names[i]}→${names[i + 1]}`, d, (b - a) / 1000));
      }
      const all: number[] = [];
      for (let k = 1; k < times.length; k++) all.push(times[k]! - times[k - 1]!);
      const report: PerfReport = {
        commit,
        url: location.href,
        userAgent: navigator.userAgent,
        viewport: { w: innerWidth, h: innerHeight, dpr: devicePixelRatio },
        startedAt: new Date(Date.now() - (performance.now() - t0)).toISOString(),
        marks,
        phases,
        overall: stats('overall', all, (performance.now() - t0) / 1000),
        heapMB,
        contextLost,
        runs,
      };
      (globalThis as { __starthreadPerf?: PerfReport }).__starthreadPerf = report;
      showReport(report);
      return report;
    },
  };
}

function showReport(r: PerfReport): void {
  const pre = document.createElement('pre');
  pre.id = 'perf';
  Object.assign(pre.style, {
    position: 'fixed',
    top: '8px',
    right: '8px',
    zIndex: '30',
    maxWidth: 'min(92vw, 420px)',
    maxHeight: '80vh',
    overflow: 'auto',
    font: '11px/1.35 ui-monospace, monospace',
    background: 'rgba(18,26,54,.92)',
    color: '#F3E9D2',
    border: '1px solid #C9A35B',
    borderRadius: '8px',
    padding: '10px 12px',
    whiteSpace: 'pre-wrap',
  });
  const lines = [
    `starthread perf · ${r.commit} · ${r.viewport.w}×${r.viewport.h}@${r.viewport.dpr}`,
    `overall p50 ${r.overall.p50Ms} p95 ${r.overall.p95Ms} max ${r.overall.maxMs} ms · >33: ${r.overall.over33} · >50: ${r.overall.over50}`,
    ...r.phases.map(
      (p) =>
        `${p.name.padEnd(18)} p95 ${String(p.p95Ms).padStart(6)} max ${String(p.maxMs).padStart(6)} >33 ${p.over33}`,
    ),
    `context lost: ${r.contextLost.length ? r.contextLost.join(', ') : 'none'}`,
    Object.keys(r.heapMB).length
      ? `heap MB: ${Object.entries(r.heapMB)
          .map(([k, v]) => `${k} ${v}`)
          .join(' · ')}`
      : 'heap: n/a',
    r.runs.length ? `runs: ${r.runs.map((x) => `#${x.run} ${x.heapMB ?? '?'}MB`).join(' · ')}` : '',
    r.userAgent,
  ].filter(Boolean);
  pre.textContent = lines.join('\n');
  const btn = document.createElement('button');
  btn.textContent = 'copy JSON';
  Object.assign(btn.style, { display: 'block', marginTop: '8px', font: 'inherit' });
  btn.onclick = () => void navigator.clipboard?.writeText(JSON.stringify(r, null, 1));
  pre.appendChild(btn);
  document.body.appendChild(pre);
}
