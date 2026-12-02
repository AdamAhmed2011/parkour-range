// ============================================================================
// tilemap.ts — indoor levels drawn as a MAP of tiles (World 5, and every level
// made in the level editor).
//
// A map is a grid seen from above. Every tile is 1.5 m square, and has a type
// (one character) and a floor height (in 0.5 m steps). There are no floating
// platforms: the floor is one piece, walls go up to the ceiling, and you get
// through by moving well: run along walls past spikes, jump the gaps, climb the
// raised parts, slide under low ceilings and drones, and deal with the enemies.
//
// Tile characters (the editor uses the same ones):
//   #  wall            .  floor           ^  spikes          _  low ceiling (slide)
//   x  spike trap (up in the first half of each cycle)   X  spike trap (second half)
//   S  start   C  checkpoint   F  finish      p  jump pad
//   t  turret (put it on a WALL tile next to the floor it watches)
//   r  rocket spot: a hint painted on the floor (rocket jumps work anywhere in a map level)
//   b  cracked wall: blocks the way until you blow it up with a rocket
//   k  spiked wall: a wall covered in spikes. Touch it (or try to wall-run on it) and you're done
//   T  switch (on a WALL tile, like a turret): shoot it to open the gates nearest it
//   g  gate: a metal door across the floor, opened by its switch
//   d / D  drone flying across / down the map at head height (slide under it)
//   o / O  saw blade running across / down the map along the floor (jump it)
//   c  chaser (rolls after you when it sees you)
//   h  heavy turret (on a WALL tile: bursts, takes two rockets)   n  sniper (on a WALL tile: laser, then a fast shot)
//   m  mine (on the floor: arms when you get close, then blows)
// Heights: one character per tile, 0-9 then a-z (10-35) then A-Z (36-61), in 0.5 m steps (up to 30.5 m).
//
// buildMapLevel turns a map into a Level the game plays like any other: the
// start, checkpoints and finish become the level's "platforms" (pads on the
// floor), so the timer, checkpoints and respawning work as usual.
// ============================================================================

import * as THREE from 'three';
import { Box } from './collision';
import { panelTexture, hazardTexture, metalWallTexture, diamondPlateTexture } from './textures';
import { Enemies, EnemyDef, CHASER } from './enemies';
import { Gadgets, GadgetDef, PAD_SPEED } from './gadgets';
import { Clockwork } from './clockwork';
import { Works } from './works';
import { BEAM, levelTrim } from './builder';
import { BreakableWall, brickMaterial } from './breakable';
import { TargetDef, GateDef, WorksDef } from './works';
import * as CANNON_RT from 'cannon-es';
import type { Difficulty } from './difficulty';
import type { Level, LevelDef, LevelSystem, Platform } from './level';
import type { Player } from './player';

/** Metres per tile, and per height step. */
export const TILE = 1.5;
export const STEP = 0.5;
/** A low-ceiling tile's ceiling, above its floor (sliding / crouching you're 1.0 m tall). */
export const LOW = 1.3;
/** How far below the lowest floor the walls and floors go down. */
const BASE = -2;

/** A map, as saved by the editor (plain data: it goes to JSON and back unchanged). */
export interface MapDef {
  /** grid size in tiles */
  w: number; h: number;
  /** h rows of w tile characters (see the list at the top) */
  tiles: string[];
  /** h rows of w height characters (0-9, a-z); missing = all 0 */
  heights?: string[];
  /** one ceiling height for the whole map (m); default: each room's ceiling is 6.5 m above the highest floor near it */
  ceiling?: number;
  /** seconds per spike-trap cycle (default 2.4) */
  trapPeriod?: number;
  /** signs: shown on the wall nearest the tile, and on screen when you get there */
  signs?: { x: number; y: number; title: string; text: string }[];
}

/** What a tile is, for building, collisions and the route checker. */
export type Kind = 'wall' | 'floor' | 'spikes' | 'trapA' | 'trapB' | 'low' | 'crack';
export interface Cell { kind: Kind; h: number; ch: string; /** its place in the grid */ i: number }

export const TILE_NAMES: Record<string, string> = {
  '#': 'Wall', '.': 'Floor', '^': 'Spikes', '_': 'Low ceiling', x: 'Spike trap A', X: 'Spike trap B',
  S: 'Start', C: 'Checkpoint', F: 'Finish', p: 'Jump pad', t: 'Turret (on a wall)',
  d: 'Drone (across)', D: 'Drone (down)', o: 'Saw (across)', O: 'Saw (down)', c: 'Chaser',
  r: 'Rocket spot', b: 'Cracked wall', T: 'Switch (on a wall)', g: 'Gate', k: 'Spiked wall',
  h: 'Heavy turret (on a wall)', n: 'Sniper (on a wall)', m: 'Mine',
};

export function kindOf(ch: string): Kind {
  if (ch === '#' || ch === ' ' || ch === 't' || ch === 'T' || ch === 'k' || ch === 'h' || ch === 'n' || ch === undefined) return 'wall';
  if (ch === 'b') return 'crack';
  if (ch === '^') return 'spikes';
  if (ch === 'x') return 'trapA';
  if (ch === 'X') return 'trapB';
  if (ch === '_') return 'low';
  return 'floor';
}
/** The height characters, lowest first: 0-9, a-z, A-Z (62 steps of 0.5 m). */
export const HEIGHTS = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
export const MAX_HEIGHT = HEIGHTS.length - 1;
export const heightOf = (ch: string | undefined): number => Math.max(0, ch ? HEIGHTS.indexOf(ch) : 0);
export const heightChar = (n: number): string => HEIGHTS[Math.max(0, Math.min(MAX_HEIGHT, Math.round(n)))];

/** Headroom (m) above the highest floor near a tile, and how near "near" is (tiles). Jump pads get more. */
const HEADROOM = 6.5, NEAR = 4, PAD_ROOM = 5.5;

