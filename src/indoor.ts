// ============================================================================
// indoor.ts — the building an INDOOR level happens in (Worlds 5 and 6).
//
// The ROOM IS THE LEVEL. The level is a chain of rooms, joined by doors that
// sit flush in the walls with the floors running right up to them. There are
// two kinds of room:
//
//   SOLID rooms (most): a real floor from wall to wall. The route climbs up
//     from it (blocks, balconies, doors high in the wall); miss a jump and you
//     land on the floor and walk back to try again. Nothing kills you.
//   PIT rooms (LevelBuilder.pit()): a deep concrete pit between the floors.
//     Fall in and you're back on the last floor, like falling off outdoors.
//
// The walls are solid (you can run along any of them); each room has a solid
// ceiling with lights, pipes along the walls, and a green EXIT light over the
// door out. Game asks fellIn() every step (pits) and contain() as a safety net.
// Rooms are drawn from the INSIDE only, so the overview camera looks straight
// in from above, like a doll's house.
// ============================================================================

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Box, boxFromCentre } from './collision';
import { panelTexture, boxUVs } from './textures';
import type { Platform, Segment, LevelSystem } from './level';

/** How wide an indoor room is (m, before the difficulty's size). */
export const ROOM_WIDTH = 11;
/** Pit rooms: how deep the pit is below the lowest floor, and how far down you can fall before it counts. */
const PIT_DEPTH = 7, PIT_DEATH = 2.5;
/** Headroom above a room's highest floor. */
const HEADROOM = 6.5;
/** A straight stretch longer than this (m) is split into two rooms. */
const MAX_ROOM = 38;
/** sections where you need the walls / space round you: never put a dividing wall across these */
const NO_SPLIT = new Set(['wallRun', 'staggered', 'zigzag', 'rail', 'wind', 'updraft', 'pad', 'boost', 'crane', 'bridge', 'switch', 'plate', 'plateCrate', 'gate', 'moving', 'lift', 'fan', 'climb']);

/**
 * floor = the top of a solid room's floor, or the bottom of a pit room's pit;
 * death = below this you've fallen in the pit (-Infinity in a solid room)
 */
export interface Room { minX: number; maxX: number; minZ: number; maxZ: number; floor: number; death: number; pit: boolean; ceil: number; plats: Platform[]; w: number }

export class Rooms implements LevelSystem {
  readonly group = new THREE.Group();
  /** the ceilings: solid for the player */
  readonly ceilings: Box[] = [];
  /** the walls, the solid floors and the blocks under the raised floors: solid for the player (you can wall-run on the walls) */
  readonly walls: Box[] = [];
  readonly rooms: Room[] = [];
  private readonly rocketBoxes: Box[] = [];
  private mats: THREE.Material[] = [];
  /** ceilings and their lights: hidden in the overview so you can look in from above */
  private readonly roof = new THREE.Group();
  private wallMat!: THREE.MeshStandardMaterial;
  private t = 0;

  constructor(private scene: THREE.Scene, platforms: Platform[], segments: Segment[], extra: THREE.Vector3[], trim: number, _noise: THREE.Texture, private width: number) {
    this.plan(platforms, segments, extra);
    this.build(platforms, trim);
    scene.add(this.group);
  }

  /** Has this point fallen into a pit? */
  fellIn(p: THREE.Vector3): boolean {
    for (const r of this.rooms) if (r.pit && p.x > r.minX && p.x < r.maxX && p.z > r.minZ && p.z < r.maxZ && p.y < r.death) return true;
    return false;
  }

  /** The room at (x, z). */
  roomAt(x: number, z: number): Room | undefined {
    return this.rooms.find((r) => x > r.minX && x < r.maxX && z > r.minZ && z < r.maxZ);
  }

  // ------------------------------------------------------------ the plan ---

