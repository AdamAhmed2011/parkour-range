// ============================================================================
// works.ts — World 4: Demolition Works. Things you change with the bazooka.
//
//   target : a bullseye. Hit it with a rocket and the thing it's wired to moves:
//            gate   — a metal gate across the path sinks into the floor
//            bridge — a platform slides out into place (some slide back after
//                     a few seconds: `hold`)
//   crate  : slides along one fixed track (my call: no tumbling physics, so a
//            crate can never end up somewhere useless). Walk into it to push
//            it; a rocket blast shoves it hard. "Crane" crates hang from a
//            girder over a gap: shoot them out to make a stepping stone.
//
// Boxes are changed IN PLACE (they're in the level's box list), like clockwork.
// Each thing has an `owner`: the platform you stand on when you deal with it.
// The self-test (and respawning) use it to set things up / put them back.
// ============================================================================

import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { hazardTexture, panelTexture, woodTexture, boxUVs } from './textures';
import { Box } from './collision';
import { PLAYER } from './config';
import type { Player } from './player';
import type { Platform } from './level';

type V3 = [number, number, number];

/**
 * A target. Hitting it opens its `links`. A SWITCH (isSwitch) can be hit again and again, and also
 * CLOSES the things in `closes` — two switches that contradict each other (red opens red but closes
 * blue, blue opens blue but closes red) make you think about the order. color = the switch's colour.
 */
export interface TargetDef { kind: 'target'; pos: V3; facing: V3; owner: number; links: (GateDef | BridgeDef)[]; closes?: (GateDef | BridgeDef)[]; isSwitch?: boolean; color?: number }
/** A gate: its box sinks into the floor when opened. color = the switch that opens it. */
export interface GateDef { kind: 'gate'; box: Box; centre: V3; size: V3; owner: number; body?: CANNON.Body; color?: number;
  /** a door on a timer: open for the first `open` part (0..1) of every `period` seconds */
  cycle?: { period: number; open: number; phase: number } }
/** A bridge platform: hidden at `centre + away` until its target is hit, then slides in. hold = seconds before it slides back (0 = stays). */
export interface BridgeDef { kind: 'bridge'; box: Box; centre: V3; size: V3; away: V3; hold: number; owner: number; platform: Platform; color?: number }
/** A crate: slides along `axis` between home (s = 0) and s = len. crane = hangs from a girder (no floor needed). */
/** drop = how far it lowers on its way out (a crane crate starts higher, so you can see and hit it). */
export interface CrateDef { kind: 'crate'; box: Box; home: V3; size: number; axis: V3; len: number; crane: boolean; owner: number; platform?: Platform; slideBack?: number; slideHold?: number; drop?: number }
/**
 * A pressure plate on the floor. While you (or a crate) stand on it, its links open; after you step
 * off they stay open `hold` seconds, then shut. crate = the crate meant to be pushed onto it.
 */
export interface PlateDef { kind: 'plate'; centre: V3; size: [number, number]; owner: number; links: (GateDef | BridgeDef)[]; hold: number; crate?: CrateDef }
export type WorksDef = TargetDef | GateDef | BridgeDef | CrateDef | PlateDef;

/** How long a gate / bridge takes to move (s). */
export const MOVE_TIME = 0.45;
/** Pushing a crate by walking into it: its speed. A rocket blast's shove: start speed and friction. */
export const CRATE = { push: 3.2, blast: 10, friction: 7, blastReach: 2.6 };
const TARGET_RADIUS = 0.6;
const GONE = 1e6;

interface TState { def: TargetDef; hitAt: number; mesh: THREE.Group }
/** A gate / bridge: open or not, and moving from `from` (0..1) since `changedAt`. */
interface LinkState { def: GateDef | BridgeDef; open: boolean; from: number; changedAt: number; mesh: THREE.Mesh; body?: CANNON.Body }
/** a switch can't be flipped again sooner than this (one rocket = one flip) */
const SWITCH_COOLDOWN = 0.6;
interface CState { def: CrateDef; s: number; v: number; mesh: THREE.Group; stopAt: number }
/** pressedAt = last time something stood on it; solved = held down for good (self-test setup) */
interface PState { def: PlateDef; pressedAt: number; pressed: boolean; solved: boolean; mesh: THREE.Mesh; mat: THREE.MeshStandardMaterial }

