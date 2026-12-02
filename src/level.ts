// ============================================================================
// level.ts — what a level is (platforms, sections, systems) and buildLevel, which builds one.
//
// This file has the types (Platform, Segment, Level...) and buildLevel, which turns
// a recipe into a playable level. The tools the recipes use are in builder.ts, and
// the gap sizes (from the player's real jump distances) in gaps.ts.
// ============================================================================

import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { Box } from './collision';
import { Difficulty } from './difficulty';
import { BreakableWall } from './breakable';
import { Clockwork, MoverDef, LaserDef } from './clockwork';
import { Gadgets, RailDef, WindDef } from './gadgets';
import { Works, TargetDef, GateDef, BridgeDef, CrateDef, PlateDef } from './works';
import { LevelBuilder, BEAM, levelTrim } from './builder';
import { Rooms, ROOM_WIDTH } from './indoor';
import { Enemies, EnemyDef } from './enemies';
import { buildMapLevel, MapRuntime, MapDef } from './tilemap';
import { round1 } from './abilities';
import { sharedNoise } from './scenery';
import { makeGaps, Gaps } from './gaps';
import type { Player } from './player';

// (the builder and the gap sizes live in their own files; these are re-exported so
//  other files can keep importing everything level-related from here)
export { LevelBuilder, setLevelLook, CRATE_SIZE } from './builder';
export type { TargetSpot } from './builder';
export { makeGaps, SPRINT } from './gaps';
export type { Gaps } from './gaps';

// ---------------------------------------------------------------- types ----

export interface Platform {
  index: number;
  x: number; z: number; top: number;
  minX: number; maxX: number; minZ: number; maxZ: number;
  cp: number;          // checkpoint number, or -1
  finish: boolean;
  /** set if this platform moves / crumbles / blinks (its position fields are then kept up to date by the clockwork) */
  mover?: MoverDef;
  /** a jump pad or speed strip */
  gadget?: 'pad' | 'strip';
  /** indoors: this floor runs wall to wall (the room's width) */
  fill?: number;
  /** indoors: this floor is the first in a NEW room, entered through a door this wide and tall (m) */
  door?: { w: number; h: number };
  /** indoors: this floor is in a pit room (a deep drop round it: falling in counts as a fall) */
  pit?: boolean;
  /** a bridge that slides out when you shoot its target, or a crane crate (kept up to date by works.ts) */
  works?: BridgeDef | CrateDef;
  /** map levels: which way to face when you're put back here */
  yaw?: number;
}

export type SegmentType =
  | 'run' | 'slide' | 'climb' | 'beam'
  | 'wallRun' | 'staggered' | 'zigzag'
  | 'rocketClimb' | 'rocketDouble' | 'rocketGap' | 'breakWall'
  | 'moving' | 'lift' | 'crumble' | 'blink' | 'laser' | 'slideJump'
  | 'pad' | 'boost' | 'rail' | 'wind' | 'updraft'
  | 'gate' | 'bridge' | 'crateClimb' | 'crane' | 'switch' | 'plate' | 'plateCrate'
  | 'stairs' | 'fan' | 'crusher' | 'timedDoor' | 'ceiling';

/** One challenge between two platforms (used by the self-test bot). */
export interface Segment {
  type: SegmentType;
  from: Platform;
  to: Platform;
  fx: number; fz: number;  // travel direction
  side?: number;           // wall side for wall runs (+1 right, -1 left)
  wallEnd?: number;        // staggered: where the first wall ends (m past the gap start)
  bars?: number[];         // slide: bar positions (m from the platform's near edge)
  breaks?: number[];       // breakable walls on the start platform (m from its near edge)
  /** part of the level's expert stretch (tighter gaps) */
  expert?: boolean;
  /** the target platform's clockwork (moving / lift / crumble / blink) */
  mover?: MoverDef;
  /** lasers across the start platform */
  lasers?: LaserDef[];
  /** the rail to grind / the wind blowing across this gap */
  rail?: RailDef;
  wind?: WindDef;
  /** the target to shoot (opens `gate` on the start platform, or slides out the bridge you jump to) */
  target?: TargetDef;
  gate?: GateDef;
  /** a crate to push (crateClimb: on the start platform; crane: the crate you jump to) */
  crate?: CrateDef;
  /** a pressure plate on the start platform (opens `gate`, or the bridge you jump to) */
  plate?: PlateDef;
  /** a low ceiling over this jump (m above the start platform) */
  ceiling?: number;
  /** a switchback: this section goes back the way you came (turn 180°: quick turn) */
  uturn?: boolean;
  /** self-test (map levels): start in the middle of the start area, not at its back edge */
  startCentre?: boolean;
  /** self-test (map levels): made it = standing at the landing's height anywhere past its near edge (in line with the move) */
  reachAlong?: boolean;
  /** self-test: how far in from the start area's back edge to start (default 0.4 m) */
  startBack?: number;
  /** turrets and drones guarding this section */
  enemies?: EnemyDef[];
}