/** The map as a grid of cells (outside the map = wall). */
export class Grid {
  readonly cells: Cell[];
  /** each tile's ceiling (m): the room's own height (low tiles: see ceilAt) */
  private readonly ceil: Float32Array;
  constructor(readonly map: MapDef) {
    this.cells = [];
    for (let y = 0; y < map.h; y++) for (let x = 0; x < map.w; x++) {
      const ch = map.tiles[y]?.[x] ?? '#';
      this.cells.push({ kind: kindOf(ch), h: heightOf(map.heights?.[y]?.[x]), ch, i: y * map.w + x });
    }
    // ceilings: 6.5 m over the highest floor within a few tiles (so a low room isn't 18 m tall just
    // because the level climbs high somewhere else), more over jump pads; or one height for all
    this.ceil = new Float32Array(map.w * map.h);
    for (let y = 0; y < map.h; y++) for (let x = 0; x < map.w; x++) {
      if (map.ceiling) { this.ceil[y * map.w + x] = map.ceiling; continue; }
      let hi = 0, pad = false;
      for (let oy = -NEAR; oy <= NEAR; oy++) for (let ox = -NEAR; ox <= NEAR; ox++) {
        const c = this.at(x + ox, y + oy);
        if (!c || c.kind === 'wall') continue;
        hi = Math.max(hi, c.h);
        if (c.ch === 'p' && Math.abs(ox) <= 2 && Math.abs(oy) <= 2) pad = true;
      }
      this.ceil[y * map.w + x] = Math.round((hi * STEP + HEADROOM + (pad ? PAD_ROOM : 0)) * 2) / 2;
    }
  }
  get w(): number { return this.map.w; }
  get h(): number { return this.map.h; }
  at(x: number, y: number): Cell | null { return x < 0 || y < 0 || x >= this.map.w || y >= this.map.h ? null : this.cells[y * this.map.w + x]; }
  open(x: number, y: number): boolean { const c = this.at(x, y); return !!c && c.kind !== 'wall'; }
  /** the floor's top (m) */
  top(c: Cell): number { return c.h * STEP; }
  /** the highest ceiling anywhere (m): the walls go up this far */
  get ceiling(): number { let hi = 0; for (const v of this.ceil) hi = Math.max(hi, v); return hi; }
  /** the room's ceiling over a tile (m), ignoring low ceilings */
  roomCeil(x: number, y: number): number { return this.ceil[y * this.map.w + x] ?? this.ceiling; }
  /** the ceiling over this tile (m): a low tile's, or its room's */
  ceilAt(c: Cell): number {
    if (c.kind === 'low') return this.top(c) + LOW;
    return this.ceil[c.i];
  }
  /** tile centre in the world */
  cx(x: number): number { return (x + 0.5) * TILE; }
  cz(y: number): number { return (y + 0.5) * TILE; }
  /** world → tile */
  tx(x: number): number { return Math.floor(x / TILE); }
  tz(z: number): number { return Math.floor(z / TILE); }
  /** all tiles with this character */
  find(ch: string): [number, number][] {
    const out: [number, number][] = [];
    for (let y = 0; y < this.map.h; y++) for (let x = 0; x < this.map.w; x++) if (this.cells[y * this.map.w + x].ch === ch) out.push([x, y]);
    return out;
  }
}

const DIRS: [number, number][] = [[0, -1], [1, 0], [0, 1], [-1, 0]];

/** Steps from (sx, sy) to every open tile, walking (ignores how you'd get there: for ordering things along the route). */
export function walkDistances(g: Grid, sx: number, sy: number): number[] {
  const d = new Array(g.w * g.h).fill(Infinity);
  const q: number[] = [sy * g.w + sx];
  d[q[0]] = 0;
  for (let i = 0; i < q.length; i++) {
    const k = q[i], x = k % g.w, y = (k - x) / g.w;
    for (const [dx, dy] of DIRS) {
      const nx = x + dx, ny = y + dy;
      if (!g.open(nx, ny)) continue;
      const nk = ny * g.w + nx;
      if (d[nk] !== Infinity) continue;
      d[nk] = d[k] + 1; q.push(nk);
    }
  }
  return d;
}

/** Problems that stop a map being played (no start, no finish...). Empty = fine. */
export function mapProblems(map: MapDef): string[] {
  const g = new Grid(map), out: string[] = [];
  const s = g.find('S'), f = g.find('F');
  if (s.length !== 1) out.push(s.length ? 'Only one start (S), please' : 'Put a start (S) somewhere');
  if (!f.length) out.push('Put a finish (F) somewhere');
  if (s.length === 1 && f.length) {
    const d = walkDistances(g, s[0][0], s[0][1]);
    if (f.every(([x, y]) => d[y * g.w + x] === Infinity)) out.push('The finish is walled off from the start');
  }
  return out;
}

// --------------------------------------------------------------- drawing ----

