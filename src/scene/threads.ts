/** Threads in the orbital scene (ART_DIRECTION §5.3): one ribbon per candidate from the
 * satellite down to the roof, arched slightly like a cable, redrawn every frame to where the satellite is drawn so a
 * thread never lags its satellite. Three ranks, told apart by colour, width and motion together:
 *  0 the modeled link this slot: warm amber, 4 px, bright, a light travelling down it, a ring on its satellite;
 *  1 next in line (the best other candidate): signal teal, 2.5 px, a slower light;
 *  2 every other satellite above the mask: a faint cream hairline, still.
 * Each ribbon is a triangle strip widened in clip space, so widths are in pixels on every tier. */
import * as THREE from 'three';
import { KM_TO_UNIT } from './globe';
import { PALETTE } from '../palette';

const SAMPLES = 24;
const VERTEX = `attribute vec3 next; attribute float side, t, aRank; uniform vec2 uViewport; uniform vec3 uWidth;
  varying float vT, vRank;
  void main(){
    vec4 c0 = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    vec4 c1 = projectionMatrix * modelViewMatrix * vec4(next, 1.0);
    vec2 dir = normalize((c1.xy / c1.w - c0.xy / c0.w) * uViewport + vec2(1e-6));
    vec2 nrm = vec2(-dir.y, dir.x);
    float w = aRank < 0.5 ? uWidth.x : (aRank < 1.5 ? uWidth.y : uWidth.z);
    c0.xy += nrm * side * w / uViewport * c0.w;
    gl_Position = c0; vT = t; vRank = aRank; }`;
const FRAGMENT = `uniform float uTime; uniform vec3 uActive, uNext, uOther; varying float vT, vRank;
  void main(){
    float ends = smoothstep(0.0, 0.06, vT) * (1.0 - smoothstep(0.94, 1.0, vT));
    vec3 col; float a;
    if (vRank < 0.5) {
      float head = fract(uTime * 0.45);                       // a light running from the satellite to the roof
      float glow = exp(-pow((vT - head) * 9.0, 2.0));
      col = uActive * (1.0 + 0.9 * glow); a = 0.95;
    } else if (vRank < 1.5) {
      float head = fract(uTime * 0.25 + 0.5);
      float glow = exp(-pow((vT - head) * 9.0, 2.0));
      col = uNext * (0.85 + 0.5 * glow); a = 0.7;
    } else { col = uOther; a = 0.4; }
    a *= 0.55 + 0.45 * ends;
    gl_FragColor = vec4(col * a, a); }`;

/** Ribbon widths in pixels, by rank. */
export const THREAD_WIDTH_PX = { active: 4, next: 2.5, other: 1.2 };

export interface ThreadLayer {
  group: THREE.Group;
  /** Rebuild from the roof (ECEF km) and the candidate satellite positions (ECEF km) as drawn this frame; `activeIdx`
   * and `nextIdx` index `sats` (-1 when there is none). */
  update(roofKm: [number, number, number], sats: [number, number, number][], activeIdx: number, nextIdx: number): void;
  setTime(seconds: number): void;
  setVisible(v: boolean): void;
  /** keep the active satellite's ring the same pixel size under any lens */
  setLensScale(k: number): void;
}

/** The ring on the satellite carrying the modeled link: amber, the thread's colour. */
function activeRing(): THREE.Sprite {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  g.strokeStyle = PALETTE.threadActive;
  g.lineWidth = 6;
  g.beginPath();
  g.arc(32, 32, 22, 0, Math.PI * 2);
  g.stroke();
  const mat = new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false, transparent: true });
  mat.sizeAttenuation = false;
  const sp = new THREE.Sprite(mat);
  sp.scale.setScalar(0.04);
  sp.visible = false;
  sp.renderOrder = 10;
  return sp;
}

/** Quadratic arc from the satellite to the roof through a control point pulled toward the zenith (shared shape). */
export function threadPoint(
  sat: [number, number, number],
  roof: [number, number, number],
  u: number,
): [number, number, number] {
  const span = Math.hypot(sat[0] - roof[0], sat[1] - roof[1], sat[2] - roof[2]);
  const r = Math.hypot(roof[0], roof[1], roof[2]);
  const w0 = (1 - u) * (1 - u),
    w1 = 2 * u * (1 - u),
    w2 = u * u;
  return [0, 1, 2].map((j) => {
    const c = sat[j]! + (roof[j]! - sat[j]!) * 0.15 + (roof[j]! / r) * span * 0.02;
    return w0 * sat[j]! + w1 * c + w2 * roof[j]!;
  }) as [number, number, number];
}