export interface Checkpoint { pos: THREE.Vector3; yaw: number; platform: Platform; }

/**
 * Something in a level with its own clock or state: the clockwork (World 2), the gadgets
 * (World 3) and the works (World 4) all look like this, so the game treats them the same way.
 */
export interface LevelSystem {
  /** one fixed step, BEFORE the player moves (it may move the player: carry, push, launch...) */
  step(dt: number, player: Player): void;
  /** update the meshes (once per drawn frame) */
  render(dt: number): void;
  /** back to the start of the level (clock at `startTime`) */
  reset(startTime?: number): void;
  /** the player is put back on platform `index`: things after it go back to how they started */
  restoreFrom(index: number): void;
  /** add the boxes rockets should stop on (things with no physics body) to `out` */
  solidBoxes(out: Box[]): void;
  dispose(): void;
}

/** A level's recipe (see levels.ts). */
export interface LevelDef {
  id: string;
  name: string;
  /** Shown on the level's first sign and in the menu. `k('jump')` = the player's key for jump. */
  intro: (k: (a: string) => string, easy: boolean) => string[];
  /** Put how-to signs beside each new kind of obstacle? (off for the final level) */
  signs: boolean;
  /** Don't put a sign for these (another sign already explains them) */
  skipSigns?: SegmentType[];
  /** Expert levels: extra difficulty on top of the mode (0..0.3, tightens every gap) */
  extra?: number;
  /** inside a building (Worlds 5 and 6): the level is a chain of rooms joined by doors (indoor.ts) */
  indoor?: boolean;
  /** G = this level's gaps, E = expert gaps (for the hard stretch at the end of a level) */
  build?: (L: LevelBuilder, G: Gaps, E: Gaps) => void;
  /** a level drawn as a map of tiles instead (World 5 and the level editor: see tilemap.ts) */
  map?: MapDef;
}

export interface Level {
  def: LevelDef;
  boxes: Box[];
  platforms: Platform[];
  segments: Segment[];
  checkpoints: Checkpoint[];
  finish: Platform;
  bounds: THREE.Box3;
  gaps: Record<string, number>;
  /** Cracked walls you must blast with the bazooka. */
  breakables: BreakableWall[];
  /** Moving platforms, crumbling floors, blinking blocks and lasers. */
  clockwork: Clockwork;
  /** Jump pads, speed strips, rails and wind. */
  gadgets: Gadgets;
  /** Targets, gates, bridges and crates. */
  works: Works;
  /** clockwork, gadgets and works, in the order they step */
  systems: LevelSystem[];
  /** indoor levels: the rooms (solid floors, pits, walls, doors) */
  rooms?: Rooms;
  /** turrets, drones, saws and chasers */
  enemies: Enemies;
  /** map levels: spikes, traps, signs and the safety net (tilemap.ts) */
  map?: MapRuntime;
  /** map levels: where you start, and which way you face */
  spawn?: { pos: THREE.Vector3; yaw: number };
  /** Remove everything this level added to the scene and physics world. */
  dispose: () => void;
}

// --------------------------------------------------------------- build ----

