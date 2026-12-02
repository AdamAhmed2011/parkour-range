// ============================================================================
// builder.ts — the LevelBuilder: the tools a level recipe (levels.ts) uses to
// lay out its platforms, walls, lasers, gadgets, targets and crates, and the
// materials they're drawn with. buildLevel (level.ts) turns its result into
// a playable Level.
//
// The route is laid out by a "cursor" that walks forward: each call places the
// next platform a set gap beyond the previous one along the current heading,
// so gaps are exact. For speed, all boxes that share a material are merged
// into ONE mesh, so the whole course draws in a handful of draw calls.
// ============================================================================

import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Box, boxFromCentre } from './collision';
import { BreakableWall, brickMaterial } from './breakable';
import { MoverDef, LaserDef } from './clockwork';
import { panelTexture, boxUVs } from './textures';
import { GadgetDef, RailDef, WindDef, PAD_SPEED, STRIP_SPEED, RAIL_SPEED, UPDRAFT } from './gadgets';
import { WorksDef, TargetDef, GateDef, BridgeDef, CrateDef, PlateDef } from './works';
import type { Platform, Segment, SegmentType, Checkpoint } from './level';
import type { EnemyDef } from './enemies';
import { round1 } from './abilities';

// ------------------------------------------------------------ materials ----

const PANEL = panelTexture();
const PANEL_SIZE = 2;    // metres per texture repeat

const MAT = {
  plat:   new THREE.MeshStandardMaterial({ color: 0x3a4458, roughness: 0.72, metalness: 0.2, map: PANEL, bumpMap: PANEL, bumpScale: 1.2 }),
  wall:   new THREE.MeshStandardMaterial({ color: 0x4a5370, roughness: 0.7, metalness: 0.15, map: PANEL, bumpMap: PANEL, bumpScale: 0.8 }),
  hull:   new THREE.MeshStandardMaterial({ color: 0x161b26, roughness: 0.55, metalness: 0.5 }),
  trim:   new THREE.MeshStandardMaterial({ color: 0x1aa8d0, emissive: 0x1aa8d0, emissiveIntensity: 1.8, roughness: 0.5 }),
  cp:     new THREE.MeshStandardMaterial({ color: 0xffc94a, emissive: 0xffb020, emissiveIntensity: 2.2, roughness: 0.5 }),
  rocket: new THREE.MeshStandardMaterial({ color: 0xff6a3d, emissive: 0xff4a1a, emissiveIntensity: 2.2, roughness: 0.5 }),
  goal:   new THREE.MeshStandardMaterial({ color: 0x2ee6b0, emissive: 0x2ee6b0, emissiveIntensity: 2.8, roughness: 0.35 }),
  danger: new THREE.MeshStandardMaterial({ color: 0x8a2f2f, emissive: 0x521010, emissiveIntensity: 0.7, roughness: 0.7 }),
  gadget: new THREE.MeshStandardMaterial({ color: 0x3dff9a, emissive: 0x20e070, emissiveIntensity: 2.2, roughness: 0.5 }),
  pit:    new THREE.MeshStandardMaterial({ color: 0x3a3226, roughness: 0.9 }),
};
type MatName = keyof typeof MAT;
export const BEAM = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.6, 2.2, 1.6), transparent: true, opacity: 0.18,
  blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });

/** Each world has its own colours: steel + cyan, brass + violet, light steel + pink, rust + red. */
const WORLD_LOOK = [
  { plat: 0x3a4458, wall: 0x4a5370, trim: 0x1aa8d0 },
  { plat: 0x5e4c32, wall: 0x6a5638, trim: 0xa070ff },
  { plat: 0x56667e, wall: 0x66748e, trim: 0xff3d9a },
  { plat: 0x4c3a32, wall: 0x5a463c, trim: 0xff5030 },
  { plat: 0x4a505c, wall: 0x585e6c, trim: 0x30ffc8 },     // World 5 Indoors: concrete + mint
  { plat: 0x3c4658, wall: 0x4a5468, trim: 0xe8f0ff },     // World 6 Puzzle Rooms: blue-grey + white
];

/** The current level's edge colour (for things built around it, like the indoor hall). */
export function levelTrim(): number { return MAT.trim.color.getHex(); }

/** Colours for a level: its world's look, made lighter on a dark (night) sky so the level stands out. */
export function setLevelLook(world: number, night: boolean): void {
  const L = WORLD_LOOK[Math.min(world, WORLD_LOOK.length - 1)];
  const lift = (hex: number): THREE.Color => new THREE.Color(hex).lerp(new THREE.Color(0x8a96c0), night ? 0.4 : 0);
  MAT.plat.color.copy(lift(L.plat));
  MAT.wall.color.copy(lift(L.wall));
  MAT.trim.color.setHex(L.trim);
  MAT.trim.emissive.setHex(L.trim);
  MAT.trim.emissiveIntensity = night ? 2.6 : 1.8;
}


// -------------------------------------------------------------- builder ----

interface PlaceOptions {
  shift?: number;        // sideways offset (+ = right of travel)
  cp?: boolean;          // checkpoint
  finish?: boolean;
  rocket?: boolean;      // orange outline: "use the bazooka here"
  type?: SegmentType;
  side?: number;
  wallEnd?: number;
  /** a jump pad / speed strip platform */
  gadget?: 'pad' | 'strip';
  /** internal: no block of its own (works.ts draws and moves it) */
  virtual?: boolean;
  /** indoors: a narrow ledge against the left (-1) or right (+1) wall instead of a floor */
  ledge?: 1 | -1;
  /** internal: this floor runs wall to wall (its width) */
  fill?: number;
  /** internal: this platform is a clockwork thing */
  mover?: { kind: 'move'; dir: [number, number, number]; dist: number; period: number; phase: number }
        | { kind: 'crumble' }
        | { kind: 'blink'; period: number; on: number; phase: number };
}

