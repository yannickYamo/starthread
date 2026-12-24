/** The orbital scene: renderer, camera, painted globe, atmosphere, satellites' companions (threads, the roof marker)
 * and the sun. Everything the Three.js side owns, created once and driven by the journey. */
import { makeSky } from '../scene/sky';
import * as THREE from 'three';
import { KM_TO_UNIT, makeGlobe, makeAtmosphere } from '../scene/globe';
import { makeThreads, type ThreadLayer } from '../scene/threads';
import { sunDirectionEcef } from '../engine/orbital/sun';
import { MAX_PIXEL_RATIO } from '../ground/map';
import { makeCells, type CellOverlay } from '../scene/cells';
import { makeHomeCell, type HomeCell } from '../scene/home-cell';
import type { TierSettings } from './quality';
import { PALETTE } from '../palette';

export interface OrbitalScene {
  canvas: HTMLCanvasElement;
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  globe: ReturnType<typeof makeGlobe>;
  atmo: ReturnType<typeof makeAtmosphere>;
  threads: ThreadLayer;
  roof: THREE.Sprite;
  /** region cells tinted by served fraction, with the baseline/scenario wipe (Mission Control) */
  cells: CellOverlay;
  /** the coverage map's town-scale areas near the centre of a close view, over the country's larger ones */
  fineCells: CellOverlay;
  /** the place's H3 res-5 cell and its neighbours, outlined */
  homeCell: HomeCell;
  sunDir: THREE.Vector3;
  /** 0: the painted Earth on a space background; above 0 the background clears and the globe fades to its night
   * shade, so the map underneath carries the surface detail. */
  setDetail(a: number): void;
  /** Performance scaling: pixel ratio and the atmosphere shell. */
  setQuality(s: TierSettings): void;
  /** Move the sun once a second. */
  updateSun(nowMs: number): void;
  updateSky(nowMs: number): void;
  /** Keep the roof marker's pixel size whatever the lens (see Selection.setLensScale). */
  setLensScale(k: number): void;
  /** Place the roof marker at an ECEF point in km. */
  placeRoof(km: [number, number, number] | null): void;
  resize(): void;
}

/** The roof marker: a paper ring around a campfire disc, a constant 14 px like the ground's marker. */
function makeRoofSprite(): THREE.Sprite {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = PALETTE.paper;
  g.beginPath();
  g.arc(32, 32, 30, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = PALETTE.campfire;
  g.beginPath();
  g.arc(32, 32, 22, 0, Math.PI * 2);
  g.fill();
  const mat = new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false, transparent: true });
  mat.sizeAttenuation = false;
  const sp = new THREE.Sprite(mat);
  sp.scale.setScalar(0.034);
  sp.visible = false;
  sp.renderOrder = 10;
  return sp;
}

function createRenderer(canvas: HTMLCanvasElement, diag: boolean) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true, // the detailed map shows through when the camera is close (GlobeDetail)
    powerPreference: 'high-performance',
    preserveDrawingBuffer: diag,
  });
  renderer.setPixelRatio(Math.min(devicePixelRatio, MAX_PIXEL_RATIO));
  renderer.toneMapping = THREE.NoToneMapping;
  return renderer;
}

export function createOrbitalScene(canvas: HTMLCanvasElement, base: string, diag: boolean): OrbitalScene {
  const renderer = createRenderer(canvas, diag);
  const scene = new THREE.Scene();
  const spaceColor = new THREE.Color(PALETTE.spaceDeep);
  scene.background = spaceColor;
  const camera = new THREE.PerspectiveCamera(36.87, 1, 0.01, 100); // MapLibre's default vertical fov, so handoff frames match
  const sunDir = new THREE.Vector3(...sunDirectionEcef(new Date()));
  const sky = makeSky(scene, camera, base);
  let detail = 0;
  const globe = makeGlobe(sunDir, base);
  globe.mesh.renderOrder = -1; // first among transparent objects, so its depth hides what is behind the Earth
  const atmo = makeAtmosphere(sunDir);
  const threads = makeThreads();
  threads.setVisible(false);
  const roof = makeRoofSprite();
  const cells = makeCells();
  const fineCells = makeCells();
  fineCells.mesh.renderOrder = 6;
  const homeCell = makeHomeCell();
  scene.add(globe.mesh, atmo.mesh, threads.group, roof, cells.mesh, fineCells.mesh, homeCell.group);

  const out: OrbitalScene = {
    canvas,
    renderer,
    scene,
    camera,
    globe,
    atmo,
    threads,
    roof,
    cells,
    fineCells,
    homeCell,
    sunDir,
    updateSky(nowMs) {
      sky(nowMs, sunDir, renderer.getPixelRatio(), detail);
    },
    updateSun: solarClock(sunDir, globe, atmo),
    setDetail(a) {
      detail = a;
      globe.setDetail(a);
      scene.background = a > 0 ? null : spaceColor;
      renderer.setClearColor(spaceColor, a > 0 ? 0 : 1);
    },
    setQuality(s) {
      renderer.setPixelRatio(Math.min(devicePixelRatio, s.pixelRatio));
      atmo.mesh.visible = s.atmosphere;
      out.resize();
    },
    setLensScale(k) {
      roof.scale.setScalar(0.034 * k);
    },
    placeRoof(km) {
      roof.visible = km !== null;
      if (km) roof.position.set(km[0], km[1], km[2]).multiplyScalar(KM_TO_UNIT * 1.001);
    },
    resize() {
      renderer.setSize(innerWidth, innerHeight, false);
      camera.aspect = innerWidth / innerHeight;
      camera.updateProjectionMatrix();
    },
  };
  addEventListener('resize', () => out.resize());
  out.resize();
  return out;
}

function solarClock(direction: THREE.Vector3, globe: OrbitalScene['globe'], atmosphere: OrbitalScene['atmo']) {
  let previous = Date.now();
  return (nowMs: number) => {
    if (Math.abs(nowMs - previous) < 1000) return;
    previous = nowMs;
    direction.set(...sunDirectionEcef(new Date(nowMs)));
    globe.setSun(direction);
    atmosphere.setSun(direction);
  };
}
