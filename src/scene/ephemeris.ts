import * as THREE from 'three';
import { gmst } from '../engine/orbital/frames';

// JPL approximate planetary positions, Table 1 (1800–2050). AU, degrees, rates per Julian century.
// https://ssd.jpl.nasa.gov/planets/approx_pos.html
// Each pair contains a, e, inclination, mean longitude, longitude of perihelion and ascending node.
const orbits = {
  Mercury: [
    [0.38709927, 0.20563593, 7.00497902, 252.2503235, 77.45779628, 48.33076593],
    [3.7e-7, 0.00001906, -0.00594749, 149472.67411175, 0.16047689, -0.12534081],
  ],
  Venus: [
    [0.72333566, 0.00677672, 3.39467605, 181.9790995, 131.60246718, 76.67984255],
    [0.0000039, -0.00004107, -0.0007889, 58517.81538729, 0.00268329, -0.27769418],
  ],
  EarthMoon: [
    [1.00000261, 0.01671123, -0.00001531, 100.46457166, 102.93768193, 0],
    [0.00000562, -0.00004392, -0.01294668, 35999.37244981, 0.32327364, 0],
  ],
  Mars: [
    [1.52371034, 0.0933941, 1.84969142, -4.55343205, -23.94362959, 49.55953891],
    [0.00001847, 0.00007882, -0.00813131, 19140.30268499, 0.44441088, -0.29257343],
  ],
  Jupiter: [
    [5.202887, 0.04838624, 1.30439695, 34.39644051, 14.72847983, 100.47390909],
    [-0.00011607, -0.00013253, -0.00183714, 3034.74612775, 0.21252668, 0.20469106],
  ],
  Saturn: [
    [9.53667594, 0.05386179, 2.48599187, 49.95424423, 92.59887831, 113.66242448],
    [-0.0012506, -0.00050991, 0.00193609, 1222.49362201, -0.41897216, -0.28867794],
  ],
  Uranus: [
    [19.18916464, 0.04725744, 0.77263783, 313.23810451, 170.9542763, 74.01692503],
    [-0.00196176, -0.00004397, -0.00242939, 428.48202785, 0.40805281, 0.04240589],
  ],
  Neptune: [
    [30.06992276, 0.00859048, 1.77004347, -55.12002969, 44.96476227, 131.78422574],
    [0.00026291, 0.00005105, 0.00035372, 218.45945325, -0.32241464, -0.00508664],
  ],
} as const;
export const planets = ['Mercury', 'Venus', 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune'] as const;
const rad = Math.PI / 180;
const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);
const centuries = (jd: number) => (jd - 2451545) / 36525;

/** Mean J2000 equatorial frame to Earth-fixed. Precession, then sidereal rotation.
 * UTC approximates UT1. Nutation and polar motion are below this sky layer's precision. */
export function skyRotation(jd: number, out: THREE.Quaternion, scratch: THREE.Quaternion) {
  const t = centuries(jd);
  const arc = (t * rad) / 3600;
  const zeta = arc * (2306.2181 + t * (0.30188 + t * 0.017998));
  const z = arc * (2306.2181 + t * (1.09468 + t * 0.018203));
  const theta = arc * (2004.3109 - t * (0.42665 + t * 0.041833));
  return out
    .setFromAxisAngle(Z, z - gmst(jd))
    .multiply(scratch.setFromAxisAngle(Y, -theta))
    .multiply(scratch.setFromAxisAngle(Z, zeta));
}

export function heliocentric(body: keyof typeof orbits, jd: number) {
  const [base, rate] = orbits[body];
  const value = (i: number) => base[i]! + rate[i]! * centuries(jd);
  const a = value(0),
    e = value(1),
    inclination = value(2) * rad;
  const peri = value(4) * rad,
    node = value(5) * rad;
  const mean = (value(3) * rad - peri) % (2 * Math.PI);
  let eccentric = mean;
  for (let step = 0; step < 6; step++)
    eccentric -= (eccentric - e * Math.sin(eccentric) - mean) / (1 - e * Math.cos(eccentric));
  return new THREE.Vector3(a * (Math.cos(eccentric) - e), a * Math.sqrt(1 - e * e) * Math.sin(eccentric), 0)
    .applyAxisAngle(Z, peri - node)
    .applyAxisAngle(X, inclination)
    .applyAxisAngle(Z, node)
    .applyAxisAngle(X, 23.43928 * rad);
}

export function planetPositions(jd: number) {
  const earth = heliocentric('EarthMoon', jd);
  return planets.map((name) => {
    const distance = heliocentric(name, jd).distanceTo(earth);
    // One light-time iteration. Earth's position stays at reception time.
    return heliocentric(name, jd - (distance * 499.005) / 86400).sub(earth);
  });
}
