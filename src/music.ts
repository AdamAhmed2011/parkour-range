// ============================================================================
// music.ts — fast background music, made entirely in code (no music files).
//
// A tiny "sequencer": every 16th note it decides what to play (kick, snare,
// hi-hat, bass, arpeggio) and schedules it a moment ahead on the Web Audio
// clock, which keeps the rhythm perfectly steady even if the game stutters.
// 150 beats per minute, A minor: Am – F – C – G, with sections that change
// every few bars so it doesn't get boring.
// ============================================================================

const BPM = 150;
const STEP = 60 / BPM / 4;                 // one 16th note, in seconds
const LOOKAHEAD = 0.3;                     // schedule this far ahead (survives a slow frame)

// chords as MIDI note numbers (root, third, fifth)
const CHORDS = [
  [57, 60, 64],   // A minor
  [53, 57, 60],   // F major
  [48, 52, 55],   // C major
  [55, 59, 62],   // G major
];
const ARP = [0, 1, 2, 1, 2, 0, 1, 2, 0, 2, 1, 2, 0, 1, 2, 3];   // which chord note on each 16th (3 = octave)
const hz = (midi: number): number => 440 * Math.pow(2, (midi - 69) / 12);

export class Music {
  private readonly out: GainNode;
  private next = 0;
  private step = 0;
  private timer: number | undefined;
  private volume = 0.5;
  private muted = false;

  constructor(private ctx: AudioContext, private noise: AudioBuffer) {
    this.out = ctx.createGain();
    this.out.connect(ctx.destination);
    try {
      this.volume = parseFloat(localStorage.getItem('parkour-range-music') ?? '0.5');
      if (!(this.volume >= 0)) this.volume = 0.5;
      this.muted = localStorage.getItem('parkour-range-music-muted') === '1';
    } catch { /* ignore */ }
    this.applyVolume();
  }

  start(): void {
    if (this.timer !== undefined) return;
    this.next = this.ctx.currentTime + 0.1;
    this.timer = window.setInterval(() => this.schedule(), 40);
  }

  get level(): number { return this.volume; }
  get isMuted(): boolean { return this.muted; }

  setVolume(v: number): void {
    this.volume = v;
    this.applyVolume();
    try { localStorage.setItem('parkour-range-music', String(v)); } catch { /* ignore */ }
  }

  toggle(): boolean {
    this.muted = !this.muted;
    this.applyVolume();
    try { localStorage.setItem('parkour-range-music-muted', this.muted ? '1' : '0'); } catch { /* ignore */ }
    return !this.muted;
  }

  private applyVolume(): void {
    this.out.gain.setTargetAtTime(this.muted ? 0 : this.volume * 0.55, this.ctx.currentTime, 0.05);
  }

  /** Schedule every 16th note that falls inside the look-ahead window. */
  private schedule(): void {
    if (this.ctx.state !== 'running') return;
    // only jump ahead after a long gap (e.g. the tab was hidden); small delays are caught up note by note
    if (this.next < this.ctx.currentTime - 0.5) this.next = this.ctx.currentTime + 0.05;
    while (this.next < this.ctx.currentTime + LOOKAHEAD) {
      this.playStep(this.step, this.next);
      this.next += STEP;
      this.step++;
    }
  }

  private playStep(i: number, t: number): void {
    const s = i % 16;                       // position in the bar
    const bar = Math.floor(i / 16);
    const section = Math.floor(bar / 8) % 4; // 0 intro-ish, 1 full, 2 breakdown, 3 full + extra
    const chord = CHORDS[bar % 4];

    // drums
    const fourOnFloor = section !== 2 || s < 8;
    if (s % 4 === 0 && fourOnFloor) this.kick(t);
    if (s === 4 || s === 12) this.snare(t, section === 2 ? 0.5 : 1);
    if (section === 3 && s === 15) this.snare(t, 0.5);
    if (s % 2 === 1 || section >= 1) this.hat(t, s % 4 === 2 ? 0.14 : 0.07);

    // bass: driving 8th notes, octave jump on the offbeat
    if (s % 2 === 0) this.bass(t, hz(chord[0] - 24 + (s % 4 === 2 ? 12 : 0)));

    // arpeggio (not in the first 4 bars, so the track builds up)
    if (bar >= 4 && section !== 2) {
      const idx = ARP[s];
      const note = idx === 3 ? chord[0] + 12 : chord[idx];
      this.arp(t, hz(note + 12), section === 3 ? 0.075 : 0.06);
    }
    // a soft chord stab at the start of every bar
    if (s === 0) for (const n of chord) this.pad(t, hz(n));
  }

  // ------------------------------------------------------------ voices ---

  private env(t: number, peak: number, decay: number): GainNode {
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    g.connect(this.out);
    return g;
  }

  private kick(t: number): void {
    const o = this.ctx.createOscillator();
    o.frequency.setValueAtTime(150, t);
    o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
    o.connect(this.env(t, 0.9, 0.22));
    o.start(t); o.stop(t + 0.25);
  }

  private noiseHit(t: number, type: BiquadFilterType, freq: number, peak: number, decay: number): void {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    src.connect(f).connect(this.env(t, peak, decay));
    src.start(t, Math.random() * 0.5, decay + 0.05);
  }

  private snare(t: number, amount: number): void {
    this.noiseHit(t, 'bandpass', 1900, 0.45 * amount, 0.14);
    const o = this.ctx.createOscillator();
    o.frequency.setValueAtTime(220, t);
    o.frequency.exponentialRampToValueAtTime(140, t + 0.06);
    o.connect(this.env(t, 0.18 * amount, 0.08));
    o.start(t); o.stop(t + 0.1);
  }

  private hat(t: number, peak: number): void { this.noiseHit(t, 'highpass', 7500, peak, 0.045); }

  private bass(t: number, f: number): void {
    const o = this.ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.value = f;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(900, t);
    lp.frequency.exponentialRampToValueAtTime(220, t + 0.15);
    o.connect(lp).connect(this.env(t, 0.22, 0.17));
    o.start(t); o.stop(t + 0.2);
  }

  private arp(t: number, f: number, peak: number): void {
    const o = this.ctx.createOscillator();
    o.type = 'square';
    o.frequency.value = f;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2600;
    o.connect(lp).connect(this.env(t, peak, 0.11));
    o.start(t); o.stop(t + 0.13);
  }

  private pad(t: number, f: number): void {
    const o = this.ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.value = f;
    o.connect(this.env(t, 0.05, STEP * 14));
    o.start(t); o.stop(t + STEP * 15);
  }
}
