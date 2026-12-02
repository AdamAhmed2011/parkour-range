// ============================================================================
// selftest.ts — automatic tests that PLAY the game.
//
// Open the game with ?selftest at the end of the address
// (http://127.0.0.1:8080/?selftest). A robot drives the real player code:
// it measures jumps, fires the bazooka, and tries every section of the
// course (the robot itself is in robot.ts). Each line says PASS or FAIL.
// ============================================================================

import { playMapLevel } from './maprobot';
import { checkRoute } from './route';
import { mapProblems, TILE } from './tilemap';
import type { MapDef } from './tilemap';
import { Enemies } from './enemies';
import type { Player } from './player';
import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { boxFromCentre } from './collision';
import { Game } from './game';
import { MoveInput } from './player';
import { PLAYER, SIM, BAZOOKA, CAMERA } from './config';
import { jumpArc, jumpHeight, rocketJump } from './abilities';
import { LEVELS, levelLabel } from './levels';
import { buildLevel, LevelDef } from './level';
import { detectPlatform } from './platform';
import { Clockwork, MoverDef, MoveDef, BlinkDef, LaserDef, CrumbleDef } from './clockwork';
import { DIFFICULTIES } from './difficulty';
import { PAD_SPEED, STRIP_SPEED } from './gadgets';
import { runSegment, mulberry32 } from './robot';
import { SONGS } from './music';
import { aimPitch } from './bazooka';
export { debugSegment } from './robot';

interface Result { name: string; pass: boolean; detail: string; }

const DT = SIM.fixedStep;

export function runSelfTest(game: Game): void {
  const out = document.createElement('pre');
  out.id = 'selftest';
  out.textContent = 'Running self-test…';
  document.body.appendChild(out);
  game.testMode = true;
  game.setDifficulty('easy');   // start in Easy (tests never save this)
  game.menu.hide();
  // let the furniture finish loading so it is part of the test
  setTimeout(async () => {
    const results = await run(game);
    const pass = results.filter((r) => r.pass).length;
    const text = results.map((r) => `${r.pass ? 'PASS' : 'FAIL'}  ${r.name.padEnd(34)} ${r.detail}`).join('\n');
    out.textContent = `SELFTEST ${pass}/${results.length} passed\n\n${text}`;
    out.dataset.done = pass === results.length ? 'pass' : 'fail';
    console.log(out.textContent);
  }, 1200);
}