/** Build a level from its recipe and add it to the scene / physics world. */
export function buildLevel(scene: THREE.Scene, world: CANNON.World, def: LevelDef, diff: Difficulty): Level {
  if (def.map) return buildMapLevel(scene, world, def, def.map, diff);
  if (!def.build) throw new Error(`Level "${def.id}" has no recipe and no map`);
  const L = new LevelBuilder(world, diff.size);
  if (def.indoor) L.roomWidth = round1(ROOM_WIDTH * diff.size);      // the room IS the level: floors wall to wall
  const gaps = makeGaps(diff, def.extra ?? 0);
  const expertGaps = makeGaps(diff, Math.max(def.extra ?? 0, 0.2));
  L.scene = scene;
  def.build(L, gaps, expertGaps);
  // segments with lasers on their start platform are laser sections (unless they are something else already)
  for (const s of L.segments) if (s.lasers && s.type === 'run') s.type = 'laser';
  // leaving a jump pad / speed strip: that's what the section is about
  for (const s of L.segments) if (s.type === 'run' && s.from.gadget) s.type = s.from.gadget === 'pad' ? 'pad' : 'boost';
  // a gate on the start platform makes it a gate section
  for (const s of L.segments) if (s.gate && s.type === 'run') s.type = 'gate';
  // a section whose target is one of two contradicting switches
  for (const s of L.segments) if (s.target?.isSwitch) s.type = 'switch';
  // a pressure plate on the start platform: that's what the section is about
  for (const s of L.segments) if (s.plate) s.type = s.plate.crate ? 'plateCrate' : 'plate';
  // indoors: crushers, doors on a timer, low ceilings
  for (const s of L.segments) if (s.lasers?.some((l) => l.crusher)) s.type = 'crusher';
  for (const s of L.segments) if (s.gate?.cycle && (s.type === 'run' || s.type === 'gate')) s.type = 'timedDoor';
  for (const s of L.segments) if (s.ceiling && s.type === 'run') s.type = 'ceiling';
  const finish = L.finishPlatform;
  if (!finish) throw new Error(`Level "${def.id}" has no finish platform`);

  // beacon on the finish, and a tall beam of light above it you can see from anywhere
  L.block(finish.x, finish.top + 1.0, finish.z, 0.35, 2.0, 0.35, 'goal');
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.6, 70, 16, 1, true), BEAM);
  beam.position.set(finish.x, finish.top + 35, finish.z);
  scene.add(beam);
  // (no light of its own any more: every point light makes EVERY pixel of the level more expensive
  //  to draw; the glowing beacon, the beam and the bloom do the job)

  // each checkpoint faces the next platform
  for (const cp of L.checkpoints) {
    const next = L.platforms[cp.platform.index + 1];
    if (next) cp.yaw = Math.atan2(-(next.x - cp.pos.x), -(next.z - cp.pos.z));
  }

  const group = L.finishMeshes(scene);
  const bounds = new THREE.Box3().setFromObject(group);
  const clockwork = new Clockwork(scene, L.movers, diff.clock);
  const gadgets = new Gadgets(scene, L.gadgets);
  const works = new Works(scene, world, L.works);
  for (const g of L.gadgets) {
    if (g.kind === 'rail') { bounds.expandByPoint(new THREE.Vector3(...g.a)); bounds.expandByPoint(new THREE.Vector3(...g.b)); }
  }
  for (const w of L.works) {
    if (w.kind === 'target') bounds.expandByPoint(new THREE.Vector3(...w.pos));
    if (w.kind === 'crate') bounds.expandByPoint(new THREE.Vector3(w.home[0] + w.axis[0] * w.len, w.home[1], w.home[2] + w.axis[2] * w.len));
  }
  for (const m of L.movers) {                      // include everything that moves, at both ends of its path
    const dist = m.kind === 'move' || m.kind === 'laser' ? m.dist / 2 : 0;
    const dir = m.kind === 'move' || m.kind === 'laser' ? m.dir : [0, 0, 0];
    for (const s of [-1, 1]) bounds.expandByPoint(new THREE.Vector3(m.centre[0] + dir[0] * dist * s, m.centre[1] + dir[1] * dist * s - m.size[1] / 2, m.centre[2] + dir[2] * dist * s));
  }

  // indoors: the rooms round the route (their ceilings are solid); the finish beam stops at the ceiling
  const enemies = new Enemies(scene, L.enemies, diff.clock.speed);
  const systems: LevelSystem[] = [clockwork, gadgets, works, enemies];
  let rooms: Rooms | undefined;
  if (def.indoor) {
    const extra: THREE.Vector3[] = [];
    for (const w of L.works) if (w.kind === 'target') extra.push(new THREE.Vector3(...w.pos));
    for (const g of L.gadgets) {
      if (g.kind === 'rail') extra.push(new THREE.Vector3(...g.a), new THREE.Vector3(...g.b));
      // room for an updraft to carry you up, and for a jump pad's launch
      if (g.kind === 'wind' && g.accel[1] > 0) extra.push(new THREE.Vector3((g.min[0] + g.max[0]) / 2, g.max[1] + 3.5, (g.min[2] + g.max[2]) / 2));
      if (g.kind === 'pad') extra.push(new THREE.Vector3((g.box.minX + g.box.maxX) / 2, g.box.maxY + 6.5, (g.box.minZ + g.box.maxZ) / 2));
    }
    rooms = new Rooms(scene, L.platforms, L.segments, extra, levelTrim(), sharedNoise(), L.roomWidth);
    L.boxes.push(...rooms.ceilings, ...rooms.walls);        // solid: you can run along them
    systems.push(rooms);
    const ceil = Math.min(...rooms.ceilings.filter((c) => finish.x > c.minX && finish.x < c.maxX && finish.z > c.minZ && finish.z < c.maxZ).map((c) => c.minY), finish.top + 8);
    const h = ceil - finish.top;
    beam.scale.y = h / 70; beam.position.y = finish.top + h / 2;
  }

  return {
    def, boxes: L.boxes, platforms: L.platforms, segments: L.segments, checkpoints: L.checkpoints,
    finish, bounds, gaps: { ...gaps }, breakables: L.breakables, clockwork, gadgets, works,
    systems, rooms, enemies,
    dispose: () => {
      for (const s of systems) s.dispose();
      scene.remove(group, beam);
      beam.geometry.dispose();
      group.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose(); });
      for (const w of L.breakables) { scene.remove(w.mesh); w.mesh.geometry.dispose(); (w.mesh.material as THREE.Material).dispose(); }
      for (const b of L.bodies) if (b.world) world.removeBody(b);   // (broken walls are already out)
    },
  };
}
