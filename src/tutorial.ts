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
    `Run the right wall. Near its end press ${k('jump')}`,
    `to leap across to the wall on the left.`] },
  zigzag: { title: 'Wall jumps', lines: (k) => [
    `On a wall, ${k('jump')} throws you to the other wall.`,
    `Keep bouncing between them. ${k('quickTurn')} = turn 180°.`] },
  beam: { title: 'Balance', lines: (_k, easy) => [
    easy ? 'A narrow beam: walk straight and jump at the end.' : 'A narrow beam: let go of sprint for more control.',
    `Fall off anywhere and the level restarts.`] },
  rocketClimb: { title: 'Rocket jump', lines: (k) => [
    `Orange edges = you need the bazooka.`,
    `Jump, look straight down and fire (${k('fire')}) to rocket jump.`] },
  breakWall: { title: 'Breakable walls', lines: (k) => [
    `Cracked brick walls block the way.`,
    `Shoot them with the bazooka (${k('fire')}) to smash through!`] },
  rocketDouble: { title: 'Double rocket jump', lines: (k) => [
    `Too far for one rocket jump! Rocket jump, then at the`,
    `top look down and fire (${k('fire')}) again for a boost.`] },
  rocketGap: { title: 'Air shots', lines: (k) => [
    `Rocket jump from the edge (jump, aim down, ${k('fire')}),`,
    `then use your 2nd air shot to go further. Watch the ring.`] },
};

interface Placed { platform: Platform; tip: Tip; mesh: THREE.Mesh; post: THREE.Mesh; tex: THREE.CanvasTexture; canvas: HTMLCanvasElement; }

const W = 640, H = 300;

export class Tutorial {
  private readonly placed: Placed[] = [];
  private lastPlatform = -1;
  /** Called with (title, text) when a tip should appear on screen. */
  onTip: (title: string, text: string) => void = () => {};

  constructor(private scene: THREE.Scene, level: Level, private label: (a: string) => string, private easy = false) {
    const seen = new Set<string>();
    const used = new Set<number>();             // one sign per platform (no overlapping signs)
    const add = (platform: Platform, kind: string, tip: Tip, fx: number, fz: number, side: number): void => {
      if (seen.has(kind) || used.has(platform.index)) return;   // taken: use the next obstacle of this kind
      seen.add(kind);
      used.add(platform.index);
      this.placed.push(this.makeSign(scene, platform, tip, fx, fz, side));
    };
    // the level's own welcome sign on the start pad...
    const first = level.segments[0];
    add(level.platforms[0], 'start', { title: level.def.name, lines: (k, easy) => level.def.intro(k as (a: string) => string, easy) }, first.fx, first.fz, -1);
    // ...and one beside the first obstacle of each kind (except in the final level)
    if (level.def.signs) {
      for (const s of level.segments) add(s.from, s.type, TIPS[s.type], s.fx, s.fz, s.side ? -s.side : -1);
    }
    this.refresh();
  }

  /** Signs shown (for the self-test). */
  get count(): number { return this.placed.length; }
  /** All sign text (for the self-test). */
  get allText(): string { return this.placed.map((p) => `${p.tip.title}: ${this.text(p.tip)}`).join('\n'); }

  /** the control's name for the current input (keyboard key, controller button or touch button) */
  private key = (a: Action): string => this.label(a);
  private text(tip: Tip): string { return tip.lines(this.key, this.easy).join(' '); }

  /** A sign on a post beside the platform's near end, turned toward the approaching player. */
  private makeSign(scene: THREE.Scene, p: Platform, tip: Tip, fx: number, fz: number, side: number): Placed {
    const alongX = Math.abs(fx) > 0.5;
    const hf = (alongX ? p.maxX - p.minX : p.maxZ - p.minZ) / 2;
    const hr = (alongX ? p.maxZ - p.minZ : p.maxX - p.minX) / 2;
    const rx = -fz, rz = fx;
    const along = -hf + 1.2, lateral = side * (hr + 0.9);
    const x = p.x + fx * along + rx * lateral, z = p.z + fz * along + rz * lateral;

    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    const board = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 2.6 * H / W),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.DoubleSide, fog: false }));
    // face back down the route, angled a little toward the path so it reads while running
    board.rotation.y = Math.atan2(-fx, -fz) - side * 0.35;
    board.position.set(x, p.top + 2.0, z);
    scene.add(board);

    // short post: from just under the platform's level up to the board (there's no ground to stand on)
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2.0, 6),
      new THREE.MeshStandardMaterial({ color: 0x3a4256, roughness: 0.7 }));
    post.position.set(x, p.top + 0.4, z);
    scene.add(post);
    return { platform: p, tip, mesh: board, post, tex, canvas };
  }

  /** Redraw every sign (call when the key bindings change). */
  refresh(): void {
    for (const p of this.placed) {
      const g = p.canvas.getContext('2d')!;
      g.clearRect(0, 0, W, H);
      g.fillStyle = 'rgba(14,18,27,0.86)';
      roundRect(g, 4, 4, W - 8, H - 8, 22); g.fill();
      g.strokeStyle = 'rgba(111,211,255,0.7)'; g.lineWidth = 4;
      roundRect(g, 4, 4, W - 8, H - 8, 22); g.stroke();
      g.fillStyle = '#6fd3ff';
      g.font = '700 46px system-ui, "Segoe UI", sans-serif';
      g.fillText(p.tip.title.toUpperCase(), 34, 74);
      g.fillStyle = '#e8eef8';
      g.font = '500 31px system-ui, "Segoe UI", sans-serif';
      let y = 130;
      for (const line of p.tip.lines(this.key, this.easy)) {
        for (const l of wrap(g, line, W - 68)) { g.fillText(l, 34, y); y += 42; }
      }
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
