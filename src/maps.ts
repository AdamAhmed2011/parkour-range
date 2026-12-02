// ============================================================================
// maps.ts — the ten indoor levels of World 5, drawn as tile maps (tilemap.ts).
//
// Every level is a chain of ROOMS joined by doorways, and every room is one
// challenge. Each one is painted with rectangles (Paint) instead of typed out
// tile by tile: rect() fills an area with a tile type and a floor height (in
// 0.5 m steps). The result is an ordinary MapDef, the same thing the level
// editor saves, so any of these can be opened in the editor and changed.
//
// Design (see docs/indoor-levels.md): one idea per level — introduce it,
// develop it, twist it, then a fast finish. The rocket launcher is a tool all
// the way through: blow open cracked walls, shoot switches to open gates,
// rocket-jump from the orange rocket spots up walls too high to climb, and
// shoot turrets and chasers. The numbers (1 tile = 1.5 m, 1 step = 0.5 m):
//   hop up 2 steps; climb (double jump) up 3-4; rocket jump up 5-6 (anywhere: jump, fire at your feet)
// Every level climbs through the building, story by story (about 4 m each): towers of ledges, rocket
// walls, balconies over arenas.
//   jump over 1-3 tiles of spikes; double jump over 4 (with a run-up)
//   wall-run past 8 tiles of spikes (landing 2 steps lower); wall-jump down a 2-wide duct
//   slide under low ceilings and drones; jump over saws
// The rooms are dangerous places: turrets that shoot when they see you, chasers that roll after you,
// drones and saws, and walls covered in spikes (pick the other wall to run along).
// Every map is checked by the route checker (route.ts) and played by the robot.
// ============================================================================

import type { MapDef } from './tilemap';
import { heightChar } from './tilemap';
import { checkRoute } from './route';

