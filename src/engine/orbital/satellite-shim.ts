/** Narrow re-export of satellite.js 7.x's pure-JS API. The package barrel also exports a WASM bulk
 * propagator (pthreads runtime importing node:worker_threads) that we do not use in Phase 0; aliasing
 * 'satellite.js' to this file keeps it out of the browser bundle. Relative paths bypass the exports map. */
export { jday, invjday } from '../../../node_modules/satellite.js/dist/ext.js';
export { twoline2satrec, json2satrec } from '../../../node_modules/satellite.js/dist/io.js';
export { propagate, sgp4, gstime } from '../../../node_modules/satellite.js/dist/propagation.js';
export {
  geodeticToEcf,
  eciToGeodetic,
  eciToEcf,
  ecfToEci,
  ecfToLookAngles,
  degreesLat,
  degreesLong,
  radiansLat,
  radiansLong,
} from '../../../node_modules/satellite.js/dist/transforms.js';
export { sunPos } from '../../../node_modules/satellite.js/dist/sun.js';
export { SatRecError } from '../../../node_modules/satellite.js/dist/propagation/SatRec.js';
export type { SatRec } from '../../../node_modules/satellite.js/dist/propagation/SatRec.js';
export type * from '../../../node_modules/satellite.js/dist/common-types.js';
