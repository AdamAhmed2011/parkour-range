// ============================================================================
// clockwork.ts — things that move or change on a timer.
//
//   move    : platforms that slide back and forth, or lifts that go up and down
//   crumble : floors that shake when you land, then fall away
//   blink   : blocks that switch on and off in a steady rhythm
//   laser   : glowing beams that knock you off when you touch them
//
// Everything is worked out from the level's clock (`time`), never from the
// real time, so it behaves exactly the same on every computer and every run.
// The collision boxes are changed IN PLACE: the same box objects are in the
// level's box list, so the player's normal collision code sees them move.
// ============================================================================

import * as THREE from 'three';
import { Box } from './collision';
import { panelTexture, crackTexture, hazardTexture, boxUVs } from './textures';
import { PLAYER } from './config';
import type { Player } from './player';
import type { Platform } from './level';
import type { Difficulty } from './difficulty';

type V3 = [number, number, number];

interface Base { centre: V3; size: V3 }
/** Slides back and forth along `dir` (a lift if dir is straight up). */
export interface MoveDef extends Base { kind: 'move'; box: Box; dir: V3; dist: number; period: number; phase: number; platform?: Platform }
/** Falls `crumbleDelay` seconds after you first stand on it. */
export interface CrumbleDef extends Base { kind: 'crumble'; box: Box; platform?: Platform }
/** On for the first `on` part of every `period` seconds. */
export interface BlinkDef extends Base { kind: 'blink'; box: Box; period: number; on: number; phase: number; platform?: Platform }
/** A beam that hurts. dist 0 = it stays still; otherwise it sweeps along `dir`. */
export interface LaserDef extends Base { kind: 'laser'; dir: V3; dist: number; period: number; phase: number; crusher?: boolean }
export type MoverDef = MoveDef | CrumbleDef | BlinkDef | LaserDef;

/** How long a blink block flickers before it vanishes, and a crumble keeps falling on screen. */
export const BLINK_WARN = 0.45;
const FALL_SHOW = 1.2;
const GONE = 1e6;

const MATS = {
  move: new THREE.MeshStandardMaterial({ color: 0x7a6ad0, emissive: 0x3a2a8a, emissiveIntensity: 0.45, roughness: 0.55, metalness: 0.25, map: panelTexture() }),
  crumble: new THREE.MeshStandardMaterial({ color: 0xc8a47a, roughness: 0.95, map: crackTexture(), bumpMap: crackTexture(), bumpScale: 2 }),
  blink: new THREE.MeshStandardMaterial({ color: 0x2fb8e6, emissive: 0x1a90c0, emissiveIntensity: 0.8, roughness: 0.4, transparent: true }),
  crusher: new THREE.MeshStandardMaterial({ color: 0xffffff, map: hazardTexture(), metalness: 0.6, roughness: 0.45 }),
  laser: new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 0.35, 0.3), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }),
  laserGlow: new THREE.MeshBasicMaterial({ color: new THREE.Color(1.4, 0.15, 0.12), transparent: true, opacity: 0.25, blending: THREE.AdditiveBlending, depthWrite: false }),
};

interface State { def: MoverDef; mesh: THREE.Mesh; touched: number; gone: boolean; goneAt: number; hidden?: boolean }

const setBox = (b: Box, c: V3, s: V3): void => {
  b.minX = c[0] - s[0] / 2; b.maxX = c[0] + s[0] / 2;
  b.minY = c[1] - s[1] / 2; b.maxY = c[1] + s[1] / 2;
  b.minZ = c[2] - s[2] / 2; b.maxZ = c[2] + s[2] / 2;
};
const empty = (b: Box): void => { b.minX = b.maxX = b.minY = b.maxY = b.minZ = b.maxZ = GONE; };
const frac = (x: number): number => x - Math.floor(x);

export class Clockwork {
  /** level clock in seconds (Easy runs it slower for moving things and lasers) */
  time = 0;
  /** unscaled seconds since the level (re)started: blinking and crumbling use this */
  rawTime = 0;
  private states: State[] = [];
  private group = new THREE.Group();
  /** called when a crumbling floor starts to shake / a blink block switches off (for sounds) */
  onCrumble: () => void = () => {};

  constructor(private scene: THREE.Scene, readonly defs: MoverDef[], private clock: Difficulty['clock']) {
    for (const def of defs) {
      const geo = new THREE.BoxGeometry(...def.size);
      if (def.kind === 'move' || def.kind === 'crumble') boxUVs(geo, ...def.size, def.kind === 'move' ? 2 : Math.max(def.size[0], def.size[2]));
      const crusher = def.kind === 'laser' && def.crusher;
      if (crusher) boxUVs(geo, ...def.size, 1.2);
      const mat = def.kind === 'blink' ? MATS.blink.clone() : crusher ? MATS.crusher : MATS[def.kind];
      const mesh = new THREE.Mesh(geo, mat);
      if (crusher) {
        mesh.castShadow = mesh.receiveShadow = true;               // (a crusher: a heavy striped block, no glow)
      } else if (def.kind === 'laser') {
        const glow = new THREE.Mesh(new THREE.BoxGeometry(def.size[0] + 0.12, def.size[1] + 0.12, def.size[2] + 0.12), MATS.laserGlow);
        mesh.add(glow);
      } else {
        mesh.castShadow = mesh.receiveShadow = true;
      }
      this.group.add(mesh);
      this.states.push({ def, mesh, touched: -1, gone: false, goneAt: 0 });
    }
    scene.add(this.group);
    this.reset();
  }