/** Paint a map with rectangles. Everything starts as wall, height 0. */
class Paint {
  private t: string[][];
  private hgt: number[][];
  private signs: NonNullable<MapDef['signs']> = [];
  constructor(readonly w: number, readonly h: number) {
    this.t = Array.from({ length: h }, () => Array(w).fill('#'));
    this.hgt = Array.from({ length: h }, () => Array(w).fill(0));
  }
  /** fill x0..x1, y0..y1 (inclusive) with a tile, at a height (steps; undefined = keep) */
  rect(x0: number, y0: number, x1: number, y1: number, ch: string, height?: number): this {
    for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) {
      if (x < 0 || y < 0 || x >= this.w || y >= this.h) throw new Error(`paint outside the map at ${x},${y}`);
      this.t[y][x] = ch;
      if (height !== undefined) this.hgt[y][x] = height;
    }
    return this;
  }
  /** a room: floor from x0..x1, y0..y1 at a height */
  room(x0: number, y0: number, x1: number, y1: number, height: number): this { return this.rect(x0, y0, x1, y1, '.', height); }
  /** one tile */
  at(x: number, y: number, ch: string, height?: number): this { return this.rect(x, y, x, y, ch, height); }
  sign(x: number, y: number, title: string, text: string): this { this.signs.push({ x, y, title, text }); return this; }
  /**
   * Scatter spikes over the walls, in patches of 1-3 tiles, so you can't just wall-run anywhere.
   * The walls you're MEANT to run along (beside spike pits and ducts) stay clean, and so do walls
   * with a turret, a switch or a cracked wall on them. `amount` = the share of walls that start a
   * patch; `seed` makes it the same every time.
   */
  spikeWalls(amount: number, seed: number): this {
    let a = seed >>> 0;
    const rnd = (): number => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const tile = (x: number, y: number): string => (x < 0 || y < 0 || x >= this.w || y >= this.h ? '#' : this.t[y][x]);
    const open = (ch: string): boolean => !'#tTkb'.includes(ch);
    const D = [[0, -1], [1, 0], [0, 1], [-1, 0]];
    // (and round the main route: a spike you can't avoid on the way isn't fair: the side rooms, the arenas
    //  and the other ways round are where the spikes are)
    const route = checkRoute(this.done()), keep = new Set<number>();
    const guard = (x: number, y: number, r: number): void => { for (let oy = -r; oy <= r; oy++) for (let ox = -r; ox <= r; ox++) keep.add((y + oy) * this.w + x + ox); };
    for (const m of route.moves) {
      const r = m.kind === 'walk' ? 1 : 3;                   // (a jump, a run or a rocket: you land fast, and may slide on)
      const n = Math.max(Math.abs(m.to[0] - m.from[0]), Math.abs(m.to[1] - m.from[1]));
      for (let k = 0; k <= n; k++) guard(Math.round(m.from[0] + ((m.to[0] - m.from[0]) * k) / Math.max(1, n)), Math.round(m.from[1] + ((m.to[1] - m.from[1]) * k) / Math.max(1, n)), r);
    }
    const candidate = (x: number, y: number): boolean => {
      if (tile(x, y) !== '#' || keep.has(y * this.w + x)) return false;
      const n = D.map(([dx, dy]) => tile(x + dx, y + dy));
      // (round a spike pit or a duct, and the run-up to it: that's a wall you're meant to run along)
      for (let oy = -4; oy <= 4; oy++) for (let ox = -4; ox <= 4; ox++) if (tile(x + ox, y + oy) === '^') return false;
      return n.some(open);
    };
    const placed: [number, number][] = [];
    for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) {
      if (!candidate(x, y) || rnd() > amount) continue;
      // a patch along the wall: 1-3 tiles in a line
      const horizontal = open(tile(x, y - 1)) || open(tile(x, y + 1));
      const len = 1 + Math.floor(rnd() * 3);
      for (let k = 0; k < len; k++) {
        const px = horizontal ? x + k : x, py = horizontal ? y : y + k;
        if (candidate(px, py)) { this.t[py][px] = 'k'; placed.push([px, py]); }
      }
    }
    // the spikes may have changed which way is best: clear any that ended up beside the new route (until settled)
    for (let pass = 0; pass < 4; pass++) {
      const r2 = checkRoute(this.done()), near = new Set<number>();
      for (const m of r2.moves) {
        const r = m.kind === 'walk' ? 1 : 3, n = Math.max(Math.abs(m.to[0] - m.from[0]), Math.abs(m.to[1] - m.from[1]));
        for (let k = 0; k <= n; k++) {
          const cx = Math.round(m.from[0] + ((m.to[0] - m.from[0]) * k) / Math.max(1, n)), cy = Math.round(m.from[1] + ((m.to[1] - m.from[1]) * k) / Math.max(1, n));
          for (let oy = -r; oy <= r; oy++) for (let ox = -r; ox <= r; ox++) near.add((cy + oy) * this.w + cx + ox);
        }
      }
      const clash = placed.filter(([x, y]) => this.t[y][x] === 'k' && near.has(y * this.w + x));
      if (!clash.length) break;
      for (const [x, y] of clash) this.t[y][x] = '#';
    }
    return this;
  }
  done(o: { trapPeriod?: number } = {}): MapDef {
    return {
      w: this.w, h: this.h,
      tiles: this.t.map((r) => r.join('')),
      heights: this.hgt.map((r) => r.map(heightChar).join('')),
      signs: this.signs, ...o,
    };
  }
}

// ---------------------------------------------------------------- 5-1 ---
/** Entry: three rooms. Hop up and climb; jump the spikes; blow open a cracked wall. */
function entry(): MapDef {
  const P = new Paint(36, 24);
  // room 1: a step to hop, a wall to climb (double jump)
  P.room(1, 1, 8, 9, 0).rect(5, 1, 6, 9, '.', 2).rect(7, 1, 8, 9, '.', 6);
  P.rect(9, 4, 9, 5, '.', 6);                                // door
  // room 2: spikes to jump, then wider ones to double jump
  P.room(10, 1, 21, 9, 6).rect(12, 1, 13, 9, '^', 6).rect(16, 1, 19, 9, '^', 6).rect(14, 10, 15, 10, 'k');
  P.rect(22, 4, 22, 5, '.', 6);
  // room 3: a cracked wall right across it: shoot it, then drop down to the finish
  P.room(23, 1, 34, 9, 6).rect(27, 1, 27, 9, 'b', 6).rect(28, 1, 34, 9, '.', 0).rect(31, 1, 31, 9, '^', 0).at(35, 2, 't');
  // room 4 (down the stairwell): a two-story atrium. Rocket-jump up its tower, two walls high, under a turret
  P.rect(32, 10, 33, 10, '.', 0);
  P.room(23, 11, 34, 22, 0).rect(23, 17, 27, 22, '.', 6).rect(23, 11, 27, 16, '.', 12).at(35, 16, 't');
  // room 5 (the upper floor): a chaser, spikes, and a last climb
  P.rect(22, 12, 22, 13, '.', 12);
  P.room(8, 11, 21, 17, 12).at(15, 15, 'c').rect(16, 11, 17, 17, '^', 12).rect(8, 11, 11, 17, '.', 16);
  P.at(2, 5, 'S').at(11, 5, 'C').at(24, 5, 'C').at(33, 5, 'C').at(25, 13, 'C').at(9, 14, 'F');
  P.sign(29, 21, 'Rocket jump', 'Too high to climb? Jump, then fire at your feet (look down). It works anywhere.');
  P.sign(2, 1, 'Hop and climb', 'A low step: just jump. A higher one: jump, then jump again in the air.');
  P.sign(11, 1, 'Spikes', 'On the floor and on the red walls. Touch them and you go back to the last checkpoint.');
  P.sign(24, 1, 'Cracked wall', 'Shoot it with the rocket launcher (fire) to blow it open. Then mind the turret.');
  // ANOTHER WAY: out of the bottom of the tower, along a corridor of mines, and rocket-jump up into the last room
  P.rect(22, 20, 22, 21, '.', 6).room(8, 19, 21, 21, 6).at(17, 20, 'm').at(12, 21, 'm').at(14, 19, 'm');
  P.at(9, 18, '.', 12).at(35, 20, 'n');
  P.spikeWalls(0.08, 1000);
  return P.done();
}

