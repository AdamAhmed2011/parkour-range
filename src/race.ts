// ============================================================================
// race.ts — the run timer, best times, finishing, and falling off.
// ============================================================================

import { Level } from './level';
import { Player } from './player';
import { PLAYER } from './config';

/** Each level keeps its own best time in the browser. */
const bestKey = (levelId: string, mode: string): string => `parkour-range-best-${mode}-${levelId}`;

export function bestTimeFor(levelId: string, mode: string): number | null {
  try {
    const b = parseFloat(localStorage.getItem(bestKey(levelId, mode)) ?? '');
    return b > 0 ? b : null;
  } catch { return null; }
}

export const formatTime = (t: number): string =>
  `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`;

/** A skip only counts if the jump covered at least this much ground (m): more than any ordinary hop. */
const SKIP_MIN_FLIGHT = 7.5;

export class Race {
  time = 0;
  started = false;
  finished = false;
  best: number | null = null;
  /** Save best times? (off during the self-test, so it never overwrites your records) */
  record = true;
  private lastOn = -1;

  /** Called with a message to show ("Checkpoint", "Finish ..."). */
  onMessage: (html: string, finish: boolean) => void = () => {};
  /** Called when the player falls off the level (the game restarts the level). */
  onFall: () => void = () => {};
  /** Below this height you've fallen off. */
  readonly killY: number;
  /** Called when the level is finished. */
  onFinish: (time: number, isBest: boolean) => void = () => {};

  /** The last platform you stood on (Easy mode puts you back there after a fall). */
  lastSafe = 0;
  /** The last checkpoint platform you reached (Hard mode puts you back there after a fall), 0 = the start. */
  lastCheckpoint = 0;
  /** The furthest platform reached this run, and how many platforms you've skipped over. */
  furthest = 0;
  skips = 0;
  /** Called when you land further on than the next platform (n = how many you skipped). */
  onSkip: (n: number) => void = () => {};
  /** Skips only count for one unbroken jump: where it took off, and whether you touched anything else since. */
  private readonly takeoff = { x: 0, z: 0, valid: false };
  private touchedOther = false;

  /** You were put back on a platform (a respawn): no skip from there until you land somewhere. */
  respawned(index: number): void { this.lastSafe = index; this.takeoff.valid = false; this.touchedOther = false; }

  /**
   * Is landing on platform `on` (taking off from `from`) a real skip? Only if every platform jumped
   * over is an ordinary one that stays put (not a moving / vanishing / launch / crate / bridge one),
   * it was one unbroken flight from your last platform, and the flight was long — far more than an
   * ordinary hop. Returns how many were skipped (0 = not a skip).
   */
  private skipped(on: number, player: Player): number {
    const P = this.level.platforms, from = this.lastSafe;
    if (!this.takeoff.valid || this.touchedOther || on < from + 2) return 0;
    for (let k = from + 1; k < on; k++) if (P[k].mover || P[k].works || P[k].gadget) return 0;
    if (P[from].gadget || P[from].mover) return 0;                  // launched / carried: not your own jump
    const flown = Math.hypot(player.pos.x - this.takeoff.x, player.pos.z - this.takeoff.z);
    return flown >= SKIP_MIN_FLIGHT ? on - from - 1 : 0;
  }

  constructor(private level: Level, private mode: string) {
    this.best = bestTimeFor(level.def.id, mode);
    this.killY = level.bounds.min.y - 10;
  }

  reset(): void {
    this.time = 0;
    this.started = false;
    this.finished = false;
    this.lastOn = -1;
    this.lastSafe = 0;
    this.lastCheckpoint = 0;
    this.furthest = 0;
    this.skips = 0;
    this.takeoff.valid = false;
    this.touchedOther = false;
  }

  /** Index of the platform the player is standing on, or -1. */
  standingOn(player: Player): number {
    if (!player.grounded) return -1;
    const p = player.pos, r = PLAYER.radius;
    for (const c of this.level.platforms) {
      if (Math.abs(p.y - c.top) < 0.02 &&
          p.x > c.minX - r && p.x < c.maxX + r && p.z > c.minZ - r && p.z < c.maxZ + r) return c.index;
    }
    return -1;
  }

  update(dt: number, player: Player): void {
    const on = this.standingOn(player);

    if (on >= 0) {
      const c = this.level.platforms[on];
      // landed further on than the next platform, in one long jump, further than ever before: a skip!
      if (this.started && !this.finished && on > this.furthest) {
        const n = this.skipped(on, player);
        if (n > 0) { this.skips += n; this.onSkip(n); }
      }
      if (on > this.furthest) this.furthest = on;
      this.lastSafe = on;
      this.touchedOther = false;
      this.takeoff.valid = false;
      if (c.cp > 0 && on > this.lastCheckpoint && !c.finish) {
        this.lastCheckpoint = on;
        this.onMessage('Checkpoint<small>fall and you come back here</small>', false);
      }
      if (on === 0 && this.finished) this.reset();
      if (c.finish && this.started && !this.finished) this.finish();
    }

    // leaving a platform: remember where the jump started; standing on anything else spoils the skip
    if (on < 0 && this.lastOn >= 0 && !player.grounded) { this.takeoff.x = player.pos.x; this.takeoff.z = player.pos.z; this.takeoff.valid = true; }
    if (on < 0 && player.grounded) this.touchedOther = true;     // (wall runs and rails are fine: you're still in the air)

    // the timer starts when you leave the start pad and resets if you go back to it
    if (on === 0 && !this.finished) { this.started = false; this.time = 0; }
    if (!this.started && !this.finished && this.lastOn === 0 && on !== 0) this.started = true;
    this.lastOn = on;

    // fell off the level: start it again
    if (player.pos.y < this.killY) { this.onFall(); return; }

    if (this.started && !this.finished) this.time += dt;
  }

  private finish(): void {
    this.finished = true;
    const isBest = this.best === null || this.time < this.best;
    if (isBest) {
      this.best = this.time;
      if (this.record) try { localStorage.setItem(bestKey(this.level.def.id, this.mode), String(this.time)); } catch { /* ignore */ }
    }
    const skipped = this.skips ? ` · ${this.skips} skipped` : '';
    this.onMessage(`Finish ${formatTime(this.time)}<small>${isBest ? 'new best!' : `best ${formatTime(this.best!)}`}${skipped}</small>`, true);
    this.onFinish(this.time, isBest);
  }
}
