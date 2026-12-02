// ============================================================================
// player.ts — how the player moves: running, jumping, sliding, wall running.
//
// The player is a capsule (radius PLAYER.radius) that is moved by hand and
// pushed out of the level's boxes (see collision.ts). `update()` is called a
// fixed 120 times per second by game.ts, which keeps it smooth and consistent.
// ============================================================================

import * as THREE from 'three';
import { PLAYER, WALL, BAZOOKA } from './config';
import { Box, overlapsXZ } from './collision';

/** What the player wants to do this step (filled from keyboard/mouse, or by the self-test bot). */
export interface MoveInput {
  forward: number;   // -1 (back) .. +1 (forward)
  right: number;     // -1 (left) .. +1 (right)
  sprint: boolean;
  crouch: boolean;
  yaw: number;       // which way the camera faces (radians)
}

interface WallHit { nx: number; nz: number; dist: number; }

export class Player {
  readonly pos = new THREE.Vector3();
  readonly prevPos = new THREE.Vector3();   // position at the start of the step (for smooth drawing)
  readonly vel = new THREE.Vector3();

  grounded = false;
  height: number = PLAYER.height;
  eye: number = PLAYER.eyeStand;
  crouching = false;
  sprinting = false;
  hasInput = false;

  sliding = false;
  private slideTimer = 0;
  private slideCooldown = 0;

  private coyote = 0;
  private jumpBuffer = 0;
  private airJumps = 1;

  // wall run
  wallActive = false;
  readonly wallNormal = new THREE.Vector3();
  private readonly wallStartNormal = new THREE.Vector3();  // wall direction when caught
  wallTime = 0;
  private wallCooldown = 0;
  private airLock = 0;
  /** Strong bazooka air boosts left before landing (see BAZOOKA.airBoosts). */
  airBoosts: number = BAZOOKA.airBoosts;
  /** A runnable wall is close: -1 left, +1 right, 0 none (for the HUD arrow). */
  wallHint = 0;

  /** Camera roll the player wants (lean during a wall run). */
  viewRoll = 0;
  /** Camera dip after a hard landing. */
  landOffset = 0;
  /** seconds since you last stood on something, and the height you left from (Easy's rocket-jump assist) */
  airTime = 0;
  lastGroundY = 0;
  private landDip = 0;

  /** Grinding a rail (gadgets.ts snaps you onto it and keeps you on the line). */
  grinding = false;
  readonly grindDir = new THREE.Vector3(1, 0, 0);
  grindSpeed = 0;

  /** One-step events, read and cleared by the game (sounds, effects). */
  events = { jumped: false, airJumped: false, wallJumped: false, landed: 0, slid: false };

  private readonly fwd = new THREE.Vector3();
  private readonly rightV = new THREE.Vector3();
  private readonly wish = new THREE.Vector3();
  /** the direction you're pushing the stick / keys (world space, length 0 or 1) */
  get wishDir(): THREE.Vector3 { return this.wish; }
  private readonly tangent = new THREE.Vector3();

  constructor(spawn: THREE.Vector3) {
    this.teleport(spawn);
  }

  /** Called when the jump key is pressed. The jump happens on the next step it is allowed. */
  requestJump(): void { this.jumpBuffer = PLAYER.jumpBufferTime; }

  /** Instantly move somewhere and reset all movement state. */
  teleport(p: THREE.Vector3): void {
    this.pos.copy(p);
    this.prevPos.copy(p);
    this.vel.set(0, 0, 0);
    this.grounded = false;
    this.sliding = false;
    this.crouching = false;
    this.height = PLAYER.height;
    this.eye = PLAYER.eyeStand;
    this.wallActive = false;
    this.wallCooldown = 0;
    this.airLock = 0;
    this.airJumps = 1;
    this.airBoosts = BAZOOKA.airBoosts;
    this.jumpBuffer = 0;
    this.viewRoll = 0;
    this.landDip = this.landOffset = 0;
    this.grinding = false;
  }

  /** Push the player (explosions, gun kick). */
  applyImpulse(dv: THREE.Vector3): void {
    this.vel.add(dv);
    if (dv.y > 0.5) { this.grounded = false; this.coyote = 0; }
    if (this.wallActive && dv.lengthSq() > 4) this.endWallRun(WALL.cooldown);
    if (this.sliding && dv.y > 0.5) this.endSlide();
  }

