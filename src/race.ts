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
      this.lastSafe = on;
      if (on === 0 && this.finished) this.reset();
      if (c.finish && this.started && !this.finished) this.finish();
    }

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
    this.onMessage(`Finish ${formatTime(this.time)}<small>${isBest ? 'new best!' : `best ${formatTime(this.best!)}`}</small>`, true);
    this.onFinish(this.time, isBest);
  }
}