// ---------------------------------------------------------------- 5-2 ---
/** Wall Runs: pit rooms too long to jump: run along the wall. A turret watches one; the last room is a rocket jump up. */
function wallRuns(): MapDef {
  const P = new Paint(40, 30);
  P.room(1, 1, 6, 6, 12).rect(7, 2, 7, 3, '.', 12);
  // room 2 and 3: spike pits, wall-run along either wall
  P.room(8, 1, 21, 6, 12).rect(10, 1, 17, 6, '^', 8).rect(18, 1, 21, 6, '.', 10).rect(22, 2, 22, 3, '.', 10);
  P.rect(10, 0, 17, 0, 'k');                                 // (this pit's north wall is spiked: run the south one)
  P.room(23, 1, 36, 6, 10).rect(25, 1, 32, 6, '^', 6).rect(33, 1, 36, 6, '.', 8).rect(34, 7, 35, 7, '.', 8);
  P.rect(25, 7, 32, 7, 'k');                                 // (and this one's south wall)
  // room 4: back the other way, under a turret's eye (shoot it first)
  P.room(23, 8, 36, 15, 8).rect(25, 8, 32, 15, '^', 4).rect(23, 8, 24, 15, '.', 6).at(28, 16, 't');
  P.rect(22, 13, 22, 14, '.', 6);
  // room 5: a wall too high to climb: rocket-jump from the orange spot
  P.room(8, 8, 21, 15, 6).rect(8, 8, 12, 15, '.', 12).at(13, 11, 'r').at(16, 13, 'c');
  // the long hall below: a wall run, a rocket wall up a story, another wall run to the finish
  P.rect(9, 16, 10, 16, '.', 12);
  P.room(8, 17, 38, 28, 12).rect(12, 17, 19, 28, '^', 8).rect(20, 17, 23, 28, '.', 10).rect(24, 17, 27, 28, '.', 16);
  P.rect(28, 17, 35, 28, '^', 12).rect(36, 17, 38, 28, '.', 14).at(22, 26, 'c').at(39, 22, 't');
  P.at(2, 3, 'S').at(34, 4, 'C').at(20, 13, 'C').at(9, 11, 'C').at(21, 20, 'C').at(37, 22, 'F');
  P.sign(2, 1, 'Wall run', 'Too far to jump? Sprint and jump next to the wall: you run along it. Not the spiked one!');
  P.sign(35, 9, 'Turret', 'It fires when it sees you. Shoot it first (fire).');
  P.sign(17, 8, 'Rocket jump', 'Stand on the orange spot, jump, and fire at your feet to fly up.');
  // ANOTHER WAY: skip the pits: a long side corridor with a drone, mines and a sniper (a fight, not a run)
  P.rect(2, 7, 5, 7, '.', 12).room(2, 8, 5, 26, 12).at(3, 11, 'd').at(3, 16, 'm').at(4, 21, 'm').at(0, 18, 'n');
  P.rect(6, 24, 7, 25, '.', 12);
  P.at(39, 26, 'n').at(30, 29, 'h');
  P.spikeWalls(0.22, 1077);
  return P.done();
}

