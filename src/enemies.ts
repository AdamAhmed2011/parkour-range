// ============================================================================
// enemies.ts — the things that try to stop you in the indoor levels.
//
//   turret : fixed on a wall. When it can see you (or, in the old levels, when
//            you reach its part of the level) it wakes up and fires slow
//            glowing shots at you.
//   drone  : flies back and forth at head height. Slide under it.
//   saw    : a spinning blade running back and forth along the floor. Jump it.
//   chaser : a spiked ball that rolls after you when it sees you. It can't
//            climb, cross spikes or go through walls. Outrun it, or shoot it.
//   heavy  : a big armoured turret: three-shot bursts, and it takes two rockets.
//   sniper : on a wall. It paints you with a red laser for a moment, then fires
//            one very fast shot: get out of its sight while the laser's on you.
//   mine   : on the floor. Get close and it arms (it beeps faster), then blows:
//            be out of reach by then. A rocket sets it off from a distance.
//
// Getting hit by any of them (or a turret's shot) counts as a fall. A rocket
// destroys any of them. Each enemy belongs to a checkpoint (`owner`): respawn
// at or before it and it's back where it started. Everything runs on the
// level's own clock (step), so it behaves the same every time.
// ============================================================================

import * as THREE from 'three';
import { Box } from './collision';
import { PLAYER } from './config';
import type { Player } from './player';
import type { LevelSystem } from './level';

type V3 = [number, number, number];

export interface EnemyDef {
  kind: 'turret' | 'drone' | 'saw' | 'chaser' | 'heavy' | 'sniper' | 'mine';
  pos: V3;
  owner: number;
  /** drones and saws: travel `dist` m back and forth along `dir`, once every `period` s */
  patrol?: { dir: V3; dist: number; period: number; phase: number };
  /** wake up when it can SEE you (in range, nothing in between), not when you reach its platform */
  sight?: boolean;
  /** turrets: the way it faces (out of its wall) */
  face?: V3;
}

/** Turrets: how often they fire (s), how fast their shots fly (m/s), how far they see, how long they take to wake up. */
export const TURRET = { every: 1.8, shotSpeed: 9, range: 30, wake: 1.0 };
/** Chasers: how fast they roll (m/s: you sprint at 9.5), and how far they see. */
export const CHASER = { speed: 5.2, range: 16, radius: 0.5 };
const DRONE_R = 0.55, SAW_R = 0.55, SHOT_R = 0.22, KILL_R = 2.2;
const RADIUS: Record<EnemyDef['kind'], number> = { turret: 0.6, drone: DRONE_R, saw: SAW_R, chaser: CHASER.radius, heavy: 0.8, sniper: 0.5, mine: 0.4 };
/** Heavy turrets: bursts of this many shots, this far apart (s), this long between bursts. */
export const HEAVY = { burst: 3, gap: 0.14, every: 2.4, hp: 2 };
/** Snipers: how long they hold the laser on you before firing, how fast the shot is, how long until the next. */
export const SNIPER = { aim: 1.1, shotSpeed: 30, every: 1.8 };
/** Mines: how close sets one off, how long it beeps before it blows, and how far the blast reaches. */
export const MINE = { trigger: 2.6, fuse: 0.75, reach: 2.4 };
const SHOOTERS = new Set<EnemyDef['kind']>(['turret', 'heavy', 'sniper']);

interface State {
  def: EnemyDef; alive: boolean; mesh: THREE.Group; eye: THREE.Mesh; spin?: THREE.Object3D;
  cool: number; awake: number; box: Box;
  /** chasers: where it is now (it moves), and whether it's after you */
  at: THREE.Vector3; hunting: boolean;
  /** rockets it can still take; heavy turrets: shots left in this burst; snipers: how long it's been aiming; mines: the fuse (-1 = not lit) */
  hp: number; burst: number; aim: number; fuse: number;
  /** snipers: the laser line */
  laser?: THREE.Mesh;
}
interface Shot { pos: THREE.Vector3; vel: THREE.Vector3; life: number; from: State; mesh: THREE.Mesh }

