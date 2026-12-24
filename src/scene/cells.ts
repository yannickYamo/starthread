/** The cell overlay: region hexagons tinted by served fraction, drawn a little above the
 * globe. Two served values per cell (baseline, scenario) travel as vertex attributes and a wipe uniform picks which
 * one shows on each side of a screen-space line, so "compare" is one mesh and one uniform, never two scenes. */
import * as THREE from 'three';
import { KM_TO_UNIT } from './globe';
import { sphericalEcefAt } from '../ground/geo';
import { PALETTE } from '../palette';

/** Colours and opacities at served = 0 and 1. Mission's regions use the default (paper to signal, faint); a country
 * map passes its own ramp so the hexagons read over a whole country. */
export interface CellStyle {
  /** a colour of its own for cells that got nothing, when nothing is a finding (a run's unserved places) */
  zero?: string;
  low: string;
  high: string;
  alphaLow: number;
  alphaHigh: number;
}

export const DEFAULT_CELL_STYLE: CellStyle = {
  low: PALETTE.paper,
  high: PALETTE.signal,
  alphaLow: 0.22,
  alphaHigh: 0.65,
};

export interface CellOverlay {
  mesh: THREE.Mesh;
  /** cells with their boundaries; served fractions per cell in the same order (null = not run) */
  set(
    cells: { boundary?: [number, number][]; background: boolean }[],
    base: Float32Array | null,
    scenario: Float32Array | null,
    style?: CellStyle,
  ): void;
  /** 0 = all baseline, 1 = all scenario; the split is at this fraction of the viewport width */
  setWipe(x: number): void;
  clear(): void;
}

const ALT_KM = 12; // above terrain, below the lowest thread

const VERT = /* glsl */ `
attribute float aBase;
attribute float aScen;
attribute float aBg;
varying float vBase;
varying float vScen;
varying float vBg;
void main() {
  vBase = aBase; vScen = aScen; vBg = aBg;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const FRAG = /* glsl */ `
precision highp float;
uniform float uWipe;
uniform vec2 uViewport;
uniform vec3 uLow;
uniform vec3 uHigh;
uniform vec3 uZero;
uniform float uHasZero;
uniform float uHasScen;
uniform float uAlphaLow;
uniform float uAlphaHigh;
varying float vBase;
varying float vScen;
varying float vBg;
void main() {
  float right = step(uWipe * uViewport.x, gl_FragCoord.x);
  float served = mix(vBase, vScen, right * uHasScen);
  vec3 c = uHasZero > 0.5 && served < 1e-4 ? uZero : mix(uLow, uHigh, clamp(served, 0.0, 1.0));
  float alpha = mix(vBg > 0.5 ? 0.12 : uAlphaLow, vBg > 0.5 ? 0.35 : uAlphaHigh, clamp(served, 0.0, 1.0));
  gl_FragColor = vec4(c, alpha);
}`;

function cellMaterial() {
  const material = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uWipe: { value: 0.5 },
      uViewport: { value: new THREE.Vector2(1, 1) },
      uLow: { value: new THREE.Color(PALETTE.paper) },
      uHigh: { value: new THREE.Color(PALETTE.signal) },
      uZero: { value: new THREE.Color(PALETTE.campfire) },
      uHasZero: { value: 0 },
      uHasScen: { value: 0 },
      uAlphaLow: { value: DEFAULT_CELL_STYLE.alphaLow },
      uAlphaHigh: { value: DEFAULT_CELL_STYLE.alphaHigh },
    },
  });
  return material;
}

export function makeCells(): CellOverlay {
  const geometry = new THREE.BufferGeometry();
  const material = cellMaterial();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.visible = false;
  mesh.renderOrder = 5;
  mesh.frustumCulled = false;
  mesh.onBeforeRender = (renderer) => {
    const u = material.uniforms['uViewport']!.value as THREE.Vector2;
    renderer.getDrawingBufferSize(u);
  };
  return {
    mesh,
    set: (cells, base, scenario, style = DEFAULT_CELL_STYLE) => {
      (material.uniforms['uLow']!.value as THREE.Color).set(style.low);
      (material.uniforms['uHigh']!.value as THREE.Color).set(style.high);
      if (style.zero) (material.uniforms['uZero']!.value as THREE.Color).set(style.zero);
      material.uniforms['uHasZero']!.value = style.zero ? 1 : 0;
      material.uniforms['uAlphaLow']!.value = style.alphaLow;
      material.uniforms['uAlphaHigh']!.value = style.alphaHigh;
      const pos: number[] = [],
        b: number[] = [],
        s: number[] = [],
        bg: number[] = [];
      cells.forEach((c, i) => {
        const ring = c.boundary;
        if (!ring || ring.length < 3) return;
        const pts = ring.map(([la, lo]) => {
          const [x, y, z] = sphericalEcefAt(la, lo, ALT_KM); // where the map draws the same hexagon
          return [x * KM_TO_UNIT, y * KM_TO_UNIT, z * KM_TO_UNIT];
        });
        const cx = pts.reduce((a, p) => a + p[0]!, 0) / pts.length,
          cy = pts.reduce((a, p) => a + p[1]!, 0) / pts.length,
          cz = pts.reduce((a, p) => a + p[2]!, 0) / pts.length;
        for (let k = 0; k < pts.length; k++) {
          const p = pts[k]!,
            q = pts[(k + 1) % pts.length]!;
          pos.push(cx, cy, cz, p[0]!, p[1]!, p[2]!, q[0]!, q[1]!, q[2]!);
          for (let t = 0; t < 3; t++) {
            b.push(base?.[i] ?? 0);
            s.push(scenario?.[i] ?? 0);
            bg.push(c.background ? 1 : 0);
          }
        }
      });
      // Release the old GPU buffers before replacing the attributes on this mesh.
      if (geometry.hasAttribute('position')) geometry.dispose();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geometry.setAttribute('aBase', new THREE.Float32BufferAttribute(b, 1));
      geometry.setAttribute('aScen', new THREE.Float32BufferAttribute(s, 1));
      geometry.setAttribute('aBg', new THREE.Float32BufferAttribute(bg, 1));
      material.uniforms['uHasScen']!.value = scenario ? 1 : 0;
      mesh.visible = pos.length > 0;
    },
    setWipe: (x) => {
      material.uniforms['uWipe']!.value = Math.min(1, Math.max(0, x));
    },
    clear: () => {
      mesh.visible = false;
    },
  };
}
