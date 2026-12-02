// ============================================================================
// scenery.ts — big things far away that tell you which world you're in
// (no gameplay, just looks):
//   World 2 Clockwork          — giant brass gears turning slowly in the sky
//   World 3 Gadgets            — wind turbines on floating islands
//   World 4 Demolition Works   — construction cranes, smokestacks and girders
// Also a "sea of clouds" far below every level, so the levels float above
// something instead of nothing.
//
// Each world's props are merged into a few meshes (a handful of draw calls).
// ============================================================================

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const rand = (seed: number): (() => number) => {
  let a = seed;
  return () => { a = (a * 16807) % 2147483647; return a / 2147483647; };
};

/** A gear: a disc with teeth round the edge and a hole-looking hub (flat, faces +z). */
function gearGeometry(r: number, teeth: number, depth: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const disc = new THREE.CylinderGeometry(r, r, depth, 40);
  disc.rotateX(Math.PI / 2);
  parts.push(disc);
  for (let i = 0; i < teeth; i++) {
    const a = (i / teeth) * Math.PI * 2;
    const t = new THREE.BoxGeometry(r * 0.22, r * 0.2, depth);
    t.translate(0, r + r * 0.08, 0);
    t.rotateZ(a);
    parts.push(t);
  }
  for (let k = 0; k < 4; k++) {                      // spokes ring look: 4 raised bars
    const b = new THREE.BoxGeometry(r * 1.6, r * 0.12, depth * 1.4);
    b.rotateZ((k / 4) * Math.PI);
    parts.push(b);
  }
  const hub = new THREE.CylinderGeometry(r * 0.25, r * 0.25, depth * 1.8, 20);
  hub.rotateX(Math.PI / 2);
  parts.push(hub);
  return mergeGeometries(parts.map((g) => g.toNonIndexed()))!;
}

interface Spinner { mesh: THREE.Object3D; axis: THREE.Vector3; speed: number }

/** A 256 x 256 tiling cloud texture (smooth noise in 5 layers), worked out once in code. */
let noiseTex: THREE.DataTexture | null = null;
/** The shared cloud-noise texture (also used for the lava indoors). */
export function sharedNoise(): THREE.DataTexture { return (noiseTex ??= cloudNoise()); }

function cloudNoise(): THREE.DataTexture {
  const N = 256, data = new Uint8Array(N * N * 4);
  const r = rand(5);
  const octaves = [8, 16, 32, 64, 128].map((cells) => ({ cells, v: Float32Array.from({ length: cells * cells }, () => r()) }));
  const smooth = (t: number): number => t * t * (3 - 2 * t);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let v = 0, amp = 0.5, total = 0;
    for (const o of octaves) {
      const fx = (x / N) * o.cells, fy = (y / N) * o.cells;
      const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = smooth(fx - x0), ty = smooth(fy - y0);
      const at = (i: number, j: number): number => o.v[((j % o.cells) * o.cells) + (i % o.cells)];   // wraps: the texture tiles
      const a = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * tx;
      const b = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * tx;
      v += (a + (b - a) * ty) * amp; total += amp; amp *= 0.5;
    }
    const k = (y * N + x) * 4;
    data[k] = data[k + 1] = data[k + 2] = Math.round((v / total) * 255); data[k + 3] = 255;
  }
  const t = new THREE.DataTexture(data, N, N);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

export class Scenery {
  private group = new THREE.Group();
  private spinners: Spinner[] = [];
  private world = -1;
  /** extra distance for big levels */
  private far = 0;
  private smoke: { points: THREE.Points; base: Float32Array; seeds: Float32Array } | null = null;
  // the cloud sea
  private sea: THREE.Mesh;
  private seaUniforms = {
    time: { value: 0 }, colA: { value: new THREE.Color() }, colB: { value: new THREE.Color() }, noiseMap: { value: sharedNoise() },
    fogColor: { value: new THREE.Color() }, centre: { value: new THREE.Vector2() },
  };
  private t = 0;