async function run(game: Game): Promise<Result[]> {
  const results: Result[] = [];
  const player = game.player;
  const bot: MoveInput = { forward: 0, right: 0, sprint: false, crouch: false, yaw: 0 };
  game.botInput = bot;

  const step = (n = 1): void => { for (let i = 0; i < n; i++) { bot.yaw = game.rig.yaw; game.step(DT); } };
  const secs = (s: number): number => Math.round(s / DT);
  const resetBot = (): void => { Object.assign(bot, { forward: 0, right: 0, sprint: false, crouch: false }); };
  const check = (name: string, pass: boolean, detail: string): void => {
    results.push({ name, pass, detail });
    console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}`);   // live progress (scripts/selftest.mjs can show it)
  };
  const pct = (a: number, b: number): string => `${a.toFixed(2)} vs expected ${b.toFixed(2)} (${(((a - b) / b) * 100).toFixed(1)}%)`;
  const flat = new THREE.Vector3(60, 0, 60);   // test floor, away from the levels (there's no ground)
  game.extraBoxes.push(boxFromCentre(flat.x, -0.5, flat.z, 60, 1, 60));
  game.w.physics.addBody(new CANNON.Body({ mass: 0, shape: new CANNON.Box(new CANNON.Vec3(30, 0.5, 30)), position: new CANNON.Vec3(flat.x, -0.5, flat.z) }));
  game.rebuildBoxes();

  const settle = (pos: THREE.Vector3, yaw: number): void => {
    resetBot();
    player.teleport(pos);
    game.rig.setLook(yaw, 0);
    game.bazooka.cooldownLeft = 0;
    game.clearFireQueue();
    step(secs(0.3));
  };

  // ?selftest&levels=25-44 : only run the course robot on those levels (0-based), to try changes quickly
  const only = new URLSearchParams(location.search).get('levels');
  const [L0, L1] = only ? only.split('-').map(Number) : [0, 1e9];

  // ------------------------------------------------------------ basics ---
  try {
    if (only) throw new Error('skip');
    for (const mode of ['easy', 'hard'] as const) {
      game.setDifficulty(mode);
      const gapsOk = Object.values(game.level.gaps).every((g) => Number.isFinite(g) && g > 0);
      const built: string[] = [];
      for (let i = 0; i < LEVELS.length; i++) {
        game.loadLevel(i);
        const L = game.level;
        built.push(`${L.def.name} ${L.platforms.length}`);
        if (!L.finish || L.platforms.length < 5) throw new Error(`level ${L.def.id} looks wrong`);
      }
      check(`every level builds (${mode})`, gapsOk && built.length === LEVELS.length, `${LEVELS.length} levels · gaps ${JSON.stringify(game.level.gaps)}`);
    }
    game.setDifficulty('easy');

    // switching levels must not leave old objects behind
    game.loadLevel(0);
    const bodies0 = game.w.physics.bodies.length, children0 = game.w.scene.children.length;
    for (let i = 0; i < LEVELS.length * 2; i++) game.loadLevel(i % LEVELS.length);
    game.loadLevel(0);
    check('switching levels leaves nothing behind', game.w.physics.bodies.length === bodies0 && game.w.scene.children.length === children0,
      `physics bodies ${bodies0} -> ${game.w.physics.bodies.length}, scene objects ${children0} -> ${game.w.scene.children.length}`);

    // jump height
    settle(flat, 0);
    let peak = 0;
    player.requestJump();
    for (let i = 0; i < secs(1.5); i++) { step(); peak = Math.max(peak, player.pos.y); }
    check('jump height', Math.abs(peak - jumpHeight(false)) < 0.08, pct(peak, jumpHeight(false)));

    // double jump
    settle(flat, 0);
    peak = 0;
    player.requestJump();
    let doubled = false;
    for (let i = 0; i < secs(2); i++) {
      step();
      if (!doubled && player.vel.y <= 0) { player.requestJump(); doubled = true; }
      peak = Math.max(peak, player.pos.y);
    }
    check('double jump height', Math.abs(peak - jumpHeight(true)) < 0.12, pct(peak, jumpHeight(true)));

    // acceleration / stopping
    settle(flat, 0);
    bot.forward = 1; bot.sprint = true;
    let t = 0;
    while (player.horizontalSpeed() < PLAYER.sprintSpeed * 0.95 && t < 2) { step(); t += DT; }
    check('reach sprint speed quickly', t < 0.25, `${t.toFixed(3)} s to 95% of ${PLAYER.sprintSpeed} m/s`);
    step(secs(0.3));
    bot.forward = 0;
    t = 0;
    while (player.horizontalSpeed() > 0.3 && t < 2) { step(); t += DT; }
    check('stop quickly (no ice)', t < 0.25, `${t.toFixed(3)} s to stop`);

    // running jump distance
    settle(flat, 0);
    bot.forward = 1; bot.sprint = true;
    step(secs(0.5));
    const z0 = player.pos.z;
    player.requestJump();
    step(2);
    while (!player.grounded) step();
    const dist = Math.abs(player.pos.z - z0);
    const expected = jumpArc(PLAYER.sprintSpeed, 0).reach;
    check('running jump distance', Math.abs(dist - expected) / expected < 0.06, pct(dist, expected));

    // slide
    settle(flat, 0);
    bot.forward = 1; bot.sprint = true;
    step(secs(0.5));
    bot.crouch = true;
    step(2);
    const slideSpeed = player.horizontalSpeed();
    t = 0;
    while (player.sliding && t < 3) { step(); t += DT; }
    check('slide boost + ends', slideSpeed >= PLAYER.slideMinBoostedSpeed - 0.1 && t <= PLAYER.slideMaxTime + 0.05,
      `start ${slideSpeed.toFixed(2)} m/s, lasted ${t.toFixed(2)} s`);
    resetBot();

    // slide-jump keeps the speed
    settle(flat, 0);
    bot.forward = 1; bot.sprint = true;
    step(secs(0.5));
    bot.crouch = true; step(3); bot.crouch = false;
    player.requestJump(); step(3);
    check('slide-jump keeps speed', player.horizontalSpeed() > PLAYER.sprintSpeed + 1,
      `${player.horizontalSpeed().toFixed(2)} m/s in the air after a slide-jump`);
    resetBot();

    // ------------------------------------------------------------ bazooka ---
    // fire while jumping (the reported bug)
    settle(flat, 0);
    player.requestJump();
    step(secs(0.15));
    const airborne = !player.grounded;
    game.rig.pitch = -1.45;
    const vyBefore = player.vel.y;
    const fired = game.fireNow();
    step(secs(0.1));
    check('bazooka fires mid-jump', airborne && fired && player.vel.y > vyBefore + 2,
      `airborne=${airborne} fired=${fired} vy ${vyBefore.toFixed(2)} -> ${player.vel.y.toFixed(2)}`);
    const again = game.fireNow();
    check('bazooka cooldown blocks spam', !again, `second shot right away fired=${again}`);
    step(secs(BAZOOKA.cooldown));
    const later = game.fireNow();
    check('bazooka ready after cooldown', later, `fired=${later}`);
    game.rig.pitch = 0;

    // early click is remembered and fires when ready (input buffering)
    settle(flat, 0);
    game.rig.pitch = -0.2;
    game.fireNow();                            // start a cooldown
    step(secs(BAZOOKA.cooldown - 0.15));
    game.input.simulatePress('fire'); step(1);
    const readyBefore = game.bazooka.cooldownLeft > 0;
    step(secs(0.2));
    check('click during cooldown still fires', readyBefore && game.bazooka.cooldownLeft > BAZOOKA.cooldown - 0.2,
      `cooldown after buffered click ${game.bazooka.cooldownLeft.toFixed(2)} s`);
    game.rig.pitch = 0;

    // mid-air boost: falling high in the air (no ground near), shoot down -> go UP
    settle(flat, 0);
    player.teleport(new THREE.Vector3(flat.x, 25, flat.z));
    player.vel.y = -8;
    game.rig.pitch = -1.5;
    const boosted = game.fireNow();
    const vyAfter = player.vel.y;
    const yAt = player.pos.y;
    let top = yAt;
    for (let i = 0; i < secs(1); i++) { step(); top = Math.max(top, player.pos.y); }
    check('air boost: shoot down while falling', boosted && vyAfter >= BAZOOKA.airKick - 0.5 && top > yAt + (BAZOOKA.airKick ** 2 / (2 * PLAYER.gravityUp)) * 0.8,
      `falling at -8 m/s -> ${vyAfter.toFixed(2)} m/s up, gained ${(top - yAt).toFixed(2)} m of height`);
    game.rig.pitch = 0;

    // the real keyboard path: Space jumps, F fires while in the air
    settle(flat, 0);
    game.botInput = null;                                // use the real input handler
    game.rig.pitch = -1.45;
    dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
    dispatchEvent(new KeyboardEvent('keyup', { code: 'Space' }));
    step(secs(0.15));
    const inAir = !player.grounded;
    const vy0 = player.vel.y;
    dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyF' }));
    step(2);
    dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyF' }));
    const firedByKey = game.bazooka.cooldownLeft > 0;
    step(secs(0.1));
    check('keyboard: Space jumps, F fires mid-air', inAir && firedByKey && player.vel.y > vy0,
      `in air=${inAir} fired=${firedByKey} vy ${vy0.toFixed(2)} -> ${player.vel.y.toFixed(2)}`);
    game.botInput = bot;
    game.rig.pitch = 0;

    // rocket jump height
    settle(flat, 0);
    player.requestJump(); step(1);
    game.rig.pitch = -1.5;
    game.fireNow();
    game.rig.pitch = 0;
    peak = 0;
    for (let i = 0; i < secs(3); i++) { step(); peak = Math.max(peak, player.pos.y); }
    check('aimed rocket jump beats double jump', peak > jumpHeight(true) + 0.5, `peak ${peak.toFixed(2)} m (double jump ${jumpHeight(true).toFixed(2)} m)`);

    // aimed rocket jump from a sprint: jump, look down, fire -> matches what the level is built for
    settle(flat, 0);
    bot.forward = 1; bot.sprint = true;
    step(secs(0.4));
    const zStart = player.pos.z;
    player.requestJump(); step(1);
    game.rig.pitch = -1.5; game.fireNow(); game.rig.pitch = 0;
    peak = 0;
    while (!player.grounded) { step(); peak = Math.max(peak, player.pos.y); }
    const travelled = zStart - player.pos.z;
    const predicted = jumpArc(0, -100, false, rocketJump().up).peak;
    check('aimed rocket jump (sprint, jump, fire down)', Math.abs(peak - predicted) / predicted < 0.12 && travelled > 8,
      `peak ${peak.toFixed(2)} m (level expects ${predicted.toFixed(2)} m), flew ${travelled.toFixed(1)} m forward`);
    resetBot();

    // blasts are weaker while you're in the air
    settle(flat, 0);
    game.rig.pitch = -1.5; game.fireNow(); game.rig.pitch = 0;
    let groundVy = 0;
    for (let i = 0; i < secs(0.15); i++) { step(); groundVy = Math.max(groundVy, player.vel.y); }
    check('bazooka weaker while in the air', BAZOOKA.airBlastScale < 1 && BAZOOKA.airKick < BAZOOKA.playerKnockback,
      `standing blast: ${groundVy.toFixed(1)} m/s up; in the air blasts push ${Math.round(BAZOOKA.airBlastScale * 100)}%, air kick ${BAZOOKA.airKick} m/s`);

    // air boosts are limited per jump
    settle(flat, 0);
    player.teleport(new THREE.Vector3(flat.x, 30, flat.z));
    const boostsOk: boolean[] = [];
    for (let k = 0; k <= BAZOOKA.airBoosts; k++) {
      game.bazooka.cooldownLeft = 0;
      game.input.simulatePress('fire'); step(1);
      boostsOk.push(game.bazooka.cooldownLeft > 0);
    }
    const expectedShots = [...Array(BAZOOKA.airBoosts).fill(true), false].join();
    check(`air shots limited to ${BAZOOKA.airBoosts} (${game.difficulty.name})`, boostsOk.join() === expectedShots, `shots fired: ${boostsOk.join(', ')}`);
    // landing refills them
    while (!player.grounded) step();
    check('landing refills air shots', player.airBoosts === BAZOOKA.airBoosts, `shots after landing ${player.airBoosts}`);

    // double-tap: second press DURING the cooldown must still give the second boost
    settle(flat, 0);
    player.teleport(new THREE.Vector3(flat.x, 30, flat.z));
    game.input.simulatePress('fire'); step(1);
    const afterFirst = player.airBoosts;
    step(secs(0.05));
    game.input.simulatePress('fire');                    // pressed 0.3 s before the gun is ready
    step(secs(BAZOOKA.cooldown + 0.05));
    check('double-tap uses both air shots', afterFirst === BAZOOKA.airBoosts - 1 && player.airBoosts === BAZOOKA.airBoosts - 2,
      `boosts left after 1st tap ${afterFirst}, after 2nd tap ${player.airBoosts}`);

    // easier aiming: shoot the ground 2 m in front while standing -> it lifts you
    settle(flat, 0);
    game.rig.pitch = -0.68;                              // ground ~2 m ahead
    game.fireNow();
    let maxVy = 0;
    for (let i = 0; i < secs(0.2); i++) { step(); maxVy = Math.max(maxVy, player.vel.y); }
    check('aimed shot 2 m ahead lifts you', maxVy > 2, `upward speed ${maxVy.toFixed(1)} m/s`);
    game.rig.pitch = 0;

    // quick turn: X spins exactly 180° within ~0.1 s (real key event)
    settle(flat, 0.3);
    game.botInput = null;
    const yawBefore = game.rig.yaw;
    dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyQ' }));
    dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyQ' }));
    step(secs(CAMERA.quickTurnTime) + 2);
    const turned = game.rig.yaw - yawBefore;
    game.botInput = bot;
    check('quick turn 180° (Q)', Math.abs(turned - Math.PI) < 1e-6 && !game.rig.turning,
      `turned ${(turned * 180 / Math.PI).toFixed(2)}° in ${CAMERA.quickTurnTime} s`);

    // there is no ground: step off into the sky and you keep falling
    settle(flat, 0);
    player.teleport(new THREE.Vector3(200, 5, 200));
    step(secs(1));
    check('no ground: you fall into the sky', player.pos.y < -5 && !player.grounded, `after 1 s: y = ${player.pos.y.toFixed(1)} m`);

    // HARD: falling off the level restarts it
    game.setDifficulty('hard');
    game.loadLevel(1);
    game.testMode = false;
    const spawnAt = player.pos.clone();
    let p3 = game.level.platforms[3];
    player.teleport(new THREE.Vector3(p3.x, p3.top, p3.z)); game.step(DT); game.step(DT);   // stand on platform 3
    player.teleport(new THREE.Vector3(p3.x + 30, game.race.killY + 1, p3.z));
    for (let i = 0; i < secs(0.5); i++) game.step(DT);
    game.testMode = true;
    check('hard: falling restarts the level', player.pos.distanceTo(spawnAt) < 0.05,
      `back at the start: ${player.pos.distanceTo(spawnAt) < 0.05}`);

    // EASY: falling puts you back on the last platform you stood on
    game.setDifficulty('easy');
    game.loadLevel(1);
    game.testMode = false;
    p3 = game.level.platforms[3];
    player.teleport(new THREE.Vector3(p3.x, p3.top, p3.z)); game.step(DT); game.step(DT);
    player.teleport(new THREE.Vector3(p3.x + 30, game.race.killY + 1, p3.z));
    for (let i = 0; i < secs(0.5); i++) game.step(DT);
    game.testMode = true;
    const onP3 = Math.hypot(player.pos.x - p3.x, player.pos.z - p3.z) < 0.05 && Math.abs(player.pos.y - p3.top) < 0.05;
    check('easy: falling puts you back on the last platform', onP3, `back on platform 3: ${onP3}`);

    // two worlds: World 1 = levels 1-15, World 2 (Clockwork) = 16-25
    check('two worlds', levelLabel(0).startsWith('1-1 ') && levelLabel(14).startsWith('1-15 ') && levelLabel(15).startsWith('2-1 ') && LEVELS[10].name !== 'Final Run',
      `${levelLabel(0)} · ${levelLabel(14)} · ${levelLabel(15)} · ${levelLabel(10)}`);

    // HARD: falling after a checkpoint takes you back to the checkpoint (not the start)
    game.setDifficulty('hard');
    game.loadLevel(LEVELS.findIndex((d) => d.id === 'ascent'));
    game.testMode = false;
    const cpP = game.level.platforms.find((x) => x.cp > 0 && !x.finish)!;
    player.teleport(new THREE.Vector3(cpP.x, cpP.top, cpP.z)); game.step(DT); game.step(DT);
    const reached = game.race.lastCheckpoint;
    player.teleport(new THREE.Vector3(cpP.x + 30, game.race.killY + 1, cpP.z));
    for (let i = 0; i < secs(0.5); i++) game.step(DT);
    game.testMode = true;
    const backOnCp = game.race.standingOn(player) === cpP.index;
    check('hard: falling takes you back to the last checkpoint', reached === cpP.index && backOnCp, `checkpoint ${reached}, now on ${game.race.standingOn(player)} (checkpoint platform ${cpP.index})`);

    // EASY (Siege): a fall puts you back BEFORE the unbroken brick wall, not past it
    game.setDifficulty('easy');
    game.loadLevel(LEVELS.findIndex((d) => d.id === 'siege'));
    game.testMode = false;
    const wseg = game.level.segments.find((x) => x.breaks)!, wp = wseg.from;
    const whf = (Math.abs(wseg.fx) > 0.5 ? wp.maxX - wp.minX : wp.maxZ - wp.minZ) / 2;
    player.teleport(new THREE.Vector3(wp.x - wseg.fx * (whf - 0.5), wp.top, wp.z - wseg.fz * (whf - 0.5))); game.step(DT); game.step(DT);
    player.teleport(new THREE.Vector3(wp.x + 30, game.race.killY + 1, wp.z));
    for (let i = 0; i < secs(0.5); i++) game.step(DT);
    game.testMode = true;
    const fromNear = (player.pos.x - wp.x) * wseg.fx + (player.pos.z - wp.z) * wseg.fz + whf;
    check('easy: respawn stays before a brick wall', game.race.standingOn(player) === wp.index && fromNear < wseg.breaks![0] - 0.5,
      `respawned ${fromNear.toFixed(1)} m in, wall at ${wseg.breaks![0].toFixed(1)} m`);

    // the overview camera shows the whole level (and not as a thin line)
    game.loadLevel(LEVELS.findIndex((d) => d.id === 'final'));
    game.setMode('orbit');
    game.w.camera.updateMatrixWorld();
    const bb = game.level.bounds;
    let minX = 9, maxX = -9, inside = true;
    for (const cx of [bb.min.x, bb.max.x]) for (const cy of [bb.min.y, bb.max.y]) for (const cz of [bb.min.z, bb.max.z]) {
      const v = new THREE.Vector3(cx, cy, cz).project(game.w.camera);
      if (Math.abs(v.x) > 1.05 || Math.abs(v.y) > 1.05 || v.z > 1) inside = false;
      minX = Math.min(minX, v.x); maxX = Math.max(maxX, v.x);
    }
    game.setMode('play');
    check('overview camera fits the whole level', inside && maxX - minX > 0.7, `inside ${inside}, spans ${((maxX - minX) * 50).toFixed(0)}% of the screen width`);
    game.loadLevel(0);

    // furniture knocked off its pad comes back
    if (game.furniture.pieces.length) {
      const body = game.furniture.bodies[0];
      const home = body.position.clone();
      body.position.y = -40; body.wakeUp();
      step(2);
      check('furniture that falls off comes back', body.position.distanceTo(home) < 0.01, `chair back at its spot: ${body.position.distanceTo(home) < 0.01}`);
    }

    // controls: rebind jump to K, press K (real key event) -> jumps; then restore
    settle(flat, 0);
    game.botInput = null;
    game.bindings.set('jump', 0, 'KeyK');
    dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyK' }));
    dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyK' }));
    step(secs(0.1));
    const rebindJumped = !player.grounded;
    game.bindings.reset();
    game.botInput = bot;
    check('rebinding a key works', rebindJumped, `jump rebound to K: jumped=${rebindJumped}`);

    const { DEFAULT_BINDINGS } = await import('./bindings');
    const ctrl = Object.entries(DEFAULT_BINDINGS).filter(([, codes]) => codes.some((c) => c.startsWith('Control')));
    check('no default control uses Ctrl (Ctrl+W closes the tab)', ctrl.length === 0, ctrl.length ? JSON.stringify(ctrl) : 'none');

    // the game is frozen while the menu is open (mouse not locked)
    settle(flat, 0);
    game.testMode = false;
    const frozenAt = player.pos.clone();
    bot.forward = 1;
    game.advance(0.5);
    const moved = player.pos.distanceTo(frozenAt);
    game.testMode = true;
    resetBot();
    check('menu open = game frozen', game.paused === false && moved < 1e-9, `moved ${moved.toFixed(4)} m during 0.5 s with the menu open`);

    // tutorial: one sign per kind of obstacle, written with the CURRENT keys
    const signCounts: string[] = [];
    let signsOk = true;
    for (let i = 0; i < LEVELS.length; i++) {
      game.loadLevel(i);
      const kinds = game.level.def.signs   // one per kind that has a platform that stays put to stand beside (+ the welcome sign)
        ? new Set(game.level.segments.filter((x) => !x.from.mover && !x.from.works && x.from.index > 0 && !game.level.def.skipSigns?.includes(x.type))
          .flatMap((x) => [x.type, ...(x.enemies?.length ? ['enemies'] : []), ...(x.uturn ? ['uturn'] : [])])).size + 1 : 1;     // (+ a "Security!" sign)
      signsOk &&= game.tutorial.count === kinds;
      signCounts.push(`${game.level.def.name} ${game.tutorial.count}/${kinds}`);
    }
    game.loadLevel(0);
    check('tutorial: a sign for each obstacle type', signsOk, signCounts.join(', '));
    game.bindings.set('jump', 0, 'KeyK');
    game.menu.refresh();
    const withK = game.tutorial.allText.includes('K to jump');
    game.bindings.reset();
    game.menu.refresh();
    const withSpace = game.tutorial.allText.includes('Space to jump');
    if (!withK || !withSpace) console.log(game.tutorial.allText);
    check('tutorial: signs follow key changes', withK && withSpace, `rebound -> "K to jump": ${withK}; reset -> "Space to jump": ${withSpace}`);

    // stepping onto the platform before the slide bars shows the slide tip on screen
    game.loadLevel(LEVELS.findIndex((d) => d.id === 'slide'));
    const slideSeg = game.level.segments.find((x) => x.type === 'slide')!;
    settle(new THREE.Vector3(slideSeg.from.x, slideSeg.from.top + 0.5, slideSeg.from.z), 0);
    step(secs(0.3));
    const tipText = document.getElementById('tip')!.textContent ?? '';
    check('tutorial: tip pops up at the obstacle', tipText.startsWith('Slide') && tipText.includes(' C '), `tip shown: "${tipText}"`);
    game.loadLevel(0);

    // ------------------------------------------------ devices: Android / iPhone / desktop ---
    const android = detectPlatform('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36', 5, true);
    const iphone = detectPlatform('Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148', 5, true);
    const ipad = detectPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.5 Safari/605.1.15', 5, true);
    const windows = detectPlatform('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36', 0, false);
    check('detects Android / iPhone / iPad / desktop', android.android && android.touch && iphone.ios && iphone.touch && ipad.ios && ipad.touch && !windows.touch && !windows.android,
      `Android ${JSON.stringify(android)} · iPhone touch ${iphone.touch} · iPad ios ${ipad.ios} · Windows touch ${windows.touch}`);

    // ------------------------------------------------ game controller (a pretend one) ---
    game.loadLevel(0);
    settle(flat, 0);
    game.botInput = null;                                // use the real input path
    const pad = { connected: true, id: 'Test controller', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
    const realPads = game.pad.getPads;
    game.pad.getPads = () => [pad as unknown as Gamepad];
    const padFrame = (n: number): void => { for (let i = 0; i < n; i++) { game.pad.update(DT, false); game.step(DT); } };
    const z0pad = player.pos.z;
    pad.axes[1] = -1;                                    // left stick forward
    padFrame(secs(0.5));
    const movedPad = z0pad - player.pos.z;
    pad.buttons[0] = { pressed: true, value: 1 };        // A = jump
    padFrame(2);
    const padJumped = !player.grounded;
    pad.buttons[0] = { pressed: false, value: 0 };
    game.bazooka.cooldownLeft = 0;
    pad.buttons[7] = { pressed: true, value: 1 };        // RT = fire
    padFrame(2);
    const padFired = game.bazooka.cooldownLeft > 0;
    pad.buttons[7] = { pressed: false, value: 0 };
    const yaw0 = game.rig.yaw;
    pad.axes[2] = 1;                                     // right stick right = look right
    padFrame(secs(0.25));
    const padLooked = game.rig.yaw < yaw0 - 0.3;
    pad.axes = [0, 0, 0, 0];
    padFrame(secs(0.5));
    check('controller: move, jump, fire, look', game.input.source === 'gamepad' && movedPad > 2 && padJumped && padFired && padLooked,
      `source ${game.input.source}, moved ${movedPad.toFixed(1)} m, jumped ${padJumped}, fired ${padFired}, turned ${((yaw0 - game.rig.yaw) * 180 / Math.PI).toFixed(0)}°`);
    game.menu.refresh();
    const padSign = game.tutorial.allText;
    check('signs show controller buttons', padSign.includes('Press A to jump'), padSign.split('\n')[0]);
    game.pad.getPads = realPads;
    game.input.releaseVirtual('pad');
    game.input.analog.pad.x = game.input.analog.pad.y = 0;

    // ------------------------------------------------ touch screen (pretend fingers) ---
    settle(flat, 0);
    game.botInput = null;
    game.touch.show(true);
    const finger = (type: string, id: number, x: number, y: number, el: Element = game.touch.root): void => {
      el.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, cancelable: true }));
    };
    const z0t = player.pos.z;
    finger('pointerdown', 11, 120, 500);                  // thumb on the left half...
    finger('pointermove', 11, 120, 380);                  // ...pushed all the way up = run + sprint
    step(secs(0.6));
    const movedTouch = z0t - player.pos.z;
    const sprintTouch = game.input.isHeld('sprint');
    finger('pointerup', 11, 120, 380);
    step(secs(0.3));
    const jumpBtn = document.getElementById('tb-jump')!;
    finger('pointerdown', 12, 1100, 600, jumpBtn);
    step(2);
    const touchJumped = !player.grounded;
    finger('pointerup', 12, 1100, 600, jumpBtn);
    while (!player.grounded) step();
    game.bazooka.cooldownLeft = 0;
    const fireBtn = document.getElementById('tb-fire')!;
    finger('pointerdown', 13, 1000, 560, fireBtn);
    step(2);
    const touchFired = game.bazooka.cooldownLeft > 0;
    finger('pointerup', 13, 1000, 560, fireBtn);
    const yawT = game.rig.yaw;
    finger('pointerdown', 14, 900, 300);                  // drag on the right half = look
    finger('pointermove', 14, 1000, 300);
    finger('pointerup', 14, 1000, 300);
    const touchLooked = game.rig.yaw < yawT - 0.1;
    check('touch: joystick, sprint, JUMP, FIRE, look', game.input.source === 'touch' && movedTouch > 3 && sprintTouch && touchJumped && touchFired && touchLooked,
      `source ${game.input.source}, moved ${movedTouch.toFixed(1)} m, sprint ${sprintTouch}, jumped ${touchJumped}, fired ${touchFired}, looked ${touchLooked}`);
    game.menu.refresh();
    check('signs show touch buttons', game.tutorial.allText.includes('Press JUMP to jump'), game.tutorial.allText.split('\n')[0]);
    game.touch.show(false);
    game.input.setSource('keyboard');
    game.menu.refresh();
    game.botInput = bot;

    // touch / controller play needs no mouse lock: the game runs, and the pause button stops it
    game.testMode = false;
    game.input.virtualPlaying = true;
    const runsWithoutLock = !game.paused;
    game.input.virtualPlaying = false;
    const pausesAgain = game.paused;
    game.testMode = true;
    check('touch/controller play without mouse lock', runsWithoutLock && pausesAgain, `running ${runsWithoutLock}, paused after pause ${pausesAgain}`);

    // ------------------------------------------------ clockwork core (moving things on a timer) ---
    {
      const scene = game.w.scene;
      const V = (x: number, y: number, z: number): [number, number, number] => [x, y, z];
      const hardClock = DIFFICULTIES.hard.clock, easyClock = DIFFICULTIES.easy.clock;
      const slab = (cx: number, top: number, cz: number, sx = 3, sz = 3): { centre: [number, number, number]; size: [number, number, number]; box: ReturnType<typeof boxFromCentre> } =>
        ({ centre: V(cx, top - 0.25, cz), size: V(sx, 0.5, sz), box: boxFromCentre(cx, top - 0.25, cz, sx, 0.5, sz) });
      // run a clockwork alongside the game: its boxes join the collision boxes while it runs
      const withClock = (defs: MoverDef[], clock: typeof hardClock, fn: (cw: Clockwork, tick: () => { laserHit: boolean }) => void): void => {
        const cw = new Clockwork(scene, defs, clock);
        const saved = [...game.extraBoxes];
        for (const d of defs) if (d.kind !== 'laser') game.extraBoxes.push(d.box);
        game.rebuildBoxes();
        try {
          fn(cw, () => { const r = cw.step(DT, player); bot.yaw = game.rig.yaw; game.step(DT); cw.render(); return r; });
        } finally {
          cw.dispose();
          game.extraBoxes.length = 0; game.extraBoxes.push(...saved);
          game.rebuildBoxes();
        }
      };
      const insideBox = (b: { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number }): boolean =>
        player.pos.x > b.minX + 0.05 && player.pos.x < b.maxX - 0.05 && player.pos.z > b.minZ + 0.05 && player.pos.z < b.maxZ - 0.05 &&
        player.pos.y + 0.5 > b.minY && player.pos.y + 0.5 < b.maxY;

      // carried by a platform moving sideways
      settle(flat, 0);
      const side: MoveDef = { kind: 'move', ...slab(60, 2, 50), dir: V(1, 0, 0), dist: 4, period: 4, phase: 0 };
      withClock([side], hardClock, (cw, tick) => {
        player.teleport(new THREE.Vector3(60, 2, 50)); player.grounded = true; resetBot();
        for (let i = 0; i < 6; i++) tick();
        const offsetOnStart = player.pos.x - side.box.minX;
        let ok = true;
        for (let i = 0; i < secs(2); i++) { tick(); if (!player.grounded) ok = false; }
        const drift = (player.pos.x - side.box.minX) - offsetOnStart;
        check('carried by moving platform', Math.abs(drift) < 0.1 && ok, `drift ${drift.toFixed(3)} m, stayed grounded ${ok}, clock ${cw.time.toFixed(2)} s`);
      });

      // a lift up and down
      settle(flat, 0);
      const lift: MoveDef = { kind: 'move', ...slab(60, 2, 50), dir: V(0, 1, 0), dist: 3, period: 3, phase: 0 };
      withClock([lift], hardClock, (_cw, tick) => {
        player.teleport(new THREE.Vector3(60, 2, 50)); player.grounded = true; resetBot();
        let run = 0, ungroundedMax = 0;
        for (let i = 0; i < secs(3.2); i++) { tick(); run = player.grounded ? 0 : run + 1; ungroundedMax = Math.max(ungroundedMax, run); }
        const onIt = Math.abs(player.pos.y - lift.box.maxY) < 0.03;
        check('rides a lift up and down', ungroundedMax <= 2 && onIt, `max ungrounded steps ${ungroundedMax}, still on it ${onIt}`);
      });

      // a block sweeping into the player pushes them, never traps them
      settle(new THREE.Vector3(60, 0, 60), 0);
      const pusher: MoveDef = { kind: 'move', centre: V(62.5, 1, 60), size: V(1, 2, 1), box: boxFromCentre(62.5, 1, 60, 1, 2, 1), dir: V(-1, 0, 0), dist: 5, period: 3, phase: 0.25 };
      withClock([pusher], hardClock, (_cw, tick) => {
        let trapped = 0;
        for (let i = 0; i < secs(3); i++) { tick(); if (insideBox(pusher.box)) trapped++; }
        check('lift pushes, never traps', trapped === 0, `steps inside the block: ${trapped}, player x ${player.pos.x.toFixed(2)}`);
      });

      // crumbling floor: falls crumbleDelay after you first stand on it; reset brings it back
      settle(flat, 0);
      const crumble: CrumbleDef = { kind: 'crumble', ...slab(60, 2, 40) };
      withClock([crumble], hardClock, (cw, tick) => {
        player.teleport(new THREE.Vector3(60, 2, 40)); player.grounded = true; resetBot();
        let goneAt = -1;
        for (let i = 0; i < secs(2); i++) { tick(); if (goneAt < 0 && crumble.box.minY > 1e5) goneAt = (i + 1) * DT; }
        cw.reset();
        const back = Math.abs(crumble.box.maxY - 2) < 1e-9;
        const delay = hardClock.crumbleDelay;
        check('crumbling floor falls then resets', goneAt >= delay - DT && goneAt <= delay + 2 * DT && back, `gone after ${goneAt.toFixed(3)} s (delay ${delay}), back after reset ${back}`);
      });

      // blinking block: on for the right share of the time (Easy stays on longer)
      settle(flat, 0);
      for (const [name, clock] of [['hard', hardClock], ['easy', easyClock]] as const) {
        const blink: BlinkDef = { kind: 'blink', ...slab(80, 2, 80), period: 2.4, on: 0.6, phase: 0 };
        withClock([blink], clock, (_cw, tick) => {
          let on = 0; const n = secs(24);
          for (let i = 0; i < n; i++) { tick(); if (blink.box.minY < 1e5) on++; }
          const share = on / n, want = 0.6 + clock.blinkOnBonus;
          check(`blinking block rhythm (${name})`, Math.abs(share - want) < 0.02, `on ${(share * 100).toFixed(1)}% (want ${(want * 100).toFixed(0)}%)`);
        });
      }

      // lasers: standing in a low one = hit; crouched under a high one = no hit
      settle(new THREE.Vector3(60, 0, 70), 0);
      const low: LaserDef = { kind: 'laser', centre: V(60, 0.45, 70), size: V(4, 0.08, 0.08), dir: V(0, 1, 0), dist: 0, period: 1, phase: 0 };
      let hitStanding = false, hitSliding = false;
      withClock([low], hardClock, (_cw, tick) => { for (let i = 0; i < 4; i++) hitStanding = tick().laserHit || hitStanding; });
      settle(new THREE.Vector3(60, 0, 70), 0);
      bot.crouch = true; step(secs(0.6));
      const high: LaserDef = { kind: 'laser', centre: V(60, 1.25, 70), size: V(4, 0.08, 0.08), dir: V(0, 1, 0), dist: 0, period: 1, phase: 0 };
      withClock([high], hardClock, (_cw, tick) => { for (let i = 0; i < 4; i++) hitSliding = tick().laserHit || hitSliding; });
      resetBot();
      check('laser hits standing, not crouching under', hitStanding && !hitSliding, `standing ${hitStanding}, crouched ${hitSliding} (height ${player.height.toFixed(2)})`);

      // deterministic: same steps = same positions; Easy runs moving things at 0.75x
      settle(flat, 0);
      const snap = (clock: typeof hardClock, steps: number): number[] => {
        const d: MoveDef = { kind: 'move', ...slab(90, 2, 90), dir: V(0.6, 0, 0.8), dist: 3, period: 2.7, phase: 0.1 };
        const b: BlinkDef = { kind: 'blink', ...slab(95, 2, 90), period: 2, on: 0.5, phase: 0.3 };
        const cw = new Clockwork(scene, [d, b], clock);
        for (let i = 0; i < steps; i++) cw.step(DT, player);
        const out = [d.box.minX, d.box.minZ, b.box.minY];
        cw.dispose();
        return out;
      };
      const a1 = snap(hardClock, 600), a2 = snap(hardClock, 600);
      check('clockwork is deterministic', a1.join() === a2.join(), a1.map((v) => v.toFixed(4)).join(', '));
      const e = snap(easyClock, 400), h = snap(hardClock, 300);
      check('easy clock 0.75x', Math.abs(e[0] - h[0]) < 1e-6 && Math.abs(e[1] - h[1]) < 1e-6, `easy ${e[0].toFixed(4)} vs hard at 3/4 time ${h[0].toFixed(4)}`);

      // level-builder parts: a scratch level with one of each, the last part in the expert stretch
      const scratch: LevelDef = {
        id: 'scratch-clockwork', name: 'Scratch', signs: true, intro: () => ['test'],
        build: (L, G) => {
          L.start(0, 20, 0, 5, 6);
          L.moving(G.run, 0, 4, 4, { axis: 'side', dist: 3, period: 3 });
          L.place(G.run, 0, 5, 6);
          L.lift(G.run, 0.5, 4, 4, { dist: 3, period: 3.5 });
          L.place(G.run, 0, 5, 6);
          L.crumble(G.run, 0, 4, 4);
          L.blink(G.run, 0, 4, 4, { period: 2.4, on: 0.6 });
          L.place(G.run, 0, 5, 8);
          L.laser(4, { height: 'low' });
          L.expert();
          L.place(G.run, 0, 5, 6, { finish: true });
        },
      };
      const built = buildLevel(scene, game.w.physics, scratch, game.difficulty);
      const types = built.segments.map((x) => x.type).filter((t) => t !== 'run');
      check('clockwork parts build', types.join() === 'moving,lift,crumble,blink,laser' && built.segments.at(-1)!.expert === true && !built.segments[0].expert,
        `${types.join()} · last expert ${built.segments.at(-1)!.expert}`);
      const live = built.clockwork.defs.filter((d) => d.kind !== 'laser').every((d) => built.boxes.includes((d as MoveDef).box));
      const lasers = built.segments.find((x) => x.type === 'laser')?.lasers?.length ?? 0;
      check('mover boxes are live in level.boxes', live && built.clockwork.defs.length === 5 && lasers === 1, `live ${live}, ${built.clockwork.defs.length} clockwork things, lasers on segment ${lasers}`);
      built.dispose();

      // the game itself: lasers knock you off, restarts reset the clock, Easy respawns on solid ground
      const savedMode = game.difficulty.id, savedLevel = game.levelIndex;
      const savedLevelCount = LEVELS.length;
      LEVELS.push(scratch);
      try {
        const laserSpot = (): THREE.Vector3 => {
          const seg = game.level.segments.find((x) => x.type === 'laser')!;
          const c = seg.lasers![0].centre;
          return new THREE.Vector3(c[0], seg.from.top, c[2]);
        };
        game.setDifficulty('hard');
        game.loadLevel(LEVELS.length - 1);
        resetBot();
        game.testMode = false;                         // falls and laser hits act like in a real game here
        player.teleport(laserSpot()); step(3);
        check('laser hit = fall (Hard restarts)', player.pos.distanceTo(game.spawn) < 0.05, `${player.pos.distanceTo(game.spawn).toFixed(2)} m from the start`);

        game.setDifficulty('easy');
        const P = game.level.platforms;
        const hits0 = game.laserHits;
        const laserSeg = game.level.segments.find((x) => x.type === 'laser')!, laserFrom = laserSeg.from;
        const nearEnd = (laserFrom.maxZ - laserFrom.minZ) / 2 - 0.6;      // (this level runs along z)
        player.teleport(new THREE.Vector3(laserFrom.x - laserSeg.fx * nearEnd, laserFrom.top, laserFrom.z - laserSeg.fz * nearEnd)); step(secs(0.2));
        const lastSafeIdx = game.race.lastSafe;
        player.teleport(laserSpot()); step(3); step(secs(0.3));
        const backOn = game.race.standingOn(player);
        const movedAway = player.pos.distanceTo(laserSpot()) > 0.5;
        check('laser hit = back to last platform (Easy)', lastSafeIdx === laserFrom.index && backOn === lastSafeIdx && movedAway && game.laserHits > hits0, `stood on ${lastSafeIdx}, now on ${backOn}, moved out of the laser ${movedAway}`);

        // stand on a crumbling floor until it goes, then fall: back on the last platform that can't vanish
        const crumbleP = P.find((p) => p.mover?.kind === 'crumble')!;
        const blinkP = P.find((p) => p.mover?.kind === 'blink')!;
        player.teleport(new THREE.Vector3(crumbleP.x, crumbleP.top, crumbleP.z)); player.grounded = true;
        step(secs(game.difficulty.clock.crumbleDelay + 0.1));
        for (let i = 0; i < secs(4) && game.race.standingOn(player) < 0; i++) step();
        const afterCrumble = game.race.standingOn(player);
        const okCrumble = afterCrumble >= 0 && !P[afterCrumble].mover;
        // ...and the cracked floor ahead is back, so you can carry on
        check('Easy respawn brings back cracked floors ahead', game.level.clockwork.solid(crumbleP) && crumbleP.top > -1e5, `cracked floor ${crumbleP.index} solid again: ${game.level.clockwork.solid(crumbleP)}`);
        // same from a blinking block
        while (!game.level.clockwork.solid(blinkP)) step();
        player.teleport(new THREE.Vector3(blinkP.x, blinkP.top, blinkP.z)); player.grounded = true; step(2);
        player.teleport(new THREE.Vector3(blinkP.x, blinkP.top - 30, blinkP.z));
        for (let i = 0; i < secs(4) && game.race.standingOn(player) < 0; i++) step();
        const afterBlink = game.race.standingOn(player);
        const okBlink = afterBlink >= 0 && !P[afterBlink].mover;
        check('Easy respawn skips crumbled/blink platforms', okCrumble && okBlink, `after the cracked floor: platform ${afterCrumble}; after the blink block: platform ${afterBlink}`);

        // restart: clock back to 0 and the cracked floor is back
        game.restartRun();
        const allBack = game.level.clockwork.solid(crumbleP) && crumbleP.top > -1e5;
        check('restart resets clockwork', game.level.clockwork.time === 0 && allBack, `clock ${game.level.clockwork.time}, cracked floor back ${allBack}`);

        // menu open: the clock does not move
        step(secs(0.5));
        game.testMode = false; game.input.virtualPlaying = false;
        const tBefore = game.level.clockwork.time;
        game.advance(0.5);
        const frozen = tBefore === game.level.clockwork.time && game.paused;
        check('clock frozen while paused', frozen, `clock ${tBefore.toFixed(3)} -> ${game.level.clockwork.time.toFixed(3)}`);
        game.testMode = true;                           // (don't remember level switches in this browser)
        // signs stand beside platforms that stay put (not on moving / cracked / blinking ones)
        const signsOnMovers: string[] = [];
        for (let i = 0; i < savedLevelCount; i++) {
          game.loadLevel(i);
          for (const sp of game.tutorial.signPlatforms) if (sp.mover) signsOnMovers.push(`${game.level.def.name} ${sp.index} (${sp.mover.kind})`);
        }
        check('signs only beside platforms that stay put', signsOnMovers.length === 0, signsOnMovers.join(', ') || 'none on moving things');

        // rockets hit moving platforms (they have no physics body)
        game.testMode = true;
        game.loadLevel(LEVELS.findIndex((d) => d.id === 'moving'));
        const mp = game.level.platforms.find((x) => x.mover?.kind === 'move')!;
        const before = game.level.platforms[mp.index - 1];
        const box = (mp.mover as MoveDef).box;
        let boom: THREE.Vector3 | null = null;
        const prevExplode = game.bazooka.onExplode;
        game.bazooka.onExplode = (pt) => { boom = pt.clone(); prevExplode(pt); };
        player.teleport(new THREE.Vector3(before.x, before.top, before.z)); resetBot(); step(2);
        const eye = new THREE.Vector3(player.pos.x, player.pos.y + player.eye, player.pos.z);
        const aimAt = new THREE.Vector3((box.minX + box.maxX) / 2, box.maxY - 0.1, (box.minZ + box.maxZ) / 2);
        game.bazooka.cooldownLeft = 0;
        const to = aimAt.clone().sub(eye), flat = Math.hypot(to.x, to.z);
        const up = aimPitch(flat, to.y) ?? Math.atan2(to.y, flat);              // (rockets fall in an arc)
        game.bazooka.fire(eye, new THREE.Vector3(to.x / flat * Math.cos(up), Math.sin(up), to.z / flat * Math.cos(up)), player, game.furniture.bodies);
        for (let i = 0; i < 60 && !boom; i++) game.bazooka.step(DT, player, game.furniture.bodies);
        game.bazooka.onExplode = prevExplode;
        const hitIt = !!boom && (boom as THREE.Vector3).distanceTo(aimAt) < 1.0;
        check('rockets hit moving platforms', hitIt, boom ? `exploded ${(boom as THREE.Vector3).distanceTo(aimAt).toFixed(2)} m from the platform` : 'no explosion (flew through)');
      } finally {
        game.testMode = true;
        game.loadLevel(savedLevel);
        LEVELS.pop();
        game.setDifficulty(savedMode);
      }
    }

    // landing ring predicts where a jump lands
    settle(flat, 0);
    bot.forward = 1; bot.sprint = true;
    step(secs(0.4));
    player.requestJump(); step(secs(0.2));
    bot.forward = 0;                                     // no steering: the prediction assumes none
    game.render(DT);
    const ring = game.landing.position?.clone() ?? null;
    while (!player.grounded) step();
    const miss = ring ? Math.hypot(ring.x - player.pos.x, ring.z - player.pos.z) : 99;
    check('landing ring is accurate', ring !== null && miss < 0.5, ring ? `ring ${miss.toFixed(2)} m from the real landing spot` : 'no ring shown');
    resetBot();

    // ------------------------------------------------ gadgets & demolition works ---
    {
      const lvl = (id: string): number => LEVELS.findIndex((d) => d.id === id);
      const V = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);
      game.setDifficulty('hard');
      // jump pad: standing on it launches you about PAD_SPEED² / 2g high
      game.loadLevel(lvl('pads'));
      const padP = game.level.platforms.find((q) => q.gadget === 'pad')!;
      player.teleport(V(padP.x, padP.top, padP.z)); player.grounded = true; resetBot();
      let top = padP.top;
      for (let i = 0; i < secs(1.5); i++) { step(); top = Math.max(top, player.pos.y); }
      const want = PAD_SPEED * PAD_SPEED / (2 * PLAYER.gravityUp);
      check('jump pad launches you', Math.abs(top - padP.top - want) < 0.25, `rose ${(top - padP.top).toFixed(2)} m (expected ~${want.toFixed(2)})`);
      // Easy respawn never puts you on a jump pad (it would fling you off)
      game.respawnOnPlatform(padP.index);
      check('respawn skips jump pads', game.race.standingOn(player) !== padP.index && Math.hypot(player.pos.x - padP.x, player.pos.z - padP.z) > 1,
        `respawned at ${player.pos.x.toFixed(1)},${player.pos.z.toFixed(1)} (pad at ${padP.x.toFixed(1)},${padP.z.toFixed(1)})`);
      // speed strip: running onto it fires you up to STRIP_SPEED
      game.loadLevel(lvl('strips'));
      const strip = game.level.segments.find((q) => q.type === 'boost')!;
      const sp = strip.from, shf = (Math.abs(strip.fx) > 0.5 ? sp.maxX - sp.minX : sp.maxZ - sp.minZ) / 2;
      player.teleport(V(sp.x - strip.fx * (shf - 0.5), sp.top, sp.z - strip.fz * (shf - 0.5))); player.grounded = true;
      game.rig.setLook(Math.atan2(-strip.fx, -strip.fz), 0);
      resetBot(); bot.forward = 1; bot.sprint = true;
      let fastest = 0;
      for (let i = 0; i < secs(0.4); i++) { step(); fastest = Math.max(fastest, player.horizontalSpeed()); }
      check('speed strip boosts you', fastest > STRIP_SPEED - 0.3, `top speed ${fastest.toFixed(1)} m/s (strip ${STRIP_SPEED})`);
      // with gadgets off (the self-test's "can't skip" mode) it does nothing
      game.level.gadgets.enabled = false;
      player.teleport(V(sp.x - strip.fx * (shf - 0.5), sp.top, sp.z - strip.fz * (shf - 0.5))); player.grounded = true;
      fastest = 0;
      for (let i = 0; i < secs(0.4); i++) { step(); fastest = Math.max(fastest, player.horizontalSpeed()); }
      game.level.gadgets.enabled = true;
      check('gadgets can be switched off (for tests)', fastest < PLAYER.sprintSpeed + 0.2, `top speed ${fastest.toFixed(1)} m/s`);
      // wind pushes you sideways in the air, an updraft lifts you
      game.loadLevel(lvl('crosswind'));
      const ws = game.level.segments.find((q) => q.type === 'wind' && !q.wind!.gust)!.wind!;
      const mid = V((ws.min[0] + ws.max[0]) / 2, (ws.min[1] + ws.max[1]) / 2, (ws.min[2] + ws.max[2]) / 2);
      player.teleport(mid); resetBot();
      for (let i = 0; i < secs(0.5); i++) step();
      const pushed = (player.vel.x * ws.accel[0] + player.vel.z * ws.accel[2]) / Math.hypot(...ws.accel);
      check('wind pushes you in the air', Math.abs(pushed - Math.hypot(...ws.accel) * 0.5) < 0.6, `sideways ${pushed.toFixed(2)} m/s after 0.5 s (expected ~${(Math.hypot(...ws.accel) * 0.5).toFixed(2)})`);
      game.loadLevel(lvl('updrafts'));
      const ud = game.level.segments.find((q) => q.type === 'updraft')!.wind!;
      player.teleport(V((ud.min[0] + ud.max[0]) / 2, ud.min[1] + 3, (ud.min[2] + ud.max[2]) / 2)); resetBot();
      const y0 = player.pos.y;
      for (let i = 0; i < secs(1); i++) step();
      check('updraft lifts you', player.pos.y - y0 > 4 && player.vel.y > 0, `rose ${(player.pos.y - y0).toFixed(2)} m in 1 s`);
      // target -> gate: hit it and the gate sinks away (rockets pass); restart brings it back
      game.loadLevel(lvl('targets'));
      const gs = game.level.segments.find((q) => q.type === 'gate')!;
      const wk = game.level.works, bodies0 = game.w.physics.bodies.length;
      game.bazooka.explode(V(...gs.target!.pos), player, [], false);
      for (let i = 0; i < secs(0.8); i++) step();
      const open = wk.openness(gs.gate!) === 1 && gs.gate!.box.minY > 1e5 && game.w.physics.bodies.length === bodies0 - 1;
      game.restartRun();
      step();
      const shut = wk.openness(gs.gate!) === 0 && gs.gate!.box.minY < 1e5 && game.w.physics.bodies.length === bodies0;
      check('shooting a target opens its gate', open && shut, `opened ${open}, shut again after restart ${shut}`);
      // a rocket at a crane crate sends it out to the end of its track
      game.loadLevel(lvl('blastpush'));
      const cs = game.level.segments.find((q) => q.type === 'crane')!, cr = cs.crate!;
      const face = V(cr.home[0] - cr.axis[0] * (cr.size / 2 + 0.1), cr.home[1] + cr.size / 2 - 0.2, cr.home[2] - cr.axis[2] * (cr.size / 2 + 0.1));
      game.bazooka.explode(face, player, [], false);
      for (let i = 0; i < secs(2); i++) step();
      check('a blast slides a crane crate out', Math.abs(game.level.works.crateAt(cr) - cr.len) < 0.01 && Math.abs(cs.to.x - (cr.home[0] + cr.axis[0] * cr.len)) < 0.01,
        `crate at ${game.level.works.crateAt(cr).toFixed(2)} of ${cr.len.toFixed(2)} m, its platform follows`);
      game.setDifficulty('easy');
    }

    // rocket jumps only work from a platform before an orange edge (the bazooka can't skip sections)
    {
      game.setDifficulty('hard');
      game.loadLevel(LEVELS.findIndex((d) => d.id === 'pads'));
      const p1 = game.level.platforms[1];
      const peakFrom = (): number => {
        player.teleport(new THREE.Vector3(p1.x, p1.top, p1.z)); player.grounded = true; resetBot();
        step(3);
        game.bazooka.cooldownLeft = 0;
        player.requestJump(); step(4);
        game.rig.pitch = -1.55; game.fireNow(); game.rig.pitch = 0;
        let top = player.pos.y;
        for (let i = 0; i < secs(1.5); i++) { step(); top = Math.max(top, player.pos.y); }
        return top - p1.top;
      };
      const plainPeak = peakFrom();
      check('no rocket jumps off the orange sections', plainPeak < jumpHeight(false) + 0.15 && !game.rocketOk,
        `peak ${plainPeak.toFixed(2)} m (a plain jump is ${jumpHeight(false).toFixed(2)} m)`);
      game.loadLevel(LEVELS.findIndex((d) => d.id === 'bazooka'));
      const rs = game.level.segments.find((q) => q.type === 'rocketClimb')!;
      player.teleport(new THREE.Vector3(rs.from.x, rs.from.top, rs.from.z)); player.grounded = true; step(3);
      check('rocket jumps work before an orange edge', game.rocketOk, `standing on platform ${rs.from.index}: allowed ${game.rocketOk}`);
      game.setDifficulty('easy');
    }

    // contradicting switches: red raises red and lowers blue; blue does the opposite
    {
      game.loadLevel(LEVELS.findIndex((d) => d.id === 'bridges'));
      const sw = game.level.segments.filter((x) => x.type === 'switch');
      const wk = game.level.works, V = (q: number[]): THREE.Vector3 => new THREE.Vector3(q[0], q[1], q[2]);
      const redT = sw[0].target!, blueT = sw[1].target!, redB = redT.links[0], blueB = blueT.links[0];
      const shoot = (t: typeof redT): void => { game.bazooka.explode(V(t.pos), player, [], false); for (let i = 0; i < secs(0.8); i++) step(); };
      shoot(redT);
      const a1 = wk.openness(redB) === 1 && wk.openness(blueB) === 0;
      shoot(blueT);
      const a2 = wk.openness(redB) === 0 && wk.openness(blueB) === 1 && wk.isHit(blueT) && !wk.isHit(redT);
      shoot(redT);
      const a3 = wk.openness(redB) === 1 && wk.openness(blueB) === 0;
      check('contradicting switches', sw.length === 2 && a1 && a2 && a3, `red first ${a1}, then blue swaps them ${a2}, red again swaps back ${a3}`);
    }

    // map levels (World 5): every one can be finished (route checker), has no problems, and its checkpoints are big
    {
      const bad: string[] = [];
      LEVELS.forEach((d) => {
        if (!d.map) return;
        const p = mapProblems(d.map), r = checkRoute(d.map);
        if (p.length || !r.ok) bad.push(`${d.name}: ${p.join('; ') || r.message}`);
      });
      const li = LEVELS.findIndex((d) => !!d.map);
      game.setDifficulty('hard'); game.loadLevel(li);
      const cp = game.level.platforms.find((p) => p.cp > 0)!, size = Math.min(cp.maxX - cp.minX, cp.maxZ - cp.minZ);
      check('map levels: all finishable', bad.length === 0 && size >= 2 * TILE - 0.01,
        `${bad.join(' | ') || `all ${LEVELS.filter((d) => d.map).length} pass the route checker`}; checkpoint ${size.toFixed(1)} m across`);
      // spikes: standing on them is a death (and puts you back), standing at their edge to jump isn't
      const g = game.level.map!.grid, sp = g.find('^')[0], top = g.top(g.at(sp[0], sp[1])!);
      const hits0 = game.spikeHits;
      player.teleport(new THREE.Vector3((sp[0] + 0.5) * TILE, top, (sp[1] + 0.5) * TILE)); step(3);
      const onSpikes = game.spikeHits > hits0;
      const edge = game.spikeHits;
      player.teleport(new THREE.Vector3(sp[0] * TILE + 0.15, top, (sp[1] + 0.5) * TILE)); step(3);
      check('map levels: spikes', onSpikes && game.spikeHits === edge, `on them: hit ${onSpikes}; at their very edge: hit ${game.spikeHits > edge}`);
    }

    // the new enemies: a heavy turret takes two rockets, a mine blows after its fuse, a sniper aims before it fires
    {
      const scene = game.w.scene;
      const E = new Enemies(scene, [
        { kind: 'heavy', pos: [0, 2, -10], owner: 0, sight: true, face: [0, 0, 1] },
        { kind: 'mine', pos: [5, 0.08, 0], owner: 0, sight: true },
        { kind: 'sniper', pos: [-8, 2, 0], owner: 0, sight: true, face: [1, 0, 0] },
      ]);
      const [hv, mine] = E.defs;
      E.blast(new THREE.Vector3(0, 2, -10));
      const heavyLasts = E.isAlive(hv);
      E.blast(new THREE.Vector3(0, 2, -10));
      const heavyDown = !E.isAlive(hv);
      let hits: string[] = [];
      E.onHit = (by) => hits.push(by);
      const fake = { pos: new THREE.Vector3(5, 0, 1.2), height: 1.78 } as unknown as Player;
      for (let i = 0; i < 120 * 0.5; i++) E.step(1 / 120, fake);
      const mineWaiting = E.isAlive(mine) && hits.length === 0;
      for (let i = 0; i < 120 * 0.5; i++) E.step(1 / 120, fake);
      const mineBlew = !E.isAlive(mine) && hits.includes('mine');
      hits = [];
      const far = { pos: new THREE.Vector3(10, 0, 0), height: 1.78 } as unknown as Player;
      let firstShot = -1;
      E.onFire = () => { if (firstShot < 0) firstShot = E.time; };
      const t0 = E.time;
      for (let i = 0; i < 120 * 4 && firstShot < 0; i++) E.step(1 / 120, far);
      const aimed = firstShot - t0;
      E.dispose();
      check('enemies: heavy turret, mine, sniper', heavyLasts && heavyDown && mineWaiting && mineBlew && aimed > 1.5,
        `heavy survives 1 rocket ${heavyLasts}, not 2 ${heavyDown}; mine waits ${mineWaiting} then blows ${mineBlew}; sniper fires after ${aimed.toFixed(2)} s (wake + aim)`);
    }

    // the level editor: a level saved and loaded comes back the same, and plays
    {
      const ed = game.editor as unknown as { load(m: MapDef, n: string): void; map(): MapDef };
      const src = LEVELS.find((d) => d.map)!.map!;
      ed.load(src, 'roundtrip');
      const back = ed.map();
      const same = back.tiles.join('') === src.tiles.join('') && back.heights!.join('') === src.heights!.join('') && (back.signs ?? []).length === (src.signs ?? []).length;
      game.playCustom('self-test level', back);
      const plays = game.levelIndex === -1 && !!game.level.map && game.label().includes('self-test level');
      game.menu.hide();
      game.loadLevel(0);
      check('level editor: save, load, play', same && plays, `the same after saving and loading ${same}; plays ${plays}`);
    }

    // rockets fly in an arc: aimPitch hits a spot 30 m away
    {
      settle(flat.clone().add(new THREE.Vector3(-20, 0, 0)), 0);
      const eye = new THREE.Vector3(); game.rig.eye(player, player.pos, eye);
      const spot = new THREE.Vector3(eye.x, 0, eye.z - 30);
      const pitch = aimPitch(30, -eye.y)!;
      let boom: THREE.Vector3 | null = null;
      const prev = game.bazooka.onExplode;
      game.bazooka.onExplode = (pt) => { boom = pt.clone(); };
      game.bazooka.cooldownLeft = 0;
      game.bazooka.fire(eye, new THREE.Vector3(0, Math.sin(pitch), -Math.cos(pitch)), player, []);
      for (let i = 0; i < secs(2) && !boom; i++) game.bazooka.step(DT, player, []);
      game.bazooka.onExplode = prev;
      const straightMiss = 30 * Math.tan(Math.atan2(eye.y, 30)) ;   // (just for the report)
      check('rockets fall in an arc (and aimPitch allows for it)', !!boom && (boom as THREE.Vector3).distanceTo(spot) < 0.8 && pitch > -Math.atan2(eye.y, 30),
        boom ? `landed ${(boom as THREE.Vector3).distanceTo(spot).toFixed(2)} m from the spot (aimed ${(pitch * 57.3).toFixed(1)}° vs straight ${(-Math.atan2(straightMiss, 30) * 57.3).toFixed(1)}°)` : 'no explosion');
    }

    // skipping a platform is noticed (and counted)
    {
      game.loadLevel(LEVELS.findIndex((d) => d.id === 'jump'));
      const P = game.level.platforms, skipped: number[] = [];
      game.race.onSkip = (n) => skipped.push(n);
      const standOn = (i: number): void => { player.teleport(new THREE.Vector3(P[i].x, P[i].top, P[i].z)); player.grounded = true; step(2); };
      const fly = (i: number): void => { player.teleport(new THREE.Vector3(P[i].x, P[i].top + 1, P[i].z)); step(1); };   // in the air above it
      standOn(0); standOn(1);
      game.race.started = true;
      standOn(3);                                     // put there (no jump): not a skip
      standOn(4); fly(4); standOn(6);                 // one long jump from 4 right over 5 onto 6: a skip
      standOn(7);                                     // the next one: no skip
      game.respawnOnPlatform(5); step(2); standOn(8);   // after being put back: no skip
      check('skipping a platform is counted (only real jumps)', skipped.join() === '1' && game.race.skips === 1, `skips reported: [${skipped.join(', ')}], total ${game.race.skips}`);
    }

    // music: every world has its own song, expert levels the fast one
    {
      const songs = [0, 15, 25, 35, 11, 1, 16, 26, 36, LEVELS.length - 1, 2, 17, 27, 37, 12].map((i) => { game.loadLevel(i); return game.sound.songIndex; });
      check('songs for each world', songs.join() === '0,1,2,3,4,5,6,7,8,9,10,11,12,13,14', `songs ${songs.join(', ')} for x-1 of each world, Skyline Sprint (expert), x-2 of each world, the last level, x-3 of each world, Wall Gauntlet (expert) · ${SONGS.map((x) => x.name).join(', ')}`);
    }

    // graphics: both quality levels draw without errors
    {
      const q0 = game.gfx.quality;
      game.gfx.setQuality('low'); game.render(DT);
      game.gfx.setQuality('high'); game.render(DT);
      game.gfx.setQuality(q0);
      check('graphics quality switch', true, `low + high both rendered (now ${game.gfx.quality})`);
    }

    // camera stays level after looking straight down and firing a lot
    settle(flat, 0);
    for (let i = 0; i < 200; i++) {
      game.input.onLook(i % 2 ? 31 : -17, 25);
      if (i % 20 === 0) { game.bazooka.cooldownLeft = 0; game.fireNow(); }
      step(); game.render(DT);
    }
    for (let i = 0; i < 400 && game.rig.pitch < 0; i++) game.input.onLook(0, -5);
    game.render(DT);
    const e = new THREE.Euler().setFromQuaternion(game.w.camera.quaternion, 'YXZ');
    check('camera roll stays zero', Math.abs(e.z) < 1e-6, `roll ${(e.z * 180 / Math.PI).toFixed(4)} deg`);
  } catch (err) {
    if (!only) check('basic tests crashed', false, String(err instanceof Error ? err.stack : err));
  }

  // ------------------------------------------------------ course robot ---
  // HARD: a precise robot must clear every section.
  // EASY: the precise robot must clear everything, AND a clumsy beginner robot
  // (jumps too early/late, never steers in the air, aims sloppily, fires late)
  // must get through each section in at least 4 of 5 tries.
  const BEGINNER_TRIES = 5, BEGINNER_NEEDED = 4;
  for (const mode of ['hard', 'easy'] as const) {
  game.setDifficulty(mode);
  const tag = mode === 'easy' ? 'Easy' : 'Hard';
  for (let li = 0; li < LEVELS.length; li++) {
    if (li < L0 || li > (L1 ?? L0)) continue;
    game.loadLevel(li);
    if (game.level.def.map) {
      // a map level: the robot plays the route the route checker finds, section by section, with real physics
      for (const r of playMapLevel(game, bot, step)) check(`${tag} ${game.level.def.name} ${r.detail.split(':')[0]}`, r.ok, r.detail.split('\n')[0].slice(0, 240));
      continue;
    }
    for (const seg of game.level.segments) {
      const name = `${tag} ${game.level.def.name} ${seg.from.index}->${seg.to.index} ${seg.type}`;
      try {
        const r = runSegment(game, seg, bot, step);
        check(name, r.ok, r.detail);
        let longestWait = r.wait;
        if (mode === 'easy') {
          let wins = 0;
          const fails: string[] = [];
          for (let t = 0; t < BEGINNER_TRIES; t++) {
            const rb = runSegment(game, seg, bot, step, false, true, false, mulberry32(1000 * li + 31 * seg.from.index + t + 1));
            if (rb.ok) wins++; else fails.push(rb.detail);
            if (rb.ok) longestWait = Math.max(longestWait, rb.wait);
          }
          // expert levels and the expert stretch of a level are meant to be hard
          const needed = game.level.def.extra || seg.expert ? BEGINNER_NEEDED - 1 : BEGINNER_NEEDED;
          check(`beginner ${name}`, wins >= needed, `${wins}/${BEGINNER_TRIES} clumsy attempts made it${fails.length ? ' — e.g. ' + fails[0] : ''}`);
        }
        // timing sections must never turn into waiting rooms
        if (seg.from.mover || seg.to.mover || seg.lasers) check(`no long waits ${name}`, longestWait <= 2.0, `longest wait ${longestWait.toFixed(2)} s`);
      } catch (err) {
        check(name, false, `crashed: ${String(err)}`);
      }
    }
    // each special section must NOT be passable with plain running + double jump
    for (const seg of game.level.segments) {
      // lifts: the timing is jumping OFF at the top, so test the segment leaving the lift (getting on is easy)
      const offLift = seg.from.mover?.kind === 'move' && seg.from.mover.dir[1] !== 0;
      if (!['wallRun', 'staggered', 'zigzag', 'rocketClimb', 'rocketDouble', 'rocketGap', 'breakWall', 'moving', 'crumble', 'blink', 'laser', 'slideJump',
        'pad', 'boost', 'rail', 'updraft', 'gate', 'bridge', 'crateClimb', 'switch', 'plate', 'plateCrate', 'crusher'].includes(seg.type) && !seg.breaks && !offLift) continue;
      if (seg.type === 'slideJump' && seg.ceiling) continue;           // under a low ceiling the ceiling is the obstacle
      if (seg.target && seg.target.owner < seg.from.index) continue;   // its target was hit earlier (a 2nd bridge on one target)
      if (seg.type === 'bridge' && !seg.target && !seg.plate) continue;  // a 2nd bridge raised by an earlier plate
      if (seg.type === 'slideJump' && mode === 'easy') continue;     // Easy: a normal double jump is fine there
      if (seg.type === 'laser' && seg.lasers!.every((l) => l.dist > 0 && l.dir[1] === 0)) continue;   // side sweepers: dodges, not gates
      const r = runSegment(game, seg, bot, step, true);
      check(`can't skip ${tag} ${game.level.def.name} ${seg.from.index}->${seg.to.index} ${seg.type}`, !r.ok,
        r.ok ? `skipped by ignoring it! ${r.detail}` : `needs its move: ${r.detail.split(String.fromCharCode(10))[0].slice(0, 90)}`);
      // a bridge / crane crate must be the only way across: the platform after it is out of reach
      if (((seg.type === 'bridge' || ((seg.type === 'switch' || seg.type === 'plate' || seg.type === 'plateCrate') && seg.to.works?.kind === 'bridge')) && !(seg.target && seg.target.owner < seg.from.index)) || seg.type === 'crane') {
        const N = game.level.platforms[seg.to.index + 1];
        if (N) {
          type R = { minX: number; maxX: number; minZ: number; maxZ: number; top: number };
          const gapXZ = (a2: R, b2: R): number => Math.hypot(Math.max(0, a2.minX - b2.maxX, b2.minX - a2.maxX), Math.max(0, a2.minZ - b2.maxZ, b2.minZ - a2.maxZ));
          const froms: R[] = [seg.from];
          if (seg.crate) {                                      // ...also from the crate where it starts
            const h = seg.crate.size / 2, c0 = seg.crate.home;
            froms.push({ minX: c0[0] - h, maxX: c0[0] + h, minZ: c0[2] - h, maxZ: c0[2] + h, top: c0[1] + h });
          }
          const worst = Math.min(...froms.map((f) => gapXZ(f, N) - jumpArc(PLAYER.sprintSpeed, N.top - f.top, true).reach));
          check(`only way across ${tag} ${game.level.def.name} ${seg.from.index}->${seg.to.index} ${seg.type}`, worst > 0.3,
            `${worst.toFixed(2)} m too far for a sprinting double jump past it`);
        }
      }
      // the double bazooka jump must really need BOTH shots
      if (seg.type === 'rocketDouble') {
        const one = runSegment(game, seg, bot, step, false, false, true);
        check(`one rocket isn't enough ${tag} ${game.level.def.name} ${seg.from.index}->${seg.to.index}`, !one.ok,
          one.ok ? `made it with a single rocket! ${one.detail}` : 'a single rocket jump falls short');
      }
    }
  }
  }
  game.setDifficulty('easy');
  if (only) { game.botInput = null; return results; }

  // reaching the beacon switches to the next level by itself
  game.loadLevel(0);
  game.autoAdvanceInTests = true;
  game.race.started = true;
  const fin = game.level.finish;
  player.teleport(new THREE.Vector3(fin.x, fin.top + 0.02, fin.z));
  step(10);
  const finishedL1 = game.race.finished;
  await new Promise((r) => setTimeout(r, 3000));
  game.autoAdvanceInTests = false;
  check('finishing loads the next level automatically', finishedL1 && game.levelIndex === 1,
    `finished level 1: ${finishedL1}; now on level ${game.levelIndex + 1} (${game.level.def.name})`);

  // first person: jump alongside the wall WITHOUT steering toward it — the wall's pull must catch you,
  // and the result must be the same in first and third person (checked in Hard: the weakest pull)
  game.setDifficulty('hard');
  game.loadLevel(LEVELS.findIndex((d) => d.id === 'wallrun'));
  const firstWall = game.level.segments.find((x) => x.type === 'wallRun');
  if (firstWall) {
    game.rig.thirdPerson = false;
    const fp = runSegment(game, firstWall, bot, step, false, true);
    game.rig.thirdPerson = true;
    const tp = runSegment(game, firstWall, bot, step, false, true);
    game.rig.thirdPerson = false;
    check('wall run in first person (no steering)', fp.ok, fp.detail);
    check('first & third person behave the same', fp.ok === tp.ok && fp.detail === tp.detail, `first: ${fp.detail} | third: ${tp.detail}`);
  }
  game.setDifficulty('easy');

  game.loadLevel(0);

  // --------------------------------------------------------- performance ---
  settle(flat, 0);
  bot.forward = 1; bot.sprint = true;
  let t0 = performance.now();
  step(1200);
  const stepMs = (performance.now() - t0) / 1200;
  t0 = performance.now();
  for (let i = 0; i < 30; i++) game.render(1 / 60);
  const renderMs = (performance.now() - t0) / 30;
  const info = game.w.renderer.info.render;
  // drawing cost of a whole frame, waiting for the drawing to really finish (software rendering here,
  // so only useful to compare runs: a real graphics card is many times faster)
  const gl = game.w.renderer.getContext(), px = new Uint8Array(4);
  const frameMs = (): number => {
    game.render(1 / 60); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const t = performance.now();
    for (let i = 0; i < 4; i++) { game.render(1 / 60); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); }
    return (performance.now() - t) / 4;
  };
  const q0 = game.gfx.quality;
  game.gfx.setQuality('high'); const highMs = frameMs();
  game.gfx.setQuality('low'); const lowMs = frameMs();
  game.gfx.setQuality(q0);
  check('performance', stepMs < 0.5, `logic ${stepMs.toFixed(3)} ms/step (120 steps/s = ${(stepMs * 120).toFixed(1)} ms/s); render ${renderMs.toFixed(1)} ms/frame (CPU side); whole frame in software GL: high ${highMs.toFixed(0)} ms, fast ${lowMs.toFixed(0)} ms; ${info.calls} draw calls`);

  game.botInput = null;
  return results;
}