/** Builds one merged mesh per material out of quads (only the faces you can see). */
class Faces {
  private pos: number[] = []; private nor: number[] = []; private uv: number[] = []; private idx: number[] = []; private col: number[] = [];
  /** how bright a point is (the baked light: set by the level), 1 = full */
  static light: (x: number, y: number, z: number) => number = () => 1;
  /** how much a corner is tucked away (baked ambient occlusion: 1 = open, less = in a corner) */
  static ao: (x: number, y: number, z: number, n: [number, number, number]) => number = () => 1;
  /** a quad: 4 corners (in order round the edge) and the way it faces; uv from world position (tile = metres / size) */
  quad(c: number[][], n: [number, number, number], size = 2): void {
    const e1 = [c[1][0] - c[0][0], c[1][1] - c[0][1], c[1][2] - c[0][2]], e2 = [c[2][0] - c[0][0], c[2][1] - c[0][1], c[2][2] - c[0][2]];
    const cr = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    if (cr[0] * n[0] + cr[1] * n[1] + cr[2] * n[2] < 0) c = [c[0], c[3], c[2], c[1]];   // (wind it to face n)
    const base = this.pos.length / 3;
    for (const p of c) {
      // (the light is sampled just off the face, on the side it faces)
      const l = Faces.light(p[0] + n[0] * 0.3, p[1] + n[1] * 0.3, p[2] + n[2] * 0.3) * Faces.ao(p[0], p[1], p[2], n);
      this.col.push(l, l, l);
      this.pos.push(p[0], p[1], p[2]); this.nor.push(...n);
      if (n[1] !== 0) this.uv.push(p[0] / size, p[2] / size);
      else if (n[0] !== 0) this.uv.push(p[2] / size, p[1] / size);
      else this.uv.push(p[0] / size, p[1] / size);
    }
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  get empty(): boolean { return this.idx.length === 0; }
  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

/**
 * Merge tiles into as few boxes as possible (for collisions): every run of tiles that `same` says
 * belong together grows right, then down, into the biggest rectangle it can.
 */
function greedy(g: Grid, key: (c: Cell) => string | null, emit: (x0: number, y0: number, x1: number, y1: number, k: string) => void): void {
  const used = new Uint8Array(g.w * g.h);
  for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) {
    if (used[y * g.w + x]) continue;
    const k = key(g.at(x, y)!);
    if (k === null) continue;
    let x1 = x;
    while (x1 + 1 < g.w && !used[y * g.w + x1 + 1] && key(g.at(x1 + 1, y)!) === k) x1++;
    let y1 = y;
    outer: while (y1 + 1 < g.h) {
      for (let xx = x; xx <= x1; xx++) if (used[(y1 + 1) * g.w + xx] || key(g.at(xx, y1 + 1)!) !== k) break outer;
      y1++;
    }
    for (let yy = y; yy <= y1; yy++) for (let xx = x; xx <= x1; xx++) used[yy * g.w + xx] = 1;
    emit(x, y, x1, y1, k);
  }
}

// one set of materials for every map level
// The indoor look: dark industrial steel, diamond-plate floors, hazard stripes on the ledges, and the
// light baked into the geometry (pools of light under the ceiling lamps, darker between them)
const PANEL = panelTexture();
const WALL = metalWallTexture();
const FLOOR = diamondPlateTexture();
const HAZARD = hazardTexture();
HAZARD.wrapS = HAZARD.wrapT = THREE.RepeatWrapping;
const lit = (o: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial => new THREE.MeshStandardMaterial({ vertexColors: true, ...o });
const MATS = {
  floor: lit({ color: 0x9a9688, roughness: 0.75, metalness: 0.2, map: FLOOR }),
  side: lit({ color: 0x6e6a60, roughness: 0.8, metalness: 0.2, map: WALL }),
  wall: lit({ color: 0x7c7a72, roughness: 0.8, metalness: 0.2, map: WALL }),
  spikedWall: lit({ color: 0x5a2a24, roughness: 0.7, metalness: 0.35, map: WALL }),
  ceiling: lit({ color: 0x34322e, roughness: 0.95, map: PANEL }),
  spikeBed: lit({ color: 0x3a1410, roughness: 0.9 }),
  trapBed: lit({ color: 0xb89040, roughness: 0.7, map: HAZARD }),
  spike: new THREE.MeshStandardMaterial({ color: 0x8a8e96, metalness: 0.55, roughness: 0.45 }),
  wallSpike: new THREE.MeshStandardMaterial({ color: 0xc83a2a, emissive: 0x501008, emissiveIntensity: 0.8, metalness: 0.6, roughness: 0.35 }),
  trim: new THREE.MeshStandardMaterial({ color: 0xc8a030, map: HAZARD, emissive: 0x302008, roughness: 0.6 }),
  light: new THREE.MeshBasicMaterial({ color: new THREE.Color(1.35, 1.15, 0.85) }),
  cp: new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 1.7, 0.3) }),
  start: new THREE.MeshBasicMaterial({ color: new THREE.Color(0.4, 1.4, 2.6) }),
  goal: new THREE.MeshBasicMaterial({ color: new THREE.Color(0.4, 2.8, 1.6) }),
  rocket: new THREE.MeshBasicMaterial({ color: new THREE.Color(2.8, 1.0, 0.3) }),
};

/** The parts of a map level that live while it's played: hazards, signs, the safety net. */
export class MapRuntime implements LevelSystem {
  private t = 0;
  private readonly group = new THREE.Group();
  /** traps: the two groups of spikes that go up and down */
  private readonly traps: { mesh: THREE.InstancedMesh; phase: number }[] = [];
  /** a spike or a trap got you */
  onHit: () => void = () => {};
  /** a sign: show its tip */
  onTip: (title: string, text: string) => void = () => {};
  private readonly signsShown = new Set<number>();
  private readonly signs: { x: number; z: number; title: string; text: string }[] = [];
  private lastGood = new THREE.Vector3();
  /** how many times the safety net put the player back */
  escapes = 0;
  private readonly losP = new THREE.Vector3();
  /** cracked walls, by tile (they block sight and the way until a rocket breaks them) */
  readonly cracks = new Map<number, BreakableWall>();
  /** the level's solid boxes (rockets stop on them) */
  boxes: Box[] = [];
  /** spiked wall faces: the plane they're on (x or z = at), the span along it, and how high they go */
  readonly spikedFaces: { axis: 'x' | 'z'; at: number; lo: number; hi: number; y0: number; y1: number; out: number }[] = [];

  constructor(private scene: THREE.Scene, readonly grid: Grid, private trapPeriod: number) { scene.add(this.group); }

  /** a cracked wall that's still standing at this tile? */
  private crackUp(x: number, y: number): boolean { const w = this.cracks.get(y * this.grid.w + x); return !!w && !w.broken; }

  add(o: THREE.Object3D): void { this.group.add(o); }
  addTrap(mesh: THREE.InstancedMesh, phase: number): void { this.traps.push({ mesh, phase }); this.group.add(mesh); }
  addSign(x: number, z: number, title: string, text: string): void { this.signs.push({ x, z, title, text }); }

  /** Is a spike trap with this phase up at time t? (up for the first half of each cycle; a short warning before) */
  trapUp(phase: number, t = this.t): boolean { return frac(t / this.trapPeriod + phase) < 0.5; }
  /** how far up a trap's spikes are (0..1), for drawing: they shoot up fast and sink slowly */
  private trapLift(phase: number): number {
    const f = frac(this.t / this.trapPeriod + phase);
    if (f < 0.5) return Math.min(1, f / 0.04);
    if (f < 0.62) return 1 - (f - 0.5) / 0.12;
    return f > 0.92 ? 0.12 : 0;                              // (a little twitch just before they come up)
  }
  get time(): number { return this.t; }
  get period(): number { return this.trapPeriod; }

