// ============================================================================
// gadgets.ts — things in the level that move YOU (World 3: Gadgets).
//
//   pad    : a jump pad. Touch it and it launches you high into the air.
//   strip  : a speed strip. Run over it and it fires you forward at high speed.
//   rail   : a grind rail. Land on it and you glide along it; jump to leave.
//   wind   : a zone that pushes you while you're in the air (sideways wind,
//            or an updraft that lifts you). It can blow in gusts on a timer.
//
// Like the clockwork, everything is worked out from the level's own clock,
// so it behaves the same on every computer. `step` runs BEFORE player.update.
// ============================================================================

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Box } from './collision';
import { PLAYER } from './config';
import type { Player } from './player';
import type { Platform } from './level';

type V3 = [number, number, number];

export interface PadDef { kind: 'pad'; box: Box; platform: Platform; speed: number }
export interface StripDef { kind: 'strip'; box: Box; platform: Platform; dir: V3; speed: number }
/** A rail from a to b (points on its TOP, where your feet go). */
export interface RailDef { kind: 'rail'; a: V3; b: V3; speed: number }
/** A box of moving air. accel = m/s² while you're inside (in the air). gust: blows for the first `on` part of each `period`. */
export interface WindDef { kind: 'wind'; min: V3; max: V3; accel: V3; maxUp?: number; gust?: { period: number; on: number; phase: number };
  /** a big fan at the far end, blowing back at you (where it stands, and which way it faces) */
  fan?: { at: V3; face: V3; radius: number } }
export type GadgetDef = PadDef | StripDef | RailDef | WindDef;

/** Jump pad launch speed (m/s up): about 5 m high. */
export const PAD_SPEED = 15;
/** Speed strips fire you forward at this speed (sprint is 9.5). */
export const STRIP_SPEED = 16;
/** Slowest you glide along a rail. */
export const RAIL_SPEED = 12;
/** Updrafts: how hard they lift, the fastest they carry you up, and how quickly they stop your sideways drift. */
export const UPDRAFT = { accel: 80, maxUp: 10.5, drag: 6 };

const RAIL_CATCH = { across: 0.55, above: 0.55, below: 0.3 };

const frac = (x: number): number => x - Math.floor(x);

export class Gadgets {
  /** level clock (seconds since the level (re)started) */
  time = 0;
  /** false = every gadget is switched off (the self-test proves sections need them) */
  enabled = true;
  private group = new THREE.Group();
  private windFx: { def: WindDef; points: THREE.Points; seeds: Float32Array; mat: THREE.PointsMaterial; dir: THREE.Vector3; speed: number }[] = [];
  private padFx: { def: PadDef; ring: THREE.Mesh; t: number }[] = [];
  private stripFx: { tex: THREE.Texture }[] = [];
  private fans: THREE.Object3D[] = [];
  /** events for sounds: launched by a pad, boosted, caught a rail */
  onPad: () => void = () => {};
  onStrip: () => void = () => {};
  onRail: () => void = () => {};
  private boosted = false;

  constructor(private scene: THREE.Scene, readonly defs: GadgetDef[]) {
    for (const d of defs) this.makeMesh(d);
    scene.add(this.group);
  }

  reset(startTime = 0): void { this.time = startTime; this.boosted = false; }
  /** (nothing here changes as you go, so there's nothing to put back) */
  restoreFrom(_index: number): void { /* nothing */ }
  /** (rockets fly through gadgets) */
  solidBoxes(_out: Box[]): void { /* nothing */ }

  /** Is this wind blowing at time t? */
  blowing(d: WindDef, t = this.time): boolean {
    return !d.gust || frac(t / d.gust.period + d.gust.phase) < d.gust.on;
  }

  /** Is the player's body inside this wind box? */
  inWind(d: WindDef, p: THREE.Vector3): boolean {
    return p.x > d.min[0] && p.x < d.max[0] && p.z > d.min[2] && p.z < d.max[2] && p.y + 0.9 > d.min[1] && p.y < d.max[1];
  }