  /** Cut the route into rooms: a new room at every 90° turn, every door, every change of width, and in long stretches. */
  private plan(platforms: Platform[], segments: Segment[], extra: THREE.Vector3[]): void {
    const fillW = (p: Platform): number => p.fill ?? 0;
    const groups: { plats: Platform[]; fx: number; fz: number; w: number }[] = [{ plats: [platforms[0]], fx: segments[0].fx, fz: segments[0].fz, w: fillW(platforms[0]) || this.width }];
    for (const s of segments) {
      const g = groups[groups.length - 1];
      const turned = Math.abs(s.fx * g.fx + s.fz * g.fz) < 0.5;          // (a 90° turn: a 180° one stays in the room)
      const first = g.plats[0], len = Math.abs((s.to.x - first.x) * g.fx + (s.to.z - first.z) * g.fz);
      const w = fillW(s.to), widthChange = w > 0 && Math.abs(w - g.w) > 0.05;
      if (turned || widthChange || s.to.door || (len > MAX_ROOM && !NO_SPLIT.has(s.type) && g.plats.length >= 3)) groups.push({ plats: [s.to], fx: s.fx, fz: s.fz, w: w || g.w });
      else g.plats.push(s.to);
    }
    for (let gi = 0; gi < groups.length; gi++) {
      const g = groups[gi];
      const alongX = Math.abs(g.fx) > 0.5;
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, low = Infinity, high = -Infinity;
      const pit = g.plats.some((p) => p.pit);
      // (a pit has to stay below where you jump FROM to get into this room, too)
      const before = gi > 0 ? groups[gi - 1].plats[groups[gi - 1].plats.length - 1] : null;
      if (before && pit) low = before.top;
      for (const p of g.plats) {
        const top = p.works?.kind === 'bridge' ? p.works.centre[1] + 0.25 : p.top;
        minX = Math.min(minX, p.minX); maxX = Math.max(maxX, p.maxX); minZ = Math.min(minZ, p.minZ); maxZ = Math.max(maxZ, p.maxZ);
        low = Math.min(low, top); high = Math.max(high, top);
      }
      // the room: exactly as long as its floors (no gaps at the ends: the end walls touch them), and as
      // wide as the room's width, centred on a wall-to-wall floor
      const first = g.plats.find((p) => p.fill) ?? g.plats[0], half = g.w / 2;
      if (alongX) { minZ = first.z - half; maxZ = first.z + half; } else { minX = first.x - half; maxX = first.x + half; }
      // wall runs and wall jumps sink on the way: a little more room under them before it counts as a fall
      const walls = segments.some((s) => g.plats.includes(s.to) && ['wallRun', 'staggered', 'zigzag'].includes(s.type));
      this.rooms.push({
        minX, maxX, minZ, maxZ, pit, plats: g.plats, w: g.w, ceil: high + HEADROOM,
        floor: pit ? low - PIT_DEPTH : low,
        death: pit ? low - PIT_DEATH - (walls ? 1.5 : 0) : -Infinity,
      });
    }
    // things in a room (targets, rail ends, updrafts, jump pads) need room above them
    for (const e of extra) {
      const r = this.rooms.find((q) => e.x > q.minX - 1 && e.x < q.maxX + 1 && e.z > q.minZ - 1 && e.z < q.maxZ + 1);
      if (r) r.ceil = Math.max(r.ceil, e.y + 2.5);
    }
    // neighbouring rooms meet on one plane: where the last floor of one meets the first of the next
    // (the middle of the gap, if there is one; or the old room's side wall if the route turns out through it)
    for (let i = 1; i < this.rooms.length; i++) {
      const a = this.rooms[i - 1], b = this.rooms[i];
      const P = a.plats[a.plats.length - 1], Q = b.plats[0];
      const dx = Q.x - P.x, dz = Q.z - P.z;
      if (Math.abs(dx) > Math.abs(dz)) {
        const mid = dx > 0 ? (P.maxX + Q.minX) / 2 : (P.minX + Q.maxX) / 2;
        if (dx > 0) { const at = Math.max(a.maxX, mid); a.maxX = at; b.minX = at; } else { const at = Math.min(a.minX, mid); a.minX = at; b.maxX = at; }
      } else {
        const mid = dz > 0 ? (P.maxZ + Q.minZ) / 2 : (P.minZ + Q.maxZ) / 2;
        if (dz > 0) { const at = Math.max(a.maxZ, mid); a.maxZ = at; b.minZ = at; } else { const at = Math.min(a.minZ, mid); a.minZ = at; b.maxZ = at; }
      }
    }
  }

  // ------------------------------------------------------------ building ---