const setBox = (b: Box, c: V3, s: V3): void => {
  b.minX = c[0] - s[0] / 2; b.maxX = c[0] + s[0] / 2;
  b.minY = c[1] - s[1] / 2; b.maxY = c[1] + s[1] / 2;
  b.minZ = c[2] - s[2] / 2; b.maxZ = c[2] + s[2] / 2;
};
const empty = (b: Box): void => { b.minX = b.maxX = b.minY = b.maxY = b.minZ = b.maxZ = GONE; };
const ease = (x: number): number => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };

export class Works {
  time = 0;
  private targets: TState[] = [];
  private links: LinkState[] = [];
  private crates: CState[] = [];
  private plates: PState[] = [];
  /** self-test: plates do nothing (to prove a section needs them) */
  platesOff = false;
  private group = new THREE.Group();
  /** sounds */
  onTargetHit: () => void = () => {};
  /** a gate or bridge starts moving (x, y, z = its middle) */
  onGate: (x: number, y: number, z: number) => void = () => {};
  onCrate: () => void = () => {};
  /** something stepped onto a pressure plate */
  onPlate: () => void = () => {};
  private pushing = false;
  /** the moving lights on the crate tracks (scrolled in render) */
  private trackTex: THREE.Texture[] = [];

  constructor(private scene: THREE.Scene, private world: CANNON.World, readonly defs: WorksDef[]) {
    for (const d of defs) {
      if (d.kind === 'target') this.targets.push({ def: d, hitAt: -1, mesh: targetMesh(d) });
      else if (d.kind === 'gate' || d.kind === 'bridge') {
        const geo = boxUVs(new THREE.BoxGeometry(...d.size), ...d.size, d.kind === 'gate' ? 1.2 : 2);   // stripes / panels keep their size
        const mesh = new THREE.Mesh(geo, d.kind === 'gate' ? MATS.gate : MATS.bridge);
        mesh.castShadow = mesh.receiveShadow = true;
        const glow = d.color !== undefined ? glowMaterial(d.color) : MATS.stripe;   // a switch's colour (or hazard yellow)
        if (d.kind === 'gate') {
          const edge = new THREE.Mesh(new THREE.BoxGeometry(d.size[0] + 0.04, 0.12, d.size[2] + 0.04), glow);
          edge.position.y = d.size[1] / 2 - 0.3;
          mesh.add(edge);
        } else if (d.color !== undefined) {                  // a coloured rim round a switch's bridge
          const rim = new THREE.Mesh(new THREE.BoxGeometry(d.size[0] + 0.06, 0.08, d.size[2] + 0.06), glow);
          rim.position.y = d.size[1] / 2 - 0.02;
          mesh.add(rim);
        }
        this.links.push({ def: d, open: false, from: 0, changedAt: -1e9, mesh, body: d.kind === 'gate' ? d.body : undefined });
      } else if (d.kind === 'crate') this.crates.push({ def: d, s: 0, v: 0, mesh: crateMesh(d), stopAt: 0 });
      else if (d.kind === 'plate') {
        const mat = new THREE.MeshStandardMaterial({ color: 0x802020, emissive: 0xff3030, emissiveIntensity: 1.2, roughness: 0.4, metalness: 0.3 });
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(d.size[0], 0.06, d.size[1]), mat);
        mesh.position.set(d.centre[0], d.centre[1] + 0.03, d.centre[2]);
        mesh.receiveShadow = true;
        this.plates.push({ def: d, pressedAt: -1e9, pressed: false, solved: false, mesh, mat });
      }
    }
    for (const t of this.targets) this.group.add(t.mesh);
    for (const p of this.plates) this.group.add(p.mesh);
    for (const l of this.links) this.group.add(l.mesh);
    for (const c of this.crates) {
      this.group.add(c.mesh);
      const girder = c.mesh.userData.girder as THREE.Mesh | undefined;   // stays put while the crate slides
      if (girder) this.group.add(girder);
      const track = trackMesh(c.def);                        // the track it runs on, with lights running along it
      this.group.add(track.mesh);
      this.trackTex.push(track.tex);
    }
    scene.add(this.group);
    this.reset();
  }

  /** Everything back to the start. */
  reset(startTime = 0): void {
    this.time = startTime;
    this.restoreFrom(-1);
  }

  /** Things you deal with from platform `index` or later go back to how they started. */
  restoreFrom(index: number): void {
    for (const t of this.targets) if (t.def.owner >= index) t.hitAt = -1;
    for (const l of this.links) if (l.def.owner >= index) this.setLink(l, false, true);
    for (const c of this.crates) if (c.def.owner >= index) { c.s = 0; c.v = 0; c.stopAt = this.time; }
    for (const p of this.plates) if (p.def.owner >= index) { p.solved = false; p.pressed = false; p.pressedAt = -1e9; }
    this.place();
  }

  /** Self-test: pretend everything dealt with BEFORE platform `index` was done just now. */
  solveBefore(index: number): void {
    for (const t of this.targets) if (t.def.owner < index) this.hit(t, true);
    for (const c of this.crates) if (c.def.owner < index) { c.s = c.def.len; c.v = 0; c.stopAt = this.time; }
    for (const p of this.plates) if (p.def.owner < index) {
      p.solved = true; p.pressedAt = this.time;
      for (const l of this.links) if (p.def.links.includes(l.def)) this.setLink(l, true, true);
    }
    this.place(true);
  }

  /** Self-test: these targets / switches have already been hit. */
  solveTargets(defs: TargetDef[]): void {
    for (const t of this.targets) if (defs.includes(t.def)) this.hit(t, true);
    this.place(true);
  }

  /** Self-test: put a crate at the end of its track (as if pushed all the way). */
  crateToEnd(d: CrateDef): void { const c = this.crates.find((x) => x.def === d)!; c.s = d.len; c.v = 0; c.stopAt = this.time; this.place(true); }

  /** Is a timed door open at time t? (fully open: allowing for its opening and closing) */
  doorOpenAt(c: { period: number; open: number; phase: number }, t: number): boolean {
    return ((t / c.period + c.phase) % 1 + 1) % 1 < c.open;
  }

  /** Is something standing on this plate right now? */
  isPressed(d: PlateDef): boolean { return this.plates.find((p) => p.def === d)!.pressed; }

  /** Has this target been hit (and not reset)? For a switch: is everything it does in place right now? */
  isHit(d: TargetDef): boolean {
    if (!d.isSwitch) return this.targets.find((t) => t.def === d)!.hitAt >= 0;
    const state = (x: GateDef | BridgeDef): boolean => this.links.find((l) => l.def === x)!.open;
    return d.links.every(state) && (d.closes ?? []).every((x) => !state(x));
  }
  /** 0 = closed / hidden, 1 = open / in place. */
  openness(d: GateDef | BridgeDef): number { const l = this.links.find((x) => x.def === d)!; return this.amount(l); }
  /** How far along its track a crate is (m). */
  crateAt(d: CrateDef): number { return this.crates.find((c) => c.def === d)!.s; }
  /** Is this crate still sliding from a blast? */
  crateMoving(d: CrateDef): boolean { return this.crates.find((c) => c.def === d)!.v !== 0; }

  private hidden = false;
  /** Self-test: take the crates away (to prove you need them). */
  get hideCrates(): boolean { return this.hidden; }
  set hideCrates(on: boolean) { this.hidden = on; this.place(true); }

  /** Boxes rockets should stop on (targets, crates, gates and bridges that aren't hidden), added to `out`. */
  solidBoxes(out: Box[] = []): Box[] {
    for (const t of this.targets) out.push(t.mesh.userData.box as Box);
    for (const l of this.links) if (l.def.box.minY < GONE) out.push(l.def.box);
    for (const c of this.crates) out.push(c.def.box);
    return out;
  }

  /** A rocket exploded at p: hit targets in reach, shove crates. Returns true if it hit a target. */
  blast(p: THREE.Vector3): boolean {
    let hitOne = false;
    for (const t of this.targets) {
      const [x, y, z] = t.def.pos;
      const ready = t.hitAt < 0 || (t.def.isSwitch && this.time - t.hitAt > SWITCH_COOLDOWN);
      if (ready && Math.hypot(p.x - x, p.y - y, p.z - z) < TARGET_RADIUS + 0.9) { this.hit(t); hitOne = true; }
    }
    for (const c of this.crates) {
      const ctr = this.crateCentre(c);
      const dx = ctr[0] - p.x, dy = ctr[1] - p.y, dz = ctr[2] - p.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist > CRATE.blastReach + c.def.size / 2) continue;
      if (c.def.crane) {
        // a crane crate's winch only lets it run OUT: any hit sends it all the way to the end of its track
        if (c.s >= c.def.len - 0.01) continue;
        c.v = Math.sqrt(2 * CRATE.friction * (c.def.len - c.s)) + 0.5;
        this.onCrate();
        continue;
      }
      const a = c.def.axis, along = dx * a[0] + dz * a[2];
      if (Math.abs(along) < 0.15) continue;                 // blast from the side: no push along the track
      c.v = Math.sign(along) * CRATE.blast * (1 - Math.min(0.6, Math.max(0, dist - c.def.size / 2) / CRATE.blastReach));
      this.onCrate();
    }
    return hitOne;
  }

  private hit(t: TState, quiet = false): void {
    t.hitAt = this.time;
    for (const l of this.links) {
      if (t.def.links.includes(l.def)) this.setLink(l, true, quiet);
      else if (t.def.closes?.includes(l.def)) this.setLink(l, false, quiet);      // a switch closes the other colour
    }
    if (!quiet) this.onTargetHit();
  }

  /** Open or close a gate / bridge (quiet = jump straight there, no sound). */
  private setLink(l: LinkState, open: boolean, quiet = false): void {
    // quiet: already there, as if it had just finished moving (a timed bridge's clock starts now)
    if (quiet) { l.open = open; l.from = open ? 1 : 0; l.changedAt = this.time - MOVE_TIME; return; }
    if (l.open === open) return;
    l.from = this.amount(l);
    l.open = open;
    l.changedAt = this.time;
    this.onGate(l.def.centre[0], l.def.centre[1], l.def.centre[2]);
  }

  /** 0..1 how open a gate / how far out a bridge is right now. */
  private amount(l: LinkState): number {
    const e = ease((this.time - l.changedAt) / MOVE_TIME);
    return l.open ? l.from + (1 - l.from) * e : l.from * (1 - e);
  }

  private crateCentre(c: CState): V3 {
    const d = c.def;
    const lower = d.drop ? d.drop * Math.min(1, c.s / d.len) : 0;
    return [d.home[0] + d.axis[0] * c.s, d.home[1] - lower, d.home[2] + d.axis[2] * c.s];
  }

  /** One fixed step, BEFORE player.update. */
  step(dt: number, player: Player): void {
    this.time += dt;
    // pressure plates: you or a crate on it keeps its doors open; off it, they shut after `hold` s
    for (const p of this.plates) {
      const d = p.def, hx = d.size[0] / 2, hz = d.size[1] / 2;
      const pl = player.pos;
      const you = player.grounded && Math.abs(pl.y - d.centre[1]) < 0.1 && Math.abs(pl.x - d.centre[0]) < hx && Math.abs(pl.z - d.centre[2]) < hz;
      const crate = this.crates.some((c) => {
        if (this.hidden) return false;
        const b = c.def.box, cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2;
        return Math.abs(b.minY - d.centre[1]) < 0.1 && Math.abs(cx - d.centre[0]) < hx + 0.2 && Math.abs(cz - d.centre[2]) < hz + 0.2;
      });
      const pressed = !this.platesOff && (you || crate || p.solved);
      if (pressed && !p.pressed) this.onPlate();
      p.pressed = pressed;
      if (pressed) p.pressedAt = this.time;
      const open = pressed || this.time - p.pressedAt < d.hold;
      for (const l of this.links) if (d.links.includes(l.def)) this.setLink(l, open);
    }
    // doors on a timer
    for (const l of this.links) {
      const c = l.def.kind === 'gate' ? l.def.cycle : undefined;
      if (c) this.setLink(l, this.doorOpenAt(c, this.time));
    }
    // bridges that only stay up for a while slide back down...
    for (const l of this.links) {
      if (l.open && l.def.kind === 'bridge' && l.def.hold > 0 && this.time - l.changedAt > l.def.hold + MOVE_TIME) this.setLink(l, false);
    }
    // ...and then their target can be shot again
    for (const t of this.targets) {
      if (t.hitAt < 0 || t.def.isSwitch) continue;
      const ls = this.links.filter((l) => t.def.links.includes(l.def));
      if (ls.length && ls.every((l) => !l.open && this.amount(l) <= 0)) t.hitAt = -1;
    }
    // links: move boxes, carry / push the player
    for (const l of this.links) {
      const b = l.def.box;
      const was = { x: (b.minX + b.maxX) / 2, y: b.maxY, z: (b.minZ + b.maxZ) / 2, gone: b.minY >= GONE };
      const on = !was.gone && standing(player, b);
      this.placeLink(l);
      if (!was.gone && b.minY < GONE && on) {
        player.pos.x += (b.minX + b.maxX) / 2 - was.x; player.pos.y += b.maxY - was.y; player.pos.z += (b.minZ + b.maxZ) / 2 - was.z;
      }
      else if (b.minY < GONE && !on) pushOut(player, b);        // a gate closing (rising) on you pushes you out of it
    }
    // crates
    let pushingNow = false;
    for (const c of this.crates) {
      const d = c.def, b = d.box, a = d.axis;
      if (this.hidden) continue;
      const before = this.crateCentre(c);
      const on = standing(player, b);
      // walking into it along its track pushes it
      if (c.v === 0 && player.grounded && !on) {
        const p = player.pos, r = PLAYER.radius, h = d.size / 2;
        const rel = [p.x - before[0], p.z - before[2]];
        const along = rel[0] * a[0] + rel[1] * a[2], across = Math.abs(rel[0] * -a[2] + rel[1] * a[0]);
        const wish = player.wishDir, w = wish.x * a[0] + wish.z * a[2];
        const touching = Math.abs(Math.abs(along) - (h + r)) < 0.15 && across < h + r && p.y < b.maxY - 0.2 && p.y + player.height > b.minY;
        if (touching && w * -Math.sign(along) > 0.4) {
          c.s += -Math.sign(along) * CRATE.push * dt;
          pushingNow = true;
        }
      }
      if (c.v !== 0) {
        c.s += c.v * dt;
        const dec = CRATE.friction * dt;
        c.v = Math.abs(c.v) <= dec ? 0 : c.v - Math.sign(c.v) * dec;
        c.stopAt = this.time;
      } else if (on || pushingNow) {
        c.stopAt = this.time;                                 // someone on it / pushing it: it stays
      } else if (d.slideBack && c.s > 0 && this.time - c.stopAt > (d.slideHold ?? 0)) {
        c.s = Math.max(0, c.s - d.slideBack * dt);             // a sloped crane track: after a moment it slides back home
      }
      if (c.s < 0) { c.s = 0; c.v = 0; }
      if (c.s > d.len) { c.s = d.len; c.v = 0; }
      this.placeCrate(c);
      const after = this.crateCentre(c);
      if (on) { player.pos.x += after[0] - before[0]; player.pos.y += after[1] - before[1]; player.pos.z += after[2] - before[2]; }
      else pushOut(player, b);
    }
    if (pushingNow && !this.pushing) this.onCrate();
    this.pushing = pushingNow;
  }

  private place(instant = false): void {
    for (const l of this.links) this.placeLink(l);
    for (const c of this.crates) this.placeCrate(c);
    if (instant) this.render();
  }

  private placeLink(l: LinkState): void {
    const d = l.def, k = this.amount(l);
    if (d.kind === 'gate') {
      if (k >= 1) { empty(d.box); if (l.body?.world) this.world.removeBody(l.body); return; }
      setBox(d.box, [d.centre[0], d.centre[1] - d.size[1] * k * 0.98, d.centre[2]], d.size);
      if (l.body && !l.body.world) this.world.addBody(l.body);
    } else {
      if (k <= 0) { empty(d.box); d.platform.top = -GONE; return; }
      const c: V3 = [d.centre[0] + d.away[0] * (1 - k), d.centre[1] + d.away[1] * (1 - k), d.centre[2] + d.away[2] * (1 - k)];
      setBox(d.box, c, d.size);
      const p = d.platform;
      p.x = c[0]; p.z = c[2]; p.top = c[1] + d.size[1] / 2;
      p.minX = c[0] - d.size[0] / 2; p.maxX = c[0] + d.size[0] / 2; p.minZ = c[2] - d.size[2] / 2; p.maxZ = c[2] + d.size[2] / 2;
    }
  }

  private placeCrate(c: CState): void {
    const d = c.def, ctr = this.crateCentre(c), s = d.size;
    c.mesh.visible = !this.hidden;
    if (this.hidden) { empty(d.box); if (d.platform) d.platform.top = -GONE; return; }
    setBox(d.box, ctr, [s, s, s]);
    const p = d.platform;
    if (p) {
      p.x = ctr[0]; p.z = ctr[2]; p.top = ctr[1] + s / 2;
      p.minX = ctr[0] - s / 2; p.maxX = ctr[0] + s / 2; p.minZ = ctr[2] - s / 2; p.maxZ = ctr[2] + s / 2;
    }
  }

  /** Update meshes (every frame). */
  render(_dt = 0): void {
    for (const p of this.plates) {
      // green while pressed; while the doors are about to shut, it blinks amber
      const left = p.def.hold - (this.time - p.pressedAt);
      const closing = !p.pressed && left > 0;
      const col = p.pressed ? 0x30ff70 : closing ? (Math.sin(this.time * 18) > 0 ? 0xffb020 : 0x402000) : 0xff3030;
      p.mat.emissive.setHex(col);
      p.mat.color.setHex(p.pressed ? 0x206030 : 0x602020);
      p.mesh.position.y = p.def.centre[1] + (p.pressed ? 0.005 : 0.03);   // pressed down
    }
    for (const tex of this.trackTex) tex.offset.y = -this.time * 1.5;   // lights run toward the end of the track
    for (const t of this.targets) {
      const hit = t.hitAt >= 0;
      const face = t.mesh.userData.face as THREE.Mesh;
      (face.material as THREE.MeshStandardMaterial).emissiveIntensity = hit ? 0.2 : 0.9 + 0.4 * Math.sin(this.time * 6);
      face.rotation.z = hit ? Math.min(Math.PI / 2, (this.time - t.hitAt) * 6) : 0;   // flips down when hit
    }
    for (const l of this.links) {
      const b = l.def.box;
      l.mesh.visible = b.minY < GONE || (l.def.kind === 'gate' && this.amount(l) < 1);
      if (b.minY < GONE) l.mesh.position.set((b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2, (b.minZ + b.maxZ) / 2);
    }
    for (const c of this.crates) {
      const b = c.def.box;
      if (b.minY < GONE) c.mesh.position.set((b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2, (b.minZ + b.maxZ) / 2);
    }
  }

  dispose(): void {
    this.scene.remove(this.group);
    for (const l of this.links) if (l.body?.world) this.world.removeBody(l.body);
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      const mat = m.material as THREE.Material | undefined;
      if (mat && !Object.values(MATS).includes(mat as never)) mat.dispose();
    });
    for (const t of this.trackTex) t.dispose();
  }
}