type LaserOpts = { height: 'low' | 'high'; sweep?: { axis: 'up' | 'side'; dist: number; period: number; phase?: number } };
/**
 * Where a target goes, measured from the current platform:
 *   at    = metres from its NEAR edge (scaled with the platform size, like walls), or
 *   ahead = metres past its FAR edge (not scaled: use it for targets out over the gap; negative = behind)
 *   side  = +1 right / -1 left, out = metres beyond that side edge (0 = on the edge line), up = metres above its top
 */
export type TargetSpot = { at?: number; ahead?: number; side: 1 | -1; out: number; up: number };

/** Crates: floor crates (push them), crane crates (shoot them out over a gap). */
export const CRATE_SIZE = { floor: 1.3, crane: 2.2 };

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
  private pendingLasers: LaserDef[] | undefined;
  private isExpert = false;
  /** moving platforms, crumbles, blinks and lasers (become the level's Clockwork) */
  readonly movers: MoverDef[] = [];
  /** pads, strips, rails, wind (become the level's Gadgets) */
  readonly gadgets: GadgetDef[] = [];
  /** targets, gates, bridges, crates (become the level's Works) */
  readonly works: WorksDef[] = [];
  private pendingGate: { gate: GateDef; target?: TargetDef } | undefined;
  private pendingPlate: PlateDef | undefined;
  private pendingCeiling: number | undefined;
  /** turrets and drones (become the level's Enemies) */
  readonly enemies: EnemyDef[] = [];
  private pendingEnemies: EnemyDef[] | undefined;
  private pendingDoor: { w: number; h: number } | undefined;
  private pendingUturn = false;
  /** indoors: floors made from now on are in pit rooms (see pit()) */
  private pitNow = false;
  private pendingCrate: CrateDef | undefined;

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
    if (mat === 'plat' || mat === 'wall') boxUVs(g, sx, sy, sz, PANEL_SIZE, x, y, z);   // panels keep their size, and line up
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
    const p: Platform = {
      index: this.platforms.length, x, z, top, cp: -1, finish: !!o.finish,
      minX: x - sx / 2, maxX: x + sx / 2, minZ: z - sz / 2, maxZ: z + sz / 2,
    };
    if (o.mover) {
      // a clockwork platform: its own mesh and a box the clockwork moves (see clockwork.ts)
      const box = boxFromCentre(x, top - sy / 2, z, sx, sy, sz);
      this.boxes.push(box);
      const base = { centre: [x, top - sy / 2, z] as [number, number, number], size: [sx, sy, sz] as [number, number, number], box, platform: p };
      const m = o.mover;
      const def: MoverDef = m.kind === 'move' ? { ...base, ...m } : m.kind === 'blink' ? { ...base, ...m } : { ...base, kind: 'crumble' };
      p.mover = def;
      this.movers.push(def);
    } else if (!o.virtual) {
      this.block(x, top - sy / 2, z, sx, sy, sz);
      // a dark tapered hull underneath (looks), not solid
      this.block(x, top - sy - 0.3, z, sx - 0.35, 0.6, sz - 0.35, 'hull', false);
      this.block(x, top - sy - 0.85, z, Math.max(0.4, sx * 0.55), 0.5, Math.max(0.4, sz * 0.55), 'hull', false);
      // checkpoints (not the start pad) get a gold edge
      this.outline(x, top, z, sx, sz, o.finish ? 'goal' : o.rocket ? 'rocket' : o.cp && this.platforms.length > 0 ? 'cp' : o.gadget ? 'gadget' : 'trim');
      if (o.gadget) {
        const box = this.boxes[this.boxes.length - 1];
        p.gadget = o.gadget;
        if (o.gadget === 'pad') this.gadgets.push({ kind: 'pad', box, platform: p, speed: PAD_SPEED });
        else this.gadgets.push({ kind: 'strip', box, platform: p, dir: [this.c.fx, 0, this.c.fz], speed: STRIP_SPEED });
      }
    }
    if (this.pitNow && this.roomWidth) p.pit = true;
    if (o.fill) p.fill = o.fill;
    if (this.pendingDoor) { p.door = this.pendingDoor; this.pendingDoor = undefined; }
    if (o.cp) {
      p.cp = this.checkpoints.length;
      this.checkpoints.push({ pos: new THREE.Vector3(x, top, z), yaw: 0, platform: p });
    }
    if (o.finish) this.finishPlatform = p;
    this.platforms.push(p);
    return p;
  }

  /**
   * Indoor levels: the room's width (m, 0 = outdoors). Floors then run wall to wall, targets hang on
   * the walls, and wall runs use the room's walls (indoor.ts: solid rooms and pit rooms).
   * Things that move sideways, lifts, beams and jump pads keep their own size.
   */
  roomWidth = 0;
  /** indoors: how far (sideways) the cursor is from the middle of the room (it moves onto ledges) */
  private roomShift = 0;

  start(x: number, top: number, z: number, w: number, d: number): void {
    w *= this.size; d *= this.size;
    if (this.roomWidth) w = this.roomWidth;
    Object.assign(this.c, { x, z, top, hf: d / 2, hr: w / 2 });
    this.last = this.platform(x, top, z, this.alongX() ? d : w, this.alongX() ? w : d, { cp: true, fill: this.roomWidth || undefined });
  }

  /** Next platform: `gap` metres past the current one, `rise` metres higher. */
  place(gap: number, rise: number, w: number, d: number, o: PlaceOptions = {}): Platform {
    w *= this.size; d *= this.size;
    // indoors: a floor from wall to wall (unless it's something that has to stay small)
    const fill = this.roomWidth > 0 && !o.virtual && !o.ledge && o.type !== 'beam' && o.gadget !== 'pad' && o.mover?.kind !== 'move';
    if (fill) w = this.roomWidth;
    if (o.ledge) w = 2.6;                              // a ledge along the wall
    const c = this.c;
    const rx = -c.fz, rz = c.fx;                      // right of heading
    const along = c.hf + gap + d / 2;
    // indoors, floors and ledges are placed from the room's centre line (the cursor may be off it, on a ledge)
    const ledgeAt = o.ledge && this.roomWidth ? o.ledge * (this.roomWidth / 2 - w / 2) : 0;
    const shift = fill ? -this.roomShift : o.ledge && this.roomWidth ? ledgeAt - this.roomShift : o.shift ?? 0;
    if (this.roomWidth) this.roomShift = fill ? 0 : o.ledge ? ledgeAt : this.roomShift + shift;
    const x = c.x + c.fx * along + rx * shift;
    const z = c.z + c.fz * along + rz * shift;
    const top = c.top + rise;
    const p = this.platform(x, top, z, this.alongX() ? d : w, this.alongX() ? w : d, fill ? { ...o, fill: w } : o);
    this.segments.push({
      type: o.type ?? 'run', from: this.last, to: p, fx: c.fx, fz: c.fz,
      side: o.side, wallEnd: o.wallEnd, bars: this.pendingBars, breaks: this.pendingBreaks,
      expert: this.isExpert || undefined, mover: p.mover, lasers: this.pendingLasers,
      gate: this.pendingGate?.gate, target: this.pendingGate?.target, crate: this.pendingCrate, plate: this.pendingPlate, ceiling: this.pendingCeiling, enemies: this.pendingEnemies, uturn: this.pendingUturn || undefined,
    });
    this.pendingUturn = false;
    this.pendingGate = undefined;
    this.pendingPlate = undefined;
    this.pendingEnemies = undefined;
    if (this.pendingCeiling) this.lowCeilingSlab(this.segments[this.segments.length - 1], this.pendingCeiling);
    this.pendingCeiling = undefined;
    this.pendingCrate = undefined;
    this.pendingBars = undefined;
    this.pendingBreaks = undefined;
    this.pendingLasers = undefined;
    Object.assign(c, { x, z, top, hf: d / 2, hr: w / 2 });
    this.last = p;
    return p;
  }

  /** Everything placed after this is the level's expert stretch (build it with the E gaps). */
  expert(): void { this.isExpert = true; }

  /** A platform that slides back and forth: 'side' = across the route, 'along' = toward / away from you. */
  moving(gap: number, rise: number, w: number, d: number, m: { axis: 'side' | 'along'; dist: number; period: number; phase?: number }, o: PlaceOptions = {}): Platform {
    const c = this.c;
    const dir: [number, number, number] = m.axis === 'side' ? [-c.fz, 0, c.fx] : [c.fx, 0, c.fz];
    // bigger platforms (Easy) swing further, so timing still matters, and take longer to do it (never faster than Hard)
    m = { ...m, dist: m.dist * this.size, period: m.period * Math.max(1, this.size) };
    // an 'along' mover is measured to its NEAREST point, so the gap is never longer than `gap`
    const g = m.axis === 'along' ? gap + m.dist / 2 : gap;
    return this.place(g, rise, w, d, { ...o, type: 'moving', mover: { kind: 'move', dir, dist: m.dist, period: m.period, phase: m.phase ?? 0 } });
  }

  /** A lift: goes up and down by `dist`. `rise` = its LOWEST point; the next platform is measured from its TOP point. */
  lift(gap: number, rise: number, w: number, d: number, m: { dist: number; period: number; phase?: number }, o: PlaceOptions = {}): Platform {
    const p = this.place(gap, rise + m.dist / 2, w, d, { ...o, type: 'lift', mover: { kind: 'move', dir: [0, 1, 0], dist: m.dist, period: m.period, phase: m.phase ?? 0 } });
    this.c.top += m.dist / 2;
    return p;
  }

  /** A cracked floor that falls soon after you land on it. */
  crumble(gap: number, rise: number, w: number, d: number, o: PlaceOptions = {}): Platform {
    return this.place(gap, rise, w, d, { ...o, type: 'crumble', mover: { kind: 'crumble' } });
  }

  /** A block that is solid for the first `on` part (0..1) of every `period` seconds. */
  blink(gap: number, rise: number, w: number, d: number, b: { period: number; on: number; phase?: number }, o: PlaceOptions = {}): Platform {
    return this.place(gap, rise, w, d, { ...o, type: 'blink', mover: { kind: 'blink', period: b.period, on: b.on, phase: b.phase ?? 0 } });
  }

  /**
   * A laser across the current platform, `at` metres from its near edge.
   * low = jump over it, high = slide under it. sweep 'up' bobs it up and down,
   * 'side' makes it a standing beam that sweeps across the platform.
   */
  laser(at: number, l: LaserOpts): void {
    const c = this.c;
    at *= this.size;
    const a = -c.hf + at;
    const x = c.x + c.fx * a, z = c.z + c.fz * a;
    const rx = -c.fz, rz = c.fx;
    const width = c.hr * 2 + 1.2, t = 0.08;
    let centre: [number, number, number], size: [number, number, number], dir: [number, number, number] = [0, 1, 0];
    if (l.sweep?.axis === 'side') {
      centre = [x, c.top + 1.3, z];
      size = this.alongX() ? [t, 2.6, t] : [t, 2.6, t];
      dir = [rx, 0, rz];
    } else {
      centre = [x, c.top + (l.height === 'low' ? 0.45 : 1.25), z];
      size = this.alongX() ? [t, t, width] : [width, t, t];
    }
    const def: LaserDef = { kind: 'laser', centre, size, dir, dist: (l.sweep?.dist ?? 0) * (l.sweep?.axis === 'side' ? this.size : 1), period: l.sweep?.period ?? 1, phase: l.sweep?.phase ?? 0 };
    this.movers.push(def);
    this.pendingLasers = [...(this.pendingLasers ?? []), def];
  }

  // ------------------------------------------------------------ gadgets ---

  /** A jump pad platform (touch it and it launches you). Use G.padRise / G.padGap for the platform after it. */
  pad(gap: number, rise: number, w: number, d: number, o: PlaceOptions = {}): Platform {
    return this.place(gap, rise, w, d, { ...o, gadget: 'pad' });
  }

  /** A speed strip platform (it fires you forward). Jump off its far end over G.boostGap. */
  strip(gap: number, rise: number, w: number, d: number, o: PlaceOptions = {}): Platform {
    return this.place(gap, rise, w, d, { ...o, gadget: 'strip' });
  }

  /**
   * A grind rail from just past the current platform's far edge, `len` m long, climbing `rise`.
   * Jump onto it, ride it, and jump off its end to the next platform: `exitGap` m past the rail's
   * end and `exitRise` relative to the rail's end.
   */
  rail(len: number, rise: number, exitGap: number, exitRise: number, w: number, d: number, o: PlaceOptions = {}): Platform {
    const c = this.c;
    const y0 = c.top + 0.5, startAlong = c.hf + 0.4;
    const a: [number, number, number] = [c.x + c.fx * startAlong, y0, c.z + c.fz * startAlong];
    const b: [number, number, number] = [a[0] + c.fx * len, y0 + rise, a[2] + c.fz * len];
    const def: RailDef = { kind: 'rail', a, b, speed: RAIL_SPEED };
    this.gadgets.push(def);
    const p = this.place(0.4 + len + exitGap, 0.5 + rise + exitRise, w, d, { ...o, type: 'rail' });
    this.segments[this.segments.length - 1].rail = def;
    return p;
  }

  /** The next platform, with wind blowing across the gap (side +1 = pushes you right). gust = it blows in bursts. */
  wind(gap: number, rise: number, w: number, d: number, m: { strength: number; side: 1 | -1; gust?: { period: number; on: number; phase?: number } }, o: PlaceOptions = {}): Platform {
    const c = this.c;
    const rx = -c.fz, rz = c.fx, fx = c.fx, fz = c.fz;
    const from = { x: c.x, z: c.z, top: c.top, hf: c.hf };
    const p = this.place(gap, rise, w, d, { ...o, type: 'wind' });
    const a0 = from.hf - 0.3, a1 = from.hf + gap + 0.3, lat = 8;
    const pts = [[a0, -lat], [a0, lat], [a1, -lat], [a1, lat]].map(([al, la]) => [from.x + fx * al + rx * la, from.z + fz * al + rz * la]);
    const def: WindDef = {
      kind: 'wind',
      min: [Math.min(...pts.map((q) => q[0])), Math.min(from.top, p.top) - 5, Math.min(...pts.map((q) => q[1]))],
      max: [Math.max(...pts.map((q) => q[0])), Math.max(from.top, p.top) + 6, Math.max(...pts.map((q) => q[1]))],
      accel: [rx * m.side * m.strength, 0, rz * m.side * m.strength],
      gust: m.gust ? { period: m.gust.period, on: m.gust.on, phase: m.gust.phase ?? 0 } : undefined,
    };
    this.gadgets.push(def);
    this.segments[this.segments.length - 1].wind = def;
    return p;
  }

  /** An updraft: a column of rising air in a 3.2 m gap, lifting you up to a platform `rise` m higher. */
  updraft(rise: number, w: number, d: number, o: PlaceOptions = {}): Platform {
    const c = this.c;
    const gap = 3.2, half = 1.3;
    const mid = c.hf + gap / 2;
    const x = c.x + c.fx * mid, z = c.z + c.fz * mid;
    const alongX = this.alongX();
    const hx = alongX ? gap / 2 - 0.15 : half, hz = alongX ? half : gap / 2 - 0.15;
    const top0 = c.top;
    const p = this.place(gap, rise, w, d, { ...o, type: 'updraft' });
    const def: WindDef = { kind: 'wind', min: [x - hx, top0 - 6, z - hz], max: [x + hx, top0 + rise + 0.9, z + hz], accel: [0, UPDRAFT.accel, 0], maxUp: UPDRAFT.maxUp };
    this.gadgets.push(def);
    this.segments[this.segments.length - 1].wind = def;
    return p;
  }

  // ----------------------------------------------------- demolition works ---

  /** A bullseye target (`spot` is measured from the current platform). */
  private makeTarget(spot: TargetSpot): TargetDef {
    const c = this.c, rx = -c.fz, rz = c.fx;
    const al = spot.at !== undefined ? -c.hf + spot.at * this.size : c.hf + (spot.ahead ?? 0);
    // (indoors: on the room's wall)
    const lat = this.roomWidth ? spot.side * (this.roomWidth / 2 - 0.35) - this.roomShift : spot.side * (c.hr + spot.out);
    const pos: [number, number, number] = [c.x + c.fx * al + rx * lat, c.top + spot.up, c.z + c.fz * al + rz * lat];
    // face back toward the middle of this platform
    const fx = c.x - pos[0], fz = c.z - pos[2], fl = Math.hypot(fx, fz) || 1;
    const t: TargetDef = { kind: 'target', pos, facing: [fx / fl, 0, fz / fl], owner: this.last.index, links: [] };
    this.works.push(t);
    return t;
  }

  /** A metal gate across the current platform `at` m from its near edge; shoot the target at `spot` to open it. */
  gate(at: number, spot: TargetSpot): TargetDef {
    const gate = this.makeGate(at);
    const target = this.makeTarget(spot);
    target.links.push(gate);
    this.pendingGate = { gate, target };
    return target;
  }

  /** A door across the current platform `at` m from its near edge, opened by a pressure plate. */
  door(at: number, plate: PlateDef): GateDef {
    const gate = this.makeGate(at);
    gate.owner = plate.owner;
    plate.links.push(gate);
    this.pendingGate = { gate };
    return gate;
  }

  /**
   * A pressure plate on the current platform, `at` m from its near edge (lat = sideways, + = right).
   * Its doors / bridges are open while you stand on it and for `hold` s after (Easy: 50% longer).
   * crate: a crate on a track beside it, that you push onto the plate to hold it down for good
   * (then `hold` is short: standing on it yourself isn't enough).
   */
  plate(at: number, o: { lat?: number; hold?: number; crate?: boolean } = {}): PlateDef {
    const c = this.c, rx = -c.fz, rz = c.fx;
    const al = -c.hf + at * this.size, lat = o.lat ?? 0;
    const plate: PlateDef = {
      kind: 'plate', centre: [c.x + c.fx * al + rx * lat, c.top, c.z + c.fz * al + rz * lat], size: [1.7, 1.7],
      owner: this.last.index, links: [], hold: (o.hold ?? 3) * (this.size > 1 ? 1.5 : 1),
    };
    if (o.crate) {
      const s = CRATE_SIZE.floor, homeAlong = -c.hf + 1.8 + s / 2;
      const crate: CrateDef = {
        kind: 'crate', box: boxFromCentre(0, 0, 0, s, s, s), size: s, crane: false, owner: this.last.index,
        home: [c.x + c.fx * homeAlong + rx * lat, c.top + s / 2, c.z + c.fz * homeAlong + rz * lat], axis: [c.fx, 0, c.fz], len: al - homeAlong,
      };
      this.boxes.push(crate.box);
      this.works.push(crate);
      plate.crate = crate;
    }
    this.works.push(plate);
    this.pendingPlate = plate;
    return plate;
  }

  /** A gate across the current platform (no target yet). */
  private makeGate(at: number): GateDef {
    const c = this.c;
    at *= this.size;
    const a = -c.hf + at, thick = 0.5, height = 4.2, width = c.hr * 2 + 3;
    const x = c.x + c.fx * a, z = c.z + c.fz * a, y = c.top + height / 2;
    const sx = this.alongX() ? thick : width, sz = this.alongX() ? width : thick;
    const box = boxFromCentre(x, y, z, sx, height, sz);
    this.boxes.push(box);
    const body = new CANNON.Body({ mass: 0, shape: new CANNON.Box(new CANNON.Vec3(sx / 2, height / 2, sz / 2)), position: new CANNON.Vec3(x, y, z) });
    this.world.addBody(body);
    this.bodies.push(body);
    const gate: GateDef = { kind: 'gate', box, centre: [x, y, z], size: [sx, height, sz], owner: this.last.index, body };
    this.works.push(gate);
    return gate;
  }

  /**
   * A bridge platform that's hidden (dropped `drop` m below its place) until you shoot its target.
   * target: where the target goes (from the current platform), or an earlier target to share.
   * hold: seconds before it slides back down (0 = it stays). Easy holds 60% longer.
   */
  bridge(gap: number, rise: number, w: number, d: number, m: { target?: TargetSpot | TargetDef; plate?: PlateDef; hold?: number; drop?: number }, o: PlaceOptions = {}): { platform: Platform; target: TargetDef; link: BridgeDef } {
    if (m.plate) return this.plateBridge(gap, rise, w, d, m.plate, m.drop, o);
    const target = 'kind' in m.target! ? m.target as TargetDef : this.makeTarget(m.target as TargetSpot);
    const p = this.place(gap, rise, w, d, { ...o, type: 'bridge', virtual: true });
    const sy = 0.5;
    const size: [number, number, number] = [p.maxX - p.minX, sy, p.maxZ - p.minZ];
    const box = boxFromCentre(p.x, p.top - sy / 2, p.z, ...size);
    this.boxes.push(box);
    const def: BridgeDef = { kind: 'bridge', box, centre: [p.x, p.top - sy / 2, p.z], size,
      away: [0, -(m.drop ?? 7), 0], hold: (m.hold ?? 0) * (this.size > 1 ? 1.6 : 1), owner: target.owner, platform: p };
    p.works = def;
    target.links.push(def);
    this.works.push(def);
    this.segments[this.segments.length - 1].target = target;
    return { platform: p, target, link: def };
  }

  /** A bridge raised by a pressure plate (see bridge). */
  private plateBridge(gap: number, rise: number, w: number, d: number, plate: PlateDef, drop = 7, o: PlaceOptions = {}): { platform: Platform; target: TargetDef; link: BridgeDef } {
    const p = this.place(gap, rise, w, d, { ...o, type: 'bridge', virtual: true });
    const sy = 0.5;
    const size: [number, number, number] = [p.maxX - p.minX, sy, p.maxZ - p.minZ];
    const box = boxFromCentre(p.x, p.top - sy / 2, p.z, ...size);
    this.boxes.push(box);
    const def: BridgeDef = { kind: 'bridge', box, centre: [p.x, p.top - sy / 2, p.z], size, away: [0, -drop, 0], hold: 0, owner: plate.owner, platform: p };
    p.works = def;
    plate.links.push(def);
    this.works.push(def);
    return { platform: p, target: undefined as unknown as TargetDef, link: def };
  }

  /**
   * Make two targets SWITCHES that contradict each other: `a` (red) opens its things but closes
   * `b`'s, and `b` (blue) opens its things but closes `a`'s. Shoot them in the right order!
   */
  contradict(a: TargetDef, b: TargetDef): void {
    const RED = 0xff3a3a, BLUE = 0x3a8cff;
    a.isSwitch = b.isSwitch = true;
    a.color = RED; b.color = BLUE;
    a.closes = [...b.links]; b.closes = [...a.links];
    for (const l of a.links) l.color = RED;
    for (const l of b.links) l.color = BLUE;
  }

  /** A crate on the current platform that you push to its far edge, to climb up to a high next platform. */
  crateClimb(gap: number, rise: number, w: number, d: number, o: PlaceOptions = {}): Platform {
    const c = this.c, s = CRATE_SIZE.floor, rx = -c.fz, rz = c.fx;
    const homeAlong = -c.hf + 2.6, endAlong = c.hf - s / 2;
    const lat = o.shift ?? 0;                                   // (off to one side, so you don't land on it)
    const def: CrateDef = {
      kind: 'crate', box: boxFromCentre(0, 0, 0, s, s, s), size: s, crane: false, owner: this.last.index,
      home: [c.x + c.fx * homeAlong + rx * lat, c.top + s / 2, c.z + c.fz * homeAlong + rz * lat], axis: [c.fx, 0, c.fz], len: endAlong - homeAlong,
    };
    this.boxes.push(def.box);
    this.works.push(def);
    this.pendingCrate = def;
    return this.place(gap, rise, w, d, { ...o, type: 'crateClimb' });
  }

  /**
   * A crane crate hanging just past the current platform (its top level with it): shoot it and it
   * slides `len` m out over the gap (on a girder), making a stepping stone. The crate is the next
   * platform; place the one after it with G.craneGap. slideBack = m/s it slides home (after waiting a moment)
   * again when nobody stands on it. Needs a long platform to shoot from (8 m).
   */
  crane(len: number, o: { slideBack?: number } = {}): Platform {
    const c = this.c, s = CRATE_SIZE.crane * Math.min(1.25, Math.max(1, this.size)), up = 0;   // (Easy: a bigger crate)
    const lift = 1.2;                                     // it starts this much higher (you can see it and hit it), and lowers as it goes out
    const homeAlong = c.hf + 0.3 + s / 2;
    const def: CrateDef = {
      kind: 'crate', box: boxFromCentre(0, 0, 0, s, s, s), size: s, crane: true, owner: this.last.index,
      home: [c.x + c.fx * homeAlong, c.top + up + lift - s / 2, c.z + c.fz * homeAlong], axis: [c.fx, 0, c.fz], len, slideBack: o.slideBack, drop: lift,
      slideHold: o.slideBack ? (this.size > 1 ? 4.5 : 2.5) : 0,      // it waits at the end this long first (Easy: longer)
    };
    this.boxes.push(def.box);
    this.works.push(def);
    // the crate's platform record (works.ts keeps it where the crate is); placed where it ends up
    const p = this.place(0.3 + len, up, s / this.size, s / this.size, { type: 'crane', virtual: true });
    p.works = def;
    def.platform = p;
    this.segments[this.segments.length - 1].crate = def;
    return p;
  }

  // ------------------------------------------------------------ indoors ---

  /**
   * Indoors: the width of the room(s) from here on (m, before the difficulty's size). A narrow one
   * (about 3 m) is a corridor: you can wall-jump between its walls. Changing it starts a new room.
   */
  room(width: number): void { this.roomWidth = width <= 3.6 ? 2.8 : round1(width * Math.max(0.85, Math.min(1.15, this.size))); }   // (wall-jump corridors: always 2.8 m)

  /**
   * Indoors: go through a door into the NEXT room, onto a floor `d` m deep (just past the door).
   *   height < 1.8 : a low door, slide under it        rise : the next room's floor is higher (climb to the door)
   *   gap          : how far past the doorway the floor starts (default: a step)
   */
  doorway(d: number, o: { width?: number; height?: number; rise?: number; gap?: number; type?: SegmentType; cp?: boolean; finish?: boolean } = {}): Platform {
    const h = o.height ?? 3.2, gap = o.gap ?? 0, low = h < 1.8;      // (the floor runs right up to the door)
    this.pendingDoor = { w: o.width ?? 2.6, h };
    if (low) this.pendingBars = [this.c.hf * 2 + gap / 2];         // (slide under it: m from the floor's near edge)
    return this.place(gap, o.rise ?? 0, 5, d, { type: o.type ?? (low ? 'slide' : 'run'), cp: o.cp, finish: o.finish });
  }

  /**
   * Indoors: turn right round (180°) where you are. The route comes back the way it went, in the SAME
   * room (a switchback): run to the end of a room, quick-turn, and come back along the other wall.
   */
  uturn(): void {
    const c = this.c;
    c.fx = -c.fx; c.fz = -c.fz;
    this.roomShift = -this.roomShift;                 // (right is now left)
    this.pendingUturn = true;
  }

  /**
   * A switchback room: wall-run to the far end, climb up, quick-turn (180°), wall-run back along the
   * OTHER wall to a ledge, and leave through a door in that wall (the next floor: doorway()).
   */
  switchback(G: { wallRun: number; climbGap: number; climbRise: number }, side: 1 | -1 = 1): void {
    // (side -1: the mirror image: in along the left wall, out to the left)
    this.wallRun(side, G.wallRun, -0.8, 5, 5);
    this.place(G.climbGap, G.climbRise, 5, 4, { type: 'climb' });
    this.uturn();
    this.wallRun(side, G.wallRun, -0.8, 5, 6, { ledge: side });
    this.turn(side);                                  // out through the wall beside the ledge
  }

  /** A turret on the room's wall (side -1 left / +1 right), `at` m along the current floor, `up` m above it. */
  turret(at: number, side: 1 | -1, up = 2.2): EnemyDef {
    const c = this.c, rx = -c.fz, rz = c.fx;
    const al = -c.hf + at * this.size, lat = side * ((this.roomWidth || c.hr * 2 + 2) / 2 - 0.6) - this.roomShift;
    const e: EnemyDef = { kind: 'turret', pos: [c.x + c.fx * al + rx * lat, c.top + up, c.z + c.fz * al + rz * lat], owner: this.last.index };
    this.enemies.push(e);
    this.pendingEnemies = [...(this.pendingEnemies ?? []), e];
    return e;
  }

  /** A drone patrolling over the gap ahead ('side' = across the room, 'along' = toward you), `ahead` m past the current floor. */
  drone(ahead: number, m: { axis: 'side' | 'along'; dist: number; period: number; phase?: number; up?: number; wall?: 1 | -1 }): EnemyDef {
    const c = this.c, rx = -c.fz, rz = c.fx;
    // (wall: patrols right beside that wall, where you wall-run)
    const al = c.hf + ahead, lat = (m.wall ? m.wall * ((this.roomWidth || 8) / 2 - 1) : 0) - this.roomShift;
    const dir: [number, number, number] = m.axis === 'side' ? [rx, 0, rz] : [c.fx, 0, c.fz];
    const dist = m.axis === 'side' ? Math.min(m.dist, (this.roomWidth || 8) - 1.5) : m.dist;
    const e: EnemyDef = { kind: 'drone', pos: [c.x + c.fx * al + rx * lat, c.top + (m.up ?? 1.3), c.z + c.fz * al + rz * lat], owner: this.last.index,
      patrol: { dir, dist, period: m.period, phase: m.phase ?? 0 } };
    this.enemies.push(e);
    this.pendingEnemies = [...(this.pendingEnemies ?? []), e];
    return e;
  }

  /**
   * Stairs up (or down) to the next floor: `rise` m higher, `len` m of steps. You walk up them
   * (each step is low enough to step onto); the floor they lead to is w x d.
   */
  stairs(rise: number, len: number, w: number, d: number, o: PlaceOptions = {}): Platform {
    const c = this.c, n = Math.max(2, Math.ceil(Math.abs(rise) / 0.32)), sw = this.roomWidth || c.hr * 2;
    for (let i = 0; i < n; i++) {
      const a = c.hf + (i + 0.5) * (len / n), top = c.top + (i + 1) * (rise / n);   // each step a little higher (or lower)
      this.block(c.x + c.fx * a, top - 2, c.z + c.fz * a, this.alongX() ? len / n + 0.01 : sw, 4, this.alongX() ? sw : len / n + 0.01);
    }
    return this.place(len, rise, w, d, { ...o, type: 'stairs' });
  }

  /** A low ceiling over the NEXT jump, `h` m above the current floor: jump too high and you bump your head. */
  lowCeiling(h: number): void { this.pendingCeiling = h; }

  /** (the slab of a low ceiling: from the start platform's far end, over the gap, onto the next floor) */
  private lowCeilingSlab(s: Segment, h: number): void {
    const F = s.from, T = s.to, fx = s.fx, fz = s.fz;
    const alongX = Math.abs(fx) > 0.5;
    const fHalf = (alongX ? F.maxX - F.minX : F.maxZ - F.minZ) / 2, tHalf = (alongX ? T.maxX - T.minX : T.maxZ - T.minZ) / 2;
    const a0 = fHalf - 2.5, a1 = ((T.x - F.x) * fx + (T.z - F.z) * fz) - tHalf + 2.5;
    const mid = (a0 + a1) / 2, len = a1 - a0, wide = this.roomWidth || Math.max(F.maxX - F.minX, F.maxZ - F.minZ);
    const y = F.top + h + 0.4;
    this.block(F.x + fx * mid, y, F.z + fz * mid, alongX ? len : wide, 0.8, alongX ? wide : len, 'wall');
    this.block(F.x + fx * (a0 + 0.05), y - 0.45, F.z + fz * (a0 + 0.05), alongX ? 0.1 : wide, 0.1, alongX ? wide : 0.1, 'danger', false);   // a warning stripe on its edge
  }

  /**
   * A crusher over the current floor, `at` m from its near edge: a heavy block that rises and slams
   * down. Walk (or slide) under it while it's up. Counts as a laser for the robot.
   */
  crusher(at: number, m: { period: number; phase?: number }): void {
    const c = this.c;
    const a = -c.hf + at * this.size;
    const x = c.x + c.fx * a, z = c.z + c.fz * a;
    const width = this.roomWidth || c.hr * 2 + 0.6, depth = 2.2, height = 3;
    const low = c.top + 0.05 + height / 2, high = c.top + 3.7 + height / 2;
    const def: LaserDef = {
      kind: 'laser', crusher: true, centre: [x, (low + high) / 2, z], size: this.alongX() ? [depth, height, width] : [width, height, depth],
      dir: [0, 1, 0], dist: high - low, period: m.period, phase: m.phase ?? 0,
    };
    this.movers.push(def);
    this.pendingLasers = [...(this.pendingLasers ?? []), def];
  }

  /** The next floor, with a big fan at the far side blowing back at you over the gap (strength m/s²). */
  fan(gap: number, rise: number, w: number, d: number, m: { strength: number }, o: PlaceOptions = {}): Platform {
    const c = this.c, fx = c.fx, fz = c.fz, rx = -fz, rz = fx;
    const from = { x: c.x, z: c.z, top: c.top, hf: c.hf };
    const p = this.place(gap, rise, w, d, { ...o, type: 'fan' });
    const a0 = from.hf - 0.3, a1 = from.hf + gap + 0.3, lat = (this.roomWidth || 8) / 2;
    const pts = [[a0, -lat], [a0, lat], [a1, -lat], [a1, lat]].map(([al, la]) => [from.x + fx * al + rx * la, from.z + fz * al + rz * la]);
    const pAlong = (p.x - from.x) * fx + (p.z - from.z) * fz, pHalf = Math.abs(fx) > 0.5 ? (p.maxX - p.minX) / 2 : (p.maxZ - p.minZ) / 2;
    const fanAlong = pAlong + pHalf + 1.5, r = Math.min(3.2, lat - 0.3);
    const def: WindDef = {
      kind: 'wind',
      min: [Math.min(...pts.map((q) => q[0])), Math.min(from.top, p.top) - 4, Math.min(...pts.map((q) => q[1]))],
      max: [Math.max(...pts.map((q) => q[0])), Math.max(from.top, p.top) + 5, Math.max(...pts.map((q) => q[1]))],
      accel: [-fx * m.strength, 0, -fz * m.strength],
      fan: { at: [from.x + fx * fanAlong, p.top + r + 0.3, from.z + fz * fanAlong], face: [-fx, 0, -fz], radius: r },
    };
    this.gadgets.push(def);
    this.segments[this.segments.length - 1].wind = def;
    return p;
  }

  /**
   * Indoors: the rooms from the next door on are PIT rooms (a deep drop between the floors: fall in and
   * you're back on the last floor), or, pit(false), SOLID rooms again (a real floor: miss a jump and you
   * land on it and climb back up). Call it just before the doorway() into the room.
   */
  pit(on = true): void { this.pitNow = on; }

  /** A door across the current floor `at` m from its near edge, open for the first `open` part of every `period` s. */
  timedDoor(at: number, m: { period: number; open: number; phase?: number }): GateDef {
    const gate = this.makeGate(at);
    gate.cycle = { period: m.period, open: Math.min(0.9, m.open * (this.size > 1 ? 1.25 : 1)), phase: m.phase ?? 0 };
    this.pendingGate = { gate };
    return gate;
  }

  turn(dir: -1 | 1): void {                           // -1 = left, +1 = right
    // indoors: a turn starts a new room whose middle line is the cursor's: never straight off a wall ledge
    // (straight off a wall ledge is fine through THAT wall, but not back across the room)
    if (this.roomWidth && Math.abs(this.roomShift) > 0.01 && Math.sign(this.roomShift) !== dir) throw new Error('indoor level: from a wall ledge, turn through its own wall (or put a floor first)');
    this.roomShift = 0;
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
    // (indoors the wall is part of the room's wall: flush with it, so it's still there through a doorway)
    // (indoors: on the room's wall, measured from the room's middle, wherever the cursor is)
    const lat = this.roomWidth ? this.roomWidth / 2 + 0.15 - side * this.roomShift : Math.max(2.75, c.hr + 0.75);
    this.wallBeside(side, c.hf - 0.6, c.hf + gap, lat, c.top + 3.6);
    if (this.roomWidth) {                             // indoors: a glowing stripe marks the wall you can run on
      const rx = -c.fz, rz = c.fx, mid = (c.hf - 0.6 + c.hf + gap) / 2, len = gap + 0.6;
      this.block(c.x + c.fx * mid + rx * side * (lat - 0.16), c.top + 2.4, c.z + c.fz * mid + rz * side * (lat - 0.16),
        this.alongX() ? len : 0.04, 0.12, this.alongX() ? 0.04 : len, 'trim', false);
    }
    return this.place(gap, rise, w, d, { ...o, type: 'wallRun', side });
  }

  /** Two parallel walls, one after the other on opposite sides: run, jump across, run. */
  staggered(lenA: number, lenB: number, rise: number, w: number, d: number, o: PlaceOptions = {}): Platform {
    const c = this.c, width = 2.8, lat = width / 2 + 0.15, h = c.top + 4;
    if (!(this.roomWidth && this.roomWidth <= 3.6)) {      // (in a narrow corridor the room's own walls do it)
      this.wallBeside(+1, c.hf, c.hf + lenA, lat, h);
      this.wallBeside(-1, c.hf + lenA + 0.5, c.hf + lenA + 0.5 + lenB, lat, h);
    }
    const gap = lenA + 0.5 + lenB + 0.5;
    return this.place(gap, rise, w, d, { ...o, type: 'staggered', side: +1, wallEnd: lenA, shift: -1 });
  }

  /** Two long parallel walls over a gap: wall-jump back and forth. */
  zigzag(gap: number, rise: number, w: number, d: number, o: PlaceOptions = {}): Platform {
    const c = this.c, width = 2.8, lat = width / 2 + 0.15, h = c.top + 4;
    if (!(this.roomWidth && this.roomWidth <= 3.6)) {      // (in a narrow corridor the room's own walls do it)
      this.wallBeside(-1, c.hf, c.hf + gap, lat, h);
      this.wallBeside(+1, c.hf, c.hf + gap, lat, h);
    }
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
      mesh.castShadow = name === 'plat' || name === 'wall' || name === 'danger' || name === 'hull';
      mesh.receiveShadow = true;
      group.add(mesh);
    }
    scene.add(group);
    return group;
  }
}

