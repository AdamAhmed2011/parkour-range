// ============================================================================
// cameraRig.ts — the first-person camera: mouse look, head bob, FOV, roll.
//
// We store yaw (left/right) and pitch (up/down) ourselves and rebuild the
// camera's rotation from them every frame. (The old version let the camera
// rotation drift, which is what caused the "tilted camera" bug.) Roll is only
// ever the wall-run lean, set fresh each frame, so it can't build up.
// ============================================================================

import * as THREE from 'three';
import { CAMERA, PLAYER } from './config';
import { Box, containsPoint } from './collision';
import { Player } from './player';

export class CameraRig {
  yaw = 0;
  pitch = 0;
  thirdPerson = false;
  baseFov = CAMERA.fov;
  sensitivity = CAMERA.sensitivity;

  private bob = 0;
  private fovKick = 0;
  private shake = 0;
  private turnLeft = 0;                  // radians of quick-turn still to do
  private readonly euler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly look = new THREE.Vector3();
  private readonly eyePos = new THREE.Vector3();

  constructor(private camera: THREE.PerspectiveCamera) {}

  /** Mouse moved (only called while the pointer is locked). */
  onMouseMove(dx: number, dy: number): void {
    this.yaw -= dx * this.sensitivity;
    this.pitch -= dy * this.sensitivity;
    this.pitch = Math.max(-CAMERA.pitchLimit, Math.min(CAMERA.pitchLimit, this.pitch));
  }

  /** Quick turn: spin 180° almost instantly (X). Pressing again mid-turn is ignored. */
  quickTurn(): void {
    if (this.turnLeft <= 0) this.turnLeft = Math.PI;
  }

  /** Finish any quick turn right now (used by the game before each physics step). */
  stepTurn(dt: number): void {
    if (this.turnLeft <= 0) return;
    const step = Math.min(this.turnLeft, (Math.PI / CAMERA.quickTurnTime) * dt);
    this.yaw += step;
    this.turnLeft -= step;
  }

  get turning(): boolean { return this.turnLeft > 0; }

  /** Turn by an amount in radians (controller right stick). */
  addLook(dYaw: number, dPitch: number): void {
    this.yaw += dYaw;
    this.pitch = Math.max(-CAMERA.pitchLimit, Math.min(CAMERA.pitchLimit, this.pitch + dPitch));
  }

  setLook(yaw: number, pitch = 0): void {
    this.turnLeft = 0;
    this.yaw = yaw;
    this.pitch = pitch;
  }

  /** Weapon kick: nudge the view up and widen the FOV briefly. */
  kick(pitchUp: number, fov: number): void {
    this.pitch = Math.min(CAMERA.pitchLimit, this.pitch + pitchUp);
    this.fovKick = Math.max(this.fovKick, fov);
  }

  addShake(amount: number): void { this.shake = Math.min(0.25, this.shake + amount); }
  addFovKick(amount: number): void { this.fovKick = Math.max(this.fovKick, amount); }

  /** Direction the camera is looking. */
  forward(out: THREE.Vector3): THREE.Vector3 {
    const cp = Math.cos(this.pitch);
    return out.set(-Math.sin(this.yaw) * cp, Math.sin(this.pitch), -Math.cos(this.yaw) * cp);
  }

  /** Eye position (unbobbed) for a given player position. */
  eye(player: Player, pos: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    return out.set(pos.x, pos.y + player.eye - player.landOffset, pos.z);
  }

  /** Place the camera for this frame. `pos` = smoothed player position. */
  update(dt: number, player: Player, pos: THREE.Vector3, boxes: Box[]): void {
    const cam = this.camera;

    // head bob while running on the ground or a wall
    const hs = player.horizontalSpeed();
    const moving = (player.grounded || player.wallActive) && player.hasInput && hs > 0.5;
    const ratio = Math.min(1, hs / PLAYER.sprintSpeed);
    this.bob += dt * (moving ? 9 + ratio * 7 : 1.5);
    const amp = moving ? 0.01 + ratio * 0.02 : 0.003;

    this.eye(player, pos, this.eyePos);
    this.eyePos.y += Math.sin(this.bob) * amp;

    // small positional shake from explosions (never rotation, so no tilt)
    if (this.shake > 0) {
      this.eyePos.x += (Math.random() - 0.5) * this.shake;
      this.eyePos.y += (Math.random() - 0.5) * this.shake;
      this.eyePos.z += (Math.random() - 0.5) * this.shake;
      this.shake = Math.max(0, this.shake - dt * 1.2);
    }

    this.euler.set(this.pitch, this.yaw, player.viewRoll, 'YXZ');
    cam.quaternion.setFromEuler(this.euler);
    cam.position.copy(this.eyePos);

    if (this.thirdPerson) {
      // pull back behind the player, but stop before going into a wall
      this.forward(this.look);
      const start = this.eyePos;
      let dist = CAMERA.thirdPersonDistance;
      for (let d = 0.3; d <= CAMERA.thirdPersonDistance; d += 0.2) {
        const x = start.x - this.look.x * d, y = start.y - this.look.y * d + CAMERA.thirdPersonHeight * (d / CAMERA.thirdPersonDistance), z = start.z - this.look.z * d;
        if (boxes.some((b) => containsPoint(b, x, y, z, 0.15))) { dist = Math.max(0.3, d - 0.25); break; }
      }
      cam.position.set(
        start.x - this.look.x * dist,
        start.y - this.look.y * dist + CAMERA.thirdPersonHeight * (dist / CAMERA.thirdPersonDistance),
        start.z - this.look.z * dist,
      );
    }

    // field of view: wider when fast
    this.fovKick = Math.max(0, this.fovKick - dt * 9);
    const fovTarget = this.baseFov
      + (player.sprinting && player.hasInput ? 8 : 0)
      + (player.sliding ? 7 : 0)
      + (player.wallActive ? 5 : 0)
      + Math.min(10, Math.max(0, hs - PLAYER.sprintSpeed) * 0.8)   // extra speed lines when going really fast
      + this.fovKick;
    if (Math.abs(cam.fov - fovTarget) > 0.02) {
      cam.fov += (fovTarget - cam.fov) * Math.min(1, dt * 12);
      cam.updateProjectionMatrix();
    }
  }
}
