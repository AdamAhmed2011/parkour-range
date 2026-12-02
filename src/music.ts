// ============================================================================
// music.ts — background music, made entirely in code (no music files).
//
// A tiny "sequencer": every 16th note it decides what to play (drums, bass,
// arpeggio, chords, a melody) and schedules it a moment ahead on the Web Audio
// clock, which keeps the rhythm perfectly steady even if the game stutters.
//
// There are several SONGS (see SONGS below): one for each world and a faster
// one for the expert levels. Each song is just a description: tempo, chords,
// and which drum / bass / arpeggio style to use. The melody is made up from
// the chords by a small seeded random generator, so it is the same every time.
// Songs change at the start of a bar, so the beat never stumbles.
// ============================================================================

const LOOKAHEAD = 0.3;                     // schedule this far ahead (survives a slow frame)
const hz = (midi: number): number => 440 * Math.pow(2, (midi - 69) / 12);

type Drums = 'four' | 'tick' | 'bounce' | 'halftime' | 'drive' | 'shuffle' | 'breakbeat';
type Bass = 'eighths' | 'walk' | 'offbeat' | 'sub' | 'gallop' | 'octave';

interface Song {
  name: string;
  bpm: number;
  /** one chord per bar (MIDI notes: root, third, fifth) */
  chords: number[][];
  drums: Drums;
  bass: Bass;
  /** which chord note on each 16th (3 = root an octave up); null = no arpeggio */
  arp: number[] | null;
  arpWave: OscillatorType;
  /** melody instrument (null = no melody) */
  lead: OscillatorType | null;
  /** chord sound at the start of each bar */
  pad: OscillatorType;
  /** seed for the made-up melody */
  seed: number;
}

/**
 * The songs. 0-3 = worlds 1-4, 4 = expert levels, 5-8 = each world's second song, 9 = the very
 * last level, 10-13 = each world's third song, 14 = the second expert song, 19-24 = World 5 (Indoors),
 * 15-18 = spare.
 */
