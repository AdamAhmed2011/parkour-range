// ============================================================================
// input.ts — keyboard, mouse buttons, mouse movement and pointer lock.
//
// Keys and mouse buttons are treated the same way ("Mouse0" = left button),
// then turned into ACTIONS through the bindings (bindings.ts), so the rest of
// the game only asks things like `isHeld('sprint')` or `takePress('fire')`.
//
// Also handles:
//  * page buttons never keep keyboard focus (Space would "click" them);
//  * every press of fire / rocket jump is counted, and the game keeps it
//    waiting until the bazooka is ready, so quick double-taps aren't lost;
//  * "capture mode" for the Controls screen: the next key/button is reported
//    instead of being used.
// ============================================================================

import { Action, Bindings } from './bindings';

export class Input {
  private readonly held = new Set<string>();
  private readonly presses = new Map<Action, number>();

  /** Called once per press of any bound action (not on key auto-repeat). */
  onAction: (a: Action) => void = () => {};
  /** Mouse movement while the pointer is locked. */
  onLook: (dx: number, dy: number) => void = () => {};
  /** Pointer lock gained / lost. */
  onLockChange: (locked: boolean) => void = () => {};
  /** When set, the next key or mouse button goes here (Controls screen). Escape cancels with null. */
  capture: ((code: string | null) => void) | null = null;

  constructor(private target: HTMLElement, readonly bindings: Bindings) {
    addEventListener('keydown', (e) => {
      if (this.capture) {
        e.preventDefault();
        const cb = this.capture; this.capture = null;
        cb(e.code === 'Escape' ? null : e.code);
        return;
      }
      // stop the browser from scrolling / going back / tabbing on game keys
      if (this.bindings.actionsFor(e.code).length && this.locked) e.preventDefault();
      if (e.code === 'Space' || e.code === 'Tab' || e.code === 'Backspace') e.preventDefault();
      this.press(e.code, e.repeat);
    });
    addEventListener('keyup', (e) => {
      if (e.code === 'Space' || e.code === 'Tab') e.preventDefault();   // Space would "click" a focused button
      this.held.delete(e.code);
    });
    addEventListener('blur', () => this.held.clear());

    // mouse buttons (pointerdown and mousedown both arrive: count once)
    const down = (e: MouseEvent): void => {
      const code = `Mouse${e.button}`;
      if (this.capture) {
        if ((e.target as HTMLElement)?.closest?.('[data-capture-ignore]')) return;
        e.preventDefault();
        const cb = this.capture; this.capture = null;
        cb(code);
        return;
      }
      if (!this.locked || this.held.has(code)) return;
      this.press(code, false);
    };
    const up = (e: MouseEvent): void => { this.held.delete(`Mouse${e.button}`); };
    document.addEventListener('pointerdown', down);
    document.addEventListener('mousedown', down);
    document.addEventListener('pointerup', up);
    document.addEventListener('mouseup', up);
    document.addEventListener('contextmenu', (e) => { if (this.locked || this.capture) e.preventDefault(); });

    document.addEventListener('mousemove', (e) => { if (this.locked) this.onLook(e.movementX, e.movementY); });
    document.addEventListener('pointerlockchange', () => {
      if (!this.locked) { for (const c of [...this.held]) if (c.startsWith('Mouse')) this.held.delete(c); }
      if (this.locked && document.activeElement instanceof HTMLElement) document.activeElement.blur();
      this.onLockChange(this.locked);
    });
  }

  private press(code: string, repeat: boolean): void {
    this.held.add(code);
    if (repeat) return;
    for (const a of this.bindings.actionsFor(code)) {
      this.presses.set(a, (this.presses.get(a) ?? 0) + 1);
      this.onAction(a);
    }
  }

  get locked(): boolean { return document.pointerLockElement === this.target; }

  lock(): void {
    const p = this.target.requestPointerLock() as unknown as Promise<void> | undefined;
    if (p && typeof p.catch === 'function') p.catch(() => { /* the user must click again */ });
  }

  unlock(): void { if (this.locked) document.exitPointerLock(); }

  /** Is any key/button bound to this action held down? */
  isHeld(a: Action): boolean { return this.bindings.codes(a).some((c) => this.held.has(c)); }

  /** -1 / 0 / +1 from two opposite actions. */
  axis(neg: Action, pos: Action): number { return (this.isHeld(pos) ? 1 : 0) - (this.isHeld(neg) ? 1 : 0); }

  /** Was the action pressed since the last call? (each press counts once) */
  takePress(a: Action): boolean {
    const n = this.presses.get(a) ?? 0;
    this.presses.set(a, 0);
    return n > 0;
  }

  clearPresses(): void { this.presses.clear(); }

  // ---- used by the self-test ----
  simulatePress(a: Action): void { this.presses.set(a, (this.presses.get(a) ?? 0) + 1); }
  simulateHold(a: Action, isDown: boolean): void {
    const code = this.bindings.codes(a)[0];
    if (!code) return;
    if (isDown) this.press(code, this.held.has(code)); else this.held.delete(code);
  }
}
