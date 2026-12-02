// ============================================================================
// maprobot.ts — the self-test robot for MAP levels (World 5 and editor levels).
//
// The route checker (route.ts) finds the way to the finish as a list of moves.
// This turns each move (and each straight stretch of walking between them)
// into a section the ordinary robot (robot.ts) can play: a stand-in "from"
// area behind it (room for a run-up) and a "to" area to land on. Then the
// robot plays it for real, with the real physics. On the way it also deals
// with what a map can throw at it (mapHazards): it waits for spike traps to go
// down, slides under drones, jumps saws, and shoots turrets and chasers first.
// ============================================================================

import * as THREE from 'three';
import type { Game } from './game';
import type { MoveInput } from './player';
import type { Platform, Segment, SegmentType } from './level';
import { checkRoute, Move } from './route';
import { Grid, TILE, STEP } from './tilemap';
import { runSegment } from './robot';
import { aimPitch } from './bazooka';
import { SIM } from './config';
import type { EnemyDef } from './enemies';
import type { GateDef, TargetDef } from './works';
import type { BreakableWall } from './breakable';

const DT = SIM.fixedStep;

/** A rectangle of tiles as a stand-in platform. */
function rectPlatform(_g: Grid, index: number, x0: number, y0: number, x1: number, y1: number, top: number): Platform {
  const ax = Math.min(x0, x1), bx = Math.max(x0, x1), ay = Math.min(y0, y1), by = Math.max(y0, y1);
  return {
    index, top, cp: -1, finish: false,
    minX: ax * TILE, maxX: (bx + 1) * TILE, minZ: ay * TILE, maxZ: (by + 1) * TILE,
    x: ((ax + bx + 1) / 2) * TILE, z: ((ay + by + 1) / 2) * TILE,
  };
}

/**
 * Where the robot counts as landed: the tile, up to `ahead` more tiles beyond it, and a tile either side,
 * all plain floor at its height (the biggest rectangle of those).
 */
function landing(g: Grid, x: number, y: number, dx: number, dy: number, ahead: number): Platform {
  const h = g.at(x, y)!.h, ok = (tx: number, ty: number): boolean => { const c = g.at(tx, ty); return !!c && (c.kind === 'floor' || c.kind === 'low') && c.h === h && c.ch !== 'g' && c.ch !== 'p'; };
  const rx = -dy, ry = dx;
  let fwd = 0;
  while (fwd < ahead && ok(x + dx * (fwd + 1), y + dy * (fwd + 1))) fwd++;
  const lane = (k: number): boolean => { for (let i = 0; i <= fwd; i++) if (!ok(x + dx * i + rx * k, y + dy * i + ry * k)) return false; return true; };
  const l0 = lane(-1) ? -1 : 0, l1 = lane(1) ? 1 : 0;
  return rectPlatform(g, 1, x + rx * l0, y + ry * l0, x + dx * fwd + rx * l1, y + dy * fwd + ry * l1, g.top(g.at(x, y)!));
}

/** One section for the robot: what to play, and what it stands for. */
export interface MapSection { seg: Segment; what: string }

