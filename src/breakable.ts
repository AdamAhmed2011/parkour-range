// ============================================================================
// breakable.ts — cracked brick walls that a bazooka blast smashes.
//
// Each wall is a box the player bumps into (and the rockets hit). When an
// explosion goes off close enough, the wall disappears and bursts into
// chunks of debris. Restarting the level builds the walls back up.
// ============================================================================

import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { Box } from './collision';

export interface BreakableWall {
  mesh: THREE.Mesh;
  box: Box;
  body: CANNON.Body;
  broken: boolean;
}

interface Chunk { mesh: THREE.Mesh; vel: THREE.Vector3; spin: THREE.Vector3; life: number; }

const CHUNKS_PER_WALL = 18;

let brickTexture: THREE.CanvasTexture | null = null;
/** A brick pattern with cracks, drawn once on a canvas. */
export function brickMaterial(): THREE.MeshStandardMaterial {
  if (!brickTexture) {
    const S = 256, c = document.createElement('canvas');
    c.width = c.height = S;
    const g = c.getContext('2d')!;
    g.fillStyle = '#5a3a2c'; g.fillRect(0, 0, S, S);
    const bh = 32, bw = 64;
    for (let row = 0; row < S / bh; row++) {
      for (let col = -1; col < S / bw + 1; col++) {
        const x = col * bw + (row % 2 ? bw / 2 : 0), y = row * bh;
        const shade = 150 + ((row * 7 + col * 13) % 5) * 12;
        g.fillStyle = `rgb(${shade}, ${Math.round(shade * 0.55)}, ${Math.round(shade * 0.38)})`;
        g.fillRect(x + 3, y + 3, bw - 6, bh - 6);
      }
    }
    // cracks: they glow a little so you can tell this wall is breakable
    g.strokeStyle = '#ffb35a'; g.lineWidth = 3;
    for (const [x0, y0] of [[40, 20], [170, 60], [90, 150], [200, 200]]) {
      g.beginPath(); g.moveTo(x0, y0);
      let x = x0, y = y0;
      for (let k = 0; k < 5; k++) { x += (k % 2 ? 14 : -10) + 6; y += 18; g.lineTo(x, y); }
      g.stroke();
    }
    brickTexture = new THREE.CanvasTexture(c);
    brickTexture.colorSpace = THREE.SRGBColorSpace;
    brickTexture.wrapS = brickTexture.wrapT = THREE.RepeatWrapping;
  }
  return new THREE.MeshStandardMaterial({ map: brickTexture, roughness: 0.9, emissive: 0x3a1a08, emissiveIntensity: 0.35 });
}

export class Breakables {
  private readonly chunks: Chunk[] = [];
  private readonly chunkGeo = new THREE.BoxGeometry(0.45, 0.32, 0.3);
  private readonly chunkMat = new THREE.MeshStandardMaterial({ color: 0xa8623f, roughness: 0.9 });
  private next = 0;

  /** Called when a wall breaks (to rebuild the player's collision list). */
  onChange: () => void = () => {};

  constructor(private scene: THREE.Scene, private world: CANNON.World, readonly walls: BreakableWall[]) {
    for (let i = 0; i < walls.length * CHUNKS_PER_WALL; i++) {
      const mesh = new THREE.Mesh(this.chunkGeo, this.chunkMat);
      mesh.visible = false;
      mesh.castShadow = true;
      scene.add(mesh);
      this.chunks.push({ mesh, vel: new THREE.Vector3(), spin: new THREE.Vector3(), life: 0 });
    }
  }

  /** Boxes of the walls that are already broken (left out of the collision list). */
  brokenBoxes(): Set<Box> { return new Set(this.walls.filter((w) => w.broken).map((w) => w.box)); }

  /** An explosion at `point` with radius `r`: smash every wall close enough. */
  blast(point: THREE.Vector3, r: number): boolean {
    let any = false;
    for (const w of this.walls) {
      if (w.broken) continue;
      const b = w.box;
      // distance from the blast to the nearest point of the wall
      const dx = Math.max(b.minX - point.x, 0, point.x - b.maxX);
      const dy = Math.max(b.minY - point.y, 0, point.y - b.maxY);
      const dz = Math.max(b.minZ - point.z, 0, point.z - b.maxZ);
      if (Math.hypot(dx, dy, dz) > r * 0.6) continue;
      this.smash(w, point);
      any = true;
    }
    if (any) this.onChange();
    return any;
  }

  private smash(w: BreakableWall, from: THREE.Vector3): void {
    w.broken = true;
    w.mesh.visible = false;
    if (w.body.world) this.world.removeBody(w.body);
    const b = w.box;
    for (let i = 0; i < CHUNKS_PER_WALL; i++) {
      const c = this.chunks[this.next];
      this.next = (this.next + 1) % this.chunks.length;
      c.mesh.position.set(b.minX + Math.random() * (b.maxX - b.minX), b.minY + Math.random() * (b.maxY - b.minY), b.minZ + Math.random() * (b.maxZ - b.minZ));
      c.vel.copy(c.mesh.position).sub(from).setY(0).normalize().multiplyScalar(4 + Math.random() * 6);
      c.vel.y = 2 + Math.random() * 6;
      c.spin.set(Math.random() * 8, Math.random() * 8, Math.random() * 8);
      c.life = 2.2;
      c.mesh.scale.setScalar(0.6 + Math.random() * 0.8);
      c.mesh.visible = true;
    }
  }

  /** Self-test: these walls are already broken (no debris). */
  breakQuiet(walls: BreakableWall[]): void {
    for (const w of walls) {
      if (w.broken) continue;
      w.broken = true; w.mesh.visible = false;
      if (w.body.world) this.world.removeBody(w.body);
    }
    this.onChange();
  }

  /** Rebuild every wall (level restart). */
  restoreAll(): void {
    let any = false;
    for (const w of this.walls) {
      if (!w.broken) continue;
      w.broken = false;
      w.mesh.visible = true;
      if (!w.body.world) this.world.addBody(w.body);
      any = true;
    }
    if (any) this.onChange();
  }

  /** Animate the flying debris (visual only). */
  update(dt: number): void {
    for (const c of this.chunks) {
      if (c.life <= 0) continue;
      c.life -= dt;
      c.vel.y -= 20 * dt;
      c.mesh.position.addScaledVector(c.vel, dt);
      c.mesh.rotation.x += c.spin.x * dt; c.mesh.rotation.y += c.spin.y * dt; c.mesh.rotation.z += c.spin.z * dt;
      if (c.life < 0.5) c.mesh.scale.multiplyScalar(Math.max(0, 1 - dt * 4));
      if (c.life <= 0) c.mesh.visible = false;
    }
  }

  dispose(): void {
    for (const c of this.chunks) this.scene.remove(c.mesh);
    this.chunkGeo.dispose();
    this.chunkMat.dispose();
  }
}