  /** The floor you'd stand on at (x, z), or null for walls (and spikes, when `safe`). */
  floorAt(x: number, z: number, safe = false): number | null {
    const tx = this.grid.tx(x), tz = this.grid.tz(z), c = this.grid.at(tx, tz);
    if (!c || c.kind === 'wall' || this.crackUp(tx, tz)) return null;
    if (safe && (c.kind === 'spikes' || c.kind === 'trapA' || c.kind === 'trapB')) return null;
    return this.grid.top(c);
  }
  /** Is this point inside something solid (a wall, under a floor, above a ceiling)? */
  solidAt(p: THREE.Vector3): boolean {
    const tx = this.grid.tx(p.x), tz = this.grid.tz(p.z), c = this.grid.at(tx, tz);
    if (!c || c.kind === 'wall' || this.crackUp(tx, tz)) return true;
    return p.y < this.grid.top(c) - 0.05 || p.y > this.grid.ceilAt(c) + 0.05;
  }
  /** Can a at see b? (marches along the line, in eighths of a tile, so it doesn't see past the corner of a pillar) */
  los(a: THREE.Vector3, b: THREE.Vector3): boolean {
    const d = a.distanceTo(b), n = Math.ceil(d / (TILE / 8)), p = this.losP;
    for (let i = 1; i < n; i++) { p.lerpVectors(a, b, i / n); if (this.solidAt(p)) return false; }
    return true;
  }

  step(dt: number, player: Player): void {
    this.t += dt;
    const p = player.pos, g = this.grid;
    // spikes and traps: your body over the spike bed (the spikes stand 0.2 m in from its edges, so
    // standing right at the edge of the floor next to them, to jump, is fine)
    const c = g.at(g.tx(p.x), g.tz(p.z));
    if (c) {
      const deadly = c.kind === 'spikes' || (c.kind === 'trapA' && this.trapUp(0)) || (c.kind === 'trapB' && this.trapUp(0.5));
      const inX = p.x - g.tx(p.x) * TILE, inZ = p.z - g.tz(p.z) * TILE, m = SPIKE_INSET;
      if (deadly && p.y < g.top(c) + SPIKE_HEIGHT && inX > m && inX < TILE - m && inZ > m && inZ < TILE - m) this.onHit();
    }
    // spiked walls: right up against one (bumping it, or running along it)
    for (const f of this.spikedFaces) {
      const d = (f.axis === 'x' ? p.x - f.at : p.z - f.at) * f.out, along = f.axis === 'x' ? p.z : p.x;
      if (d > -0.05 && d < SPIKED_REACH && along > f.lo + 0.1 && along < f.hi - 0.1 && p.y + player.height > f.y0 && p.y < f.y1) { this.onHit(); break; }
    }
    // signs: show the tip the first time you come near
    this.signs.forEach((s, i) => {
      if (!this.signsShown.has(i) && Math.hypot(p.x - s.x, p.z - s.z) < 3.5) { this.signsShown.add(i); this.onTip(s.title, s.text); }
    });
  }

  /** The safety net's "last good spot" (after a respawn: where you were put). */
  resetSafeSpot(p: THREE.Vector3): void { this.lastGood.copy(p); }

  /** Safety net: if the player is somehow inside a wall / outside the map, put them back where they last were. */
  contain(player: Player): boolean {
    const p = player.pos, c = this.grid.at(this.grid.tx(p.x), this.grid.tz(p.z));
    const bad = !c || c.kind === 'wall' || p.y < this.grid.top(c) - 1 || p.y > this.grid.ceilAt(c) + 0.5;
    if (!bad) { this.lastGood.copy(p); return false; }
    p.copy(this.lastGood); player.vel.set(0, Math.min(0, player.vel.y), 0);
    this.escapes++;
    return true;
  }

  render(): void {
    for (const tr of this.traps) tr.mesh.position.y = (this.trapLift(tr.phase) - 1) * 0.62;
  }
  reset(startTime = 0): void { this.t = startTime; this.signsShown.clear(); }
  restoreFrom(): void { /* nothing */ }
  /** rockets stop on the walls, floors and ceilings (they aren't in the physics world) */
  solidBoxes(out: Box[]): void { for (const b of this.boxes) out.push(b); }
  dispose(): void {
    this.scene.remove(this.group);
    this.group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.geometry.dispose(); });
  }
}

const frac = (v: number): number => v - Math.floor(v);
/** How far in from a spike tile's edges your body has to be for the spikes to get you (m). */
export const SPIKE_INSET = 0.25;
/** ...and how low: landing on them or walking into them, not jumping off the floor next to them. */
export const SPIKE_HEIGHT = 0.25;
/** A spiked wall gets you when your body (its middle) is this close to it: touching it (you're 0.3 m round). */
export const SPIKED_REACH = 0.42;