  horizontalSpeed(): number { return Math.hypot(this.vel.x, this.vel.z); }

  // ------------------------------------------------------------- update ---

  update(dt: number, inp: MoveInput, boxes: Box[]): void {
    this.prevPos.copy(this.pos);
    this.events.jumped = this.events.airJumped = this.events.wallJumped = this.events.slid = false;
    this.events.landed = 0;

    // which way is forward/right for the camera's yaw
    const s = Math.sin(inp.yaw), c = Math.cos(inp.yaw);
    this.fwd.set(-s, 0, -c);
    this.rightV.set(c, 0, -s);
    this.wish.set(0, 0, 0).addScaledVector(this.fwd, inp.forward).addScaledVector(this.rightV, inp.right);
    this.hasInput = this.wish.lengthSq() > 1e-6;
    if (this.hasInput) this.wish.normalize();

    // timers
    this.jumpBuffer = Math.max(0, this.jumpBuffer - dt);
    this.slideCooldown = Math.max(0, this.slideCooldown - dt);
    this.wallCooldown = Math.max(0, this.wallCooldown - dt);
    this.airLock = Math.max(0, this.airLock - dt);

    if (this.grinding) { this.grindMove(dt, boxes); return; }

    // crouch / slide: pressing crouch while running fast starts a slide
    if (inp.crouch && this.grounded && !this.sliding && this.slideCooldown <= 0 &&
        this.horizontalSpeed() > PLAYER.slideMinSpeed) this.startSlide();
    this.crouching = this.sliding || inp.crouch || this.headBlocked(boxes);
    const targetH = this.crouching ? PLAYER.crouchHeight : PLAYER.height;
    this.height += (targetH - this.height) * Math.min(1, dt * 12);
    const eyeTarget = this.sliding ? PLAYER.eyeSlide : this.crouching ? PLAYER.eyeCrouch : PLAYER.eyeStand;
    this.eye += (eyeTarget - this.eye) * Math.min(1, dt * 14);

    this.sprinting = inp.sprint && !this.crouching;
    const targetSpeed = this.crouching ? PLAYER.crouchSpeed : this.sprinting ? PLAYER.sprintSpeed : PLAYER.walkSpeed;

    if (this.sliding) {
      this.slideTimer += dt;
      // it ends when you let go of slide (after a moment), run out of time or slow down
      if (!this.grounded || this.slideTimer > PLAYER.slideMaxTime || (!inp.crouch && this.slideTimer > PLAYER.slideMinTime) ||
          this.horizontalSpeed() < PLAYER.crouchSpeed + 0.5) this.endSlide();
    }

    this.updateWallRun(dt, boxes);

    // horizontal movement
    if (this.sliding) this.slideMove(dt);
    else if (this.wallActive) { /* speed is set by the wall run */ }
    else if (this.grounded) this.groundMove(dt, targetSpeed);
    else if (this.hasInput && this.airLock <= 0) this.airMove(dt, targetSpeed);

    const hs = this.horizontalSpeed();
    if (hs > PLAYER.maxHorizontal) {
      const k = PLAYER.maxHorizontal / hs;
      this.vel.x *= k; this.vel.z *= k;
    }

    this.updateJump(targetSpeed);

    // gravity
    const g = this.wallActive ? PLAYER.gravityUp * WALL.gravityScale
      : this.vel.y > 0 ? PLAYER.gravityUp : PLAYER.gravityDown;
    this.vel.y = Math.max(this.vel.y - g * dt, -PLAYER.maxFallSpeed);
    if (this.wallActive) this.vel.y = Math.max(this.vel.y, -WALL.maxSlideDown);

    // move, then push out of anything we hit
    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.z * dt;
    this.resolveHorizontal(boxes);

    const wasGrounded = this.grounded;
    const fallSpeed = -this.vel.y;
    const prevY = this.pos.y;
    this.pos.y += this.vel.y * dt;
    this.grounded = this.resolveVertical(prevY, boxes);
    if (this.grounded) { this.airTime = 0; this.lastGroundY = this.pos.y; } else this.airTime += dt;

    if (!wasGrounded && this.grounded) {
      this.events.landed = Math.max(0, fallSpeed);
      this.airBoosts = BAZOOKA.airBoosts;               // landing refills the air shots right away
      if (fallSpeed > 3) this.landDip = Math.min(0.18, (fallSpeed - 3) * 0.02);
      if (this.wallActive) this.endWallRun(0.15);
    }
    this.landDip = Math.max(0, this.landDip - dt * 0.9);
    this.landOffset += (this.landDip - this.landOffset) * Math.min(1, dt * 28);

    // lean the camera away from the wall while wall running
    const rollTarget = this.wallActive
      ? -(this.wallNormal.x * this.rightV.x + this.wallNormal.z * this.rightV.z) * WALL.maxRoll : 0;
    this.viewRoll += (rollTarget - this.viewRoll) * Math.min(1, dt * (this.wallActive ? 18 : 10));
  }