export class Enemies implements LevelSystem {
  private group = new THREE.Group();
  private states: State[] = [];
  /** turret wall plates (they don't turn with the gun) */
  private wallBits: { def: EnemyDef; objs: THREE.Object3D[] }[] = [];
  private shots: Shot[] = [];
  private spareShots: THREE.Mesh[] = [];
  private t = 0;
  /** how far along the level the player has got (platform index): (old-style) enemies wake when it reaches their owner */
  progress = 0;
  /** seconds left in which nothing attacks (just after you're put back: see calmFrom) */
  calm = 0;
  private calmAt = new THREE.Vector3();
  private calmMax = 0;
  /**
   * You've just been put back at `p`: nothing attacks for `s` seconds, nor while you're still standing
   * there (up to 6 s, to look around), nor for a second after you set off.
   */
  calmFrom(p: THREE.Vector3, s: number): void { this.calm = s; this.calmAt.copy(p); this.calmMax = 6; }
  /** an enemy (or a turret's shot: 'shot', a mine going off: 'mine') hit the player */
  onHit: (by: EnemyDef['kind'] | 'shot') => void = () => {};
  /** an enemy was destroyed (where) */
  onDestroyed: (p: THREE.Vector3) => void = () => {};
  /** a turret fired (for a sound) */
  onFire: () => void = () => {};
  /** a heavy turret took a hit but is still going (where) */
  onDamaged: (p: THREE.Vector3) => void = () => {};
  /** a mine went off (where) */
  onBoom: (p: THREE.Vector3) => void = () => {};
  /** can something at `a` see `b`? (nothing solid in between; set by the level) */
  canSee: (a: THREE.Vector3, b: THREE.Vector3) => boolean = () => true;
  /** chasers: the top of the floor they can roll on at (x, z), or null (a wall, spikes, a drop) */
  floorAt: (x: number, z: number) => number | null = () => null;

