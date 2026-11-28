// ============================================================================
// abilities.ts — "how far can the player jump?" calculations.
//
// These re-run the same gravity rules the player uses (see player.ts) on a
// simple timeline, so the level can size its gaps from the player's real
// abilities instead of hand-typed numbers.
// ============================================================================

import { PLAYER, WALL, BAZOOKA } from './config';

const DT = 1 / 240;

/** Gravity in normal air movement: lighter while rising, heavier while falling. */
function airGravity(vy: number): number {
  return vy > 0 ? PLAYER.gravityUp : PLAYER.gravityDown;
}

export interface Arc {
  reach: number; // horizontal distance when coming back down to `rise` (-1 = never gets that high)
  peak: number;  // highest point reached
  time: number;  // time in the air
}

/**
 * A jump at a constant horizontal `speed`. Returns how far you travel before
 * coming back down to `rise` metres above (or below, if negative) the takeoff.
 */
export function jumpArc(speed: number, rise: number, doubleJump = false, vy0 = PLAYER.jumpSpeed): Arc {
  let y = 0, vy = vy0, x = 0, t = 0, peak = 0;
  let usedDouble = !doubleJump;
  while (t < 8) {
    if (!usedDouble && vy <= 0) { vy = PLAYER.airJumpSpeed; usedDouble = true; }
    vy = Math.max(vy - airGravity(vy) * DT, -PLAYER.maxFallSpeed);
    y += vy * DT; x += speed * DT; t += DT;
    peak = Math.max(peak, y);
    if (vy < 0 && y <= rise) return { reach: peak >= rise ? x : -1, peak, time: t };
  }
  return { reach: -1, peak, time: t };
}

/** Highest point of a standing jump (optionally with the double jump at the top). */
export function jumpHeight(doubleJump: boolean): number {
  return jumpArc(0, -100, doubleJump).peak;
}

/**
 * Wall run from a platform edge: jump, catch the wall, run along it at sprint
 * speed. Returns the height (relative to takeoff) after `dist` metres.
 * late = catch the wall at the top of the jump (worst case for height).
 */
export function wallRunHeightAt(dist: number, late: boolean): number {
  const speed = PLAYER.sprintSpeed;
  let y = 0, vy = PLAYER.jumpSpeed, x = 0, t = 0;
  const catchVy = late ? 0 : WALL.attachMaxUpSpeed;
  while (vy > catchVy) { vy -= airGravity(vy) * DT; y += vy * DT; x += speed * DT; }
  vy = Math.min(Math.max(vy, 0) * 0.5 + WALL.attachLift, WALL.attachMaxPop);
  const g = PLAYER.gravityUp * WALL.gravityScale;
  while (x < dist) {
    if (t < WALL.maxTime) vy = Math.max(vy - g * DT, -WALL.maxSlideDown);
    else vy = Math.max(vy - airGravity(vy) * DT, -PLAYER.maxFallSpeed);
    y += vy * DT; x += speed * DT; t += DT;
  }
  return y;
}

/** How far a wall run gets before you have sunk to `rise` (worst case if late). */
export function wallRunReach(rise: number, late: boolean): number {
  for (let d = 0.5; d < 60; d += 0.1) {
    if (wallRunHeightAt(d, late) < rise) return d;
  }
  return 60;
}

/**
 * An aimed rocket jump from a sprint: jump, then fire straight down at your
 * feet. Upward speed = jump + the gun's air kick + the blast (at its in-air
 * strength), capped. Forward speed stays your sprint speed.
 */
export function rocketJump(): { up: number; forward: number } {
  return {
    up: Math.min(PLAYER.jumpSpeed + BAZOOKA.airKick + BAZOOKA.playerKnockback * BAZOOKA.airBlastScale, BAZOOKA.maxUpSpeed),
    forward: PLAYER.sprintSpeed,
  };
}

/**
 * Double bazooka jump: rocket jump, then a 2nd shot straight down at the top of the arc.
 * Returns how far you get before coming down to `rise`.
 */
export function rocketDoubleReach(rise: number): number {
  const rj = rocketJump();
  let y = 0, vy = rj.up, x = 0, h = rj.forward, boosted = false;
  for (let t = 0; t < 8; t += DT) {
    if (!boosted && vy <= 0) {                       // 2nd shot straight down at the top: cancels the fall, small kick up
      vy = Math.min(BAZOOKA.airKick, BAZOOKA.maxUpSpeed);
      boosted = true;
    }
    vy = Math.max(vy - airGravity(vy) * DT, -PLAYER.maxFallSpeed);
    y += vy * DT; x += h * DT;
    if (vy < 0 && y <= rise) return x;
  }
  return x;
}

/** Rounds to 0.1 m so the numbers in the level are readable. */
export const round1 = (x: number): number => Math.round(x * 10) / 10;
