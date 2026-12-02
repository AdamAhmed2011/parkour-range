// ============================================================================
// textures.ts — the game's textures, all drawn in code on a canvas (no image
// files): metal floor panels, cracked stone, hazard stripes, wooden crates.
// Each is drawn once and shared.
// ============================================================================

import * as THREE from 'three';

const cache = new Map<string, THREE.CanvasTexture>();

/** Draw a texture once (size x size pixels) and keep it. */
function make(name: string, size: number, draw: (g: CanvasRenderingContext2D, n: number, rnd: () => number) => void): THREE.CanvasTexture {
  const hit = cache.get(name);
  if (hit) return hit;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  let seed = name.length * 7919 + 3;
  const rnd = (): number => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  draw(c.getContext('2d')!, size, rnd);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  cache.set(name, t);
  return t;
}

/** A 2 m x 2 m metal floor: four plates with seams, bolts in the corners and a little grime. */
export function panelTexture(): THREE.CanvasTexture {
  return make('panel', 512, (g, N, rnd) => {
    g.fillStyle = '#d8dde6'; g.fillRect(0, 0, N, N);
    for (let i = 0; i < 1600; i++) {                     // grime / speckles
      const v = 200 + Math.floor(rnd() * 40);
      g.fillStyle = `rgba(${v},${v + 4},${v + 10},${0.25 + rnd() * 0.3})`;
      g.fillRect(rnd() * N, rnd() * N, 1 + rnd() * 3, 1 + rnd() * 3);
    }
    const half = N / 2;
    for (const [x0, y0] of [[0, 0], [half, 0], [0, half], [half, half]]) {
      const shade = 0.93 + rnd() * 0.07;                 // every plate a slightly different shade
      g.fillStyle = `rgba(255,255,255,${(shade - 0.9) * 2})`;
      g.fillRect(x0 + 6, y0 + 6, half - 12, half - 12);
      g.strokeStyle = 'rgba(70,78,92,0.95)'; g.lineWidth = 5;         // seam
      g.strokeRect(x0 + 2.5, y0 + 2.5, half - 5, half - 5);
      g.strokeStyle = 'rgba(255,255,255,0.5)'; g.lineWidth = 2;       // bevel highlight
      g.strokeRect(x0 + 7, y0 + 7, half - 14, half - 14);
      g.fillStyle = 'rgba(90,96,110,0.9)';                             // bolts
      for (const [bx, by] of [[18, 18], [half - 18, 18], [18, half - 18], [half - 18, half - 18]]) {
        g.beginPath(); g.arc(x0 + bx, y0 + by, 5, 0, Math.PI * 2); g.fill();
      }
    }
  });
}

/** Cracked stone: a light slab with dark branching cracks (cracked floors). */
export function crackTexture(): THREE.CanvasTexture {
  return make('cracks', 256, (g, N, rnd) => {
    g.fillStyle = '#e8dcc8'; g.fillRect(0, 0, N, N);
    for (let i = 0; i < 900; i++) {
      const v = 190 + Math.floor(rnd() * 50);
      g.fillStyle = `rgba(${v},${v - 10},${v - 25},0.5)`;
      g.fillRect(rnd() * N, rnd() * N, 2, 2);
    }
    g.strokeStyle = 'rgba(40,28,18,0.9)'; g.lineCap = 'round';
    const crack = (x: number, y: number, a: number, len: number, w: number): void => {
      for (let k = 0; k < len; k++) {
        const nx = x + Math.cos(a) * 9, ny = y + Math.sin(a) * 9;
        g.lineWidth = w; g.beginPath(); g.moveTo(x, y); g.lineTo(nx, ny); g.stroke();
        x = nx; y = ny; a += (rnd() - 0.5) * 0.9; w = Math.max(0.8, w * 0.93);
        if (rnd() < 0.12) crack(x, y, a + (rnd() < 0.5 ? 1 : -1) * (0.6 + rnd()), len - k - 2, w * 0.7);
      }
    };
    for (let i = 0; i < 4; i++) crack(N / 2 + (rnd() - 0.5) * 30, N / 2 + (rnd() - 0.5) * 30, rnd() * Math.PI * 2, 14, 3.5);
  });
}

/** Black and yellow hazard stripes (gates). */
export function hazardTexture(): THREE.CanvasTexture {
  return make('hazard', 128, (g, N) => {
    g.fillStyle = '#2a2a2e'; g.fillRect(0, 0, N, N);
    g.fillStyle = '#ffc21a';
    for (let i = -N; i < N * 2; i += 32) {
      g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 16, 0); g.lineTo(i + 16 - N, N); g.lineTo(i - N, N); g.fill();
    }
  });
}

/** Wooden planks (crates). */
export function woodTexture(): THREE.CanvasTexture {
  return make('wood', 256, (g, N, rnd) => {
    const planks = 5, h = N / planks;
    for (let p = 0; p < planks; p++) {
      const base = 150 + Math.floor(rnd() * 40);
      g.fillStyle = `rgb(${base},${Math.floor(base * 0.68)},${Math.floor(base * 0.4)})`;
      g.fillRect(0, p * h, N, h);
      for (let k = 0; k < 40; k++) {                     // grain
        g.strokeStyle = `rgba(80,45,20,${0.15 + rnd() * 0.2})`;
        g.lineWidth = 1;
        const y = p * h + rnd() * h;
        g.beginPath(); g.moveTo(0, y); g.bezierCurveTo(N * 0.3, y + (rnd() - 0.5) * 6, N * 0.6, y + (rnd() - 0.5) * 6, N, y); g.stroke();
      }
      g.fillStyle = 'rgba(40,22,10,0.8)'; g.fillRect(0, p * h, N, 3);   // gap between planks
      g.fillStyle = 'rgba(60,60,64,0.9)';                                 // nails
      for (const x of [14, N - 14]) { g.beginPath(); g.arc(x, p * h + h / 2, 3.5, 0, Math.PI * 2); g.fill(); }
    }
  });
}