export const SONGS: Song[] = [
  { name: 'Range', bpm: 150, seed: 1, drums: 'four', bass: 'eighths', arpWave: 'square', lead: null, pad: 'triangle',
    chords: [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]],                       // Am F C G
    arp: [0, 1, 2, 1, 2, 0, 1, 2, 0, 2, 1, 2, 0, 1, 2, 3] },
  { name: 'Clockwork', bpm: 132, seed: 7, drums: 'tick', bass: 'walk', arpWave: 'triangle', lead: 'square', pad: 'sine',
    chords: [[50, 53, 57], [46, 50, 53], [43, 46, 50], [45, 49, 52]],                       // Dm Bb Gm A
    arp: [0, 2, 1, 2, 0, 2, 1, 2, 0, 2, 1, 2, 3, 2, 1, 2] },
  { name: 'Gadgets', bpm: 140, seed: 21, drums: 'bounce', bass: 'offbeat', arpWave: 'sawtooth', lead: 'triangle', pad: 'triangle',
    chords: [[48, 52, 55], [43, 47, 50], [45, 48, 52], [41, 45, 48]],                       // C G Am F
    arp: [0, 1, 2, 3, 0, 1, 2, 3, 0, 1, 2, 3, 2, 1, 0, 1] },
  { name: 'Demolition', bpm: 96, seed: 42, drums: 'halftime', bass: 'sub', arpWave: 'square', lead: 'sawtooth', pad: 'sawtooth',
    chords: [[52, 55, 59], [48, 52, 55], [50, 54, 57], [47, 51, 54]],                       // Em C D B
    arp: null },
  { name: 'Expert', bpm: 168, seed: 99, drums: 'drive', bass: 'gallop', arpWave: 'square', lead: 'sawtooth', pad: 'triangle',
    chords: [[54, 57, 61], [50, 54, 57], [57, 61, 64], [52, 56, 59]],                       // F#m D A E
    arp: [0, 1, 2, 3, 2, 1, 0, 1, 2, 3, 2, 1, 0, 2, 1, 3] },
  { name: 'Skyline', bpm: 124, seed: 3, drums: 'shuffle', bass: 'walk', arpWave: 'triangle', lead: 'square', pad: 'triangle',
    chords: [[52, 55, 59], [48, 52, 55], [55, 59, 62], [50, 54, 57]],                       // Em C G D
    arp: [0, 2, 1, 2, 3, 2, 1, 2, 0, 2, 1, 2, 3, 1, 2, 1] },
  { name: 'Escapement', bpm: 112, seed: 13, drums: 'tick', bass: 'octave', arpWave: 'triangle', lead: 'triangle', pad: 'sine',
    chords: [[57, 60, 64], [50, 53, 57], [52, 56, 59], [57, 60, 64]],                       // Am Dm E Am
    arp: [0, 1, 2, 3, 2, 1, 0, 1, 2, 3, 2, 1, 0, 1, 2, 3] },
  { name: 'Bounce House', bpm: 128, seed: 31, drums: 'bounce', bass: 'octave', arpWave: 'square', lead: 'sawtooth', pad: 'triangle',
    chords: [[53, 57, 60], [48, 52, 55], [50, 53, 57], [46, 50, 53]],                       // F C Dm Bb
    arp: [3, 2, 1, 0, 1, 2, 3, 2, 1, 0, 1, 2, 3, 2, 1, 2] },
  { name: 'Wrecking Ball', bpm: 92, seed: 57, drums: 'breakbeat', bass: 'sub', arpWave: 'square', lead: 'square', pad: 'sawtooth',
    chords: [[48, 51, 55], [44, 48, 51], [51, 55, 58], [46, 50, 53]],                       // Cm Ab Eb Bb
    arp: null },
  { name: 'Finale', bpm: 160, seed: 77, drums: 'drive', bass: 'gallop', arpWave: 'sawtooth', lead: 'sawtooth', pad: 'triangle',
    chords: [[47, 50, 54], [43, 47, 50], [50, 54, 57], [45, 49, 52]],                       // Bm G D A
    arp: [0, 1, 2, 3, 0, 1, 2, 3, 0, 2, 1, 3, 0, 2, 1, 3] },
  { name: 'Daybreak', bpm: 136, seed: 101, drums: 'four', bass: 'octave', arpWave: 'square', lead: 'triangle', pad: 'triangle',
    chords: [[55, 59, 62], [50, 54, 57], [52, 55, 59], [48, 52, 55]],                       // G D Em C
    arp: [0, 1, 2, 1, 0, 1, 2, 3, 0, 1, 2, 1, 0, 2, 3, 2] },
  { name: 'Tick Tock', bpm: 120, seed: 202, drums: 'tick', bass: 'walk', arpWave: 'triangle', lead: 'square', pad: 'sine',
    chords: [[43, 46, 50], [51, 55, 58], [48, 51, 55], [50, 54, 57]],                       // Gm Eb Cm D
    arp: [0, 2, 0, 2, 1, 2, 1, 2, 0, 2, 0, 2, 3, 2, 1, 2] },
  { name: 'Jetstream', bpm: 146, seed: 303, drums: 'bounce', bass: 'gallop', arpWave: 'sawtooth', lead: 'triangle', pad: 'triangle',
    chords: [[57, 61, 64], [52, 56, 59], [54, 57, 61], [50, 54, 57]],                       // A E F#m D
    arp: [0, 1, 2, 3, 2, 1, 0, 1, 2, 3, 2, 1, 0, 1, 2, 3] },
  { name: 'Heavy Machinery', bpm: 100, seed: 404, drums: 'halftime', bass: 'sub', arpWave: 'square', lead: 'sawtooth', pad: 'sawtooth',
    chords: [[50, 53, 57], [46, 50, 53], [48, 52, 55], [45, 48, 52]],                       // Dm Bb C Am
    arp: null },
  { name: 'Overdrive', bpm: 174, seed: 505, drums: 'breakbeat', bass: 'octave', arpWave: 'square', lead: 'sawtooth', pad: 'triangle',
    chords: [[49, 52, 56], [45, 49, 52], [52, 56, 59], [47, 51, 54]],                       // C#m A E B
    arp: [0, 1, 2, 3, 2, 1, 0, 2, 1, 3, 2, 1, 0, 1, 2, 3] },
  { name: 'Warehouse', bpm: 118, seed: 606, drums: 'breakbeat', bass: 'walk', arpWave: 'triangle', lead: 'square', pad: 'sine',
    chords: [[45, 48, 52], [41, 45, 48], [43, 47, 50], [40, 43, 47]],                       // Am F G Em
    arp: [0, 2, 1, 2, 0, 2, 1, 3, 0, 2, 1, 2, 0, 1, 2, 3] },
  { name: 'Night Shift', bpm: 104, seed: 707, drums: 'shuffle', bass: 'sub', arpWave: 'triangle', lead: 'triangle', pad: 'sine',
    chords: [[50, 53, 57], [55, 58, 62], [52, 55, 59], [57, 61, 64]],                       // Dm Gm Em A
    arp: [0, 1, 2, 1, 3, 2, 1, 2, 0, 1, 2, 1, 3, 1, 2, 0] },
  { name: 'Puzzle Box', bpm: 96, seed: 808, drums: 'tick', bass: 'walk', arpWave: 'sine', lead: 'triangle', pad: 'triangle',
    chords: [[48, 52, 55], [45, 48, 52], [41, 45, 48], [43, 47, 50]],                       // C Am F G
    arp: [0, 1, 2, 3, 2, 1, 0, 1, 2, 3, 2, 1, 0, 2, 1, 2] },
  { name: 'Brain Teaser', bpm: 112, seed: 909, drums: 'bounce', bass: 'octave', arpWave: 'triangle', lead: 'square', pad: 'sine',
    chords: [[53, 57, 60], [50, 53, 57], [46, 50, 53], [48, 52, 55]],                       // F Dm Bb C
    arp: [3, 2, 1, 0, 1, 2, 3, 1, 3, 2, 1, 0, 2, 1, 0, 1] },
  // ---- World 5 (Indoors): dark synth: minor keys, mid tempo, big pads and rolling arpeggios
  { name: 'Low Light', bpm: 118, seed: 2101, drums: 'four', bass: 'octave', arpWave: 'triangle', lead: 'triangle', pad: 'sawtooth',
    chords: [[45, 48, 52], [41, 45, 48], [36, 40, 43], [43, 47, 50]],                       // Am F C G
    arp: [0, 1, 2, 1, 0, 1, 2, 3, 0, 1, 2, 1, 0, 2, 3, 2] },
  { name: 'Sublevel', bpm: 104, seed: 2202, drums: 'halftime', bass: 'sub', arpWave: 'sine', lead: 'square', pad: 'sawtooth',
    chords: [[38, 41, 45], [34, 38, 41], [36, 40, 43], [33, 37, 40]],                       // Dm Bb C A
    arp: [0, 2, 1, 2, 0, 2, 1, 3, 0, 2, 1, 2, 3, 2, 1, 2] },
  { name: 'Neon Vents', bpm: 126, seed: 2303, drums: 'shuffle', bass: 'walk', arpWave: 'square', lead: 'triangle', pad: 'triangle',
    chords: [[40, 43, 47], [36, 40, 43], [43, 47, 50], [38, 42, 45]],                       // Em C G D
    arp: [0, 1, 2, 3, 0, 1, 2, 3, 1, 2, 3, 2, 1, 2, 3, 1] },
  { name: 'Iron Lungs', bpm: 96, seed: 2404, drums: 'breakbeat', bass: 'sub', arpWave: 'triangle', lead: 'sawtooth', pad: 'sawtooth',
    chords: [[41, 44, 48], [39, 43, 46], [37, 41, 44], [36, 40, 43]],                       // Fm Eb Db C
    arp: [0, 0, 2, 0, 1, 0, 2, 0, 0, 0, 2, 0, 3, 0, 2, 1] },
  { name: 'Afterhours', bpm: 112, seed: 2505, drums: 'tick', bass: 'octave', arpWave: 'sine', lead: 'triangle', pad: 'triangle',
    chords: [[42, 45, 49], [38, 42, 45], [45, 49, 52], [40, 44, 47]],                       // F#m D A E
    arp: [3, 2, 1, 0, 1, 2, 3, 2, 3, 2, 1, 0, 1, 0, 1, 2] },
  { name: 'Containment', bpm: 132, seed: 2606, drums: 'drive', bass: 'eighths', arpWave: 'triangle', lead: 'square', pad: 'sawtooth',
    chords: [[44, 47, 51], [40, 44, 47], [42, 46, 49], [39, 42, 46]],                       // G#m E F# D#m
    arp: [0, 1, 0, 2, 0, 1, 0, 3, 0, 1, 0, 2, 1, 2, 1, 3] },
];

