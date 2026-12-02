// ============================================================================
// tutorial.ts — teach the game while you play.
//
// A sign stands beside the FIRST obstacle of each kind, explaining that one
// mechanic. When you step onto the platform before it, the same tip also
// appears on screen for a few seconds. Text always uses the player's current
// keys (see bindings.ts), so rebinding a key updates the signs.
// ============================================================================

import * as THREE from 'three';
import { Action } from './bindings';
import { Level, Platform, SegmentType } from './level';

interface Tip {
  title: string;
  /** easy = Easy mode (sprint is automatic, so don't talk about holding it) */
  lines: (k: (a: Action) => string, easy: boolean) => string[];
}

/** One tip per kind of obstacle. `k('jump')` = the player's key for jump. */
const TIPS: Record<SegmentType, Tip> = {
  run: { title: 'Gaps', lines: (k, easy) => [
    easy ? `Run and press ${k('jump')} at the edge.` : `Sprint (${k('sprint')}) and jump (${k('jump')}) at the edge.`,
    `Press ${k('jump')} again in the air to double jump.`] },
  slide: { title: 'Slide', lines: (k) => [
    `Sprint, then press ${k('slide')} to slide under the red bars.`,
    `Jump out of a slide to keep its speed.`] },
  wallRun: { title: 'Wall run', lines: (k, easy) => [
    easy ? 'Jump alongside the wall to run on it.' : `Hold ${k('sprint')} and jump alongside the wall to run on it.`,
    `A WALL arrow shows when it's in reach. ${k('jump')} jumps off.`] },
  climb: { title: 'Double jump', lines: (k) => [
    `Too high for one jump? Jump, then press`,
    `${k('jump')} again near the top to double jump.`] },
  staggered: { title: 'Wall to wall', lines: (k) => [
    `Run the right wall. Near its end press ${k('jump')} to leap to the left wall.`,
    `Between two long walls, keep jumping from wall to wall. ${k('quickTurn')} = turn 180°.`] },
  zigzag: { title: 'Wall jumps', lines: (k) => [
    `On a wall, ${k('jump')} throws you to the other wall.`,
    `Keep bouncing between them. ${k('quickTurn')} = turn 180°.`] },
  beam: { title: 'Balance', lines: (_k, easy) => [
    easy ? 'A narrow beam: walk straight and jump at the end.' : 'A narrow beam: let go of sprint for more control.',
    `Fall off anywhere and the level restarts.`] },
  rocketClimb: { title: 'Rocket jump', lines: (k) => [
    `Orange edge ahead = rocket jumps work here (and only here).`,
    `Jump, look straight down and fire (${k('fire')}) to rocket jump.`] },
  breakWall: { title: 'Breakable walls', lines: (k) => [
    `Cracked brick walls block the way.`,
    `Shoot them with the bazooka (${k('fire')}) to smash through!`] },
  rocketDouble: { title: 'Double rocket jump', lines: (k) => [
    `Too far for one rocket jump! Rocket jump, then at the`,
    `top look down and fire (${k('fire')}) again for a boost.`] },
  moving: { title: 'Moving platforms', lines: (k) => [
    'Wait for it to come close, then jump.',
    `You ride along while you stand on it. ${k('jump')} to jump off.`] },
  lift: { title: 'Lifts', lines: (k) => [
    `Lifts go up and down. Jump on (${k('jump')}) at the bottom,`,
    'ride it up, and jump off at the top.'] },
  crumble: { title: 'Cracked floors', lines: () => [
    'Cracked floors fall soon after you land.',
    'Keep moving!'] },
  blink: { title: 'Blinking blocks', lines: () => [
    'Blue blocks blink on and off. When one flickers it is about to vanish.',
    'Jump while it is solid.'] },
  laser: { title: 'Lasers', lines: (k) => [
    'Red lasers knock you off.',
    `Low ones: ${k('jump')} over them. High ones: ${k('slide')} under them.`] },
  slideJump: { title: 'Slide jump', lines: (k) => [
    `Slide (${k('slide')}) toward the edge and jump out of the slide:`,
    `you keep the slide's speed and fly further. Double jump at the top!`] },
  pad: { title: 'Jump pads', lines: (k) => [
    'Green pads launch you high into the air.',
    `Steer onto the high platform, and double jump (${k('jump')}) if you need more.`] },
  boost: { title: 'Speed strips', lines: (k) => [
    'Yellow arrows fire you forward at top speed.',
    `Jump (${k('jump')}) off the end to fly much further than normal.`] },
  rail: { title: 'Grind rails', lines: (k) => [
    `Jump onto the rail and you slide along it fast.`,
    `Press ${k('jump')} near its end to jump off (and again to double jump).`] },
  wind: { title: 'Wind', lines: () => [
    'Wind pushes you sideways while you are in the air.',
    'Steer against it (watch the streaks) to land on the platform.'] },
  updraft: { title: 'Updrafts', lines: (k) => [
    `Jump into the column of rising air and let go of ${k('forward')}:`,
    'it carries you up. At the top, move onto the high platform.'] },
  gate: { title: 'Targets', lines: (k) => [
    'A metal gate blocks the way.',
    `Shoot its red and white target (${k('fire')}) to open it.`] },
  bridge: { title: 'Bridges', lines: (k) => [
    `No platform yet! Shoot the target (${k('fire')}):`,
    'a bridge slides up into place. Some only stay for a few seconds.'] },
  stairs: { title: 'Stairs', lines: () => [
    'Just run up (or down) the stairs:',
    'no need to jump.'] },
  fan: { title: 'Fans', lines: (k) => [
    'The big fan blows you BACK while you are in the air.',
    `Run hard and double jump (${k('jump')}) to make it across.`] },
  crusher: { title: 'Crushers', lines: (k) => [
    'Crushers slam down from the ceiling!',
    `Wait for one to rise, then run (or slide: ${k('slide')}) underneath.`] },
  timedDoor: { title: 'Timed doors', lines: () => [
    'These doors open and close on their own.',
    'Time your run so it is open when you get there.'] },
  ceiling: { title: 'Low ceiling', lines: () => [
    'Mind your head! Jump too high and you bump',
    'the ceiling and fall short. Keep your jumps low.'] },
  plate: { title: 'Pressure plates', lines: () => [
    'Step on the plate and the door opens. Step off and it shuts again',
    'a few seconds later (the plate blinks). Run for it!'] },
  plateCrate: { title: 'Heavy lifting', lines: () => [
    'This plate shuts its door the moment you step off.',
    'Push the crate onto it: crates never get tired!'] },
  switch: { title: 'Two-way switches', lines: () => [
    'Red switches raise red things but LOWER blue ones, and blue does the opposite.',
    'Cross what the first one raised BEFORE you shoot the other!'] },
  crateClimb: { title: 'Crates', lines: () => [
    'Too high to reach? Walk into the crate to push it to the edge,',
    'then jump onto the crate and double jump up from there.'] },
  crane: { title: 'Crane crates', lines: (k) => [
    `Shoot the hanging crate (${k('fire')}) to send it sliding out over the gap,`,
    'then use it as a stepping stone.'] },
  rocketGap: { title: 'Air shots', lines: (k) => [
    `Rocket jump from the edge (jump, aim down, ${k('fire')}),`,
    `then use your 2nd air shot to go further. Watch the ring.`] },
};

