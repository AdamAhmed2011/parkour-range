// ============================================================================
// landing.ts — the ring that shows where you'll land while you're in the air.
//
// Each frame it fast-forwards your current jump (same gravity as player.ts,
// assuming you don't steer) until it meets a surface. Green ring = you'll land
// on a course platform, white = something else (furniture, a wall top).
// No ring at all = nothing below you!
// ============================================================================

import * as THREE from 'three';
import { PLAYER, WALL } from './config';
import { Box, overlapsXZ } from './collision';
import { Platform } from './level';
import { Player } from './player';

const STEP = 1 / 60;
const MAX_TIME = 4;

export class LandingMarker {
  private readonly ring: THREE.Mesh;
  private readonly mat: THREE.MeshBasicMaterial;

  constructor(scene: THREE.Scene) {
    this.mat = new THREE.MeshBasicMaterial({ color: 0x5ef0b8, transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide });
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.32, 0.46, 32), this.mat);
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.renderOrder = 2;
    this.ring.visible = false;
    scene.add(this.ring);
  }

  hide(): void { this.ring.visible = false; }

  update(player: Player, pos: THREE.Vector3, boxes: Box[], platforms: Platform[]): void {
    if (player.grounded || player.wallActive) { this.ring.visible = false; return; }

    let x = pos.x, y = pos.y, z = pos.z;
    let vx = player.vel.x, vy = player.vel.y, vz = player.vel.z;
    let hitY = -1, hitBox: Box | null = null;
    for (let t = 0; t < MAX_TIME && hitY < 0; t += STEP) {
      vy = Math.max(vy - (vy > 0 ? PLAYER.gravityUp : PLAYER.gravityDown) * STEP, -PLAYER.maxFallSpeed);
      const nx = x + vx * STEP, ny = y + vy * STEP, nz = z + vz * STEP;
      if (vy <= 0) {
        for (const b of boxes) {
          // landing on a top surface (skip thin walls: you can't stand on those)
          if (y >= b.maxY - 0.002 && ny <= b.maxY && overlapsXZ(b, nx, nz, PLAYER.radius) &&
              !(b.maxY - b.minY > WALL.minWallHeight && Math.min(b.maxX - b.minX, b.maxZ - b.minZ) < 0.5)) {
            if (b.maxY > hitY) { hitY = b.maxY; hitBox = b; }
          }
        }
      }
      x = nx; y = ny; z = nz;
      if (y < -60) break;                                 // nothing below: no ring
    }
    if (hitY < 0) { this.ring.visible = false; return; }

    const onPlatform = hitBox !== null && platforms.some((p) =>
      Math.abs(p.top - hitY) < 0.01 && x > p.minX - PLAYER.radius && x < p.maxX + PLAYER.radius && z > p.minZ - PLAYER.radius && z < p.maxZ + PLAYER.radius);
    this.mat.color.setHex(onPlatform ? 0x5ef0b8 : 0xf2f5fa);
    this.ring.position.set(x, hitY + 0.03, z);
    this.ring.visible = true;
  }

  /** Where the ring is (for the self-test). */
  get position(): THREE.Vector3 | null { return this.ring.visible ? this.ring.position : null; }
}
