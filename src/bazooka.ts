// ============================================================================
// bazooka.ts — the rocket launcher: rockets, explosions, smoke, cooldown.
//
// Rockets fly in an arc (they're pulled down by BAZOOKA.rocketGravity), and a
// dotted line shows where a shot would go. When they hit something they explode. The blast
// pushes the player away from it (that's how rocket jumps work: shoot the
// ground under you) and knocks the furniture around.
// ============================================================================

import { Box } from './collision';
import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BAZOOKA } from './config';
import { Player } from './player';
import { Sound } from './audio';

interface Rocket {
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  dir: THREE.Vector3;      // which way it's pointing (along its velocity)
  vel: THREE.Vector3;      // its velocity (m/s): gravity bends it down
  life: number;
  visualOffset: THREE.Vector3;  // starts at the tube's mouth, shrinks to 0 (rocket flies from the eye line)
  smokeTimer: number;
  active: boolean;
}

interface Blast { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; t: number; active: boolean; size: number; }

const MAX_ROCKETS = 6;
const MAX_BLASTS = 4;
const MAX_SMOKE = 160;
const ARC_POINTS = 60;

/**
 * The upward aim angle (radians) that makes a rocket hit a point `dx` metres away horizontally and
 * `dy` metres higher, or null if it's out of reach. (The flatter of the two possible arcs.)
 */
export function aimPitch(dx: number, dy: number, v = BAZOOKA.rocketSpeed, g = BAZOOKA.rocketGravity): number | null {
  if (dx < 1e-6) return dy >= 0 ? Math.PI / 2 : -Math.PI / 2;
  const disc = v ** 4 - g * (g * dx * dx + 2 * dy * v * v);
  if (disc < 0) return null;
  return Math.atan((v * v - Math.sqrt(disc)) / (g * dx));
}

export class Bazooka {
  /** seconds until the next shot is allowed */
  cooldownLeft = 0;
  /** called on every explosion (for camera shake etc.) */
  onExplode: (point: THREE.Vector3) => void = () => {};

  readonly viewModel = new THREE.Group();
  private readonly muzzle = new THREE.Object3D();
  private readonly flash: THREE.Mesh;
  private recoil = 0;
  private flashTime = 0;

  private readonly rockets: Rocket[] = [];
  private readonly blasts: Blast[] = [];
  private readonly blastLight = new THREE.PointLight(0xffa04a, 0, 18, 2);
  private readonly aimMarker: THREE.Mesh;
  private readonly arc: THREE.Points;
  /** show the dotted arc (off in Potato mode) */
  showArc = true;
  private readonly aimMat: THREE.MeshBasicMaterial;

  private readonly smoke: THREE.InstancedMesh;
  private readonly smokeData: { pos: THREE.Vector3; vel: THREE.Vector3; age: number; life: number; size: number }[] = [];
  private smokeNext = 0;
  private readonly tmpM = new THREE.Matrix4();
  private readonly tmpQ = new THREE.Quaternion();
  private readonly tmpS = new THREE.Vector3();