interface Placed { platform: Platform; tip: Tip; mesh: THREE.Mesh; post: THREE.Mesh; tex: THREE.CanvasTexture; canvas: HTMLCanvasElement; }

const W = 1024, H = 480;
/** sign board size (metres) */
const BOARD_W = 3.8, BOARD_H = BOARD_W * H / W;

/** A switchback: the way on is back the way you came. */
const UTURN_TIP: Tip = { title: 'Dead end? Turn round!', lines: (k) => [
  `Quick turn (${k('quickTurn')}) spins you 180°.`,
  'Then wall-run back along the OTHER wall to the ledge and its door.'] };

/** Turrets and drones (any segment can have them). */
const ENEMY_TIP: Tip = { title: 'Security!', lines: (k) => [
  'Turrets wake up and shoot when you get close; drones patrol the gaps.',
  `Getting hit counts as a fall. Blow them up first (${k('fire')})!`] };

export class Tutorial {
  private readonly placed: Placed[] = [];
  private lastPlatform = -1;
  /** Called with (title, text) when a tip should appear on screen. */
  onTip: (title: string, text: string) => void = () => {};

  private readonly indoor: boolean;

  constructor(private scene: THREE.Scene, level: Level, private label: (a: string) => string, private easy = false) {
    this.indoor = !!level.def.indoor;
    const seen = new Set<string>();
    const used = new Set<number>();             // one sign per platform (no overlapping signs)
    const add = (platform: Platform, kind: string, tip: Tip, fx: number, fz: number, side: number): void => {
      if (seen.has(kind) || used.has(platform.index)) return;   // taken: use the next obstacle of this kind
      if (level.def.skipSigns?.includes(kind as SegmentType)) return;
      if (platform.mover || platform.works) return;              // it moves or vanishes: a sign can't stand there
      seen.add(kind);
      used.add(platform.index);
      this.placed.push(this.makeSign(scene, platform, tip, fx, fz, side));
    };
    // the level's own welcome sign on the start pad...
    const first = level.segments[0];
    if (!first) { this.refresh(); return; }                  // (a map level has its own signs: tilemap.ts)
    add(level.platforms[0], 'start', { title: level.def.name, lines: (k, easy) => level.def.intro(k as (a: string) => string, easy) }, first.fx, first.fz, -1);
    // ...and one beside the first obstacle of each kind (except in the final level)
    if (level.def.signs) {
      for (const s of level.segments) {
        add(s.from, s.type, TIPS[s.type], s.fx, s.fz, s.side ? -s.side : -1);
        if (s.uturn) add(s.from, 'uturn', UTURN_TIP, s.fx, s.fz, -1);
        // security: a warning sign here, or on the floor before or after (if this one already has a sign)
        if (s.enemies?.length && !seen.has('enemies')) {
          const before = level.segments.find((x) => x.to === s.from);
          for (const p of [s.from, before?.from, s.to]) if (p && !seen.has('enemies')) add(p, 'enemies', ENEMY_TIP, s.fx, s.fz, -1);
        }
      }
    }
    this.refresh();
  }

