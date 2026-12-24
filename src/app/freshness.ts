/** The three clocks of the data (EVIDENCE Phase 1): when the artifact was refreshed, how old the elements inside it
 * are (each satellite's own epoch), and the simulation time the browser propagates to. They are never collapsed into
 * one "age", and "stale" is a separate state with its own copy. */

export interface Freshness {
  /** minutes since the artifact was built from a fetch */
  refreshedMin: number;
  /** median age of the element epochs now, hours (the build's median plus the time since) */
  medianAgeH: number;
  stale: boolean;
  snapshot: string;
  /** the strip's text */
  text: string;
}

/** Refresh older than this is stale: the two-hourly job has missed two runs. */
export const STALE_REFRESH_MIN = 5 * 60;
/** Elements older than this are stale whatever the refresh: propagation error grows past what we draw at 1x. */
export const STALE_ELEMENTS_H = 24;

export function freshness(meta: { buildMs: number; epochAgeH?: { median: number } }, nowMs: number): Freshness {
  const refreshedMin = Math.max(0, Math.round((nowMs - meta.buildMs) / 60000));
  const medianAgeH = Math.round(((meta.epochAgeH?.median ?? 0) + refreshedMin / 60) * 10) / 10;
  const stale = refreshedMin > STALE_REFRESH_MIN || medianAgeH > STALE_ELEMENTS_H;
  const since =
    refreshedMin >= 1440
      ? new Date(meta.buildMs).toISOString().slice(0, 10) + ' UTC'
      : refreshedMin < 90
        ? `${refreshedMin} min ago`
        : `${Math.round(refreshedMin / 60)} h ago`;
  return {
    snapshot: new Date(meta.buildMs).toISOString().slice(0, 10) + ' UTC',
    refreshedMin,
    medianAgeH,
    stale,
    text: stale
      ? `${new Date(meta.buildMs).toISOString().slice(0, 10)} · last refreshed at ${new Date(meta.buildMs).toISOString().slice(11, 16)} UTC · elements median ${medianAgeH} h`
      : `elements median ${medianAgeH} h · refreshed ${since}`,
  };
}