/**
 * Give a box UVs in metres (divided by `tile`), so a texture keeps its size on boxes of any
 * size. ox/oy/oz shift the pattern (pass the box's position so neighbouring boxes line up).
 */
export function boxUVs(g: THREE.BoxGeometry, sx: number, sy: number, sz: number, tile: number, ox = 0, oy = 0, oz = 0): THREE.BoxGeometry {
  const uv = g.attributes.uv as THREE.BufferAttribute;
  // BoxGeometry faces, 4 vertices each: +x, -x, +y, -y, +z, -z. Each face's (u, v) runs across two of the sizes.
  const dims: [number, number, number, number][] = [[sz, sy, oz, oy], [sz, sy, oz, oy], [sx, sz, ox, oz], [sx, sz, ox, oz], [sx, sy, ox, oy], [sx, sy, ox, oy]];
  for (let f = 0; f < 6; f++) {
    const [du, dv, ou, ov] = dims[f];
    for (let k = 0; k < 4; k++) {
      const i = f * 4 + k;
      uv.setXY(i, (uv.getX(i) * du + ou) / tile, (uv.getY(i) * dv + ov) / tile);
    }
  }
  return g;
}

/**
 * Indoor walls (map levels): tall dark steel panels with rivet lines, a darker band at the bottom
 * and grime running down from the seams. 2 m x 2 m (one repeat).
 */
export function metalWallTexture(): THREE.CanvasTexture {
  return make('metalwall', 512, (g, N, rnd) => {
    g.fillStyle = '#b8bcc4'; g.fillRect(0, 0, N, N);
    const cols = 2, w = N / cols;
    for (let c = 0; c < cols; c++) {
      const shade = 168 + Math.floor(rnd() * 26);
      g.fillStyle = `rgb(${shade},${shade + 3},${shade + 8})`;
      g.fillRect(c * w + 4, 4, w - 8, N - 8);
      // grime streaks running down from the top
      for (let k = 0; k < 14; k++) {
        const x = c * w + 10 + rnd() * (w - 20), len = 40 + rnd() * 220;
        const grad = g.createLinearGradient(0, 0, 0, len);
        grad.addColorStop(0, 'rgba(40,36,30,0.35)'); grad.addColorStop(1, 'rgba(40,36,30,0)');
        g.fillStyle = grad; g.fillRect(x, 6, 2 + rnd() * 5, len);
      }
      // rivets down both sides
      g.fillStyle = 'rgba(70,74,84,0.95)';
      for (let y = 22; y < N; y += 42) for (const x of [c * w + 14, c * w + w - 14]) { g.beginPath(); g.arc(x, y, 4, 0, Math.PI * 2); g.fill(); }
      g.strokeStyle = 'rgba(30,32,38,0.95)'; g.lineWidth = 6; g.strokeRect(c * w + 2, 2, w - 4, N - 4);   // seam
    }
    // a horizontal rib across the middle
    g.fillStyle = 'rgba(60,64,72,0.9)'; g.fillRect(0, N * 0.48, N, 14);
    g.fillStyle = 'rgba(255,255,255,0.22)'; g.fillRect(0, N * 0.48, N, 3);
    for (let i = 0; i < 1400; i++) {                       // speckles
      const v = Math.floor(rnd() * 60);
      g.fillStyle = `rgba(${v},${v},${v + 6},${0.08 + rnd() * 0.12})`;
      g.fillRect(rnd() * N, rnd() * N, 1 + rnd() * 2, 1 + rnd() * 2);
    }
  });
}

/** Indoor floors (map levels): diamond plate in square tiles with worn edges. */
export function diamondPlateTexture(): THREE.CanvasTexture {
  return make('diamond', 512, (g, N, rnd) => {
    g.fillStyle = '#a8aeb8'; g.fillRect(0, 0, N, N);
    // the raised diamond pattern
    const s = 26;
    for (let y = 0; y < N + s; y += s) for (let x = 0; x < N + s; x += s) {
      const ox = (Math.floor(y / s) % 2) * s / 2;
      g.save(); g.translate(x + ox, y); g.rotate(Math.PI / 4);
      g.fillStyle = 'rgba(220,226,236,0.55)'; g.fillRect(-7, -2, 14, 4);
      g.fillStyle = 'rgba(60,64,74,0.45)'; g.fillRect(-7, 2, 14, 2);
      g.restore();
    }
    // plate seams (2 x 2 plates per repeat) and wear
    g.strokeStyle = 'rgba(40,44,52,0.95)'; g.lineWidth = 6;
    for (const k of [0, N / 2]) { g.beginPath(); g.moveTo(k, 0); g.lineTo(k, N); g.stroke(); g.beginPath(); g.moveTo(0, k); g.lineTo(N, k); g.stroke(); }
    for (let i = 0; i < 40; i++) {
      g.fillStyle = `rgba(70,60,48,${0.05 + rnd() * 0.12})`;
      g.beginPath(); g.arc(rnd() * N, rnd() * N, 10 + rnd() * 40, 0, Math.PI * 2); g.fill();
    }
  });
}
