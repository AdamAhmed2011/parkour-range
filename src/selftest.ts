// ============================================================================
// selftest.ts — automatic tests that PLAY the game.
//
// Open the game with ?selftest at the end of the address
// (http://127.0.0.1:8080/?selftest). A robot drives the real player code:
// it measures jumps, fires the bazooka, and tries every section of the
// course. Each line says PASS or FAIL.
// ============================================================================

import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { boxFromCentre } from './collision';
import { Game } from './game';
import { MoveInput } from './player';
import { PLAYER, SIM, BAZOOKA, CAMERA } from './config';
import { jumpArc, jumpHeight, rocketJump } from './abilities';
import { Segment } from './level';
import { LEVELS } from './levels';
import { detectPlatform } from './platform';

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

  // ------------------------------------------------------------ basics ---
  try {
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
      const kinds = game.level.def.signs ? new Set(game.level.segments.map((x) => x.type)).size + 1 : 1;   // + the welcome sign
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
    check('basic tests crashed', false, String(err instanceof Error ? err.stack : err));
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
    game.loadLevel(li);
    for (const seg of game.level.segments) {
      const name = `${tag} ${game.level.def.name} ${seg.from.index}->${seg.to.index} ${seg.type}`;
      try {
        const r = runSegment(game, seg, bot, step);
        check(name, r.ok, r.detail);
        if (mode === 'easy') {
          let wins = 0;
          const fails: string[] = [];
          for (let t = 0; t < BEGINNER_TRIES; t++) {
            const rb = runSegment(game, seg, bot, step, false, true, false, mulberry32(1000 * li + 31 * seg.from.index + t + 1));
            if (rb.ok) wins++; else fails.push(rb.detail);
          }
          const needed = game.level.def.extra ? BEGINNER_NEEDED - 1 : BEGINNER_NEEDED;   // expert levels are meant to be hard
          check(`beginner ${name}`, wins >= needed, `${wins}/${BEGINNER_TRIES} clumsy attempts made it${fails.length ? ' — e.g. ' + fails[0] : ''}`);
        }
      } catch (err) {
        check(name, false, `crashed: ${String(err)}`);
      }
    }
    // each special section must NOT be passable with plain running + double jump
    for (const seg of game.level.segments) {
      if (!['wallRun', 'staggered', 'zigzag', 'rocketClimb', 'rocketDouble', 'rocketGap', 'breakWall'].includes(seg.type) && !seg.breaks) continue;
      const r = runSegment(game, seg, bot, step, true);
      check(`can't skip ${tag} ${game.level.def.name} ${seg.from.index}->${seg.to.index} ${seg.type}`, !r.ok,
        r.ok ? `skipped with a double jump! ${r.detail}` : 'needs its move (double jump falls short)');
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
  check('performance', stepMs < 0.5, `logic ${stepMs.toFixed(3)} ms/step (120 steps/s = ${(stepMs * 120).toFixed(1)} ms/s); render ${renderMs.toFixed(1)} ms/frame (software GL in tests); ${info.calls} draw calls`);

  game.botInput = null;
  return results;
}

/** Drive the player through one section of the course. */
/** Small seeded random numbers (each beginner attempt makes different, repeatable mistakes). */
function mulberry32(seed: number): () => number {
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
function runSegment(game: Game, s: Segment, bot: MoveInput, step: (n?: number) => void, plain = false, noSteer = false, singleRocket = false, rng: (() => number) | null = null): { ok: boolean; detail: string } {
  game.breakables.restoreAll();                          // every attempt starts with the walls standing
  const gameExplode = game.bazooka.onExplode;            // keep the game's handler (it breaks walls)
  try {
    return attemptSegment(game, s, bot, step, plain, noSteer, singleRocket, rng, gameExplode);
  } finally {
    game.bazooka.onExplode = gameExplode;
  }
}

function attemptSegment(game: Game, s: Segment, bot: MoveInput, step: (n?: number) => void, plain: boolean, noSteer: boolean, singleRocket: boolean, rng: (() => number) | null, gameExplode: (p: THREE.Vector3) => void): { ok: boolean; detail: string } {
  const player = game.player;
  const F = s.from, T = s.to;
  const fx = s.fx, fz = s.fz, rx = -fz, rz = fx;
  const alongX = Math.abs(fx) > 0.5;
  const hf = (alongX ? F.maxX - F.minX : F.maxZ - F.minZ) / 2;
  const hr = (alongX ? F.maxZ - F.minZ : F.maxX - F.minX) / 2;
  const along = (): number => (player.pos.x - F.x) * fx + (player.pos.z - F.z) * fz;
  const lateral = (): number => (player.pos.x - F.x) * rx + (player.pos.z - F.z) * rz;
  const yaw = Math.atan2(-fx, -fz);
  const tLat = (T.x - F.x) * rx + (T.z - F.z) * rz;

  // starting spot
  let startAlong = -hf + 0.4, startLat = Math.max(-hr + 0.35, Math.min(hr - 0.35, tLat));
  if (s.type === 'wallRun') startLat = (s.side ?? 1) * (hr - 0.4);
  if (s.type === 'staggered' || s.type === 'zigzag') startLat = (s.side ?? 1) * 0.9;   // line up inside the 2.8 m corridor
  if (s.type === 'beam' || s.type === 'climb') startLat = Math.max(-hr + 0.35, Math.min(hr - 0.35, tLat));
  player.teleport(new THREE.Vector3(F.x + fx * startAlong + rx * startLat, F.top, F.z + fz * startAlong + rz * startLat));
  game.rig.setLook(yaw, 0);
  game.bazooka.cooldownLeft = 0;
  Object.assign(bot, { forward: 0, right: 0, sprint: false, crouch: false });
  step(12);

  const rocket = !plain && (s.type === 'rocketClimb' || s.type === 'rocketDouble' || s.type === 'rocketGap');
  const walls = !plain && (s.type === 'wallRun' || s.type === 'staggered' || s.type === 'zigzag');
  bot.forward = 1;
  // small targets: walk (a full sprint jump would overshoot), like a player would
  const tDepth = alongX ? T.maxX - T.minX : T.maxZ - T.minZ;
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
  const wallShotDist = rng ? r(5, 11) : 9;              // how far from a cracked wall they shoot it
  const wallAims = (s.breaks ?? []).map((b) => -hf + b);
  let nextWall = 0;
  let airTime = 0;
  let jumped = false, doubled = false, fired = 0, wallJumps = 0, wallCatches = 0;
  let wasOnWall = false, steerSide = 0, lockLeft = 0;
  const lastBar = s.bars ? Math.max(...s.bars) : 0;
  const wallEndAlong = hf + (s.wallEnd ?? 0);
  const trace: string[] = [];
  const blasts: string[] = [];
  game.bazooka.onExplode = (pt) => { blasts.push(`blast at y${pt.y.toFixed(2)} (player y${player.pos.y.toFixed(2)}, vy${player.vel.y.toFixed(1)})`); gameExplode(pt); };
  const tAlong = (T.x - F.x) * fx + (T.z - F.z) * fz;

  for (let i = 0; i < Math.round(9 / DT); i++) {
    const a = along();
    const edge = hf - a;

    // slide under the bars, then stand up
    if (s.bars) {
      const firstBarAlong = -hf + s.bars[0];
      bot.crouch = a > firstBarAlong - slideEarly && a < -hf + lastBar + 0.7;
    }

    // cracked walls on this platform: shoot each one from a distance (not in plain mode)
    if (!plain && nextWall < wallAims.length && player.grounded && game.bazooka.canFire()) {
      const dist = wallAims[nextWall] - a;
      if (dist < wallShotDist) {
        game.rig.pitch = Math.atan2(F.top + 2 - (player.pos.y + player.eye), Math.max(dist, 0.5)) + (rng ? r(-0.08, 0.08) : 0);
        if (game.fireNow()) nextWall++;
        game.rig.pitch = 0;
      }
    }

    // jump at the edge
    // rocket jump = jump while still above the pad, then aim straight down and fire
    if (rocket && !jumped && player.grounded && edge < rocketEdge && game.race.standingOn(player) === F.index) {
      player.requestJump();
      jumped = true;
    }
    if (!rocket && !jumped && player.grounded && edge < jumpEdge && game.race.standingOn(player) === F.index) {
      player.requestJump();
      jumped = true;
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
    if ((s.type === 'climb' || plain) && jumped && !doubled && !player.grounded && player.vel.y < djAt) {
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

    if (plain) bot.sprint = player.grounded;      // no sprint in the air = can never catch a wall
    step();
    if (i % 12 === 0) trace.push(`${(i * DT).toFixed(1)}s a${a.toFixed(1)} l${lateral().toFixed(2)} y${player.pos.y.toFixed(2)} vy${player.vel.y.toFixed(1)}${player.wallActive ? ' W' : ''}${player.grounded ? ' G' : ''}`);

    if (game.race.standingOn(player) === T.index) {
      return { ok: true, detail: `made it in ${(i * DT).toFixed(2)} s${wallCatches ? `, ${wallCatches} wall catch(es)` : ''}${wallJumps ? `, ${wallJumps} wall jump(s)` : ''}${fired ? `, ${fired} rocket(s)` : ''}` };
    }
    if (player.pos.y < Math.min(F.top, T.top) - 5) {
      return { ok: false, detail: `fell off at along ${a.toFixed(1)} m, lateral ${lateral().toFixed(1)} m (catches ${wallCatches}, wall jumps ${wallJumps}, rockets ${fired}) ${blasts.join('; ')}
        trace: ${trace.slice(-14).join(' | ')}` };
    }
  }
  return { ok: false, detail: `timed out at ${player.pos.x.toFixed(1)}, ${player.pos.y.toFixed(1)}, ${player.pos.z.toFixed(1)}
        trace: ${trace.slice(0, 8).join(' | ')} ... ${trace.slice(-6).join(' | ')}` };
}