/** Turn the route into sections. */
export function mapSections(game: Game): { sections: MapSection[]; problem?: string } {
  const map = game.level.def.map!, g = new Grid(map);
  const route = checkRoute(map);
  if (!route.ok) return { sections: [], problem: route.message };
  // (plain floor at that height: a gate or a jump pad isn't somewhere to start or land)
  const sameFloor = (x: number, y: number, h: number, kinds: string[]): boolean => {
    const c = g.at(x, y); return !!c && kinds.includes(c.kind) && c.h === h && c.ch !== 'g' && c.ch !== 'p';
  };
  const out: MapSection[] = [];
  const moves = route.moves;
  // walking: merge runs of walks in one direction into straight stretches
  let i = 0;
  while (i < moves.length) {
    const m = moves[i];
    if (m.kind === 'walk') {
      let j = i;
      while (j + 1 < moves.length && (moves[j + 1].kind === 'walk') && moves[j + 1].dir[0] === m.dir[0] && moves[j + 1].dir[1] === m.dir[1]
        && g.at(...moves[j + 1].to)!.h === g.at(...m.to)!.h) j++;
      out.push({ seg: walkSection(g, m, moves[j], 'stairs'), what: `walk ${m.from} → ${moves[j].to}` });
      i = j + 1;
      continue;
    }
    const seg = moveSection(g, m, sameFloor);
    if (m.kind === 'gate') {                                  // which gate, and the switch that opens it
      const W = game.level.works.defs, cx = (m.to[0] + 0.5) * TILE, cz = (m.to[1] + 0.5) * TILE;
      const gate = W.find((d): d is GateDef => d.kind === 'gate' && Math.abs(d.centre[0] - cx) < 0.1 && Math.abs(d.centre[2] - cz) < 0.1);
      seg.gate = gate;
      seg.target = W.find((d): d is TargetDef => d.kind === 'target' && !!gate && d.links.includes(gate));
    }
    out.push({ seg, what: `${m.kind} ${m.from} → ${m.to}` });
    i++;
  }
  return { sections: out };
}

/** A straight walk from a's start to b's end. (A hop: the step up at the end.) */
function walkSection(g: Grid, a: Move, b: Move, type: SegmentType): Segment {
  const [fx, fy] = a.from, [tx, ty] = b.to, top = (x: number, y: number): number => g.top(g.at(x, y)!);
  const F = rectPlatform(g, 0, fx, fy, fx, fy, top(fx, fy));
  const T = landing(g, tx, ty, a.dir[0], a.dir[1], 1);
  return { type, from: F, to: T, fx: a.dir[0], fz: a.dir[1], startCentre: true };
}

/** A move: a run-up area behind it, a landing area beyond. */
function moveSection(g: Grid, m: Move, same: (x: number, y: number, h: number, kinds: string[]) => boolean): Segment {
  const [ax, ay] = m.from, [bx, by] = m.to, [dx, dy] = m.dir;
  const A = g.at(ax, ay)!, B = g.at(bx, by)!;
  const flat = ['floor'];
  // run-up: back along the way you came, up to 3 tiles of plain floor at the same height
  let back = 0;
  if (m.kind !== 'pad') while (back < 3 && same(ax - dx * (back + 1), ay - dy * (back + 1), A.h, flat)) back++;
  // sideways room: a wall run starts against the wall; a duct covers both its lanes
  const rx = -dy, ry = dx;                                   // (right of the direction, in tiles)
  let lo = 0, hi = 0;
  if (m.kind === 'wallRun' || m.kind === 'duct') {
    const s = m.side ?? 1;
    if (m.kind === 'duct') { if (s > 0) hi = 1; else lo = -1; }
    else for (let k = 1; k <= 2 && same(ax + rx * s * k, ay + ry * s * k, A.h, flat); k++) { if (s > 0) hi = k; else lo = -k; }
  }
  const corners = (along0: number, along1: number, l0: number, l1: number, ox: number, oy: number): [number, number, number, number] => {
    const xs = [ox + dx * along0 + rx * l0, ox + dx * along1 + rx * l1], ys = [oy + dy * along0 + ry * l0, oy + dy * along1 + ry * l1];
    return [xs[0], ys[0], xs[1], ys[1]];
  };
  const padTop = g.at(ax, ay)!.ch === 'p' ? 0.12 : 0;
  const F = rectPlatform(g, 0, ...corners(-back, 0, lo, hi, ax, ay), g.top(A) + padTop);
  if (padTop) F.gadget = 'pad';
  // landing: the tile, up to 3 more beyond and one either side, at the same height (a duct: both its lanes)
  const T = m.kind === 'duct' ? rectPlatform(g, 1, ...corners(0, 0, lo, hi, bx, by), g.top(B)) : landing(g, bx, by, dx, dy, m.kind === 'pad' ? 0 : 3);
  const type: SegmentType = m.kind === 'hop' || m.kind === 'climb' ? 'climb' : m.kind === 'wallRun' ? 'wallRun' : m.kind === 'duct' ? 'zigzag'
    : m.kind === 'pad' ? 'pad' : m.kind === 'rocket' ? 'rocketClimb' : m.kind === 'blast' ? 'stairs' : m.kind === 'gate' ? 'gate' : 'run';   // (blast: shoot it, then walk through)
  // (a pad's direction: along the bigger of the two ways to the landing)
  let fx = dx, fz = dy;
  if (m.kind === 'pad') { if (Math.abs(bx - ax) >= Math.abs(by - ay)) { fx = Math.sign(bx - ax); fz = 0; } else { fx = 0; fz = Math.sign(by - ay); } }
  // (start the run-up off the back wall: it might be spiked)
  const seg: Segment = { type, from: F, to: T, fx, fz, side: m.kind === 'wallRun' || m.kind === 'duct' ? m.side : undefined, startBack: 0.6 };
  // a cracked wall: where it is, from the run-up's near edge (the robot shoots it on the way)
  if (m.kind === 'blast') seg.breaks = [(back + 1) * TILE - 0.1];
  return seg;
}

