// ============================================================================
// level.ts — the tools that build a level (the levels themselves are in levels.ts).
//
// The route is laid out by a "cursor" that walks forward: each call places the
// next platform a set gap beyond the previous one along the current heading,
// so gaps are exact. Gap sizes come from abilities.ts (the player's real jump
// distances), so the course stays fair if you change the movement settings.
//
// For speed, all boxes that share a material are merged into ONE mesh, so the
// whole course draws in a handful of draw calls.
// ============================================================================

import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Box, boxFromCentre } from './collision';
import { PLAYER } from './config';
import { Difficulty } from './difficulty';
import { BreakableWall, brickMaterial } from './breakable';
import { jumpArc, jumpHeight, wallRunReach, rocketJump, rocketDoubleReach, round1 } from './abilities';

// ---------------------------------------------------------------- types ----

export interface Platform {
  index: number;
  x: number; z: number; top: number;
  minX: number; maxX: number; minZ: number; maxZ: number;
  cp: number;          // checkpoint number, or -1
  finish: boolean;
}

export type SegmentType =
  | 'run' | 'slide' | 'climb' | 'beam'
  | 'wallRun' | 'staggered' | 'zigzag'
  | 'rocketClimb' | 'rocketDouble' | 'rocketGap' | 'breakWall';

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
}

export interface Checkpoint { pos: THREE.Vector3; yaw: number; platform: Platform; }

/** A level's recipe (see levels.ts). */
export interface LevelDef {
  id: string;
  name: string;
  /** Shown on the level's first sign and in the menu. `k('jump')` = the player's key for jump. */
  intro: (k: (a: string) => string, easy: boolean) => string[];
  /** Put how-to signs beside each new kind of obstacle? (off for the final level) */
  signs: boolean;
  /** Expert levels: extra difficulty on top of the mode (0..0.3, tightens every gap) */
  extra?: number;
  build: (L: LevelBuilder, G: Gaps) => void;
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
  /** Remove everything this level added to the scene and physics world. */
  dispose: () => void;
}

// ------------------------------------------------------------ gap sizes ----
// Everything below is derived from the player's abilities.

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
  };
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

// ------------------------------------------------------------ materials ----

const MAT = {
  plat:   new THREE.MeshStandardMaterial({ color: 0x2b3344, roughness: 0.85, metalness: 0.08 }),
  wall:   new THREE.MeshStandardMaterial({ color: 0x3c4459, roughness: 0.8, metalness: 0.06 }),
  trim:   new THREE.MeshStandardMaterial({ color: 0x0f6f8a, emissive: 0x0d5a70, emissiveIntensity: 0.9, roughness: 0.5 }),
  cp:     new THREE.MeshStandardMaterial({ color: 0xffc94a, emissive: 0xffb020, emissiveIntensity: 1.2, roughness: 0.5 }),
  rocket: new THREE.MeshStandardMaterial({ color: 0xff6a3d, emissive: 0xff4a1a, emissiveIntensity: 1.3, roughness: 0.5 }),
  goal:   new THREE.MeshStandardMaterial({ color: 0x2ee6b0, emissive: 0x2ee6b0, emissiveIntensity: 1.6, roughness: 0.35 }),
  danger: new THREE.MeshStandardMaterial({ color: 0x8a2f2f, emissive: 0x521010, emissiveIntensity: 0.7, roughness: 0.7 }),
};
type MatName = keyof typeof MAT;

// -------------------------------------------------------------- builder ----

interface PlaceOptions {
  shift?: number;        // sideways offset (+ = right of travel)
  cp?: boolean;          // checkpoint
  finish?: boolean;
  rocket?: boolean;      // orange outline: "use the bazooka here"
  type?: SegmentType;
  side?: number;
  wallEnd?: number;
}

export class LevelBuilder {
  readonly boxes: Box[] = [];
  readonly bodies: CANNON.Body[] = [];
  readonly breakables: BreakableWall[] = [];
  private pendingBreaks: number[] | undefined;
  finishPlatform: Platform | null = null;
  readonly platforms: Platform[] = [];
  readonly segments: Segment[] = [];
  readonly checkpoints: Checkpoint[] = [];
  private geos = new Map<MatName, THREE.BufferGeometry[]>();
  private pendingBars: number[] | undefined;