  step(dt: number, player: Player): void {
    this.time += dt;
    if (!this.enabled) { player.grinding = false; return; }
    const p = player.pos, v = player.vel;
    let onStrip = false;
    for (const d of this.defs) {
      if (d.kind === 'pad') {
        if (standing(player, d.box)) {
          v.y = 0;
          player.applyImpulse(new THREE.Vector3(0, d.speed, 0));
          const fx = this.padFx.find((f) => f.def === d);
          if (fx) fx.t = 0.5;
          this.onPad();
        }
      } else if (d.kind === 'strip') {
        if (standing(player, d.box)) {
          onStrip = true;
          const along = v.x * d.dir[0] + v.z * d.dir[2];
          if (along > 1 || player.hasInput) {               // moving or trying to move: fire you along it
            const lx = v.x - d.dir[0] * along, lz = v.z - d.dir[2] * along;
            const s = Math.max(along, d.speed);
            v.x = d.dir[0] * s + lx * 0.5; v.z = d.dir[2] * s + lz * 0.5;
            if (!this.boosted) this.onStrip();
            this.boosted = true;
          }
        }
      } else if (d.kind === 'wind') {
        if (player.grounded || player.grinding || !this.blowing(d) || !this.inWind(d, p)) continue;
        v.x += d.accel[0] * dt; v.z += d.accel[2] * dt;
        if (d.accel[1] !== 0) {
          v.y = Math.min(v.y + d.accel[1] * dt, Math.max(v.y, d.maxUp ?? 99));
          const k = Math.exp(-UPDRAFT.drag * dt);              // it catches you: your sideways speed dies away
          v.x *= k; v.z *= k;
        }
      }
    }
    if (!onStrip) this.boosted = false;
    this.stepRails(player);
  }

  /** Catch a rail you land on; keep you on it; let go at its end. */
  private stepRails(player: Player): void {
    const p = player.pos;
    if (player.grinding) {
      const r = this.closestRail(p);
      if (!r || r.t < 0 || r.t > 1 || r.dist > 0.2 || Math.abs(r.y - p.y) > 0.2) { player.grinding = false; return; }
      p.x = r.x; p.y = r.y; p.z = r.z;                        // stay exactly on the line
      return;
    }
    if (player.grounded || player.vel.y > 0.5) return;
    for (const d of this.defs) {
      if (d.kind !== 'rail') continue;
      const r = railPoint(d, p);
      if (r.t < 0 || r.t > 1 || r.dist > RAIL_CATCH.across) continue;
      const prevFeet = player.prevPos.y;
      if (p.y > r.y + RAIL_CATCH.above || p.y < r.y - RAIL_CATCH.below || prevFeet < r.y - 0.05) continue;
      const dir = new THREE.Vector3(d.b[0] - d.a[0], d.b[1] - d.a[1], d.b[2] - d.a[2]).normalize();
      const along = player.vel.x * dir.x + player.vel.z * dir.z;
      if (along < 0) dir.negate();                            // ride it the way you were going
      player.grinding = true;
      player.grindDir.copy(dir);
      player.grindSpeed = Math.max(d.speed, Math.abs(along));
      player.vel.copy(dir).multiplyScalar(player.grindSpeed);
      p.set(r.x, r.y, r.z);
      this.onRail();
      return;
    }
  }

  private closestRail(p: THREE.Vector3): ({ t: number; dist: number; x: number; y: number; z: number }) | null {
    let best: ReturnType<typeof railPoint> | null = null;
    for (const d of this.defs) {
      if (d.kind !== 'rail') continue;
      const r = railPoint(d, p);
      const cost = r.dist + Math.abs(r.y - p.y);
      if (!best || cost < best.dist + Math.abs(best.y - p.y)) best = r;
    }
    return best;
  }

  // ------------------------------------------------------------ visuals ---