  // --------------------------------------------------------------- grind ---

  /** On a rail: glide along it at grindSpeed; jump to leave it (keeps the speed). */
  private grindMove(dt: number, boxes: Box[]): void {
    this.sliding = false; this.wallActive = false; this.crouching = false;
    this.height += (PLAYER.height - this.height) * Math.min(1, dt * 12);
    this.eye += (PLAYER.eyeStand - this.eye) * Math.min(1, dt * 14);
    this.vel.copy(this.grindDir).multiplyScalar(this.grindSpeed);
    this.airJumps = 1;
    this.airBoosts = BAZOOKA.airBoosts;
    this.airTime = 0;
    if (this.jumpBuffer > 0) {
      this.jumpBuffer = 0;
      this.grinding = false;
      this.vel.y = Math.max(0, this.vel.y) + PLAYER.jumpSpeed;
      this.events.jumped = true;
    }
    this.pos.addScaledVector(this.vel, dt);
    this.resolveHorizontal(boxes);
    this.grounded = false;
    this.viewRoll += (0 - this.viewRoll) * Math.min(1, dt * 10);
    this.landDip = Math.max(0, this.landDip - dt * 0.9);
    this.landOffset += (this.landDip - this.landOffset) * Math.min(1, dt * 28);
  }

  // ------------------------------------------------------ ground / air ---

  /** Move the velocity toward (tx, tz) by at most `maxDelta`. */
  private moveToward(tx: number, tz: number, maxDelta: number): void {
    const dx = tx - this.vel.x, dz = tz - this.vel.z;
    const d = Math.hypot(dx, dz);
    if (d <= maxDelta || d < 1e-9) { this.vel.x = tx; this.vel.z = tz; }
    else { this.vel.x += (dx / d) * maxDelta; this.vel.z += (dz / d) * maxDelta; }
  }

  private groundMove(dt: number, targetSpeed: number): void {
    const v = this.vel;
    const hs = Math.hypot(v.x, v.z);
    if (!this.hasInput) {
      this.moveToward(0, 0, PLAYER.groundDecel * dt);                    // let go: stop quickly
      return;
    }
    const along = hs > 1e-6 ? (v.x * this.wish.x + v.z * this.wish.z) / hs : 1;
    if (hs > targetSpeed + 0.01 && along > -0.3) {
      // faster than running (slide exit, rocket, wall run): keep the momentum,
      // steer it toward the input and let it bleed off slowly
      const newSpeed = Math.max(targetSpeed, hs - PLAYER.overspeedFriction * dt);
      const k = Math.min(1, PLAYER.turnRate * dt);
      let dx = v.x / hs, dz = v.z / hs;
      dx += (this.wish.x - dx) * k;
      dz += (this.wish.z - dz) * k;
      const dl = Math.hypot(dx, dz) || 1;
      v.x = (dx / dl) * newSpeed;
      v.z = (dz / dl) * newSpeed;
    } else {
      // normal running: reach the target velocity quickly (snappy, no ice)
      this.moveToward(this.wish.x * targetSpeed, this.wish.z * targetSpeed, PLAYER.groundAccel * dt);
    }
  }

  private airMove(dt: number, targetSpeed: number): void {
    // bend momentum toward the input (and brake by pressing against it), never gain speed
    const cap = Math.max(targetSpeed, this.horizontalSpeed());
    this.moveToward(this.wish.x * cap, this.wish.z * cap, PLAYER.airAccel * dt);
  }