  /** Back to the start: clock 0 (or `startTime` seconds in, for the self-test), crumbled floors restored. */
  reset(startTime = 0): void {
    this.time = startTime * this.clock.speed;
    this.rawTime = startTime;
    for (const s of this.states) { s.touched = -1; s.gone = false; s.hidden = false; this.place(s); }
    this.render();
  }

  /** Respawn on platform `index`: the cracked floors after it come back (or you could never get past them again). */
  restoreFrom(index: number): void {
    for (const s of this.states) {
      const d = s.def;
      if (d.kind === 'crumble' && d.platform && d.platform.index > index && (s.gone || s.touched >= 0)) {
        s.touched = -1; s.gone = false; this.place(s);
      }
    }
  }

  /** Solid clockwork boxes right now, added to `out` (rockets hit these: they have no physics bodies). */
  solidBoxes(out: Box[] = []): Box[] {
    for (const d of this.defs) if (d.kind !== 'laser' && d.box.minY < GONE) out.push(d.box);
    return out;
  }

  /** called when a laser touches the player */
  onLaserHit: () => void = () => {};

  /** Signed distance (m) along `dir` from the centre at clock time t. */
  offsetAt(def: MoveDef | LaserDef, t: number): number {
    return def.dist / 2 * Math.sin(2 * Math.PI * (t / def.period + def.phase));
  }

  /** Is a blinking block solid at unscaled time t? */
  isOn(def: BlinkDef, t: number): boolean {
    return frac(t / def.period + def.phase) < Math.min(0.95, def.on + this.clock.blinkOnBonus);
  }

  /** Can you stand on this platform right now? (false when crumbled or blinked off) */
  solid(platform: Platform): boolean {
    const s = this.states.find((x) => (x.def as { platform?: Platform }).platform === platform);
    if (!s) return true;
    if (s.def.kind === 'crumble') return !s.gone;
    if (s.def.kind === 'blink') return this.isOn(s.def, this.rawTime);
    return true;
  }

  /** The clock speed for moving things (0.75 in Easy). */
  get speed(): number { return this.clock.speed; }
  get crumbleDelay(): number { return this.clock.crumbleDelay; }

  /** One fixed step. Call BEFORE player.update: moves boxes, carries/pushes the player, reports laser hits. */
  step(dt: number, player: Player): { laserHit: boolean } {
    this.time += dt * this.clock.speed;
    this.rawTime += dt;
    let laserHit = false;
    for (const s of this.states) {
      const d = s.def;
      if (d.kind === 'laser') {
        this.place(s);
        if (this.touches(player, s.mesh.userData.box as Box)) { if (!laserHit) this.onLaserHit(); laserHit = true; }
        continue;
      }
      const box = d.box;
      const standing = this.standingOn(player, box);
      if (d.kind === 'move') {
        const x0 = (box.minX + box.maxX) / 2, y0 = box.maxY, z0 = (box.minZ + box.maxZ) / 2;
        this.place(s);
        const dx = (box.minX + box.maxX) / 2 - x0, dy = box.maxY - y0, dz = (box.minZ + box.maxZ) / 2 - z0;
        if (standing) { player.pos.x += dx; player.pos.y += dy; player.pos.z += dz; }
        else this.pushOut(player, box);
      } else if (d.kind === 'crumble') {
        if (standing && s.touched < 0) { s.touched = this.rawTime; this.onCrumble(); }
        if (!s.gone && s.touched >= 0 && this.rawTime - s.touched >= this.clock.crumbleDelay - 1e-9) {
          s.gone = true; s.goneAt = this.rawTime; empty(box);
          if (d.platform) d.platform.top = -GONE;      // nobody "stands on" it any more
        }
      } else if (d.kind === 'blink') {
        const on = this.isOn(d, this.rawTime);
        if (on && box.minY >= GONE) { this.place(s); this.pushOut(player, box, true); }
        else if (!on && box.minY < GONE) empty(box);
      }
    }
    return { laserHit };
  }

  /** Put a thing's box (and platform record) where the clock says it is. */
  private place(s: State): void {
    const d = s.def;
    const c: V3 = [...d.centre];
    if (d.kind === 'move' || d.kind === 'laser') {
      const o = this.offsetAt(d, this.time);
      c[0] += d.dir[0] * o; c[1] += d.dir[1] * o; c[2] += d.dir[2] * o;
    }
    if (d.kind === 'laser') {
      const b = (s.mesh.userData.box ??= { minX: 0, maxX: 0, minY: 0, maxY: 0, minZ: 0, maxZ: 0 }) as Box;
      setBox(b, c, d.size);
      return;
    }
    if (d.kind === 'blink' && !this.isOn(d, this.rawTime)) { empty(d.box); this.syncPlatform(d, c); return; }
    setBox(d.box, c, d.size);
    this.syncPlatform(d, c);
  }