function standing(player: Player, b: Box): boolean {
  const p = player.pos, r = PLAYER.radius;
  return player.grounded && Math.abs(p.y - b.maxY) < 0.03 && p.x > b.minX - r && p.x < b.maxX + r && p.z > b.minZ - r && p.z < b.maxZ + r;
}

/** Something moved into the player: push them out sideways (or up if their feet are nearly on top). */
function pushOut(player: Player, b: Box): void {
  const p = player.pos, r = PLAYER.radius;
  if (!(p.x + r > b.minX && p.x - r < b.maxX && p.z + r > b.minZ && p.z - r < b.maxZ && p.y + player.height > b.minY && p.y < b.maxY)) return;
  if (b.maxY - p.y < 0.25) { p.y = b.maxY; if (player.vel.y < 0) player.vel.y = 0; return; }
  const left = p.x + r - b.minX, right = b.maxX - (p.x - r), back = p.z + r - b.minZ, front = b.maxZ - (p.z - r);
  const m = Math.min(left, right, back, front);
  if (m === left) p.x -= left + 0.001;
  else if (m === right) p.x += right + 0.001;
  else if (m === back) p.z -= back + 0.001;
  else p.z += front + 0.001;
}

const MATS = {
  gate: new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.55, roughness: 0.45, map: hazardTexture() }),
  stripe: new THREE.MeshStandardMaterial({ color: 0xffc020, emissive: 0xffa000, emissiveIntensity: 1.1, roughness: 0.5 }),
  bridge: new THREE.MeshStandardMaterial({ color: 0x7a8aa0, emissive: 0x204060, emissiveIntensity: 0.35, metalness: 0.45, roughness: 0.5, map: panelTexture() }),
  crate: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, map: woodTexture() }),
  crateEdge: new THREE.MeshStandardMaterial({ color: 0x5a3a1e, roughness: 0.9 }),
  girder: new THREE.MeshStandardMaterial({ color: 0xd8a020, metalness: 0.6, roughness: 0.45 }),
  cable: new THREE.MeshStandardMaterial({ color: 0x30343c, metalness: 0.8, roughness: 0.4 }),
  post: new THREE.MeshStandardMaterial({ color: 0x4a5266, metalness: 0.6, roughness: 0.5 }),
};