/** Each world's songs, in the order its levels take turns with them (index = level number in the world, mod the count). */
const WORLD_SONGS = [[10, 0, 5], [11, 1, 6], [12, 2, 7], [13, 3, 8], [19, 20, 21, 22, 23, 24], [18, 17]];

/** Which song a level plays: its world's songs take turns, expert levels the fast ones, the last level its own. */
export function songFor(world: number, numberInWorld: number, expert: boolean, last: boolean): number {
  if (last) return 9;
  if (expert) return numberInWorld % 2 === 0 ? 4 : 14;
  const list = WORLD_SONGS[Math.min(world, WORLD_SONGS.length - 1)];
  return list[numberInWorld % list.length];
}

/** A 4-bar melody (one note or rest per 8th note), made up from the song's chords. */
function makeMelody(song: Song): (number | null)[] {
  let a = song.seed * 9301 + 49297;
  const rnd = (): number => { a = (a * 9301 + 49297) % 233280; return a / 233280; };
  const out: (number | null)[] = [];
  let prev = song.chords[0][0] + 12;
  for (let bar = 0; bar < 4; bar++) {
    const ch = song.chords[bar].map((n) => n + 12);
    const tones = [...ch, ch[0] + 12];
    for (let e = 0; e < 8; e++) {
      if (e > 0 && rnd() < 0.3) { out.push(null); continue; }        // a rest now and then
      let n: number;
      if (e === 0 || rnd() < 0.6) n = tones[Math.floor(rnd() * tones.length)];   // a chord note
      else n = prev + (rnd() < 0.5 ? 2 : -2);                          // a step up or down
      if (Math.abs(n - prev) > 9) n += n > prev ? -12 : 12;            // no huge leaps
      out.push(n);
      prev = n;
    }
  }
  return out;
}

