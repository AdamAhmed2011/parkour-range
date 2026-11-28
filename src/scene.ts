// ============================================================================
// scene.ts — renderer, camera, lights and physics world.
// (There is no ground: the levels float in the sky. The sky, clouds, islands,
//  birds etc. are in atmosphere.ts.)
// ============================================================================

import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { CAMERA } from './config';
import { PLATFORM } from './platform';

export interface World3D {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  sun: THREE.DirectionalLight;
  /** Direction the sunlight comes FROM (set by the atmosphere's time of day). */
  sunDir: THREE.Vector3;
  fill: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  physics: CANNON.World;
}

export function createWorld(container: HTMLElement): World3D {
  // phones: lower resolution and smaller shadows so it stays smooth
  const renderer = new THREE.WebGLRenderer({ antialias: !PLATFORM.mobile, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, PLATFORM.mobile ? 1.25 : 1.5));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x6ea8de);
  scene.fog = new THREE.Fog(0x6ea8de, 70, 230);

  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.5;
  pmrem.dispose();

  const camera = new THREE.PerspectiveCamera(CAMERA.fov, window.innerWidth / window.innerHeight, 0.02, 600);
  scene.add(camera);

  // sun: its shadow box follows the player (see followShadow), so it can stay small and sharp
  const sun = new THREE.DirectionalLight(0xfff2e0, 2.5);
  sun.castShadow = true;
  sun.shadow.mapSize.setScalar(PLATFORM.mobile ? 1024 : 2048);
  sun.shadow.radius = 3;
  sun.shadow.bias = -0.0005;
  const sc = sun.shadow.camera;
  sc.left = -32; sc.right = 32; sc.top = 32; sc.bottom = -32; sc.near = 1; sc.far = 140;
  sc.updateProjectionMatrix();
  scene.add(sun, sun.target);

  const fill = new THREE.DirectionalLight(0x9fc4ff, 0.5);
  fill.position.set(-10, 8, 10);
  scene.add(fill);
  const hemi = new THREE.HemisphereLight(0xdfe9ff, 0x1a1f28, 0.55);
  scene.add(hemi);

  const physics = new CANNON.World({ gravity: new CANNON.Vec3(0, -9.82, 0) });
  physics.broadphase = new CANNON.SAPBroadphase(physics);
  physics.allowSleep = true;
  (physics.solver as CANNON.GSSolver).iterations = 10;
  physics.defaultContactMaterial.friction = 0.6;
  physics.defaultContactMaterial.restitution = 0.03;

  addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  return { renderer, scene, camera, sun, sunDir: new THREE.Vector3(0.45, 0.75, 0.45).normalize(), fill, hemi, physics };
}

/** Keep the sun's shadow centred on the player (snapped to texels so shadows don't shimmer). */
export function followShadow(w: World3D, x: number, z: number): void {
  const snap = 64 / 2048;
  const sx = Math.round(x / snap) * snap, sz = Math.round(z / snap) * snap;
  w.sun.target.position.set(sx, 0, sz);
  w.sun.position.set(sx + w.sunDir.x * 60, w.sunDir.y * 60, sz + w.sunDir.z * 60);
}
