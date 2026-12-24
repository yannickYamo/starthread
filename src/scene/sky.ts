import * as THREE from 'three';
import { planetPositions, planets, skyRotation } from './ephemeris';

type Entry = [number, number, number];

// Yale Bright Star Catalogue J2000 coordinates in millidegrees and visual magnitude in hundredths.
export function starDirection([ra, dec]: Entry) {
  const radians = Math.PI / 180000;
  const latitude = dec * radians;
  return new THREE.Vector3(
    Math.cos(latitude) * Math.cos(ra * radians),
    Math.cos(latitude) * Math.sin(ra * radians),
    Math.sin(latitude),
  );
}

// Finite rendering shells keep the camera depth range small. Only angles carry physical meaning.
function points(vectors: THREE.Vector3[], intensities: number[], distance: number, pixelRatio: THREE.IUniform<number>) {
  const geometry = new THREE.BufferGeometry().setFromPoints(vectors);
  geometry.setAttribute('intensity', new THREE.Float32BufferAttribute(intensities, 1));
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { pixelRatio },
    vertexShader: `
    uniform float pixelRatio;
    attribute float intensity;
    varying float brightness;
    void main(){
      brightness=intensity;
      gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      gl_PointSize=pixelRatio*(1.35+1.7*brightness);
    }`,
    fragmentShader: `
    varying float brightness;
    void main(){
      float r=length(2.*gl_PointCoord-1.);
      gl_FragColor=vec4(.8,.86,.95,brightness*(1.-smoothstep(.15,1.,r)));
    }`,
  });
  const field = new THREE.Points(geometry, material);
  field.scale.setScalar(distance);
  field.frustumCulled = false;
  field.renderOrder = -4;
  return field;
}

async function loadStars(group: THREE.Group, base: string, pixelRatio: THREE.IUniform<number>) {
  const response = await fetch(base + 'data/bright-stars.json');
  if (!response.ok) return;
  const stars = (await response.json()) as Entry[];
  const field = points(
    stars.map(starDirection),
    stars.map(([, , mag]) => 0.19 + 0.61 * Math.pow(10, -0.1 * (mag / 100 + 1.46))),
    80,
    pixelRatio,
  );
  group.add(field);
}

export function makeSky(scene: THREE.Scene, camera: THREE.PerspectiveCamera, base: string) {
  const sky = new THREE.Group();
  const scratch = new THREE.Quaternion();
  const pixelRatio = { value: 1 };
  const bodies = points(
    planets.map(() => new THREE.Vector3()),
    [0.55, 0.95, 0.64, 0.88, 0.66, 0.32, 0.2],
    60,
    pixelRatio,
  );
  sky.add(bodies);
  void loadStars(sky, base, pixelRatio).catch(() => undefined); // A missing catalogue must not block the orbital view.
  const sun = new THREE.Mesh(
    new THREE.SphereGeometry(1, 32, 16),
    new THREE.MeshBasicMaterial({ color: 0xfff5d9, transparent: true, depthWrite: false }),
  );
  sun.renderOrder = -3;
  scene.add(sky, sun);
  let minute = NaN;
  return (ms: number, direction: THREE.Vector3, ratio: number, detail: number) => {
    sky.visible = sun.visible = detail === 0;
    if (!sky.visible) return;
    const jd = ms / 86400000 + 2440587.5;
    sky.position.copy(camera.position);
    skyRotation(jd, sky.quaternion, scratch);
    pixelRatio.value = ratio;
    sun.position.copy(camera.position).addScaledVector(direction, 40);
    if (minute === Math.floor(ms / 60000)) return;
    minute = Math.floor(ms / 60000);
    const positions = bodies.geometry.getAttribute('position');
    planetPositions(jd).forEach((p, i) => {
      p.normalize();
      positions.setXYZ(i, p.x, p.y, p.z);
    });
    positions.needsUpdate = true;
    const anomaly = ((357.528 + 0.9856003 * (jd - 2451545)) * Math.PI) / 180;
    const au = 1.00014 - 0.01671 * Math.cos(anomaly) - 0.00014 * Math.cos(2 * anomaly);
    sun.scale.setScalar((40 * 695700) / (149597870.7 * au));
  };
}