const bullseyes = new Map<number, THREE.CanvasTexture>();
/** A bullseye in `color` and white (red = a normal target; switches have their own colour). */
function bullseye(color = 0xff2a2a): THREE.CanvasTexture {
  const hit = bullseyes.get(color);
  if (hit) return hit;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const x = c.getContext('2d')!;
  const col = '#' + color.toString(16).padStart(6, '0');
  [col, '#ffffff', col, '#ffffff', col].forEach((f, i) => {
    x.fillStyle = f; x.beginPath(); x.arc(64, 64, 62 - i * 12.5, 0, Math.PI * 2); x.fill();
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  bullseyes.set(color, t);
  return t;
}
const bullseyeMaterial = (color = 0xff2a2a): THREE.MeshStandardMaterial =>
  new THREE.MeshStandardMaterial({ map: bullseye(color), emissive: color, emissiveMap: bullseye(color), emissiveIntensity: 1, roughness: 0.5, side: THREE.DoubleSide });
/** A glowing strip in a switch's colour. */
const glowMaterial = (color: number): THREE.MeshStandardMaterial =>
  new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 2.2, roughness: 0.5 });

function targetMesh(d: TargetDef): THREE.Group {
  const g = new THREE.Group();
  const face = new THREE.Mesh(new THREE.CircleGeometry(TARGET_RADIUS, 32), bullseyeMaterial(d.color));
  const holder = new THREE.Group();
  holder.add(face);
  const back = new THREE.Mesh(new THREE.CylinderGeometry(TARGET_RADIUS + 0.06, TARGET_RADIUS + 0.06, 0.08, 32), MATS.post);
  back.rotation.x = Math.PI / 2;
  back.position.z = -0.05;
  holder.add(back);
  holder.position.set(...d.pos);
  holder.lookAt(d.pos[0] + d.facing[0], d.pos[1] + d.facing[1], d.pos[2] + d.facing[2]);
  g.add(holder);
  // a post down from it
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 3, 6), MATS.post);
  post.position.set(d.pos[0], d.pos[1] - TARGET_RADIUS - 1.5, d.pos[2]);
  g.add(post);
  g.userData.face = face;
  const r = TARGET_RADIUS;
  g.userData.box = { minX: d.pos[0] - r, maxX: d.pos[0] + r, minY: d.pos[1] - r, maxY: d.pos[1] + r, minZ: d.pos[2] - r, maxZ: d.pos[2] + r } as Box;
  return g;
}