// ---------------------------------------------------------------- 5-3 ---
/** Vent Crawl: rooms joined by low vents. Slide through, under drones, over saws; blow open a vent cover. */
function ventCrawl(): MapDef {
  const P = new Paint(37, 28);
  P.room(1, 1, 7, 6, 0);
  P.rect(8, 3, 12, 4, '_', 0);                               // vent 1
  P.room(13, 1, 22, 6, 0).at(16, 2, 'D').at(19, 5, 'D');     // drones: slide under them
  P.at(23, 3, 'b', 0).at(23, 4, 'b', 0).rect(24, 3, 27, 4, '_', 0);   // a vent with a cracked cover
  P.room(28, 1, 35, 12, 0).at(31, 4, 'o').at(31, 8, 'o').at(36, 6, 't');   // saws: jump them (a turret watches)
  P.rect(23, 10, 27, 11, '_', 0).rect(23, 9, 27, 9, 'k').rect(23, 12, 27, 12, 'k');   // vent 3: spiked sides, keep straight
  // last room: slide out of a tunnel, then straight into a jump
  P.room(8, 8, 22, 13, 0).rect(15, 8, 18, 13, '_', 0).rect(11, 8, 13, 13, '^', 0);
  // the pump room: drones over the floor, a wall to rocket up, a vent at the top, saws and a chaser
  P.rect(9, 14, 10, 14, '.', 0);
  P.room(1, 15, 22, 26, 0).at(6, 18, 'd').at(6, 23, 'd').rect(14, 15, 22, 26, '.', 6);
  P.rect(23, 20, 27, 21, '_', 6);
  P.room(28, 15, 35, 26, 6).at(31, 18, 'o').at(33, 22, 'c').rect(28, 24, 35, 26, '.', 10);
  P.at(2, 3, 'S').at(14, 3, 'C').at(33, 10, 'C').at(9, 10, 'C').at(16, 20, 'C').at(31, 25, 'F');
  P.sign(2, 1, 'Vents', 'Sprint, then slide (or crouch) to get through the low vents.');
  P.sign(14, 1, 'Drones', 'They fly at head height: slide under them.');
  P.sign(34, 1, 'Saws', 'They run along the floor: jump over them.');
  // ANOTHER WAY: a maintenance shaft straight down to the pump room: drones, mines and a heavy turret
  P.room(2, 7, 5, 14, 0).at(3, 9, 'd').at(4, 12, 'm').at(6, 11, 'h');
  P.at(11, 23, 'm').at(23, 17, 'n');
  P.spikeWalls(0.22, 1154);
  return P.done();
}

// ---------------------------------------------------------------- 5-4 ---
/** Rocket Lab: up and up: rocket-jump the walls you can't climb, then down a wall-run pit and up again. */
function rocketLab(): MapDef {
  const P = new Paint(30, 25);
  P.room(1, 1, 9, 7, 0).rect(7, 1, 9, 7, '.', 6).at(6, 4, 'r');            // room 1: the first rocket jump
  P.rect(10, 3, 10, 4, '.', 6);
  P.room(11, 1, 20, 7, 6).rect(13, 1, 14, 7, '^', 6).rect(17, 1, 20, 7, '.', 10);   // room 2: jump, then climb
  P.rect(21, 2, 21, 3, '.', 10);
  P.room(22, 1, 28, 10, 10).rect(22, 8, 28, 10, '.', 16).at(25, 7, 'r').at(29, 3, 't');   // room 3: a rocket jump to the balcony
  P.rect(25, 11, 26, 11, '.', 16);
  // room 4: down a pit, along the wall
  P.room(21, 12, 28, 23, 16).rect(21, 14, 28, 21, '^', 12).rect(21, 22, 28, 23, '.', 14).rect(29, 14, 29, 21, 'k');
  P.rect(20, 22, 20, 23, '.', 14);
  // room 5: a cracked wall, then the last rocket jump up to the finish
  P.room(1, 15, 19, 23, 14).rect(15, 15, 15, 23, 'b', 14).rect(1, 15, 5, 23, '.', 20).at(6, 19, 'r').at(10, 16, 'c').at(3, 24, 't');
  // the top floor: a chaser, spikes, a turret, and one more rocket wall
  P.rect(2, 14, 3, 14, '.', 20);
  P.room(1, 8, 19, 13, 20).at(10, 10, 'c').rect(7, 8, 8, 13, '^', 20).rect(15, 8, 19, 13, '.', 26).at(20, 11, 't');
  P.at(2, 4, 'S').at(8, 4, 'C').at(24, 4, 'C').at(25, 13, 'C').at(17, 19, 'C').at(2, 19, 'C').at(17, 10, 'F');
  P.sign(2, 1, 'Rocket jump', 'On the orange spot: jump, then fire at your feet straight away. Up you go!');
  P.at(0, 12, 'n').at(14, 20, 'm').at(29, 13, 'h');
  P.spikeWalls(0.22, 1231);
  return P.done();
}

