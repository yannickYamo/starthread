/** Typed protocol between the main thread and the SGP4 worker. */
export interface Candidate {
  i: number;
  el: number;
  az: number;
  range: number;
  altKm: number;
  /** still above the mask 15 s from now (the ranking rule's stability test) */
  stable: boolean;
}

/** The watched satellite's state each tick, whether or not it is above the mask. */
export interface Watched {
  i: number;
  lat: number;
  lon: number;
  altKm: number;
  el: number;
  az: number;
  range: number;
}

/** A sampled track: for each sample, seconds from `tMs`, geodetic lat, lon, altitude km and elevation from the observer. */
export interface Track {
  i: number;
  tMs: number;
  stepS: number;
  samples: Float32Array;
  /** seconds until the satellite drops below the mask (null if not above it now or not within the horizon) */
  exitS: number | null;
  /** seconds until it rises above the mask (null if above it now or not within the horizon) */
  enterS: number | null;
  /** the whole orbit, one period, as ECEF km in the Earth-fixed frame of `tMs` (x, y, z per sample): the closed
   * ring the satellite flies in space, as opposed to the ground track the Earth turns under it */
  ring: Float32Array;
}

export type MainToWorker =
  | { type: 'init'; fleet: ArrayBuffer }
  | { type: 'observer'; lat: number; lon: number; h?: number; maskDeg?: number }
  | { type: 'watch'; i: number | null }
  | { type: 'track'; i: number; pastS: number; futureS: number; stepS: number; tMs?: number }
  | { type: 'tick'; tMs: number; buf: ArrayBuffer }
  /** the whole fleet at chosen instants (Mission Control's window, the Fleet Office, the crossing) */
  | { type: 'snapshot'; id: number; times: number[] };

export type WorkerToMain =
  | { type: 'ready'; count: number; bad: number }
  | {
      type: 'positions';
      tMs: number;
      /** Float32Array(N*6): x, y, z (ECEF km), vx, vy, vz (km/s, Earth-fixed). */
      buf: ArrayBuffer;
      errors: number;
      aboveHorizon: number;
      /** all satellites above the mask in descending stability and elevation order */
      candidateCount: number;
      candidates: Candidate[];
      watched: Watched | null;
    }
  | { type: 'track'; track: Track }
  /** one Float32Array(N*6) buffer per requested time, in the tick's layout (ECEF km, Earth-fixed km/s) */
  | { type: 'snapshot'; id: number; times: number[]; bufs: ArrayBuffer[] };
