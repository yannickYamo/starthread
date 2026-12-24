/** Performance scaling: the app picks a quality tier from what the machine says about
 * itself, then a governor watches real frame times and steps the tier down when frames run long and back up when
 * they have been short for a while, with a cooldown so quality never flaps. `&quality=low|medium|high` pins a tier. */

export type Tier = 'low' | 'medium' | 'high';
export const TIERS: Tier[] = ['low', 'medium', 'high'];

export interface TierSettings {
  /** device pixels per CSS pixel, both engines */
  pixelRatio: number;
  /** 3D buildings on the maps */
  buildings: boolean;
  /** the atmosphere shell around the globe */
  atmosphere: boolean;
}

export const SETTINGS: Record<Tier, TierSettings> = {
  high: { pixelRatio: 1.5, buildings: true, atmosphere: true },
  medium: { pixelRatio: 1, buildings: true, atmosphere: true },
  low: { pixelRatio: 0.75, buildings: false, atmosphere: false },
};

export interface MachineHints {
  renderer: string;
  cores: number | undefined;
  memoryGb: number | undefined;
  devicePixelRatio: number;
}

/** The starting tier from what the machine reports: a software renderer or a very small machine starts low. */
export function initialTier(h: MachineHints): Tier {
  if (/swiftshader|llvmpipe|software|softpipe/i.test(h.renderer)) return 'low';
  if ((h.cores !== undefined && h.cores <= 2) || (h.memoryGb !== undefined && h.memoryGb <= 2)) return 'low';
  if ((h.cores !== undefined && h.cores <= 4) || (h.memoryGb !== undefined && h.memoryGb <= 4)) return 'medium';
  return 'high';
}

/** Below 25 frames a second (p90 over 40 ms) for two windows in a row: step down. Above 50 (p90 under 20 ms) for five:
 * step up. Windows are 2 s; a change starts a 6 s cooldown. A frame over 250 ms counts as 250 (one stall cannot
 * dominate, but a machine whose every frame is long is still slow); gaps over a second are a hidden tab, not a frame. */
export const SLOW_P90_MS = 40;
export const FAST_P90_MS = 20;
const WINDOW_MS = 2000;
const SLOW_WINDOWS = 2;
const FAST_WINDOWS = 5;
const COOLDOWN_MS = 6000;
const CLAMP_MS = 250;
const HIDDEN_OVER_MS = 1000;

export class Governor {
  private frames: number[] = [];
  private windowStart = 0;
  private slow = 0;
  private fast = 0;
  private cooldownUntil = 0;
  /** the last window's 90th-percentile frame time, for diagnostics */
  p90 = 0;

  constructor(
    public tier: Tier,
    private readonly pinned = false,
  ) {}

  /** One frame interval; returns the new tier when the governor changes it. */
  sample(dtMs: number, nowMs: number): Tier | null {
    if (dtMs > 0 && dtMs <= HIDDEN_OVER_MS) this.frames.push(Math.min(dtMs, CLAMP_MS));
    if (!this.windowStart) this.windowStart = nowMs;
    if (nowMs - this.windowStart < WINDOW_MS) return null;
    this.windowStart = nowMs;
    const f = this.frames.sort((a, b) => a - b);
    this.frames = [];
    if (f.length < 4) return null;
    this.p90 = f[Math.floor(f.length * 0.9)]!;
    if (this.pinned || nowMs < this.cooldownUntil) return null;
    this.slow = this.p90 > SLOW_P90_MS ? this.slow + 1 : 0;
    this.fast = this.p90 < FAST_P90_MS ? this.fast + 1 : 0;
    const i = TIERS.indexOf(this.tier);
    let next: Tier | null = null;
    if (this.slow >= SLOW_WINDOWS && i > 0) next = TIERS[i - 1]!;
    else if (this.fast >= FAST_WINDOWS && i < TIERS.length - 1) next = TIERS[i + 1]!;
    if (!next) return null;
    this.tier = next;
    this.slow = this.fast = 0;
    this.cooldownUntil = nowMs + COOLDOWN_MS;
    return next;
  }
}

/** What the governor drives: each engine applies a tier's settings its own way. */
export interface QualityTarget {
  setQuality(s: TierSettings, tier: Tier): void;
}

let current: TierSettings = SETTINGS.high;
/** The settings in force now, for engines created after the last change (a map mounted on zoom). */
export function currentSettings(): TierSettings {
  return current;
}

/** Start measuring: one requestAnimationFrame clock for the whole page, whichever engine is drawing. */
export function startGovernor(g: Governor, targets: () => QualityTarget[]): void {
  current = SETTINGS[g.tier];
  for (const t of targets()) t.setQuality(current, g.tier);
  let last = 0;
  const tick = (now: number) => {
    if (last) {
      const next = g.sample(now - last, now);
      if (next) {
        current = SETTINGS[next];
        for (const t of targets()) t.setQuality(current, next);
      }
    }
    last = now;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/** The machine's own report, from a WebGL context. */
export function machineHints(gl: WebGLRenderingContext | WebGL2RenderingContext): MachineHints {
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const renderer = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
  const nav = navigator as Navigator & { deviceMemory?: number };
  return { renderer, cores: nav.hardwareConcurrency, memoryGb: nav.deviceMemory, devicePixelRatio };
}

export function parseTier(v: string | null): Tier | null {
  return v === 'low' || v === 'medium' || v === 'high' ? v : null;
}