// ---------------------------------------------------------------- 5-5 ---
/** Spike Works: spikes that come up and go down, saws, and a gate you open by shooting its switch. */
function spikeWorks(): MapDef {
  const P = new Paint(36, 28);
  P.room(1, 1, 6, 6, 0).rect(7, 2, 7, 3, '.', 0);
  // room 2: two traps in turn (cross one, wait on the safe strip, cross the next), then a long one
  P.room(8, 1, 20, 6, 0).rect(10, 1, 11, 6, 'x').rect(13, 1, 14, 6, 'X').rect(16, 1, 18, 6, 'x').rect(16, 0, 18, 0, 'k');
  P.rect(21, 2, 21, 3, '.', 0);
  // room 3: saws crossing, and a gate out: shoot the switch on the far wall
  P.room(22, 1, 34, 6, 0).at(25, 3, 'O').at(28, 4, 'O').at(31, 3, 'O').at(35, 3, 'T');
  P.rect(32, 7, 33, 7, 'g', 0);
  // room 4: spikes, or a lane of traps beside them
  P.room(22, 8, 34, 13, 0).rect(26, 8, 28, 11, '^', 0).rect(26, 12, 28, 13, 'x').at(23, 9, 'c');
  P.rect(21, 10, 21, 11, '.', 0);
  // room 5: everything, to the finish
  P.room(8, 8, 20, 13, 0).rect(18, 8, 19, 13, 'X').at(14, 10, 'O').rect(10, 8, 11, 13, '^', 0);
  // the factory floor: two lanes of traps, saws, a spike jump, then up onto the gantry under a turret
  P.rect(9, 14, 10, 14, '.', 0);
  P.room(1, 15, 34, 26, 0).rect(12, 15, 13, 26, 'x').rect(16, 15, 17, 26, 'X').at(20, 18, 'o').at(20, 23, 'o');
  P.rect(22, 15, 24, 26, '^', 0).rect(28, 15, 34, 26, '.', 6).at(35, 22, 't');
  P.at(2, 3, 'S').at(21, 3, 'C').at(33, 9, 'C').at(9, 10, 'C').at(26, 20, 'C').at(31, 20, 'F');
  P.sign(2, 1, 'Spike traps', 'They come up and go down. Wait until they are down, then go!');
  P.sign(23, 1, 'Switch', 'The gate is locked: shoot the switch on the far wall to open it.');
  // ANOTHER WAY: the back corridor down to the factory floor: saws, traps and a heavy turret (no gate to open)
  P.room(2, 7, 5, 14, 0).at(3, 9, 'o').rect(2, 11, 5, 11, 'x').at(6, 13, 'h').at(4, 13, 'm');
  P.at(35, 17, 'n').at(30, 24, 'm');
  P.spikeWalls(0.22, 1308);
  return P.done({ trapPeriod: 2.4 });
}

