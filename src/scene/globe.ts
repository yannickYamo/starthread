/** Phase 0 scene: a toon-banded globe (no texture yet) and the satellite billboard layer with shader extrapolation. */
import * as THREE from 'three';
import { globeRotation } from './orientation';

export const KM_TO_UNIT = 1 / 6378.137;

/** The painted Earth (ART_DIRECTION §4.2): toon-banded albedo, truthful terminator, night lights, rim.
 * Textures are equirectangular; the mesh is rotated into the ECEF frame (see orientation.ts). */
export interface Globe {
  mesh: THREE.Mesh;
  setSun(v: THREE.Vector3): void;
  /** 0: the painted Earth; 1: only the night side and the terminator, over the detailed map drawn underneath. The
   * sphere keeps writing depth either way, so satellites behind the Earth stay hidden. */
  setDetail(a: number): void;
}

export function makeGlobe(sunDir: THREE.Vector3, base: string): Globe {
  const geo = new THREE.SphereGeometry(1, 96, 64);
  const loader = new THREE.TextureLoader();
  const albedo = loader.load(`${base}textures/earth_painted.webp`);
  albedo.colorSpace = THREE.SRGBColorSpace;
  const night = loader.load(`${base}textures/night_lights.webp`);
  night.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: sunDir.clone() },
      uAlbedo: { value: albedo },
      uNight: { value: night },
      uNightCol: { value: new THREE.Color('#1A2342') },
      uTerm: { value: new THREE.Color('#F2A65A') },
      uDetail: { value: 0 },
    },
    transparent: true,
    vertexShader: `varying vec3 vN; varying vec3 vWp; varying vec2 vUv;
      void main(){ vN = normalize(mat3(modelMatrix)*normal); vWp=(modelMatrix*vec4(position,1.)).xyz; vUv=uv; gl_Position = projectionMatrix*viewMatrix*vec4(vWp,1.); }`,
    fragmentShader: `uniform vec3 uSunDir, uNightCol, uTerm; uniform float uDetail; uniform sampler2D uAlbedo, uNight; varying vec3 vN; varying vec3 vWp; varying vec2 vUv;
      float toon(float x){ return x>0.55?1.0:(x>0.15?0.72:0.45); }
      void main(){ vec3 N=normalize(vN); vec3 V=normalize(cameraPosition-vWp); float ndl=dot(N,uSunDir);
        vec3 albedo = texture2D(uAlbedo, vUv).rgb;
        vec3 day = albedo*toon(clamp(ndl,0.,1.));
        vec3 night = uNightCol*0.9 + texture2D(uNight, vUv).rgb;
        float t=smoothstep(-0.12,0.12,ndl); vec3 col=mix(night,day,t);
        col+=uTerm*(1.0-smoothstep(0.0,0.18,abs(ndl)))*0.18;
        float rim=pow(1.0-clamp(dot(N,V),0.,1.),3.0); col+=vec3(0.37,0.82,0.79)*rim*0.25;
        vec3 shade=uNightCol; float sa=(1.0-t)*0.5; shade+=uTerm*(1.0-smoothstep(0.0,0.18,abs(ndl)))*0.5; sa=max(sa,(1.0-smoothstep(0.0,0.18,abs(ndl)))*0.12);
        gl_FragColor=mix(vec4(col,1.0), vec4(shade,sa), uDetail); }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.rotation.copy(globeRotation()); // pole on +Z, longitude 0 on +X (tests/scene.test.ts)
  return {
    mesh,
    setSun(v) {
      (mat.uniforms.uSunDir!.value as THREE.Vector3).copy(v);
    },
    setDetail(a) {
      mat.uniforms.uDetail!.value = a;
    },
  };
}

/** Back-face additive atmosphere shell (ART_DIRECTION §4.3): teal limb, warm terminator. */
export function makeAtmosphere(sunDir: THREE.Vector3): { mesh: THREE.Mesh; setSun(v: THREE.Vector3): void } {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    transparent: true,
    uniforms: {
      uSunDir: { value: sunDir.clone() },
      uLimb: { value: new THREE.Color('#5FD1C9') },
      uWarm: { value: new THREE.Color('#F2A65A') },
    },
    vertexShader: `varying vec3 vN; varying vec3 vWp; void main(){ vN=normalize(mat3(modelMatrix)*normal); vWp=(modelMatrix*vec4(position,1.)).xyz; gl_Position=projectionMatrix*viewMatrix*vec4(vWp,1.); }`,
    fragmentShader: `uniform vec3 uSunDir, uLimb, uWarm; varying vec3 vN; varying vec3 vWp;
      void main(){ vec3 N=normalize(vN); vec3 V=normalize(cameraPosition-vWp); float fres=pow(1.0-abs(dot(N,V)),2.2);
        float sun=clamp(dot(N,uSunDir)*0.5+0.5,0.,1.); vec3 col=mix(uWarm,uLimb,smoothstep(0.35,0.7,sun)); float a=fres*(0.35+0.65*sun);
        gl_FragColor=vec4(col*a,a); }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1.025, 96, 64), mat);
  return {
    mesh,
    setSun(v) {
      (mat.uniforms.uSunDir!.value as THREE.Vector3).copy(v);
    },
  };
}