  // cursor: centre/top of the last platform, heading (fx,fz), half-depth along
  // the heading (hf) and half-width across it (hr)
  private c = { x: 0, z: 0, top: 0, fx: 0, fz: -1, hf: 0, hr: 0 };
  private last!: Platform;

  /** the scene (needed by things that keep their own mesh, like breakable walls) */
  scene!: THREE.Scene;

  constructor(private world: CANNON.World, private size = 1) {}

  private alongX(): boolean { return Math.abs(this.c.fx) > 0.5; }

  /** A solid box: drawn, collidable for the player, and solid in the physics world. */
  block(x: number, y: number, z: number, sx: number, sy: number, sz: number, mat: MatName = 'plat', solid = true): void {
    const g = new THREE.BoxGeometry(sx, sy, sz);
    g.translate(x, y, z);
    if (!this.geos.has(mat)) this.geos.set(mat, []);
    this.geos.get(mat)!.push(g);
    if (!solid) return;
    this.boxes.push(boxFromCentre(x, y, z, sx, sy, sz));
    // NOTE: the position must be given when the body is created. cannon computes a static
    // body's bounding box once; moving it afterwards leaves that box at the origin and
    // rockets fly straight through (this was a bug in the old version).
    const body = new CANNON.Body({
      mass: 0,
      shape: new CANNON.Box(new CANNON.Vec3(sx / 2, sy / 2, sz / 2)),
      position: new CANNON.Vec3(x, y, z),
    });
    this.world.addBody(body);
    this.bodies.push(body);
  }

  /** Thin glowing strips around a platform's top edges. */
  private outline(x: number, top: number, z: number, sx: number, sz: number, mat: MatName): void {
    const t = 0.07, y = top + 0.011;
    this.block(x, y, z - sz / 2 + t / 2, sx, 0.02, t, mat, false);
    this.block(x, y, z + sz / 2 - t / 2, sx, 0.02, t, mat, false);
    this.block(x - sx / 2 + t / 2, y, z, t, 0.02, sz, mat, false);
    this.block(x + sx / 2 - t / 2, y, z, t, 0.02, sz, mat, false);
  }

  /** A floating 0.5 m slab (there is no ground: fall off and the level restarts). */
  private platform(x: number, top: number, z: number, sx: number, sz: number, o: PlaceOptions): Platform {
    const sy = 0.5;
    this.block(x, top - sy / 2, z, sx, sy, sz);
    this.outline(x, top, z, sx, sz, o.finish ? 'goal' : o.rocket ? 'rocket' : 'trim');
    const p: Platform = {
      index: this.platforms.length, x, z, top, cp: -1, finish: !!o.finish,
      minX: x - sx / 2, maxX: x + sx / 2, minZ: z - sz / 2, maxZ: z + sz / 2,
    };
    if (o.cp) {
      p.cp = this.checkpoints.length;
      this.checkpoints.push({ pos: new THREE.Vector3(x, top, z), yaw: 0, platform: p });
    }
    if (o.finish) this.finishPlatform = p;
    this.platforms.push(p);
    return p;
  }

  start(x: number, top: number, z: number, w: number, d: number): void {
    w *= this.size; d *= this.size;
    Object.assign(this.c, { x, z, top, hf: d / 2, hr: w / 2 });
    this.last = this.platform(x, top, z, w, d, { cp: true });
  }

