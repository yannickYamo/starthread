/// <reference types="vite/client" />
declare module '../../node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs?url' {
  const url: string;
  export default url;
}

/** Short git SHA of the build, injected by vite.config.ts (perf reports cite it). */
declare const __COMMIT__: string;
