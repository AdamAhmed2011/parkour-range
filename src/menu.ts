// ============================================================================
// menu.ts — the start / pause menu and the Controls (key rebinding) screen.
//
// The menu shows whenever the mouse isn't locked to the game (at the start,
// or after pressing Esc / the pause key). The game is frozen while it's open.
// ============================================================================

import { ACTIONS, Bindings, SLOTS, keyLabel, Action } from './bindings';
import { Input } from './input';

const $ = (id: string): HTMLElement => document.getElementById(id)!;

export class Menu {
  private readonly root = $('menu');
  private readonly title = $('menu-title');
  private readonly main = $('menu-main');
  private readonly rebind = $('menu-rebind');
  private readonly rebindList = $('rebind-list');
  private waiting: HTMLButtonElement | null = null;

  /** Called when the controls change (to refresh hints). */
  onChange: () => void = () => {};

  constructor(private bindings: Bindings, private input: Input, onPlay: () => void, onSettings: () => void) {
    const btn = (id: string, fn: () => void): void => {
      const b = $(id) as HTMLButtonElement;
      b.tabIndex = -1;
      b.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
    };
    btn('btn-play', onPlay);
    btn('btn-menu-settings', onSettings);
    btn('btn-controls', () => this.showRebind(true));
    btn('btn-rebind-done', () => this.showRebind(false));
    btn('btn-rebind-reset', () => { this.bindings.reset(); this.refresh(); });
    this.refresh();
  }

  get visible(): boolean { return this.root.classList.contains('show'); }

  /** Open the menu with a title, a line of text and a label for the big button. */
  show(title: string, text: string, playLabel: string): void {
    this.title.textContent = title;
    $('menu-text').textContent = text;
    ($('btn-play') as HTMLButtonElement).textContent = playLabel;
    this.root.classList.add('show');
  }

  /** Easy / Hard switch. */
  setModes(current: string, blurb: string, pick: (id: 'easy' | 'hard') => void): void {
    for (const id of ['easy', 'hard'] as const) {
      const b = $(`btn-${id}`) as HTMLButtonElement;
      b.classList.toggle('current', id === current);
      b.onclick = (e) => { e.stopPropagation(); pick(id); };
      b.tabIndex = -1;
    }
    $('mode-blurb').textContent = blurb;
  }

  /** The list of levels (click one to play it). */
  setLevels(levels: { name: string; best: string | null; done: boolean; current: boolean; num?: string; world?: string }[], pick: (i: number) => void): void {
    const box = $('menu-levels');
    box.innerHTML = '';
    levels.forEach((lv, i) => {
      if (lv.world) {                                       // a new world starts here
        const h = document.createElement('div'); h.className = 'world'; h.textContent = lv.world;
        box.append(h);
      }
      const b = document.createElement('button');
      b.tabIndex = -1;
      b.className = 'level' + (lv.current ? ' current' : '') + (lv.done ? ' done' : '');
      b.setAttribute('data-capture-ignore', '');
      const n = document.createElement('span'); n.className = 'num'; n.textContent = lv.done ? '✓' : (lv.num ?? String(i + 1));
      const t = document.createElement('span'); t.className = 'name'; t.textContent = lv.name;
      const best = document.createElement('span'); best.className = 'best'; best.textContent = lv.best ?? '';
      b.append(n, t, best);
      b.addEventListener('click', (e) => { e.stopPropagation(); pick(i); });
      box.append(b);
    });
  }

  hide(): void {
    this.cancelCapture();
    this.showRebind(false);
    this.root.classList.remove('show');
  }

  private showRebind(on: boolean): void {
    if (!on) this.cancelCapture();
    this.main.classList.toggle('hidden', on);
    this.rebind.classList.toggle('hidden', !on);
  }

  private cancelCapture(): void {
    this.input.capture = null;
    this.waiting?.classList.remove('waiting');
    this.waiting = null;
  }

  /** Rebuild the rebinding list from the current bindings. */
  refresh(): void {
    // rebinding list
    this.rebindList.innerHTML = '';
    let group = '';
    for (const { action, label, group: g } of ACTIONS) {
      if (g !== group) {
        group = g;
        const h = document.createElement('div');
        h.className = 'group';
        h.textContent = g;
        this.rebindList.append(h);
      }
      const row = document.createElement('div');
      row.className = 'rebind-row';
      const name = document.createElement('span');
      name.textContent = label;
      row.append(name);
      for (let slot = 0; slot < SLOTS; slot++) row.append(this.slotButton(action, slot));
      this.rebindList.append(row);
    }
    this.onChange();
  }

  private slotButton(action: Action, slot: number): HTMLButtonElement {
    const b = document.createElement('button');
    b.tabIndex = -1;
    b.className = 'slot';
    b.textContent = keyLabel(this.bindings.codes(action)[slot]);
    b.title = 'Click, then press a key or mouse button. Esc cancels. Right-click clears.';
    b.addEventListener('contextmenu', (e) => {
      if (this.waiting) return;                       // right-click while waiting = bind Right click
      e.preventDefault();
      this.bindings.set(action, slot, null);
      this.refresh();
    });
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.waiting) return;
      this.waiting = b;
      b.classList.add('waiting');
      b.textContent = 'press a key…';
      // wait a moment so this click itself isn't captured as "Left click"
      setTimeout(() => {
        this.input.capture = (code) => {
          this.waiting = null;
          if (code) this.bindings.set(action, slot, code);
          this.refresh();
        };
      }, 0);
    });
    return b;
  }
}
