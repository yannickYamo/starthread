/** fleet.bin reader. Layout documented in pipeline/starthread_pipeline/pack.py (version 2). */
export interface Fleet {
  version: number;
  count: number;
  buildMs: number;
  refJd: number;
  noradId: Uint32Array;
  nameNum: Uint32Array;
  epochJd: Float64Array;
  noKozai: Float32Array;
  ecco: Float32Array;
  inclo: Float32Array;
  nodeo: Float32Array;
  argpo: Float32Array;
  mo: Float32Array;
  bstar: Float32Array;
  source: Uint8Array;
  rmsCm: Uint16Array;
  status: Uint8Array;
}
export const SOURCE = ['gp', 'supgp', 'supgp-only', 'gp-only'] as const;

export function readFleet(buf: ArrayBuffer): Fleet {
  const dv = new DataView(buf);
  if (String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3)) !== 'STHR')
    throw new Error('not a fleet.bin');
  const version = dv.getUint16(4, true);
  const count = dv.getUint32(6, true);
  const buildMs = dv.getFloat64(10, true);
  const refJd = dv.getFloat64(18, true);
  if (version !== 2) throw new Error(`fleet.bin version ${version} not supported`);
  let off = 26;
  const take = <T extends ArrayBufferView>(
    ctor: new (b: ArrayBuffer, o: number, n: number) => T,
    bytes: number,
    n = count,
  ): T => {
    // copy to an aligned buffer: the struct-of-arrays layout does not keep 8-byte alignment
    const view = new Uint8Array(buf, off, n * bytes);
    const copy = new Uint8Array(n * bytes);
    copy.set(view);
    off += n * bytes;
    return new ctor(copy.buffer, 0, n);
  };
  const noradId = take(Uint32Array, 4);
  const epochMin = take(Float32Array, 4);
  const epochJd = new Float64Array(count);
  for (let i = 0; i < count; i++) epochJd[i] = refJd + epochMin[i]! / 1440;
  const noKozai = take(Float32Array, 4),
    ecco = take(Float32Array, 4),
    inclo = take(Float32Array, 4),
    nodeo = take(Float32Array, 4);
  const argpo = take(Float32Array, 4),
    mo = take(Float32Array, 4),
    bstar = take(Float32Array, 4);
  const source = take(Uint8Array, 1),
    rmsCm = take(Uint16Array, 2),
    status = take(Uint8Array, 1),
    nameNum = take(Uint32Array, 4);
  return {
    version,
    count,
    buildMs,
    refJd,
    noradId,
    nameNum,
    epochJd,
    noKozai,
    ecco,
    inclo,
    nodeo,
    argpo,
    mo,
    bstar,
    source,
    rmsCm,
    status,
  };
}
