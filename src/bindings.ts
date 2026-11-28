// ============================================================================
// bindings.ts — which key / mouse button does what. Players can change these
// in the pause menu (Controls); their choices are saved in the browser.
//
// Keys use the browser's KeyboardEvent.code names ("KeyW", "Space", ...).
// Mouse buttons are written "Mouse0" (left), "Mouse1" (middle), "Mouse2" (right).
// ============================================================================

export type Action =
  | 'forward' | 'back' | 'left' | 'right'
  | 'sprint' | 'jump' | 'slide'
  | 'fire' | 'quickTurn'
  | 'thirdPerson' | 'restart' | 'overview' | 'pause' | 'music';

/** Names and groups shown in the Controls screen, in this order. */
export const ACTIONS: { action: Action; label: string; group: string }[] = [
  { action: 'forward', label: 'Move forward', group: 'Movement' },
  { action: 'back', label: 'Move back', group: 'Movement' },
  { action: 'left', label: 'Move left', group: 'Movement' },
  { action: 'right', label: 'Move right', group: 'Movement' },
  { action: 'sprint', label: 'Sprint (hold) — needed for wall runs', group: 'Movement' },
  { action: 'jump', label: 'Jump / double jump / wall jump', group: 'Movement' },
  { action: 'slide', label: 'Slide (while running) / crouch', group: 'Movement' },
  { action: 'quickTurn', label: 'Quick turn 180°', group: 'Movement' },
  { action: 'fire', label: 'Fire bazooka (aim at your feet to rocket jump)', group: 'Bazooka' },
  { action: 'restart', label: 'Restart level', group: 'Game' },
  { action: 'thirdPerson', label: 'First / third person', group: 'Game' },
  { action: 'overview', label: 'Overview camera', group: 'Game' },
  { action: 'pause', label: 'Pause menu (Esc always works too)', group: 'Game' },
  { action: 'music', label: 'Music on / off', group: 'Game' },
];

export const DEFAULT_BINDINGS: Record<Action, string[]> = {
  forward: ['KeyW', 'ArrowUp'],
  back: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  sprint: ['ShiftLeft', 'ShiftRight'],
  jump: ['Space'],
  slide: ['KeyC'],            // not Ctrl: Ctrl+W would close the browser tab
  quickTurn: ['KeyQ'],
  fire: ['Mouse0', 'KeyF'],
  restart: ['KeyR', 'Backspace'],
  thirdPerson: ['KeyV'],
  overview: ['KeyO'],
  pause: ['KeyP'],
  music: ['KeyM'],
};

const STORAGE_KEY = 'parkour-range-controls';
export const SLOTS = 2;      // each action can have up to two keys/buttons

/** Readable name for a key or mouse button code. */
export function keyLabel(code: string | undefined): string {
  if (!code) return '—';
  const special: Record<string, string> = {
    Mouse0: 'Left click', Mouse1: 'Middle click', Mouse2: 'Right click', Mouse3: 'Mouse 4', Mouse4: 'Mouse 5',
    Space: 'Space', ShiftLeft: 'Left Shift', ShiftRight: 'Right Shift', ControlLeft: 'Left Ctrl', ControlRight: 'Right Ctrl',
    AltLeft: 'Left Alt', AltRight: 'Right Alt', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
    Backspace: 'Backspace', Enter: 'Enter', Tab: 'Tab', CapsLock: 'Caps Lock', Backquote: '`',
  };
  if (special[code]) return special[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return 'Num ' + code.slice(6);
  return code;
}

export class Bindings {
  private map: Record<Action, string[]>;

  constructor() {
    this.map = structuredClone(DEFAULT_BINDINGS);
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<Record<Action, string[]>> | null;
      if (saved) for (const a of Object.keys(this.map) as Action[]) if (Array.isArray(saved[a])) this.map[a] = saved[a]!.slice(0, SLOTS);
    } catch { /* nothing saved / storage blocked */ }
  }

  codes(a: Action): string[] { return this.map[a]; }

  /** Every action this key/button triggers. */
  actionsFor(code: string): Action[] {
    return (Object.keys(this.map) as Action[]).filter((a) => this.map[a].includes(code));
  }

  /** Put `code` in `slot` for `action` (removing it from anything else first). */
  set(action: Action, slot: number, code: string | null): void {
    for (const a of Object.keys(this.map) as Action[]) this.map[a] = this.map[a].filter((c) => c !== code);
    const list = this.map[action].slice();
    if (code) list[slot] = code; else list.splice(slot, 1);
    this.map[action] = list.filter(Boolean).slice(0, SLOTS);
    this.save();
  }

  reset(): void {
    this.map = structuredClone(DEFAULT_BINDINGS);
    this.save();
  }

  /** "W / ↑" style text for menus and hints. */
  describe(a: Action): string { return this.map[a].map(keyLabel).join(' / ') || 'unbound'; }

  private save(): void {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(this.map)); } catch { /* ignore */ }
  }
}
