/** Puchol 2022 regression: fetch the archived CelesTrak Starlink element files nearest his article (10 August and
 * 6 December 2022, Internet Archive), then run his US table's settings on each (`scripts/puchol-2022.ts`).
 *
 *   node scripts/puchol-2022.mjs
 */
import { build } from 'rolldown';
import { mkdirSync, existsSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(new URL('..', import.meta.url).pathname);
const DIR = join(tmpdir(), 'starthread-puchol-2022');
mkdirSync(DIR, { recursive: true });
const FILES = [
  [
    '2022-08-10',
    'https://web.archive.org/web/20220810014642id_/https://celestrak.org/NORAD/elements/gp.php?GROUP=starlink',
  ],
  ['2022-12-06', 'https://web.archive.org/web/20221206055314id_/https://celestrak.org/NORAD/elements/starlink.txt'],
];
for (const [day, url] of FILES) {
  const path = join(DIR, `${day}.txt`);
  if (!existsSync(path)) writeFileSync(path, Buffer.from(await (await fetch(url)).arrayBuffer()));
}
const out = join(DIR, 'run.mjs');
await build({
  input: join(ROOT, 'scripts/puchol-2022.ts'),
  platform: 'node',
  output: { file: out, format: 'esm' },
  logLevel: 'silent',
});
for (const [day] of FILES)
  execFileSync('node', [out, join(DIR, `${day}.txt`), `CelesTrak elements archived ${day}`], {
    stdio: 'inherit',
    env: { ...process.env, STARTHREAD_DATA: join(ROOT, 'public/data/') },
  });