  /** Next platform: `gap` metres past the current one, `rise` metres higher. */
  place(gap: number, rise: number, w: number, d: number, o: PlaceOptions = {}): Platform {
    w *= this.size; d *= this.size;
    const c = this.c;
    const rx = -c.fz, rz = c.fx;                      // right of heading
    const along = c.hf + gap + d / 2;
    const shift = o.shift ?? 0;
    const x = c.x + c.fx * along + rx * shift;
    const z = c.z + c.fz * along + rz * shift;
    const top = c.top + rise;
    const p = this.platform(x, top, z, this.alongX() ? d : w, this.alongX() ? w : d, o);
    this.segments.push({
      type: o.type ?? 'run', from: this.last, to: p, fx: c.fx, fz: c.fz,
      side: o.side, wallEnd: o.wallEnd, bars: this.pendingBars, breaks: this.pendingBreaks,
    });
    this.pendingBars = undefined;
    this.pendingBreaks = undefined;
    Object.assign(c, { x, z, top, hf: d / 2, hr: w / 2 });
    this.last = p;
    return p;
  }

  turn(dir: -1 | 1): void {                           // -1 = left, +1 = right
    const c = this.c;
    const rx = -c.fz, rz = c.fx;
    c.fx = rx * dir; c.fz = rz * dir;
    [c.hf, c.hr] = [c.hr, c.hf];
  }

  /** Low bars across the current platform (slide or crouch under), at distances from its near edge. */
  slideBars(positions: number[]): void {
    const c = this.c;
    positions = positions.map((p) => p * this.size);     // bigger/smaller platforms: bars move with them
    for (const pos of positions) {
      const a = -c.hf + pos;
      this.block(c.x + c.fx * a, c.top + 1.18, c.z + c.fz * a,
        this.alongX() ? 0.4 : c.hr * 2, 0.16, this.alongX() ? c.hr * 2 : 0.4, 'danger');
    }
    this.pendingBars = positions;
  }

  /**
   * A cracked brick wall across the current platform, `at` metres from its near
   * edge. Too tall to jump and wider than the platform: blast it with the bazooka.
   */
  breakWall(at: number): void {
    const scene = this.scene;
    const c = this.c;
    at *= this.size;
    const a = -c.hf + at, thick = 0.6, height = 4, width = c.hr * 2 + 3;
    const x = c.x + c.fx * a, z = c.z + c.fz * a, y = c.top + height / 2;
    const sx = this.alongX() ? thick : width, sz = this.alongX() ? width : thick;
    const geo = new THREE.BoxGeometry(sx, height, sz);
    // repeat the brick texture so bricks keep their size on any wall
    const uv = geo.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * Math.max(sx, sz) / 2, uv.getY(i) * height / 2);
    const mesh = new THREE.Mesh(geo, brickMaterial());
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    scene.add(mesh);
    const box = boxFromCentre(x, y, z, sx, height, sz);
    this.boxes.push(box);
    const body = new CANNON.Body({ mass: 0, shape: new CANNON.Box(new CANNON.Vec3(sx / 2, height / 2, sz / 2)), position: new CANNON.Vec3(x, y, z) });
    this.world.addBody(body);
    this.bodies.push(body);
    this.breakables.push({ mesh, box, body, broken: false });
    this.pendingBreaks = [...(this.pendingBreaks ?? []), at];
  }

  /** A low ceiling over part of the current platform (from..to metres from its near edge): slide through. */
  tunnel(from: number, to: number): void {
    from *= this.size; to *= this.size;
    const c = this.c;
    const mid = -c.hf + (from + to) / 2, len = to - from;
    this.block(c.x + c.fx * mid, c.top + 1.1 + 0.25, c.z + c.fz * mid,
      this.alongX() ? len : c.hr * 2, 0.5, this.alongX() ? c.hr * 2 : len, 'danger');
    this.pendingBars = [from, to];
  }

  /** Tall wall beside the route from `from` to `to` metres past the current platform's centre. */
  wallBeside(side: number, from: number, to: number, lateral: number, height: number): void {
    const c = this.c;
    const rx = -c.fz, rz = c.fx;
    const mid = (from + to) / 2, len = to - from;
    this.block(c.x + c.fx * mid + rx * side * lateral, height / 2, c.z + c.fz * mid + rz * side * lateral,
      this.alongX() ? len : 0.3, height, this.alongX() ? 0.3 : len, 'wall');
  }

  /** Single wall run: a wall on one side of a long gap. */
  wallRun(side: number, gap: number, rise: number, w: number, d: number, o: PlaceOptions = {}): Platform {
    const c = this.c;
    this.wallBeside(side, c.hf - 0.6, c.hf + gap, Math.max(2.75, c.hr + 0.75), c.top + 3.6);
    return this.place(gap, rise, w, d, { ...o, type: 'wallRun', side });
  }

  /** Two parallel walls, one after the other on opposite sides: run, jump across, run. */
  staggered(lenA: number, lenB: number, rise: number, w: number, d: number, o: PlaceOptions = {}): Platform {
    const c = this.c, width = 2.8, lat = width / 2 + 0.15, h = c.top + 4;
    this.wallBeside(+1, c.hf, c.hf + lenA, lat, h);
    this.wallBeside(-1, c.hf + lenA + 0.5, c.hf + lenA + 0.5 + lenB, lat, h);
    const gap = lenA + 0.5 + lenB + 0.5;
    return this.place(gap, rise, w, d, { ...o, type: 'staggered', side: +1, wallEnd: lenA, shift: -1 });
  }

  /** Two long parallel walls over a gap: wall-jump back and forth. */
  zigzag(gap: number, rise: number, w: number, d: number, o: PlaceOptions = {}): Platform {
    const c = this.c, width = 2.8, lat = width / 2 + 0.15, h = c.top + 4;
    this.wallBeside(-1, c.hf, c.hf + gap, lat, h);
    this.wallBeside(+1, c.hf, c.hf + gap, lat, h);
    return this.place(gap, rise, w, d, { ...o, type: 'zigzag', side: +1 });
  }

  /** Merge all geometry per material into single meshes and add them to the scene. */
  finishMeshes(scene: THREE.Scene): THREE.Group {
    const group = new THREE.Group();
    for (const [name, list] of this.geos) {
      const merged = mergeGeometries(list, false);
      list.forEach((g) => g.dispose());
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, MAT[name]);
      mesh.castShadow = name === 'plat' || name === 'wall' || name === 'danger';
      mesh.receiveShadow = true;
      group.add(mesh);
    }
    scene.add(group);
    return group;
  }
}