/** Points along a section (start, middle, end), at head height. */
function along(seg: Segment): THREE.Vector3[] {
  const F = seg.from, T = seg.to;
  return [0, 0.5, 1].map((k) => new THREE.Vector3(F.x + (T.x - F.x) * k, Math.max(F.top, T.top) + 1.5, F.z + (T.z - F.z) * k));
}

/** The turrets and chasers that can see some part of a section, close enough to matter. */
function threats(game: Game, seg: Segment): EnemyDef[] {
  const E = game.level.enemies, map = game.level.map!, pts = along(seg);
  return E.defs.filter((d) => {
    if (!['turret', 'chaser', 'heavy', 'sniper', 'mine'].includes(d.kind) || !E.isAlive(d)) return false;
    const e = E.posAt(d).add(new THREE.Vector3(0, 0.35, 0));
    // (a chaser on another floor can't get to you: leave it)
    if (d.kind === 'chaser' && Math.abs(d.pos[1] - 0.5 - Math.min(seg.from.top, seg.to.top)) > 1 && Math.abs(d.pos[1] - 0.5 - Math.max(seg.from.top, seg.to.top)) > 1) return false;
    return pts.some((p) => p.distanceTo(e) < 26 && map.los(e, p));
  });
}

/**
 * Shoot something from a spot that can see it, the way a player would before going on: a point of
 * the section first, then any floor nearby. Returns true once `done` says it worked.
 */
function snipe(game: Game, bot: MoveInput, step: (n?: number) => void, seg: Segment, point: () => THREE.Vector3, done: () => boolean): boolean {
  const map = game.level.map!, g = map.grid, player = game.player;
  // (only plain floor: never the middle of a spike pit)
  const floorAt = (p: THREE.Vector3): THREE.Vector3 | null => { const c = g.at(g.tx(p.x), g.tz(p.z)); return c && c.kind === 'floor' ? new THREE.Vector3(p.x, g.top(c), p.z) : null; };
  const spots: THREE.Vector3[] = along(seg).map(floorAt).filter((p): p is THREE.Vector3 => !!p);
  // (then floor tiles within 8 tiles of the start, nearest first)
  const fx = g.tx(seg.from.x), fy = g.tz(seg.from.z), more: [number, THREE.Vector3][] = [];
  for (let y = fy - 12; y <= fy + 12; y++) for (let x = fx - 12; x <= fx + 12; x++) {
    const c = g.at(x, y);
    if (c && c.kind === 'floor') more.push([Math.hypot(x - fx, y - fy), new THREE.Vector3(g.cx(x), g.top(c), g.cz(y))]);
  }
  more.sort((a, b) => a[0] - b[0]);
  spots.push(...more.map((m) => m[1]));
  for (const at of spots) {
    if (done()) return true;
    const eye = new THREE.Vector3(at.x, at.y + 1.6, at.z);
    if (!map.los(eye, point())) continue;
    player.teleport(at); player.grounded = true;
    Object.assign(bot, { forward: 0, right: 0, sprint: false, crouch: false });
    for (let shot = 0; shot < 3 && !done(); shot++) {
      for (let k = 0; k < Math.round(0.7 / DT) && !game.bazooka.canFire(); k++) step();
      game.rig.eye(player, player.pos, eye);
      const d = point().sub(eye);
      game.rig.yaw = Math.atan2(-d.x, -d.z);
      game.rig.pitch = aimPitch(Math.hypot(d.x, d.z), d.y) ?? Math.atan2(d.y, Math.hypot(d.x, d.z));
      game.fireNow();
      game.rig.pitch = 0;
      for (let k = 0; k < Math.round(0.5 / DT) && !done(); k++) step();
    }
    return done();
  }
  return done();
}