  // --------------------------------------------------------------- slide ---

  private startSlide(): void {
    const hs = this.horizontalSpeed();
    const target = Math.min(PLAYER.maxHorizontal, Math.max(hs + PLAYER.slideBoost, PLAYER.slideMinBoostedSpeed));
    const k = target / Math.max(hs, 1e-6);
    this.vel.x *= k; this.vel.z *= k;
    this.sliding = true;
    this.slideTimer = 0;
    this.events.slid = true;
  }

  private endSlide(): void {
    this.sliding = false;
    this.slideCooldown = PLAYER.slideCooldown;
  }

  private slideMove(dt: number): void {
    const v = this.vel;
    const hs = Math.hypot(v.x, v.z);
    if (hs < 1e-6) return;
    const newSpeed = Math.max(0, hs - PLAYER.slideFriction * dt);
    let dx = v.x / hs, dz = v.z / hs;
    if (this.hasInput) {                                  // gentle steering while sliding
      const k = Math.min(1, 2.5 * dt);
      dx += (this.wish.x - dx) * k; dz += (this.wish.z - dz) * k;
      const dl = Math.hypot(dx, dz) || 1;
      dx /= dl; dz /= dl;
    }
    v.x = dx * newSpeed; v.z = dz * newSpeed;
  }

  // ---------------------------------------------------------------- jump ---

  private updateJump(targetSpeed: number): void {
    if (this.grounded) { this.coyote = PLAYER.coyoteTime; this.airJumps = 1; this.airBoosts = BAZOOKA.airBoosts; }
    if (this.jumpBuffer <= 0) return;

    if (this.wallActive) {
      // kick off the wall: keep speed along it, push away, go up
      const n = this.wallNormal;
      const vn = this.vel.x * n.x + this.vel.z * n.z;
      this.vel.x += n.x * (WALL.jumpOut - vn);
      this.vel.z += n.z * (WALL.jumpOut - vn);
      this.vel.y = WALL.jumpUp;
      this.airJumps = 1;
      this.endWallRun(WALL.cooldown);
      this.airLock = WALL.airLockTime;
      this.events.wallJumped = true;
    } else if (this.grounded || this.coyote > 0) {
      if (this.sliding) this.endSlide();                  // slide-jump keeps the slide's speed
      this.vel.y = PLAYER.jumpSpeed;
      this.grounded = false;
      this.coyote = 0;
      this.events.jumped = true;
    } else if (this.airJumps > 0) {
      this.vel.y = Math.max(this.vel.y, PLAYER.airJumpSpeed);
      if (this.hasInput) {                                // double jump goes where you point
        const h = Math.max(targetSpeed, this.horizontalSpeed());
        this.vel.x = this.wish.x * h;
        this.vel.z = this.wish.z * h;
      }
      this.airJumps--;
      this.events.airJumped = true;
    } else {
      return;                                             // nothing possible: keep the buffer
    }
    this.jumpBuffer = 0;
  }

  // ------------------------------------------------------------ wall run ---

