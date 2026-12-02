// ============================================================================
// route.ts — can a map be finished? (the level editor's "Check route", and the
// self-test for the built-in map levels)
//
// It searches the map tile by tile using only moves the player can really do,
// worked out from the player's own numbers (abilities.ts), with a safety margin:
//   walk     onto the next tile (stepping down any height, up 1 step)
//   hop      up 2 steps (1 m)            climb  up 3-4 steps with a double jump
//   jump     straight over spikes (single or double jump, with a run-up)
//   wallRun  along a wall over spikes   duct   wall-jump down a 2-wide spike corridor
//   pad      a jump pad up to a higher floor nearby
//   rocket   a rocket jump (from any plain floor), up 5-6 steps (too high for a double jump)
//   blast    through a cracked wall (shoot it first)       gate   through a gate (shoot its switch)
// Spike traps count as floor you can cross (wait for them to go down), and
// enemies are ignored (you can always shoot them). The result is the route
// as a list of moves, which the self-test robot then plays for real.
// ============================================================================

import { jumpArc, wallRunReach } from './abilities';
import { PLAYER } from './config';
import { Grid, MapDef, TILE, STEP, LOW, Cell } from './tilemap';

export type MoveKind = 'walk' | 'hop' | 'climb' | 'jump' | 'double' | 'wallRun' | 'duct' | 'pad' | 'rocket' | 'blast' | 'gate';
export interface Move {
  kind: MoveKind;
  from: [number, number];
  to: [number, number];
  /** direction (tiles) */
  dir: [number, number];
  /** wall runs: which side the wall is on (+1 right of the direction, -1 left) */
  side?: number;
}
export interface RouteResult {
  ok: boolean;
  /** the route, start to finish (if ok) */
  moves: Move[];
  /** every tile you can reach (for the editor to shade) */
  reached: Set<number>;
  /** a short explanation */
  message: string;
}

/** How much of each move's full reach the checker allows (a margin so a normal player can do it). */
const MARGIN = 0.85;
const DIRS: [number, number][] = [[0, -1], [1, 0], [0, 1], [-1, 0]];

/** Can you stand here? (open and not spikes) */
const standable = (c: Cell | null): c is Cell => !!c && c.kind !== 'wall' && c.kind !== 'spikes';
/** Is this a deadly tile you have to get over? (spikes; traps you can time) */
const deadly = (c: Cell | null): boolean => !!c && c.kind === 'spikes';