/**
 * Play a map level's whole route, section by section. Returns each section's result.
 * rng: a clumsy beginner (see robot.ts).
 */
export function playMapLevel(game: Game, bot: MoveInput, step: (n?: number) => void, rng: (() => number) | null = null): { ok: boolean; detail: string }[] {
  const { sections, problem } = mapSections(game);
  if (problem) return [{ ok: false, detail: `no route: ${problem}` }];
  const level = game.level, saved = { platforms: level.platforms, segments: level.segments };
  const results: { ok: boolean; detail: string }[] = [];
  // what's been done so far carries on to the next section (the robot resets the level for each one)
  const done = { walls: [] as BreakableWall[], targets: [] as TargetDef[], enemies: [] as EnemyDef[] };
  game.robotCarry = () => { game.breakables.breakQuiet(done.walls); level.works.solveTargets(done.targets); level.enemies.killQuiet(done.enemies); };
  try {
    for (const { seg, what } of sections) {
      (level as { platforms: Platform[] }).platforms = [seg.from, seg.to];
      (level as { segments: Segment[] }).segments = [seg];
      game.robotCarry();
      // first: the turrets and chasers that can see this section, and the switch for a gate (from
      // wherever they can be seen from, like a player would)
      const E = level.enemies;
      for (const d of threats(game, seg)) {
        snipe(game, bot, step, seg, () => E.posAt(d), () => !E.isAlive(d));
        if (!E.isAlive(d)) done.enemies.push(d);
      }
      if (seg.target && !level.works.isHit(seg.target)) {
        const t = seg.target;
        snipe(game, bot, step, seg, () => new THREE.Vector3(...t.pos), () => level.works.isHit(t));
        if (level.works.isHit(t)) done.targets.push(t);
      }
      // (anything still standing that can see the start: the robot shoots it from there first)
      const eye = new THREE.Vector3(seg.from.x, seg.from.top + 1.6, seg.from.z);
      seg.enemies = threats(game, seg).filter((d) => game.level.map!.los(E.posAt(d).add(new THREE.Vector3(0, 0.35, 0)), eye));
      seg.reachAlong = true;
      const r = runSegment(game, seg, bot, step, false, false, false, rng);
      results.push({ ok: r.ok, detail: `${what}: ${r.detail}` });
      for (const w of level.breakables) if (w.broken && !done.walls.includes(w)) done.walls.push(w);
      for (const d of level.works.defs) if (d.kind === 'target' && level.works.isHit(d) && !done.targets.includes(d)) done.targets.push(d);
      for (const d of level.enemies.defs) if (!level.enemies.isAlive(d) && !done.enemies.includes(d)) done.enemies.push(d);
    }
  } finally {
    game.robotCarry = null;
    (level as { platforms: Platform[] }).platforms = saved.platforms;
    (level as { segments: Segment[] }).segments = saved.segments;
  }
  return results;
}

/**
 * During any section on a map: what a player would do about the things around them. Called by the
 * robot every step (robot.ts), with the way it's going.
 */