  private syncPlatform(d: MoveDef | CrumbleDef | BlinkDef, c: V3): void {
    const p = d.platform;
    if (!p) return;
    const hx = d.size[0] / 2, hz = d.size[2] / 2;
    p.x = c[0]; p.z = c[2]; p.top = c[1] + d.size[1] / 2;
    p.minX = c[0] - hx; p.maxX = c[0] + hx; p.minZ = c[2] - hz; p.maxZ = c[2] + hz;
  }

  private standingOn(player: Player, b: Box): boolean {
    const p = player.pos, r = PLAYER.radius;
    return player.grounded && Math.abs(p.y - b.maxY) < 0.03 &&
      p.x > b.minX - r && p.x < b.maxX + r && p.z > b.minZ - r && p.z < b.maxZ + r;
  }

  /** The player's body as a box. */
  private touches(player: Player, b: Box): boolean {
    const p = player.pos, r = PLAYER.radius * 0.8;
    return p.x + r > b.minX && p.x - r < b.maxX && p.z + r > b.minZ && p.z - r < b.maxZ &&
      p.y + player.height > b.minY && p.y < b.maxY;
  }

  /**
   * Something moved into the player: push them out the shortest way. Up onto it only if
   * their feet are nearly on top (it never scoops up someone falling past). A block that
   * appears around you (`appeared`) pushes you down out of it instead of sideways.
   */
  private pushOut(player: Player, b: Box, appeared = false): void {
    const p = player.pos, r = PLAYER.radius;
    if (!(p.x + r > b.minX && p.x - r < b.maxX && p.z + r > b.minZ && p.z - r < b.maxZ && p.y + player.height > b.minY && p.y < b.maxY)) return;
    const up = b.maxY - p.y;
    if (up < 0.25) { p.y = b.maxY; if (player.vel.y < 0) player.vel.y = 0; return; }
    if (appeared) { p.y = b.minY - player.height - 0.001; if (player.vel.y > 0) player.vel.y = 0; return; }
    const left = p.x + r - b.minX, right = b.maxX - (p.x - r);
    const back = p.z + r - b.minZ, front = b.maxZ - (p.z - r);
    const m = Math.min(left, right, back, front);
    if (m === left) p.x -= left + 0.001;
    else if (m === right) p.x += right + 0.001;
    else if (m === back) p.z -= back + 0.001;
    else p.z += front + 0.001;
  }

  /** Update the meshes (shake, flicker, falling pieces). */
  render(_dt = 0): void {
    for (const s of this.states) {
      const d = s.def, m = s.mesh;
      const c: V3 = [...d.centre];
      if (d.kind === 'move' || d.kind === 'laser') {
        const o = this.offsetAt(d, this.time);
        c[0] += d.dir[0] * o; c[1] += d.dir[1] * o; c[2] += d.dir[2] * o;
      }
      m.position.set(c[0], c[1], c[2]);
      if (d.kind === 'crumble') {
        if (s.gone) {
          const t = this.rawTime - s.goneAt;
          m.position.y -= 4.9 * t * t;                   // falls away
          m.rotation.set(t * 0.6, 0, t * 0.4);
          m.visible = t < FALL_SHOW;
        } else {
          m.visible = true;
          m.rotation.set(0, 0, 0);
          if (s.touched >= 0) {                            // shaking: about to go
            const k = Math.min(1, (this.rawTime - s.touched) / this.clock.crumbleDelay);
            m.position.x += Math.sin(this.rawTime * 71) * 0.03 * k;
            m.position.z += Math.cos(this.rawTime * 83) * 0.03 * k;
          }
        }
      } else if (d.kind === 'blink') {
        const on = this.isOn(d, this.rawTime);
        const mat = m.material as THREE.MeshStandardMaterial;
        // time until it switches off: flicker during the warning
        const onFor = Math.min(0.95, d.on + this.clock.blinkOnBonus) * d.period;
        const into = frac(this.rawTime / d.period + d.phase) * d.period;
        const warn = on && onFor - into < BLINK_WARN;
        mat.opacity = !on ? 0.12 : warn ? (Math.sin(this.rawTime * 40) > 0 ? 0.9 : 0.35) : 0.95;
        mat.emissiveIntensity = on ? 0.8 : 0.2;
        m.castShadow = on;
      } else if (d.kind === 'laser' && !d.crusher) {
        const mat = m.material as THREE.MeshBasicMaterial;
        mat.opacity = 0.85 + 0.15 * Math.sin(this.rawTime * 30);
      }
    }
  }

  dispose(): void {
    this.scene.remove(this.group);
    for (const s of this.states) {
      s.mesh.geometry.dispose();
      s.mesh.children.forEach((c) => (c as THREE.Mesh).geometry.dispose());
      if (s.def.kind === 'blink') (s.mesh.material as THREE.Material).dispose();
    }
  }
}