export interface SatelliteLayer {
  /** Dim every satellite outside the mask (null clears). */
  setDim(mask: Uint8Array | null): void;
  mesh: THREE.Mesh;
  update(buf: Float32Array): void;
  setTime(nowMs: number, tickMs: number): void;
  /** the drawn diameter in CSS pixels at a camera distance (scene units), for picking */
  pixelSize(distUnits: number, viewportCssHeight: number, fovDeg: number): number;
}

function satelliteGeometry(n: number) {
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 3));
  geo.setAttribute('corner', new THREE.Float32BufferAttribute([-0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5], 2));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  geo.instanceCount = n;
  const pos = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
  pos.setUsage(THREE.DynamicDrawUsage);
  const vel = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
  vel.setUsage(THREE.DynamicDrawUsage);
  const dim = new THREE.InstancedBufferAttribute(new Float32Array(n), 1);
  dim.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('iPos', pos);
  geo.setAttribute('iVel', vel);
  geo.setAttribute('iDim', dim);
  return { geo, pos, vel, dim };
}

export function makeSatellites(n: number): SatelliteLayer {
  const viewport = new THREE.Vector2(1, 1);
  const { geo, pos, vel, dim } = satelliteGeometry(n);
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uDt: { value: 0 },
      uPx: { value: 3.0 },
      // a satellite is drawn at least 40 km across (about a thousand times its size, as the landing says), so it
      // grows as the camera comes closer and stays a clickable target, up to 22 px
      uWorld: { value: 40 * KM_TO_UNIT },
      uMaxPx: { value: 22.0 },
      uViewport: { value: viewport },
      uK: { value: KM_TO_UNIT },
      uCol: { value: new THREE.Color('#FFD28A') },
    },
    vertexShader: `attribute vec2 corner; attribute vec3 iPos; attribute vec3 iVel; attribute float iDim; uniform float uDt, uPx, uK, uWorld, uMaxPx; uniform vec2 uViewport; varying vec2 vUv; varying float vDim;
      void main(){ vec3 p = (iPos + iVel*uDt) * uK; vec4 clip = projectionMatrix*modelViewMatrix*vec4(p,1.);
        float worldPx = uWorld * projectionMatrix[1][1] * 0.5 * uViewport.y / max(clip.w, 1e-6);
        float px = clamp(max(uPx, worldPx), uPx, uMaxPx);
        clip.xy += corner*px*2.0/uViewport*clip.w; gl_Position=clip; vUv=corner+0.5; vDim=iDim; }`,
    fragmentShader: `uniform vec3 uCol; varying vec2 vUv; varying float vDim; void main(){ float d=length(vUv-0.5)*2.0; float a=(1.0-smoothstep(0.55,1.0,d))*mix(1.0,0.12,vDim); gl_FragColor=vec4(uCol*a,a); }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.onBeforeRender = (renderer: THREE.WebGLRenderer) => {
    renderer.getSize(viewport);
    viewport.multiplyScalar(renderer.getPixelRatio());
  };
  return {
    mesh,
    update(buf) {
      const P = pos.array as Float32Array,
        V = vel.array as Float32Array;
      for (let i = 0; i < n; i++) {
        P[i * 3] = buf[i * 6]!;
        P[i * 3 + 1] = buf[i * 6 + 1]!;
        P[i * 3 + 2] = buf[i * 6 + 2]!;
        V[i * 3] = buf[i * 6 + 3]!;
        V[i * 3 + 1] = buf[i * 6 + 4]!;
        V[i * 3 + 2] = buf[i * 6 + 5]!;
      }
      pos.needsUpdate = true;
      vel.needsUpdate = true;
    },
    setTime(nowMs, tickMs) {
      mat.uniforms.uDt!.value = tickMs ? (nowMs - tickMs) / 1000 : 0;
    },
    pixelSize(dist, h, fov) {
      const world = (40 * KM_TO_UNIT * (h / 2)) / Math.tan(((fov / 2) * Math.PI) / 180) / Math.max(dist, 1e-6);
      const dpr = Math.min(devicePixelRatio, 1.5); // the shader works in drawing-buffer pixels
      return Math.min(22, Math.max(3, world * dpr)) / dpr;
    },
    setDim(mask) {
      const D = dim.array as Float32Array;
      if (!mask) D.fill(0);
      else for (let i = 0; i < n; i++) D[i] = mask[i] ? 0 : 1;
      dim.needsUpdate = true;
    },
  };
}
