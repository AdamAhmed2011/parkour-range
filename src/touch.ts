// ============================================================================
// touch.ts — on-screen controls for phones and tablets.
//
//   left half  : a joystick appears where your thumb lands; push it all the way to sprint
//   right half : drag to look around
//   buttons    : JUMP, FIRE, SLIDE (big), TURN, VIEW, pause (small)
// JUMP and FIRE also let you keep aiming: drag your thumb while holding them.
//
// It uses "pointer events", which work for fingers, pens and (for testing) mice.
// Several fingers at once are tracked separately by their pointerId.
// ============================================================================

import { Input } from './input';
import { Action } from './bindings';

const STICK_RADIUS = 60;        // how far the joystick knob can move (px)
const SPRINT_AT = 0.92;         // pushing the stick this far = sprint
const LOOK_SPEED = 1.6;         // finger drag is turned into look a bit faster than a mouse

interface Finger { kind: 'stick' | 'look' | 'button'; x: number; y: number; ox: number; oy: number; action?: Action; looks?: boolean; }

export class TouchControls {
  readonly root: HTMLElement;
  private readonly base: HTMLElement;
  private readonly knob: HTMLElement;
  private readonly fingers = new Map<number, Finger>();
  enabled = false;

  /** Called when the pause button is pressed. */
  onPause: () => void = () => {};

  constructor(private input: Input) {
    this.root = document.getElementById('touch')!;
    this.base = document.getElementById('stick-base')!;
    this.knob = document.getElementById('stick-knob')!;

    const r = this.root;
    r.addEventListener('pointerdown', (e) => this.down(e));
    r.addEventListener('pointermove', (e) => this.move(e));
    r.addEventListener('pointerup', (e) => this.up(e));
    r.addEventListener('pointercancel', (e) => this.up(e));
    r.addEventListener('contextmenu', (e) => e.preventDefault());
    document.getElementById('tb-pause')!.addEventListener('pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); this.onPause(); });
  }

  /** Show / hide the controls (only while playing on a touch screen). */
  show(on: boolean): void {
    this.enabled = on;
    this.root.classList.toggle('show', on);
    if (!on) this.releaseAll();
  }

  private down(e: PointerEvent): void {
    if (!this.enabled) return;
    e.preventDefault();
    this.input.setSource('touch');
    const target = (e.target as HTMLElement).closest('[data-action]') as HTMLElement | null;
    const f: Finger = { kind: 'look', x: e.clientX, y: e.clientY, ox: e.clientX, oy: e.clientY };
    if (target) {
      f.kind = 'button';
      f.action = target.dataset.action as Action;
      f.looks = target.dataset.look === '1';
      target.classList.add('pressed');
      this.input.setVirtual('touch', f.action, true);
    } else if (e.clientX < window.innerWidth * 0.45) {
      f.kind = 'stick';                                   // joystick appears under the thumb
      this.base.style.left = `${e.clientX}px`;
      this.base.style.top = `${e.clientY}px`;
      this.base.classList.add('active');
      this.setKnob(0, 0);
    }
    this.fingers.set(e.pointerId, f);
    try { this.root.setPointerCapture(e.pointerId); } catch { /* not supported */ }
  }

  private move(e: PointerEvent): void {
    const f = this.fingers.get(e.pointerId);
    if (!f) return;
    e.preventDefault();
    const dx = e.clientX - f.x, dy = e.clientY - f.y;
    f.x = e.clientX; f.y = e.clientY;
    if (f.kind === 'stick') {
      let sx = e.clientX - f.ox, sy = e.clientY - f.oy;
      const len = Math.hypot(sx, sy);
      if (len > STICK_RADIUS) { sx *= STICK_RADIUS / len; sy *= STICK_RADIUS / len; }
      this.setKnob(sx, sy);
      this.input.analog.touch.x = sx / STICK_RADIUS;
      this.input.analog.touch.y = -sy / STICK_RADIUS;
      this.input.setVirtual('touch-sprint', 'sprint', Math.min(1, len / STICK_RADIUS) >= SPRINT_AT);
    } else if (f.kind === 'look' || f.looks) {
      this.input.onLook(dx * LOOK_SPEED, dy * LOOK_SPEED);
    }
  }

  private up(e: PointerEvent): void {
    const f = this.fingers.get(e.pointerId);
    if (!f) return;
    this.fingers.delete(e.pointerId);
    if (f.kind === 'stick') this.resetStick();
    if (f.kind === 'button' && f.action) {
      // only let go if no other finger is holding the same button
      if (![...this.fingers.values()].some((o) => o.action === f.action)) {
        this.input.setVirtual('touch', f.action, false);
        this.root.querySelector(`[data-action="${f.action}"]`)?.classList.remove('pressed');
      }
    }
  }

  private setKnob(x: number, y: number): void { this.knob.style.transform = `translate(${x}px, ${y}px)`; }

  private resetStick(): void {
    this.input.analog.touch.x = this.input.analog.touch.y = 0;
    this.input.setVirtual('touch-sprint', 'sprint', false);
    this.base.classList.remove('active');
    this.setKnob(0, 0);
  }

  private releaseAll(): void {
    this.fingers.clear();
    this.resetStick();
    this.input.releaseVirtual('touch');
    this.root.querySelectorAll('.pressed').forEach((b) => b.classList.remove('pressed'));
  }
}
