import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';

function commitSha(): string {
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim();
  } catch {
    return 'unknown';
  }
}

// GitHub Pages project site: set VITE_BASE=/starthread/ in CI; local dev uses '/'.
export default defineConfig({
  base: process.env.VITE_BASE ?? '/',
  define: { __COMMIT__: JSON.stringify(commitSha()) },
  build: {
    target: 'es2022',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (id.includes('node_modules/three') || id.includes('node_modules/postprocessing')) return 'three';
          if (id.includes('node_modules/maplibre-gl')) return 'maplibre';
          if (id.includes('node_modules/satellite.js') || id.includes('node_modules/h3-js')) return 'engine';
          return undefined;
        },
      },
    },
  },
  worker: { format: 'es' },
  resolve: {
    alias: { 'satellite.js': fileURLToPath(new URL('./src/engine/orbital/satellite-shim.ts', import.meta.url)) },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