  // (shared by every enemy: one copy of each shape and material)
  private static geo: Record<string, THREE.BufferGeometry> | null = null;
  private readonly mats = {
    body: new THREE.MeshStandardMaterial({ color: 0x40444e, metalness: 0.7, roughness: 0.35 }),
    eye: new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 0.25, 0.2) }),
    dark: new THREE.MeshStandardMaterial({ color: 0x20232a, metalness: 0.5, roughness: 0.5 }),
    shot: new THREE.MeshBasicMaterial({ color: new THREE.Color(3.4, 1.2, 0.3) }),
    laser: new THREE.MeshBasicMaterial({ color: new THREE.Color(3.0, 0.15, 0.1), transparent: true, opacity: 0.85, depthWrite: false }),
    blade: new THREE.MeshStandardMaterial({ color: 0xc8ccd4, metalness: 0.9, roughness: 0.25 }),
    glow: new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 0.5, 0.15) }),
    plate: new THREE.MeshStandardMaterial({ color: 0x2a2c32, metalness: 0.6, roughness: 0.5 }),
    stripe: new THREE.MeshStandardMaterial({ color: 0xd8a020, metalness: 0.2, roughness: 0.6 }),
    spike: new THREE.MeshStandardMaterial({ color: 0x8a1c1c, emissive: 0x6a0808, emissiveIntensity: 1.2, metalness: 0.4, roughness: 0.4 }),
  };

  private static shapes(): Record<string, THREE.BufferGeometry> {
    if (!Enemies.geo) {
      Enemies.geo = {
        base: new THREE.CylinderGeometry(0.45, 0.55, 0.35, 16),
        head: new THREE.SphereGeometry(0.42, 16, 12),
        barrel: new THREE.CylinderGeometry(0.08, 0.08, 0.7, 8).rotateX(Math.PI / 2),
        eyeBig: new THREE.SphereGeometry(0.18, 12, 8),
        eyeSmall: new THREE.SphereGeometry(0.14, 12, 8),
        drone: new THREE.SphereGeometry(DRONE_R * 0.75, 14, 10),
        rotor: new THREE.CylinderGeometry(0.28, 0.28, 0.03, 12),
        blade: new THREE.CylinderGeometry(SAW_R, SAW_R, 0.06, 24).rotateX(Math.PI / 2),
        hub: new THREE.CylinderGeometry(0.14, 0.14, 0.14, 10).rotateX(Math.PI / 2),
        tooth: new THREE.ConeGeometry(0.08, 0.2, 4),
        ball: new THREE.IcosahedronGeometry(CHASER.radius * 0.8, 1),
        spike: new THREE.ConeGeometry(0.09, 0.32, 5),
        shot: new THREE.SphereGeometry(SHOT_R, 10, 8),
        heavyBase: new THREE.CylinderGeometry(0.62, 0.75, 0.45, 18),
        heavyHead: new THREE.SphereGeometry(0.56, 18, 12),
        heavyBarrel: new THREE.CylinderGeometry(0.1, 0.1, 0.9, 8).rotateX(Math.PI / 2),
        armour: new THREE.BoxGeometry(0.22, 0.5, 0.7),
        sniperBarrel: new THREE.CylinderGeometry(0.045, 0.06, 1.3, 8).rotateX(Math.PI / 2),
        scope: new THREE.CylinderGeometry(0.07, 0.07, 0.35, 10).rotateX(Math.PI / 2),
        laser: new THREE.CylinderGeometry(0.018, 0.018, 1, 6).translate(0, 0.5, 0).rotateX(Math.PI / 2),
        mine: new THREE.CylinderGeometry(0.38, 0.42, 0.14, 16),
        mineTop: new THREE.SphereGeometry(0.1, 10, 8),
        plate: new THREE.BoxGeometry(1.1, 1.3, 0.12),
        ring: new THREE.TorusGeometry(0.44, 0.045, 8, 24).rotateX(Math.PI / 2),
        core: new THREE.SphereGeometry(CHASER.radius * 0.45, 12, 8),
        light: new THREE.CylinderGeometry(0.16, 0.22, 0.06, 12),
        hubGlow: new THREE.CylinderGeometry(0.07, 0.07, 0.16, 10).rotateX(Math.PI / 2),
      };
    }
    return Enemies.geo;
  }

  constructor(private scene: THREE.Scene, readonly defs: EnemyDef[], private speed = 1) {
    const G = Enemies.shapes();
    for (const d of defs) {
      const mesh = new THREE.Group();
      let eye: THREE.Mesh, spin: THREE.Object3D | undefined;
      if (d.kind === 'turret') {
        // an armoured plate on the wall behind it (with a hazard stripe), the gun turns on top
        if (d.face) {
          const plate = new THREE.Mesh(G.plate, this.mats.plate), stripe = new THREE.Mesh(G.plate, this.mats.stripe);
          plate.position.set(-d.face[0] * 0.3, 0.2, -d.face[2] * 0.3); plate.lookAt(plate.position.x + d.face[0], 0.2, plate.position.z + d.face[2]);
          stripe.scale.set(1.02, 0.12, 1.1); stripe.position.copy(plate.position).setY(-0.4); stripe.quaternion.copy(plate.quaternion);
          this.wallBits.push({ def: d, objs: [plate, stripe] });
        }
        mesh.add(new THREE.Mesh(G.base, this.mats.body));
        const head = new THREE.Mesh(G.head, this.mats.body); head.position.y = 0.35; mesh.add(head);
        const ring = new THREE.Mesh(G.ring, this.mats.glow); ring.position.y = 0.3; mesh.add(ring);
        for (const sx of [-0.12, 0.12]) { const barrel = new THREE.Mesh(G.barrel, this.mats.dark); barrel.position.set(sx, 0.35, 0.45); mesh.add(barrel); }
        eye = new THREE.Mesh(G.eyeBig, this.mats.eye); eye.position.set(0, 0.5, 0.33);
      } else if (d.kind === 'heavy') {
        mesh.add(new THREE.Mesh(G.heavyBase, this.mats.body));
        const head = new THREE.Mesh(G.heavyHead, this.mats.body); head.position.y = 0.45; mesh.add(head);
        for (const sx of [-0.5, 0.5]) { const a = new THREE.Mesh(G.armour, this.mats.plate); a.position.set(sx, 0.45, 0); mesh.add(a); }
        const ring = new THREE.Mesh(G.ring, this.mats.glow); ring.scale.setScalar(1.35); ring.position.y = 0.32; mesh.add(ring);
        for (const sx of [-0.18, 0, 0.18]) { const b = new THREE.Mesh(G.heavyBarrel, this.mats.dark); b.position.set(sx, 0.48, 0.6); mesh.add(b); }
        eye = new THREE.Mesh(G.eyeBig, this.mats.eye); eye.scale.setScalar(1.2); eye.position.set(0, 0.72, 0.42);
      } else if (d.kind === 'sniper') {
        mesh.add(new THREE.Mesh(G.base, this.mats.plate));
        const b = new THREE.Mesh(G.sniperBarrel, this.mats.dark); b.position.set(0, 0.3, 0.55); mesh.add(b);
        const sc = new THREE.Mesh(G.scope, this.mats.body); sc.position.set(0, 0.45, 0.15); mesh.add(sc);
        eye = new THREE.Mesh(G.eyeSmall, this.mats.eye); eye.position.set(0, 0.45, 0.34);
      } else if (d.kind === 'mine') {
        mesh.add(new THREE.Mesh(G.mine, this.mats.body));
        for (let k = 0; k < 8; k++) {
          const a = (k / 8) * Math.PI * 2, sp = new THREE.Mesh(G.tooth, this.mats.spike);
          sp.position.set(Math.cos(a) * 0.4, 0, Math.sin(a) * 0.4); sp.rotation.z = -Math.PI / 2; sp.rotation.y = -a; mesh.add(sp);
        }
        eye = new THREE.Mesh(G.mineTop, this.mats.eye); eye.position.y = 0.1;
      } else if (d.kind === 'drone') {
        mesh.add(new THREE.Mesh(G.drone, this.mats.body));
        spin = new THREE.Group();                            // (the rotors spin)
        for (const [x, z] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
          const rot = new THREE.Mesh(G.rotor, this.mats.dark); rot.position.set(x * 0.5, 0.18, z * 0.5); rot.scale.set(1, 1, 0.25); spin.add(rot);
        }
        mesh.add(spin);
        const under = new THREE.Mesh(G.light, this.mats.glow); under.position.y = -DRONE_R * 0.72; mesh.add(under);   // a red light underneath
        eye = new THREE.Mesh(G.eyeSmall, this.mats.eye); eye.position.set(0, 0, DRONE_R * 0.7);
      } else if (d.kind === 'saw') {
        spin = new THREE.Group();
        spin.add(new THREE.Mesh(G.blade, this.mats.blade), new THREE.Mesh(G.hub, this.mats.dark), new THREE.Mesh(G.hubGlow, this.mats.glow));
        for (let k = 0; k < 10; k++) {
          const a = (k / 10) * Math.PI * 2, tooth = new THREE.Mesh(G.tooth, this.mats.blade);
          tooth.position.set(Math.cos(a) * SAW_R, Math.sin(a) * SAW_R, 0); tooth.rotation.z = a - Math.PI / 2;
          spin.add(tooth);
        }
        mesh.add(spin);
        // (it runs along its track: turn it to face that way)
        if (d.patrol) mesh.rotation.y = Math.atan2(d.patrol.dir[0], d.patrol.dir[2]) + Math.PI / 2;
        eye = new THREE.Mesh(G.eyeSmall, this.mats.eye); eye.scale.setScalar(0.6); eye.position.set(0, 0, 0.08);
      } else {
        spin = new THREE.Group();
        spin.add(new THREE.Mesh(G.ball, this.mats.body));
        const core = new THREE.Mesh(G.core, this.mats.glow); core.scale.setScalar(1.3); spin.add(core);   // a hot core glowing through
        const dirs = new THREE.IcosahedronGeometry(1, 0).getAttribute('position');
        for (let k = 0; k < dirs.count; k += 3) {
          const v = new THREE.Vector3(dirs.getX(k), dirs.getY(k), dirs.getZ(k)).normalize();
          const s = new THREE.Mesh(G.spike, this.mats.spike);
          s.position.copy(v).multiplyScalar(CHASER.radius * 0.8);
          s.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), v);
          spin.add(s);
        }
        mesh.add(spin);
        eye = new THREE.Mesh(G.eyeSmall, this.mats.eye); eye.position.set(0, 0.2, CHASER.radius * 0.75);
      }
      mesh.add(eye);
      mesh.position.set(...d.pos);
      if (SHOOTERS.has(d.kind) && d.face) mesh.rotation.y = Math.atan2(d.face[0], d.face[2]);
      mesh.traverse((o) => { (o as THREE.Mesh).castShadow = true; });
      this.group.add(mesh);
      const bits = this.wallBits.find((b) => b.def === d);
      if (bits) for (const o of bits.objs) { o.position.add(new THREE.Vector3(...d.pos)); this.group.add(o); }
      const st: State = { def: d, alive: true, mesh, eye, spin, cool: 0, awake: 0, box: { minX: 0, maxX: 0, minY: 0, maxY: 0, minZ: 0, maxZ: 0 },
        at: new THREE.Vector3(...d.pos), hunting: false, hp: d.kind === 'heavy' ? HEAVY.hp : 1, burst: 0, aim: 0, fuse: -1 };
      if (d.kind === 'sniper') { st.laser = new THREE.Mesh(G.laser, this.mats.laser); st.laser.visible = false; this.group.add(st.laser); }
      this.states.push(st);
      this.place(st);
    }
    scene.add(this.group);
  }

  /** Where an enemy is (at time t, for the ones that move on a fixed path). */
  posAt(d: EnemyDef, t = this.t): THREE.Vector3 {
    if (d.kind === 'chaser') return this.states.find((s) => s.def === d)!.at.clone();
    const p = new THREE.Vector3(...d.pos);
    if (d.patrol) {
      const o = (d.patrol.dist / 2) * Math.sin(2 * Math.PI * ((t * this.speed) / d.patrol.period + d.patrol.phase));
      p.x += d.patrol.dir[0] * o; p.y += d.patrol.dir[1] * o; p.z += d.patrol.dir[2] * o;
    }
    return p;
  }
  /** Is this enemy still there? */
  isAlive(d: EnemyDef): boolean { return this.states.find((s) => s.def === d)!.alive; }
  /** the level clock (for the self-test robot) */
  get time(): number { return this.t; }

  private place(s: State): void {
    const p = this.posAt(s.def), r = RADIUS[s.def.kind], b = s.box;
    b.minX = p.x - r; b.maxX = p.x + r; b.minY = p.y - r; b.maxY = p.y + r + (SHOOTERS.has(s.def.kind) ? 0.4 : 0); b.minZ = p.z - r; b.maxZ = p.z + r;
  }

  /** A rocket exploded at p: anything close is destroyed. Returns true if something was. */
  blast(p: THREE.Vector3): boolean {
    let any = false;
    for (const s of this.states) {
      if (!s.alive) continue;
      if (this.posAt(s.def).distanceTo(p) < KILL_R) {
        any = true;
        if (--s.hp <= 0) this.kill(s);
        else this.onDamaged(this.posAt(s.def));             // (a heavy turret: one more)
      }
    }
    return any;
  }

  private kill(s: State, quiet = false): void {
    s.alive = false;
    s.mesh.visible = false;
    if (s.laser) s.laser.visible = false;
    for (const b of this.wallBits) if (b.def === s.def) for (const o of b.objs) o.visible = false;
    this.shots = this.shots.filter((x) => { if (x.from === s) { this.dropShot(x); return false; } return true; });   // its shots fizzle out
    if (!quiet) this.onDestroyed(this.posAt(s.def));
  }

  private dropShot(x: Shot): void { x.mesh.visible = false; this.spareShots.push(x.mesh); }

  /** Is the player touching a round enemy of radius r at p? */
  private touching(p: THREE.Vector3, r: number, player: Player): boolean {
    const dx = Math.max(0, Math.abs(p.x - player.pos.x) - PLAYER.radius), dz = Math.max(0, Math.abs(p.z - player.pos.z) - PLAYER.radius);
    const dy = p.y < player.pos.y ? player.pos.y - p.y : p.y > player.pos.y + player.height ? p.y - player.pos.y - player.height : 0;
    return Math.hypot(dx, dy, dz) < r * 0.9;
  }

  private readonly chest = new THREE.Vector3();
  private readonly tmp = new THREE.Vector3();

  step(dt: number, player: Player): void {
    this.t += dt;
    // (just put back: chasers wait, guns hold fire, mines stay quiet, a drone or saw can't get you yet)
    if (this.calmMax > 0) {
      this.calmMax -= dt;
      if (Math.hypot(player.pos.x - this.calmAt.x, player.pos.z - this.calmAt.z) < 1.2) this.calm = Math.max(this.calm, 1);
      else this.calmMax = 0;
    }
    const calm = this.calm > 0;
    this.calm = Math.max(0, this.calm - dt);
    const chest = this.chest.set(player.pos.x, player.pos.y + player.height * 0.55, player.pos.z);
    for (const s of this.states) {
      if (!s.alive) continue;
      const k = s.def.kind;
      if (k === 'chaser' && !calm) this.stepChaser(s, dt, chest);
      this.place(s);
      if (k === 'drone' || k === 'saw' || k === 'chaser') {
        if (!calm && this.touching(this.posAt(s.def), RADIUS[k], player)) this.onHit(k);
        continue;
      }
      if (calm) { s.awake = 0; s.aim = 0; if (s.laser) s.laser.visible = false; continue; }
      if (k === 'mine') { this.stepMine(s, dt, player); continue; }
      // turret: wake up, then fire at you every so often (while you're in range and it can see you)
      const from = this.posAt(s.def).add(this.tmp.set(0, 0.35, 0));
      const inRange = from.distanceTo(chest) < TURRET.range;
      const active = s.def.sight ? inRange && this.canSee(from, chest) : this.progress >= s.def.owner;
      if (!active) { s.awake = Math.max(0, s.awake - dt); s.aim = 0; if (s.laser) s.laser.visible = false; continue; }
      s.awake += dt;
      if (s.awake < TURRET.wake || !inRange) continue;
      s.cool -= dt;
      if (k === 'sniper') {
        // the laser goes on you, then (if it still sees you) the shot
        if (s.cool > 0) { if (s.laser) s.laser.visible = false; continue; }
        s.aim += dt;
        if (s.laser) { s.laser.visible = true; s.laser.position.copy(from); s.laser.lookAt(chest); s.laser.scale.set(1, 1, from.distanceTo(chest)); }
        if (s.aim >= SNIPER.aim / this.speed) { this.fire(s, from, chest, SNIPER.shotSpeed); s.aim = 0; s.cool = SNIPER.every / this.speed; if (s.laser) s.laser.visible = false; }
      } else if (k === 'heavy') {
        if (s.cool <= 0 && s.burst <= 0) s.burst = HEAVY.burst;
        if (s.burst > 0 && s.cool <= 0) {
          this.fire(s, from, chest, TURRET.shotSpeed * 1.1);
          s.burst--;
          s.cool = s.burst > 0 ? HEAVY.gap : HEAVY.every / this.speed;
        }
      } else if (s.cool <= 0) {
        s.cool = TURRET.every / this.speed;
        this.fire(s, from, chest, TURRET.shotSpeed);
      }
    }
    // shots fly straight; touching you = hit; a wall stops them
    for (let i = this.shots.length - 1; i >= 0; i--) {
      const sh = this.shots[i];
      sh.pos.addScaledVector(sh.vel, dt);
      sh.life -= dt;
      const p = player.pos, hitYou = Math.abs(sh.pos.x - p.x) < PLAYER.radius + SHOT_R && Math.abs(sh.pos.z - p.z) < PLAYER.radius + SHOT_R &&
        sh.pos.y > p.y - SHOT_R && sh.pos.y < p.y + player.height + SHOT_R;
      if (hitYou) this.onHit('shot');
      if (this.shots[i] !== sh) continue;                 // (already cleared away)
      const blocked = this.wallAt(sh.pos);
      if (hitYou || sh.life <= 0 || blocked) { this.dropShot(sh); this.shots.splice(i, 1); }
    }
  }

  /** Fire a shot from `from` at `at`. */
  private fire(s: State, from: THREE.Vector3, at: THREE.Vector3, speed: number): void {
    const vel = at.clone().sub(from).normalize().multiplyScalar(speed * this.speed);
    let mesh = this.spareShots.pop();
    if (!mesh) { mesh = new THREE.Mesh(Enemies.shapes().shot, this.mats.shot); this.group.add(mesh); }
    mesh.visible = true;
    mesh.position.copy(from);
    this.shots.push({ pos: from.clone(), vel, life: 4, from: s, mesh });
    this.onFire();
  }

  /** A mine: you come close (and it can see you), it lights its fuse; when the fuse runs out, it blows. */
  private stepMine(s: State, dt: number, player: Player): void {
    const p = this.posAt(s.def), feet = player.pos;
    const d = Math.hypot(feet.x - p.x, feet.z - p.z, (feet.y + 0.5) - p.y);
    if (s.fuse < 0) {
      if (d < MINE.trigger && this.canSee(p.clone().setY(p.y + 0.3), this.tmp.set(feet.x, feet.y + 1, feet.z))) s.fuse = 0;
      return;
    }
    s.fuse += dt;
    if (s.fuse < MINE.fuse) return;
    if (d < MINE.reach) this.onHit('mine');
    this.onBoom(p);
    this.kill(s, true);
  }

  /** (set by the level: is this point inside something solid?) */
  wallAt: (p: THREE.Vector3) => boolean = () => false;

  /** A chaser: if it can see you (close enough), roll toward you over the floor it's on. */
  private stepChaser(s: State, dt: number, chest: THREE.Vector3): void {
    const home = s.def.pos[1], at = s.at;
    const eye = this.tmp.set(at.x, at.y + 0.3, at.z);
    const dist = Math.hypot(chest.x - at.x, chest.z - at.z);
    s.hunting = dist < CHASER.range && this.canSee(eye, chest);
    if (!s.hunting || dist < 0.05) return;
    const v = CHASER.speed * this.speed * dt, dx = ((chest.x - at.x) / dist) * v, dz = ((chest.z - at.z) / dist) * v;
    // (only over floor at its own height, keeping its body clear of walls and edges)
    const ok = (x: number, z: number): boolean => {
      for (const [ox, oz] of [[0, 0], [0.4, 0], [-0.4, 0], [0, 0.4], [0, -0.4]]) {
        const f = this.floorAt(x + ox, z + oz);
        if (f === null || Math.abs(f - (home - CHASER.radius)) > 0.3) return false;
      }
      return true;
    };
    if (ok(at.x + dx, at.z + dz)) { at.x += dx; at.z += dz; }
    else if (ok(at.x + dx, at.z)) at.x += dx;
    else if (ok(at.x, at.z + dz)) at.z += dz;
    if (s.spin) { s.spin.rotation.x += (Math.hypot(dx, dz) / CHASER.radius); s.mesh.rotation.y = Math.atan2(dx, dz); }
  }

  render(): void {
    for (const s of this.states) {
      if (!s.alive) continue;
      const p = this.posAt(s.def), k = s.def.kind;
      s.mesh.position.copy(p);
      if (k === 'drone') s.mesh.position.y += Math.sin(this.t * 3 + p.x) * 0.08;   // a little bob
      if (k === 'saw' && s.spin) s.spin.rotation.z = -this.t * 18;
      if (k === 'drone' && s.spin) s.spin.rotation.y = this.t * 30;
      const awake = k === 'drone' || k === 'saw' || (k === 'chaser' ? s.hunting : k === 'mine' ? s.fuse >= 0 : s.awake >= TURRET.wake);
      s.eye.visible = k === 'mine' ? Math.sin(this.t * (s.fuse >= 0 ? 40 : 3)) > 0 : awake || Math.sin(this.t * 4) > 0;   // (a lit mine blinks fast)
    }
    for (const sh of this.shots) sh.mesh.position.copy(sh.pos);
  }

  /** turn turrets to face a point (the player), every frame */
  face(at: THREE.Vector3): void {
    for (const s of this.states) {
      if (!s.alive || !SHOOTERS.has(s.def.kind) || s.awake <= 0) continue;
      s.mesh.lookAt(at.x, s.mesh.position.y, at.z);
    }
  }

  reset(startTime = 0): void { this.t = startTime; this.restoreFrom(-1); }

  /** Respawn on platform `index`: enemies from there on are back where they started (and asleep). */
  restoreFrom(index: number): void {
    for (const sh of this.shots) this.dropShot(sh);
    this.shots = [];
    for (const s of this.states) {
      // (a chaser always rolls home: one that followed you to the checkpoint would get you straight away)
      if (s.def.kind === 'chaser' && s.alive) { s.at.set(...s.def.pos); s.hunting = false; this.place(s); }
      if (s.def.kind === 'mine') s.fuse = -1;              // (a lit mine goes out: it doesn't go off as you come back)
      if (s.def.owner < index) continue;
      s.alive = true; s.mesh.visible = true; s.awake = 0; s.cool = 0; s.hunting = false;
      s.hp = s.def.kind === 'heavy' ? HEAVY.hp : 1; s.burst = 0; s.aim = 0; s.fuse = -1;
      if (s.laser) s.laser.visible = false;
      for (const b of this.wallBits) if (b.def === s.def) for (const o of b.objs) o.visible = true;
      s.at.set(...s.def.pos);
      if (SHOOTERS.has(s.def.kind)) s.mesh.rotation.set(0, s.def.face ? Math.atan2(s.def.face[0], s.def.face[2]) : 0, 0);
      this.place(s);
    }
  }

  /** Self-test: these enemies have already been dealt with. */
  killQuiet(defs: EnemyDef[]): void { for (const s of this.states) if (s.alive && defs.includes(s.def)) this.kill(s, true); }

  /** Self-test: enemies before platform `index` have been dealt with. */
  solveBefore(index: number): void { for (const s of this.states) if (s.def.owner < index && s.alive) this.kill(s, true); }

  /** Rockets explode on enemies. */
  solidBoxes(out: Box[]): void { for (const s of this.states) if (s.alive) out.push(s.box); }

  dispose(): void {
    this.scene.remove(this.group);
    for (const m of Object.values(this.mats)) m.dispose();
    // (the shapes are shared by every level: kept)
  }
}
