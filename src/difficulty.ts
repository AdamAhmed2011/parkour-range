// ============================================================================
// difficulty.ts — Easy and Hard mode.
//
// EASY is for someone who has never played a game like this: bigger platforms,
// shorter jumps, sprinting is automatic, falling puts you back on the last
// platform you stood on, and lots of little helpers are turned up.
// HARD is for experienced players: smaller platforms, gaps near the limit of
// what each move can do, fewer helpers, and a fall restarts the level.
//
// A difficulty changes two things:
//   1. how levels are built (gap sizes, platform sizes) — see level.ts
//   2. some movement / bazooka settings — applied to config.ts by applyDifficulty
// ============================================================================

import { PLAYER, WALL, BAZOOKA } from './config';

export type DifficultyId = 'easy' | 'hard';

export interface Difficulty {
  id: DifficultyId;
  name: string;
  blurb: string;
  /** 0..1: where special gaps sit between "just needs the move" (0) and "the most the move can do" (1) */
  mech: number;
  /** multiplier for platform width/depth */
  size: number;
  /** sprint is always on (beginners forget to hold Shift) */
  autoSprint: boolean;
  /** falling puts you back on the last platform you stood on (instead of restarting the level) */
  respawnOnLastPlatform: boolean;
  /** show the landing ring while in the air */
  landingRing: boolean;
  /** settings applied on top of config.ts */
  tweak: {
    airBoosts: number;
    airBlastScale: number;
    /** cap on upward launch speed: sets how high a rocket jump can go */
    maxUpSpeed: number;
    /** 1 = realistic blasts; lower = blasts push you mostly UP and don't kill your forward speed */
    blastSideways: number;
    /** rocket-jump assist: a downward shot this soon after jumping explodes where you took off (0 = off) */
    assistWindow: number;
    /** blasts this close to you push at full strength */
    fullStrengthRadius: number;
    magnetReach: number;
    coyoteTime: number;
    jumpBufferTime: number;
    airAccel: number;
  };
  /** timing things (clockwork.ts): clock speed for moving things and lasers, crumble wait, extra blink on-time */
  clock: { speed: number; crumbleDelay: number; blinkOnBonus: number };
}

export const DIFFICULTIES: Record<DifficultyId, Difficulty> = {
  easy: {
    id: 'easy', name: 'Easy', blurb: 'Big platforms, short jumps, automatic sprint. Fall and you go back to the last platform.',
    mech: 0.2, size: 1.35, autoSprint: true, respawnOnLastPlatform: true, landingRing: true,
    tweak: { airBoosts: 3, airBlastScale: 0.75, maxUpSpeed: 14.5, blastSideways: 0.25, assistWindow: 0.45, fullStrengthRadius: 2.2, magnetReach: 2.4, coyoteTime: 0.2, jumpBufferTime: 0.25, airAccel: 40 },
    clock: { speed: 0.75, crumbleDelay: 1.1, blinkOnBonus: 0.15 },
  },
  hard: {
    id: 'hard', name: 'Hard', blurb: 'Small platforms, gaps near the limit, no landing ring. Fall and you go back to the start or the last gold checkpoint.',
    mech: 0.75, size: 0.8, autoSprint: false, respawnOnLastPlatform: false, landingRing: false,
    tweak: { airBoosts: 2, airBlastScale: 0.6, maxUpSpeed: 12.5, blastSideways: 1.0, assistWindow: 0, fullStrengthRadius: 1.2, magnetReach: 1.2, coyoteTime: 0.1, jumpBufferTime: 0.12, airAccel: 30 },
    clock: { speed: 1, crumbleDelay: 0.6, blinkOnBonus: 0 },
  },
};

/** Apply a difficulty's settings to the shared config (call before building a level). */
export function applyDifficulty(d: Difficulty): void {
  BAZOOKA.airBoosts = d.tweak.airBoosts;
  BAZOOKA.airBlastScale = d.tweak.airBlastScale;
  BAZOOKA.maxUpSpeed = d.tweak.maxUpSpeed;
  BAZOOKA.blastSideways = d.tweak.blastSideways;
  BAZOOKA.assistWindow = d.tweak.assistWindow;
  BAZOOKA.fullStrengthRadius = d.tweak.fullStrengthRadius;
  WALL.magnetReach = d.tweak.magnetReach;
  PLAYER.coyoteTime = d.tweak.coyoteTime;
  PLAYER.jumpBufferTime = d.tweak.jumpBufferTime;
  PLAYER.airAccel = d.tweak.airAccel;
}
