// ============================================================================
// game.ts — wires every part together and runs the game loop.
//
// The loop has two halves:
//   step(dt)  — game logic at a FIXED 120 steps per second (player, rockets,
//               physics). Fixed steps make movement smooth and identical on
//               every computer, whatever its frame rate.
//   render()  — once per screen frame: camera, animation, effects, HUD, draw.
//               The player is drawn between its last two steps
//               ("interpolation"), so motion stays smooth at any frame rate.
// ============================================================================

import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { PLAYER, BAZOOKA, SIM } from './config';
import { createWorld, followShadow, World3D } from './scene';
import { Atmosphere } from './atmosphere';
import { boxFromCentre } from './collision';
import { buildLevel, Level } from './level';
import { LEVELS } from './levels';
import { Box } from './collision';
import { Player, MoveInput } from './player';
import { CameraRig } from './cameraRig';
import { Avatar } from './avatar';
import { Bazooka } from './bazooka';
import { Furniture } from './furniture';
import { Race, bestTimeFor, formatTime } from './race';
import { Hud, SliderDef } from './hud';
import { Input } from './input';
import { Sound } from './audio';
import { LandingMarker } from './landing';
import { Bindings, Action } from './bindings';
import { Menu } from './menu';
import { Tutorial } from './tutorial';
import { Breakables } from './breakable';
import { PLATFORM } from './platform';
import { TouchControls } from './touch';
import { GamepadInput } from './gamepad';
import { DIFFICULTIES, Difficulty, DifficultyId, applyDifficulty } from './difficulty';

export type Mode = 'play' | 'orbit';

/** The furniture stands on its own little platform next to every level's start. */
const FURNITURE_PAD = { x: -4.5, top: 0.35, z: -3, size: 5 };
const LEVEL_KEY = 'parkour-range-level';           // remembers which level you were on
const MODE_KEY = 'parkour-range-mode';             // ...and Easy / Hard

export class Game {
  readonly w: World3D;
  level!: Level;
  levelIndex = 0;
  difficulty: Difficulty = DIFFICULTIES.easy;
  readonly player: Player;
  readonly rig: CameraRig;
  readonly avatar: Avatar;
  readonly bazooka: Bazooka;
  readonly furniture = new Furniture();
  race!: Race;
  readonly hud = new Hud();
  readonly input: Input;
  readonly sound = new Sound();
  readonly controls: OrbitControls;
  readonly landing: LandingMarker;
  readonly touch: TouchControls;
  readonly pad: GamepadInput;
  readonly atmosphere: Atmosphere;
  readonly bindings = new Bindings();
  readonly menu: Menu;
  tutorial!: Tutorial;
  breakables!: Breakables;

  /** Every box the player collides with: the level, then the furniture once loaded. */
  boxes: Box[] = [];
  private furnitureBoxes: Box[] = [];
  /** Extra collision boxes always present (the furniture pad; the self-test adds a floor). */
  extraBoxes: Box[] = [];
  private readonly spawn = new THREE.Vector3();
  private spawnYaw = 0;
  private advanceToken = 0;
  mode: Mode = 'play';
  /** Set by the self-test to drive the player instead of the keyboard. */
  botInput: MoveInput | null = null;
  /** Self-test: allow firing without pointer lock. */
  testMode = false;

  private acc = 0;
  private readonly clock = new THREE.Clock();
  private readonly renderPos = new THREE.Vector3();
  private readonly eye = new THREE.Vector3();
  private readonly aim = new THREE.Vector3();
  private fps = 60;
  private readonly home = { pos: new THREE.Vector3(), target: new THREE.Vector3() };
  private readonly gravityBase = { up: PLAYER.gravityUp, down: PLAYER.gravityDown };
  private gravityScale = 1;