  private makeMesh(d: GadgetDef): void {
    if (d.kind === 'pad') {
      const b = d.box, cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2;
      const r = Math.min(b.maxX - b.minX, b.maxZ - b.minZ) * 0.38;
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.06, 32), MATS.pad);
      disc.position.set(cx, b.maxY + 0.03, cz);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(r * 1.05, 0.06, 8, 40), MATS.padRing);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(cx, b.maxY + 0.08, cz);
      this.group.add(disc, ring);
      this.padFx.push({ def: d, ring, t: 0 });
    } else if (d.kind === 'strip') {
      const b = d.box, cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2;
      const along = Math.abs(d.dir[0]) > 0.5;
      const len = along ? b.maxX - b.minX : b.maxZ - b.minZ, wid = (along ? b.maxZ - b.minZ : b.maxX - b.minX) * 0.6;
      const tex = chevronTexture();
      tex.repeat.set(1, len / wid);
      const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, color: new THREE.Color(2.2, 1.7, 0.4), depthWrite: false });
      const strip = new THREE.Mesh(new THREE.PlaneGeometry(wid, len), mat);
      strip.rotation.x = -Math.PI / 2;
      strip.rotation.z = Math.atan2(d.dir[0], d.dir[2]) + Math.PI;   // arrows point along dir
      strip.position.set(cx, b.maxY + 0.015, cz);
      this.group.add(strip);
      this.stripFx.push({ tex });
    } else if (d.kind === 'rail') {
      const a = new THREE.Vector3(...d.a), b = new THREE.Vector3(...d.b);
      const len = a.distanceTo(b);
      const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, len, 10), MATS.rail);
      tube.position.copy(a).add(b).multiplyScalar(0.5).y -= 0.07;
      tube.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
      tube.castShadow = true;
      const glow = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, len, 6), MATS.railGlow);
      glow.position.copy(tube.position).y += 0.06;
      glow.quaternion.copy(tube.quaternion);
      this.group.add(tube, glow);
      // posts holding it up, every few metres
      const n = Math.max(2, Math.ceil(len / 3.5));
      const posts: THREE.BufferGeometry[] = [];            // merged: one draw call for all of a rail's posts
      for (let i = 0; i <= n; i++) {
        const q = a.clone().lerp(b, i / n);
        posts.push(new THREE.CylinderGeometry(0.05, 0.08, 2.4, 6).translate(q.x, q.y - 0.07 - 1.2, q.z));
      }
      this.group.add(new THREE.Mesh(mergeGeometries(posts)!, MATS.post));
      posts.forEach((p) => p.dispose());
    } else {
      // wind: streaks of air drifting through the zone
      const N = Math.round(Math.min(160, 18 * Math.cbrt((d.max[0] - d.min[0]) * (d.max[1] - d.min[1]) * (d.max[2] - d.min[2]))));
      const seeds = new Float32Array(N * 3), pos = new Float32Array(N * 3);
      for (let i = 0; i < N * 3; i++) seeds[i] = Math.random();
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const mat = new THREE.PointsMaterial({ color: d.accel[1] > 0 ? 0xbff8ff : 0xe8f4ff, size: 0.22, map: streakTexture(), transparent: true,
        opacity: 0.6, depthWrite: false, blending: THREE.AdditiveBlending });
      const points = new THREE.Points(geo, mat);
      points.frustumCulled = false;
      this.group.add(points);
      if (d.accel[1] > 0) {                                  // updraft: a faint glowing column
        const col = new THREE.Mesh(new THREE.BoxGeometry(d.max[0] - d.min[0], d.max[1] - d.min[1], d.max[2] - d.min[2]), MATS.updraft);
        col.position.set((d.min[0] + d.max[0]) / 2, (d.min[1] + d.max[1]) / 2, (d.min[2] + d.max[2]) / 2);
        this.group.add(col);
      }
      this.windFx.push({ def: d, points, seeds, mat, dir: new THREE.Vector3(...d.accel).normalize(), speed: Math.hypot(...d.accel) * 0.6 });
      if (d.fan) {                                           // the fan: a ring and four turning blades
        const f = d.fan, ring = new THREE.Mesh(new THREE.TorusGeometry(f.radius, 0.22, 8, 36), MATS.post);
        const blades = new THREE.Mesh(mergeGeometries([0, 1, 2, 3].map((k) => new THREE.BoxGeometry(f.radius * 0.3, f.radius * 0.9, 0.08).translate(0, f.radius * 0.48, 0).rotateZ((k * Math.PI) / 2)))!, MATS.post);
        for (const o of [ring, blades]) {
          o.position.set(...f.at);
          o.lookAt(f.at[0] + f.face[0], f.at[1] + f.face[1], f.at[2] + f.face[2]);
          this.group.add(o);
        }
        this.fans.push(blades);
      }
    }
  }

  /** Animate (every frame). */
  render(dt: number): void {
    for (const f of this.padFx) {
      f.t = Math.max(0, f.t - dt);
      const pulse = 1 + 0.08 * Math.sin(this.time * 5) + f.t * 1.2;
      f.ring.scale.set(pulse, pulse, 1);
    }
    for (const f of this.stripFx) f.tex.offset.y = -this.time * 1.6;
    for (const f of this.fans) f.rotateZ(dt * 9);
    for (const w of this.windFx) {
      const d = w.def, pos = w.points.geometry.attributes.position as THREE.BufferAttribute;
      const sx = d.max[0] - d.min[0], sy = d.max[1] - d.min[1], sz = d.max[2] - d.min[2];
      const { speed, dir } = w;                               // (worked out once, not every frame)
      const on = this.blowing(d);
      w.mat.opacity += ((on ? 0.65 : 0.08) - w.mat.opacity) * Math.min(1, dt * 6);
      for (let i = 0; i < pos.count; i++) {
        const s = w.seeds;
        const travel = (this.time * speed * (0.6 + s[i * 3] * 0.8)) / Math.max(sx, sy, sz);
        pos.setXYZ(i,
          d.min[0] + sx * frac(s[i * 3] + dir.x * travel),
          d.min[1] + sy * frac(s[i * 3 + 1] + dir.y * travel),
          d.min[2] + sz * frac(s[i * 3 + 2] + dir.z * travel));
      }
      pos.needsUpdate = true;
    }
  }

  dispose(): void {
    this.scene.remove(this.group);
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
    });
    for (const w of this.windFx) w.mat.dispose();
    for (const f of this.stripFx) f.tex.dispose();
    this.group.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.Material; if (m && !Object.values(MATS).includes(m as never)) m.dispose(); });
  }
}