class Threads implements ThreadLayer {
  readonly group = new THREE.Group();
  private readonly geo = new THREE.BufferGeometry();
  private readonly attrs: Record<'position' | 'next' | 'side' | 't' | 'aRank', THREE.Float32BufferAttribute>;
  private readonly ring = activeRing();
  private readonly mat: THREE.ShaderMaterial;
  private readonly viewport = new THREE.Vector2(1, 1);

  constructor(private readonly max: number) {
    const V = max * SAMPLES * 2;
    this.attrs = {
      position: new THREE.Float32BufferAttribute(new Float32Array(V * 3), 3),
      next: new THREE.Float32BufferAttribute(new Float32Array(V * 3), 3),
      side: new THREE.Float32BufferAttribute(new Float32Array(V), 1),
      t: new THREE.Float32BufferAttribute(new Float32Array(V), 1),
      aRank: new THREE.Float32BufferAttribute(new Float32Array(V), 1),
    };
    for (const [name, a] of Object.entries(this.attrs)) {
      a.setUsage(THREE.DynamicDrawUsage);
      this.geo.setAttribute(name, a);
    }
    const idx: number[] = [];
    for (let k = 0; k < max; k++)
      for (let s = 0; s < SAMPLES - 1; s++) {
        const a = k * SAMPLES * 2 + s * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    this.geo.setIndex(idx);
    this.geo.setDrawRange(0, 0);
    this.mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide, // the strip's winding depends on the view; never cull a ribbon
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uViewport: { value: this.viewport },
        uWidth: { value: new THREE.Vector3(THREAD_WIDTH_PX.active, THREAD_WIDTH_PX.next, THREAD_WIDTH_PX.other) },
        uActive: { value: new THREE.Color(PALETTE.threadActive) },
        uNext: { value: new THREE.Color(PALETTE.threadBackup) },
        uOther: { value: new THREE.Color(PALETTE.paper) },
      },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
    });
    const mesh = new THREE.Mesh(this.geo, this.mat);
    mesh.frustumCulled = false;
    mesh.onBeforeRender = (renderer: THREE.WebGLRenderer) => {
      renderer.getSize(this.viewport);
      this.viewport.multiplyScalar(renderer.getPixelRatio());
    };
    this.group.add(mesh, this.ring);
  }

  update(roof: [number, number, number], sats: [number, number, number][], activeIdx: number, nextIdx: number): void {
    const n = Math.min(this.max, sats.length);
    for (let k = 0; k < n; k++) this.fillThread(k, sats[k]!, roof, k === activeIdx ? 0 : k === nextIdx ? 1 : 2);
    const a = activeIdx >= 0 ? sats[activeIdx] : undefined;
    this.ring.visible = a !== undefined;
    if (a) this.ring.position.set(a[0] * KM_TO_UNIT, a[1] * KM_TO_UNIT, a[2] * KM_TO_UNIT);
    for (const a of Object.values(this.attrs)) a.needsUpdate = true;
    this.geo.setDrawRange(0, n * (SAMPLES - 1) * 6);
  }

  private fillThread(k: number, sat: [number, number, number], roof: [number, number, number], rank: number): void {
    const { position, next, side, t, aRank } = this.attrs;
    const pts: [number, number, number][] = [];
    for (let i = 0; i < SAMPLES; i++) {
      const p = threadPoint(sat, roof, i / (SAMPLES - 1));
      pts.push([p[0] * KM_TO_UNIT, p[1] * KM_TO_UNIT, p[2] * KM_TO_UNIT]);
    }
    for (let i = 0; i < SAMPLES; i++) {
      const nx = i === SAMPLES - 1 ? pts[i - 1]! : pts[i + 1]!;
      for (let sd = 0; sd < 2; sd++) {
        const v = k * SAMPLES * 2 + i * 2 + sd;
        position.setXYZ(v, ...pts[i]!);
        next.setXYZ(v, ...nx);
        side.setX(v, sd === 0 ? -1 : 1);
        t.setX(v, i / (SAMPLES - 1));
        aRank.setX(v, rank);
      }
    }
  }

  setTime(seconds: number): void {
    this.mat.uniforms.uTime!.value = seconds;
  }

  setVisible(v: boolean): void {
    this.group.visible = v;
  }

  setLensScale(k: number): void {
    this.ring.scale.setScalar(0.04 * k);
  }
}

export function makeThreads(max = 32): ThreadLayer {
  return new Threads(max);
}
