/** Descent choreography (ART_DIRECTION §11): one continuous camera, altitude eased on a
 * log scale, never rising first. Positions are expressed as a geodetic point (lat, lon), an altitude above the
 * surface in km, a pitch (0 = looking straight down at the ground point) and a bearing. */
import * as THREE from 'three';
import { KM_TO_UNIT } from './globe';

export interface CameraPose {
  lat: number;
  lon: number;
  altKm: number;
  pitchDeg: number;
  bearingDeg: number;
}

export const R_E = 6378.137;

/** ECEF unit vector of a geodetic point on the sphere (good enough for camera placement). */
function surfacePoint(latDeg: number, lonDeg: number): THREE.Vector3 {
  const lat = (latDeg * Math.PI) / 180;
  const lon = (lonDeg * Math.PI) / 180;
  return new THREE.Vector3(Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat));
}

/** The camera frame of a pose in ECEF km: eye position, the ground point it looks at, and the local up. Both
 * engines are placed from this one function so the handoff frames agree (ADR-002). */
export function cameraFrame(pose: CameraPose): { eye: THREE.Vector3; target: THREE.Vector3; up: THREE.Vector3 } {
  const up = surfacePoint(pose.lat, pose.lon);
  const target = up.clone().multiplyScalar(R_E);
  // local frame at the ground point: east, north
  const east = new THREE.Vector3(-Math.sin((pose.lon * Math.PI) / 180), Math.cos((pose.lon * Math.PI) / 180), 0);
  const north = new THREE.Vector3().crossVectors(up, east).normalize();
  const pitch = (pose.pitchDeg * Math.PI) / 180;
  const bearing = (pose.bearingDeg * Math.PI) / 180;
  // camera sits behind the ground point along -bearing, tilted by pitch
  const horiz = north
    .clone()
    .multiplyScalar(-Math.cos(bearing))
    .add(east.clone().multiplyScalar(-Math.sin(bearing)));
  const dir = up
    .clone()
    .multiplyScalar(Math.cos(pitch))
    .add(horiz.multiplyScalar(Math.sin(pitch)))
    .normalize();
  return { eye: target.clone().add(dir.multiplyScalar(pose.altKm)), target, up };
}

/** Place a Three.js camera (scene units, Earth radius = 1) at a pose looking at its ground point. */
export function applyPose(camera: THREE.PerspectiveCamera, pose: CameraPose): void {
  const f = cameraFrame(pose);
  camera.position.copy(f.eye).multiplyScalar(KM_TO_UNIT);
  camera.up.copy(f.up);
  camera.lookAt(f.target.multiplyScalar(KM_TO_UNIT));
}
