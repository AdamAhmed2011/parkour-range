// ============================================================================
// fx.ts — little bursts of particles: dust when you land, sparks off a rail,
// a puff from a jump pad, confetti from a target. Purely for looks.
//
// All particles are ONE Points object (one draw call). Each has a position,
// velocity, colour, size and life; dead ones are reused.
// ============================================================================

import * as THREE from 'three';

const MAX = 600;

const VERT = /* glsl */`
  attribute float size; attribute float alpha; attribute vec3 tint;
  varying float vAlpha; varying vec3 vTint;
  void main() {
    vAlpha = alpha; vTint = tint;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = size <= 0.0 ? 0.0 : size * (300.0 / -mv.z);
    gl_Position = projectionMatrix * mv;
  }`;
const FRAG = /* glsl */`
  varying float vAlpha; varying vec3 vTint;
  void main() {
    vec2 d = gl_PointCoord - 0.5;
    float r = dot(d, d);
    if (r > 0.25) discard;
    gl_FragColor = vec4(vTint, vAlpha * (1.0 - r * 4.0));
  }`;

export class Effects {
  private pos = new Float32Array(MAX * 3);
  private vel = new Float32Array(MAX * 3);
  private col = new Float32Array(MAX * 3);
  private size = new Float32Array(MAX);
  private alpha = new Float32Array(MAX);
  private life = new Float32Array(MAX);
  private maxLife = new Float32Array(MAX);
  private grav = new Float32Array(MAX);
  private next = 0;
  private points: THREE.Points;
  private readonly c = new THREE.Color();

  constructor(scene: THREE.Scene) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('tint', new THREE.BufferAttribute(this.col, 3));
    g.setAttribute('size', new THREE.BufferAttribute(this.size, 1));
    g.setAttribute('alpha', new THREE.BufferAttribute(this.alpha, 1));
    this.points = new THREE.Points(g, new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, blending: THREE.NormalBlending,
    }));
    this.points.frustumCulled = false;
    scene.add(this.points);
  }

  /**
   * A burst of `n` particles at p. spread = random speed, up = extra upward speed,
   * glow = colour brightness (above 1 glows with bloom), gravity = how fast they fall.
   */
  /** false = no particles at all (Potato mode) */
  enabled = true;

  burst(p: THREE.Vector3, n: number, color: number, o: { spread?: number; up?: number; size?: number; life?: number; glow?: number; gravity?: number; ring?: boolean } = {}): void {
    if (!this.enabled) return;
    const spread = o.spread ?? 2, up = o.up ?? 1, glow = o.glow ?? 1;
    this.c.setHex(color).multiplyScalar(glow);
    for (let k = 0; k < n; k++) {
      const i = this.next; this.next = (this.next + 1) % MAX;
      const a = Math.random() * Math.PI * 2;
      const s = o.ring ? spread * (0.7 + Math.random() * 0.3) : spread * Math.random();
      this.pos.set([p.x, p.y, p.z], i * 3);
      this.vel.set([Math.cos(a) * s, up * (0.4 + Math.random() * 0.8), Math.sin(a) * s], i * 3);
      this.col.set([this.c.r, this.c.g, this.c.b], i * 3);
      this.size[i] = (o.size ?? 0.18) * (0.6 + Math.random() * 0.8);
      this.maxLife[i] = this.life[i] = (o.life ?? 0.6) * (0.6 + Math.random() * 0.6);
      this.grav[i] = o.gravity ?? 4;
    }
  }

  private idle = false;

  update(dt: number): void {
    let alive = false;
    for (let i = 0; i < MAX; i++) {
      if (this.life[i] <= 0) { this.alpha[i] = 0; this.size[i] = 0; continue; }   // size 0 = not drawn at all
      alive = true;
      this.life[i] -= dt;
      const k = i * 3;
      this.vel[k + 1] -= this.grav[i] * dt;
      const drag = Math.exp(-2.5 * dt);
      this.vel[k] *= drag; this.vel[k + 2] *= drag;
      this.pos[k] += this.vel[k] * dt; this.pos[k + 1] += this.vel[k + 1] * dt; this.pos[k + 2] += this.vel[k + 2] * dt;
      this.alpha[i] = Math.max(0, this.life[i] / this.maxLife[i]) * 0.9;
    }
    if (!alive && this.idle) return;                        // nothing alive (and already cleared): skip the upload
    this.idle = !alive;
    const g = this.points.geometry;
    (g.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (g.attributes.alpha as THREE.BufferAttribute).needsUpdate = true;
    (g.attributes.tint as THREE.BufferAttribute).needsUpdate = true;
    (g.attributes.size as THREE.BufferAttribute).needsUpdate = true;
  }
}

/** Speed lines at the edges of the screen when you're going really fast (a CSS overlay, almost free). */
export class SpeedLines {
  private el: HTMLDivElement;
  private shown = 0;
  constructor() {
    this.el = document.createElement('div');
    this.el.id = 'speedlines';
    document.body.appendChild(this.el);
  }
  update(dt: number, speed: number, on: boolean): void {
    const target = on ? Math.max(0, Math.min(0.55, (speed - 11.5) / 9)) : 0;
    this.shown += (target - this.shown) * Math.min(1, dt * 8);
    this.el.style.opacity = this.shown.toFixed(3);
    if (this.shown > 0.01) this.el.style.transform = `rotate(${(Math.random() * 6).toFixed(1)}deg)`;   // flicker
  }
}
