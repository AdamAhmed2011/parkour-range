// ============================================================================
// audio.ts — sound effects, made from noise and tones (no sound files needed).
// Browsers only allow audio after a click, so unlock() is called on the first click.
// ============================================================================

import { Music } from './music';

export class Sound {
  /** Background music (created on the first click, like all audio). */
  music: Music | null = null;

  private ctx: AudioContext | null = null;
  private noise: AudioBuffer | null = null;

  private windGain: GainNode | null = null;
  private song = 0;

  /** Which song to play (see music.ts SONGS); remembered until the music starts on the first click. */
  setSong(index: number): void { this.song = index; this.music?.setSong(index); }
  /** the song that is (or will be) playing */
  get songIndex(): number { return this.song; }

  unlock(): void {
    if (this.ctx) { void this.ctx.resume(); return; }
    try {
      this.ctx = new AudioContext();
      const len = Math.floor(this.ctx.sampleRate * 1.2);
      this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.startWind();
      this.music = new Music(this.ctx, this.noise);
      this.music.setSong(this.song);
      this.music.start();
    } catch {
      this.ctx = null;
    }
  }

  /** A soft, slowly swelling wind in the background. */
  private startWind(): void {
    const ctx = this.ctx;
    if (!ctx || !this.noise) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 380;
    const gain = ctx.createGain();
    gain.gain.value = 0.035;
    // a very slow wobble on the volume and tone = gusts
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.09;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.02;
    lfo.connect(lfoGain).connect(gain.gain);
    const lfo2Gain = ctx.createGain();
    lfo2Gain.gain.value = 140;
    lfo.connect(lfo2Gain).connect(filter.frequency);
    src.connect(filter).connect(gain).connect(ctx.destination);
    src.start();
    lfo.start();
    this.windGain = gain;
  }

  /** Louder wind when you're moving fast. */
  setSpeed(speed: number): void {
    if (!this.windGain || !this.ctx) return;
    this.windGain.gain.setTargetAtTime(0.03 + Math.min(0.09, speed * 0.005), this.ctx.currentTime, 0.4);
  }

  /** A burst of filtered noise: the building block of every sound here. */
  private burst(type: BiquadFilterType, freqFrom: number, freqTo: number, gain: number, length: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.noise || ctx.state !== 'running') return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(freqFrom, t);
    filter.frequency.exponentialRampToValueAtTime(Math.max(20, freqTo), t + length);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + length);
    src.connect(filter).connect(g).connect(ctx.destination);
    src.start(t, Math.random() * 0.3, length + 0.05);
  }

  private tone(freqFrom: number, freqTo: number, gain: number, length: number): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.frequency.setValueAtTime(freqFrom, t);
    osc.frequency.exponentialRampToValueAtTime(freqTo, t + length);
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + length);
    osc.connect(g).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + length + 0.02);
  }

  launch(): void {        // rocket leaves the tube: whoosh + thump
    this.burst('bandpass', 2400, 500, 0.35, 0.35);
    this.tone(160, 55, 0.35, 0.18);
  }

  explosion(distance: number): void {
    const v = Math.max(0.15, 1 - distance / 60);
    this.burst('lowpass', 1800, 90, 0.9 * v, 0.9);
    this.tone(90, 30, 0.6 * v, 0.5);
  }

  land(speed: number): void {
    if (speed < 6) return;
    this.burst('lowpass', 900, 120, Math.min(0.25, speed * 0.015), 0.15);
  }

  crumble(): void {         // a wall breaking: low rumble + crunchy bits
    this.burst('lowpass', 700, 60, 0.6, 0.9);
    this.burst('bandpass', 2600, 400, 0.25, 0.4);
  }

  /** Died (spikes, a hit, a fall): a heavy thud, a crunch, and a tone falling away. */
  death(): void {
    this.burst('lowpass', 500, 40, 0.75, 0.55);
    this.burst('bandpass', 1800, 250, 0.3, 0.3);
    this.tone(330, 55, 0.3, 0.7);
    this.tone(220, 40, 0.18, 0.9);
  }

  zap(): void {             // touched a laser
    this.tone(1400, 180, 0.25, 0.22);
    this.burst('highpass', 3000, 1500, 0.2, 0.12);
  }

  crack(): void {           // a cracked floor starts to give way
    this.burst('bandpass', 1400, 300, 0.18, 0.25);
  }

  boing(): void {           // a jump pad
    this.tone(180, 720, 0.22, 0.32);
    this.burst('lowpass', 600, 120, 0.15, 0.2);
  }

  whoosh(): void {          // a speed strip
    this.burst('bandpass', 600, 3200, 0.22, 0.45);
  }

  grind(): void {           // landing on a rail
    this.burst('highpass', 5200, 2600, 0.12, 0.35);
    this.tone(1900, 1500, 0.05, 0.3);
  }

  ding(): void {            // a target hit
    this.tone(1320, 1300, 0.18, 0.5);
    this.tone(1980, 1960, 0.08, 0.4);
  }

  clank(): void {           // a gate / bridge / crate moving
    this.burst('lowpass', 900, 80, 0.3, 0.5);
    this.tone(70, 45, 0.25, 0.35);
  }

  jump(): void { this.burst('highpass', 1800, 900, 0.05, 0.08); }
  click(): void { this.tone(700, 500, 0.06, 0.05); }
}