  private build(platforms: Platform[], trim: number): void {
    const concrete = this.mat(new THREE.MeshStandardMaterial({ color: 0x5a5c64, roughness: 0.92, map: panelTexture() }));
    this.wallMat = concrete;
    const floorMat = this.mat(new THREE.MeshStandardMaterial({ color: 0x4a4d55, roughness: 0.85, map: panelTexture() }));
    const pitMat = this.mat(new THREE.MeshStandardMaterial({ color: 0x1c1d22, roughness: 1, map: panelTexture() }));
    const stone = this.mat(new THREE.MeshStandardMaterial({ color: 0x3c3a3e, roughness: 0.95, map: panelTexture() }));
    const frame = this.mat(new THREE.MeshBasicMaterial({ color: new THREE.Color(trim).multiplyScalar(2.2) }));
    const light = this.mat(new THREE.MeshBasicMaterial({ color: new THREE.Color(2.3, 2.2, 1.9) }));
    const exitMat = this.mat(new THREE.MeshBasicMaterial({ color: new THREE.Color(0.35, 2.6, 0.9) }));
    const pipeMat = this.mat(new THREE.MeshStandardMaterial({ color: 0x7a5a38, metalness: 0.7, roughness: 0.45 }));
    const walls: THREE.BufferGeometry[] = [], frames: THREE.BufferGeometry[] = [], lights: THREE.BufferGeometry[] = [], roofs: THREE.BufferGeometry[] = [];
    const pipes: THREE.BufferGeometry[] = [], pillars: THREE.BufferGeometry[] = [], exits: THREE.BufferGeometry[] = [];
    const floors: THREE.BufferGeometry[] = [], pits: THREE.BufferGeometry[] = [];
    const T = 0.4;                                                          // wall thickness

    // where the route goes from room to room: a door in the wall between them
    const doors: { x: number; z: number; alongX: boolean; w: number; top: number; sill: number }[] = [];
    for (let i = 1; i < this.rooms.length; i++) {
      const a = this.rooms[i - 1], b = this.rooms[i];
      const P = a.plats[a.plats.length - 1], Q = b.plats[0];
      const dx = Q.x - P.x, dz = Q.z - P.z, acrossX = Math.abs(dx) > Math.abs(dz);   // the route runs along x through this wall
      const x = acrossX ? (dx > 0 ? a.maxX : a.minX) : (P.x + Q.x) / 2, z = acrossX ? (P.z + Q.z) / 2 : (dz > 0 ? a.maxZ : a.minZ);
      const dd = Q.door, low = !!dd && dd.h < 1.8, hi = Math.max(P.top, Q.top);
      // a real door (low ones you slide under), its bottom level with the higher floor; or (no door
      // asked for, e.g. at a turn) an opening as wide as the narrower room
      const top = (low ? Math.min(P.top, Q.top) : hi) + (dd?.h ?? 4.4);
      doors.push({ x, z, alongX: acrossX, w: Math.min(dd?.w ?? 99, Math.min(a.w, b.w) - 0.2), top, sill: (dd ? hi : Math.min(P.top, Q.top)) - 0.05 });
      // a bright green EXIT light over every door: you see where to go as you walk into a room
      const ey = Math.min(top + 0.45, Math.min(a.ceil, b.ceil) - 0.3);
      exits.push(acrossX ? new THREE.BoxGeometry(T + 0.14, 0.3, 1.3).translate(x, ey, z) : new THREE.BoxGeometry(1.3, 0.3, T + 0.14).translate(x, ey, z));
    }

    for (const r of this.rooms) {
      const yBottom = r.floor - 1;
      const cx = (r.minX + r.maxX) / 2, cz = (r.minZ + r.maxZ) / 2, sx = r.maxX - r.minX, sz = r.maxZ - r.minZ;
      // the floor: a solid one you walk on, or the bottom of the pit
      const fb = boxFromCentre(cx, r.floor - 0.5, cz, sx, 1, sz);
      this.walls.push(fb); this.rocketBoxes.push(fb);
      (r.pit ? pits : floors).push(boxUVs(new THREE.BoxGeometry(sx, 1, sz), sx, 1, sz, 4).translate(cx, r.floor - 0.5, cz));
      // ceiling (solid) and its lights
      const ceil = boxFromCentre(cx, r.ceil + 0.5, cz, sx, 1, sz);
      this.ceilings.push(ceil); this.rocketBoxes.push(ceil);
      roofs.push(boxUVs(new THREE.BoxGeometry(sx, 0.3, sz), sx, 0.3, sz, 4).translate(cx, r.ceil + 0.15, cz));
      const alongX = sx >= sz;
      for (let k = 3; k < (alongX ? sz : sx) - 1.5; k += 4.5) {
        lights.push(alongX ? new THREE.BoxGeometry(Math.max(0.5, sx - 3), 0.12, 0.4).translate(cx, r.ceil - 0.06, r.minZ + k)
                           : new THREE.BoxGeometry(0.4, 0.12, Math.max(0.5, sz - 3)).translate(r.minX + k, r.ceil - 0.06, cz));
      }
      // four walls, with the doors cut out where the route goes through. (A wall on a plane this room
      // shares with a neighbour stands as tall as BOTH rooms: one only as tall as this room would leave
      // a gap above it into the void.)
      const wall = (fixed: 'x' | 'z', at: number, from: number, to: number, yLo: number, yHi: number): void => {
        const cuts = doors.filter((d) => (fixed === 'x' ? d.alongX && Math.abs(d.x - at) < 0.6 : !d.alongX && Math.abs(d.z - at) < 0.6))
          .map((d) => ({ c: fixed === 'x' ? d.z : d.x, w: d.w, top: d.top, sill: d.sill })).filter((d) => d.c > from && d.c < to).sort((p, q) => p.c - q.c);
        let u = from;
        const piece = (u0: number, u1: number, y0: number, y1: number): void => {
          if (u1 - u0 < 0.05 || y1 - y0 < 0.05) return;
          const len = u1 - u0, mid = (u0 + u1) / 2, hh = y1 - y0, my = (y0 + y1) / 2;
          walls.push(fixed === 'x' ? boxUVs(new THREE.BoxGeometry(T, hh, len), T, hh, len, 4).translate(at, my, mid)
                                   : boxUVs(new THREE.BoxGeometry(len, hh, T), len, hh, T, 4).translate(mid, my, at));
          // the wall pieces are solid (you can run on them) and stop rockets (but a doorway doesn't)
          const box = fixed === 'x' ? boxFromCentre(at, my, mid, T, hh, len) : boxFromCentre(mid, my, at, len, hh, T);
          this.rocketBoxes.push(box); this.walls.push(box);
        };
        for (const d of cuts) {
          piece(u, d.c - d.w / 2, yLo, yHi);
          piece(d.c - d.w / 2, d.c + d.w / 2, Math.min(d.top, r.ceil), yHi);                // above the door
          piece(d.c - d.w / 2, d.c + d.w / 2, yLo, Math.max(yLo, d.sill));                  // below it (its sill is level with the floor)
          // a glowing frame round the door
          const fy0 = Math.max(r.floor, d.sill), fy1 = Math.min(d.top, r.ceil);
          for (const s of [-1, 1]) frames.push(fixed === 'x' ? new THREE.BoxGeometry(T + 0.1, fy1 - fy0, 0.18).translate(at, (fy0 + fy1) / 2, d.c + s * d.w / 2)
                                                              : new THREE.BoxGeometry(0.18, fy1 - fy0, T + 0.1).translate(d.c + s * d.w / 2, (fy0 + fy1) / 2, at));
          frames.push(fixed === 'x' ? new THREE.BoxGeometry(T + 0.1, 0.18, d.w).translate(at, fy1, d.c) : new THREE.BoxGeometry(d.w, 0.18, T + 0.1).translate(d.c, fy1, at));
          u = d.c + d.w / 2;
        }
        piece(u, to, yLo, yHi);
      };
      // (the walls stand just OUTSIDE the room, so the floors reach right up to them). Where a
      // neighbouring room already has a wall on this plane that covers this whole side, that one does
      // (with the door cut in it): two walls would stick out into one of the rooms
      type Side = 'minX' | 'maxX' | 'minZ' | 'maxZ';
      const ri = this.rooms.indexOf(r);
      const across = (q: Room, side: Side): number => (side === 'minX' ? q.maxX : side === 'maxX' ? q.minX : side === 'minZ' ? q.maxZ : q.minZ);
      const span = (q: Room, side: Side): [number, number] => (side === 'minX' || side === 'maxX' ? [q.minZ, q.maxZ] : [q.minX, q.maxX]);
      const shared = (plane: number, side: Side, lo: number, hi: number): boolean =>
        this.rooms.some((q, qi) => {
          if (q === r || Math.abs(across(q, side) - plane) > 0.05) return false;
          const [qlo, qhi] = span(q, side);
          if (qlo > lo + 0.05 || qhi < hi - 0.05) return false;               // doesn't cover this side
          return qhi - qlo > hi - lo + 0.05 || qi < ri;                         // the longer side keeps its wall (a tie: the earlier room)
        });
      // how tall a wall on this side must be: this room, and every neighbour on the far side of it
      const yr = (plane: number, side: Side, lo: number, hi: number): [number, number] => {
        let y0 = yBottom, y1 = r.ceil;
        for (const q of this.rooms) {
          if (q === r || Math.abs(across(q, side) - plane) > 0.05) continue;
          const [qlo, qhi] = span(q, side);
          if (qhi < lo - 0.05 || qlo > hi + 0.05) continue;
          y0 = Math.min(y0, q.floor - 1); y1 = Math.max(y1, q.ceil + 1);
        }
        return [y0, y1];
      };
      const sMinZ = shared(r.minZ, 'minZ', r.minX, r.maxX), sMaxZ = shared(r.maxZ, 'maxZ', r.minX, r.maxX);
      // (the side walls close the corners, except where the end is a neighbour's wall: they'd stick into it)
      const z0 = sMinZ ? r.minZ : r.minZ - T, z1 = sMaxZ ? r.maxZ : r.maxZ + T;
      if (!shared(r.minX, 'minX', r.minZ, r.maxZ)) wall('x', r.minX - T / 2, z0, z1, ...yr(r.minX, 'minX', r.minZ, r.maxZ));
      if (!shared(r.maxX, 'maxX', r.minZ, r.maxZ)) wall('x', r.maxX + T / 2, z0, z1, ...yr(r.maxX, 'maxX', r.minZ, r.maxZ));
      if (!sMinZ) wall('z', r.minZ - T / 2, r.minX, r.maxX, ...yr(r.minZ, 'minZ', r.minX, r.maxX));
      if (!sMaxZ) wall('z', r.maxZ + T / 2, r.minX, r.maxX, ...yr(r.maxZ, 'maxZ', r.minX, r.maxX));
      // pipes along the two long walls, just under the ceiling
      const py = r.ceil - 1.1;
      if (alongX) for (const z of [r.minZ + 0.7, r.maxZ - 0.7]) pipes.push(new THREE.CylinderGeometry(0.2, 0.2, Math.max(0.5, sx - 1), 8).rotateZ(Math.PI / 2).translate(cx, py, z));
      else for (const x of [r.minX + 0.7, r.maxX - 0.7]) pipes.push(new THREE.CylinderGeometry(0.2, 0.2, Math.max(0.5, sz - 1), 8).rotateX(Math.PI / 2).translate(x, py, cz));
    }

    // every floor that stays put stands on a solid block down to the room's floor (or the pit's bottom):
    // in a solid room you can walk up to it and climb back on; small things (beams, pads) on a narrower one
    for (const p of platforms) {
      if (p.mover || p.works) continue;
      const r = this.roomAt(p.x, p.z);
      if (!r) continue;
      const w = p.maxX - p.minX, d = p.maxZ - p.minZ, y0 = r.floor, y1 = p.top - 0.5;
      if (y1 - y0 < 0.1) continue;
      const k = p.fill ? 1 : 0.86;
      pillars.push(boxUVs(new THREE.BoxGeometry(w * k, y1 - y0, d * k), w * k, y1 - y0, d * k, 2).translate(p.x, (y0 + y1) / 2, p.z));
      if (!r.pit) { const b = boxFromCentre(p.x, (y0 + y1) / 2, p.z, w * k, y1 - y0, d * k); this.walls.push(b); this.rocketBoxes.push(b); }
    }

    const add = (list: THREE.BufferGeometry[], m: THREE.Material, shadow = false, into: THREE.Object3D = this.group): void => {
      if (!list.length) return;
      const mesh = new THREE.Mesh(mergeGeometries(list)!, m);
      mesh.castShadow = shadow; mesh.receiveShadow = true;
      into.add(mesh);
      list.forEach((g) => g.dispose());
    };
    add(walls, concrete); add(pillars, stone, true); add(frames, frame); add(pipes, pipeMat); add(exits, exitMat);
    add(floors, floorMat); add(pits, pitMat);
    add(roofs, concrete, false, this.roof); add(lights, light, false, this.roof);   // (the roof hides in the overview)
    this.group.add(this.roof);
  }

