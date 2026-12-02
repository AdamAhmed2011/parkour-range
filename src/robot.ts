// ============================================================================
// robot.ts — the self-test's robot player: it drives the real player code
// through one section of a level (run, jump, wall run, rocket jump, shoot
// targets, push crates...) and says whether it made it.
//
//   runSegment(...)                    one try at one section (see its options)
//   debugSegment(game, level, seg...)  the same, from the browser console
// Used by selftest.ts.
// ============================================================================

import { mapHazards } from './maprobot';
import * as THREE from 'three';
import { Game } from './game';
import { MoveInput } from './player';
import { PLAYER, SIM } from './config';
import { jumpArc } from './abilities';
import { Segment } from './level';
import { aimPitch } from './bazooka';

const DT = SIM.fixedStep;
/** set from the console to get the whole trace of a failed section */
let DEBUG_TRACE = false;
(window as unknown as Record<string, unknown>).__traceAll = (on: boolean) => { DEBUG_TRACE = on; };

/** Debugging: run one section with the robot (from the browser console: __seg(levelIndex, segIndex, 'hard', seed?, plain?)). */
export function debugSegment(game: Game, li: number, si: number, mode: 'easy' | 'hard', seed = 0, plain: boolean | 'single' = false): string {
  const bot: MoveInput = { forward: 0, right: 0, sprint: false, crouch: false, yaw: 0 };
  game.testMode = true; game.menu.hide();
  game.botInput = bot;
  if (game.difficulty.id !== mode) game.setDifficulty(mode);
  game.loadLevel(li);
  const step = (n = 1): void => { for (let i = 0; i < n; i++) { bot.yaw = game.rig.yaw; game.step(DT); } };
  const seg = game.level.segments[si];
  const r = runSegment(game, seg, bot, step, plain === true, seed > 0, plain === 'single', seed > 0 ? mulberry32(seed) : null);
  game.botInput = null;
  return `${seg.type} ${seg.from.index}->${seg.to.index}: ${r.ok ? 'OK' : 'FAIL'} ${r.detail}`;
}
(window as unknown as Record<string, unknown>).__debugSegment = debugSegment;

/** Drive the player through one section of the course. */
/** Small seeded random numbers (each beginner attempt makes different, repeatable mistakes). */
export function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Drive the player through one section of the course.
 * plain: only run / jump / double jump (to prove a section needs its move)
 * noSteer: never strafe toward walls
 * singleRocket: only one bazooka shot
 * rng: play like a clumsy beginner (random early/late jumps, no air steering, sloppy aim)
 */
export function runSegment(game: Game, s: Segment, bot: MoveInput, step: (n?: number) => void, plain = false, noSteer = false, singleRocket = false, rng: (() => number) | null = null): { ok: boolean; detail: string; wait: number } {
  game.breakables.restoreAll();                          // every attempt starts with the walls standing
  // timing sections: start each attempt at a different point of the cycles (and cracked floors back)
  const timed = !!(s.from.mover || s.to.mover || s.lasers);
  game.level.clockwork.reset(timed ? (rng ? rng() * 8 : (s.from.index * 1.37) % 8) : 0);
  const gadgetTypes = ['pad', 'boost', 'rail', 'updraft'];
  // gusts: a different moment each try (only draw a random number when there are gusts, so other sections' beginner mistakes stay the same)
  game.level.gadgets.reset(rng && s.wind?.gust ? rng() * 8 : (s.from.index * 1.37) % 8);
  game.level.gadgets.enabled = !(plain && gadgetTypes.includes(s.type));    // "can't skip": with the gadget switched off
  game.level.works.reset();
  game.level.works.solveBefore(s.from.index);           // earlier targets hit, earlier crates in place
  game.level.enemies.reset();
  game.level.enemies.solveBefore(s.from.index);         // the enemies of earlier sections are gone
  game.robotCarry?.();                                  // (map levels: walls blasted, switches hit, enemies shot so far)
  game.level.rooms?.reset(0);
  // doors on a timer: a different moment each try
  if (s.gate?.cycle) game.level.works.reset(rng ? rng() * 8 : (s.from.index * 1.37) % 8), game.level.works.solveBefore(s.from.index);
  game.level.works.hideCrates = plain && s.type === 'crateClimb';
  game.level.works.platesOff = plain && (s.type === 'plate' || s.type === 'plateCrate');   // "can't skip": plates do nothing
  const gameExplode = game.bazooka.onExplode;            // keep the game's handler (it breaks walls)
  try {
    return attemptSegment(game, s, bot, step, plain, noSteer, singleRocket, rng, gameExplode);
  } finally {
    game.bazooka.onExplode = gameExplode;
    game.level.gadgets.enabled = true;
    game.level.works.hideCrates = false;
    game.level.works.platesOff = false;
  }
}