// ---------------------------------------------------------------- 5-6 ---
/** Security: turrets watch the halls. Hide behind pillars, shoot them, open the gate, then run past the last ones. */
function security(): MapDef {
  const P = new Paint(36, 32);
  P.room(1, 1, 6, 7, 4).rect(7, 3, 7, 4, '.', 4);
  // the long hall: pillars for cover, a drone, a turret at the end, a gate out (its switch is on the north wall)
  P.room(8, 1, 25, 7, 4).rect(12, 3, 12, 4, '#').rect(18, 5, 18, 6, 'k').rect(22, 2, 22, 3, '#');
  P.at(15, 4, 'D').at(26, 4, 't').at(16, 0, 'T');
  P.rect(23, 8, 24, 8, 'g', 4);
  // the last hall: a wall run past two more turrets
  P.room(8, 9, 25, 15, 4).rect(12, 9, 19, 15, '^', 0).rect(8, 9, 11, 15, '.', 2);
  P.at(7, 12, 't').at(16, 16, 't');
  // the atrium: pillars, three turrets and a chaser; climb a story, then rocket up to the balcony
  P.rect(9, 16, 10, 16, '.', 2);
  P.room(1, 17, 34, 30, 2).rect(12, 20, 12, 21, '#').rect(18, 25, 18, 26, 'k').rect(8, 27, 9, 27, '#');
  P.rect(24, 17, 27, 30, '.', 6).rect(28, 17, 34, 30, '.', 12);
  P.at(0, 23, 't').at(20, 31, 't').at(35, 25, 't').at(16, 28, 'd').at(20, 22, 'c');
  P.at(2, 4, 'S').at(24, 4, 'C').at(23, 12, 'C').at(9, 12, 'C').at(25, 20, 'C').at(31, 20, 'F');
  P.sign(2, 1, 'Turrets', 'When one sees you it fires. Keep a pillar between you, or shoot it (fire).');
  P.sign(9, 1, 'Locked', 'The gate out opens when you shoot the switch on the wall.');
  // ANOTHER WAY: the sniper alley up the east side, and a rocket jump onto the atrium balcony
  P.rect(26, 1, 26, 2, '.', 4).room(27, 1, 34, 15, 4).rect(27, 13, 34, 15, '.', 10).rect(30, 16, 31, 16, '.', 12);
  P.at(35, 4, 'n').at(35, 10, 'n').at(30, 7, 'm').at(32, 3, 'm');
  P.at(0, 28, 'h');
  P.spikeWalls(0.22, 1385);
  return P.done();
}

// ---------------------------------------------------------------- 5-7 ---
/** The Hunt: chasers roll after you when they see you. They can't climb or cross spikes: get up, get over, or shoot. */
function theHunt(): MapDef {
  const P = new Paint(34, 30);
  P.room(1, 1, 7, 7, 0).rect(8, 3, 8, 4, '.', 0);
  P.room(9, 1, 20, 7, 0).at(16, 2, 'c').rect(18, 1, 20, 7, '.', 4);        // climb out of its reach
  P.rect(21, 3, 21, 4, '.', 4);
  P.room(22, 1, 32, 7, 4).at(26, 2, 'c').at(26, 6, 'c').rect(29, 1, 30, 7, '^', 4);   // spikes they won't cross
  P.rect(31, 8, 32, 8, '.', 4);
  // the arena: three chasers; the way out is a rocket jump up the far wall
  P.room(8, 9, 32, 16, 4).at(24, 12, 'c').at(18, 10, 'c').at(18, 15, 'c').rect(8, 9, 12, 16, '.', 10).at(13, 12, 'r');
  P.rect(20, 12, 21, 13, 'k');                               // a spiked block in the middle: don't get pinned against it
  // the second arena, a story up: four chasers, a spiked block, and a rocket wall out
  P.rect(9, 17, 10, 17, '.', 10);
  P.room(1, 18, 32, 28, 10).at(10, 22, 'c').at(16, 26, 'c').at(20, 20, 'c').at(23, 25, 'c').rect(14, 22, 15, 23, 'k');
  P.rect(26, 18, 32, 28, '.', 16).at(33, 23, 't');
  P.at(2, 4, 'S').at(10, 4, 'C').at(23, 4, 'C').at(31, 10, 'C').at(9, 12, 'C').at(8, 20, 'C').at(29, 23, 'F');
  P.sign(2, 1, 'Chasers', "They roll after you when they see you, but they can't climb or cross spikes.");
  P.sign(31, 15, 'Way out', 'The ledge is too high to climb: rocket-jump from the orange spot. Or shoot them first.');
  // ANOTHER WAY: the climbing shaft (rocket jump, then climb): the chasers can't follow you up it
  P.rect(2, 8, 5, 11, '.', 0).rect(2, 12, 5, 14, '.', 5).rect(2, 15, 5, 17, '.', 9).at(2, 10, 'm').at(6, 10, 'n');
  P.at(33, 14, 'h').at(12, 26, 'm').at(26, 20, 'm');
  P.spikeWalls(0.22, 1462);
  return P.done();
}