  private mat<M extends THREE.Material>(m: M): M { this.mats.push(m); return m; }

  // ------------------------------------------------------------ safety ---

  /**
   * Self-test: holes in the building. Just outside every wall of every room, every metre along it and
   * every metre up it, the point must be solid wall or inside the next room. Returns the holes found.
   */
  holes(): string[] {
    const out: string[] = [];
    const inRoom = (x: number, y: number, z: number): boolean => this.rooms.some((r) => x > r.minX - 0.01 && x < r.maxX + 0.01 && z > r.minZ - 0.01 && z < r.maxZ + 0.01 && y < r.ceil);
    const solid = (x: number, y: number, z: number): boolean => this.walls.concat(this.ceilings).some((b) => x >= b.minX && x <= b.maxX && y >= b.minY && y <= b.maxY && z >= b.minZ && z <= b.maxZ);
    for (const r of this.rooms) {
      for (let y = r.floor + 0.4; y < r.ceil - 0.2; y += 1) {
        // (the wall may stand on either side of the boundary: the neighbour's wall is on this side)
        for (let x = r.minX + 0.3; x < r.maxX - 0.3; x += 1) for (const [z, zi] of [[r.minZ - 0.2, r.minZ + 0.2], [r.maxZ + 0.2, r.maxZ - 0.2]]) if (!inRoom(x, y, z) && !solid(x, y, z) && !solid(x, y, zi)) out.push(`${x.toFixed(1)},${y.toFixed(1)},${z.toFixed(1)}`);
        for (let z = r.minZ + 0.3; z < r.maxZ - 0.3; z += 1) for (const [x, xi] of [[r.minX - 0.2, r.minX + 0.2], [r.maxX + 0.2, r.maxX - 0.2]]) if (!inRoom(x, y, z) && !solid(x, y, z) && !solid(xi, y, z)) out.push(`${x.toFixed(1)},${y.toFixed(1)},${z.toFixed(1)}`);
      }
    }
    return out;
  }