export class Music {
  private readonly out: GainNode;
  private next = 0;
  private step = 0;
  private timer: number | undefined;
  private volume = 0.5;
  private muted = false;
  private song = SONGS[0];
  private melody = makeMelody(SONGS[0]);
  private wanted = 0;
  private dist: WaveShaperNode;

  constructor(private ctx: AudioContext, private noise: AudioBuffer) {
    this.out = ctx.createGain();
    this.out.connect(ctx.destination);
    // a gentle distortion for the heavy bass
    this.dist = ctx.createWaveShaper();
    const curve = new Float32Array(256);
    for (let i = 0; i < 256; i++) { const x = (i / 255) * 2 - 1; curve[i] = Math.tanh(x * 3.5); }
    this.dist.curve = curve;
    this.dist.connect(this.out);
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

  /** Play another song (it starts at the next bar). */
  setSong(index: number): void { this.wanted = Math.max(0, Math.min(SONGS.length - 1, index)); }
  get songName(): string { return this.song.name; }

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

  private get stepLen(): number { return 60 / this.song.bpm / 4; }   // one 16th note, in seconds

  /** Schedule every 16th note that falls inside the look-ahead window. */
  private schedule(): void {
    if (this.ctx.state !== 'running') return;
    // only jump ahead after a long gap (e.g. the tab was hidden); small delays are caught up note by note
    if (this.next < this.ctx.currentTime - 0.5) this.next = this.ctx.currentTime + 0.05;
    while (this.next < this.ctx.currentTime + LOOKAHEAD) {
      if (this.step % 16 === 0 && SONGS[this.wanted] !== this.song) {   // change song on a bar line
        this.song = SONGS[this.wanted];
        this.melody = makeMelody(this.song);
        this.step = 0;
      }
      this.playStep(this.step, this.next);
      this.next += this.stepLen;
      this.step++;
    }
  }

  private playStep(i: number, t: number): void {
    const S = this.song;
    const s = i % 16;                       // position in the bar
    const bar = Math.floor(i / 16);
    const section = Math.floor(bar / 8) % 4; // 0 build-up, 1 full, 2 breakdown, 3 full + melody
    const chord = S.chords[bar % S.chords.length];
    const full = section !== 2;

    this.drums(S.drums, s, t, section);
    this.bassLine(S.bass, s, t, chord, section);

    // arpeggio (not in the first 4 bars, so the track builds up)
    if (S.arp && bar >= 4 && full) {
      const idx = S.arp[s];
      const note = idx === 3 ? chord[0] + 12 : chord[idx];
      this.arp(t, hz(note + 12), section === 3 ? 0.07 : 0.055, S.arpWave);
    }
    // melody: in the 2nd half of the song (and the breakdown, softly)
    if (S.lead && section >= 2 && s % 2 === 0) {
      const n = this.melody[(bar % 4) * 8 + s / 2];
      if (n !== null) this.lead(t, hz(n + 12), section === 2 ? 0.05 : 0.075, S.lead);
    }
    // chords at the start of every bar (power chords for Demolition, on the beats)
    if (S.drums === 'halftime') {
      if (s === 0 || s === 6 || s === 10) for (const n of [chord[0], chord[0] + 7, chord[0] + 12]) this.pad(t, hz(n - 12), S.pad, 0.035, 5);
    } else if (s === 0) for (const n of chord) this.pad(t, hz(n), S.pad, 0.05, 14);
  }

  private drums(style: Drums, s: number, t: number, section: number): void {
    const brk = section === 2;
    switch (style) {
      case 'four':
        if (s % 4 === 0 && (!brk || s < 8)) this.kick(t);
        if (s === 4 || s === 12) this.snare(t, brk ? 0.5 : 1);
        if (section === 3 && s === 15) this.snare(t, 0.5);
        if (s % 2 === 1 || section >= 1) this.hat(t, s % 4 === 2 ? 0.14 : 0.07);
        break;
      case 'tick':                          // a ticking clock: tick-tock on every 8th
        if (s === 0 || s === 8 || (!brk && s === 10)) this.kick(t);
        if ((s === 4 || s === 12) && !brk) this.snare(t, 0.7);
        if (s % 2 === 0) this.click(t, s % 4 === 0 ? 1900 : 1400);
        if (section === 3 && s % 2 === 1) this.hat(t, 0.05);
        break;
      case 'bounce':                        // four on the floor with open hats on the off-beat
        if (s % 4 === 0 && !brk) this.kick(t);
        if (s === 4 || s === 12) this.clap(t);
        if (s % 4 === 2) this.openHat(t);
        if (section >= 1 && s % 2 === 1) this.hat(t, 0.05);
        break;
      case 'halftime':                      // slow and heavy, with metal clanks
        if (s === 0 || s === 3 || (s === 10 && !brk)) this.kick(t);
        if (s === 8) this.snare(t, 1.2);
        if (s % 2 === 0) this.hat(t, 0.06);
        if (s === 14 || (section === 3 && s === 6)) this.clank(t);
        break;
      case 'shuffle': {                     // a swung groove: every other 16th comes a little late
        const swing = s % 2 === 1 ? this.stepLen * 0.33 : 0;
        if (s === 0 || s === 7 || (s === 10 && !brk)) this.kick(t);
        if (s === 4 || s === 12) this.snare(t, brk ? 0.5 : 0.9);
        if (s % 2 === 0 || section >= 1) this.hat(t + swing, s % 4 === 0 ? 0.1 : 0.06);
        break;
      }
      case 'breakbeat':                     // a chopped-up funky beat
        if (s === 0 || s === 10 || (!brk && s === 6)) this.kick(t);
        if (s === 4 || s === 12 || (section === 3 && s === 15)) this.snare(t, s === 15 ? 0.5 : 1.1);
        if (s % 2 === 0) this.hat(t, s % 4 === 2 ? 0.1 : 0.06);
        if (s === 13 && !brk) this.clank(t);
        break;
      case 'drive':                         // fast: kick on every beat, 16th hats, snare fills
        if (s % 4 === 0) this.kick(t);
        if (s === 4 || s === 12) this.snare(t, 1);
        if (section === 3 && s >= 13) this.snare(t, 0.45);
        this.hat(t, s % 2 === 0 ? 0.09 : 0.05);
        break;
    }
  }

  private bassLine(style: Bass, s: number, t: number, chord: number[], section: number): void {
    const root = chord[0] - 24;
    switch (style) {
      case 'eighths':
        if (s % 2 === 0) this.bass(t, hz(root + (s % 4 === 2 ? 12 : 0)), 0.22);
        break;
      case 'walk':                          // root, fifth, octave, fifth...
        if (s % 2 === 0) this.bass(t, hz(root + [0, 7, 12, 7][(s / 2) % 4]), 0.2, 'triangle');
        break;
      case 'offbeat':
        if (s % 4 === 2) this.bass(t, hz(root + 12), 0.24);
        if (s === 0) this.bass(t, hz(root), 0.18);
        break;
      case 'sub':                           // long, distorted
        if (s === 0 || s === 3 || s === 10) this.bass(t, hz(root), section === 2 ? 0.14 : 0.26, 'sawtooth', 0.45, true);
        break;
      case 'octave':                        // bouncing between low and high on every 16th
        if (section !== 2 || s % 4 === 0) this.bass(t, hz(root + (s % 2 ? 12 : 0)), 0.17, 'square', 0.11);
        break;
      case 'gallop':                        // da-da-DUM
        if (s % 4 !== 1) this.bass(t, hz(root + (s % 8 === 6 ? 12 : 0)), 0.22);
        break;
    }
  }

  // ------------------------------------------------------------ voices ---

  private env(t: number, peak: number, decay: number, dest: AudioNode = this.out): GainNode {
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    g.connect(dest);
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

  private clap(t: number): void {
    for (const d of [0, 0.012, 0.024]) this.noiseHit(t + d, 'bandpass', 1400, 0.25, 0.09);
  }

  private hat(t: number, peak: number): void { this.noiseHit(t, 'highpass', 7500, peak, 0.045); }
  private openHat(t: number): void { this.noiseHit(t, 'highpass', 6500, 0.09, 0.22); }

  /** a wood-block tick (the clock) */
  private click(t: number, f: number): void {
    const o = this.ctx.createOscillator();
    o.type = 'sine';
    o.frequency.value = f;
    o.connect(this.env(t, 0.09, 0.035));
    o.start(t); o.stop(t + 0.05);
  }

  /** a metal clank (two clashing tones) */
  private clank(t: number): void {
    for (const f of [420, 597]) {
      const o = this.ctx.createOscillator();
      o.type = 'square';
      o.frequency.value = f;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass'; bp.frequency.value = f * 2; bp.Q.value = 6;
      o.connect(bp).connect(this.env(t, 0.12, 0.3));
      o.start(t); o.stop(t + 0.32);
    }
    this.noiseHit(t, 'bandpass', 3000, 0.12, 0.12);
  }

  private bass(t: number, f: number, peak: number, wave: OscillatorType = 'sawtooth', len = 0.17, distort = false): void {
    const o = this.ctx.createOscillator();
    o.type = wave;
    o.frequency.value = f;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(900, t);
    lp.frequency.exponentialRampToValueAtTime(220, t + Math.max(0.15, len * 0.8));
    o.connect(lp).connect(this.env(t, peak, len, distort ? this.dist : this.out));
    o.start(t); o.stop(t + len + 0.03);
  }

  private arp(t: number, f: number, peak: number, wave: OscillatorType): void {
    const o = this.ctx.createOscillator();
    o.type = wave;
    o.frequency.value = f;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2600;
    o.connect(lp).connect(this.env(t, peak, 0.11));
    o.start(t); o.stop(t + 0.13);
  }

  private lead(t: number, f: number, peak: number, wave: OscillatorType): void {
    const o = this.ctx.createOscillator();
    o.type = wave;
    o.frequency.value = f;
    const vib = this.ctx.createOscillator();              // a little vibrato
    vib.frequency.value = 5.5;
    const vg = this.ctx.createGain();
    vg.gain.value = f * 0.006;
    vib.connect(vg).connect(o.frequency);
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 3200;
    const len = this.stepLen * 1.8;
    o.connect(lp).connect(this.env(t, peak, len));
    o.start(t); o.stop(t + len + 0.03);
    vib.start(t); vib.stop(t + len + 0.03);
  }

  private pad(t: number, f: number, wave: OscillatorType, peak: number, steps: number): void {
    const o = this.ctx.createOscillator();
    o.type = wave;
    o.frequency.value = f;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = wave === 'sawtooth' ? 1400 : 4000;
    o.connect(lp).connect(this.env(t, peak, this.stepLen * steps));
    o.start(t); o.stop(t + this.stepLen * (steps + 1));
  }
}
