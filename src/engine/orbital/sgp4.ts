/** satellite.js wrapper: initialise satrecs from fleet.bin fields and propagate to a JD. */
import * as sat from 'satellite.js';
import type { Fleet } from '../fleet/format';

export type Satrec = sat.SatRec;
const XPDOTP = 1440.0 / (2.0 * Math.PI);
const DEG = 180 / Math.PI;

/** Rebuild an OMM record and use json2satrec so we stay on satellite.js' public API. */
export function satrecFromFleet(f: Fleet, i: number): Satrec {
  const jd = f.epochJd[i]!;
  const epoch = jdToIso(jd);
  const omm: sat.OMMJsonObject = {
    OBJECT_NAME: `STARLINK-${f.nameNum[i]}`,
    OBJECT_ID: '0000-000A',
    EPOCH: epoch,
    MEAN_MOTION: f.noKozai[i]! * XPDOTP,
    ECCENTRICITY: f.ecco[i]!,
    INCLINATION: f.inclo[i]! * DEG,
    RA_OF_ASC_NODE: f.nodeo[i]! * DEG,
    ARG_OF_PERICENTER: f.argpo[i]! * DEG,
    MEAN_ANOMALY: f.mo[i]! * DEG,
    EPHEMERIS_TYPE: 0,
    CLASSIFICATION_TYPE: 'U',
    NORAD_CAT_ID: f.noradId[i]!,
    ELEMENT_SET_NO: 999,
    REV_AT_EPOCH: 0,
    BSTAR: f.bstar[i]!,
    MEAN_MOTION_DOT: 0,
    MEAN_MOTION_DDOT: 0,
  };
  return sat.json2satrec(omm);
}

export function jdToIso(jd: number): string {
  const ms = (jd - 2440587.5) * 86400000;
  return new Date(Math.round(ms * 1000) / 1000).toISOString().replace('Z', '');
}

export function jdFromDate(d: Date): number {
  return d.getTime() / 86400000 + 2440587.5;
}

export { sat };
