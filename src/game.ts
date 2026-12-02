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

import { Editor, loadMyLevels } from './editor';
import type { MapDef } from './tilemap';
import type { LevelDef } from './level';
import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { PLAYER, BAZOOKA, SIM } from './config';
import { createWorld, followShadow, World3D } from './scene';
import { Atmosphere, isDarkSky, THEMES } from './atmosphere';
import { boxFromCentre } from './collision';
import { buildLevel, Level, setLevelLook } from './level';
import { Scenery } from './scenery';

import { LEVELS, WORLDS, worldOf, levelLabel, numberInWorld } from './levels';
import { songFor } from './music';
import { Box } from './collision';
import { Player, MoveInput } from './player';
import { CameraRig } from './cameraRig';
import { Avatar } from './avatar';
import { Bazooka } from './bazooka';
import { Furniture } from './furniture';
import { Race, bestTimeFor, formatTime } from './race';
import { Hud, SliderDef, ToggleDef } from './hud';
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
import { Graphics } from './graphics';
import { Effects, SpeedLines } from './fx';
import { compliment } from './compliments';

export type Mode = 'play' | 'orbit';

/** The furniture stands on its own little platform next to every level's start. */
const FURNITURE_PAD = { x: -4.5, top: 0.35, z: -3, size: 5 };
const LEVEL_KEY = 'parkour-range-level';           // remembers which level you were on
const MODE_KEY = 'parkour-range-mode';             // ...and Easy / Hard
const UNLOCK_KEY = 'parkour-range-unlocked-fps';   // unlocked frame rate on/off

/** What killed you, and what the message says. */
type DeathCause = 'fall' | 'spikes' | 'shot' | 'caught' | 'saw' | 'laser' | 'mine';
const DEATH_TITLE: Record<DeathCause, string> = { fall: 'Fell off!', spikes: 'Spiked!', shot: 'Shot!', caught: 'Caught!', saw: 'Sliced!', laser: 'Zapped!', mine: 'Boom!' };