/** Build a map level: geometry, collisions, pads, hazards, enemies. */
export function buildMapLevel(scene: THREE.Scene, world: CANNON_RT.World, def: LevelDef, map: MapDef, diff: Difficulty): Level {
  const g = new Grid(map);
  const problems = mapProblems(map);
  if (problems.length) throw new Error(`Map "${def.id}": ${problems.join('; ')}`);
  const C = g.ceiling, T = TILE;
  const boxes: Box[] = [];
  const box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): Box => {
    const b = { minX: x0, maxX: x1, minY: y0, maxY: y1, minZ: z0, maxZ: z1 };
    boxes.push(b); return b;
  };

  // ---- collisions: walls, floor columns, low ceilings and the ceiling (merged into big boxes)
  greedy(g, (c) => (c.kind === 'wall' ? 'w' : null), (x0, y0, x1, y1) => box(x0 * T, (x1 + 1) * T, BASE, C + 1, y0 * T, (y1 + 1) * T));
  greedy(g, (c) => (c.kind === 'wall' ? null : String(c.h)), (x0, y0, x1, y1, k) => box(x0 * T, (x1 + 1) * T, BASE, Number(k) * STEP, y0 * T, (y1 + 1) * T));
  greedy(g, (c) => (c.kind === 'low' ? String(c.h) : null), (x0, y0, x1, y1, k) => box(x0 * T, (x1 + 1) * T, Number(k) * STEP + LOW, C + 1, y0 * T, (y1 + 1) * T));
  greedy(g, (c) => (c.kind === 'wall' || c.kind === 'low' ? null : String(g.ceilAt(c))), (x0, y0, x1, y1, k) => box(x0 * T, (x1 + 1) * T, Number(k), C + 1, y0 * T, (y1 + 1) * T));
  // (the walls round the outside of the map)
  box(-T, 0, BASE, C + 1, -T, (g.h + 1) * T); box(g.w * T, (g.w + 1) * T, BASE, C + 1, -T, (g.h + 1) * T);
  box(0, g.w * T, BASE, C + 1, -T, 0); box(0, g.w * T, BASE, C + 1, g.h * T, (g.h + 1) * T);

  // ---- what you see: only the faces that face open space
  // ceiling lamps: one in every 4 x 3 block of tiles (on open, normal-height tiles); each lights a pool round it
  const lamps: [number, number, number][] = [];
  for (let y = 1; y < g.h; y += 3) for (let x = 1 + (y % 2) * 2; x < g.w; x += 4) {
    const c = g.at(x, y);
    if (c && c.kind !== 'wall' && c.kind !== 'low' && c.kind !== 'crack') lamps.push([g.cx(x), g.ceilAt(c), g.cz(y)]);
  }
  Faces.light = (px, py, pz) => {
    let l = 0.66;                                          // (dimmer between the lamps, but always easy to see)
    for (const [lx, ly, lz] of lamps) {
      const d2 = (px - lx) ** 2 + (pz - lz) ** 2 + ((py - ly) * 0.5) ** 2;
      if (d2 < 400) l += 0.75 / (1 + d2 / 18);
    }
    return Math.min(1.45, l);
  };
  // ambient occlusion: floors darken where they meet a wall or a step up; walls darken toward their foot
  const blocks = (tx: number, tz: number, y: number): boolean => {
    const c = g.at(tx, tz);
    return !c || c.kind === 'wall' || c.kind === 'crack' || g.top(c) > y + 0.3;
  };
  Faces.ao = (px, py, pz, n) => {
    if (n[1] > 0.5) {                                       // a floor corner: how many of the 4 tiles round it stand up
      const cx = Math.round(px / T), cz = Math.round(pz / T);
      let k = 0;
      for (const [ox, oz] of [[-1, -1], [0, -1], [-1, 0], [0, 0]]) if (blocks(cx + ox, cz + oz, py)) k++;
      return [1, 0.72, 0.56, 0.5, 0.5][k];
    }
    if (n[1] < -0.5) return 0.85;                           // ceilings
    // a wall / side: darker toward the floor it stands on
    const c = g.at(g.tx(px + n[0] * 0.3), g.tz(pz + n[2] * 0.3));
    const base = c ? g.top(c) : py;
    return 0.6 + 0.4 * Math.min(1, Math.max(0, (py - base) / 2.2));
  };
  const F = { floor: new Faces(), side: new Faces(), wall: new Faces(), spikedWall: new Faces(), ceiling: new Faces(), spikeBed: new Faces(), trapBed: new Faces(), trim: new Faces(), light: new Faces() };
  const trimW = 0.16;
  for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) {
    const c = g.at(x, y)!;
    if (c.kind === 'wall') continue;
    const x0 = x * T, x1 = x0 + T, z0 = y * T, z1 = z0 + T, top = g.top(c), ceil = g.ceilAt(c);
    const bed = c.kind === 'spikes' ? F.spikeBed : c.kind === 'trapA' || c.kind === 'trapB' ? F.trapBed : F.floor;
    bed.quad([[x0, top, z0], [x1, top, z0], [x1, top, z1], [x0, top, z1]], [0, 1, 0]);
    // the ceiling (or the underside of a low one)
    (c.kind === 'low' ? F.side : F.ceiling).quad([[x0, ceil, z0], [x1, ceil, z0], [x1, ceil, z1], [x0, ceil, z1]], [0, -1, 0]);
    if (lamps.some(([lx, , lz]) => lx === g.cx(x) && lz === g.cz(y))) F.light.quad([[x0 + 0.45, ceil - 0.02, z0 + 0.45], [x1 - 0.45, ceil - 0.02, z0 + 0.45], [x1 - 0.45, ceil - 0.02, z1 - 0.45], [x0 + 0.45, ceil - 0.02, z1 - 0.45]], [0, -1, 0]);
    for (const [dx, dy] of DIRS) {
      const n = g.at(x + dx, y + dy);
      // the edge's two ends, and the way out of this tile
      const ex0 = dx === 1 ? x1 : dx === -1 ? x0 : x0, ex1 = dx === 1 ? x1 : dx === -1 ? x0 : x1;
      const ez0 = dy === 1 ? z1 : dy === -1 ? z0 : z0, ez1 = dy === 1 ? z1 : dy === -1 ? z0 : z1;
      const edge = (ya: number, yb: number, faces: Faces, toward: [number, number, number]): void => {
        if (yb - ya > 0.001) faces.quad([[ex0, ya, ez0], [ex1, ya, ez1], [ex1, yb, ez1], [ex0, yb, ez0]], toward);
      };
      const inward: [number, number, number] = [-dx, 0, -dy], outward: [number, number, number] = [dx, 0, dy];
      if (!n || n.kind === 'wall') { edge(top, ceil, n?.ch === 'k' ? F.spikedWall : F.wall, inward); continue; }   // a wall: seen from this tile
      const nt = g.top(n);
      if (nt < top) {                                                                      // a drop: the side of this tile's floor
        edge(nt, top, F.side, outward);
        // a glowing lip along the top edge, so you can see where the drop is
        const ix = dx === 0 ? 0 : -dx * trimW, iz = dy === 0 ? 0 : -dy * trimW;
        F.trim.quad([[ex0, top + 0.006, ez0], [ex1, top + 0.006, ez1], [ex1 + ix, top + 0.006, ez1 + iz], [ex0 + ix, top + 0.006, ez0 + iz]], [0, 1, 0]);
      }
      if (c.kind === 'low' && n.kind !== 'low') edge(ceil, g.ceilAt(n), F.side, outward);   // the front of a low ceiling
      else if (c.kind !== 'low' && n.kind !== 'low' && g.ceilAt(n) < ceil) edge(g.ceilAt(n), ceil, F.wall, outward);   // a step down in the ceiling
    }
  }
  const root = new THREE.Group();
  for (const [name, faces] of Object.entries(F)) {
    if (faces.empty) continue;
    const mesh = new THREE.Mesh(faces.geometry(), MATS[name as keyof typeof MATS]);
    mesh.receiveShadow = name !== 'light' && name !== 'trim';
    mesh.matrixAutoUpdate = false;
    root.add(mesh);
  }
  root.updateMatrixWorld(true);
  scene.add(root);

  const rt = new MapRuntime(scene, g, (map.trapPeriod ?? 2.4) * (diff.size > 1 ? 1.15 : 1));

  // ---- spikes: one instanced mesh for all the fixed ones, one per trap group (4 spikes a tile)
  const spikeGeo = new THREE.ConeGeometry(0.2, 0.55, 6).translate(0, 0.275, 0);
  const spikes = (kind: Kind): THREE.InstancedMesh | null => {
    const tiles: [number, number, number][] = [];
    for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) { const c = g.at(x, y)!; if (c.kind === kind) tiles.push([x, y, g.top(c)]); }
    if (!tiles.length) return null;
    const m = new THREE.InstancedMesh(spikeGeo, MATS.spike, tiles.length * 4), mat = new THREE.Matrix4();
    let i = 0;
    for (const [x, y, top] of tiles) for (const [ox, oz] of [[0.375, 0.375], [1.125, 0.375], [0.375, 1.125], [1.125, 1.125]]) {
      m.setMatrixAt(i++, mat.makeTranslation(x * T + ox, top, y * T + oz));
    }
    m.castShadow = false; m.receiveShadow = false;
    return m;
  };
  const fixed = spikes('spikes'); if (fixed) rt.add(fixed);
  // spiked walls: spikes sticking out of every face that faces open floor, from the floor up
  const wallSpikes: THREE.Matrix4[] = [];
  const wallSpikeGeo = new THREE.ConeGeometry(0.13, 0.4, 5).translate(0, 0.2, 0);
  for (const [x, y] of g.find('k')) {
    for (const [dx, dy] of DIRS) {
      const n = g.at(x + dx, y + dy);
      if (!n || n.kind === 'wall') continue;
      const y0 = g.top(n), y1 = g.ceilAt(n), axis: 'x' | 'z' = dx !== 0 ? 'x' : 'z';
      const at = dx === 1 ? (x + 1) * T : dx === -1 ? x * T : dy === 1 ? (y + 1) * T : y * T;
      const lo = axis === 'x' ? y * T : x * T;
      rt.spikedFaces.push({ axis, at, lo, hi: lo + T, y0, y1: Math.min(y1, y0 + 6), out: dx + dy });
      // spikes: a grid on the face, pointing out of it
      const rot = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(dx, 0, dy));
      for (let sy = y0 + 0.3; sy < Math.min(y1, y0 + 6) - 0.2; sy += 0.55) for (let k = 0; k < 2; k++) {
        const u = lo + 0.375 + k * 0.75 + ((Math.round((sy - y0) / 0.55) % 2) ? 0.19 : -0.19);
        const px = axis === 'x' ? at : u, pz = axis === 'x' ? u : at;
        wallSpikes.push(new THREE.Matrix4().compose(new THREE.Vector3(px, sy, pz), rot, new THREE.Vector3(1, 1, 1)));
      }
    }
  }
  if (wallSpikes.length) {
    const m = new THREE.InstancedMesh(wallSpikeGeo, MATS.wallSpike, wallSpikes.length);
    wallSpikes.forEach((mt, i) => m.setMatrixAt(i, mt));
    rt.add(m);
  }
  const tA = spikes('trapA'); if (tA) rt.addTrap(tA, 0);
  const tB = spikes('trapB'); if (tB) rt.addTrap(tB, 0.5);

  // ---- the pads (start, checkpoints, finish) in route order: they are the level's "platforms"
  const [sx, sy] = g.find('S')[0];
  const dist = walkDistances(g, sx, sy);
  const D = (x: number, y: number): number => dist[y * g.w + x];
  const cps = g.find('C').filter(([x, y]) => D(x, y) < Infinity).sort((a, b) => D(...a) - D(...b));
  const fins = g.find('F').filter(([x, y]) => D(x, y) < Infinity).sort((a, b) => D(...a) - D(...b));
  const padTiles: { x: number; y: number; kind: 'start' | 'cp' | 'finish' }[] = [
    { x: sx, y: sy, kind: 'start' }, ...cps.map(([x, y]) => ({ x, y, kind: 'cp' as const })), { x: fins[0][0], y: fins[0][1], kind: 'finish' }];
  /** which way to face from a tile: along the walking route toward `to` */
  const faceToward = (fx: number, fy: number, tx: number, ty: number): number => {
    const back = walkDistances(g, tx, ty);
    let best: [number, number] = [0, -1], bd = Infinity;
    for (const [dx, dy] of DIRS) { const v = back[(fy + dy) * g.w + (fx + dx)]; if (g.open(fx + dx, fy + dy) && v < bd) { bd = v; best = [dx, dy]; } }
    return Math.atan2(-best[0], -best[1]);
  };
  // (a pad covers the tiles round its marker too, up to 3 x 3, where the floor is flat: easy to step on)
  const padRect = (px: number, py: number): [number, number, number, number] => {
    const h = g.at(px, py)!.h, ok = (x: number, y: number): boolean => { const c = g.at(x, y); return !!c && c.kind === 'floor' && c.h === h; };
    let x0 = px, x1 = px, y0 = py, y1 = py;
    const col = (x: number): boolean => { for (let y = y0; y <= y1; y++) if (!ok(x, y)) return false; return true; };
    const row = (y: number): boolean => { for (let x = x0; x <= x1; x++) if (!ok(x, y)) return false; return true; };
    if (col(px - 1)) x0--; if (col(px + 1)) x1++;
    if (row(py - 1)) y0--; if (row(py + 1)) y1++;
    return [x0, y0, x1, y1];
  };
  const platforms: Platform[] = padTiles.map((p, i) => {
    const c = g.at(p.x, p.y)!, top = g.top(c), next = padTiles[i + 1] ?? p, [x0, y0, x1, y1] = padRect(p.x, p.y);
    return {
      index: i, x: (x0 + x1 + 1) / 2 * T, z: (y0 + y1 + 1) / 2 * T, top, minX: x0 * T, maxX: (x1 + 1) * T, minZ: y0 * T, maxZ: (y1 + 1) * T,
      cp: p.kind === 'finish' ? -1 : i, finish: p.kind === 'finish',
      yaw: next === p ? 0 : faceToward(p.x, p.y, next.x, next.y),
    };
  });
  // pads: a glowing frame on the floor (and the finish's beacon and beam)
  const padFaces = { start: new Faces(), cp: new Faces(), goal: new Faces(), rocket: new Faces() };
  const frames: { f: Faces; top: number; minX: number; maxX: number; minZ: number; maxZ: number }[] = platforms.map((p) =>
    ({ f: p.finish ? padFaces.goal : p.index === 0 ? padFaces.start : padFaces.cp, top: p.top, minX: p.minX, maxX: p.maxX, minZ: p.minZ, maxZ: p.maxZ }));
  for (const [x, y] of g.find('r')) frames.push({ f: padFaces.rocket, top: g.top(g.at(x, y)!), minX: x * T, maxX: (x + 1) * T, minZ: y * T, maxZ: (y + 1) * T });
  for (const p of frames) {
    const f = p.f, y = p.top + 0.012, w = 0.12;
    const [a, b, c2, d] = [p.minX + 0.08, p.maxX - 0.08, p.minZ + 0.08, p.maxZ - 0.08];
    f.quad([[a, y, c2], [b, y, c2], [b, y, c2 + w], [a, y, c2 + w]], [0, 1, 0]);
    f.quad([[a, y, d - w], [b, y, d - w], [b, y, d], [a, y, d]], [0, 1, 0]);
    f.quad([[a, y, c2], [a + w, y, c2], [a + w, y, d], [a, y, d]], [0, 1, 0]);
    f.quad([[b - w, y, c2], [b, y, c2], [b, y, d], [b - w, y, d]], [0, 1, 0]);
  }
  for (const [name, faces] of Object.entries(padFaces)) if (!faces.empty) rt.add(new THREE.Mesh(faces.geometry(), MATS[name as keyof typeof padFaces]));
  const finish = platforms[platforms.length - 1];
  const beacon = new THREE.Mesh(new THREE.BoxGeometry(0.35, 2, 0.35), MATS.goal);
  // (the beacon stands on the finish marker's own tile)
  const fin = padTiles[padTiles.length - 1];
  finish.x = g.cx(fin.x); finish.z = g.cz(fin.y);
  beacon.position.set(finish.x, finish.top + 1, finish.z);
  const beamH = g.roomCeil(g.tx(finish.x), g.tz(finish.z)) - finish.top;
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.6, beamH, 16, 1, true), BEAM);
  beam.position.set(finish.x, finish.top + beamH / 2, finish.z);
  rt.add(beacon); rt.add(beam);

  // ---- enemies (each one belongs to the last pad before it on the route)
  const ownerOf = (x: number, y: number): number => {
    let o = 0;
    platforms.forEach((p, i) => { if (D(g.tx(p.x), g.tz(p.z)) <= D(x, y)) o = Math.max(o, i); });
    return o;
  };
  const enemies: EnemyDef[] = [];
  /** how far an open run goes from (x, y) along (dx, dy), both ways: [first, last] tile */
  const run = (x: number, y: number, dx: number, dy: number): [number, number] => {
    let a = 0, b = 0;
    while (g.open(x - dx * (a + 1), y - dy * (a + 1))) a++;
    while (g.open(x + dx * (b + 1), y + dy * (b + 1))) b++;
    return [-a, b];
  };
  for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) {
    const c = g.at(x, y)!, ch = c.ch;
    if (ch === 't' || ch === 'h' || ch === 'n') {
      // a turret on this wall tile, on the face toward the open tile next to it (the first one found)
      for (const [dx, dy] of DIRS) {
        if (!g.open(x + dx, y + dy)) continue;
        const n = g.at(x + dx, y + dy)!, o = ownerOf(x + dx, y + dy);
        enemies.push({ kind: ch === 't' ? 'turret' : ch === 'h' ? 'heavy' : 'sniper', sight: true, owner: o, face: [dx, 0, dy],
          pos: [g.cx(x) + dx * (T / 2 + 0.3), Math.min(g.top(n) + 2.4, g.ceilAt(n) - 0.8), g.cz(y) + dy * (T / 2 + 0.3)] });
        break;
      }
    } else if (ch === 'd' || ch === 'D' || ch === 'o' || ch === 'O') {
      const across = ch === 'd' || ch === 'o', [dx, dy] = across ? [1, 0] : [0, 1];
      const [a, b] = run(x, y, dx, dy);
      const len = (b - a) * T, mid = (a + b) / 2, saw = ch === 'o' || ch === 'O';
      const speed = saw ? 3.2 : 2.8;                                   // m/s along its track
      enemies.push({ kind: saw ? 'saw' : 'drone', owner: ownerOf(x, y), sight: true,
        pos: [g.cx(x) + dx * mid * T, g.top(c) + (saw ? 0.45 : 1.75), g.cz(y) + dy * mid * T],
        // (it starts on its own tile: offset -mid tiles from the middle of its track)
        patrol: { dir: [dx, 0, dy], dist: Math.max(0.5, len), period: Math.max(1.2, (2 * len) / speed),
          phase: Math.asin(Math.max(-1, Math.min(1, (-mid * T) / Math.max(0.25, len / 2)))) / (2 * Math.PI) } });
    } else if (ch === 'm') {
      enemies.push({ kind: 'mine', sight: true, owner: ownerOf(x, y), pos: [g.cx(x), g.top(c) + 0.08, g.cz(y)] });
    } else if (ch === 'c') {
      enemies.push({ kind: 'chaser', sight: true, owner: ownerOf(x, y), pos: [g.cx(x), g.top(c) + CHASER.radius, g.cz(y)] });
    }
  }
  const enemySys = new Enemies(scene, enemies, diff.clock.speed);
  enemySys.canSee = (a, b) => rt.los(a, b);
  enemySys.floorAt = (x, z) => rt.floorAt(x, z, true);
  enemySys.wallAt = (p) => rt.solidAt(p);

  // ---- cracked walls: brick from the floor to the ceiling, until a rocket breaks it
  const breakables: BreakableWall[] = [];
  const brick = brickMaterial();
  for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) {
    const c = g.at(x, y)!;
    if (c.kind !== 'crack') continue;
    const ct = g.ceilAt(c), top = g.top(c), h = ct - top, cx = g.cx(x), cz = g.cz(y), cy = top + h / 2;
    const geo = new THREE.BoxGeometry(T, h, T);
    const uv = geo.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * T / 2, uv.getY(i) * h / 2);
    const mesh = new THREE.Mesh(geo, brick);
    mesh.position.set(cx, cy, cz);
    mesh.castShadow = mesh.receiveShadow = true;
    scene.add(mesh);
    const b = box(cx - T / 2, cx + T / 2, top, ct, cz - T / 2, cz + T / 2);
    const body = new CANNON_RT.Body({ mass: 0, shape: new CANNON_RT.Box(new CANNON_RT.Vec3(T / 2, h / 2, T / 2)), position: new CANNON_RT.Vec3(cx, cy, cz) });
    world.addBody(body);
    const w: BreakableWall = { mesh, box: b, body, broken: false };
    breakables.push(w);
    rt.cracks.set(y * g.w + x, w);
  }

  // ---- gates, and the switches that open them (each gate belongs to the switch nearest it)
  const works: WorksDef[] = [];
  const gates: { def: GateDef; x: number; y: number }[] = [];
  for (const [x, y] of g.find('g')) {
    const c = g.at(x, y)!, top = g.top(c), h = Math.min(4.2, g.ceilAt(c) - top), cx = g.cx(x), cz = g.cz(y);
    const b = box(cx - T / 2, cx + T / 2, top, top + h, cz - T / 2, cz + T / 2);
    const body = new CANNON_RT.Body({ mass: 0, shape: new CANNON_RT.Box(new CANNON_RT.Vec3(T / 2, h / 2, T / 2)), position: new CANNON_RT.Vec3(cx, top + h / 2, cz) });
    world.addBody(body);
    const gd: GateDef = { kind: 'gate', box: b, centre: [cx, top + h / 2, cz], size: [T, h, T], owner: ownerOf(x, y), body };
    gates.push({ def: gd, x, y });
    works.push(gd);
  }
  const switches: { def: TargetDef; x: number; y: number }[] = [];
  for (const [x, y] of g.find('T')) {
    for (const [dx, dy] of DIRS) {
      if (!g.open(x + dx, y + dy)) continue;
      const n = g.at(x + dx, y + dy)!;
      const t: TargetDef = { kind: 'target', pos: [g.cx(x) + dx * (T / 2 + 0.12), Math.min(g.top(n) + 2.6, g.ceilAt(n) - 0.8), g.cz(y) + dy * (T / 2 + 0.12)],
        facing: [dx, 0, dy], owner: ownerOf(x + dx, y + dy), links: [] };
      switches.push({ def: t, x, y });
      works.push(t);
      break;
    }
  }
  for (const gt of gates) {
    let best: TargetDef | null = null, bd = Infinity;
    for (const s of switches) { const d = Math.hypot(s.x - gt.x, s.y - gt.y); if (d < bd) { bd = d; best = s.def; } }
    best?.links.push(gt.def);
  }

  // ---- jump pads
  const gadgetDefs: GadgetDef[] = g.find('p').map(([x, y]) => {
    const top = g.top(g.at(x, y)!), b = box(x * T + 0.2, (x + 1) * T - 0.2, top, top + 0.12, y * T + 0.2, (y + 1) * T - 0.2);
    return { kind: 'pad', box: b, platform: platforms[0], speed: PAD_SPEED };
  });
  const gadgets = new Gadgets(scene, gadgetDefs);

  // ---- signs (on the wall nearest the tile, facing it)
  for (const s of map.signs ?? []) {
    const c = g.at(s.x, s.y);
    if (!c || c.kind === 'wall') continue;
    let face: [number, number] = [0, -1];
    for (const [dx, dy] of DIRS) if (!g.open(s.x + dx, s.y + dy)) { face = [dx, dy]; break; }
    const sign = makeSignBoard(s.title, s.text);
    sign.position.set(g.cx(s.x) + face[0] * (T / 2 - 0.03), Math.min(g.top(c) + 2.2, g.ceilAt(c) - 0.8), g.cz(s.y) + face[1] * (T / 2 - 0.03));
    sign.rotation.y = Math.atan2(-face[0], -face[1]);
    rt.add(sign);
    rt.addSign(g.cx(s.x), g.cz(s.y), s.title, s.text);
  }

  const clockwork = new Clockwork(scene, [], diff.clock);
  const worksSys = new Works(scene, world, works);
  const systems: LevelSystem[] = [clockwork, gadgets, worksSys, enemySys, rt];
  rt.boxes = boxes.filter((b) => !breakables.some((w) => w.box === b) && !gates.some((gt) => gt.def.box === b));
  const bounds = new THREE.Box3(new THREE.Vector3(0, BASE, 0), new THREE.Vector3(g.w * T, C, g.h * T));
  const start = platforms[0];
  return {
    def, boxes, platforms, segments: [], checkpoints: [], finish, bounds, gaps: {}, breakables,
    clockwork, gadgets, works: worksSys, systems, enemies: enemySys, map: rt,
    spawn: { pos: new THREE.Vector3(start.x, start.top, start.z), yaw: start.yaw ?? 0 },
    dispose: () => {
      for (const s of systems) s.dispose();
      for (const w of breakables) { scene.remove(w.mesh); w.mesh.geometry.dispose(); if (w.body.world) world.removeBody(w.body); }
      for (const gt of gates) if (gt.def.body?.world) world.removeBody(gt.def.body);
      scene.remove(root);
      root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.geometry.dispose(); });
      spikeGeo.dispose();
    },
  };
}

/** A sign board for the wall (a canvas texture). */
function makeSignBoard(title: string, text: string): THREE.Mesh {
  const W = 1024, H = 384, canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const c = canvas.getContext('2d')!;
  c.fillStyle = 'rgba(14,18,27,0.92)'; c.fillRect(0, 0, W, H);
  c.strokeStyle = '#' + new THREE.Color(levelTrim()).getHexString(); c.lineWidth = 10; c.strokeRect(5, 5, W - 10, H - 10);
  c.fillStyle = '#6fd3ff'; c.font = 'bold 64px system-ui, sans-serif'; c.fillText(title.toUpperCase(), 40, 90);
  c.fillStyle = '#e8eef8'; c.font = '44px system-ui, sans-serif';
  // (wrap the text onto lines that fit)
  const words = text.split(' '); let line = '', yy = 165;
  for (const w of words) {
    const t = line ? line + ' ' + w : w;
    if (c.measureText(t).width > W - 80) { c.fillText(line, 40, yy); yy += 58; line = w; } else line = t;
  }
  if (line) c.fillText(line, 40, yy);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return new THREE.Mesh(new THREE.PlaneGeometry(2.6, 0.975), new THREE.MeshBasicMaterial({ map: tex, fog: false }));
}