// ---------------------------------------------------------------- 5-8 ---
/** Ductwork: rooms joined by narrow ducts full of spikes: bounce from wall to wall down them. */
function ductwork(): MapDef {
  const P = new Paint(40, 26);
  P.room(1, 1, 5, 5, 14);
  P.rect(6, 2, 15, 3, '^', 13);                              // duct 1: across
  P.room(16, 1, 20, 5, 13).at(21, 3, 't');
  P.rect(17, 6, 18, 15, '^', 12);                            // duct 2: down
  P.room(16, 16, 20, 20, 12).at(21, 18, 't');
  P.rect(6, 17, 15, 18, '^', 11);                            // duct 3: back across
  P.room(1, 16, 5, 20, 11);
  P.rect(2, 21, 3, 21, '.', 11);
  // the last room: a cracked wall, then a wall run to the finish
  P.room(1, 22, 24, 24, 11).rect(8, 22, 8, 24, 'b', 11).rect(12, 22, 19, 24, '^', 9).rect(20, 22, 24, 24, '.', 9).rect(12, 25, 19, 25, 'k').at(4, 23, 'c');
  // the tower: up three stories (rocket, climb, rocket) past turrets and a chaser
  P.rect(25, 23, 25, 23, '.', 9);
  P.room(26, 1, 38, 24, 9).rect(26, 14, 38, 19, '.', 15).rect(26, 8, 38, 13, '.', 19).rect(26, 1, 38, 7, '.', 25);
  P.at(39, 16, 't').at(39, 4, 't').at(32, 10, 'c');
  P.at(2, 3, 'S').at(18, 3, 'C').at(18, 18, 'C').at(3, 18, 'C').at(22, 23, 'C').at(32, 16, 'C').at(32, 3, 'F');
  P.sign(2, 1, 'Ducts', 'Jump at one wall, then press jump on each wall to bounce to the other. Keep going!');
  P.at(39, 12, 'n').at(30, 21, 'm').at(36, 6, 'm').at(25, 12, 'h');
  P.spikeWalls(0.22, 1539);
  return P.done();
}

// ---------------------------------------------------------------- 5-9 ---
/** Demolition: blow your way through: cracked walls, rocket jumps, a switch and gate, and something chasing you. */
function demolition(): MapDef {
  const P = new Paint(38, 30);
  P.room(1, 1, 7, 8, 0).at(8, 4, 'b', 0).at(8, 5, 'b', 0);                   // shoot your way out
  P.room(9, 1, 20, 8, 0).rect(17, 1, 20, 8, '.', 6).at(16, 4, 'r').at(13, 0, 't');   // rocket up, under a turret
  P.rect(21, 2, 21, 3, '.', 6);
  P.room(22, 1, 36, 8, 6).at(29, 0, 'T').at(30, 5, 'c').rect(33, 9, 34, 9, 'g', 6);
  // a pit to wall-run, back the other way
  P.room(22, 10, 36, 16, 6).rect(25, 10, 32, 16, '^', 2).rect(22, 10, 24, 16, '.', 4).rect(25, 17, 32, 17, 'k');
  P.rect(21, 14, 21, 15, '.', 4);
  P.room(1, 10, 20, 16, 4).rect(12, 10, 12, 16, 'b', 4).rect(1, 10, 4, 16, '.', 10).at(5, 13, 'r').at(8, 11, 'c').at(0, 12, 't');
  // the last hall: cracked walls, a gate, chasers and turrets, and a rocket wall up to the finish
  P.rect(2, 17, 3, 17, '.', 10);
  P.room(1, 18, 36, 28, 10).rect(9, 18, 9, 28, 'b', 10).rect(18, 18, 18, 28, 'b', 10).rect(24, 18, 24, 27, '#').at(24, 28, 'g', 10);
  P.at(23, 29, 'T').at(14, 22, 'c').at(21, 25, 'c').at(37, 21, 't').rect(30, 18, 36, 28, '.', 16);
  P.at(2, 4, 'S').at(10, 4, 'C').at(23, 4, 'C').at(34, 11, 'C').at(19, 13, 'C').at(2, 13, 'C').at(5, 22, 'C').at(33, 23, 'F');
  P.sign(2, 1, 'Demolition', 'Walls in the way? Blow them up. Too high? Rocket-jump. Locked? Shoot the switch.');
  // ANOTHER WAY: blast through the floor of the first room, straight down into the lower hall
  P.at(2, 9, 'b', 0).at(3, 9, 'b', 0).at(0, 15, 'n').at(30, 2, 'm').at(37, 24, 'h').at(5, 24, 'm');
  P.spikeWalls(0.22, 1616);
  return P.done();
}

