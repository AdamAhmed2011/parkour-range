// ============================================================================
// gamepad.ts — game controller support (Xbox, PlayStation, most others).
//
// Browsers expose controllers through the Gamepad API: we read the sticks and
// buttons every frame. The "standard" layout is used:
//
//   left stick  move              right stick  look
//   A / ✕       jump              B / ○        slide (hold)
//   RT / RB     fire              LB / L3      sprint
//   X / □       turn 180°         Y / △        first / third person
//   Start       pause / play      Back         restart level
//
// Explosions near you make the controller rumble (if it supports it).
// ============================================================================

import { Input } from './input';
import { Action } from './bindings';
import { CameraRig } from './cameraRig';

const DEADZONE = 0.18;
const LOOK_SPEED = 3.2;          // radians per second at full stick
const B = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, BACK: 8, START: 9, L3: 10, R3: 11 };

/** Button index -> game action (held while the button is down). */
const HOLD: [number, Action][] = [
  [B.A, 'jump'], [B.B, 'slide'], [B.RT, 'fire'], [B.RB, 'fire'], [B.X, 'quickTurn'],
  [B.Y, 'thirdPerson'], [B.LB, 'sprint'], [B.BACK, 'restart'],
];

export class GamepadInput {
  /** Where controllers come from (the self-test swaps in a pretend one). */
  getPads: () => (Gamepad | null)[] = () => (navigator.getGamepads ? [...navigator.getGamepads()] : []);
  connected = false;
  name = '';
  private prev: boolean[] = [];
  private sprintToggle = false;

  /** Start pressed (pause / resume / play from the menu). */
  onStart: () => void = () => {};
  /** A pressed while the menu is open. */
  onMenuConfirm: () => void = () => {};
  /** Called when a controller connects or disconnects. */
  onConnect: (connected: boolean, name: string) => void = () => {};

  constructor(private input: Input, private rig: CameraRig) {}

  /** Read the controller (call once per frame). `menuOpen` = the menu is showing. */
  update(dt: number, menuOpen: boolean): void {
    const pad = this.getPads().find((p): p is Gamepad => !!p && p.connected);
    if (!pad) {
      if (this.connected) {
        this.connected = false;
        this.input.releaseVirtual('pad');
        this.input.analog.pad.x = this.input.analog.pad.y = 0;
        this.onConnect(false, this.name);
      }
      return;
    }
    if (!this.connected) { this.connected = true; this.name = pad.id; this.onConnect(true, pad.id); }

    const btn = (i: number): boolean => !!pad.buttons[i] && (pad.buttons[i].pressed || pad.buttons[i].value > 0.5);
    const pressedNow = (i: number): boolean => btn(i) && !this.prev[i];
    const [lx, ly] = this.stick(pad.axes[0] ?? 0, pad.axes[1] ?? 0);
    const [rx, ry] = this.stick(pad.axes[2] ?? 0, pad.axes[3] ?? 0);
    const anyButton = pad.buttons.some((b) => b.pressed);
    if (anyButton || lx || ly || rx || ry) this.input.setSource('gamepad');

    if (pressedNow(B.START)) this.onStart();
    if (menuOpen) {
      if (pressedNow(B.A)) this.onMenuConfirm();
    } else if (this.input.source === 'gamepad') {
      this.input.analog.pad.x = lx;
      this.input.analog.pad.y = -ly;
      // look: squared response = fine aiming near the centre, fast turns at full tilt
      this.rig.addLook(-rx * Math.abs(rx) * LOOK_SPEED * dt, -ry * Math.abs(ry) * LOOK_SPEED * dt);
      if (pressedNow(B.L3)) this.sprintToggle = !this.sprintToggle;
      if (Math.hypot(lx, ly) < 0.2) this.sprintToggle = false;   // stopping ends a toggled sprint
      for (const a of new Set(HOLD.map(([, act]) => act))) {
        // an action on two buttons (RT and RB both fire) is held if either is down
        const down = HOLD.some(([j, b]) => b === a && btn(j)) || (a === 'sprint' && this.sprintToggle);
        this.input.setVirtual('pad', a, down);
      }
    }
    this.prev = pad.buttons.map((b) => b.pressed || b.value > 0.5);
  }

  /** Stick with a round dead zone (no drifting when you let go). */
  private stick(x: number, y: number): [number, number] {
    const len = Math.hypot(x, y);
    if (len < DEADZONE) return [0, 0];
    const k = Math.min(1, (len - DEADZONE) / (1 - DEADZONE)) / len;
    return [x * k, y * k];
  }

  /** Rumble (explosions). Ignored by controllers that can't. */
  rumble(strength: number, ms = 180): void {
    const pad = this.getPads().find((p): p is Gamepad => !!p && p.connected);
    const act = (pad as unknown as { vibrationActuator?: { playEffect?: (t: string, o: object) => Promise<unknown> } })?.vibrationActuator;
    act?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: Math.min(1, strength), weakMagnitude: Math.min(1, strength * 0.7) })?.catch(() => {});
  }
}
