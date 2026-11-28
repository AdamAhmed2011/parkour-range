// ============================================================================
// avatar.ts — the player's body: a capsule torso with two swinging legs.
//
// It is animated in code ("procedural animation"): legs swing with the
// running speed, tuck when jumping, go forward when sliding, the body leans
// and squashes on landing. In first person the camera sits inside the torso
// (whose inside faces are invisible), so you see your legs and hips when you
// look down, plus your shadow. Press H for third person.
// ============================================================================

import * as THREE from 'three';
import { PLAYER } from './config';
import { Player } from './player';

const AVATAR_H = 1.78;
const HIP_Y = 0.86;
const TORSO_R = 0.29;
const TORSO_BOTTOM = 0.74;
const LEG_R = 0.095;

const approach = (cur: number, target: number, rate: number, dt: number): number =>
  cur + (target - cur) * Math.min(1, dt * rate);

export class Avatar {
  readonly root = new THREE.Group();      // at the feet, turned to the view, scaled for crouch
  private readonly rig = new THREE.Group(); // lean / squash / bounce (pivot at the feet)
  private readonly legL: THREE.Group;
  private readonly legR: THREE.Group;
  private readonly visor: THREE.Mesh;
  private readonly hips: THREE.Mesh;

  private stride = 0;
  private yaw = 0;
  private legLAngle = 0;
  private legRAngle = 0;
  private lean = 0;
  private roll = 0;
  private bounce = 0;

  constructor(scene: THREE.Scene) {
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0xff8a3d, roughness: 0.55, metalness: 0.05 });
    const legMat = new THREE.MeshStandardMaterial({ color: 0x2a3140, roughness: 0.7, metalness: 0.05 });

    this.root.rotation.order = 'YXZ';
    this.rig.rotation.order = 'YXZ';
    this.root.add(this.rig);

    const torso = new THREE.Mesh(
      new THREE.CapsuleGeometry(TORSO_R, AVATAR_H - TORSO_BOTTOM - TORSO_R * 2, 6, 16), bodyMat);
    torso.position.y = (AVATAR_H + TORSO_BOTTOM) / 2;
    torso.castShadow = true;
    this.rig.add(torso);

    const legGeo = new THREE.CapsuleGeometry(LEG_R, HIP_Y - LEG_R * 2, 4, 10);
    const makeLeg = (x: number): THREE.Group => {
      const pivot = new THREE.Group();                    // rotates at the hip
      pivot.position.set(x, HIP_Y, 0);
      const leg = new THREE.Mesh(legGeo, legMat);
      leg.position.y = -HIP_Y / 2;
      leg.castShadow = true;
      pivot.add(leg);
      this.rig.add(pivot);
      return pivot;
    };
    this.legL = makeLeg(-0.13);
    this.legR = makeLeg(0.13);

    // visor: shows which way you face (third person only)
    this.visor = new THREE.Mesh(
      new THREE.BoxGeometry(0.34, 0.12, 0.12),
      new THREE.MeshStandardMaterial({ color: 0x1b2230, roughness: 0.25, metalness: 0.6, emissive: 0x6fd3ff, emissiveIntensity: 0.35 }));
    this.visor.position.set(0, 1.55, -0.25);
    this.rig.add(this.visor);

    // first-person hip piece: below the eye, slightly behind it, never clips the camera
    this.hips = new THREE.Mesh(new THREE.CapsuleGeometry(0.25, 0.2, 6, 12), bodyMat);
    this.hips.position.set(0, 0.9, 0.1);
    this.rig.add(this.hips);

    scene.add(this.root);
  }

  /** `pos` = smoothed player position, `viewYaw` = camera yaw. */
  update(dt: number, p: Player, pos: THREE.Vector3, viewYaw: number, thirdPerson: boolean): void {
    const hs = p.horizontalSpeed();
    const ratio = Math.min(1, hs / PLAYER.sprintSpeed);

    // turn toward the view direction (shortest way round)
    let dy = viewYaw - this.yaw;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    this.yaw += dy * Math.min(1, dt * 25);

    // leg pose for the current state
    let tl = 0, tr = 0, rate = 14;
    if (p.sliding) {
      tl = 1.35; tr = 1.1;                                // feet first
    } else if (p.wallActive) {
      this.stride += dt * PLAYER.sprintSpeed * 2.4;       // quick steps on the wall
      const sw = Math.sin(this.stride) * 0.85;
      tl = sw; tr = -sw; rate = 30;
    } else if (!p.grounded) {
      tl = 0.65; tr = -0.3; rate = 10;                    // tucked jump pose
    } else if (hs > 0.3) {
      this.stride += dt * hs * 2.2;                       // about one step per 1.4 m
      const sw = Math.sin(this.stride) * (0.25 + 0.5 * ratio);
      tl = sw; tr = -sw; rate = 30;
    }
    this.legLAngle = approach(this.legLAngle, tl, rate, dt);
    this.legRAngle = approach(this.legRAngle, tr, rate, dt);
    this.legL.rotation.x = this.legLAngle;
    this.legR.rotation.x = this.legRAngle;

    // body motion: only tilt in third person (in first person a tilted torso would swing into view)
    const tilt = thirdPerson ? 1 : 0;
    const leanTarget = p.sliding ? 0.35 : (p.grounded && hs > 0.3 ? -0.14 * ratio : 0);
    this.lean = approach(this.lean, leanTarget * tilt, 10, dt);
    this.roll = approach(this.roll, p.viewRoll * 1.6 * tilt, 14, dt);
    const bounceTarget = p.grounded && hs > 0.3 && !p.sliding ? Math.abs(Math.sin(this.stride)) * 0.05 * ratio : 0;
    this.bounce = approach(this.bounce, bounceTarget, 30, dt);

    // tall enough that the eye is always inside the torso
    const bodyH = Math.max(p.height, p.eye + 0.12);
    this.root.position.copy(pos);
    this.root.scale.set(1, bodyH / AVATAR_H, 1);
    this.root.rotation.set(0, this.yaw, 0);
    this.rig.rotation.set(this.lean, 0, this.roll);
    this.rig.position.y = this.bounce * tilt;

    // squash on landing, stretch while rising
    const squash = Math.min(1, p.landOffset / 0.18);
    const stretch = !p.grounded && !p.wallActive && p.vel.y > 2 ? 0.05 : 0;
    this.rig.scale.set(1 + 0.1 * squash - stretch * 0.5, 1 - 0.13 * squash + stretch, 1 + 0.1 * squash - stretch * 0.5);

    this.visor.visible = thirdPerson;
    this.hips.visible = !thirdPerson;
  }

  /** In orbit view show the full body with its visor. */
  showFull(): void {
    this.visor.visible = true;
    this.hips.visible = false;
  }
}