  private updateWallRun(dt: number, boxes: Box[]): void {
    const hs = this.horizontalSpeed();
    if (this.wallActive) {
      const hit = this.probeWall(-this.wallNormal.x, -this.wallNormal.z, boxes);
      // end when: no wall, too long, too slow, not sprinting, or the wall turned a corner
      // (without the corner check you'd wrap round the wall's end and run back along its far side)
      const turned = hit ? hit.nx * this.wallStartNormal.x + hit.nz * this.wallStartNormal.z < 0.9 : true;
      if (!hit || turned || this.wallTime > WALL.maxTime || hs < 3 || !this.sprinting || this.ceilingOnHead(boxes)) {
        this.endWallRun(WALL.cooldown);
        return;
      }
      this.wallTime += dt;
      this.wallNormal.set(hit.nx, 0, hit.nz).normalize();
      this.runAlongWall();
      // hug the wall (gliding onto it: a jump of most of a metre in one step looks like going through something)
      const most = WALL.hugSpeed * dt;
      const push = Math.max(-most, Math.min(most, hit.dist - (PLAYER.radius + 0.06)));
      if (Math.abs(push) > 0.002) {
        this.pos.x -= this.wallNormal.x * push;
        this.pos.z -= this.wallNormal.z * push;
      }
      return;
    }

    // nearby runnable walls (also used for the HUD arrow)
    const magnet = PLAYER.radius + WALL.magnetReach;
    const nearL = this.probeWall(-this.rightV.x, -this.rightV.z, boxes, magnet);
    const nearR = this.probeWall(this.rightV.x, this.rightV.z, boxes, magnet);
    this.wallHint = !this.grounded || hs > PLAYER.walkSpeed ? (nearL && (!nearR || nearL.dist <= nearR.dist) ? -1 : nearR ? 1 : 0) : 0;

    // try to catch a wall: must be sprinting, in the air, and moving along it
    if (!this.sprinting || this.grounded || this.wallCooldown > 0 ||
        hs <= WALL.attachMinSpeed || this.vel.y >= WALL.attachMaxUpSpeed || this.ceilingOnHead(boxes)) return;
    const near = nearL && nearR ? (nearL.dist <= nearR.dist ? nearL : nearR) : (nearL ?? nearR);
    if (!near) return;
    const tx = -near.nz, tz = near.nx;
    const vn = this.vel.x * near.nx + this.vel.z * near.nz;      // + = moving away from the wall
    const tv = this.vel.x * tx + this.vel.z * tz;
    if (Math.abs(tv) <= 2.2 || Math.abs(vn) >= Math.abs(tv) * 1.4) return;

    // not close enough yet: pull toward the wall (never toward one you're leaving)
    if (near.dist > PLAYER.radius + WALL.reach) {
      // (in a corridor, with a wall on each side, only pull you to the one you're steering toward)
      const steer = this.wish.x * -near.nx + this.wish.z * -near.nz;
      if (nearL && nearR && steer < 0.3) return;
      if (vn < 0.5 && vn > -WALL.magnetSpeed) {
        this.vel.x += near.nx * (-WALL.magnetSpeed - vn);
        this.vel.z += near.nz * (-WALL.magnetSpeed - vn);
      }
      return;
    }
    const hit = near;

    this.wallActive = true;
    this.wallTime = 0;
    this.wallNormal.set(hit.nx, 0, hit.nz).normalize();
    this.wallStartNormal.copy(this.wallNormal);
    this.runAlongWall();
    this.vel.y = Math.min(Math.max(this.vel.y, 0) * 0.5 + WALL.attachLift, WALL.attachMaxPop);
    this.airJumps = 1;
    this.airBoosts = BAZOOKA.airBoosts;
  }

  /** Could your feet go down to `y` here without going into a floor? */
  private roomBelow(y: number, boxes: Box[]): boolean {
    const p = this.pos;
    for (const b of boxes) if (b.maxY > y + 0.001 && b.maxY <= p.y + 0.001 && overlapsXZ(b, p.x, p.z, PLAYER.radius - 0.05)) return false;
    return true;
  }

  /** Your head (nearly) touching something above: no wall running there (you'd skate along the ceiling). */
  private ceilingOnHead(boxes: Box[]): boolean {
    const p = this.pos, head = p.y + this.height;
    for (const b of boxes) if (b.minY >= head - 0.05 && b.minY < head + 0.2 && overlapsXZ(b, p.x, p.z, PLAYER.radius)) return true;
    return false;
  }

  /** Remove velocity into the wall and run along it at exactly sprint speed. */
  private runAlongWall(): void {
    const n = this.wallNormal;
    const vn = this.vel.x * n.x + this.vel.z * n.z;
    this.vel.x -= n.x * vn;
    this.vel.z -= n.z * vn;
    this.tangent.set(-n.z, 0, n.x);
    const tv = this.vel.x * this.tangent.x + this.vel.z * this.tangent.z;
    const want = (tv >= 0 ? 1 : -1) * PLAYER.sprintSpeed;
    this.vel.x += this.tangent.x * (want - tv);
    this.vel.z += this.tangent.z * (want - tv);
  }

  private endWallRun(cooldown: number): void {
    this.wallActive = false;
    this.wallTime = 0;
    this.wallCooldown = cooldown;
  }