  /**
   * Safety net: keep a point (the player) inside the building. If it has somehow got outside every
   * room (through a gap, or squeezed through a wall at speed), put it back just inside the nearest
   * one. Returns true if it had to.
   */
  contain(p: THREE.Vector3, vel: THREE.Vector3, radius: number): boolean {
    const e = 0.02;
    let best: Room | undefined, bestD = Infinity;
    for (const r of this.rooms) {
      const dx = Math.max(r.minX - e - p.x, 0, p.x - r.maxX - e), dz = Math.max(r.minZ - e - p.z, 0, p.z - r.maxZ - e);
      const dy = Math.max(0, p.y - r.ceil - 0.05, r.floor - 1.5 - p.y);
      if (dx === 0 && dz === 0 && dy === 0) return false;              // inside a room: fine
      const d = Math.hypot(dx, dz, dy);
      if (d < bestD) { bestD = d; best = r; }
    }
    if (!best) return false;
    const r = best, k = Math.min(radius, (r.maxX - r.minX) / 2 - 0.01, (r.maxZ - r.minZ) / 2 - 0.01);
    const nx = Math.min(r.maxX - k, Math.max(r.minX + k, p.x)), nz = Math.min(r.maxZ - k, Math.max(r.minZ + k, p.z));
    if (nx !== p.x) vel.x = 0;
    if (nz !== p.z) vel.z = 0;
    p.x = nx; p.z = nz;
    if (p.y > r.ceil - 1.8) { p.y = r.ceil - 1.8; vel.y = Math.min(vel.y, 0); }
    if (p.y < r.floor) { p.y = r.floor; vel.y = Math.max(vel.y, 0); }
    return true;
  }

  // (LevelSystem) — the rooms never move
  step(dt: number): void { this.t += dt; }
  render(): void { /* nothing moves */ }
  reset(startTime = 0): void { this.t = startTime; }
  /** the time now on the rooms' clock */
  get time(): number { return this.t; }
  restoreFrom(): void { /* nothing */ }
  /** rockets explode on the walls, floors and ceilings */
  solidBoxes(out: Box[]): void { out.push(...this.rocketBoxes); }

  /** Overview camera (outside, above): hide the ceilings and make the walls see-through, so you can look in. */
  setOverview(on: boolean): void {
    this.roof.visible = !on;
    // (fast mode draws a simpler copy of the material: change that one too)
    for (const m of [this.wallMat, this.wallMat.userData.cheap as THREE.Material | undefined]) {
      if (!m) continue;
      m.transparent = on; m.opacity = on ? 0.18 : 1; m.depthWrite = !on; m.needsUpdate = true;
    }
  }

  dispose(): void {
    this.scene.remove(this.group);
    this.group.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    for (const m of this.mats) m.dispose();
  }
}
