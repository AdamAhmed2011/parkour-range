// ============================================================================
// editor.ts — the level editor (Menu → Level editor).
//
// Paint an indoor level from above, tile by tile, in the same map format the
// built-in World 5 levels use (tilemap.ts), then play it straight away.
//
//   left-drag   paint with the current tool          right-drag   erase (back to wall)
//   wheel       zoom                                  middle-drag / Space+drag   move around
//   Ctrl+Z / Ctrl+Y   undo / redo
//
// Tools: every tile type, a height brush (set / raise / lower, 0.5 m steps),
// brush sizes, rectangles, and signs with your own text. "Check route" runs
// the same route checker the built-in levels must pass (route.ts) and shades
// everything you can reach. Levels are saved in this browser (localStorage);
// Export / Import turn a level into text you can share.
// ============================================================================

import type { MapDef } from './tilemap';
import { heightChar, heightOf, MAX_HEIGHT, TILE_NAMES, mapProblems, kindOf, STEP } from './tilemap';
import { checkRoute } from './route';
import { MAPS } from './maps';

/** Where saved levels live (name → map). */
export const MY_LEVELS_KEY = 'parkour-range-my-levels';

export function loadMyLevels(): Record<string, MapDef> {
  try { return JSON.parse(localStorage.getItem(MY_LEVELS_KEY) ?? '{}') as Record<string, MapDef>; } catch { return {}; }
}
function saveMyLevels(all: Record<string, MapDef>): void {
  try { localStorage.setItem(MY_LEVELS_KEY, JSON.stringify(all)); } catch { /* storage full or blocked */ }
}

/** The palette: tile characters in groups, with the colour each is drawn in. */
const GROUPS: { name: string; tiles: string[] }[] = [
  { name: 'Build', tiles: ['#', '.', '_', 'k', 'b', 'g'] },
  { name: 'Hazards', tiles: ['^', 'x', 'X'] },
  { name: 'Route', tiles: ['S', 'C', 'F', 'p', 'r'] },
  { name: 'Enemies', tiles: ['t', 'T', 'd', 'D', 'o', 'O', 'c', 'h', 'm', 'n'] },
];
const COLOR: Record<string, string> = {
  '#': '#1b1e25', '.': '#5a6270', '_': '#3f5a6e', k: '#7a2420', b: '#9a5a3a', g: '#6a7a90',
  '^': '#b8343a', x: '#c89a30', X: '#a87a20', S: '#3a8ad8', C: '#e0a830', F: '#2ee6b0', p: '#3dff9a', r: '#ff7a30',
  t: '#d84040', T: '#ffd23a', d: '#c060ff', D: '#c060ff', o: '#d8d8e0', O: '#d8d8e0', c: '#ff5a3a', h: '#ff3aa0', m: '#ff9a3a', n: '#8ad8ff',
};
/** tiles that stand on a wall (they mount on its face) */
const ON_WALL = new Set(['#', 't', 'T', 'k', 'n']);

type Tool = { kind: 'tile'; ch: string } | { kind: 'height'; mode: 'set' | 'raise' | 'lower' } | { kind: 'sign' };

export class Editor {
  private root: HTMLDivElement;
  private canvas: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  private status: HTMLDivElement;
  private report: HTMLDivElement;
  // the map being edited
  private name = 'My level';
  private w = 40; private h = 26;
  private t: string[][] = [];
  private hgt: number[][] = [];
  private signs: NonNullable<MapDef['signs']> = [];
  // view
  private zoom = 22; private panX = 20; private panY = 20;
  private tool: Tool = { kind: 'tile', ch: '.' };
  private brush = 1;
  private rectMode = false;
  private setHeight = 4;
  private signText = { title: 'Sign', text: 'Watch out!' };
  // interaction
  private painting: 0 | 1 | 2 = 0;          // 1 = paint, 2 = erase
  private panning = false;
  private spaceDown = false;
  private last = { x: 0, y: 0 };
  private rectStart: [number, number] | null = null;
  private hover: [number, number] | null = null;
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private reached: Set<number> | null = null;
  private path: [number, number][] = [];
  private keyHandler: (e: KeyboardEvent) => void;