export function checkRoute(map: MapDef): RouteResult {
  const g = new Grid(map);
  const s = g.find('S'), f = g.find('F');
  if (s.length !== 1 || !f.length) return { ok: false, moves: [], reached: new Set(), message: s.length !== 1 ? 'needs exactly one start (S)' : 'needs a finish (F)' };
  const S = PLAYER.sprintSpeed;
  const key = (x: number, y: number): number => y * g.w + x;
  // (the cheapest route, not just the fewest moves: a tile beside a wall costs a little more, beside a spiked
  //  wall a lot more, so the route keeps to the middle of the room like a sensible player)
  const came = new Map<number, Move | null>();
  const cost = new Map<number, number>();
  const done = new Set<number>();
  const q: { c: number; t: [number, number] }[] = [{ c: 0, t: s[0] }];
  came.set(key(...s[0]), null); cost.set(key(...s[0]), 0);
  const goal = new Set(f.map(([x, y]) => key(x, y)));
  let end = -1;
  const tileCost = (x: number, y: number): number => {
    let c = 1;
    for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
      const n = g.at(x + ox, y + oy);
      if (!n || n.kind === 'wall') c += n?.ch === 'k' ? 3 : 0.3;
    }
    return c;
  };
  let from = 0;                                                  // (the cost of the tile being expanded)

  /** headroom over a stretch of tiles (for jumps): the lowest ceiling minus the highest floor */
  const headroom = (tiles: Cell[]): number => Math.min(...tiles.map((c) => g.ceilAt(c))) - Math.max(...tiles.map((c) => g.top(c)));

  const tryMove = (m: Move): void => {
    const k = key(...m.to);
    const c = from + tileCost(...m.to) + (m.kind === 'walk' ? 0 : 1);
    if (done.has(k) || c >= (cost.get(k) ?? Infinity)) return;
    came.set(k, m); cost.set(k, c);
    // (a little sorted list: maps are small)
    let i = q.length;
    while (i > 0 && q[i - 1].c > c) i--;
    q.splice(i, 0, { c, t: m.to });
  };

  while (q.length) {
    const item = q.shift()!, [x, y] = item.t;
    if (done.has(key(x, y)) || item.c > (cost.get(key(x, y)) ?? Infinity)) continue;
    done.add(key(x, y));
    from = item.c;
    const here = g.at(x, y)!;
    // (the first finish found is the nearest; keep searching so `reached` shows everywhere you can get to)
    if (goal.has(key(x, y)) && end < 0) end = key(x, y);
    const top = g.top(here);
    for (const [dx, dy] of DIRS) {
      const dir: [number, number] = [dx, dy];
      // ---- next tile: walk / hop / climb (not up into a low tunnel from below its floor... a low ceiling limits a climb)
      const n = g.at(x + dx, y + dy);
      if (standable(n)) {
        const rise = Math.round((g.top(n) - top) / STEP);
        const room = Math.min(g.ceilAt(here), g.ceilAt(n)) - Math.max(top, g.top(n));
        let kind: MoveKind | null = rise <= 1 ? (rise <= 0 ? 'walk' : 'hop') : rise <= 2 ? 'hop' : rise <= 4 ? 'climb' : null;
        const needs = kind === 'climb' ? PLAYER.height + 0.6 : kind === 'hop' ? PLAYER.height : 1.05;   // (room to get up there)
        if (n.kind === 'crack') kind = kind === 'walk' ? 'blast' : null;   // (a cracked wall: shoot it, then walk in: never climb into one)
        if (kind === 'walk' && n.ch === 'g') kind = 'gate';
        if (kind && room >= needs) tryMove({ kind, from: [x, y], to: [x + dx, y + dy], dir });
        // a rocket jump (anywhere on plain floor), up a wall too high to climb
        if (here.kind === 'floor' && rise >= 5 && rise <= 6 && g.ceilAt(n) - g.top(n) > 2.2 && g.ceilAt(here) - top > rise * STEP + 2.5)
          tryMove({ kind: 'rocket', from: [x, y], to: [x + dx, y + dy], dir });
      }
      // ---- straight jumps over spikes: k spike tiles, then somewhere to land
      const runUp = standable(g.at(x - dx, y - dy)) || here.kind === 'floor';
      for (let k = 1; k <= 7 && runUp; k++) {
        const mid: Cell[] = [];
        let ok = true;
        for (let i = 1; i <= k; i++) { const c = g.at(x + dx * i, y + dy * i); if (!c || !deadly(c)) { ok = false; break; } mid.push(c); }
        if (!ok) break;
        const land = g.at(x + dx * (k + 1), y + dy * (k + 1));
        if (!standable(land)) continue;
        const rise = g.top(land) - top, dist = k * TILE + 0.3;
        const room = headroom([here, ...mid, land]);
        if (dist <= jumpArc(S, rise).reach * MARGIN && room > 2.4) tryMove({ kind: 'jump', from: [x, y], to: [x + dx * (k + 1), y + dy * (k + 1)], dir });
        else if (dist <= jumpArc(S, rise, true).reach * MARGIN && room > 3.2) tryMove({ kind: 'double', from: [x, y], to: [x + dx * (k + 1), y + dy * (k + 1)], dir });
      }
      // ---- wall runs: spikes with a wall alongside the whole way (one side), landing no higher than the start
      for (const side of [1, -1]) {
        const sx = -dy * side, sy = dx * side;                     // (right of the direction: (-dy, dx))
        for (let k = 2; k <= 10; k++) {
          let ok = true;
          for (let i = 1; i <= k; i++) {
            const c = g.at(x + dx * i, y + dy * i), w = g.at(x + dx * i + sx, y + dy * i + sy);
            const wallOk = !w || (w.kind === 'wall' && w.ch !== 'k') || (w.kind !== 'wall' && g.top(w) > top + 2.5);   // (not a spiked wall!)
            if (!c || !deadly(c) || !wallOk) { ok = false; break; }
          }
          if (!ok) break;
          const land = g.at(x + dx * (k + 1), y + dy * (k + 1));
          if (!standable(land)) continue;
          const rise = g.top(land) - top, dist = k * TILE + 0.3;
          if (rise <= 0.01 && dist <= wallRunReach(rise, true) * MARGIN && g.ceilAt(here) - top > 3.5)
            tryMove({ kind: 'wallRun', from: [x, y], to: [x + dx * (k + 1), y + dy * (k + 1)], dir, side });
        }
      }
      // ---- ducts: a 2-wide spike corridor between two walls (bounce wall to wall), landing no higher
      for (const side of [1, -1]) {
        const sx = -dy * side, sy = dx * side;
        for (let k = 3; k <= 16; k++) {
          let ok = true;
          for (let i = 1; i <= k; i++) {
            const a = g.at(x + dx * i, y + dy * i), b = g.at(x + dx * i + sx, y + dy * i + sy);
            const wa = g.at(x + dx * i - sx, y + dy * i - sy), wb = g.at(x + dx * i + 2 * sx, y + dy * i + 2 * sy);
            const isWall = (c: Cell | null): boolean => !c || (c.kind === 'wall' && c.ch !== 'k');
            if (!a || !b || !deadly(a) || !deadly(b) || !isWall(wa) || !isWall(wb)) { ok = false; break; }
          }
          if (!ok) break;
          const land = g.at(x + dx * (k + 1), y + dy * (k + 1));
          if (!standable(land)) continue;
          if (g.top(land) - top <= 0.01 && k * TILE < 25 && g.ceilAt(here) - top > 3.5)
            tryMove({ kind: 'duct', from: [x, y], to: [x + dx * (k + 1), y + dy * (k + 1)], dir, side });
        }
      }
    }
    // ---- a jump pad: up to any floor nearby (within 3 tiles), up to 5 m higher
    if (here.ch === 'p') {
      for (let oy = -3; oy <= 3; oy++) for (let ox = -3; ox <= 3; ox++) {
        if (!ox && !oy) continue;
        const c = g.at(x + ox, y + oy);
        if (!standable(c) || c.kind === 'low') continue;
        const rise = g.top(c) - top;
        if (rise > 0 && rise <= 5 && g.ceilAt(c) - g.top(c) > 2.5 && g.ceilAt(here) - top > rise + 3)
          tryMove({ kind: 'pad', from: [x, y], to: [x + ox, y + oy], dir: [Math.sign(ox), Math.sign(oy)] as [number, number] });
      }
    }
  }

  const reached = new Set(came.keys());
  if (end < 0) {
    return { ok: false, moves: [], reached, message: `the finish can't be reached (got to ${reached.size} tiles: the shaded part)` };
  }
  const moves: Move[] = [];
  for (let k = end; came.get(k); ) { const m = came.get(k)!; moves.unshift(m); k = key(...m.from); }
  return { ok: true, moves, reached, message: `OK: ${moves.length} moves to the finish` };
}

/** (exported for the editor's legend) */
export const ROUTE_LIMITS = { LOW, TILE, STEP };
