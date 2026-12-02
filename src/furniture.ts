// ============================================================================
// furniture.ts — the chairs and table from chair-table.glb.
//
// Each piece gets a physics body (a box) in cannon, so rockets can blast them
// around. The player can also stand on them: their boxes are added to the
// player's collision list and updated while they move.
// ============================================================================

import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Box } from './collision';

interface Piece {
  mesh: THREE.Object3D;
  body: CANNON.Body;
  offset: THREE.Vector3;      // mesh origin relative to the body's centre
  baseQuat: THREE.Quaternion;
  startPos: CANNON.Vec3;       // where it started (to put it back if it falls off)
  startQuat: CANNON.Quaternion;
  box: Box;                   // collision box for the player (updated in place)
}

export class Furniture {
  readonly pieces: Piece[] = [];
  readonly bodies: CANNON.Body[] = [];
  private readonly q = new THREE.Quaternion();
  private readonly off = new THREE.Vector3();
  private readonly box3 = new THREE.Box3();

  /** Loads the model. `onBoxes` receives the new collision boxes once loaded. */
  load(scene: THREE.Scene, world: CANNON.World, url: string, at: THREE.Vector3, onDone: (boxes: Box[]) => void, onError: (e: unknown) => void): void {
    new GLTFLoader().load(url, (gltf) => {
      const model = gltf.scene;
      // sit the model on the ground at the origin
      const bounds = new THREE.Box3().setFromObject(model);
      const centre = bounds.getCenter(new THREE.Vector3());
      model.position.x -= centre.x;
      model.position.z -= centre.z;
      model.position.y -= bounds.min.y;
      model.position.add(at);                             // stand it where we were told
      model.updateMatrixWorld(true);

      const meshes: THREE.Mesh[] = [];
      model.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh); });

      const size = new THREE.Vector3(), c = new THREE.Vector3();
      for (const mesh of meshes) {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        this.box3.setFromObject(mesh);
        this.box3.getSize(size);
        this.box3.getCenter(c);

        const body = new CANNON.Body({
          mass: /table/i.test(mesh.name) ? 22 : 6.5,
          shape: new CANNON.Box(new CANNON.Vec3(size.x / 2, size.y / 2, size.z / 2)),
          position: new CANNON.Vec3(c.x, c.y, c.z),
          linearDamping: 0.22,
          angularDamping: 0.35,
          allowSleep: true,
          sleepSpeedLimit: 0.2,
          sleepTimeLimit: 0.45,
        });
        body.sleep();
        world.addBody(body);

        const worldPos = mesh.getWorldPosition(new THREE.Vector3());
        scene.attach(mesh);
        this.pieces.push({
          mesh, body,
          offset: worldPos.sub(c),
          baseQuat: mesh.quaternion.clone(),
          startPos: body.position.clone(),
          startQuat: body.quaternion.clone(),
          box: { minX: this.box3.min.x, maxX: this.box3.max.x, minY: this.box3.min.y, maxY: this.box3.max.y, minZ: this.box3.min.z, maxZ: this.box3.max.z },
        });
        this.bodies.push(body);
      }
      onDone(this.pieces.map((p) => p.box));
    }, undefined, onError);
  }

  /** Is any piece still moving (not asleep)? */
  awake(): boolean {
    for (const b of this.bodies) if (b.sleepState !== CANNON.Body.SLEEPING) return true;
    return false;
  }

  /** Put back any piece that fell off into the sky. */
  resetFallen(belowY: number): void {
    for (const p of this.pieces) {
      if (p.body.position.y > belowY) continue;
      p.body.position.copy(p.startPos);
      p.body.quaternion.copy(p.startQuat);
      p.body.velocity.setZero();
      p.body.angularVelocity.setZero();
      p.body.sleep();
      this.place(p);
    }
  }

  /** Copy physics positions to the meshes (and collision boxes) — only for pieces that are moving. */
  sync(): void {
    for (const p of this.pieces) {
      if (p.body.sleepState === CANNON.Body.SLEEPING) continue;
      this.place(p);
    }
  }

  private place(p: Piece): void {
    {
      const b = p.body;
      this.q.set(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
      p.mesh.quaternion.copy(this.q).multiply(p.baseQuat);
      this.off.copy(p.offset).applyQuaternion(this.q);
      p.mesh.position.set(b.position.x + this.off.x, b.position.y + this.off.y, b.position.z + this.off.z);
      this.box3.setFromObject(p.mesh);
      p.box.minX = this.box3.min.x; p.box.maxX = this.box3.max.x;
      p.box.minY = this.box3.min.y; p.box.maxY = this.box3.max.y;
      p.box.minZ = this.box3.min.z; p.box.maxZ = this.box3.max.z;
    }
  }
}