  constructor(container: HTMLElement) {
    this.w = createWorld(container);
    this.atmosphere = new Atmosphere(this.w);
    const { scene, camera, physics, renderer } = this.w;

    this.player = new Player(new THREE.Vector3());
    this.rig = new CameraRig(camera);
    this.avatar = new Avatar(scene);
    this.landing = new LandingMarker(scene);
    this.bazooka = new Bazooka(scene, camera, physics, this.sound);
    this.bazooka.onExplode = (p) => {
      const d = p.distanceTo(this.player.pos);
      this.rig.addShake(0.22 * Math.max(0, 1 - d / 14));
      if (d < 14) this.pad.rumble(0.9 * (1 - d / 14));     // controller rumble
      if (this.breakables.blast(p, BAZOOKA.explosionRadius)) this.sound.crumble();   // smash cracked walls
    };

    // the furniture's own little platform (solid for the player and for the physics)
    const pad = FURNITURE_PAD;
    const padMesh = new THREE.Mesh(new THREE.BoxGeometry(pad.size, 0.5, pad.size),
      new THREE.MeshStandardMaterial({ color: 0x2b3344, roughness: 0.85, metalness: 0.08 }));
    padMesh.position.set(pad.x, pad.top - 0.25, pad.z);
    padMesh.castShadow = padMesh.receiveShadow = true;
    scene.add(padMesh);
    this.extraBoxes.push(boxFromCentre(pad.x, pad.top - 0.25, pad.z, pad.size, 0.5, pad.size));
    physics.addBody(new CANNON.Body({ mass: 0, shape: new CANNON.Box(new CANNON.Vec3(pad.size / 2, 0.25, pad.size / 2)),
      position: new CANNON.Vec3(pad.x, pad.top - 0.25, pad.z) }));

    this.furniture.load(scene, physics, 'chair-table.glb', new THREE.Vector3(pad.x, pad.top, pad.z), (boxes) => {
      this.furnitureBoxes = boxes;
      this.rebuildBoxes();
      this.hud.setStatus(null);
    }, (err) => {
      console.error(err);
      this.hud.setStatus('Could not load chair-table.glb (the game still works).');
      setTimeout(() => this.hud.setStatus(null), 4000);
    });

    // orbit camera (V)
    this.controls = new OrbitControls(camera, renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.maxDistance = 160;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.autoRotateSpeed = 0.9;
    this.controls.enabled = false;

    this.input = new Input(renderer.domElement, this.bindings);
    this.input.onLook = (dx, dy) => { if (this.mode === 'play' && !this.paused) this.rig.onMouseMove(dx, dy); };
    this.input.onAction = (a) => this.onAction(a);
    this.input.onLockChange = (locked) => {
      if (locked) this.menu.hide();
      else if (this.mode === 'play' && !this.testMode && !this.menu.visible) { this.showMenu(this.race.started ? 'paused' : 'start'); this.input.clearPresses(); }
    };
    this.menu = new Menu(this.bindings, this.input, () => this.menuPlay(), () => this.hud.toggleSettings());
    this.menu.onChange = () => { this.hud.setHint(this.hintText()); this.tutorial?.refresh(); };

    // touch screens (Android, iPhone, tablets) and game controllers
    document.body.classList.toggle('touch', PLATFORM.touch);
    document.body.classList.toggle('android', PLATFORM.android);
    if (PLATFORM.touch) this.input.source = 'touch';
    this.touch = new TouchControls(this.input);
    this.touch.onPause = () => this.togglePause();
    this.pad = new GamepadInput(this.input, this.rig);
    this.pad.onStart = () => { if (this.paused || this.mode !== 'play') this.menuPlay(); else this.togglePause(); };
    this.pad.onMenuConfirm = () => this.menuPlay();
    this.pad.onConnect = (on) => this.hud.message(on ? 'Controller connected' : 'Controller disconnected');
    // signs and hints name the controls you are using right now
    this.input.onSourceChange = () => this.menu.onChange();

    let saved = 0;
    try {
      saved = Math.max(0, Math.min(LEVELS.length - 1, parseInt(localStorage.getItem(LEVEL_KEY) ?? '0', 10) || 0));
      const m = localStorage.getItem(MODE_KEY);
      if (m === 'easy' || m === 'hard') this.difficulty = DIFFICULTIES[m];
    } catch { /* ignore */ }
    this.loadLevel(saved);
    this.menu.onChange();

    this.setupUi();
    this.setMode('play');
  }

  // -------------------------------------------------------------- levels ---

  /** Swap to another level: remove the old one, build the new one, start at its beginning. */
  loadLevel(index: number): void {
    const { scene, physics } = this.w;
    if (this.level) { this.level.dispose(); this.tutorial.dispose(); this.breakables.dispose(); }
    this.advanceToken++;                                  // cancel any pending "next level"

    this.levelIndex = index;
    this.atmosphere.setTheme(index);                       // each level has its own time of day
    if (!this.testMode) try { localStorage.setItem(LEVEL_KEY, String(index)); } catch { /* ignore */ }
    applyDifficulty(this.difficulty);                     // Easy / Hard settings, before building
    this.hud.setPipCount(BAZOOKA.airBoosts);
    this.level = buildLevel(scene, physics, LEVELS[index], this.difficulty);
    this.breakables = new Breakables(scene, physics, this.level.breakables);
    this.breakables.onChange = () => this.rebuildBoxes();
    this.rebuildBoxes();

    // start at the back of the first platform, facing the way the level goes
    const p0 = this.level.platforms[0], s0 = this.level.segments[0];
    const hf = (Math.abs(s0.fx) > 0.5 ? p0.maxX - p0.minX : p0.maxZ - p0.minZ) / 2;
    this.spawn.set(p0.x - s0.fx * (hf - 1), p0.top, p0.z - s0.fz * (hf - 1));
    this.spawnYaw = Math.atan2(-s0.fx, -s0.fz);

    this.race = new Race(this.level, this.difficulty.id);
    this.race.onMessage = (html, finish) => this.hud.message(html, finish);
    this.race.onFall = () => {
      if (this.testMode) return;
      if (this.difficulty.respawnOnLastPlatform && this.race.lastSafe > 0) {
        this.respawnOnPlatform(this.race.lastSafe);       // Easy: back to the last platform you stood on
        this.hud.message('Oops!<small>back to the last platform</small>');
      } else {
        this.hud.message('Fell off!<small>restarting the level</small>');
        this.restartRun();
      }
    };
    this.race.onFinish = () => this.levelComplete();
    this.race.record = !this.testMode;
    this.tutorial = new Tutorial(scene, this.level, (a) => this.input.label(a), this.difficulty.autoSprint);
    this.tutorial.onTip = (title, text) => this.hud.tip(title, text);

    const c = this.level.bounds.getCenter(new THREE.Vector3());
    const size = this.level.bounds.getSize(new THREE.Vector3());
    this.home.target.set(c.x, 2, c.z);
    this.home.pos.set(c.x + size.x * 0.4 + 20, 18 + Math.max(size.x, size.z) * 0.35, c.z + size.z * 0.5 + 24);
    this.restartRun();
    this.refreshLevelList();
  }

  /** Everything the player can stand on / bump into. */
  rebuildBoxes(): void {
    const broken = this.breakables ? this.breakables.brokenBoxes() : new Set();
    this.boxes = [...this.level.boxes.filter((b) => !broken.has(b)), ...this.extraBoxes, ...this.furnitureBoxes];
  }

  /** Switch Easy / Hard (rebuilds the current level). */
  setDifficulty(id: DifficultyId): void {
    this.difficulty = DIFFICULTIES[id];
    if (!this.testMode) try { localStorage.setItem(MODE_KEY, id); } catch { /* ignore */ }
    this.loadLevel(this.levelIndex);
  }

  /** Easy mode: put the player back on a platform after a fall, facing the next one. */
  respawnOnPlatform(index: number): void {
    const p = this.level.platforms[index], next = this.level.platforms[index + 1] ?? p;
    this.clearFireQueue();
    this.player.teleport(new THREE.Vector3(p.x, p.top, p.z));
    this.player.grounded = true;
    this.rig.setLook(next === p ? this.spawnYaw : Math.atan2(-(next.x - p.x), -(next.z - p.z)), 0);
  }

  private refreshLevelList(): void {
    this.menu.setModes(this.difficulty.id, this.difficulty.blurb, (id) => { this.setDifficulty(id); this.showMenu('start'); });
    this.menu.setLevels(LEVELS.map((d, i) => {
      const best = bestTimeFor(d.id, this.difficulty.id);
      return { name: d.name, best: best !== null ? formatTime(best) : null, done: best !== null, current: i === this.levelIndex };
    }), (i) => { this.loadLevel(i); this.showMenu('start'); });
  }

  /** What the big menu button does (Play / Resume / Next level). */
  private menuAction: () => void = () => this.play();
  private menuPlay(): void { this.menuAction(); }

  private showMenu(state: 'start' | 'paused' | 'complete'): void {
    const def = this.level.def;
    const k = (a: string): string => this.input.label(a);
    const intro = def.intro(k, this.difficulty.autoSprint).join(' ');
    this.refreshLevelList();
    if (state === 'complete') {
      const last = this.levelIndex >= LEVELS.length - 1;
      const best = this.race.best;
      this.menu.show(last ? 'All levels complete!' : `${def.name} complete!`, `Time ${formatTime(this.race.time)}${best !== null ? ` · best ${formatTime(best)}` : ''}`,
        last ? 'Play again from level 1' : `Next: ${LEVELS[this.levelIndex + 1].name}`);
      this.menuAction = () => {
        this.loadLevel(last ? 0 : this.levelIndex + 1);
        this.showMenu('start');        // correct text even if the mouse lock is refused
        this.play();
      };
    } else {
      this.menu.show(`${this.levelIndex + 1}. ${def.name}`, intro, state === 'paused' ? 'Resume' : 'Play');
      this.menuAction = () => this.play();
    }
  }

  /** Finished the level: show the time, then go straight on to the next level.
   *  After the last level the menu opens. */
  private levelComplete(): void {
    if (this.testMode && !this.autoAdvanceInTests) return;
    const token = this.advanceToken;
    const last = this.levelIndex >= LEVELS.length - 1;
    if (!last) this.hud.message(`Level complete! ${formatTime(this.race.time)}<small>next: ${LEVELS[this.levelIndex + 1].name}</small>`, true);
    setTimeout(() => {
      if (token !== this.advanceToken || this.mode !== 'play') return;   // you switched level meanwhile
      if (last) { this.input.unlock(); this.showMenu('complete'); return; }
      this.loadLevel(this.levelIndex + 1);
      this.hud.message(`${this.levelIndex + 1}. ${this.level.def.name}`);
    }, last ? 1800 : 1200);
  }

  /** Self-test only: let it check the automatic level switch. */
  autoAdvanceInTests = false;

  // ---------------------------------------------------------------- loop ---

  start(): void {
    this.w.renderer.setAnimationLoop(() => this.frame());
  }

  frame(): void {
    const dt = Math.min(this.clock.getDelta(), SIM.maxFrameTime);
    this.pad.update(dt, this.paused || this.menu.visible);
    this.advance(dt);
    this.render(dt);
  }

  /** The game is frozen while the menu is open (mouse not locked, and not playing by touch/controller). */
  get paused(): boolean { return this.mode === 'play' && !this.input.locked && !this.input.virtualPlaying && !this.testMode; }

  /** Play / Resume. Mouse: lock the pointer. Touch / controller: just start (no pointer to lock). */
  play(): void {
    this.sound.unlock();
    if (this.mode !== 'play') this.setMode('play');
    if (PLATFORM.touch || this.input.source !== 'keyboard') {
      this.input.virtualPlaying = true;
      this.menu.hide();
      this.input.clearPresses();
      if (PLATFORM.touch) this.goFullscreen();
    } else {
      this.input.lock();
    }
  }

  /** Phones: fill the screen and turn sideways if the browser allows it. */
  private goFullscreen(): void {
    const el = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
    try {
      const p = el.requestFullscreen ? el.requestFullscreen({ navigationUI: 'hide' }) : el.webkitRequestFullscreen?.();
      Promise.resolve(p).then(() => {
        const o = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
        return o?.lock?.('landscape');
      }).catch(() => { /* not allowed here: fine */ });
    } catch { /* no fullscreen on this browser */ }
  }

  /** Run as many fixed steps as the elapsed time needs. */
  advance(dt: number): void {
    if (this.paused) return;
    this.acc += dt;
    while (this.acc >= SIM.fixedStep) {
      this.step(SIM.fixedStep);
      this.acc -= SIM.fixedStep;
    }
  }

  /** One fixed game-logic step. */
  step(dt: number): void {
    if (this.mode === 'play') {
      this.rig.stepTurn(dt);
      const inp = this.botInput ?? this.readInput();
      this.player.update(dt, inp, this.boxes);
      this.handleFire(dt);
      this.race.update(dt, this.player);
      this.tutorial.update(this.race.standingOn(this.player));
      const ev = this.player.events;
      if (ev.landed) this.sound.land(ev.landed);
      if (ev.jumped || ev.airJumped || ev.wallJumped) this.sound.jump();
    }
    this.bazooka.step(dt, this.player, this.furniture.bodies);
    this.w.physics.step(dt);
    this.furniture.sync();
    this.furniture.resetFallen(-30);
  }

  private readInput(): MoveInput {
    const i = this.input;
    return {
      forward: i.move().forward,                            // keys + touch joystick + controller stick
      right: i.move().right,
      sprint: this.difficulty.autoSprint || i.isHeld('sprint'),   // Easy: always sprinting
      crouch: i.isHeld('slide'),
      yaw: this.rig.yaw,
    };
  }

  /**
   * Button presses wait here (in game time) until the bazooka is ready, so a
   * quick double-tap during the cooldown still gives you the second shot/boost.
   */
  private fireQueue = 0;

  clearFireQueue(): void { this.fireQueue = 0; }

  private handleFire(dt: number): void {
    const wait = BAZOOKA.cooldown + 0.15;                 // how long a press is remembered
    if (this.input.takePress('fire')) this.fireQueue = wait;
    if (this.paused) { this.clearFireQueue(); return; }

    // in the air you get BAZOOKA.airBoosts shots, then nothing until you land
    const outOfShots = !this.player.grounded && !this.player.wallActive && this.player.airBoosts <= 0;
    if (outOfShots && this.fireQueue > 0) {
      this.hud.flashNoBoosts();                           // tell the player why nothing happened
      this.sound.click();
      this.clearFireQueue();
    }
    if (this.bazooka.canFire() && !outOfShots) {
      if (this.fireQueue > 0 || this.input.isHeld('fire')) {
        if (this.fireNow()) this.fireQueue = 0;
      }
    }
    this.fireQueue = Math.max(0, this.fireQueue - dt);
  }

  /** Fire along the crosshair. Returns false while the bazooka is cooling down. */
  fireNow(): boolean {
    this.rig.eye(this.player, this.player.pos, this.eye);
    this.rig.forward(this.aim);
    if (!this.bazooka.fire(this.eye, this.aim, this.player, this.furniture.bodies)) return false;
    this.rig.kick(0.012, 3);
    return true;
  }

  render(dt: number): void {
    const { renderer, scene, camera } = this.w;
    this.fps += (1 / Math.max(dt, 1e-4) - this.fps) * 0.05;

    // draw the player between its last two physics steps
    const alpha = this.acc / SIM.fixedStep;
    this.renderPos.lerpVectors(this.player.prevPos, this.player.pos, alpha);

    if (this.mode === 'play') {
      this.rig.update(dt, this.player, this.renderPos, this.boxes);
      this.avatar.update(dt, this.player, this.renderPos, this.rig.yaw, this.rig.thirdPerson);
      this.bazooka.viewModel.visible = !this.rig.thirdPerson;
      if (this.difficulty.landingRing) this.landing.update(this.player, this.renderPos, this.boxes, this.level.platforms);
      else this.landing.hide();
      this.rig.eye(this.player, this.renderPos, this.eye);
      this.bazooka.updateAim(this.eye, this.rig.forward(this.aim), this.player, true);
      this.hud.setAirBoosts(this.player.airBoosts, this.player.grounded);
      this.hud.setWallHint(this.player.wallActive ? 0 : this.player.wallHint);
      const touchOn = PLATFORM.touch && this.input.virtualPlaying && !this.menu.visible;
      if (touchOn !== this.touch.enabled) this.touch.show(touchOn);
      document.body.classList.toggle('playing', !this.paused && !this.menu.visible);
      followShadow(this.w, this.renderPos.x, this.renderPos.z);
    } else {
      this.controls.update();
      this.avatar.showFull();
      this.landing.hide();
      this.bazooka.updateAim(this.eye, this.aim, this.player, false);
      followShadow(this.w, this.controls.target.x, this.controls.target.z);
    }

    const moving = this.player.grounded && this.player.hasInput;
    this.atmosphere.update(dt, this.mode === 'play' ? this.renderPos : this.controls.target);
    this.sound.setSpeed(this.mode === 'play' && !this.paused ? Math.hypot(this.player.horizontalSpeed(), this.player.vel.y) : 0);
    this.bazooka.animate(dt, performance.now() / 1000, moving);
    this.breakables.update(dt);
    this.hud.setCooldown(1 - this.bazooka.cooldownLeft / BAZOOKA.cooldown);
    this.hud.update(dt, {
      speed: this.player.horizontalSpeed(),
      tag: this.player.wallActive ? 'WALL RUN' : this.player.sliding ? 'SLIDE' : this.player.crouching ? 'crouch' : !this.player.grounded ? 'air' : '',
      time: this.race.time,
      level: `${this.difficulty.name} · ${this.levelIndex + 1}. ${this.level.def.name}`,
      best: this.race.best,
      debug: this.debugText(),
    });

    renderer.render(scene, camera);
  }

  private debugText(): string {
    const p = this.player, i = this.w.renderer.info;
    return [
      `fps ${this.fps.toFixed(0)}  draw calls ${i.render.calls}  triangles ${i.render.triangles}`,
      `pos ${p.pos.x.toFixed(2)} ${p.pos.y.toFixed(2)} ${p.pos.z.toFixed(2)}   vel ${p.vel.x.toFixed(2)} ${p.vel.y.toFixed(2)} ${p.vel.z.toFixed(2)}`,
      `grounded ${p.grounded}  slide ${p.sliding}  wall ${p.wallActive}  crouch ${p.crouching}  cooldown ${this.bazooka.cooldownLeft.toFixed(2)}`,
    ].join('\n');
  }

  // ------------------------------------------------------ modes / respawn ---

  setMode(mode: Mode): void {
    this.mode = mode;
    const play = mode === 'play';
    this.controls.enabled = !play;
    this.hud.setPlaying(play);
    document.getElementById('btn-mode')!.textContent = play ? 'Orbit view' : 'Play';
    document.getElementById('btn-spin')!.classList.toggle('hidden', play);
    if (play) {
      this.controls.autoRotate = false;
      this.restartRun();
      if (!this.input.locked && !this.testMode) this.showMenu('start');
    } else {
      this.menu.hide();
      this.input.unlock();
      this.rig.thirdPerson = false;
      this.bazooka.viewModel.visible = false;
      this.w.camera.fov = 55;                               // normal lens for the overview (play uses CAMERA.fov)
      this.w.camera.updateProjectionMatrix();
      this.w.camera.position.copy(this.home.pos);
      this.controls.target.copy(this.home.target);
      this.controls.update();
    }
  }

  restartRun(): void {
    this.clearFireQueue();
    this.breakables?.restoreAll();                       // walls come back on a restart
    this.tutorial?.reset();
    this.race.reset();
    this.player.teleport(this.spawn);
    this.player.grounded = true;
    this.rig.setLook(this.spawnYaw, 0);
  }

  /** Pause key: open the menu (Esc does the same, handled by the browser). Press again to resume. */
  togglePause(): void {
    if (this.mode !== 'play') return;
    if (this.input.virtualPlaying) {                       // touch / controller: no pointer lock involved
      this.input.virtualPlaying = false;
      this.showMenu(this.race.started ? 'paused' : 'start');
    } else if (this.input.locked) this.input.unlock();
    else this.play();
  }

  /** One press of a bound action (see bindings.ts for which keys). */
  private onAction(a: Action): void {
    const play = this.mode === 'play';
    if (a === 'pause') { this.togglePause(); return; }
    if (a === 'music') { const on = this.sound.music?.toggle(); if (on !== undefined) this.hud.message(on ? 'Music on' : 'Music off'); return; }
    if (a === 'overview') { this.setMode(play ? 'orbit' : 'play'); return; }
    if (!play) { if (a === 'jump') this.controls.autoRotate = !this.controls.autoRotate; return; }
    if (this.paused) return;
    if (a === 'jump') this.player.requestJump();
    if (a === 'quickTurn') this.rig.quickTurn();
    if (a === 'thirdPerson') this.rig.thirdPerson = !this.rig.thirdPerson;
    if (a === 'restart') this.restartRun();
  }

  /** The hint line at the bottom left, built from the current controls. */
  private hintText(): string {
    const k = (a: string): string => this.input.label(a);
    if (this.input.source === 'touch') return 'Left: move · right: look · JUMP · FIRE (look down + fire = rocket jump) · SLIDE · TURN';
    if (this.input.source === 'gamepad') return `${k('jump')} jump · ${k('slide')} slide · ${k('fire')} fire (aim down to rocket jump) · ${k('sprint')} sprint · ${k('quickTurn')} turn · ${k('pause')} menu`;
    const b = this.bindings;
    return b.describe('jump') + ' jump · ' + b.describe('sprint') + ' sprint · ' + b.describe('slide') + ' slide · ' +
      b.describe('fire') + ' fire (aim down to rocket jump) · ' + b.describe('quickTurn') + ' turn · Esc menu';
  }

  // ------------------------------------------------------------------ UI ---

  private setupUi(): void {
    const button = (id: string, fn: () => void): void => {
      const b = document.getElementById(id) as HTMLButtonElement;
      b.tabIndex = -1;                                    // never keyboard-focused (Space would press it)
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', () => { fn(); b.blur(); });
    };
    button('btn-debug', () => { this.hud.debugOn = !this.hud.debugOn; });
    button('btn-mode', () => this.setMode(this.mode === 'play' ? 'orbit' : 'play'));
    button('btn-spin', () => { this.controls.autoRotate = !this.controls.autoRotate; });
    button('btn-settings', () => this.hud.toggleSettings());
    button('btn-reset', () => { if (this.mode === 'play') this.restartRun(); else this.setMode('orbit'); });


    const sliders: SliderDef[] = [
      { label: 'Walk speed', min: 2, max: 12, step: 0.1, get: () => PLAYER.walkSpeed, set: (v) => { PLAYER.walkSpeed = v; } },
      { label: 'Sprint speed', min: 4, max: 16, step: 0.1, get: () => PLAYER.sprintSpeed, set: (v) => { PLAYER.sprintSpeed = v; } },
      { label: 'Jump power', min: 4, max: 14, step: 0.1, get: () => PLAYER.jumpSpeed, set: (v) => { PLAYER.jumpSpeed = v; } },
      { label: 'Air control', min: 0, max: 80, step: 1, get: () => PLAYER.airAccel, set: (v) => { PLAYER.airAccel = v; } },
      { label: 'Gravity scale', min: 0.3, max: 2, step: 0.05, get: () => this.gravityScale, set: (v) => this.setGravityScale(v) },
      { label: 'Bazooka cooldown', min: 0.1, max: 2, step: 0.05, get: () => BAZOOKA.cooldown, set: (v) => { BAZOOKA.cooldown = v; } },
      { label: 'Rocket knockback', min: 0, max: 25, step: 0.5, get: () => BAZOOKA.playerKnockback, set: (v) => { BAZOOKA.playerKnockback = v; } },
      { label: 'Field of view', min: 60, max: 120, step: 1, get: () => this.rig.baseFov, set: (v) => { this.rig.baseFov = v; } },
      { label: 'Music volume', min: 0, max: 1, step: 0.05, get: () => this.sound.music?.level ?? 0.5, set: (v) => this.sound.music?.setVolume(v) },
      { label: 'Mouse sensitivity', min: 0.0005, max: 0.006, step: 0.0001, get: () => this.rig.sensitivity, set: (v) => { this.rig.sensitivity = v; } },
    ];
    this.hud.buildSettings(sliders);
  }

  private setGravityScale(s: number): void {
    this.gravityScale = s;
    PLAYER.gravityUp = this.gravityBase.up * s;
    PLAYER.gravityDown = this.gravityBase.down * s;
    this.w.physics.gravity.set(0, -9.82 * s, 0);
    for (const b of this.furniture.bodies) b.wakeUp();
  }
}
