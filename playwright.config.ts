import { defineConfig } from '@playwright/test';

/** End-to-end smoke of the Explore journey against the built site (Release A acceptance, IMPLEMENTATION_PLAN Phase 1).
 * Runs the system Chrome so no browser download is needed; `npm run build` first. */
export default defineConfig({
  testDir: './e2e',
  timeout: 180_000, // two engines and live tiles; under a loaded workstation the ground alone can take 2 min
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:4175',
    channel: process.env['CI'] ? undefined : 'chrome', // CI installs Chromium; locally the system Chrome needs no download
    headless: true,
    viewport: { width: 1280, height: 800 },
    trace: 'retain-on-failure',
    // headless Chrome falls back to software GL unless told otherwise; two WebGL engines are too slow for it
    launchOptions: { args: ['--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--enable-unsafe-webgpu'] },
  },
  webServer: {
    command: 'npx vite preview --port 4175 --strictPort',
    url: 'http://localhost:4175',
    reuseExistingServer: true,
    timeout: 30_000,
  },
});