let chevrons: THREE.CanvasTexture | null = null;
/** Glowing arrows on a dark strip (the lights on a crate track). */
function chevronTexture(): THREE.CanvasTexture {
  if (!chevrons) {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d')!;
    g.fillStyle = '#1a1c22'; g.fillRect(0, 0, 64, 64);
    g.strokeStyle = '#ffb030'; g.lineWidth = 8;
    g.beginPath(); g.moveTo(10, 44); g.lineTo(32, 20); g.lineTo(54, 44); g.stroke();
    chevrons = new THREE.CanvasTexture(c);
    chevrons.wrapS = chevrons.wrapT = THREE.RepeatWrapping;
    chevrons.colorSpace = THREE.SRGBColorSpace;
  }
  return chevrons;
}

/**
 * The track a crate slides along: two steel rails with sleepers, and a strip of lights between
 * them that run toward the end of the track (so you can see where the crate will go).
 * Floor crates: on the floor under the crate. Crane crates: under the girder.
 */
function trackMesh(d: CrateDef): { mesh: THREE.Group; tex: THREE.Texture } {
  const g = new THREE.Group();
  const s = d.size, len = d.len + s;
  const along = Math.abs(d.axis[0]) > 0.5;
  const mid = d.len / 2;
  const cx = d.home[0] + d.axis[0] * mid, cz = d.home[2] + d.axis[2] * mid;
  const y = d.crane ? d.home[1] + s / 2 + 2.2 - 0.16 : d.home[1] - s / 2 + 0.015;   // under the girder / on the floor
  const box = (w: number, h: number, l: number, lat: number, yy: number): THREE.BufferGeometry =>
    new THREE.BoxGeometry(along ? l : w, h, along ? w : l).translate(cx + (along ? 0 : lat), yy, cz + (along ? lat : 0));
  const parts: THREE.BufferGeometry[] = [];
  if (!d.crane) {
    for (const side of [-1, 1]) parts.push(box(0.09, 0.05, len, side * s * 0.36, y + 0.025));          // rails
    for (let k = 0; k <= Math.floor(len / 0.7); k++) {                                             // sleepers
      const a = -len / 2 + k * 0.7;
      parts.push(new THREE.BoxGeometry(along ? 0.12 : s * 0.9, 0.02, along ? s * 0.9 : 0.12)
        .translate(cx + (along ? a * Math.sign(d.axis[0]) : 0), y + 0.01, cz + (along ? 0 : a * Math.sign(d.axis[2]))));
    }
    g.add(new THREE.Mesh(mergeGeometries(parts)!, MATS.post));
    parts.forEach((p) => p.dispose());
  }
  // the light strip: arrows pointing along the axis, scrolling that way
  const tex = chevronTexture().clone();
  tex.needsUpdate = true;
  tex.repeat.set(1, len / (s * 0.4));
  const strip = new THREE.Mesh(new THREE.PlaneGeometry(s * 0.4, len),
    new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(2.2, 1.6, 1.0), transparent: true, opacity: 0.9, depthWrite: false }));
  strip.rotation.x = d.crane ? Math.PI / 2 : -Math.PI / 2;                // face up (floor) / down (under the girder)
  strip.rotation.z = Math.atan2(d.axis[0], d.axis[2]) + Math.PI;          // arrows point along the track
  if (d.crane) strip.rotation.z = -strip.rotation.z;
  strip.position.set(cx, y + (d.crane ? -0.005 : 0.03), cz);
  g.add(strip);
  return { mesh: g, tex };
}