// --------------------------------------------------------------- build ----

/** Build a level from its recipe and add it to the scene / physics world. */
export function buildLevel(scene: THREE.Scene, world: CANNON.World, def: LevelDef, diff: Difficulty): Level {
  const L = new LevelBuilder(world, diff.size);
  const gaps = makeGaps(diff, def.extra ?? 0);
  L.scene = scene;
  def.build(L, gaps);
  const finish = L.finishPlatform;
  if (!finish) throw new Error(`Level "${def.id}" has no finish platform`);

  // beacon on the finish
  L.block(finish.x, finish.top + 1.0, finish.z, 0.35, 2.0, 0.35, 'goal');
  const beaconLight = new THREE.PointLight(0x2ee6b0, 8, 14, 2);
  beaconLight.position.set(finish.x, finish.top + 1.2, finish.z);
  scene.add(beaconLight);

  // each checkpoint faces the next platform
  for (const cp of L.checkpoints) {
    const next = L.platforms[cp.platform.index + 1];
    if (next) cp.yaw = Math.atan2(-(next.x - cp.pos.x), -(next.z - cp.pos.z));
  }

  const group = L.finishMeshes(scene);
  const bounds = new THREE.Box3().setFromObject(group);

  return {
    def, boxes: L.boxes, platforms: L.platforms, segments: L.segments, checkpoints: L.checkpoints,
    finish, bounds, gaps: { ...gaps }, breakables: L.breakables,
    dispose: () => {
      scene.remove(group, beaconLight);
      group.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose(); });
      beaconLight.dispose();
      for (const w of L.breakables) { scene.remove(w.mesh); w.mesh.geometry.dispose(); (w.mesh.material as THREE.Material).dispose(); }
      for (const b of L.bodies) if (b.world) world.removeBody(b);   // (broken walls are already out)
    },
  };
}