  /** Nearest runnable wall in direction (dirX, dirZ) from the player, if close enough. */
  private probeWall(dirX: number, dirZ: number, boxes: Box[], reach = PLAYER.radius + WALL.reach): WallHit | null {
    const p = this.pos;
    const chest = p.y + 1.05;
    let best: WallHit | null = null;
    for (const b of boxes) {
      // (a wall comes down to your chest at least: the ceiling, or the edge of the next bit of it, isn't one)
      if (b.maxY < chest || b.minY > chest) continue;
      if (b.maxY - b.minY < WALL.minWallHeight || b.noRun) continue;
      const cx = Math.max(b.minX, Math.min(p.x, b.maxX));
      const cz = Math.max(b.minZ, Math.min(p.z, b.maxZ));
      const dx = p.x - cx, dz = p.z - cz;                 // wall -> player
      const d = Math.hypot(dx, dz);
      if (d < 1e-4 || d > reach) continue;
      if (-(dx * dirX + dz * dirZ) < d * 0.35) continue;  // not on the side we're probing
      if (!best || d < best.dist) best = { nx: dx / d, nz: dz / d, dist: d };
    }
    return best;
  }

  // ----------------------------------------------------------- collision ---

  /** Something between head height and full standing height? (stay crouched under bars) */
  private headBlocked(boxes: Box[]): boolean {
    const p = this.pos;
    const head = p.y + this.height, full = p.y + PLAYER.height;
    if (head >= full - 0.01) return false;
    for (const b of boxes) {
      if (overlapsXZ(b, p.x, p.z, PLAYER.radius) && b.minY >= head - 0.02 && b.minY < full) return true;
    }
    return false;
  }

  private resolveHorizontal(boxes: Box[]): void {
    const p = this.pos, r = PLAYER.radius;
    const feet = p.y, head = p.y + this.height;
    for (const b of boxes) {
      if (b.maxY <= feet + 0.001 || b.minY >= head) continue;
      if (!overlapsXZ(b, p.x, p.z, r)) continue;
      const rise = b.maxY - feet;
      if (this.grounded && rise > 0 && rise <= PLAYER.stepUp && this.vel.y <= 0.1) { p.y = b.maxY; continue; }
      const dxMin = p.x - (b.minX - r), dxMax = (b.maxX + r) - p.x;
      const dzMin = p.z - (b.minZ - r), dzMax = (b.maxZ + r) - p.z;
      const m = Math.min(dxMin, dxMax, dzMin, dzMax);
      // only your head in it (a ceiling): the way out is down, not a shove sideways along under it
      // (in the air, a little way in, and only if that doesn't put your feet through a floor)
      const down = head - b.minY;
      if (!this.grounded && b.minY > feet + 0.3 && down < m && down < 0.3 && this.roomBelow(b.minY - this.height, boxes)) {
        p.y = b.minY - this.height; if (this.vel.y > 0) this.vel.y = 0; continue;
      }
      if (m === dxMin) { p.x = b.minX - r; if (this.vel.x > 0) this.vel.x = 0; }
      else if (m === dxMax) { p.x = b.maxX + r; if (this.vel.x < 0) this.vel.x = 0; }
      else if (m === dzMin) { p.z = b.minZ - r; if (this.vel.z > 0) this.vel.z = 0; }
      else { p.z = b.maxZ + r; if (this.vel.z < 0) this.vel.z = 0; }
    }
  }

  private resolveVertical(prevY: number, boxes: Box[]): boolean {
    const p = this.pos, r = PLAYER.radius;
    let grounded = false;
    if (this.vel.y <= 0) {
      for (const b of boxes) {
        if (!overlapsXZ(b, p.x, p.z, r)) continue;
        if (prevY >= b.maxY - 0.002 && p.y <= b.maxY) { p.y = b.maxY; this.vel.y = 0; grounded = true; }
      }
    } else {
      for (const b of boxes) {
        if (!overlapsXZ(b, p.x, p.z, r)) continue;
        // (head through its underside, from below it or already a little in it: either way, back under it)
        const crossed = prevY + this.height <= b.minY + 0.002 && p.y + this.height > b.minY;
        const inIt = p.y < b.minY - 0.3 && p.y + this.height > b.minY && this.roomBelow(b.minY - this.height, boxes);
        if (crossed || inIt) {
          p.y = b.minY - this.height; this.vel.y = 0;
        }
      }
    }
    return grounded;
  }
}