/** After you're put back (a death or a restart): seconds before any enemy can attack. */
const RESPAWN_CALM = 2;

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
  readonly gfx: Graphics;
  readonly scenery: Scenery;
  readonly fx: Effects;
  private readonly speedLines = new SpeedLines();
  private readonly fxPos = new THREE.Vector3();
  readonly bindings = new Bindings();
  readonly menu: Menu;
  tutorial!: Tutorial;
  breakables!: Breakables;

  /** Every box the player collides with: the level, then the furniture once loaded. */
  boxes: Box[] = [];
  private furnitureBoxes: Box[] = [];
  /** Extra collision boxes always present (the furniture pad; the self-test adds a floor). */
  extraBoxes: Box[] = [];
  readonly spawn = new THREE.Vector3();
  /** Rocket jumps are allowed from these platforms only (the start of an orange-edged section). */
  private rocketFrom = new Set<number>();
  /** ...so right now, may blasts launch you? (set every step, from where you last stood) */
  rocketOk = true;
  private toldNoRockets = false;
  /** how many times a laser has hit the player (the self-test robot watches this) */
  laserHits = 0;
  /** indoors: how many times the safety net had to put the player back inside the building */
  escapes = 0;
  /** map levels: how many times spikes or a trap got the player (the self-test robot watches this) */
  spikeHits = 0;
    /** seconds left in which nothing can kill you (just after a respawn or restart) */
  private grace = 0;
  /** you died this step: dealt with at its end (see die) */
  private fallPending = false;
  /** the last error the game loop caught (it carries on: one bad frame mustn't freeze the game) */
  lastError: unknown = null;
  /** what the last death was, for its message ('fall' unless something set it just before) */
  deathCause: DeathCause = 'fall';
  /** how many times a turret shot or a drone hit the player (the robot watches this) */
  enemyHits = 0;
  /** indoors: how many times the player has fallen into a pit (the self-test robot watches this too) */
  pitFalls = 0;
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
    this.w.renderer.info.autoReset = false;               // (count draw calls over all the post-processing passes)
    this.atmosphere = new Atmosphere(this.w);
    this.gfx = new Graphics(this.w);
    this.gfx.onChange = () => { this.gfx.useMaterials(); this.applyDetail(); };
    this.scenery = new Scenery(this.w.scene);
    this.fx = new Effects(this.w.scene);
    const { scene, camera, physics, renderer } = this.w;

    this.player = new Player(new THREE.Vector3());
    this.rig = new CameraRig(camera);
    this.avatar = new Avatar(scene);
    this.landing = new LandingMarker(scene);
    this.bazooka = new Bazooka(scene, camera, physics, this.sound);
    // moving platforms, targets, crates etc. stop rockets too (one reused list: this runs every frame)
    const targets: Box[] = [];
    this.bazooka.extraTargets = () => {
      targets.length = 0;
      for (const s of this.level.systems) s.solidBoxes(targets);
      return targets;
    };
    this.bazooka.rocketJumps = () => this.rocketOk;
    this.bazooka.onNoRocketJump = () => {
      if (this.toldNoRockets) return;
      this.toldNoRockets = true;
      this.hud.message(this.level.map ? 'No rocket jumps here<small>only from an orange rocket spot</small>' : 'No rocket jumps here<small>only from a platform before an orange edge</small>');
    };
    this.bazooka.onExplode = (p) => {
      const d = p.distanceTo(this.player.pos);
      this.rig.addShake(0.22 * Math.max(0, 1 - d / 14));
      if (d < 14) this.pad.rumble(0.9 * (1 - d / 14));     // controller rumble
      if (this.breakables.blast(p, BAZOOKA.explosionRadius)) this.sound.crumble();   // smash cracked walls
      this.level.enemies.blast(p);                                                   // turrets, drones
      if (this.level.works.blast(p)) this.fx.burst(p, 30, 0xff4040, { spread: 4, up: 4, glow: 2.5, size: 0.16, life: 0.9, gravity: 6 });   // targets, crates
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
    this.setupEditor();
    this.applyDetail();
    this.setMode('play');
  }

  // -------------------------------------------------------------- levels ---

  /** A level made in the level editor (levelIndex -1 while it's being played). */
  customDef: LevelDef | null = null;
  /** The level being played: one of LEVELS, or the editor's. */
  get def(): LevelDef { return this.levelIndex < 0 && this.customDef ? this.customDef : LEVELS[this.levelIndex]; }
  /** Its name for the HUD and menus ("5-2 Wall Runs", or "My level: ..."). */
  label(): string { return this.levelIndex < 0 ? `My level: ${this.def.name}` : levelLabel(this.levelIndex); }

  /** Play a map from the level editor. */
  playCustom(name: string, map: MapDef): void {
    this.customDef = { id: `my-${name}`, name, signs: false, indoor: true, intro: () => ['Your own level.', 'Reach the green beacon!'], map };
    this.loadLevel(-1);
    this.showMenu('start');
  }

  /** Swap to another level: remove the old one, build the new one, start at its beginning. (-1 = the editor's level) */
  loadLevel(index: number): void {
    const { scene, physics } = this.w;
    if (this.level) { this.level.dispose(); this.tutorial.dispose(); this.breakables.dispose(); }
    this.advanceToken++;                                  // cancel any pending "next level"

    this.levelIndex = index;
    const custom = index < 0, def = this.def, look = custom ? WORLDS[4].first : index;   // (an editor level looks like World 5)
    this.atmosphere.setTheme(look, !this.testMode);       // each level has its own time of day
    // each world has two songs that take turns; expert levels a faster one, and the last level its own
    this.sound.setSong(custom ? songFor(4, Math.floor(Math.random() * 6), false, false)
      : songFor(worldOf(index), numberInWorld(index), !!def.extra, index === LEVELS.length - 1));
    setLevelLook(worldOf(look), isDarkSky(look));         // the world's colours (lighter on a dark sky)
    const theme = THEMES[Math.min(look, THEMES.length - 1)];
    this.scenery.setSky(theme.horizon, theme.bottom, theme.cloud);
    if (!this.testMode && !custom) try { localStorage.setItem(LEVEL_KEY, String(index)); } catch { /* ignore */ }
    document.getElementById('btn-back-editor')?.classList.toggle('hidden', !custom);
    applyDifficulty(this.difficulty);                     // Easy / Hard settings, before building
    this.hud.setPipCount(BAZOOKA.airBoosts);
    this.level = buildLevel(scene, physics, def, this.difficulty);
    this.breakables = new Breakables(scene, physics, this.level.breakables);
    this.breakables.onChange = () => this.rebuildBoxes();
    this.level.clockwork.onCrumble = () => this.sound.crack();
    this.level.enemies.onHit = (by) => {                   // shot by a turret / hit by a drone, saw or chaser
      this.enemyHits++;
      if (this.testMode) return;
      this.deathCause = by === 'shot' ? 'shot' : by === 'saw' ? 'saw' : by === 'mine' ? 'mine' : 'caught';
      this.rig.addShake(0.2);
      this.fx.burst(this.fxPos.set(this.player.pos.x, this.player.pos.y + 1, this.player.pos.z), 20, 0xff6020, { spread: 3, up: 3, glow: 3, size: 0.18, life: 0.6, gravity: 8 });
      this.race.onFall();
    };
    this.level.enemies.onDestroyed = (p) => {
      this.sound.crumble();
      this.fx.burst(this.fxPos.copy(p), 34, 0xff8030, { spread: 5, up: 4, glow: 3, size: 0.2, life: 0.9, gravity: 8 });
    };
    this.level.enemies.onFire = () => this.sound.click();
    this.level.enemies.onBoom = (p) => {                  // a mine going off
      this.sound.explosion(p.distanceTo(this.player.pos));
      this.fx.burst(this.fxPos.copy(p), 40, 0xff8030, { spread: 6, up: 5, glow: 3, size: 0.22, life: 0.8, gravity: 8 });
    };
    this.level.enemies.onDamaged = (p) => { this.sound.clank(); this.fx.burst(this.fxPos.copy(p), 16, 0xffc040, { spread: 3, up: 3, glow: 3, size: 0.14, life: 0.5, gravity: 10 }); };
    this.level.clockwork.onLaserHit = () => {
      this.laserHits++;
      this.deathCause = 'laser';
      this.rig.addShake(0.15);
      this.race.onFall();                                   // a laser counts as falling off
    };
    const g = this.level.gadgets, wk = this.level.works;
    const at = (dy = 0.05): THREE.Vector3 => this.fxPos.set(this.player.pos.x, this.player.pos.y + dy, this.player.pos.z);
    g.onPad = () => { this.sound.boing(); this.rig.addShake(0.05); this.rig.addFovKick(7); this.fx.burst(at(), 26, 0x3dff9a, { spread: 3, up: 5, glow: 2.5, size: 0.2, life: 0.7 }); };
    g.onStrip = () => { this.sound.whoosh(); this.rig.addFovKick(10); this.fx.burst(at(), 14, 0xffd23a, { spread: 2, up: 1, glow: 2.2, life: 0.4 }); };
    g.onRail = () => { this.sound.grind(); this.rig.addFovKick(4); this.fx.burst(at(), 16, 0xffa040, { spread: 3, up: 2, glow: 3, size: 0.12, life: 0.4, gravity: 12 }); };
    wk.onTargetHit = () => this.sound.ding();
    wk.onGate = (x, y, z) => {                             // a gate sinks / a bridge rises: dust and sparks where it is
      this.sound.clank();
      this.fx.burst(this.fxPos.set(x, y, z), 26, 0xb8b0a0, { spread: 3.5, up: 2, size: 0.35, life: 0.9, gravity: 1, ring: true });
      this.fx.burst(this.fxPos.set(x, y, z), 14, 0xffc040, { spread: 4, up: 4, glow: 3, size: 0.12, life: 0.5, gravity: 12 });
    };
    wk.onCrate = () => this.sound.clank();
    this.rebuildBoxes();

    // start at the back of the first platform, facing the way the level goes (a map level says where)
    if (this.level.spawn) {
      this.spawn.copy(this.level.spawn.pos);
      this.spawnYaw = this.level.spawn.yaw;
    } else {
      const p0 = this.level.platforms[0], s0 = this.level.segments[0];
      const hf = (Math.abs(s0.fx) > 0.5 ? p0.maxX - p0.minX : p0.maxZ - p0.minZ) / 2;
      this.spawn.set(p0.x - s0.fx * (hf - 1), p0.top, p0.z - s0.fz * (hf - 1));
      this.spawnYaw = Math.atan2(-s0.fx, -s0.fz);
    }
    // map levels: spikes and traps are like falling off; signs pop up their tip when you get near
    const map = this.level.map;
    if (map) {
      map.onHit = () => {
        this.spikeHits++;
        if (this.testMode) return;
        this.deathCause = 'spikes';
        this.rig.addShake(0.2);
        this.fx.burst(this.fxPos.set(this.player.pos.x, this.player.pos.y + 0.3, this.player.pos.z), 18, 0xff3030, { spread: 2.5, up: 3, glow: 2.5, size: 0.16, life: 0.5, gravity: 10 });
        this.race.onFall();
      };
      map.onTip = (title, text) => this.hud.tip(title, text);
    }

    this.rocketFrom = new Set(this.level.segments
      .filter((s) => s.type === 'rocketClimb' || s.type === 'rocketDouble' || s.type === 'rocketGap').map((s) => s.from.index));
    this.toldNoRockets = false;
    this.race = new Race(this.level, this.difficulty.id);
    this.race.onMessage = (html, finish) => this.hud.message(html, finish);
    // (a death is only noted here, and dealt with at the end of the step, once everything has moved:
    //  putting you back in the middle of, say, the turrets' shots moving would pull the shots out from under them)
    this.race.onFall = () => { if (!this.testMode) this.fallPending = true; };
    this.race.onFinish = () => this.levelComplete();
    this.race.onSkip = (n) => {                            // skipped a platform: a punny compliment
      if (this.testMode) return;
      const c = compliment(n);
      this.hud.message(`${c.title}<small>${c.sub}</small>`);
      this.sound.ding();
    };
    this.race.record = !this.testMode;
    this.tutorial = new Tutorial(scene, this.level, (a) => this.input.label(a), this.difficulty.autoSprint);
    this.tutorial.onTip = (title, text) => this.hud.tip(title, text);

    // overview camera: far enough back to see the whole level, looking across its long side
    const c = this.level.bounds.getCenter(new THREE.Vector3());
    this.scenery.setWorld(worldOf(look), c, this.level.bounds.getSize(new THREE.Vector3()).length() / 2);   // gears, turbines, cranes far away
    const size = this.level.bounds.getSize(new THREE.Vector3());
    const radius = Math.max(10, size.length() / 2);
    const dist = radius / Math.tan((55 * Math.PI) / 360) * 0.85;            // (the overview uses a 55° lens)
    const wide = size.x >= size.z;                         // longer along x: look from the z side (and the other way)
    this.home.target.copy(c);
    this.home.pos.set(c.x + dist * (wide ? 0.3 : 0.8), c.y + dist * 0.55, c.z + dist * (wide ? 0.8 : 0.3));
    this.restartRun();
    this.refreshLevelList();
    this.gfx.useMaterials();                               // fast mode: simple materials
    this.applyDetail();                                   // potato mode: hide the extras again (the new sky turned stars on)
    if (!this.testMode) this.gfx.warmUp();                 // compile the new level's shaders now, not mid-jump
  }

  /** You died (or fell): say how, and put you back. */
  private die(): void {
    // (just put back: spikes and enemies can't get you yet; falling off always counts)
    if (this.grace > 0 && this.deathCause !== 'fall') { this.deathCause = 'fall'; return; }
    this.grace = 0.6;
    // say what it was (spikes, a turret, a chaser...), not always "fell off"
    const cause = this.deathCause;
    this.deathCause = 'fall';
    const title = DEATH_TITLE[cause];
    this.sound.death();
    if (this.difficulty.respawnOnLastPlatform && this.race.lastSafe > 0) {
      this.respawnOnPlatform(this.race.lastSafe);       // Easy: back to the last platform you stood on
      this.hud.message(`${title}<small>back to the last ${this.level.map ? 'checkpoint' : 'platform'}</small>`);
    } else if (this.race.lastCheckpoint > 0) {
      this.respawnOnPlatform(this.race.lastCheckpoint); // Hard: back to the last checkpoint
      this.hud.message(`${title}<small>back to the checkpoint</small>`);
    } else {
      this.hud.message(`${title}<small>back to the start</small>`);
      this.restartRun();
    }
  }

  /** An error in the game loop: logged (once per kind of error), and the game carries on. */
  private reportError(e: unknown): void {
    const first = String(this.lastError) !== String(e);
    this.lastError = e;
    if (first) { console.error('Parkour Range: a frame failed (the game carries on)', e); }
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
    if (this.levelIndex < 0) this.showMenu('start');
  }

  /** Easy mode: put the player back on a platform after a fall, facing the next one. */
  respawnOnPlatform(index: number): void {
    // never onto a cracked floor or blinking block (it may be gone), a bridge or crate (it may move),
    // or a jump pad (it would launch you): walk back to one that stays
    const unsafe = (q: typeof this.level.platforms[number]): boolean =>
      (!!q.mover && q.mover.kind !== 'move') || !!q.works || q.gadget === 'pad';
    while (index > 0 && unsafe(this.level.platforms[index])) index--;
    for (const s of this.level.systems) s.restoreFrom(index);   // cracked floors, targets, gates and crates ahead come back
    const p = this.level.platforms[index], next = this.level.platforms[index + 1] ?? p;
    this.clearFireQueue();
    const at = new THREE.Vector3(p.x, p.top, p.z);
    // lasers or brick walls on this platform: start at its near end, before them
    const seg = this.level.segments.find((s) => s.from === p);
    if (seg?.lasers || seg?.breaks || seg?.gate || seg?.crate) {
      const hf = (Math.abs(seg.fx) > 0.5 ? p.maxX - p.minX : p.maxZ - p.minZ) / 2;
      at.x -= seg.fx * (hf - 0.6); at.z -= seg.fz * (hf - 0.6);
    }
    this.player.teleport(at);
    this.player.grounded = true;
    this.level.map?.resetSafeSpot(at);
    if (!this.testMode) this.level.enemies.calmFrom(at, RESPAWN_CALM);
    this.rocketOk = this.rocketFrom.has(index);
    this.race.respawned(index);                             // (no "skip" for being put back somewhere)
    this.rig.setLook(p.yaw !== undefined ? p.yaw : next === p ? this.spawnYaw : Math.atan2(-(next.x - p.x), -(next.z - p.z)), 0);
  }

  private refreshLevelList(): void {
    this.refreshMyLevels();
    this.menu.setModes(this.difficulty.id, this.difficulty.blurb, (id) => { this.setDifficulty(id); this.showMenu('start'); });
    this.menu.setLevels(LEVELS.map((d, i) => {
      const best = bestTimeFor(d.id, this.difficulty.id);
      return { name: d.name, best: best !== null ? formatTime(best) : null, done: best !== null, current: i === this.levelIndex,
        num: levelLabel(i).split(' ')[0], world: WORLDS[worldOf(i)].first === i ? WORLDS[worldOf(i)].name : undefined };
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
    if (this.levelIndex < 0) {                              // the editor's level: play it again, or back to the editor
      const done = state === 'complete';
      this.menu.show(this.label(), done ? `Finished in ${formatTime(this.race.time)}!` : intro, done ? 'Play again' : state === 'paused' ? 'Resume' : 'Play');
      this.menuAction = done ? () => { this.restartRun(); this.play(); } : () => this.play();
      return;
    }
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
      this.menu.show(this.label(), intro, state === 'paused' ? 'Resume' : 'Play');
      this.menuAction = () => this.play();
    }
  }

  /** Finished the level: show the time, then go straight on to the next level.
   *  After the last level the menu opens. */
  private levelComplete(): void {
    if (this.testMode && !this.autoAdvanceInTests) return;
    if (this.levelIndex < 0) { this.input.unlock(); this.input.virtualPlaying = false; this.showMenu('complete'); return; }   // (the editor's level)
    const token = this.advanceToken;
    const last = this.levelIndex >= LEVELS.length - 1;
    const newWorld = !last && worldOf(this.levelIndex + 1) !== worldOf(this.levelIndex);
    if (newWorld) this.hud.message(`${WORLDS[worldOf(this.levelIndex)].name} complete! ${formatTime(this.race.time)}<small>next: ${WORLDS[worldOf(this.levelIndex + 1)].name}</small>`, true);
    else if (!last) this.hud.message(`Level complete! ${formatTime(this.race.time)}<small>next: ${LEVELS[this.levelIndex + 1].name}</small>`, true);
    setTimeout(() => {
      if (token !== this.advanceToken || this.mode !== 'play') return;   // you switched level meanwhile
      if (last) { this.input.unlock(); this.showMenu('complete'); return; }
      this.loadLevel(this.levelIndex + 1);
      this.hud.message(newWorld ? `${WORLDS[worldOf(this.levelIndex)].name}<small>${levelLabel(this.levelIndex)}</small>` : levelLabel(this.levelIndex));
    }, last ? 1800 : 1200);
  }

  /** Self-test only (map levels): after the robot resets a section, put back what it has done so far. */
  robotCarry: (() => void) | null = null;

  /** Self-test only: let it check the automatic level switch. */
  autoAdvanceInTests = false;

  // ---------------------------------------------------------------- loop ---

  /**
   * Unlocked frame rate: instead of drawing once per screen refresh (requestAnimationFrame), draw
   * again as soon as the last frame is done. The screen still only SHOWS as many frames as it
   * refreshes, but the game reacts sooner (less input lag) and the FPS counter shows what the
   * computer can really do. Uses more power. Back to normal while the tab is hidden.
   */
  unlocked = ((): boolean => { try { return localStorage.getItem(UNLOCK_KEY) === '1'; } catch { return false; } })();
  private readonly tick = new MessageChannel();
  private running = false;
  private chaining = false;                                 // (only ever one unlocked loop at a time)

  start(): void {
    this.running = true;
    this.tick.port1.onmessage = () => this.unlockedFrame();
    this.applyFrameLimit();
    document.addEventListener('visibilitychange', () => this.applyFrameLimit());
  }

  setUnlocked(on: boolean): void {
    this.unlocked = on;
    try { localStorage.setItem(UNLOCK_KEY, on ? '1' : '0'); } catch { /* fine */ }
    this.applyFrameLimit();
  }

  private applyFrameLimit(): void {
    if (!this.running) return;
    const free = this.unlocked && !document.hidden;
    this.w.renderer.setAnimationLoop(free ? null : () => this.frame());
    if (free && !this.chaining) { this.chaining = true; this.tick.port2.postMessage(0); }
  }

  private unlockedFrame(): void {
    if (!this.unlocked || document.hidden) { this.chaining = false; return; }   // (back on the normal loop)
    this.frame();
    this.tick.port2.postMessage(0);                         // next frame straight away (lets the browser handle input in between)
  }

  frame(): void {
    const dt = Math.min(this.clock.getDelta(), SIM.maxFrameTime);
    // (an error in one frame is reported, not allowed to stop the loop: the game would freeze)
    try {
      this.pad.update(dt, this.paused || this.menu.visible);
      this.advance(dt);
    } catch (e) { this.reportError(e); this.acc = 0; }
    try { this.render(dt); } catch (e) { this.reportError(e); }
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
      this.grace = Math.max(0, this.grace - dt);
      const inp = this.botInput ?? this.readInput();
      this.level.enemies.progress = Math.max(this.race.lastSafe, this.race.furthest);   // enemies wake when you get to them
      // clockwork, gadgets and works move first (they may carry, push or launch the player)
      for (const s of this.level.systems) s.step(dt, this.player);
      this.player.update(dt, inp, this.boxes);
      // indoors: never out of the building (a safety net), and falling into a pit is a fall
      if (this.level.rooms?.contain(this.player.pos, this.player.vel, PLAYER.radius)) this.escapes++;
      if (this.level.map?.contain(this.player)) this.escapes++;
      if (this.level.rooms?.fellIn(this.player.pos)) this.pitFall();
      this.handleFire(dt);
      this.race.update(dt, this.player);
      this.updateRocketOk();
      this.tutorial.update(this.race.standingOn(this.player));
      const ev = this.player.events;
      if (ev.landed) this.sound.land(ev.landed);
      // dust when you land hard or jump; sparks while grinding
      if (!this.testMode) {
        const p = this.player.pos;
        if (ev.landed > 7) this.fx.burst(this.fxPos.set(p.x, p.y + 0.05, p.z), Math.min(22, Math.round(ev.landed)), 0xc8ccd8, { spread: 2.4, up: 0.8, size: 0.26, life: 0.55, gravity: 1, ring: true });
        if (ev.jumped && this.player.grounded === false && this.player.horizontalSpeed() > 4) this.fx.burst(this.fxPos.set(p.x, p.y + 0.05, p.z), 6, 0xc8ccd8, { spread: 1.2, up: 0.5, size: 0.2, life: 0.35, gravity: 1 });
        if (this.player.grinding && Math.random() < 0.5) this.fx.burst(this.fxPos.set(p.x, p.y, p.z), 1, 0xffa040, { spread: 2.5, up: 2, glow: 3, size: 0.1, life: 0.3, gravity: 14 });
      }
      if (ev.jumped || ev.airJumped || ev.wallJumped) this.sound.jump();
    }
    this.bazooka.step(dt, this.player, this.furniture.bodies);
    if (this.fallPending) { this.fallPending = false; if (this.mode === 'play') this.die(); }
    // the physics engine only moves the furniture: once every piece has settled (gone to sleep),
    // skip it entirely until a blast wakes something up (rockets use raycasts, which don't need it)
    if (this.furniture.awake()) {
      this.w.physics.step(dt);
      this.furniture.sync();
      this.furniture.resetFallen(-30);
    }
  }

  /** Fell into a pit indoors: a fall like any other. */
  private pitFall(): void {
    this.pitFalls++;
    if (this.testMode) return;
    this.race.onFall();
  }


  /** Potato mode hides the extras (scenery, clouds, particles, aim arc) and looks less far. */
  applyDetail(): void {
    const full = this.gfx.quality !== 'potato', outdoors = !this.level?.def.indoor;
    this.atmosphere.setDetail(full, outdoors);
    this.scenery.setVisible(full && outdoors);              // (indoors you can't see it anyway: don't draw it)
    this.fx.enabled = full;
    this.bazooka.showArc = full;
    const fog = this.w.scene.fog as THREE.Fog;
    fog.near = full ? 70 : 40; fog.far = full ? 230 : 150;       // a closer haze hides how little is drawn far away
    if (this.level?.map) { fog.near = 22; fog.far = full ? 120 : 100; }   // map levels: a murky haze down the long halls
    this.gfx.setBloom(this.level?.map ? 0.12 : 0.6);             // (indoors: hardly any glow: no glare off the lamps)
    this.w.camera.far = full ? 600 : 520;                         // (the sky dome sits at 500, so it must stay inside)
    this.w.camera.updateProjectionMatrix();
  }

  /** Rocket jumps: allowed from a platform that starts an orange section, or off the course (the furniture pad). */
  private updateRocketOk(): void {
    const p = this.player;
    if (!p.grounded) return;                                 // in the air: whatever it was when you left the ground
    const map = this.level.map;
    if (map) { this.rocketOk = true; return; }               // map levels: rocket-jump anywhere
    const on = this.race.standingOn(p);
    if (on >= 0) { this.rocketOk = this.rocketFrom.has(on); return; }
    for (const b of this.extraBoxes) {                       // the furniture pad (and the self-test's floor)
      if (Math.abs(p.pos.y - b.maxY) < 0.03 && p.pos.x > b.minX && p.pos.x < b.maxX && p.pos.z > b.minZ && p.pos.z < b.maxZ) { this.rocketOk = true; return; }
    }
    for (const b of this.furnitureBoxes) {
      if (Math.abs(p.pos.y - b.maxY) < 0.03 && p.pos.x > b.minX - 0.3 && p.pos.x < b.maxX + 0.3 && p.pos.z > b.minZ - 0.3 && p.pos.z < b.maxZ + 0.3) { this.rocketOk = true; return; }
    }
    // anything else (a crate, a gate...): keep what it was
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
      // (third person, but the camera is squeezed right up to your head by a wall or the ceiling: show it as first person)
      const outside = this.rig.thirdPerson && this.rig.back > 0.9;
      this.avatar.update(dt, this.player, this.renderPos, this.rig.yaw, outside);
      this.bazooka.viewModel.visible = !outside;
      if (this.difficulty.landingRing) this.landing.update(this.player, this.renderPos, this.boxes, this.level.platforms);
      else this.landing.hide();
      this.rig.eye(this.player, this.renderPos, this.eye);
      this.bazooka.updateAim(this.eye, this.rig.forward(this.aim), this.player, true);
      this.hud.setAirBoosts(this.player.airBoosts, this.player.grounded, this.rocketOk);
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
    for (const s of this.level.systems) s.render(dt);
    this.level.enemies.face(this.renderPos);
    this.fx.update(dt);
    this.scenery.update(dt, camera);
    this.speedLines.update(dt, this.player.horizontalSpeed(), this.mode === 'play' && !this.paused && !this.rig.thirdPerson);
    this.hud.setCooldown(1 - this.bazooka.cooldownLeft / BAZOOKA.cooldown);
    this.hud.update(dt, {
      speed: this.player.horizontalSpeed(),
      tag: this.player.grinding ? 'GRIND' : this.player.wallActive ? 'WALL RUN' : this.player.sliding ? 'SLIDE' : this.player.crouching ? 'crouch' : !this.player.grounded ? 'air' : '',
      time: this.race.time,
      level: `${this.difficulty.name} · ${this.label()}`,
      platform: this.level.map
        ? `CHECKPOINT ${Math.min(this.race.furthest, this.level.platforms.length - 2)} / ${this.level.platforms.length - 2}`
        : `PLATFORM ${Math.max(this.race.lastSafe, this.race.furthest)} / ${this.level.platforms.length - 1}${this.race.skips ? ` · ${this.race.skips} SKIPPED` : ''}`,
      best: this.race.best,
      debug: this.debugText(),
    });

    void renderer; void scene;
    if (this.mode === 'play' && !this.paused && !this.testMode) this.gfx.adapt(dt);   // fewer pixels if the computer can't keep up
    renderer.info.reset();
    this.gfx.render();                                     // (post-processing on High quality, see graphics.ts)
  }

  private debugText(): string {
    const p = this.player, i = this.w.renderer.info;
    return [
      `fps ${this.fps.toFixed(0)}  draw calls ${i.render.calls}  triangles ${i.render.triangles}  graphics ${this.gfx.quality} x${this.gfx.pixelRatio.toFixed(2)}`,
      `pos ${p.pos.x.toFixed(2)} ${p.pos.y.toFixed(2)} ${p.pos.z.toFixed(2)}   vel ${p.vel.x.toFixed(2)} ${p.vel.y.toFixed(2)} ${p.vel.z.toFixed(2)}`,
      `grounded ${p.grounded}  slide ${p.sliding}  wall ${p.wallActive}  crouch ${p.crouching}  cooldown ${this.bazooka.cooldownLeft.toFixed(2)}`,
    ].join('\n');
  }

  // ------------------------------------------------------ modes / respawn ---

  setMode(mode: Mode): void {
    this.mode = mode;
    const play = mode === 'play';
    this.level.rooms?.setOverview(!play);                    // indoors: see in from above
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
    this.fallPending = false;
    this.clearFireQueue();
    this.grace = 0.6;
    this.breakables?.restoreAll();                       // walls come back on a restart
    for (const s of this.level.systems) s.reset();        // clocks to 0, floors back, gates shut, crates home
    this.tutorial?.reset();
    this.race.reset();
    this.rocketOk = this.rocketFrom.has(0);
    this.player.teleport(this.spawn);
    this.player.grounded = true;
    this.level.map?.resetSafeSpot(this.spawn);          // (the safety net starts from here, not the map's corner)
    if (!this.testMode) this.level.enemies.calmFrom(this.spawn, RESPAWN_CALM);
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

  // ------------------------------------------------------------- editor ---

  /** The level editor, and the menu's "Level editor" / "My levels" / "Back to the editor". */
  readonly editor = new Editor();

  private setupEditor(): void {
    const openEditor = (): void => {
      this.menu.hide();
      this.input.unlock(); this.input.virtualPlaying = false;
      this.input.suspended = true;
      this.editor.open();
    };
    this.editor.onPlay = (name, map) => { this.input.suspended = false; this.playCustom(name, map); };
    this.editor.onClose = () => { this.input.suspended = false; this.showMenu('start'); };
    const btn = (id: string, fn: () => void): void => {
      const b = document.getElementById(id) as HTMLButtonElement;
      b.tabIndex = -1;
      b.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
    };
    btn('btn-editor', openEditor);
    btn('btn-back-editor', openEditor);
  }

  /** "My levels" in the menu: the levels saved in the editor. */
  private refreshMyLevels(): void {
    const box = document.getElementById('menu-mylevels'), title = document.getElementById('my-levels-title');
    if (!box || !title) return;
    const mine = loadMyLevels(), names = Object.keys(mine);
    title.classList.toggle('hidden', !names.length);
    box.innerHTML = '';
    for (const name of names) {
      const b = document.createElement('button');
      b.tabIndex = -1; b.className = 'level' + (this.levelIndex < 0 && this.def.name === name ? ' current' : '');
      b.setAttribute('data-capture-ignore', '');
      b.innerHTML = `<span class="num">★</span><span class="name"></span><span class="best"></span>`;
      (b.querySelector('.name') as HTMLElement).textContent = name;
      b.addEventListener('click', (e) => { e.stopPropagation(); this.playCustom(name, mine[name]); });
      box.append(b);
    }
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
      { label: 'Graphics (0 = potato, 1 = fast, 2 = high)', min: 0, max: 2, step: 1, get: () => ['potato', 'low', 'high'].indexOf(this.gfx.quality),
        set: (v) => this.gfx.setQuality((['potato', 'low', 'high'] as const)[Math.round(v)]) },
    ];
    const toggles: ToggleDef[] = [
      { label: 'Show framerate (FPS)', get: () => this.hud.showFps, set: (on) => this.hud.setShowFps(on) },
      { label: 'Unlock frame rate (less input lag, more power)', get: () => this.unlocked, set: (on) => this.setUnlocked(on) },
    ];
    this.hud.buildSettings(sliders, toggles);
  }

  private setGravityScale(s: number): void {
    this.gravityScale = s;
    PLAYER.gravityUp = this.gravityBase.up * s;
    PLAYER.gravityDown = this.gravityBase.down * s;
    this.w.physics.gravity.set(0, -9.82 * s, 0);
    for (const b of this.furniture.bodies) b.wakeUp();
  }
}