function crateMesh(d: CrateDef): THREE.Group {
  const g = new THREE.Group();
  const s = d.size;
  const body = new THREE.Mesh(new THREE.BoxGeometry(s, s, s), MATS.crate);   // (one set of planks per side)
  body.castShadow = body.receiveShadow = true;
  g.add(body);
  // dark edge frame + a cross brace on each side
  const edges: THREE.BufferGeometry[] = [];              // the 12 edges, merged into one mesh (one draw call)
  for (const [sx, sy, sz] of [[s + 0.02, 0.12, 0.12], [0.12, s + 0.02, 0.12], [0.12, 0.12, s + 0.02]] as V3[]) {
    for (const a of [-1, 1]) for (const b of [-1, 1]) {
      const e = new THREE.BoxGeometry(sx, sy, sz);
      const o = s / 2 - 0.05;
      if (sx > 1) e.translate(0, a * o, b * o);
      else if (sy > 1) e.translate(a * o, 0, b * o);
      else e.translate(a * o, b * o, 0);
      edges.push(e);
    }
  }
  g.add(new THREE.Mesh(mergeGeometries(edges)!, MATS.crateEdge));
  edges.forEach((e) => e.dispose());
  if (d.crane) {
    // a bullseye on the face toward you: "shoot me"
    const face = new THREE.Mesh(new THREE.CircleGeometry(0.42, 28), bullseyeMaterial());
    face.position.set(-d.axis[0] * (s / 2 + 0.02), s / 2 - 0.55, -d.axis[2] * (s / 2 + 0.02));
    face.lookAt(face.position.x * 2, face.position.y, face.position.z * 2);
    g.add(face);
    // girder above the whole track, and a cable up to it
    const len = d.len + s;
    const along = Math.abs(d.axis[0]) > 0.5;
    const gird = new THREE.Mesh(new THREE.BoxGeometry(along ? len + 1 : 0.3, 0.3, along ? 0.3 : len + 1), MATS.girder);
    const mid = d.len / 2;
    gird.position.set(d.home[0] + d.axis[0] * mid, d.home[1] + s / 2 + 2.2, d.home[2] + d.axis[2] * mid);
    gird.castShadow = true;
    g.userData.girder = gird;
    const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 2.2, 5), MATS.cable);
    cable.position.y = s / 2 + 1.1;
    g.add(cable);
  }
  return g;
}