/** Where on the rail is the point closest to p (in plan view)? y = the rail top there. */
export function railPoint(d: RailDef, p: THREE.Vector3): { t: number; dist: number; x: number; y: number; z: number } {
  const ax = d.a[0], az = d.a[2], dx = d.b[0] - ax, dz = d.b[2] - az;
  const L2 = dx * dx + dz * dz;
  const t = L2 > 0 ? ((p.x - ax) * dx + (p.z - az) * dz) / L2 : 0;
  const tc = Math.max(0, Math.min(1, t));
  const x = ax + dx * tc, z = az + dz * tc, y = d.a[1] + (d.b[1] - d.a[1]) * tc;
  return { t, dist: Math.hypot(p.x - x, p.z - z), x, y, z };
}

function standing(player: Player, b: Box): boolean {
  const p = player.pos, r = PLAYER.radius * 0.5;
  return player.grounded && Math.abs(p.y - b.maxY) < 0.03 && p.x > b.minX - r && p.x < b.maxX + r && p.z > b.minZ - r && p.z < b.maxZ + r;
}

const MATS = {
  pad: new THREE.MeshStandardMaterial({ color: 0x3dff9a, emissive: 0x20e070, emissiveIntensity: 1.6, roughness: 0.3 }),
  padRing: new THREE.MeshBasicMaterial({ color: new THREE.Color(1.4, 3.0, 2.0) }),
  rail: new THREE.MeshStandardMaterial({ color: 0xc8d0dc, metalness: 0.9, roughness: 0.25 }),
  railGlow: new THREE.MeshBasicMaterial({ color: new THREE.Color(3.0, 1.3, 0.35) }),
  post: new THREE.MeshStandardMaterial({ color: 0x4a5266, metalness: 0.6, roughness: 0.5 }),
  updraft: new THREE.MeshBasicMaterial({ color: 0x7ae8ff, transparent: true, opacity: 0.07, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }),
};

let chevron: THREE.CanvasTexture | null = null;
function chevronTexture(): THREE.Texture {
  if (!chevron) {
    const c = document.createElement('canvas');
    c.width = 64; c.height = 64;
    const g = c.getContext('2d')!;
    g.fillStyle = 'rgba(255,210,58,0.25)';
    g.fillRect(0, 0, 64, 64);
    g.strokeStyle = 'rgba(255,240,180,1)';
    g.lineWidth = 9;
    g.beginPath(); g.moveTo(8, 44); g.lineTo(32, 18); g.lineTo(56, 44); g.stroke();
    chevron = new THREE.CanvasTexture(c);
    chevron.wrapS = chevron.wrapT = THREE.RepeatWrapping;
    chevron.colorSpace = THREE.SRGBColorSpace;
  }
  const t = chevron.clone();
  t.needsUpdate = true;
  return t;
}

let streak: THREE.CanvasTexture | null = null;
function streakTexture(): THREE.Texture {
  if (!streak) {
    const c = document.createElement('canvas');
    c.width = c.height = 32;
    const g = c.getContext('2d')!;
    const grad = g.createRadialGradient(16, 16, 0, 16, 16, 16);
    grad.addColorStop(0, 'rgba(255,255,255,0.9)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 32, 32);
    streak = new THREE.CanvasTexture(c);
  }
  return streak;
}