  /** The platforms that have a sign (for the self-test). */
  get signPlatforms(): Platform[] { return this.placed.map((p) => p.platform); }
  /** Signs shown (for the self-test). */
  get count(): number { return this.placed.length; }
  /** All sign text (for the self-test). */
  get allText(): string { return this.placed.map((p) => `${p.tip.title}: ${this.text(p.tip)}`).join('\n'); }

  /** the control's name for the current input (keyboard key, controller button or touch button) */
  private key = (a: Action): string => this.label(a);
  private text(tip: Tip): string { return tip.lines(this.key, this.easy).join(' '); }

  /**
   * A big sign on a post off to the side of the route, about 6 m ahead of where you land on the
   * platform, turned to face you. It's in view while you look where you're going, and never blocks
   * a jump (or hides behind a gate further along).
   */
  private makeSign(scene: THREE.Scene, p: Platform, tip: Tip, fx: number, fz: number, side: number): Placed {
    const alongX = Math.abs(fx) > 0.5;
    const hf = (alongX ? p.maxX - p.minX : p.maxZ - p.minZ) / 2;
    const hr = (alongX ? p.maxZ - p.minZ : p.maxX - p.minX) / 2;
    const rx = -fz, rz = fx;
    // where you'll be when you read it: just onto the platform. The sign stands about 6 m ahead of
    // that (before any gate or crate further along), off to the side so it's never in the way.
    const readAt = -hf + 1;
    // (indoors the floor reaches the walls: the sign hangs ON the wall instead)
    const along = readAt + 6.5, lateral = this.indoor ? side * (hr - 0.25) : side * (Math.max(hr, 2) + BOARD_W / 2 + 0.4);
    const x = p.x + fx * along + rx * lateral, z = p.z + fz * along + rz * lateral;
    const vx = p.x + fx * readAt, vz = p.z + fz * readAt;

    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    const board = new THREE.Mesh(new THREE.PlaneGeometry(BOARD_W, BOARD_H),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.DoubleSide, fog: false }));
    // turned to face the spot you read it from
    board.rotation.y = Math.atan2(vx - x, vz - z);
    board.position.set(x, p.top + 1.7 + BOARD_H / 2, z);
    scene.add(board);

    // a post from below the platform's level up to the board (there's no ground to stand on)
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 3.2, 6),
      new THREE.MeshStandardMaterial({ color: 0x3a4256, roughness: 0.7 }));
    post.position.set(x, p.top + 0.2, z);
    post.visible = !this.indoor;                            // (on a wall: no post)
    scene.add(post);
    return { platform: p, tip, mesh: board, post, tex, canvas };
  }

  /** Redraw every sign (call when the key bindings change). */
  refresh(): void {
    for (const p of this.placed) {
      const g = p.canvas.getContext('2d')!;
      g.clearRect(0, 0, W, H);
      g.fillStyle = 'rgba(14,18,27,0.9)';
      roundRect(g, 6, 6, W - 12, H - 12, 34); g.fill();
      g.strokeStyle = 'rgba(111,211,255,0.8)'; g.lineWidth = 7;
      roundRect(g, 6, 6, W - 12, H - 12, 34); g.stroke();
      g.fillStyle = '#6fd3ff';
      g.font = '800 76px system-ui, "Segoe UI", sans-serif';
      g.fillText(p.tip.title.toUpperCase(), 54, 116);
      g.fillStyle = '#f2f6fc';
      // the text gets a little smaller if there's a lot of it, so it always fits
      const lines = p.tip.lines(this.key, this.easy);
      let size = 50, wrapped: string[] = [];
      for (; size >= 34; size -= 2) {
        g.font = `600 ${size}px system-ui, "Segoe UI", sans-serif`;
        wrapped = lines.flatMap((line) => wrap(g, line, W - 108));
        if (170 + wrapped.length * size * 1.3 < H - 24) break;
      }
      let y = 196;
      for (const l of wrapped) { g.fillText(l, 54, y); y += size * 1.3; }
      p.tex.needsUpdate = true;
    }
  }

  /** Show the on-screen tip when the player steps onto a platform with a sign. */
  update(standingOn: number): void {
    if (standingOn < 0 || standingOn === this.lastPlatform) return;
    this.lastPlatform = standingOn;
    const p = this.placed.find((x) => x.platform.index === standingOn);
    if (p) this.onTip(p.tip.title, this.text(p.tip));
  }

  /** Forget the last platform (so a restart shows the first tip again). */
  reset(): void { this.lastPlatform = -1; }

  /** Remove all signs (when switching level). */
  dispose(): void {
    for (const p of this.placed) {
      this.scene.remove(p.mesh, p.post);
      p.mesh.geometry.dispose(); p.post.geometry.dispose();
      (p.mesh.material as THREE.Material).dispose(); (p.post.material as THREE.Material).dispose();
      p.tex.dispose();
    }
    this.placed.length = 0;
  }
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath();
  g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}

function wrap(g: CanvasRenderingContext2D, text: string, max: number): string[] {
  const words = text.split(' '), out: string[] = [];
  let line = '';
  for (const w of words) {
    const t = line ? `${line} ${w}` : w;
    if (g.measureText(t).width > max && line) { out.push(line); line = w; } else line = t;
  }
  if (line) out.push(line);
  return out;
}