export function mapHazards(game: Game, bot: MoveInput, fx: number, fz: number): void {
  const map = game.level.map;
  if (!map) return;
  const p = game.player.pos, g = map.grid, speed = Math.max(3, game.player.horizontalSpeed());
  // ---- spike traps ahead: don't step onto one that's up (or will be by the time you're across)
  const onTrap = (() => { const c = g.at(g.tx(p.x), g.tz(p.z)); return !!c && (c.kind === 'trapA' || c.kind === 'trapB'); })();
  if (!onTrap && game.player.grounded) {
    for (let d = 0.5; d <= 1.6; d += 0.25) {
      const c = g.at(g.tx(p.x + fx * d), g.tz(p.z + fz * d));
      if (!c || (c.kind !== 'trapA' && c.kind !== 'trapB')) continue;
      // how many trap tiles in a row, and how long crossing them takes
      let n = 0;
      while (true) { const k = g.at(g.tx(p.x + fx * (d + n * TILE)), g.tz(p.z + fz * (d + n * TILE))); if (!k || k.kind !== c.kind) break; n++; }
      // (from a standstill you take a while to get going: allow for it)
      const cross = (d + n * TILE + 0.6) / 8.5 + (speed < 5 ? 0.3 : 0.12), ph = c.kind === 'trapA' ? 0 : 0.5;
      let safe = true;
      for (let t = 0; t <= cross; t += 0.05) if (map.trapUp(ph, map.time + t)) { safe = false; break; }
      if (!safe) { bot.forward = -0.4; bot.sprint = false; } else bot.sprint = true;   // (go: flat out across it)
      break;
    }
  }
  // ---- a low ceiling here or just ahead: crouch (or slide) through
  for (const d of [0, 0.6, 1.2]) {
    const c = g.at(g.tx(p.x + fx * d), g.tz(p.z + fz * d));
    if (c?.kind === 'low') { bot.crouch = true; break; }
  }
  // ---- drones (head height) and saws (floor) close ahead
  const E = game.level.enemies;
  for (const d of E.defs) {
    if ((d.kind !== 'drone' && d.kind !== 'saw') || !E.isAlive(d)) continue;
    const e = E.posAt(d), ahead = (e.x - p.x) * fx + (e.z - p.z) * fz, side = Math.abs((e.x - p.x) * -fz + (e.z - p.z) * fx);
    if (d.kind === 'drone' && ahead > -0.8 && ahead < 3.2 && side < 2.2 && Math.abs(e.y - p.y - 1.6) < 1.2) bot.crouch = true;
    if (d.kind === 'saw' && game.player.grounded && ahead > 0.6 && ahead < 2.2 && side < 1.6) game.player.requestJump();
  }
}

/** (for the self-test's report: what step size is) */
export const MAP_UNITS = { TILE, STEP, DT };

/** Debugging: play a map level with the robot (from the browser console: __playMap(game, levelIndex, 'hard', seed?)). */
export function debugMap(game: Game, li: number, mode: 'easy' | 'hard', seed = 0): string {
  const bot: MoveInput = { forward: 0, right: 0, sprint: false, crouch: false, yaw: 0 };
  game.testMode = true; game.menu.hide();
  game.botInput = bot;
  if (game.difficulty.id !== mode) game.setDifficulty(mode);
  game.loadLevel(li);
  const step = (n = 1): void => { for (let i = 0; i < n; i++) { bot.yaw = game.rig.yaw; game.step(DT); } };
  let s = 0x9e3779b9 ^ seed;
  const rng = seed > 0 ? (): number => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; } : null;
  const r = playMapLevel(game, bot, step, rng);
  game.botInput = null;
  return r.map((x) => `${x.ok ? 'OK  ' : 'FAIL'} ${x.detail.split('\n')[0].slice(0, 220)}`).join('\n');
}
(window as unknown as Record<string, unknown>).__playMap = debugMap;
