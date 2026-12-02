// ============================================================================
// hud.ts — everything drawn on top of the 3D view (HTML elements):
// crosshair, bazooka cooldown, speed, timer, messages, settings, debug text.
// Text is only rewritten when it changes, and at most ~15 times a second,
// because touching the page every frame is surprisingly slow.
// ============================================================================

import { formatTime } from './race';

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id} in index.html`);
  return el as T;
};

export interface SliderDef {
  label: string;
  min: number;
  max: number;
  step: number;
  get: () => number;
  set: (v: number) => void;
}

/** An on/off switch in the Settings panel. */
export interface ToggleDef {
  label: string;
  get: () => boolean;
  set: (on: boolean) => void;
}

const FPS_KEY = 'parkour-range-show-fps';

export class Hud {
  private readonly crosshair = $('crosshair');
  private readonly cooldown = $('cooldown');
  private readonly cooldownFill = $('cooldown-fill');
  private readonly boosts = $('boosts');
  private readonly wallL = $('wall-left');
  private readonly wallR = $('wall-right');
  private lastBoosts = -1;
  private lastWall = 9;
  private readonly speedo = $('speedo');
  private readonly timer = $('timer');
  private readonly msg = $('msg');
  private readonly debug = $('debug');
  private readonly status = $('status');
  readonly settings = $('settings');
  private readonly hint = $('hint');
  private readonly tipBox = $('tip');
  private tipTime = 0;

  private msgTime = 0;
  private textTimer = 0;
  private lastSpeedo = '';
  private lastTimer = '';
  debugOn = false;

  // framerate counter (Settings → Show framerate). Counted over half a second of real time.
  private readonly fpsBox = $('fps');
  showFps = ((): boolean => { try { return localStorage.getItem(FPS_KEY) === '1'; } catch { return false; } })();
  private fpsFrames = 0;
  private fpsSince = performance.now();

  /** Turn the framerate counter on or off (remembered between sessions). */
  setShowFps(on: boolean): void {
    this.showFps = on;
    try { localStorage.setItem(FPS_KEY, on ? '1' : '0'); } catch { /* storage blocked: still works this session */ }
    this.fpsBox.classList.toggle('hide', !on || this.debugOn);
  }

  setPlaying(on: boolean): void {
    for (const el of [this.crosshair, this.cooldown, this.speedo, this.timer, this.boosts]) el.classList.toggle('on', on);
    if (!on) this.setWallHint(0);
    this.hint.textContent = on ? this.playHint : 'Drag to orbit · Scroll to zoom · O to play';
  }

  private playHint = '';
  /** Bottom-left hint while playing (built from the current controls). */
  setHint(text: string): void {
    this.playHint = text;
    if (this.crosshair.classList.contains('on')) this.hint.textContent = text;
  }
  setStatus(text: string | null): void {
    if (text === null) { this.status.classList.add('hidden'); return; }
    this.status.textContent = text;
    this.status.classList.remove('hidden');
  }

  message(html: string, finish = false): void {
    this.msg.innerHTML = html;
    this.msg.classList.toggle('finish', finish);
    this.msg.classList.add('show');
    this.msgTime = finish ? 4 : 1.2;
  }

  /** How many air-shot pips to show (depends on the difficulty). */
  setPipCount(n: number): void {
    if (this.boosts.children.length === n) return;
    this.boosts.innerHTML = '';
    for (let i = 0; i < n; i++) this.boosts.append(document.createElement('i'));
    this.lastBoosts = -1;
  }

  /** Pips under the crosshair: strong air boosts left (dim while on the ground: they're full). */
  setAirBoosts(n: number, grounded: boolean, rocketJumps = true): void {
    const key = (grounded ? -2 : n) + (rocketJumps ? 0 : 100);
    if (key === this.lastBoosts) return;
    this.lastBoosts = key;
    this.boosts.classList.toggle('grounded', grounded);
    this.boosts.classList.toggle('off', !rocketJumps);       // rocket jumps aren't allowed here
    [...this.boosts.children].forEach((pip, i) => pip.classList.toggle('used', i >= n));
  }

  /** A how-to tip near the bottom of the screen for a few seconds. */
  tip(title: string, text: string): void {
    this.tipBox.innerHTML = '';
    const t = document.createElement('b');
    t.textContent = title;
    const p = document.createElement('span');
    p.textContent = text;
    this.tipBox.append(t, p);
    this.tipBox.classList.add('show');
    this.tipTime = 7;
  }

  /** Flash the pips red: tried to boost with none left. */
  flashNoBoosts(): void {
    this.boosts.classList.remove('empty');
    void this.boosts.offsetWidth;                         // restart the CSS animation
    this.boosts.classList.add('empty');
  }

  /** Arrow beside the crosshair when a runnable wall is close (-1 left, +1 right). */
  setWallHint(side: number): void {
    if (side === this.lastWall) return;
    this.lastWall = side;
    this.wallL.classList.toggle('show', side < 0);
    this.wallR.classList.toggle('show', side > 0);
  }

  /** ready = 0 (just fired) .. 1 (ready). */
  setCooldown(ready: number): void {
    this.cooldownFill.style.transform = `scaleX(${ready.toFixed(3)})`;
    this.cooldown.classList.toggle('ready', ready >= 1);
  }

  update(dt: number, info: {
    speed: number; tag: string; time: number; level: string; best: number | null; debug: string; platform?: string;
  }): void {
    if (this.msgTime > 0) { this.msgTime -= dt; if (this.msgTime <= 0) this.msg.classList.remove('show'); }
    if (this.tipTime > 0) { this.tipTime -= dt; if (this.tipTime <= 0) this.tipBox.classList.remove('show'); }

    // framerate: frames drawn per second of real time (the debug panel already shows it, so hide ours then)
    this.fpsFrames++;
    const now = performance.now(), span = (now - this.fpsSince) / 1000;
    if (span >= 0.5) {
      const fps = this.fpsFrames / span;
      this.fpsBox.classList.toggle('hide', !this.showFps || this.debugOn);
      // a long gap (the game loading, a hidden tab, a paused debugger) isn't a framerate: skip that window
      if (this.showFps && span < 2) this.fpsBox.textContent = `${Math.round(fps)} FPS · ${(1000 / fps).toFixed(1)} ms`;
      this.fpsFrames = 0;
      this.fpsSince = now;
    }

    this.textTimer -= dt;
    if (this.textTimer > 0) return;
    this.textTimer = 1 / 15;

    const sp = `${info.speed.toFixed(1)} m/s${info.tag ? ` · <b>${info.tag}</b>` : ''}`;
    if (sp !== this.lastSpeedo) { this.speedo.innerHTML = sp; this.lastSpeedo = sp; }

    const tm = `${formatTime(info.time)}<small>${info.level}${info.best !== null ? ` &nbsp;·&nbsp; BEST ${formatTime(info.best)}` : ''}</small>${info.platform ? `<small class="plat">${info.platform}</small>` : ''}`;
    if (tm !== this.lastTimer) { this.timer.innerHTML = tm; this.lastTimer = tm; }

    this.debug.classList.toggle('hide', !this.debugOn);
    if (this.debugOn) this.debug.textContent = info.debug;
  }

  buildSettings(defs: SliderDef[], toggles: ToggleDef[] = []): void {
    const box = $('sliders');
    for (const t of toggles) {
      const row = document.createElement('label');
      row.className = 'row toggle';
      const name = document.createElement('span');
      name.textContent = t.label;
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = t.get();
      input.tabIndex = -1;
      input.addEventListener('change', () => t.set(input.checked));
      row.append(name, input);
      box.append(row);
    }
    const fmt = (v: number): string => (Math.abs(v) < 10 ? v.toFixed(2) : v.toFixed(1));
    for (const d of defs) {
      const row = document.createElement('label');
      row.className = 'row';
      const name = document.createElement('span');
      name.textContent = d.label;
      const out = document.createElement('output');
      out.textContent = fmt(d.get());
      const input = document.createElement('input');
      input.type = 'range';
      input.min = String(d.min);
      input.max = String(d.max);
      input.step = String(d.step);
      input.value = String(d.get());
      input.tabIndex = -1;
      input.addEventListener('input', () => { const v = parseFloat(input.value); d.set(v); out.textContent = fmt(v); });
      row.append(name, input, out);
      box.append(row);
    }
  }

  toggleSettings(): void { this.settings.classList.toggle('hide'); }
}