function attemptSegment(game: Game, s: Segment, bot: MoveInput, step: (n?: number) => void, plain: boolean, noSteer: boolean, singleRocket: boolean, rng: (() => number) | null, gameExplode: (p: THREE.Vector3) => void): { ok: boolean; detail: string; wait: number } {
  const player = game.player;
  const F = s.from, T = s.to;
  const cw = game.level.clockwork;
  // standing on a blinking block: get on it the moment it switches on
  if (F.mover?.kind === 'blink') {
    const fb = F.mover;
    const away = new THREE.Vector3(F.x, F.top + 80, F.z);          // wait off to the side (not standing on anything)
    for (let n = 0; n < Math.round(10 / DT) && !(cw.isOn(fb, cw.rawTime) && !cw.isOn(fb, cw.rawTime - DT)); n++) { player.teleport(away); step(); }
    cw.restoreFrom(-1);
  }
  const fx = s.fx, fz = s.fz, rx = -fz, rz = fx;
  const alongX = Math.abs(fx) > 0.5;
  const hf = (alongX ? F.maxX - F.minX : F.maxZ - F.minZ) / 2;
  const hr = (alongX ? F.maxZ - F.minZ : F.maxX - F.minX) / 2;
  const along = (): number => (player.pos.x - F.x) * fx + (player.pos.z - F.z) * fz;
  const lateral = (): number => (player.pos.x - F.x) * rx + (player.pos.z - F.z) * rz;
  const yaw = Math.atan2(-fx, -fz);
  const tLat = (T.x - F.x) * rx + (T.z - F.z) * rz;

  // starting spot
  let startAlong = s.startCentre ? 0 : -hf + (s.startBack ?? 0.4), startLat = Math.max(-hr + 0.35, Math.min(hr - 0.35, tLat));
  if (s.type === 'wallRun') startLat = (s.side ?? 1) * (hr - 0.4);
  if (s.type === 'staggered' || s.type === 'zigzag') startLat = (s.side ?? 1) * 0.9;   // line up inside the 2.8 m corridor
  if (s.type === 'beam' || s.type === 'climb') startLat = Math.max(-hr + 0.35, Math.min(hr - 0.35, tLat));
  if (T.mover?.kind === 'move' || F.mover?.kind === 'move') startLat = 0;
  const works = game.level.works, gadgets = game.level.gadgets;
  if (s.type === 'crateClimb' && s.crate) startLat = (s.crate.home[0] - F.x) * rx + (s.crate.home[2] - F.z) * rz;
  if (s.type === 'crane' || s.type === 'gate' || s.type === 'bridge' || s.type === 'updraft' || s.type === 'wind') startLat = 0;
  player.teleport(new THREE.Vector3(F.x + fx * startAlong + rx * startLat, F.top, F.z + fz * startAlong + rz * startLat));
  game.rig.setLook(yaw, 0);
  game.bazooka.cooldownLeft = 0;
  Object.assign(bot, { forward: 0, right: 0, sprint: false, crouch: false });
  const gadgetsWere = gadgets.enabled;
  gadgets.enabled = false;                                // (standing still on a jump pad would launch you)
  step(12);
  gadgets.enabled = gadgetsWere;

  // ---- demolition works: shoot the target / crane crate first (a beginner may need a few shots)
  const r0 = (lo: number, hi: number): number => (rng ? lo + rng() * (hi - lo) : (lo + hi) / 2);
  let shotWait = 0, shots = 0;
  const aimFire = (pt: THREE.Vector3): boolean => {
    const eye = new THREE.Vector3();
    game.rig.eye(player, player.pos, eye);
    const d = pt.clone().sub(eye);
    const keepYaw = game.rig.yaw;
    game.rig.yaw = Math.atan2(-d.x, -d.z) + r0(-0.02, 0.02);
    game.rig.pitch = (aimPitch(Math.hypot(d.x, d.z), d.y) ?? Math.atan2(d.y, Math.hypot(d.x, d.z))) + r0(-0.02, 0.02);   // aim high enough for the arc
    const ok = game.fireNow();
    game.rig.yaw = keepYaw; game.rig.pitch = 0;
    return ok;
  };
  if (!plain) {
    const tgt = s.target && !works.isHit(s.target) ? s.target : null;
    const crane = s.type === 'crane' && s.crate && works.crateAt(s.crate) < s.crate.len - 0.05 ? s.crate : null;
    const done = (): boolean => (tgt ? works.isHit(tgt) : true) && (crane ? works.crateAt(crane) > crane.len - 0.05 || works.crateMoving(crane) : true);
    while ((tgt || crane) && !done() && shots < 4) {
      const pt = tgt ? new THREE.Vector3(...tgt.pos)
        : new THREE.Vector3(crane!.home[0] - crane!.axis[0] * crane!.size / 2, crane!.home[1] + crane!.size / 2 - 0.55, crane!.home[2] - crane!.axis[2] * crane!.size / 2);   // the bullseye
      for (let k = 0; k < Math.round(0.6 / DT) && !game.bazooka.canFire(); k++) { step(); shotWait += DT; }
      if (aimFire(pt)) shots++;
      for (let k = 0; k < Math.round(0.6 / DT) && !done(); k++) { step(); shotWait += DT; }
    }
    if (!done()) return { ok: false, wait: shotWait, detail: `${shots} shot(s) at the ${tgt ? 'target' : 'crane crate'} didn't do it (target ${tgt ? tgt.pos.map((v) => v.toFixed(1)).join(',') : '-'})` };
    // wait for the gate / bridge to finish moving and the crate to stop
    for (let k = 0; k < Math.round(2 / DT); k++) {
      const moving = (s.gate && works.openness(s.gate) < 1) || (T.works?.kind === 'bridge' && works.openness(T.works) < 1) || (crane && works.crateMoving(crane));
      if (!moving) break;
      step(); shotWait += DT;
    }
  }

  // ---- turrets and drones: destroy them first (aiming ahead of a moving drone)
  const foes = !plain ? (s.enemies ?? []) : [];
  for (const e of foes) {
    for (let k = 0; k < 4 && game.level.enemies.isAlive(e); k++) {
      for (let w = 0; w < Math.round(0.6 / DT) && !game.bazooka.canFire(); w++) { step(); shotWait += DT; }
      const eye = new THREE.Vector3(); game.rig.eye(player, player.pos, eye);
      const lead = game.level.enemies.posAt(e).distanceTo(eye) / 70;   // (rockets fly ~70 m/s)
      aimFire(game.level.enemies.posAt(e, game.level.enemies.time + lead));
      shots++;
      for (let w = 0; w < Math.round(0.4 / DT) && game.level.enemies.isAlive(e); w++) { step(); shotWait += DT; }
    }
    if (game.level.enemies.isAlive(e)) return { ok: false, wait: shotWait, detail: `couldn't destroy a ${e.kind} in ${shots} shots` };
  }
  if (foes.length) {                                    // (back to the start spot: the blasts may have shoved you)
    player.teleport(new THREE.Vector3(F.x + fx * startAlong + rx * startLat, F.top, F.z + fz * startAlong + rz * startLat));
    game.rig.setLook(yaw, 0); step(6);
    shotWait = 0;
  }

  // ---- pressure plates
  if (!plain && s.plate) {
    const pl = s.plate, pAlong = (pl.centre[0] - F.x) * fx + (pl.centre[2] - F.z) * fz;
    const what = s.gate ?? (T.works?.kind === 'bridge' ? T.works : null);
    if (pl.crate) {
      // push the crate onto the plate: start behind it, walk it along its track...
      const cr = pl.crate, cLat = (cr.home[0] - F.x) * rx + (cr.home[2] - F.z) * rz;
      const back = (cr.home[0] - F.x) * fx + (cr.home[2] - F.z) * fz - cr.size / 2 - 0.6;
      player.teleport(new THREE.Vector3(F.x + fx * back + rx * cLat, F.top, F.z + fz * back + rz * cLat));
      game.rig.setLook(yaw, 0); step(6);
      for (let k = 0; k < Math.round(8 / DT) && works.crateAt(cr) < cr.len - 0.01; k++) { bot.forward = 1; bot.sprint = false; step(); shotWait += DT; }
      bot.forward = 0;
      if (works.crateAt(cr) < cr.len - 0.01) return { ok: false, wait: shotWait, detail: `couldn't push the crate onto the plate (${works.crateAt(cr).toFixed(1)} of ${cr.len.toFixed(1)} m)` };
      // ...then walk back round it to the start of the route (a shortcut: put back there)
      player.teleport(new THREE.Vector3(F.x + fx * startAlong + rx * startLat, F.top, F.z + fz * startAlong + rz * startLat));
      game.rig.setLook(yaw, 0); step(6);
    } else {
      // walk onto the plate and wait for the door to open, then go (it shuts `hold` s after you step off)
      player.teleport(new THREE.Vector3(F.x + fx * startAlong + rx * ((pl.centre[0] - F.x) * rx + (pl.centre[2] - F.z) * rz), F.top, F.z + fz * startAlong + rz * ((pl.centre[0] - F.x) * rx + (pl.centre[2] - F.z) * rz)));
      game.rig.setLook(yaw, 0); step(4);
      for (let k = 0; k < Math.round(6 / DT); k++) {
        bot.forward = along() < pAlong - 0.15 ? 1 : 0; bot.sprint = false;
        step(); shotWait += DT;
        if (works.isPressed(pl) && (!what || works.openness(what) >= 1)) break;
      }
      bot.forward = 0;
      if (what && works.openness(what) < 1) return { ok: false, wait: shotWait, detail: 'stood on the plate but it never opened' };
    }
    for (let k = 0; k < Math.round(2 / DT) && what && works.openness(what) < 1; k++) { step(); shotWait += DT; }
    shotWait = 0;                                         // (standing on a plate isn't a "waiting room")
  }

  const rocket = !plain && (s.type === 'rocketClimb' || s.type === 'rocketDouble' || s.type === 'rocketGap');
  const walls = !plain && (s.type === 'wallRun' || s.type === 'staggered' || s.type === 'zigzag');
  bot.forward = 1;
  // small targets: walk (a full sprint jump would overshoot), like a player would
  const tDepth = alongX ? T.maxX - T.minX : T.maxZ - T.minZ;
  // a higher floor starting right at the edge (a step, a wall to climb): your body stops 0.3 m short of
  // its face, so jump from there
  const tNearEdge = (T.x - F.x) * fx + (T.z - F.z) * fz - tDepth / 2;
  const faceAhead = T.top > F.top + 0.35 && tNearEdge - hf < 0.1 ? 0.45 : 0;
  const gapToTarget = (T.x - F.x) * fx + (T.z - F.z) * fz - tDepth / 2 - hf;
  const walkReaches = jumpArc(PLAYER.walkSpeed, T.top - F.top).reach > gapToTarget + 0.8;
  bot.sprint = rng ? true : !(s.type === 'run' && tDepth < 3.5 && walkReaches);   // a beginner in Easy: sprint is automatic
  // the beginner's mistakes for this attempt
  const r = (lo: number, hi: number): number => (rng ? lo + rng() * (hi - lo) : (lo + hi) / 2);
  const jumpEdge = rng ? r(0.05, 0.95) : 0.25;          // how far before the edge they jump
  const rocketEdge = rng ? r(0.3, 1.1) : 0.9;
  const djAt = rng ? r(-1.5, 2.5) : 0.5;                 // when they press double jump (vertical speed)
  const aim = rng ? -r(1.2, 1.57) : -1.5;               // how well they aim at their feet
  const fireDelay = rng ? r(0, 0.12) : 0;
  const secondShotAt = rng ? r(-0.5, 1.5) : 0.3;
  const staggerJump = rng ? r(0.6, 2.2) : 1.4;
  const zigTime = rng ? r(0.3, 0.8) : 0.55;
  const slideEarly = rng ? r(2, 4.5) : 3.2;
  const slideJumpFrom = rng ? r(2.0, 3.8) : 2.8;          // how far before the edge they start the slide
  // (mistakes with the newer mechanics come from their own random numbers, so the older sections'
  // beginner tries stay exactly as they were)
  const rng2 = rng ? mulberry32(Math.floor(jumpEdge * 1e9) + 17) : null;
  const r2 = (lo: number, hi: number): number => (rng2 ? lo + rng2() * (hi - lo) : (lo + hi) / 2);
  const railJumpAt = rng ? r2(0.6, 2.2) : 1.0;           // how far before a rail's end they jump off
  const updraftExtra = rng ? r2(0.1, 0.9) : 0.4;         // how far above the platform they rise before moving out
  const windReact = rng ? r2(0.1, 0.35) : 0;             // a beginner notices the drift a moment late
  const crateJumpAt = rng ? r2(0.3, 0.8) : 0.5;          // how far before the crate they jump onto it
  const steerDelay = rng ? r2(0.15, 0.4) : 0, steerOff = rng ? r2(-0.8, 0.8) : 0;   // a beginner steers late and not quite to the middle
  let djForward = 0;
  let railJumped = false, crateStage = s.type === 'crateClimb' && !plain ? 0 : -1, windT = 0, updraftHold = false;
  const wallShotDist = rng ? r(5, 11) : 9;              // how far from a cracked wall they shoot it
  const wallAims = (s.breaks ?? []).map((b) => -hf + b);
  let nextWall = 0;
  let airTime = 0;
  let jumped = false, doubled = false, fired = 0, wallJumps = 0, wallCatches = 0;
  let retries = 0, jumpedAt = 0;
  let wasOnWall = false, steerSide = 0, lockLeft = 0;
  const lastBar = s.bars ? Math.max(...s.bars) : 0;
  const wallEndAlong = hf + (s.wallEnd ?? 0);
  const trace: string[] = [];
  const blasts: string[] = [];
  game.bazooka.onExplode = (pt) => { blasts.push(`blast at y${pt.y.toFixed(2)} (player y${player.pos.y.toFixed(2)}, vy${player.vel.y.toFixed(1)})`); gameExplode(pt); };
  // (stop short of the next section's lasers / crushers on the landing floor, like a player would)
  const nextHaz = game.level.segments.find((x) => x.from === T)?.lasers ?? [];
  const tNear = (T.x - F.x) * fx + (T.z - F.z) * fz - (alongX ? T.maxX - T.minX : T.maxZ - T.minZ) / 2;
  const hazStop = nextHaz.length ? Math.max(tNear + 1.2, Math.min(...nextHaz.map((h) => (h.centre[0] - F.x) * fx + (h.centre[2] - F.z) * fz)) - 3) : Infinity;
  const landAt = (): number => Math.min((T.x - F.x) * fx + (T.z - F.z) * fz, hazStop);
  let tAlong = landAt();

  // ---- timing (clockwork): where will a platform be `dt` real seconds from now?
  const at = (p: typeof F, dt: number): { x: number; z: number; top: number; on: boolean } => {
    const m = p.mover;
    if (m?.kind === 'move') {
      const o = cw.offsetAt(m, cw.time + dt * cw.speed);
      return { x: m.centre[0] + m.dir[0] * o, z: m.centre[2] + m.dir[2] * o, top: m.centre[1] + m.dir[1] * o + m.size[1] / 2, on: true };
    }
    return { x: p.x, z: p.z, top: p.top, on: m?.kind === 'blink' ? cw.isOn(m, cw.rawTime + dt) : true };
  };
  const tHalfD = (alongX ? T.maxX - T.minX : T.maxZ - T.minZ) / 2;
  const tm = T.mover;
  const alongMover = tm?.kind === 'move' && Math.abs(tm.dir[0] * fx + tm.dir[2] * fz) > 0.5;
  const steerBack = rng || alongMover ? -0.1 : 0.6;     // how far past the target you can still steer back onto it
  // jumping off a lift: wait until it's near the top (leave room for a mistimed jump)
  const clearance = F.mover?.kind === 'move' && F.mover.dir[1] !== 0 ? 0.6 : 0.1;
  const tHalfW = (alongX ? T.maxZ - T.minZ : T.maxX - T.minX) / 2;
  const SPR = PLAYER.sprintSpeed, ACC = PLAYER.groundAccel;
  const react = rng ? r(-0.22, 0.22) : 0;               // a beginner goes a bit early or late
  let wantDouble = false;
  /** If I run for the edge now, will I land on the target? */
  /** Seconds to run `d` metres from speed v0 (the player reaches sprint speed in about 0.25 s), and the speed then. */
  const runTime = (d: number, v0: number): [number, number] => {
    const tAcc = Math.max(0, (SPR - v0) / ACC), dAcc = (v0 + SPR) / 2 * tAcc;
    if (d >= dAcc) return [tAcc + (d - dAcc) / SPR, SPR];
    const v = Math.sqrt(v0 * v0 + 2 * ACC * d);
    return [(2 * d) / Math.max(0.5, v0 + v), v];
  };
  /** If I run for the edge now (+ shift seconds), will I land on the target? strict = would I physically land at all */
  const jumpWorks = (shift = 0, strict = false, from?: { a: number; v0: number; lat: number }): boolean => {
    const d = Math.max(0, hf - jumpEdge - (from ? from.a : along()));
    const [tRun, vT] = runTime(d, from ? from.v0 : player.horizontalSpeed());
    const tJ = Math.max(0, tRun + react + shift);
    const Fp = at(F, tJ);
    const myLat = from ? from.lat : lateral();
    // fly the jump step by step against the moving / blinking target
    const fly = (dbl: boolean): boolean => {
      const no = (why: string): boolean => { whyNot.set(why, (whyNot.get(why) ?? 0) + 1); return false; };
      let y = 0, vy = PLAYER.jumpSpeed, x = 0, t = 0, used = !dbl, entered = false;
      while (t < 3) {
        if (!used && vy < djAt) { vy = PLAYER.airJumpSpeed; used = true; }
        const prevY = y;
        vy = Math.max(vy - (vy > 0 ? PLAYER.gravityUp : PLAYER.gravityDown) * DT, -PLAYER.maxFallSpeed);
        y += vy * DT; x += vT * DT; t += DT;
        const Tp = at(T, tJ + t);
        const top = Tp.top - Fp.top;
        const rel = (Tp.x - Fp.x) * fx + (Tp.z - Fp.z) * fz;
        const near = rel - tHalfD, far = rel + tHalfD;
        const lat = (Tp.x - Fp.x) * rx + (Tp.z - Fp.z) * rz - myLat;
        const pa = hf - jumpEdge + x;
        const overT = Math.abs(lat) < tHalfW + (strict ? 0.6 : 0.3) && pa > near - (strict ? 0.5 : 0.3) && pa < far + (strict ? 0.5 : steerBack);
        // reaching its edge: clear it by 10 cm (or you clip the side and fall)
        if (overT && !entered) { entered = true; if (Tp.on && y < top + (strict ? -0.6 : clearance) && !(vy < 0 && prevY >= top - 0.002 && y <= top)) return no('clips the edge'); }
        if (overT && Tp.on && vy < 0 && prevY >= top - 0.002 && y <= top) {
          planNote = `plan: land ${(pa - near).toFixed(1)} m in, ${lat.toFixed(2)} m sideways`;
          if (strict) return true;                          // it's there when you land: that counts
          let on = true;
          for (let u = -0.25; u <= 0.5; u += 0.05) if (!at(T, tJ + t + u).on) on = false;   // land well inside its "on" time
          if (!on) return no('blink window');
          if (pa < near + 0.4) return no('lands too near the edge');
          if (Math.abs(lat) > tHalfW - 0.35) return no(`sideways ${lat.toFixed(1)}`);
          return true;
        }
        // ran into its side (it is above you as you reach it)
        if (overT && Tp.on && y < top - (strict ? 0.6 : 0.05) && y + PLAYER.height > top - 0.5) return no('hits its side');
        if (y < Math.min(0, top) - 4) return no(`misses (at ${pa.toFixed(1)}, target ${near.toFixed(1)}..${far.toFixed(1)})`);
      }
      return no('timeout');
    };
    if (fly(false)) { if (!plain) wantDouble = false; return true; }
    if (!plain && fly(true)) { wantDouble = true; return true; }
    return false;
  };
  // ---- lasers on this platform, in the order you meet them
  const lasers = (s.lasers ?? []).map((L) => ({
    L, along: (L.centre[0] - F.x) * fx + (L.centre[2] - F.z) * fz,
    low: L.dist === 0 && L.centre[1] - F.top < 0.8, side: L.dist > 0 && L.dir[1] === 0, up: L.dist > 0 && L.dir[1] !== 0,
    jumped: false,
  })).sort((a2, b2) => a2.along - b2.along);
  const laserJumpAt = rng ? r(0.9, 1.5) : 1.2;
  /** Will this sweeping laser be out of my way when I get there? */
  const laserClear = (z: typeof lasers[number], shift = 0, strict = false): boolean => {
    const tA = Math.max(0, runTime(Math.max(0, z.along - along()), player.horizontalSpeed())[0] + react + shift);
    for (let u = strict ? 0 : -0.25; u <= (strict ? 0 : 0.3); u += 0.05) {
      const o = cw.offsetAt(z.L, cw.time + (tA + u) * cw.speed);
      if (z.up && z.L.centre[1] + o - z.L.size[1] / 2 - F.top < (z.L.crusher ? 2.0 : 1.15)) return false;   // (a crusher: walk under when it's right up)
      if (z.side) {
        const beamLat = (z.L.centre[0] + z.L.dir[0] * o - F.x) * rx + (z.L.centre[2] + z.L.dir[2] * o - F.z) * rz;
        if (Math.abs(beamLat - lateral()) < (strict ? 0.15 : 0.8)) return false;
      }
    }
    return true;
  };
  // ---- gates: places where you may have to wait for the right moment
  const needsT = (F.mover?.kind === 'move' || (T.mover && T.mover.kind !== 'crumble'));
  const canWait = F.mover?.kind !== 'crumble';
  const gates: { ready: number; test: (shift?: number, strict?: boolean) => boolean; period: number; cleared: boolean }[] = [];
  for (const z of lasers) if (z.side || z.up) gates.push({ ready: z.along - 3, test: (sh = 0, st = false) => laserClear(z, sh, st), period: z.L.period / cw.speed, cleared: plain && z.side });
  const door = s.gate?.cycle ? s.gate : null;
  if (door) {                                            // (plain mode: the gate code goes at a BAD moment instead)
    const c = door.cycle!, dAlong = (door.centre[0] - F.x) * fx + (door.centre[2] - F.z) * fz;
    // open from a little before you reach it until a little after you're through (it takes MOVE_TIME to open)
    const doorOk = (shift = 0): boolean => {
      const t = works.time + Math.max(0, runTime(Math.max(0, dAlong - along()), player.horizontalSpeed())[0] + react + shift);
      for (let u = -0.2; u <= 0.45; u += 0.05) if (!works.doorOpenAt(c, t + u - 0.5)) return false;
      return true;
    };
    gates.push({ ready: dAlong - 3.5, test: doorOk, period: c.period, cleared: false });
  }
  if (needsT && canWait) {
    const m = (T.mover?.kind === 'move' || T.mover?.kind === 'blink') ? T.mover : F.mover;
    const period = m && (m.kind === 'move' || m.kind === 'blink') ? (m.kind === 'move' ? m.period / cw.speed : m.period) : 4;
    gates.push({ ready: Math.max(-hf + 0.4, hf - jumpEdge - 2.5), test: jumpWorks, period, cleared: false });
  }
  let waiting = 0, maxWait = 0, waitedBad = 0, planNote = '';
  const whyNot = new Map<string, number>();

  // a cracked floor before something timed: you can't wait ON it, so wait on the platform
  // before it (here: held off to the side) and step on at the right moment
  if (F.mover?.kind === 'crumble' && needsT) {
    const startAt = new THREE.Vector3(F.x + fx * startAlong + rx * startLat, F.top, F.z + fz * startAlong + rz * startLat);
    const holdAt = startAt.clone().setY(F.top + 80);
    const from = { a: startAlong, v0: 0, lat: startLat };
    const tm2 = T.mover;
    const period = tm2 && (tm2.kind === 'move' || tm2.kind === 'blink') ? (tm2.kind === 'move' ? tm2.period / cw.speed : tm2.period) : 4;
    let held = 0;
    cw.restoreFrom(F.index - 1);                     // (the start of the attempt touched it; you're not on it yet)
    for (;;) {
      const go = plain ? [-0.1, -0.05, 0, 0.05, 0.1].every((sh) => !jumpWorks(sh, true, from)) : jumpWorks(0, false, from);
      if (go) break;
      if (held > period + 0.5) {
        if (plain) return { ok: true, wait: 0, detail: `no bad moment in ${held.toFixed(1)} s: the timing isn't needed here` };
        return { ok: false, wait: held, detail: `never a good moment to step onto the cracked floor (${held.toFixed(1)} s): ${[...whyNot].map(([k, v]) => `${k} x${v}`).slice(0, 4).join(', ')}` };
      }
      player.teleport(holdAt); step(); held += DT;
    }
    if (!plain) maxWait = held;
    player.teleport(startAt); player.grounded = true;
    game.rig.setLook(yaw, 0);
    if (plain) planNote = 'stepped on at a bad moment';
  }
  const hits0 = game.laserHits, pit0 = game.pitFalls, foe0 = game.enemyHits, spike0 = game.spikeHits;
  let crumbleSince = -1;
  const realTop = (q: typeof F): number => q.works?.kind === 'bridge' ? q.works.centre[1] + q.works.size[1] / 2 : q.top;
  const floorY = Math.min(realTop(F), realTop(T), s.rail ? Math.min(s.rail.a[1], s.rail.b[1]) : Infinity);   // (a cracked floor that falls / a hidden bridge has no "top")

  for (let i = 0; i < Math.round(12 / DT); i++) {
    const a = along();
    const edge = hf - a;
    tAlong = T.mover ? (T.x - F.x) * fx + (T.z - F.z) * fz : landAt();

    // wait at a gate for the right moment (plain mode = ignore timing: go at a BAD moment)
    bot.forward = 1;
    const gate = gates.find((x) => !x.cleared);
    if (gate && player.grounded && a > gate.ready - 1.5) {
      // plain mode goes at a really bad moment: bad now, and still bad a little later
      const go = plain ? [-0.05, 0, 0.05].every((sh) => !gate.test(sh, true)) : gate.test();
      if (go) { gate.cleared = true; waiting = 0; if (plain) planNote = `went at a bad moment (${planNote || 'predicted miss'})`; }
      else if (a > gate.ready - 1.2 || waiting > 0) {
        bot.forward = 0;
        waiting += DT;
        if (!plain) maxWait = Math.max(maxWait, waiting);
        if (plain && waiting > gate.period + 0.5) {
          waitedBad = waiting;
          return { ok: true, wait: 0, detail: `no bad moment in ${waitedBad.toFixed(1)} s: the timing isn't needed here` };
        }
      }
    }
    // lasers: jump the low ones, slide under the high ones (plain mode just runs straight through)
    let laserCrouch = false;
    const holding = waiting > 0 && gates.some((x) => !x.cleared);
    if (holding && edge < 1.2) bot.forward = -1;          // too close to the edge: back off a little
    if (!plain) {
      for (const z of lasers) {
        if (z.low && !z.jumped && player.grounded && a > z.along - laserJumpAt && a < z.along) { player.requestJump(); z.jumped = true; }
        if ((!z.low && !z.side && !z.L.crusher) && a > z.along - 2.6 && a < z.along + 0.6) laserCrouch = true;
      }
    }
    if (game.enemyHits > foe0) {
      return { ok: false, wait: maxWait, detail: `hit by an enemy at along ${a.toFixed(1)} m` };
    }
    if (game.spikeHits > spike0) {
      return { ok: false, wait: maxWait, detail: `hit the spikes at along ${a.toFixed(1)} m (y ${player.pos.y.toFixed(2)})${DEBUG_TRACE ? ' trace: ' + trace.join(' | ') : ''}` };
    }
    // (a map level has a floor under everything: dropping down onto it is missing the move)
    if (game.level.map && player.grounded && player.pos.y < Math.min(F.top, T.top) - 0.3) {
      return { ok: false, wait: maxWait, detail: `dropped to the floor below at along ${a.toFixed(1)} m${DEBUG_TRACE ? ' trace: ' + trace.join(' | ') : ''}` };
    }
    if (game.pitFalls > pit0) {
      return { ok: false, wait: maxWait, detail: `fell into the pit at along ${a.toFixed(1)} m (y ${player.pos.y.toFixed(2)})${DEBUG_TRACE ? " trace: " + trace.join(" | ") : ""}` };
    }
    if (game.laserHits > hits0) {
      return { ok: false, wait: maxWait, detail: `hit by a laser at along ${a.toFixed(1)} m (y ${player.pos.y.toFixed(2)}, crouched height ${player.height.toFixed(2)})` };
    }

    // slide under the bars, then stand up
    if (s.bars) {
      const firstBarAlong = -hf + s.bars[0];
      bot.crouch = a > firstBarAlong - slideEarly && a < -hf + lastBar + 0.7;
    } else bot.crouch = false;
    if (laserCrouch) bot.crouch = true;
    // slide jump: slide toward the edge, then jump out of the slide (plain mode: just run)
    if (s.type === 'slideJump' && !plain && !jumped && player.grounded && edge < slideJumpFrom) bot.crouch = true;
    else if (holding) bot.crouch = false;                  // waiting: stand up (a slide would carry you off)

    // cracked walls on this platform: shoot each one from a distance (not in plain mode)
    if (!plain && nextWall < wallAims.length && player.grounded && game.bazooka.canFire()) {
      const dist = wallAims[nextWall] - a;
      if (dist < wallShotDist) {
        game.rig.pitch = Math.atan2(F.top + 2 - (player.pos.y + player.eye), Math.max(dist, 0.5)) + (rng ? r(-0.08, 0.08) : 0);
        if (game.fireNow()) nextWall++;
        game.rig.pitch = 0;
      }
    }

    // ---- crate climb: push the crate to the edge, back off, run, jump on it, jump up
    if (crateStage >= 0 && s.crate) {
      const cr = s.crate, cAlong = (cr.home[0] + cr.axis[0] * works.crateAt(cr) - F.x) * fx + (cr.home[2] + cr.axis[2] * works.crateAt(cr) - F.z) * fz;
      const nearFace = cAlong - cr.size / 2, crateTop = F.top + cr.size;
      bot.sprint = crateStage >= 2;
      if (crateStage === 0) { bot.forward = 1; if (works.crateAt(cr) >= cr.len - 0.01) crateStage = 1; }
      else if (crateStage === 1) { bot.forward = -1; if (a < nearFace - 2.4) crateStage = 2; }
      else if (crateStage === 2) { bot.forward = 1; if (player.grounded && nearFace - a < crateJumpAt + PLAYER.radius) { player.requestJump(); crateStage = 3; } }
      else if (crateStage === 3) { bot.forward = 1; if (player.grounded && Math.abs(player.pos.y - crateTop) < 0.05) { player.requestJump(); crateStage = 4; } }
      else if (crateStage === 4) { bot.forward = 1; if (!doubled && !player.grounded && player.vel.y < djAt) { player.requestJump(); doubled = true; } }
      step();
      if (i % 12 === 0) trace.push(`${(i * DT).toFixed(1)}s c${crateStage} a${a.toFixed(1)} y${player.pos.y.toFixed(2)} crate ${works.crateAt(cr).toFixed(2)}/${cr.len.toFixed(2)}`);
      if (game.race.standingOn(player) === T.index) return { ok: true, wait: maxWait + shotWait, detail: `made it in ${(i * DT).toFixed(2)} s (pushed the crate ${works.crateAt(cr).toFixed(1)} m)` };
      if (player.pos.y < floorY - 5) return { ok: false, wait: maxWait, detail: `fell at stage ${crateStage} trace: ${trace.slice(-10).join(' | ')}` };
      continue;
    }
    // ---- jump pads: launched (that's the jump); double jump at the top; steer onto the platform
    if (s.type === 'pad' && !jumped && player.vel.y > PLAYER.jumpSpeed + 1) jumped = true;
    if (s.type === 'pad' && jumped && !doubled && !player.grounded && player.vel.y < djAt) { player.requestJump(); doubled = true; }
    // ---- rails: jump off near the end; double jump only if a single jump falls short
    if (s.type === 'rail' && player.grinding && !railJumped && s.rail) {
      const rl = s.rail, endAlong = (rl.b[0] - F.x) * fx + (rl.b[2] - F.z) * fz;
      if (endAlong - a < railJumpAt) {
        player.requestJump(); railJumped = true;
        const nearT = tAlong - (alongX ? T.maxX - T.minX : T.maxZ - T.minZ) / 2;
        wantDouble = jumpArc(player.grindSpeed, T.top - player.pos.y).reach < nearT - a + 0.8;
      }
    }
    if (s.type === 'rail' && railJumped && !player.grinding && !doubled && wantDouble && !player.grounded && player.vel.y < 0) {
      const nearT = tAlong - (alongX ? T.maxX - T.minX : T.maxZ - T.minZ) / 2;
      if (player.pos.y - T.top < (rng ? r2(0.4, 1.4) : 0.8) && a < nearT + 0.5) { player.requestJump(); doubled = true; djForward = 3; }
    }
    // ---- wind: steer sideways against the drift (after a moment's reaction)
    if (s.type === 'wind' && jumped && !player.grounded) {
      windT += DT;
      if (windT > windReact) {
        const err = tLat - lateral(), vl = player.vel.x * rx + player.vel.z * rz;
        bot.right = Math.max(-1, Math.min(1, err * 1.5 - vl * 0.45));
      }
    } else if (s.type === 'wind') bot.right = 0;
    // ---- updraft: let go inside the column until high enough, then move out onto the platform
    if (s.type === 'updraft' && jumped && !player.grounded && s.wind) {
      const inside = gadgets.inWind(s.wind, player.pos);
      if (inside && player.pos.y < T.top + updraftExtra) updraftHold = true;
      if (player.pos.y >= T.top + updraftExtra) updraftHold = false;
    }

    // jump at the edge
    // rocket jump = jump while still above the pad, then aim straight down and fire
    if (rocket && !jumped && player.grounded && edge < rocketEdge && game.race.standingOn(player) === F.index) {
      player.requestJump();
      jumped = true;
    }
    // (map levels: a jump that didn't make it, and you're back where you started: like a player, try again)
    if (s.reachAlong && jumped && player.grounded && retries < 3 && airTime === 0 && game.race.standingOn(player) === F.index && i * DT - jumpedAt > 0.35) {
      jumped = false; doubled = false; retries++;
    }
    if (!rocket && !jumped && s.type !== 'stairs' && player.grounded && edge < Math.max(jumpEdge, faceAhead + retries * 0.35) && game.race.standingOn(player) === F.index && !gates.some((x) => !x.cleared)) {
      player.requestJump();
      jumped = true; jumpedAt = i * DT;
      if (walls && !noSteer) steerSide = s.side ?? 1;
    }

    airTime = player.grounded ? 0 : airTime + DT;
    if (rocket && jumped && fired === 0 && !player.grounded && player.vel.y > 0 && airTime >= fireDelay) {
      game.rig.pitch = aim;
      if (game.fireNow()) fired = 1;
      game.rig.pitch = 0;
    }
    // double bazooka jump: at the top, aim down and fire again
    if (s.type === 'rocketDouble' && rocket && !singleRocket && fired === 1 && !player.grounded && player.vel.y <= secondShotAt) {
      game.rig.pitch = aim;
      if (game.fireNow()) fired = 2;
      game.rig.pitch = 0;
    }

    // double jump near the top of a climb
    if ((s.type === 'climb' || s.type === 'slideJump' || s.type === 'boost' || (s.type === 'fan' && !plain) || (F.works?.kind === 'crate' && !plain) || (plain && !gates.length && !needsT) || (wantDouble && s.type !== 'rail')) && s.type !== 'pad' && jumped && !doubled && !player.grounded && !player.grinding && player.vel.y < djAt) {
      player.requestJump();
      doubled = true;
    }

    // wall sections: steer toward the wall until caught
    if (player.wallActive && !wasOnWall) { wallCatches++; steerSide = 0; }
    wasOnWall = player.wallActive;
    lockLeft = Math.max(0, lockLeft - DT);
    bot.right = !player.wallActive && lockLeft <= 0 ? steerSide : 0;

    if (walls && s.type === 'staggered' && player.wallActive && wallJumps === 0 && a > wallEndAlong - staggerJump) {
      player.requestJump(); wallJumps++; steerSide = -1; lockLeft = 0.3;
    }
    const nearExit = a > tAlong - (alongX ? T.maxX - T.minX : T.maxZ - T.minZ) / 2 - 4;
    if (walls && s.type === 'zigzag' && !nearExit && player.wallActive && player.wallTime > zigTime) {
      const onRight = lateral() > 0;
      player.requestJump(); wallJumps++; steerSide = onRight ? -1 : 1; lockLeft = 0.3;
    }

    // in the air: steer to land on the target (like a player would)
    if (!rng && jumped && !player.grounded && !player.wallActive && lockLeft <= 0 && (plain || ((s.type !== 'zigzag' || nearExit) && s.type !== 'staggered' && s.type !== 'wallRun'))) {
      bot.forward = a < tAlong - 0.4 ? 1 : a > tAlong + 0.4 ? -1 : 0;
    }
    const steerNew = ['pad', 'rail', 'boost', 'crane', 'bridge', 'updraft', 'wind', 'fan'].includes(s.type) || !!F.works || !!T.gadget
      || (!!s.reachAlong && (s.type === 'rocketClimb' || s.type === 'climb'));   // (map levels: steer to land on a short ledge, like a player)
    if (steerNew && !plain && jumped && !player.grounded && !player.grinding && airTime > steerDelay) {
      // brake early enough to stop over the target (air braking is slow: v² / 2a)
      const v = player.vel.x * fx + player.vel.z * fz, stop = v > 0 ? (v * v) / (2 * PLAYER.airAccel) : 0;
      const aim = tAlong + steerOff;
      bot.forward = a + stop > aim + 0.3 ? -1 : a < aim - 0.3 ? 1 : 0;
    }
    if (djForward > 0) { bot.forward = 1; djForward--; }     // (a double jump goes where you point)
    if (updraftHold) bot.forward = 0;                       // let the updraft carry you up
    if (player.grinding) bot.forward = 1;

    if (plain) bot.sprint = player.grounded;      // no sprint in the air = can never catch a wall
    if (!plain) mapHazards(game, bot, fx, fz);      // map levels: wait for traps, slide under drones, jump saws
    // indoors the room's wall goes on past the landing floor: once you're over it, let go of the wall
    if (walls && player.wallActive) {
      const tD = (alongX ? T.maxX - T.minX : T.maxZ - T.minZ) / 2;
      if (a > tAlong - tD + 0.8 && a < tAlong + tD - 0.5) bot.sprint = false;
    }
    step();
    if (i % 12 === 0) trace.push(`${(i * DT).toFixed(1)}s a${a.toFixed(1)} l${lateral().toFixed(2)} y${player.pos.y.toFixed(2)} vy${player.vel.y.toFixed(1)}${player.wallActive ? ' W' : ''}${player.grounded ? ' G' : ''}`);

    if (plain && T.mover?.kind === 'crumble') {
      if (crumbleSince < 0 && game.race.standingOn(player) === T.index) crumbleSince = i * DT;
      if (crumbleSince >= 0) {
        bot.forward = 0; bot.right = 0;
        if (i * DT - crumbleSince > cw.crumbleDelay + 1 && game.race.standingOn(player) === T.index) return { ok: true, wait: 0, detail: 'stood on the cracked floor and it held!' };
      }
      if (player.pos.y < floorY - 5) return { ok: false, wait: 0, detail: 'the cracked floor fell away' };
      step();
      continue;
    }
    const passed = s.reachAlong && player.grounded && Math.abs(player.pos.y - T.top) < 0.05 && a >= tNearEdge - 0.1 && Math.abs(lateral() - tLat) < 6;
    if (game.race.standingOn(player) === T.index || passed) {
      return { ok: true, wait: maxWait + shotWait, detail: `made it in ${(i * DT).toFixed(2)} s${shots ? `, ${shots} shot(s) first` : ''}${wallCatches ? `, ${wallCatches} wall catch(es)` : ''}${wallJumps ? `, ${wallJumps} wall jump(s)` : ''}${fired ? `, ${fired} rocket(s)` : ''}${maxWait > 0 ? `, waited ${maxWait.toFixed(2)} s` : ''}${plain && planNote ? ` — ${planNote}, landed ${((player.pos.x - T.x) * rx + (player.pos.z - T.z) * rz).toFixed(2)} m sideways of its centre` : ''}` };
    }
    if (player.pos.y < floorY - 5) {
      return { ok: false, wait: maxWait, detail: `fell off at along ${a.toFixed(1)} m, lateral ${lateral().toFixed(1)} m (catches ${wallCatches}, wall jumps ${wallJumps}, rockets ${fired}) ${blasts.join('; ')}${gates.length ? ` gates ${gates.map((g) => g.cleared).join('/')} jumped ${jumped} on ${game.race.standingOn(player)}` : ''}
        trace: ${trace.slice(-(DEBUG_TRACE ? 400 : 14)).join(' | ')}` };
    }
  }
  return { ok: false, wait: maxWait, detail: `timed out at ${player.pos.x.toFixed(1)}, ${player.pos.y.toFixed(1)}, ${player.pos.z.toFixed(1)}
        trace: ${trace.slice(0, 8).join(' | ')} ... ${trace.slice(-6).join(' | ')}` };
}