  private readonly ray = new CANNON.RaycastResult();
  private readonly from = new CANNON.Vec3();
  private readonly to = new CANNON.Vec3();
  private readonly tmp = new THREE.Vector3();
  private readonly tmp2 = new THREE.Vector3();
  private readonly blastAt = new THREE.Vector3();   // explode() keeps its own copy of the blast point
  private readonly puffVel = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);

  constructor(scene: THREE.Scene, camera: THREE.Camera, private world: CANNON.World, private sound: Sound) {
    this.buildViewModel();
    camera.add(this.viewModel);

    this.flash = new THREE.Mesh(
      new THREE.SphereGeometry(0.12, 10, 8),
      new THREE.MeshBasicMaterial({ color: 0xffc070, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.flash.position.copy(this.muzzle.position);
    this.flash.scale.set(1, 1, 2.5);
    this.flash.visible = false;
    this.viewModel.add(this.flash);

    // rockets: one merged geometry (body + nose + fins), pooled meshes
    const body = new THREE.CylinderGeometry(0.07, 0.07, 0.42, 10); body.rotateX(Math.PI / 2);
    const nose = new THREE.ConeGeometry(0.07, 0.16, 10); nose.rotateX(-Math.PI / 2); nose.translate(0, 0, -0.29);
    const fins: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 4; i++) {
      const f = new THREE.BoxGeometry(0.012, 0.2, 0.12);
      f.translate(0, 0.08, 0.17);
      f.rotateZ((i * Math.PI) / 2);
      fins.push(f);
    }
    const rocketGeo = mergeGeometries([body.toNonIndexed(), nose.toNonIndexed(), ...fins.map((f) => f.toNonIndexed())])!;
    const rocketMat = new THREE.MeshStandardMaterial({ color: 0x6b7a3a, roughness: 0.5, metalness: 0.4, emissive: 0xff5a10, emissiveIntensity: 0.25 });
    for (let i = 0; i < MAX_ROCKETS; i++) {
      const mesh = new THREE.Mesh(rocketGeo, rocketMat);
      mesh.visible = false;
      mesh.castShadow = true;
      scene.add(mesh);
      this.rockets.push({ mesh, pos: new THREE.Vector3(), dir: new THREE.Vector3(), vel: new THREE.Vector3(), life: 0, visualOffset: new THREE.Vector3(), smokeTimer: 0, active: false });
    }

    // explosions: pooled fireballs + one shared light
    const blastGeo = new THREE.IcosahedronGeometry(1, 2);
    for (let i = 0; i < MAX_BLASTS; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0xffa14a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
      const mesh = new THREE.Mesh(blastGeo, mat);
      mesh.visible = false;
      scene.add(mesh);
      this.blasts.push({ mesh, mat, t: 0, active: false, size: 1 });
    }
    scene.add(this.blastLight);

    // aim marker: where an aimed rocket would hit (orange = close enough to launch you)
    this.aimMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide });
    this.aimMarker = new THREE.Mesh(new THREE.RingGeometry(0.14, 0.22, 24), this.aimMat);
    this.aimMarker.renderOrder = 3;
    this.aimMarker.visible = false;
    scene.add(this.aimMarker);

    // the rocket's path: a dotted arc from the gun to where it would land
    const arcGeo = new THREE.BufferGeometry();
    arcGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(ARC_POINTS * 3), 3));
    this.arc = new THREE.Points(arcGeo, new THREE.PointsMaterial({ color: 0xffffff, size: 3, sizeAttenuation: false, transparent: true, opacity: 0.55, depthWrite: false }));
    this.arc.frustumCulled = false;
    this.arc.visible = false;
    scene.add(this.arc);

    // smoke: ONE instanced mesh for every puff (one draw call)
    this.smoke = new THREE.InstancedMesh(
      new THREE.IcosahedronGeometry(1, 0),
      new THREE.MeshBasicMaterial({ color: 0xc9ced6, transparent: true, opacity: 0.55, depthWrite: false }),
      MAX_SMOKE);
    this.smoke.frustumCulled = false;
    for (let i = 0; i < MAX_SMOKE; i++) {
      this.smokeData.push({ pos: new THREE.Vector3(), vel: new THREE.Vector3(), age: 1, life: 1, size: 0 });
      this.tmpM.makeScale(0, 0, 0);
      this.smoke.setMatrixAt(i, this.tmpM);
    }
    scene.add(this.smoke);
  }

  private buildViewModel(): void {
    const olive = new THREE.MeshStandardMaterial({ color: 0x55622f, roughness: 0.6, metalness: 0.3 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x1d2126, roughness: 0.5, metalness: 0.7 });
    const orange = new THREE.MeshStandardMaterial({ color: 0xd8641e, roughness: 0.5, metalness: 0.3 });
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, rx = 0): void => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.rotation.x = rx;
      this.viewModel.add(m);
    };
    add(new THREE.CylinderGeometry(0.075, 0.075, 0.95, 16, 1, true), olive, 0, 0, -0.1, Math.PI / 2); // tube
    add(new THREE.CylinderGeometry(0.09, 0.09, 0.08, 16), dark, 0, 0, -0.56, Math.PI / 2);            // front ring
    add(new THREE.CylinderGeometry(0.11, 0.08, 0.14, 16, 1, true), dark, 0, 0, 0.41, Math.PI / 2);   // rear flare
    add(new THREE.BoxGeometry(0.05, 0.14, 0.06), dark, 0, -0.12, 0.02);                              // grip
    add(new THREE.BoxGeometry(0.05, 0.12, 0.05), dark, 0, -0.11, -0.25);                             // front grip
    add(new THREE.BoxGeometry(0.04, 0.06, 0.12), dark, 0.0, 0.1, -0.15);                             // sight
    add(new THREE.BoxGeometry(0.02, 0.02, 0.02), orange, 0.0, 0.14, -0.2);                           // sight dot
    this.muzzle.position.set(0, 0, -0.62);
    this.viewModel.add(this.muzzle);
    this.viewModel.scale.setScalar(0.62);
    this.viewModel.position.set(0.3, -0.27, -0.6);
  }

  canFire(): boolean { return this.cooldownLeft <= 0; }

  /**
   * May blasts and the gun's kick launch the player right now? The game only allows rocket
   * jumps from platforms before an orange-edged one, so the bazooka can't skip the other sections.
   */
  rocketJumps: () => boolean = () => true;

  /** Boxes that are not in the physics world but should stop rockets (clockwork platforms). */
  extraTargets: () => Box[] = () => [];
  /** called when you try to rocket jump where it isn't allowed (to tell the player why) */
  onNoRocketJump: () => void = () => {};

  /**
   * Closest hit along from->to: the physics world, or one of the extra boxes.
   * Leaves the answer in this.ray (hitPointWorld, hitNormalWorld).
   */
  private castRay(): boolean {
    this.ray.reset();
    let hit = this.world.raycastClosest(this.from, this.to, { skipBackfaces: true }, this.ray);
    let best = hit ? this.ray.distance : Infinity;
    const f = this.from, t = this.to;
    const d = [t.x - f.x, t.y - f.y, t.z - f.z], o = [f.x, f.y, f.z];
    for (const b of this.extraTargets()) {
      // slab test: where the segment enters the box
      const lo = [b.minX, b.minY, b.minZ], hi = [b.maxX, b.maxY, b.maxZ];
      let tIn = 0, tOut = 1, axis = -1;
      for (let k = 0; k < 3; k++) {
        if (Math.abs(d[k]) < 1e-9) { if (o[k] < lo[k] || o[k] > hi[k]) { tIn = 2; break; } continue; }
        let t0 = (lo[k] - o[k]) / d[k], t1 = (hi[k] - o[k]) / d[k];
        if (t0 > t1) [t0, t1] = [t1, t0];
        if (t0 > tIn) { tIn = t0; axis = k; }
        tOut = Math.min(tOut, t1);
      }
      if (axis < 0 || tIn > tOut) continue;                 // missed, or starting inside it
      const len = Math.hypot(d[0], d[1], d[2]);
      if (tIn * len >= best) continue;
      best = tIn * len; hit = true;
      this.ray.hitPointWorld.set(o[0] + d[0] * tIn, o[1] + d[1] * tIn, o[2] + d[2] * tIn);
      this.ray.hitNormalWorld.set(0, 0, 0);
      (this.ray.hitNormalWorld as unknown as Record<string, number>)['xyz'[axis]] = -Math.sign(d[axis]);
    }
    return hit;
  }

  /**
   * Fly a pretend rocket from `eye` along `dir` (same speed and gravity as a real one) until it
   * hits something. Returns false if it doesn't hit anything within a few seconds; the hit is in
   * this.ray. `onPoint` gets each point along the way (for the dotted arc).
   */
  private flyPath(eye: THREE.Vector3, dir: THREE.Vector3, onPoint?: (x: number, y: number, z: number, i: number) => void): boolean {
    let x = eye.x, y = eye.y, z = eye.z;
    let vx = dir.x * BAZOOKA.rocketSpeed, vy = dir.y * BAZOOKA.rocketSpeed, vz = dir.z * BAZOOKA.rocketSpeed;
    const h = 1 / 20;                                     // (20 steps a second is plenty: the arc is a smooth curve)
    for (let i = 0; i < 60; i++) {
      onPoint?.(x, y, z, i);
      vy -= BAZOOKA.rocketGravity * h;
      this.from.set(x, y, z);
      this.to.set(x + vx * h, y + vy * h, z + vz * h);
      if (this.castRay()) return true;
      x += vx * h; y += vy * h; z += vz * h;
    }
    return false;
  }

  private readonly lastEye = new THREE.Vector3(1e9, 0, 0);
  private readonly lastDir = new THREE.Vector3();
  private lastAimFrames = 0;
  private lastAimAt = 0;

  /** Show where an aimed rocket from `eye` along `dir` would explode (and its path). */
  updateAim(eye: THREE.Vector3, dir: THREE.Vector3, player: Player, show: boolean): void {
    if (!show) { this.aimMarker.visible = false; this.arc.visible = false; this.lastEye.x = 1e9; return; }
    // standing still and not turning: the answer hasn't changed (checked again every 10 frames,
    // in case something moved into the way)
    if (this.lastEye.distanceToSquared(eye) < 1e-6 && this.lastDir.distanceToSquared(dir) < 1e-8 && ++this.lastAimFrames < 10) return;
    // and never more than 60 times a second (with an unlocked frame rate the screen can't show more anyway)
    const now = performance.now();
    if (now - this.lastAimAt < 15 && this.lastEye.x !== 1e9) return;
    this.lastAimAt = now;
    this.lastEye.copy(eye); this.lastDir.copy(dir); this.lastAimFrames = 0;
    const pts = this.arc.geometry.attributes.position as THREE.BufferAttribute;
    let used = 0;
    const hit = this.flyPath(eye, dir, (x, y, z, i) => { if (i < ARC_POINTS) { pts.setXYZ(i, x, y, z); used = i + 1; } });
    // the arc: skip the first few metres (it would sit in front of your face), and not when aiming at your feet
    this.arc.visible = this.showArc && dir.y > -0.6 && used > 3;
    if (this.arc.visible) { this.arc.geometry.setDrawRange(2, used - 2); pts.needsUpdate = true; }
    if (!hit) { this.aimMarker.visible = false; return; }
    const p = this.ray.hitPointWorld, n = this.ray.hitNormalWorld;
    this.aimMarker.position.set(p.x + n.x * 0.03, p.y + n.y * 0.03, p.z + n.z * 0.03);
    this.aimMarker.lookAt(p.x + n.x, p.y + n.y, p.z + n.z);
    const chest = this.tmp2.set(player.pos.x, player.pos.y + player.height * 0.5, player.pos.z);
    const willLaunch = chest.distanceTo(this.aimMarker.position) < BAZOOKA.explosionRadius * 0.8;
    this.aimMat.color.setHex(willLaunch ? 0xff8a3d : 0xffffff);
    const s = Math.max(1, eye.distanceTo(this.aimMarker.position) * 0.08);   // stays visible far away
    this.aimMarker.scale.setScalar(willLaunch ? s * 1.6 : s);
    this.aimMarker.visible = true;
  }

  /**
   * Fire from the eye along `dir`. The rocket visually starts at the tube
   * (offset shrinks quickly) but flies along the exact aim line, so it lands
   * where the crosshair points.
   */
  fire(eye: THREE.Vector3, dir: THREE.Vector3, player: Player, bodies: CANNON.Body[] = []): boolean {
    if (!this.canFire()) return false;
    const inAir = !player.grounded && !player.wallActive;
    if (inAir && player.airBoosts <= 0) return false;      // out of air shots until you land
    const r = this.rockets.find((x) => !x.active);
    if (!r) return false;
    this.cooldownLeft = BAZOOKA.cooldown;

    r.active = true;
    r.life = 0;
    r.smokeTimer = 0;
    r.pos.copy(eye);
    r.dir.copy(dir).normalize();
    r.vel.copy(r.dir).multiplyScalar(BAZOOKA.rocketSpeed);
    this.muzzle.getWorldPosition(this.tmp);
    r.visualOffset.copy(this.tmp).sub(eye);
    r.mesh.visible = true;

    // the gun kicks you away from where you aim. In the air the kick is stronger,
    // and if it pushes you up while you're falling, the fall is cancelled first —
    // so shooting downward in mid-air always gives you extra height.
    // every shot in the air uses one of the BAZOOKA.airBoosts shots, and kicks harder
    const launch = this.rocketJumps();
    const kick = this.tmp2.copy(r.dir).multiplyScalar(-(inAir ? BAZOOKA.airKick : BAZOOKA.fireKick));
    if (inAir) player.airBoosts--;
    if (launch) {
      if (inAir && kick.y > 0 && player.vel.y < 0) player.vel.y = 0;
      player.applyImpulse(kick);
      if (player.vel.y > BAZOOKA.maxUpSpeed) player.vel.y = BAZOOKA.maxUpSpeed;
    } else if (inAir && r.dir.y < -0.5) this.onNoRocketJump();

    // Easy: rocket-jump assist. Looking down and firing just after jumping always
    // works: the blast happens on the ground you just left, even if the rocket would miss.
    if (launch && inAir && BAZOOKA.assistWindow > 0 && r.dir.y < -0.6 && player.airTime < BAZOOKA.assistWindow) {
      this.deactivate(r);
      this.explode(this.tmp.set(player.pos.x, Math.min(player.lastGroundY, player.pos.y) + 0.1, player.pos.z), player, bodies);
    }

    this.recoil = 1;
    this.flashTime = 0.07;
    this.sound.launch();
    return true;
  }

  /** Fixed-rate update: cooldown and rocket flight / impacts. */
  step(dt: number, player: Player, bodies: CANNON.Body[]): void {
    this.cooldownLeft = Math.max(0, this.cooldownLeft - dt);
    for (const r of this.rockets) {
      if (!r.active) continue;
      r.life += dt;
      r.vel.y -= BAZOOKA.rocketGravity * dt;                // gravity bends its path down
      r.dir.copy(r.vel).normalize();
      this.from.set(r.pos.x, r.pos.y, r.pos.z);
      this.to.set(r.pos.x + r.vel.x * dt, r.pos.y + r.vel.y * dt, r.pos.z + r.vel.z * dt);
      const hit = this.castRay();
      if (hit) {
        const p = this.ray.hitPointWorld;
        // explode slightly in front of the surface
        this.explode(this.tmp.set(p.x, p.y, p.z).addScaledVector(r.dir, -0.1), player, bodies);
        this.deactivate(r);
        continue;
      }
      r.pos.set(this.to.x, this.to.y, this.to.z);
      if (r.life > BAZOOKA.rocketLife) this.deactivate(r);
    }
  }

  private deactivate(r: Rocket): void {
    r.active = false;
    r.mesh.visible = false;
  }

  /** Blast: push the player (optional) and the furniture away from `point`. */
  explode(pointIn: THREE.Vector3, player: Player, bodies: CANNON.Body[], pushPlayer = true, size = 1): void {
    const R = BAZOOKA.explosionRadius;
    // copy the point first: callers often pass a shared scratch vector (that once got
    // overwritten below, so walls and camera shake were told the wrong blast position)
    const point = this.blastAt.copy(pointIn);

    // player: measured from the chest
    const chest = this.tmp2.set(player.pos.x, player.pos.y + player.height * 0.5, player.pos.z);
    const d = chest.distanceTo(point);
    if (pushPlayer && d < R && this.rocketJumps()) {
      const full = BAZOOKA.fullStrengthRadius;
      const falloff = 1 - Math.min(1, Math.max(0, (d - full) / (R - full)));
      const push = chest.sub(point);
      if (push.lengthSq() < 1e-6) push.copy(this.up);
      push.normalize();
      push.y += BAZOOKA.upBias;                           // lean the push upward: easier to get lift
      push.x *= BAZOOKA.blastSideways;                    // Easy: mostly up, so a blast in front
      push.z *= BAZOOKA.blastSideways;                    // of you doesn't stop you dead
      const inAir = !player.grounded && !player.wallActive;   // blasts push less while you're airborne
      push.normalize().multiplyScalar(BAZOOKA.playerKnockback * falloff * (inAir ? BAZOOKA.airBlastScale : 1));
      player.applyImpulse(push);
      if (player.vel.y > BAZOOKA.maxUpSpeed) player.vel.y = BAZOOKA.maxUpSpeed;
    }

    // furniture
    for (const b of bodies) {
      const dx = b.position.x - point.x, dy = b.position.y - point.y, dz = b.position.z - point.z;
      const bd = Math.hypot(dx, dy, dz);
      if (bd > R + 0.5) continue;
      const f = (1 - Math.min(1, bd / (R + 0.5))) * BAZOOKA.furnitureImpulse / Math.max(bd, 0.3);
      b.wakeUp();
      b.applyImpulse(new CANNON.Vec3(dx * f, dy * f + 8, dz * f), new CANNON.Vec3(0.05, 0.1, 0));
    }

    // visuals + sound
    const blast = this.blasts.find((x) => !x.active) ?? this.blasts[0];
    blast.active = true;
    blast.t = 0;
    blast.size = size;
    blast.mesh.position.copy(point);
    blast.mesh.visible = true;
    this.blastLight.position.copy(point);
    this.blastLight.intensity = 60;
    for (let i = 0; i < 14; i++) {
      this.puff(point, this.puffVel.set(Math.random() - 0.5, Math.random() * 0.8, Math.random() - 0.5).multiplyScalar(6), 0.35 + Math.random() * 0.4, 0.9);
    }
    this.sound.explosion(d);
    this.onExplode(point);
  }

  private puff(pos: THREE.Vector3, vel: THREE.Vector3, size: number, life: number): void {
    const s = this.smokeData[this.smokeNext];
    this.smokeNext = (this.smokeNext + 1) % MAX_SMOKE;
    s.pos.copy(pos);
    s.vel.copy(vel);
    s.age = 0;
    s.life = life;
    s.size = size;
  }

  /** Per-frame visuals: gun recoil, flash, rocket meshes, fireballs, smoke. */
  animate(dt: number, bob: number, moving: boolean): void {
    // gun recoil + sway
    this.recoil = Math.max(0, this.recoil - dt * 5);
    const sway = moving ? Math.sin(bob * 9) * 0.006 : 0;
    this.viewModel.position.set(0.3 + sway, -0.27 - this.recoil * 0.025, -0.6 + this.recoil * 0.1);
    this.viewModel.rotation.x = this.recoil * 0.22;

    this.flashTime -= dt;
    this.flash.visible = this.flashTime > 0;

    for (const r of this.rockets) {
      if (!r.active) continue;
      r.visualOffset.multiplyScalar(Math.max(0, 1 - dt * 12));
      r.mesh.position.copy(r.pos).add(r.visualOffset);
      r.mesh.quaternion.setFromUnitVectors(this.tmp.set(0, 0, -1), r.dir);
      r.smokeTimer -= dt;
      if (r.smokeTimer <= 0) {
        r.smokeTimer = 0.016;
        this.puff(this.tmp2.copy(r.mesh.position).addScaledVector(r.dir, -0.3), this.tmp.set(0, 0.3, 0), 0.12, 0.6);
      }
    }

    for (const b of this.blasts) {
      if (!b.active) continue;
      b.t += dt;
      const k = b.t / 0.35;
      if (k >= 1) { b.active = false; b.mesh.visible = false; continue; }
      b.mesh.scale.setScalar((0.4 + k * BAZOOKA.explosionRadius * 0.75) * b.size);
      b.mat.opacity = 0.95 * (1 - k);
    }
    this.blastLight.intensity = Math.max(0, this.blastLight.intensity - dt * 220);

    for (let i = 0; i < MAX_SMOKE; i++) {
      const s = this.smokeData[i];
      if (s.age >= s.life) continue;
      s.age += dt;
      s.pos.addScaledVector(s.vel, dt);
      s.vel.multiplyScalar(Math.max(0, 1 - dt * 3));
      const k = Math.min(1, s.age / s.life);
      const size = s.age >= s.life ? 0 : s.size * (1 + k * 2.5) * (1 - k * k);
      this.tmpM.compose(s.pos, this.tmpQ, this.tmpS.setScalar(size));
      this.smoke.setMatrixAt(i, this.tmpM);
    }
    this.smoke.instanceMatrix.needsUpdate = true;
  }
}