  /** play a map (the game builds and starts it); called with the editor hidden */
  onPlay: (name: string, map: MapDef) => void = () => {};
  /** the editor was closed */
  onClose: () => void = () => {};

  constructor() {
    this.root = document.createElement('div');
    this.root.id = 'editor';
    this.root.setAttribute('data-capture-ignore', '');
    this.root.innerHTML = `
      <div class="ed-top">
        <b>Level editor</b>
        <input id="ed-name" title="Level name" maxlength="40">
        <span class="ed-size">size <input id="ed-w" type="number" min="8" max="120"> × <input id="ed-h" type="number" min="8" max="120"> <button id="ed-resize">Resize</button></span>
        <button id="ed-new">New</button>
        <select id="ed-open" title="Start from one of the game's levels"><option value="">Open a game level…</option></select>
        <select id="ed-load" title="Your saved levels"><option value="">My levels…</option></select>
        <button id="ed-save">Save</button>
        <button id="ed-delete">Delete</button>
        <button id="ed-export">Export</button>
        <button id="ed-import">Import</button>
        <span class="ed-spacer"></span>
        <button id="ed-check" class="ed-primary">Check route</button>
        <button id="ed-play" class="ed-primary">Play test</button>
        <button id="ed-close">Close</button>
      </div>
      <div class="ed-main">
        <div class="ed-side" id="ed-side"></div>
        <div class="ed-view"><canvas id="ed-canvas"></canvas></div>
      </div>
      <div class="ed-bottom"><div id="ed-status"></div><div id="ed-report"></div></div>
      <div class="ed-modal hidden" id="ed-modal"><div class="ed-card">
        <div id="ed-modal-title"></div>
        <textarea id="ed-modal-text" spellcheck="false"></textarea>
        <div class="ed-row"><button id="ed-modal-ok" class="ed-primary">OK</button><button id="ed-modal-cancel">Cancel</button></div>
      </div></div>`;
    document.body.append(this.root);
    const $ = <T extends HTMLElement>(id: string): T => this.root.querySelector('#' + id) as T;
    this.canvas = $('ed-canvas');
    this.g = this.canvas.getContext('2d')!;
    this.status = $('ed-status');
    this.report = $('ed-report');
    this.buildSide($('ed-side'));
    for (const m of MAPS) { const o = document.createElement('option'); o.value = m.id; o.textContent = m.name; $('ed-open').append(o); }

    $<HTMLButtonElement>('ed-new').onclick = () => { this.blank(40, 26); this.name = 'My level'; this.refreshFields(); this.draw(); };
    $<HTMLButtonElement>('ed-resize').onclick = () => this.resize(+$<HTMLInputElement>('ed-w').value, +$<HTMLInputElement>('ed-h').value);
    $<HTMLSelectElement>('ed-open').onchange = (e) => {
      const m = MAPS.find((x) => x.id === (e.target as HTMLSelectElement).value);
      if (m) { this.load(m.map(), m.name + ' (copy)'); }
      (e.target as HTMLSelectElement).value = '';
    };
    $<HTMLSelectElement>('ed-load').onchange = (e) => {
      const name = (e.target as HTMLSelectElement).value, m = loadMyLevels()[name];
      if (m) this.load(m, name);
      (e.target as HTMLSelectElement).value = '';
    };
    $<HTMLButtonElement>('ed-save').onclick = () => {
      const all = loadMyLevels(); all[this.name] = this.map(); saveMyLevels(all);
      this.refreshSaved(); this.say(`Saved "${this.name}". Play it from the menu (My levels) any time.`);
    };
    $<HTMLButtonElement>('ed-delete').onclick = () => {
      const all = loadMyLevels();
      if (!all[this.name]) { this.say(`"${this.name}" isn't saved.`); return; }
      this.ask(`Delete "${this.name}"? Type DELETE to confirm.`, '', (v) => {
        if (v.trim() !== 'DELETE') return;
        delete all[this.name]; saveMyLevels(all); this.refreshSaved(); this.say(`Deleted "${this.name}".`);
      });
    };
    $<HTMLButtonElement>('ed-export').onclick = () => this.ask('Your level as text: copy it to share it.', JSON.stringify({ name: this.name, ...this.map() }), () => {});
    $<HTMLButtonElement>('ed-import').onclick = () => this.ask('Paste a level here (text from Export):', '', (v) => {
      try {
        const m = JSON.parse(v) as MapDef & { name?: string };
        if (!m.w || !m.h || !Array.isArray(m.tiles)) throw new Error('not a level');
        this.load(m, m.name ?? 'Imported level');
      } catch { this.say("That text isn't a level."); }
    });
    $<HTMLButtonElement>('ed-check').onclick = () => this.check();
    $<HTMLButtonElement>('ed-play').onclick = () => {
      const problems = mapProblems(this.map());
      if (problems.length) { this.say('Can\'t play yet: ' + problems.join('; ')); return; }
      this.close(false);
      this.onPlay(this.name, this.map());
    };
    $<HTMLButtonElement>('ed-close').onclick = () => this.close(true);
    $<HTMLInputElement>('ed-name').oninput = (e) => { this.name = (e.target as HTMLInputElement).value || 'My level'; };
    $<HTMLButtonElement>('ed-modal-cancel').onclick = () => $('ed-modal').classList.add('hidden');

    // ---- the canvas: paint, erase, pan, zoom
    const cv = this.canvas;
    cv.addEventListener('contextmenu', (e) => e.preventDefault());
    cv.addEventListener('mousedown', (e) => {
      this.last = { x: e.clientX, y: e.clientY };
      if (e.button === 1 || (e.button === 0 && this.spaceDown)) { this.panning = true; return; }
      const tile = this.tileAt(e);
      if (!tile) return;
      this.snapshot();
      if (this.rectMode && e.button === 0) { this.rectStart = tile; return; }
      this.painting = e.button === 2 ? 2 : 1;
      this.apply(tile, this.painting === 2);
    });
    addEventListener('mouseup', () => {
      if (this.rectStart && this.hover) {
        const [x0, y0] = this.rectStart, [x1, y1] = this.hover;
        for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) this.applyOne(x, y, false);
        this.changed();
      }
      this.rectStart = null; this.painting = 0; this.panning = false;
    });
    cv.addEventListener('mousemove', (e) => {
      if (this.panning) { this.panX += e.clientX - this.last.x; this.panY += e.clientY - this.last.y; this.last = { x: e.clientX, y: e.clientY }; this.draw(); return; }
      this.hover = this.tileAt(e);
      if (this.painting && this.hover) this.apply(this.hover, this.painting === 2);
      this.showHover();
      this.draw();
    });
    cv.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = cv.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
      const z0 = this.zoom, z1 = Math.max(6, Math.min(60, z0 * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
      this.panX = mx - (mx - this.panX) * (z1 / z0); this.panY = my - (my - this.panY) * (z1 / z0);
      this.zoom = z1; this.draw();
    }, { passive: false });
    this.keyHandler = (e: KeyboardEvent) => {
      if (!this.visible) return;
      const typing = (e.target as HTMLElement)?.tagName === 'INPUT' || (e.target as HTMLElement)?.tagName === 'TEXTAREA';
      if (e.code === 'Space' && !typing) { this.spaceDown = e.type === 'keydown'; e.preventDefault(); }
      if (e.type !== 'keydown' || typing) return;
      if (e.ctrlKey && e.code === 'KeyZ') { this.undo(); e.preventDefault(); }
      if (e.ctrlKey && (e.code === 'KeyY' || (e.shiftKey && e.code === 'KeyZ'))) { this.redo(); e.preventDefault(); }
    };
    addEventListener('keydown', this.keyHandler);
    addEventListener('keyup', this.keyHandler);
    addEventListener('resize', () => { if (this.visible) this.fit(); });
    this.blank(40, 26);
  }

  get visible(): boolean { return this.root.classList.contains('show'); }

  /** Open the editor (with the last map still there). */
  open(): void {
    this.root.classList.add('show');
    this.refreshFields(); this.refreshSaved();
    this.fit();
    this.say('Paint with the left mouse button, erase with the right. Scroll to zoom, middle-drag to move. Ctrl+Z undoes.');
  }
  close(notify: boolean): void {
    this.root.classList.remove('show');
    if (notify) this.onClose();
  }

  // ------------------------------------------------------------ the map ---

  private blank(w: number, h: number): void {
    this.w = w; this.h = h;
    this.t = Array.from({ length: h }, () => Array(w).fill('#'));
    this.hgt = Array.from({ length: h }, () => Array(w).fill(0));
    this.signs = [];
    // a starter room, so there's something to play straight away
    for (let y = 2; y < 8; y++) for (let x = 2; x < 14; x++) this.t[y][x] = '.';
    this.t[4][3] = 'S'; this.t[4][12] = 'F';
    this.reached = null; this.path = [];
    this.undoStack = []; this.redoStack = [];
  }

  private load(m: MapDef, name: string): void {
    this.w = m.w; this.h = m.h; this.name = name;
    this.t = Array.from({ length: m.h }, (_, y) => Array.from({ length: m.w }, (_, x) => m.tiles[y]?.[x] ?? '#'));
    this.hgt = Array.from({ length: m.h }, (_, y) => Array.from({ length: m.w }, (_, x) => heightOf(m.heights?.[y]?.[x])));
    this.signs = [...(m.signs ?? [])];
    this.reached = null; this.path = []; this.undoStack = []; this.redoStack = [];
    this.refreshFields(); this.fit();
    this.say(`Opened "${name}".`);
  }

  /** The map as saved / played. */
  map(): MapDef {
    return { w: this.w, h: this.h, tiles: this.t.map((r) => r.join('')), heights: this.hgt.map((r) => r.map(heightChar).join('')), signs: this.signs };
  }

  private resize(w: number, h: number): void {
    w = Math.max(8, Math.min(120, Math.round(w) || this.w)); h = Math.max(8, Math.min(120, Math.round(h) || this.h));
    this.snapshot();
    const t = Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => this.t[y]?.[x] ?? '#'));
    const hg = Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => this.hgt[y]?.[x] ?? 0));
    this.w = w; this.h = h; this.t = t; this.hgt = hg;
    this.signs = this.signs.filter((s) => s.x < w && s.y < h);
    this.changed(); this.refreshFields(); this.fit();
  }

  // ---------------------------------------------------------- painting ---

  private apply([cx, cy]: [number, number], erase: boolean): void {
    const r = this.brush - 1;
    for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) this.applyOne(x, y, erase);
    this.changed();
  }

  private applyOne(x: number, y: number, erase: boolean): void {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    if (erase) { this.t[y][x] = '#'; this.signs = this.signs.filter((s) => s.x !== x || s.y !== y); return; }
    const tool = this.tool;
    if (tool.kind === 'height') {
      if (ON_WALL.has(this.t[y][x])) return;
      const v = this.hgt[y][x];
      this.hgt[y][x] = tool.mode === 'set' ? this.setHeight : Math.max(0, Math.min(MAX_HEIGHT, v + (tool.mode === 'raise' ? 1 : -1)));
    } else if (tool.kind === 'sign') {
      if (ON_WALL.has(this.t[y][x])) return;
      this.signs = this.signs.filter((s) => s.x !== x || s.y !== y);
      this.signs.push({ x, y, title: this.signText.title, text: this.signText.text });
    } else {
      // (only one start: painting a new one moves it)
      if (tool.ch === 'S') for (const row of this.t) for (let i = 0; i < row.length; i++) if (row[i] === 'S') row[i] = '.';
      this.t[y][x] = tool.ch;
    }
  }

  private changed(): void { this.reached = null; this.path = []; this.draw(); }

  private snapshot(): void {
    this.undoStack.push(JSON.stringify({ t: this.t, h: this.hgt, s: this.signs, w: this.w, hh: this.h }));
    if (this.undoStack.length > 100) this.undoStack.shift();
    this.redoStack = [];
  }
  private restore(json: string): void {
    const o = JSON.parse(json);
    this.t = o.t; this.hgt = o.h; this.signs = o.s; this.w = o.w; this.h = o.hh;
    this.refreshFields(); this.changed();
  }
  private undo(): void { const s = this.undoStack.pop(); if (!s) return; this.redoStack.push(JSON.stringify({ t: this.t, h: this.hgt, s: this.signs, w: this.w, hh: this.h })); this.restore(s); }
  private redo(): void { const s = this.redoStack.pop(); if (!s) return; this.undoStack.push(JSON.stringify({ t: this.t, h: this.hgt, s: this.signs, w: this.w, hh: this.h })); this.restore(s); }

  // ----------------------------------------------------- the route check ---

  private check(): void {
    const m = this.map(), problems = mapProblems(m);
    if (problems.length) { this.reached = null; this.path = []; this.say('Not ready: ' + problems.join('; '), true); this.draw(); return; }
    const r = checkRoute(m);
    this.reached = r.reached;
    this.path = r.moves.map((mv) => mv.to);
    if (r.ok) {
      const kinds = new Map<string, number>();
      for (const mv of r.moves) if (mv.kind !== 'walk') kinds.set(mv.kind, (kinds.get(mv.kind) ?? 0) + 1);
      this.say(`Route OK: the finish can be reached (${[...kinds].map(([k, n]) => `${n} ${k}`).join(', ') || 'just walking'}). The green line is one way through.`);
    } else this.say(`No route: ${r.message}. The tinted tiles are the ones you can reach.`, true);
    this.draw();
  }

  // -------------------------------------------------------------- drawing ---

  private fit(): void {
    const view = this.canvas.parentElement!, W = view.clientWidth, H = view.clientHeight;
    this.canvas.width = W * devicePixelRatio; this.canvas.height = H * devicePixelRatio;
    this.canvas.style.width = W + 'px'; this.canvas.style.height = H + 'px';
    this.zoom = Math.max(6, Math.min(40, Math.min((W - 40) / this.w, (H - 40) / this.h)));
    this.panX = (W - this.w * this.zoom) / 2; this.panY = (H - this.h * this.zoom) / 2;
    this.draw();
  }

  private tileAt(e: MouseEvent): [number, number] | null {
    const r = this.canvas.getBoundingClientRect();
    const x = Math.floor((e.clientX - r.left - this.panX) / this.zoom), y = Math.floor((e.clientY - r.top - this.panY) / this.zoom);
    return x >= 0 && y >= 0 && x < this.w && y < this.h ? [x, y] : null;
  }

  private draw(): void {
    const g = this.g, z = this.zoom, dpr = devicePixelRatio;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#0c0e13'; g.fillRect(0, 0, this.canvas.width, this.canvas.height);
    g.save(); g.translate(this.panX, this.panY);
    let maxH = 1;
    for (const row of this.hgt) for (const v of row) maxH = Math.max(maxH, v);
    for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) {
      const ch = this.t[y][x], k = kindOf(ch);
      let col = COLOR[ch] ?? '#5a6270';
      if (k !== 'wall' && !'SCFprcdDoOhm'.includes(ch)) col = shade(col, 0.75 + 0.5 * (this.hgt[y][x] / maxH));
      if (k !== 'wall' && 'SCFprcdDoOhm'.includes(ch)) {      // markers and enemies stand on floor: draw the floor first
        g.fillStyle = shade(COLOR['.'], 0.75 + 0.5 * (this.hgt[y][x] / maxH)); g.fillRect(x * z, y * z, z, z);
      }
      g.fillStyle = col;
      if ('SCFprcdDoOhmtTn'.includes(ch)) {
        if (ON_WALL.has(ch)) { g.fillStyle = COLOR['#']; g.fillRect(x * z, y * z, z, z); g.fillStyle = col; }
        g.beginPath(); g.arc(x * z + z / 2, y * z + z / 2, z * 0.36, 0, Math.PI * 2); g.fill();
      } else g.fillRect(x * z, y * z, z, z);
      if (this.reached && k !== 'wall' && !this.reached.has(y * this.w + x)) { g.fillStyle = 'rgba(0,0,0,0.55)'; g.fillRect(x * z, y * z, z, z); }
      if (z >= 16 && k !== 'wall') {
        g.fillStyle = 'rgba(255,255,255,0.75)'; g.font = `${Math.round(z * 0.38)}px system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText('SCFprcdDoOhmtTnbgkx_X^'.includes(ch) ? ch : String(this.hgt[y][x] * STEP), x * z + z / 2, y * z + z / 2);
      }
    }
    // grid lines
    if (z >= 10) {
      g.strokeStyle = 'rgba(255,255,255,0.06)'; g.lineWidth = 1; g.beginPath();
      for (let x = 0; x <= this.w; x++) { g.moveTo(x * z, 0); g.lineTo(x * z, this.h * z); }
      for (let y = 0; y <= this.h; y++) { g.moveTo(0, y * z); g.lineTo(this.w * z, y * z); }
      g.stroke();
    }
    // signs
    for (const s of this.signs) { g.fillStyle = '#6fd3ff'; g.fillRect(s.x * z + z * 0.3, s.y * z + z * 0.3, z * 0.4, z * 0.4); }
    // the route
    if (this.path.length) {
      g.strokeStyle = '#3dff9a'; g.lineWidth = Math.max(2, z * 0.12); g.beginPath();
      const s0 = this.findStart();
      if (s0) g.moveTo(s0[0] * z + z / 2, s0[1] * z + z / 2);
      for (const [x, y] of this.path) g.lineTo(x * z + z / 2, y * z + z / 2);
      g.stroke();
    }
    // the brush / rectangle under the mouse
    if (this.hover) {
      g.strokeStyle = '#fff'; g.lineWidth = 2;
      if (this.rectStart) {
        const [x0, y0] = this.rectStart, [x1, y1] = this.hover;
        g.strokeRect(Math.min(x0, x1) * z, Math.min(y0, y1) * z, (Math.abs(x1 - x0) + 1) * z, (Math.abs(y1 - y0) + 1) * z);
      } else {
        const r = this.brush - 1;
        g.strokeRect((this.hover[0] - r) * z, (this.hover[1] - r) * z, (2 * r + 1) * z, (2 * r + 1) * z);
      }
    }
    g.strokeStyle = 'rgba(255,255,255,0.25)'; g.lineWidth = 1; g.strokeRect(0, 0, this.w * z, this.h * z);
    g.restore();
  }

  private findStart(): [number, number] | null {
    for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) if (this.t[y][x] === 'S') return [x, y];
    return null;
  }

  private showHover(): void {
    if (!this.hover) { this.status.textContent = ''; return; }
    const [x, y] = this.hover, ch = this.t[y][x];
    const sign = this.signs.find((s) => s.x === x && s.y === y);
    this.status.textContent = `tile ${x}, ${y} · ${TILE_NAMES[ch] ?? ch}${kindOf(ch) !== 'wall' ? ` · floor ${(this.hgt[y][x] * STEP).toFixed(1)} m` : ''}${sign ? ` · sign "${sign.title}"` : ''}`;
  }

  private say(text: string, bad = false): void { this.report.textContent = text; this.report.classList.toggle('bad', bad); }

  // ------------------------------------------------------------ the panel ---

  private buildSide(side: HTMLElement): void {
    const pick = (btn: HTMLButtonElement, tool: Tool): void => {
      side.querySelectorAll('button.ed-tool').forEach((b) => b.classList.remove('on'));
      btn.classList.add('on'); this.tool = tool;
    };
    for (const grp of GROUPS) {
      const h = document.createElement('div'); h.className = 'ed-group'; h.textContent = grp.name; side.append(h);
      const box = document.createElement('div'); box.className = 'ed-tiles'; side.append(box);
      for (const ch of grp.tiles) {
        const b = document.createElement('button'); b.className = 'ed-tool' + (ch === '.' ? ' on' : '');
        b.innerHTML = `<i style="background:${COLOR[ch]}"></i>${TILE_NAMES[ch] ?? ch}`;
        b.title = `${TILE_NAMES[ch] ?? ch} (${ch})`;
        b.onclick = () => pick(b, { kind: 'tile', ch });
        box.append(b);
      }
    }
    // heights
    const hh = document.createElement('div'); hh.className = 'ed-group'; hh.textContent = 'Floor height'; side.append(hh);
    const hb = document.createElement('div'); hb.className = 'ed-tiles'; side.append(hb);
    const label = document.createElement('div'); label.className = 'ed-note';
    const slider = document.createElement('input'); slider.type = 'range'; slider.min = '0'; slider.max = String(MAX_HEIGHT); slider.value = String(this.setHeight);
    const show = (): void => { label.textContent = `Set to ${(this.setHeight * STEP).toFixed(1)} m (hop 1 m, climb 2 m, rocket-jump 3 m)`; };
    slider.oninput = () => { this.setHeight = +slider.value; show(); };
    show();
    for (const [mode, text] of [['set', 'Set height'], ['raise', 'Raise +0.5 m'], ['lower', 'Lower −0.5 m']] as const) {
      const b = document.createElement('button'); b.className = 'ed-tool'; b.textContent = text;
      b.onclick = () => pick(b, { kind: 'height', mode });
      hb.append(b);
    }
    side.append(slider, label);
    // signs
    const sh = document.createElement('div'); sh.className = 'ed-group'; sh.textContent = 'Sign'; side.append(sh);
    const st = document.createElement('input'); st.value = this.signText.title; st.placeholder = 'Title';
    const sx = document.createElement('input'); sx.value = this.signText.text; sx.placeholder = 'Text';
    st.oninput = () => { this.signText.title = st.value; }; sx.oninput = () => { this.signText.text = sx.value; };
    const sb = document.createElement('button'); sb.className = 'ed-tool'; sb.textContent = 'Place a sign';
    sb.onclick = () => pick(sb, { kind: 'sign' });
    side.append(st, sx, sb);
    // brush
    const bh = document.createElement('div'); bh.className = 'ed-group'; bh.textContent = 'Brush'; side.append(bh);
    const bb = document.createElement('div'); bb.className = 'ed-tiles'; side.append(bb);
    const sizes: HTMLButtonElement[] = [];
    for (const n of [1, 2, 3]) {
      const b = document.createElement('button'); b.className = 'ed-size-btn' + (n === 1 ? ' on' : ''); b.textContent = `${2 * n - 1}×${2 * n - 1}`;
      b.onclick = () => { this.brush = n; this.rectMode = false; sizes.forEach((x) => x.classList.remove('on')); b.classList.add('on'); };
      sizes.push(b); bb.append(b);
    }
    const rect = document.createElement('button'); rect.className = 'ed-size-btn'; rect.textContent = 'Rectangle';
    rect.onclick = () => { this.rectMode = true; sizes.forEach((x) => x.classList.remove('on')); rect.classList.add('on'); };
    sizes.push(rect); bb.append(rect);
    const help = document.createElement('div'); help.className = 'ed-note';
    help.textContent = 'Turrets and switches go ON a wall tile next to the floor they face. Drones and saws go back and forth along their row (or column, the capital letter). Rocket jumps work anywhere.';
    side.append(help);
  }

  private refreshFields(): void {
    (this.root.querySelector('#ed-name') as HTMLInputElement).value = this.name;
    (this.root.querySelector('#ed-w') as HTMLInputElement).value = String(this.w);
    (this.root.querySelector('#ed-h') as HTMLInputElement).value = String(this.h);
  }
  private refreshSaved(): void {
    const sel = this.root.querySelector('#ed-load') as HTMLSelectElement;
    sel.innerHTML = '<option value="">My levels…</option>';
    for (const name of Object.keys(loadMyLevels())) { const o = document.createElement('option'); o.value = name; o.textContent = name; sel.append(o); }
  }

  /** A small box with a text area (export / import / confirm). */
  private ask(title: string, text: string, ok: (value: string) => void): void {
    const modal = this.root.querySelector('#ed-modal')!, area = this.root.querySelector('#ed-modal-text') as HTMLTextAreaElement;
    this.root.querySelector('#ed-modal-title')!.textContent = title;
    area.value = text;
    modal.classList.remove('hidden');
    area.focus(); area.select();
    (this.root.querySelector('#ed-modal-ok') as HTMLButtonElement).onclick = () => { modal.classList.add('hidden'); ok(area.value); };
  }
}

/** A colour, lighter or darker. */
function shade(hex: string, k: number): string {
  const n = parseInt(hex.slice(1), 16);
  const c = (v: number): number => Math.max(0, Math.min(255, Math.round(v * k)));
  return `rgb(${c((n >> 16) & 255)},${c((n >> 8) & 255)},${c(n & 255)})`;
}
