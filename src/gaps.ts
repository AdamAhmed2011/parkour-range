// ============================================================================
// gaps.ts — how big the gaps in a level are, worked out from what the player
// can actually do (abilities.ts), for each difficulty. Change the player's
// jump or speed in config.ts and every level's gaps follow.
// ============================================================================

import { PLAYER } from './config';
import { Difficulty } from './difficulty';
import { jumpArc, jumpHeight, wallRunReach, rocketJump, rocketDoubleReach, round1 } from './abilities';
import { STRIP_SPEED, RAIL_SPEED } from './gadgets';


export const SPRINT = PLAYER.sprintSpeed;

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/**
 * Gap sizes for a difficulty. `d.mech` (0..1) picks where each gap sits
 * between "just needs the move" (easy) and "the most the move can do" (hard).
 * Call AFTER applyDifficulty() so the bazooka settings are the right ones.
 */
export function makeGaps(d: Difficulty, extra = 0) {
  const m = Math.min(1, d.mech + extra);
  const dj = jumpHeight(true);
  const rj = rocketJump();
  const rocketHeight = jumpArc(0, -100, false, rj.up).peak;

  const g = {
    /** normal running jump (lands 0.5-0.6 m higher) */
    run: round1(jumpArc(SPRINT, 0.6).reach * lerp(0.38, 0.66, m)),
    /** gap before a double-jump climb */
    climbGap: round1(lerp(1.0, 2.0, m)),
    /** climb that needs the double jump */
    climbRise: round1(dj * lerp(0.62, 0.9, m)),
    /** wall-run gap: longer than any double jump, shorter than a late wall run */
    wallRun: round1(lerp(jumpArc(SPRINT, -0.8, true).reach + 1.0, wallRunReach(-0.8, true) - 0.4, m)),
    /** rocket climb: too high for a double jump */
    rocketClimbRise: round1(lerp(dj + 0.3, rocketHeight * 0.9, m)),
    rocketClimbGap: 0,
    /** double bazooka jump: too far for one rocket jump, needs the 2nd shot too */
    rocketDoubleGap: 0,
    /** final level's last gap: an even longer double bazooka jump */
    finalDoubleGap: 0,
    finalRise: 0,
    finalGap: 0,
    /** slide jump: jump out of a slide (faster than sprinting) + double jump. Easy: a normal double jump is enough */
    slideJump: 0,
    /** a wall run that ends level with where it started (harder than the usual one that drops 0.8 m) */
    wallRunUp: 0,
    // ---- gadgets
    /** jump pad: how much higher the next platform is, and how far */
    padRise: round1(lerp(3.2, 4.9, m)),
    padGap: round1(lerp(1.5, 4.0, m)),
    /** speed strip: a gap too long for a sprinting double jump */
    boostGap: round1(lerp(jumpArc(SPRINT, 0, true).reach + 1.0, jumpArc(STRIP_SPEED, 0, true).reach - 1.6, m)),
    /** rail: its length, and the gap from its end to the next platform (0.5 m lower) */
    railLen: round1(lerp(8, 10, m)),
    railExit: round1(lerp(3, jumpArc(RAIL_SPEED, -0.5, true).reach - 4.5, m)),
    /** sideways wind strength (m/s²) */
    wind: round1(lerp(17, 27, m)),
    /** updraft: how much higher the next platform is */
    updraftRise: round1(lerp(5.5, 9.5, m)),
    // ---- demolition works
    /** crate climb: too high for a double jump, fine from on top of the crate */
    crateRise: round1(lerp(2.95, 3.35, m)),
    /** crane crate: how far out it slides, and the gap from it to the next platform */
    craneLen: round1(lerp(5.4, 5.6, m)),
    craneGap: 5.6,
  };
  const sprintDbl = jumpArc(SPRINT, 0, true).reach, slideDbl = jumpArc(PLAYER.slideMinBoostedSpeed, 0, true).reach;
  g.slideJump = round1(Math.min(slideDbl - 1.0, sprintDbl + lerp(-1.5, 1.2, m)));
  g.wallRunUp = round1(lerp(sprintDbl + 1.0, wallRunReach(0, true) - 0.4, m));
  g.finalRise = g.rocketClimbRise;
  const single = jumpArc(rj.forward, g.rocketClimbRise, false, rj.up).reach;
  const double = rocketDoubleReach(g.rocketClimbRise);
  g.rocketClimbGap = round1(single * lerp(0.35, 0.7, m));
  g.rocketDoubleGap = round1(lerp(single + 0.8, double - 0.8, m));
  g.finalDoubleGap = round1(lerp(single + 0.8, double - 0.8, Math.min(1, m + 0.25)));
  g.finalGap = round1(single * lerp(0.45, 0.75, m));
  return g;
}
export type Gaps = ReturnType<typeof makeGaps>;