// --------------------------------------------------------------- 5-10 ---
/** Lockdown: the finale. Everything, in eight rooms. */
function lockdown(): MapDef {
  const P = new Paint(40, 34);
  P.room(1, 1, 6, 6, 16).rect(7, 2, 7, 3, '.', 16);
  P.room(8, 1, 20, 6, 16).rect(10, 1, 11, 6, 'x').rect(13, 1, 14, 6, 'X').at(17, 3, 'D');
  P.rect(21, 2, 21, 3, '.', 16);
  P.room(22, 1, 38, 6, 16).rect(24, 1, 31, 6, '^', 12).rect(32, 1, 38, 6, '.', 14).at(35, 0, 't').rect(24, 0, 31, 0, 'k');
  P.rect(35, 7, 36, 14, '^', 13);                            // a duct down
  P.room(8, 15, 38, 18, 13).at(28, 16, 'c').at(24, 17, 'c').rect(18, 15, 21, 18, '.', 17).rect(8, 15, 17, 18, '.', 17);
  P.at(14, 16, 'O').rect(11, 15, 11, 18, 'b', 17);
  P.rect(7, 16, 7, 17, '.', 17);
  P.room(1, 15, 6, 22, 17).rect(1, 20, 6, 22, '.', 23).at(3, 19, 'r').at(7, 20, 't').at(5, 16, 'c');
  // the gauntlet: a wall run, traps, a chaser and turrets, then the last rocket wall
  P.rect(2, 23, 3, 23, '.', 23);
  P.room(1, 24, 38, 32, 23).rect(8, 24, 15, 32, '^', 19).rect(16, 24, 21, 32, '.', 21);
  P.rect(24, 24, 25, 32, 'x').at(28, 28, 'c').rect(31, 24, 38, 32, '.', 27).at(39, 26, 't').at(20, 33, 't');
  P.at(2, 3, 'S').at(9, 3, 'C').at(33, 3, 'C').at(36, 16, 'C').at(16, 17, 'C').at(3, 21, 'C').at(18, 28, 'C').at(35, 28, 'F');
  P.sign(2, 1, 'Lockdown', 'Everything at once. Shoot what shoots, outrun what chases, blow up what blocks you.');
  // ANOTHER WAY: the sniper gallery under the first hall, instead of the pit and the duct
  P.rect(3, 7, 4, 7, '.', 16).room(1, 8, 20, 13, 16).at(21, 10, 'n').at(0, 11, 'n').at(10, 10, 'm').at(15, 12, 'm');
  P.rect(8, 14, 9, 14, '.', 17).at(10, 7, 'h').at(39, 30, 'h').at(20, 28, 'm');
  P.spikeWalls(0.22, 1693);
  return P.done();
}

export const MAPS: { id: string; name: string; intro: string[]; map: () => MapDef }[] = [
  { id: 'entry', name: 'Entry', intro: ['No platforms in here: rooms, walls, steps and spikes.', 'Hop, climb, jump, and blow your way to the green beacon.'], map: entry },
  { id: 'wallruns', name: 'Wall Runs', intro: ['Rooms full of spikes, too long to jump.', 'Sprint, jump at the wall and run along it.'], map: wallRuns },
  { id: 'vents', name: 'Vent Crawl', intro: ['Rooms joined by low vents.', 'Slide through, under the drones; jump the saws.'], map: ventCrawl },
  { id: 'rocketlab', name: 'Rocket Lab', intro: ['Walls too high to climb.', 'Rocket-jump from the orange spots.'], map: rocketLab },
  { id: 'spikeworks', name: 'Spike Works', intro: ['Spike traps that come up and go down, and saw blades.', 'Watch the rhythm, then go.'], map: spikeWorks },
  { id: 'security', name: 'Security', intro: ['Turrets fire when they can see you.', 'Use the pillars for cover, and shoot them first.'], map: security },
  { id: 'hunt', name: 'The Hunt', intro: ['Chasers roll after you when they see you.', "They can't climb or cross spikes: get away, or shoot them."], map: theHunt },
  { id: 'ductwork', name: 'Ductwork', intro: ['Rooms joined by narrow ducts full of spikes:', 'bounce from wall to wall all the way down them.'], map: ductwork },
  { id: 'demolition', name: 'Demolition', intro: ['Blow your way through.', 'Cracked walls, rocket jumps and a locked gate.'], map: demolition },
  { id: 'lockdown', name: 'Lockdown', intro: ['The finale: everything at once.', 'Good luck.'], map: lockdown },
];