  constructor(scene: THREE.Scene) {
    scene.add(this.group);
    // a big soft cloud layer far below (follows the camera so it never ends)
    this.sea = new THREE.Mesh(new THREE.PlaneGeometry(1400, 1400, 1, 1), new THREE.ShaderMaterial({
      uniforms: this.seaUniforms, transparent: true, depthWrite: false, fog: false,
      vertexShader: /* glsl */`
        varying vec2 vXZ; varying float vDist;
        void main() {
          vec4 w = modelMatrix * vec4(position, 1.0);
          vXZ = w.xz;
          vec4 mv = viewMatrix * w;
          vDist = length(mv.xyz);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */`
        uniform float time; uniform vec3 colA; uniform vec3 colB; uniform vec3 fogColor; uniform vec2 centre;
        uniform sampler2D noiseMap;
        varying vec2 vXZ; varying float vDist;
        void main() {
          // two layers of a ready-made cloud texture drifting at different speeds
          // (reading a texture is far cheaper than working the noise out for every pixel)
          float n = texture2D(noiseMap, vXZ * 0.0035 + vec2(time * 0.0012, time * 0.0005)).r * 0.65
                  + texture2D(noiseMap, vXZ * 0.0097 - vec2(time * 0.002, time * -0.0009)).r * 0.45 - 0.05;
          vec3 c = mix(colB, colA, smoothstep(0.35, 0.8, n));
          float edge = 1.0 - smoothstep(380.0, 690.0, length(vXZ - centre));
          c = mix(fogColor, c, 0.55 + 0.45 * smoothstep(0.0, 300.0, 600.0 - vDist));
          gl_FragColor = vec4(c, edge * (0.55 + 0.45 * smoothstep(0.3, 0.7, n)));
          #include <colorspace_fragment>
        }`,
    }));
    this.sea.rotation.x = -Math.PI / 2;
    this.sea.position.y = -55;
    this.sea.renderOrder = -5;
    this.sea.frustumCulled = false;
    scene.add(this.sea);
  }

  /** Potato mode: no far-away props or cloud sea. */
  setVisible(on: boolean): void { this.group.visible = on; this.sea.visible = on; }

  /** Colours for the cloud sea, from the level's sky. */
  setSky(horizon: number, bottom: number, cloud: number): void {
    this.seaUniforms.colA.value.setHex(cloud).lerp(new THREE.Color(horizon), 0.35);
    this.seaUniforms.colB.value.setHex(bottom).lerp(new THREE.Color(horizon), 0.3);
    this.seaUniforms.fogColor.value.setHex(horizon);
  }

  /** Show world `w`'s props (0 = World 1, which has none of its own). centre = middle of the level. */
  setWorld(w: number, centre: THREE.Vector3, radius: number): void {
    this.group.position.set(centre.x, 0, centre.z);
    const far = Math.max(0, radius - 40);                  // always well outside the level
    if (w === this.world && far === this.far) return;
    this.far = far;
    this.world = w;
    this.clear();
    if (w === 1) this.buildGears();
    else if (w === 2) this.buildTurbines();
    else if (w === 3) this.buildWorks();
  }

  private clear(): void {
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      const mat = m.material as THREE.MeshBasicMaterial | undefined;
      mat?.map?.dispose();
      mat?.dispose();
    });
    this.group.clear();
    this.spinners = [];
    this.smoke = null;
  }

  private add(geo: THREE.BufferGeometry, mat: THREE.Material, at?: THREE.Vector3): THREE.Mesh {
    const m = new THREE.Mesh(geo, mat);
    if (at) m.position.copy(at);
    this.group.add(m);
    return m;
  }

  private buildGears(): void {
    const r = rand(11);
    const brass = new THREE.MeshLambertMaterial({ color: 0xb08a48, emissive: 0x3a2a10, emissiveIntensity: 0.4 });
    const dark = new THREE.MeshLambertMaterial({ color: 0x4a3a28 });
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2 + r() * 0.4, d = this.far + 150 + r() * 90;
      const size = 8 + r() * 16;
      const gear = this.add(gearGeometry(size, 14 + Math.floor(r() * 10), 2.5), i % 3 ? brass : dark,
        new THREE.Vector3(Math.cos(a) * d, -10 + r() * 60, Math.sin(a) * d));
      gear.lookAt(0, gear.position.y, 0);                    // face the level
      gear.rotateY((r() - 0.5) * 0.8);
      this.spinners.push({ mesh: gear, axis: new THREE.Vector3(0, 0, 1), speed: (r() < 0.5 ? -1 : 1) * (0.05 + r() * 0.12) * (14 / size) });
    }
  }

  private buildTurbines(): void {
    const r = rand(23);
    const white = new THREE.MeshLambertMaterial({ color: 0xe8eef4 });
    const rock = new THREE.MeshLambertMaterial({ color: 0x6b5d52, flatShading: true });
    const grass = new THREE.MeshLambertMaterial({ color: 0x5fae5a, flatShading: true });
    const light = new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 0.4, 0.4) });
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2 + r() * 0.5, d = this.far + 120 + r() * 80;
      const base = new THREE.Vector3(Math.cos(a) * d, -20 + r() * 30, Math.sin(a) * d);
      const isl = new THREE.ConeGeometry(12, 18, 7); isl.rotateX(Math.PI); isl.translate(0, -9, 0);
      this.add(isl, rock, base);
      const top = new THREE.CylinderGeometry(12.4, 11.8, 1, 7); top.translate(0, 0.5, 0);
      this.add(top, grass, base);
      const h = 26 + r() * 14;
      const tower = new THREE.CylinderGeometry(0.6, 1.1, h, 10); tower.translate(0, h / 2, 0);
      this.add(tower, white, base);
      this.add(new THREE.SphereGeometry(0.35, 8, 6), light, base.clone().add(new THREE.Vector3(0, h + 1.2, 0)));
      // the rotor: three blades and a hub, facing the level
      const rotor = new THREE.Group();
      const parts: THREE.BufferGeometry[] = [new THREE.SphereGeometry(1.1, 12, 8)];
      for (let k = 0; k < 3; k++) {
        const b = new THREE.BoxGeometry(0.9, h * 0.55, 0.25); b.translate(0, h * 0.28, 0); b.rotateZ((k / 3) * Math.PI * 2);
        parts.push(b);
      }
      rotor.add(new THREE.Mesh(mergeGeometries(parts.map((g) => g.toNonIndexed()))!, white));
      rotor.position.copy(base).add(new THREE.Vector3(0, h, 0));
      rotor.lookAt(0, rotor.position.y, 0);
      this.group.add(rotor);
      this.spinners.push({ mesh: rotor, axis: new THREE.Vector3(0, 0, 1), speed: 0.6 + r() * 0.5 });
    }
  }

  private buildWorks(): void {
    const r = rand(37);
    const yellow = new THREE.MeshLambertMaterial({ color: 0xe0a020 });
    const steel = new THREE.MeshLambertMaterial({ color: 0x5a5e66 });
    const brick = new THREE.MeshLambertMaterial({ color: 0x7a4030 });
    const glow = new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 1.2, 0.3) });
    const lattice = (h: number): THREE.BufferGeometry => {      // a crane mast: 4 legs + cross bars
      const parts: THREE.BufferGeometry[] = [];
      for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { const g = new THREE.BoxGeometry(0.3, h, 0.3); g.translate(x, h / 2, z); parts.push(g); }
      for (let y = 2; y < h; y += 3) for (const rot of [0, Math.PI / 2]) {
        const g = new THREE.BoxGeometry(2.3, 0.2, 0.2); g.rotateZ(0.6); g.translate(0, y, 1); g.rotateY(rot); parts.push(g);
      }
      return mergeGeometries(parts.map((g) => g.toNonIndexed()))!;
    };
    const smokeSpots: THREE.Vector3[] = [];
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + r() * 0.5, d = this.far + 115 + r() * 80;
      const base = new THREE.Vector3(Math.cos(a) * d, -35 + r() * 20, Math.sin(a) * d);
      const pad = new THREE.BoxGeometry(22, 4, 22); pad.translate(0, -2, 0);
      this.add(pad, steel, base);
      if (i % 2 === 0) {
        const h = 45 + r() * 20;
        this.add(lattice(h), yellow, base);
        const jib = new THREE.Group();
        const arm = new THREE.BoxGeometry(40, 1.4, 1.4); arm.translate(12, 0, 0);
        jib.add(new THREE.Mesh(arm, yellow));
        const cw = new THREE.BoxGeometry(5, 3, 3); cw.translate(-8, -1, 0);
        jib.add(new THREE.Mesh(cw, steel));
        const hook = new THREE.BoxGeometry(0.15, 14, 0.15); hook.translate(28, -7, 0);
        jib.add(new THREE.Mesh(hook, steel));
        jib.add(new THREE.Mesh(new THREE.SphereGeometry(0.5, 8, 6), glow).translateY(1.2));
        jib.position.copy(base).add(new THREE.Vector3(0, h, 0));
        this.group.add(jib);
        this.spinners.push({ mesh: jib, axis: new THREE.Vector3(0, 1, 0), speed: (r() < 0.5 ? -1 : 1) * (0.03 + r() * 0.04) });
      } else {
        const h = 35 + r() * 15;
        const stack = new THREE.CylinderGeometry(2.2, 3, h, 14); stack.translate(0, h / 2, 0);
        this.add(stack, brick, base);
        const band = new THREE.CylinderGeometry(2.35, 2.35, 1, 14); band.translate(0, h - 3, 0);
        this.add(band, glow, base);
        smokeSpots.push(base.clone().add(new THREE.Vector3(0, h, 0)));
      }
    }
    // smoke rising from the stacks
    const N = 60 * smokeSpots.length;
    const pos = new Float32Array(N * 3), base = new Float32Array(N * 3), seeds = new Float32Array(N);
    for (let i = 0; i < N; i++) { const s = smokeSpots[i % smokeSpots.length]; base.set([s.x, s.y, s.z], i * 3); seeds[i] = r(); }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const puff = document.createElement('canvas');
    puff.width = puff.height = 64;
    const g = puff.getContext('2d')!;
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, 'rgba(255,255,255,0.9)'); grad.addColorStop(0.5, 'rgba(255,255,255,0.35)'); grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
    const map = new THREE.CanvasTexture(puff);
    const points = new THREE.Points(geo, new THREE.PointsMaterial({ color: 0x6a6058, size: 14, map, transparent: true, opacity: 0.5, depthWrite: false }));
    points.frustumCulled = false;
    this.group.add(points);
    this.smoke = { points, base, seeds };
  }

  /** Animate (every frame). camera = to keep the cloud sea under you. */
  update(dt: number, camera: THREE.Camera): void {
    this.t += dt;
    this.seaUniforms.time.value = this.t;
    this.sea.position.x = camera.position.x;
    this.sea.position.z = camera.position.z;
    this.seaUniforms.centre.value.set(camera.position.x, camera.position.z);
    for (const s of this.spinners) s.mesh.rotateOnAxis(s.axis, s.speed * dt);
    if (this.smoke) {
      const p = this.smoke.points.geometry.attributes.position as THREE.BufferAttribute;
      const { base, seeds } = this.smoke;
      for (let i = 0; i < seeds.length; i++) {
        const k = (seeds[i] + this.t * 0.06) % 1;                  // 0..1 up the plume
        p.setXYZ(i, base[i * 3] + Math.sin(seeds[i] * 50) * k * 8 + k * 14, base[i * 3 + 1] + k * 40, base[i * 3 + 2] + Math.cos(seeds[i] * 50) * k * 8);
      }
      p.needsUpdate = true;
    }
  }
}
