// ============================================================================
// atmosphere.ts — everything that makes the world feel alive (no gameplay):
//   * a gradient sky with a glowing sun (or moon) and stars at night
//   * puffy clouds that slowly drift
//   * distant floating islands with grass and trees
//   * birds circling in the distance
//   * little specks of light floating around you
//   * a different time of day for every level (see THEMES)
//
// For speed, each kind of thing is ONE mesh (merged or instanced), so the
// whole atmosphere costs only a few draw calls.
// ============================================================================

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { World3D } from './scene';

interface Theme {
  name: string;
  top: number;       // sky colour straight up
  horizon: number;   // sky colour at the horizon (also the fog colour)
  bottom: number;    // sky colour below the horizon
  sun: number;       // sunlight colour
  sunPower: number;
  sunDir: [number, number, number];
  hemiSky: number;
  hemiGround: number;
  hemiPower: number;
  stars: number;     // 0 = none, 1 = full starry sky
  cloud: number;     // cloud tint
}

/** One time of day per level (the last one is reused if there are more levels). */
export const THEMES: Theme[] = [
  { name: 'morning', top: 0x3f86da, horizon: 0xcfe9ff, bottom: 0x8fb8de, sun: 0xfff0d8, sunPower: 2.6, sunDir: [0.6, 0.55, 0.45],
    hemiSky: 0xe3f0ff, hemiGround: 0x3a4658, hemiPower: 0.6, stars: 0, cloud: 0xffffff },
  { name: 'noon', top: 0x2b7fe6, horizon: 0xc4f0ff, bottom: 0x7fc0e0, sun: 0xffffff, sunPower: 2.9, sunDir: [0.25, 0.9, 0.3],
    hemiSky: 0xe8f6ff, hemiGround: 0x40505e, hemiPower: 0.62, stars: 0, cloud: 0xffffff },
  { name: 'golden afternoon', top: 0x3f74c4, horizon: 0xffe0a8, bottom: 0xb8a58c, sun: 0xffdca6, sunPower: 2.6, sunDir: [-0.6, 0.45, 0.4],
    hemiSky: 0xfff0d8, hemiGround: 0x4a4038, hemiPower: 0.58, stars: 0, cloud: 0xfff3dd },
  { name: 'sunset', top: 0x4b4d9e, horizon: 0xff9a62, bottom: 0x8a5a6a, sun: 0xffb07a, sunPower: 2.3, sunDir: [-0.75, 0.25, -0.3],
    hemiSky: 0xffd0b8, hemiGround: 0x3e3040, hemiPower: 0.6, stars: 0.15, cloud: 0xffc8a8 },
  { name: 'dusk', top: 0x2a2c6e, horizon: 0xd88ab8, bottom: 0x4a3a66, sun: 0xffc6e4, sunPower: 1.9, sunDir: [0.7, 0.2, -0.5],
    hemiSky: 0xd8c8ff, hemiGround: 0x2e2a44, hemiPower: 0.7, stars: 0.5, cloud: 0xe8c0dc },
  { name: 'misty teal', top: 0x2f7f9a, horizon: 0xc8f0ea, bottom: 0x7fb8b0, sun: 0xfff6e6, sunPower: 2.5, sunDir: [0.4, 0.65, -0.5],
    hemiSky: 0xe0fff8, hemiGround: 0x34504c, hemiPower: 0.62, stars: 0, cloud: 0xf2fffc },
  { name: 'stormy', top: 0x3c4a63, horizon: 0xaab8cc, bottom: 0x5a6578, sun: 0xe8eeff, sunPower: 2.0, sunDir: [-0.3, 0.7, 0.6],
    hemiSky: 0xd8e2f0, hemiGround: 0x2e3440, hemiPower: 0.75, stars: 0, cloud: 0xc4ccd8 },
  { name: 'aurora', top: 0x10284a, horizon: 0x3fd0a8, bottom: 0x143a48, sun: 0xb8fff0, sunPower: 1.7, sunDir: [-0.5, 0.5, -0.6],
    hemiSky: 0xbfffee, hemiGround: 0x1c2e38, hemiPower: 0.8, stars: 0.7, cloud: 0x8ad8c8 },
  { name: 'red dawn', top: 0x5a3a7a, horizon: 0xff7a5a, bottom: 0x7a4050, sun: 0xffa080, sunPower: 2.2, sunDir: [0.8, 0.22, 0.3],
    hemiSky: 0xffd8c8, hemiGround: 0x3a2a38, hemiPower: 0.65, stars: 0.1, cloud: 0xffb8a0 },
  { name: 'crimson void', top: 0x2a0c1c, horizon: 0xd84a5a, bottom: 0x3a1020, sun: 0xffb0a0, sunPower: 2.0, sunDir: [0.5, 0.35, -0.6],
    hemiSky: 0xffc8d0, hemiGround: 0x2a1820, hemiPower: 0.75, stars: 0.4, cloud: 0xc86a78 },
  { name: 'golden storm', top: 0x5a4a2a, horizon: 0xf0c060, bottom: 0x6a5530, sun: 0xffe0a0, sunPower: 2.4, sunDir: [-0.5, 0.5, 0.5],
    hemiSky: 0xfff0c8, hemiGround: 0x3a3020, hemiPower: 0.7, stars: 0, cloud: 0xd8b878 },
  { name: 'deep space', top: 0x05060f, horizon: 0x2a2a5a, bottom: 0x0a0a1a, sun: 0xd0d8ff, sunPower: 1.6, sunDir: [0.2, 0.7, 0.6],
    hemiSky: 0xb0b8ff, hemiGround: 0x18182a, hemiPower: 0.9, stars: 1, cloud: 0x4a4a7a },
  { name: 'neon dusk', top: 0x1a0a3a, horizon: 0xff4ab8, bottom: 0x2a1048, sun: 0xff9ae0, sunPower: 1.9, sunDir: [-0.7, 0.3, -0.4],
    hemiSky: 0xf0c0ff, hemiGround: 0x241a3a, hemiPower: 0.8, stars: 0.6, cloud: 0xc060c8 },
  { name: 'starry night', top: 0x0c1236, horizon: 0x34508f, bottom: 0x1a2448, sun: 0xc8d8ff, sunPower: 1.5, sunDir: [0.3, 0.6, -0.7],
    hemiSky: 0xa8bcff, hemiGround: 0x1c2238, hemiPower: 0.85, stars: 1, cloud: 0x8a9cc8 },
  { name: 'ultimate midnight', top: 0x060a1e, horizon: 0x4a3a8f, bottom: 0x10142a, sun: 0xd8c8ff, sunPower: 1.6, sunDir: [-0.4, 0.6, 0.6],
    hemiSky: 0xc0b0ff, hemiGround: 0x181a30, hemiPower: 0.85, stars: 1, cloud: 0x6a5a9a },
  // Clockwork chapter
  { name: 'brass morning', top: 0x4a7ab8, horizon: 0xf2d6a0, bottom: 0x9a8a70, sun: 0xffe6b8, sunPower: 2.6, sunDir: [0.6, 0.5, 0.4],
    hemiSky: 0xfff0d8, hemiGround: 0x4a4234, hemiPower: 0.6, stars: 0, cloud: 0xfff4e0 },
  { name: 'high noon', top: 0x1f78e8, horizon: 0xbfeaff, bottom: 0x78b8e0, sun: 0xffffff, sunPower: 3.0, sunDir: [0.15, 0.95, 0.2],
    hemiSky: 0xeaf6ff, hemiGround: 0x404e5c, hemiPower: 0.62, stars: 0, cloud: 0xffffff },
  { name: 'dusty amber', top: 0x6a5a3a, horizon: 0xf0b070, bottom: 0x7a5a40, sun: 0xffc890, sunPower: 2.3, sunDir: [-0.6, 0.35, 0.5],
    hemiSky: 0xffe0c0, hemiGround: 0x3e3226, hemiPower: 0.68, stars: 0, cloud: 0xe8b888 },
  { name: 'electric blue', top: 0x0a2a6a, horizon: 0x40c8ff, bottom: 0x10305a, sun: 0xc0f0ff, sunPower: 2.0, sunDir: [0.5, 0.45, -0.6],
    hemiSky: 0xc0ecff, hemiGround: 0x1a2a40, hemiPower: 0.8, stars: 0.5, cloud: 0x70b8e8 },
  { name: 'laser night', top: 0x12061e, horizon: 0x8a1a3a, bottom: 0x1a0a20, sun: 0xffb0c0, sunPower: 1.7, sunDir: [-0.5, 0.5, -0.5],
    hemiSky: 0xf0c0d0, hemiGround: 0x22141e, hemiPower: 0.85, stars: 0.8, cloud: 0x8a3a5a },
  { name: 'violet haze', top: 0x2a1a5a, horizon: 0xc89ae8, bottom: 0x3a2a5a, sun: 0xf0d8ff, sunPower: 2.0, sunDir: [0.6, 0.4, 0.5],
    hemiSky: 0xe8d8ff, hemiGround: 0x2a2440, hemiPower: 0.75, stars: 0.3, cloud: 0xc8a8e0 },
  { name: 'rush hour sunset', top: 0x3a3a8a, horizon: 0xffa050, bottom: 0x7a4a5a, sun: 0xffb070, sunPower: 2.3, sunDir: [-0.8, 0.25, 0.2],
    hemiSky: 0xffd0b0, hemiGround: 0x3a2e3a, hemiPower: 0.62, stars: 0.1, cloud: 0xffc098 },
  { name: 'clockwork eclipse', top: 0x05050c, horizon: 0xe0a040, bottom: 0x0c0a10, sun: 0xffd890, sunPower: 1.8, sunDir: [0.3, 0.55, -0.7],
    hemiSky: 0xffe8c0, hemiGround: 0x1a1612, hemiPower: 0.85, stars: 1, cloud: 0x6a5a40 },
  { name: 'cold dawn', top: 0x2a4a7a, horizon: 0xf0c8b0, bottom: 0x5a6a80, sun: 0xffe0c8, sunPower: 2.2, sunDir: [0.8, 0.2, 0.4],
    hemiSky: 0xe8e0f0, hemiGround: 0x30343e, hemiPower: 0.68, stars: 0.2, cloud: 0xf0d8d0 },
  { name: 'ash storm', top: 0x2a2a30, horizon: 0xc08a60, bottom: 0x3a3030, sun: 0xffc090, sunPower: 1.9, sunDir: [-0.4, 0.45, -0.6],
    hemiSky: 0xe0c8b0, hemiGround: 0x241e1c, hemiPower: 0.8, stars: 0, cloud: 0x7a6a60 },
  // Gadgets
  { name: 'turquoise breeze', top: 0x1e86c8, horizon: 0xb8f4ee, bottom: 0x6cc0c0, sun: 0xfffaf0, sunPower: 2.8, sunDir: [0.5, 0.7, 0.4],
    hemiSky: 0xe0fff8, hemiGround: 0x34504c, hemiPower: 0.62, stars: 0, cloud: 0xffffff },
  { name: 'citrus noon', top: 0x3a8ae0, horizon: 0xf8f0b0, bottom: 0x9ac080, sun: 0xfff6d0, sunPower: 2.9, sunDir: [0.2, 0.9, 0.35],
    hemiSky: 0xfff8e0, hemiGround: 0x44503a, hemiPower: 0.62, stars: 0, cloud: 0xffffff },
  { name: 'chrome sky', top: 0x5a7aa8, horizon: 0xe0e8f4, bottom: 0x8a98ac, sun: 0xffffff, sunPower: 2.6, sunDir: [-0.5, 0.6, 0.5],
    hemiSky: 0xf0f4ff, hemiGround: 0x3e4450, hemiPower: 0.65, stars: 0, cloud: 0xf4f6fa },
  { name: 'gale grey', top: 0x4a5a70, horizon: 0xc0ccd8, bottom: 0x606a78, sun: 0xf0f4ff, sunPower: 2.1, sunDir: [0.6, 0.5, -0.4],
    hemiSky: 0xdce4ee, hemiGround: 0x2e3440, hemiPower: 0.75, stars: 0, cloud: 0xb8c4d0 },
  { name: 'thermal gold', top: 0x3a6ab8, horizon: 0xffd890, bottom: 0xb09070, sun: 0xffe0a0, sunPower: 2.6, sunDir: [-0.4, 0.55, -0.6],
    hemiSky: 0xfff0d0, hemiGround: 0x4a4034, hemiPower: 0.6, stars: 0, cloud: 0xfff0d8 },
  { name: 'lime dawn', top: 0x2a5a8a, horizon: 0xd8f0a0, bottom: 0x6a8a60, sun: 0xf8ffd0, sunPower: 2.3, sunDir: [0.8, 0.25, 0.3],
    hemiSky: 0xf0ffe0, hemiGround: 0x2e3a2e, hemiPower: 0.66, stars: 0.1, cloud: 0xf0f8d8 },
  { name: 'rail sunset', top: 0x3a3a90, horizon: 0xff8a5a, bottom: 0x7a4a6a, sun: 0xffa070, sunPower: 2.3, sunDir: [-0.8, 0.22, -0.2],
    hemiSky: 0xffd0c0, hemiGround: 0x3a2e3a, hemiPower: 0.62, stars: 0.15, cloud: 0xffb8a0 },
  { name: 'storm front', top: 0x22283a, horizon: 0x7a8aa0, bottom: 0x30384a, sun: 0xd8e4ff, sunPower: 1.8, sunDir: [0.3, 0.6, 0.6],
    hemiSky: 0xc8d4e8, hemiGround: 0x1e222c, hemiPower: 0.85, stars: 0, cloud: 0x5a6478 },
  { name: 'neon arcade', top: 0x10082e, horizon: 0x3ae0ff, bottom: 0x1a0a3a, sun: 0xb0f8ff, sunPower: 1.8, sunDir: [-0.5, 0.45, 0.6],
    hemiSky: 0xc8f0ff, hemiGround: 0x1e1a3a, hemiPower: 0.85, stars: 0.7, cloud: 0x6a4ac8 },
  { name: 'gadget aurora', top: 0x081830, horizon: 0x7aff9a, bottom: 0x0c2a30, sun: 0xd0ffe0, sunPower: 1.7, sunDir: [0.4, 0.55, -0.6],
    hemiSky: 0xc8ffe0, hemiGround: 0x16282a, hemiPower: 0.85, stars: 0.9, cloud: 0x5ab890 },
  // Demolition Works
  { name: 'foundry dawn', top: 0x3a4a78, horizon: 0xffb880, bottom: 0x7a5a50, sun: 0xffc8a0, sunPower: 2.3, sunDir: [0.75, 0.3, 0.4],
    hemiSky: 0xffe0d0, hemiGround: 0x3a3030, hemiPower: 0.64, stars: 0.05, cloud: 0xffd0b8 },
  { name: 'rust afternoon', top: 0x4a6aa0, horizon: 0xf0b888, bottom: 0x9a7058, sun: 0xffd0a0, sunPower: 2.6, sunDir: [-0.55, 0.5, 0.5],
    hemiSky: 0xffe8d0, hemiGround: 0x4a3a30, hemiPower: 0.6, stars: 0, cloud: 0xfff0e0 },
  { name: 'warehouse haze', top: 0x5a6a80, horizon: 0xd8d0c0, bottom: 0x7a7468, sun: 0xfff4e0, sunPower: 2.4, sunDir: [0.3, 0.75, -0.5],
    hemiSky: 0xf0ece0, hemiGround: 0x3a3a36, hemiPower: 0.7, stars: 0, cloud: 0xe8e4dc },
  { name: 'smoke orange', top: 0x3a2a2a, horizon: 0xf09050, bottom: 0x4a3028, sun: 0xffb070, sunPower: 2.1, sunDir: [-0.6, 0.35, -0.5],
    hemiSky: 0xffd0b0, hemiGround: 0x2a201c, hemiPower: 0.75, stars: 0, cloud: 0x9a6a50 },
  { name: 'clockface red', top: 0x4a1a2a, horizon: 0xff7060, bottom: 0x5a2a30, sun: 0xffa898, sunPower: 2.1, sunDir: [0.6, 0.35, 0.55],
    hemiSky: 0xffd0d0, hemiGround: 0x30202a, hemiPower: 0.72, stars: 0.2, cloud: 0xd88080 },
  { name: 'blue steel', top: 0x1a3a6a, horizon: 0x9ac8f0, bottom: 0x3a5070, sun: 0xe8f4ff, sunPower: 2.4, sunDir: [0.4, 0.6, 0.55],
    hemiSky: 0xd8ecff, hemiGround: 0x283444, hemiPower: 0.7, stars: 0, cloud: 0xd0e4f4 },
  { name: 'crane dusk', top: 0x2a2a60, horizon: 0xe0a0a0, bottom: 0x4a3a58, sun: 0xffd0c0, sunPower: 2.0, sunDir: [0.7, 0.22, -0.45],
    hemiSky: 0xe8d0e0, hemiGround: 0x2e2a40, hemiPower: 0.7, stars: 0.4, cloud: 0xd8b0c0 },
  { name: 'derby night', top: 0x0a0a1a, horizon: 0xff6a2a, bottom: 0x1a0e10, sun: 0xffb080, sunPower: 1.8, sunDir: [-0.4, 0.5, 0.6],
    hemiSky: 0xffd8c0, hemiGround: 0x1e1614, hemiPower: 0.85, stars: 0.8, cloud: 0x7a4a3a },
  { name: 'tower ember', top: 0x1a0c0c, horizon: 0xd85a2a, bottom: 0x2a120c, sun: 0xffa070, sunPower: 1.9, sunDir: [0.5, 0.45, -0.6],
    hemiSky: 0xffc8a8, hemiGround: 0x22140e, hemiPower: 0.82, stars: 0.6, cloud: 0x8a4a30 },
  { name: 'grand finale', top: 0x0a0630, horizon: 0xffc060, bottom: 0x1a0c30, sun: 0xfff0c0, sunPower: 2.0, sunDir: [-0.3, 0.6, -0.65],
    hemiSky: 0xfff0d8, hemiGround: 0x1e1830, hemiPower: 0.85, stars: 1, cloud: 0xa080c0 },
  // Indoors (the sky is hidden by the rooms: these set the light inside and the haze colour). Kept dim: the
  // rooms bake their own pools of lamp light into the walls and floors (tilemap.ts)
  { name: 'lobby light', top: 0x0f1318, horizon: 0x0f1318, bottom: 0x0f1318, sun: 0xfff0d8, sunPower: 1.0, sunDir: [0.3, 0.9, 0.25],
    hemiSky: 0xfff0d8, hemiGround: 0x4a4640, hemiPower: 1.15, stars: 0, cloud: 0x808080 },
  { name: 'duct gloom', top: 0x0c0e12, horizon: 0x0c0e12, bottom: 0x0c0e12, sun: 0xd8e4ff, sunPower: 1.0, sunDir: [0.3, 0.9, 0.25],
    hemiSky: 0xd8e4ff, hemiGround: 0x4a4640, hemiPower: 1.15, stars: 0, cloud: 0x808080 },
  { name: 'shaft amber', top: 0x130f0a, horizon: 0x130f0a, bottom: 0x130f0a, sun: 0xffd8a0, sunPower: 1.0, sunDir: [0.3, 0.9, 0.25],
    hemiSky: 0xffd8a0, hemiGround: 0x4a4640, hemiPower: 1.15, stars: 0, cloud: 0x808080 },
  { name: 'server blue', top: 0x080d16, horizon: 0x080d16, bottom: 0x080d16, sun: 0xa8c8ff, sunPower: 1.0, sunDir: [0.3, 0.9, 0.25],
    hemiSky: 0xa8c8ff, hemiGround: 0x4a4640, hemiPower: 1.15, stars: 0, cloud: 0x808080 },
  { name: 'warehouse sodium', top: 0x141009, horizon: 0x141009, bottom: 0x141009, sun: 0xffcc80, sunPower: 1.0, sunDir: [0.3, 0.9, 0.25],
    hemiSky: 0xffcc80, hemiGround: 0x4a4640, hemiPower: 1.15, stars: 0, cloud: 0x808080 },
  { name: 'conveyor teal', top: 0x091312, horizon: 0x091312, bottom: 0x091312, sun: 0xc8fff0, sunPower: 1.0, sunDir: [0.3, 0.9, 0.25],
    hemiSky: 0xc8fff0, hemiGround: 0x4a4640, hemiPower: 1.15, stars: 0, cloud: 0x808080 },
  { name: 'boiler red', top: 0x150908, horizon: 0x150908, bottom: 0x150908, sun: 0xffb090, sunPower: 1.0, sunDir: [0.3, 0.9, 0.25],
    hemiSky: 0xffb090, hemiGround: 0x4a4640, hemiPower: 1.15, stars: 0, cloud: 0x808080 },
  { name: 'atrium dawn', top: 0x121015, horizon: 0x121015, bottom: 0x121015, sun: 0xffe0c8, sunPower: 1.0, sunDir: [0.3, 0.9, 0.25],
    hemiSky: 0xffe0c8, hemiGround: 0x4a4640, hemiPower: 1.15, stars: 0, cloud: 0x808080 },
  { name: 'security violet', top: 0x0e0815, horizon: 0x0e0815, bottom: 0x0e0815, sun: 0xd8b0ff, sunPower: 1.0, sunDir: [0.3, 0.9, 0.25],
    hemiSky: 0xd8b0ff, hemiGround: 0x4a4640, hemiPower: 1.15, stars: 0, cloud: 0x808080 },
  { name: 'night shift', top: 0x07080e, horizon: 0x07080e, bottom: 0x07080e, sun: 0xc0c8ff, sunPower: 1.0, sunDir: [0.3, 0.9, 0.25],
    hemiSky: 0xc0c8ff, hemiGround: 0x4a4640, hemiPower: 1.15, stars: 0, cloud: 0x808080 },
  { name: 'puzzle white', top: 0x101318, horizon: 0x101318, bottom: 0x101318, sun: 0xffffff, sunPower: 1.0, sunDir: [0.3, 0.9, 0.25],
    hemiSky: 0xffffff, hemiGround: 0x4a4640, hemiPower: 1.15, stars: 0, cloud: 0x808080 },
  { name: 'plate green', top: 0x0a130f, horizon: 0x0a130f, bottom: 0x0a130f, sun: 0xd0ffd8, sunPower: 1.0, sunDir: [0.3, 0.9, 0.25],
    hemiSky: 0xd0ffd8, hemiGround: 0x4a4640, hemiPower: 1.15, stars: 0, cloud: 0x808080 },
  { name: 'two-tone', top: 0x0f0c15, horizon: 0x0f0c15, bottom: 0x0f0c15, sun: 0xf0d8ff, sunPower: 1.0, sunDir: [0.3, 0.9, 0.25],
    hemiSky: 0xf0d8ff, hemiGround: 0x4a4640, hemiPower: 1.15, stars: 0, cloud: 0x808080 },
  { name: 'builder gold', top: 0x14120a, horizon: 0x14120a, bottom: 0x14120a, sun: 0xffe8b0, sunPower: 1.0, sunDir: [0.3, 0.9, 0.25],
    hemiSky: 0xffe8b0, hemiGround: 0x4a4640, hemiPower: 1.15, stars: 0, cloud: 0x808080 },
  { name: 'crane cyan', top: 0x081215, horizon: 0x081215, bottom: 0x081215, sun: 0xc0f4ff, sunPower: 1.0, sunDir: [0.3, 0.9, 0.25],
    hemiSky: 0xc0f4ff, hemiGround: 0x4a4640, hemiPower: 1.15, stars: 0, cloud: 0x808080 },
  { name: 'order magenta', top: 0x140912, horizon: 0x140912, bottom: 0x140912, sun: 0xffc0e8, sunPower: 1.0, sunDir: [0.3, 0.9, 0.25],
    hemiSky: 0xffc0e8, hemiGround: 0x4a4640, hemiPower: 1.15, stars: 0, cloud: 0x808080 },
  { name: 'timer orange', top: 0x150d07, horizon: 0x150d07, bottom: 0x150d07, sun: 0xffc890, sunPower: 1.0, sunDir: [0.3, 0.9, 0.25],
    hemiSky: 0xffc890, hemiGround: 0x4a4640, hemiPower: 1.15, stars: 0, cloud: 0x808080 },
  { name: 'relay mint', top: 0x091410, horizon: 0x091410, bottom: 0x091410, sun: 0xc8ffe8, sunPower: 1.0, sunDir: [0.3, 0.9, 0.25],
    hemiSky: 0xc8ffe8, hemiGround: 0x4a4640, hemiPower: 1.15, stars: 0, cloud: 0x808080 },
  { name: 'lockdown red', top: 0x150707, horizon: 0x150707, bottom: 0x150707, sun: 0xffa8a8, sunPower: 1.0, sunDir: [0.3, 0.9, 0.25],
    hemiSky: 0xffa8a8, hemiGround: 0x4a4640, hemiPower: 1.15, stars: 0, cloud: 0x808080 },
  { name: 'escape gold', top: 0x141006, horizon: 0x141006, bottom: 0x141006, sun: 0xfff0b0, sunPower: 1.0, sunDir: [0.3, 0.9, 0.25],
    hemiSky: 0xfff0b0, hemiGround: 0x4a4640, hemiPower: 1.15, stars: 0, cloud: 0x808080 },
];

/** Is this level's sky dark (night)? Platforms are then drawn lighter. */
export function isDarkSky(levelIndex: number): boolean {
  const t = THEMES[Math.min(levelIndex, THEMES.length - 1)];
  const lum = (hex: number): number => (0.2126 * ((hex >> 16) & 255) + 0.7152 * ((hex >> 8) & 255) + 0.0722 * (hex & 255)) / 255;
  return (lum(t.top) + lum(t.horizon)) / 2 < 0.27;
}

const SKY_VERT = /* glsl */`
  varying vec3 vDir;
  void main() {
    vDir = normalize((modelMatrix * vec4(position, 0.0)).xyz);
    gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
    gl_Position.z = gl_Position.w;   // always the farthest thing
  }`;

const SKY_FRAG = /* glsl */`
  uniform vec3 top; uniform vec3 horizon; uniform vec3 bottom; uniform vec3 sunColor; uniform vec3 sunDir;
  varying vec3 vDir;
  void main() {
    vec3 d = normalize(vDir);
    float h = d.y;
    vec3 col = h > 0.0 ? mix(horizon, top, pow(h, 0.32)) : mix(horizon, bottom, pow(-h, 0.45));
    float s = max(dot(d, normalize(sunDir)), 0.0);
    col += sunColor * (pow(s, 900.0) * 3.0 + pow(s, 24.0) * 0.35 + pow(s, 4.0) * 0.08);   // disc + glow
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

export class Atmosphere {
  private readonly sky: THREE.Mesh;
  private readonly skyUniforms = {
    top: { value: new THREE.Color() }, horizon: { value: new THREE.Color() }, bottom: { value: new THREE.Color() },
    sunColor: { value: new THREE.Color() }, sunDir: { value: new THREE.Vector3(0, 1, 0) },
  };
  private readonly stars: THREE.Points;
  private readonly clouds: THREE.Group;
  private readonly cloudMat: THREE.MeshBasicMaterial;
  private cloudGeo!: THREE.BufferGeometry;
  private readonly islands: THREE.Group;
  private readonly birds: THREE.InstancedMesh;
  private readonly birdData: { r: number; h: number; speed: number; phase: number; cx: number; cz: number }[] = [];
  private readonly motes: THREE.Points;
  private readonly motePos: Float32Array;
  private time = 0;
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly v = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly e = new THREE.Euler();
  private envScene = new THREE.Scene();
  private envTarget: THREE.WebGLRenderTarget | null = null;
  private pmrem: THREE.PMREMGenerator;

  constructor(private w: World3D) {
    const scene = w.scene;
    const rand = mulberry32(7);

    // --- sky dome (follows the camera) ---
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(500, 32, 16),
      new THREE.ShaderMaterial({ uniforms: this.skyUniforms, vertexShader: SKY_VERT, fragmentShader: SKY_FRAG,
        side: THREE.BackSide, depthWrite: false, fog: false }));
    this.sky.frustumCulled = false;
    // drawn AFTER the level (it sits at the far plane), so it's only worked out for pixels nothing else covers
    this.sky.renderOrder = 10;
    scene.add(this.sky);
    // a small copy of the sky for reflections (shiny things reflect this level's own sky)
    const envSky = new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), this.sky.material);
    this.envScene.add(envSky);
    this.pmrem = new THREE.PMREMGenerator(w.renderer);
    scene.background = null;

    // --- stars ---
    const starPos = new Float32Array(900 * 3);
    for (let i = 0; i < 900; i++) {
      const u = rand() * 2 - 1, a = rand() * Math.PI * 2, y = Math.abs(u) * 0.95 + 0.05;
      const r = Math.sqrt(1 - y * y);
      starPos.set([Math.cos(a) * r * 450, y * 450, Math.sin(a) * r * 450], i * 3);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    this.stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xffffff, size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false }));
    this.stars.frustumCulled = false;
    scene.add(this.stars);

    // --- clouds: puffy clusters, all merged into one mesh that slowly turns ---
    const puffs: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 22; i++) {
      const ang = rand() * Math.PI * 2, dist = 120 + rand() * 150, y = 45 + rand() * 60;
      const cx = Math.cos(ang) * dist, cz = Math.sin(ang) * dist;
      const n = 4 + Math.floor(rand() * 4), size = 6 + rand() * 7;
      for (let k = 0; k < n; k++) {
        const g = new THREE.IcosahedronGeometry(size * (0.6 + rand() * 0.6), 1);
        g.scale(1.5, 0.75, 1.1);
        g.translate(cx + (k - n / 2) * size * 0.9 + rand() * 3, y + rand() * size * 0.4, cz + (rand() - 0.5) * size);
        puffs.push(g);
      }
    }
    // clouds: their light is worked out once per level (bakeClouds) into vertex colours, so drawing
    // them is just "paint this colour" — much cheaper than lighting every pixel of these big shapes
    this.cloudMat = new THREE.MeshBasicMaterial({ vertexColors: true, fog: false });
    this.cloudGeo = mergeGeometries(puffs.map((g) => (g.index ? g.toNonIndexed() : g)))!;
    this.cloudGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.cloudGeo.attributes.position.count * 3), 3));
    this.clouds = new THREE.Group();
    this.clouds.add(new THREE.Mesh(this.cloudGeo, this.cloudMat));
    scene.add(this.clouds);

    // --- floating islands (rock + grass + trees), merged per material ---
    const rock: THREE.BufferGeometry[] = [], grass: THREE.BufferGeometry[] = [], leaves: THREE.BufferGeometry[] = [], trunks: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 16; i++) {
      const ang = rand() * Math.PI * 2, dist = 95 + rand() * 110;
      const x = -10 + Math.cos(ang) * dist, z = -40 + Math.sin(ang) * dist, y = -25 + rand() * 45;
      const r = 5 + rand() * 9;
      const base = new THREE.ConeGeometry(r, r * (1.3 + rand()), 7, 2);
      base.rotateX(Math.PI);                               // point down
      base.translate(x, y - r * 0.6, z);
      rock.push(base);
      const top = new THREE.CylinderGeometry(r * 1.04, r * 0.98, 0.9, 7);
      top.translate(x, y + 0.45, z);
      grass.push(top);
      const trees = 1 + Math.floor(rand() * 4);
      for (let t = 0; t < trees; t++) {
        const ta = rand() * Math.PI * 2, td = rand() * r * 0.65, th = 2.5 + rand() * 3;
        const tx = x + Math.cos(ta) * td, tz = z + Math.sin(ta) * td;
        const trunk = new THREE.CylinderGeometry(0.18, 0.25, th * 0.45, 5);
        trunk.translate(tx, y + 0.9 + th * 0.22, tz);
        trunks.push(trunk);
        const leaf = new THREE.ConeGeometry(th * 0.38, th, 6);
        leaf.translate(tx, y + 0.9 + th * 0.45 + th * 0.5, tz);
        leaves.push(leaf);
      }
    }
    this.islands = new THREE.Group();
    const add = (list: THREE.BufferGeometry[], color: number): void => {
      const mesh = new THREE.Mesh(mergeGeometries(list)!, new THREE.MeshLambertMaterial({ color, flatShading: true }));   // (far away: simple lighting is plenty)
      this.islands.add(mesh);
    };
    add(rock, 0x6b5d52); add(grass, 0x5fae5a); add(leaves, 0x2f7d46); add(trunks, 0x5a3f2c);
    scene.add(this.islands);

    // --- birds: one instanced mesh of little "V"s ---
    const bird = new THREE.BufferGeometry();
    bird.setAttribute('position', new THREE.Float32BufferAttribute([
      0, 0, -0.25, -1, 0.35, 0.1, 0, 0, 0.25,       // left wing
      0, 0, -0.25, 0, 0, 0.25, 1, 0.35, 0.1,        // right wing
    ], 3));
    bird.computeVertexNormals();
    this.birds = new THREE.InstancedMesh(bird, new THREE.MeshBasicMaterial({ color: 0x2a2f3a, side: THREE.DoubleSide }), 14);
    this.birds.frustumCulled = false;
    for (let i = 0; i < 14; i++) {
      const flock = i < 7 ? 0 : 1;
      this.birdData.push({ r: 70 + rand() * 25 + flock * 35, h: 45 + rand() * 12 + flock * 10, speed: (0.12 + rand() * 0.05) * (flock ? -1 : 1),
        phase: rand() * 0.6 + flock * 3, cx: flock ? -30 : 15, cz: flock ? -60 : -20 });
    }
    scene.add(this.birds);

    // --- floating specks of light around the player ---
    const MOTES = 150;
    this.motePos = new Float32Array(MOTES * 3);
    for (let i = 0; i < MOTES; i++) this.motePos.set([(rand() - 0.5) * 50, (rand() - 0.5) * 24, (rand() - 0.5) * 50], i * 3);
    const moteGeo = new THREE.BufferGeometry();
    moteGeo.setAttribute('position', new THREE.BufferAttribute(this.motePos, 3));
    const dot = document.createElement('canvas');
    dot.width = dot.height = 32;
    const g = dot.getContext('2d')!;
    const grad = g.createRadialGradient(16, 16, 0, 16, 16, 16);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.35, 'rgba(255,255,255,0.5)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 32, 32);
    this.motes = new THREE.Points(moteGeo, new THREE.PointsMaterial({ color: 0xfff2c8, size: 0.14, map: new THREE.CanvasTexture(dot),
      transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.motes.frustumCulled = false;
    scene.add(this.motes);
  }

  /** Switch the time of day (one per level). reflections = also re-make the sky reflections. */
  setTheme(levelIndex: number, reflections = true): void {
    const t = THEMES[Math.min(levelIndex, THEMES.length - 1)];
    const u = this.skyUniforms;
    u.top.value.setHex(t.top); u.horizon.value.setHex(t.horizon); u.bottom.value.setHex(t.bottom); u.sunColor.value.setHex(t.sun);
    this.w.sunDir.set(...t.sunDir).normalize();
    u.sunDir.value.copy(this.w.sunDir);
    const fog = this.w.scene.fog as THREE.Fog;
    fog.color.setHex(t.horizon);
    this.w.sun.color.setHex(t.sun);
    this.w.sun.intensity = t.sunPower;
    this.w.hemi.color.setHex(t.hemiSky);
    this.w.hemi.groundColor.setHex(t.hemiGround);
    this.w.hemi.intensity = t.hemiPower;
    this.w.fill.color.setHex(t.top).lerp(new THREE.Color(0xffffff), 0.5);
    (this.stars.material as THREE.PointsMaterial).opacity = t.stars;
    this.stars.visible = t.stars > 0;
    this.bakeClouds(t);
    // reflections: render the new sky into an environment map (skipped in the self-test: slow without a GPU)
    if (reflections) try {
      const old = this.envTarget;
      this.envTarget = this.pmrem.fromScene(this.envScene, 0.04);
      this.w.scene.environment = this.envTarget.texture;
      this.w.scene.environmentIntensity = 0.55;
      old?.dispose();
    } catch { /* no reflections: fine */ }
  }

  /** Light the clouds for this sky: each triangle gets one colour (flat, low-poly look). */
  private bakeClouds(t: Theme): void {
    const pos = this.cloudGeo.attributes.position as THREE.BufferAttribute, col = this.cloudGeo.attributes.color as THREE.BufferAttribute;
    const base = new THREE.Color(t.cloud), sun = new THREE.Color(t.sun), glow = new THREE.Color(t.horizon).multiplyScalar(0.16);
    const sd = new THREE.Vector3(...t.sunDir).normalize();
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), out = new THREE.Color();
    for (let i = 0; i < pos.count; i += 3) {
      a.fromBufferAttribute(pos, i); b.fromBufferAttribute(pos, i + 1); c.fromBufferAttribute(pos, i + 2);
      n.subVectors(c, b).cross(a.clone().sub(b)).normalize();
      const lit = 0.5 + 0.55 * Math.max(0, n.dot(sd)) + 0.12 * Math.max(0, n.y);   // sky light + sunlight
      out.copy(base).multiply(sun).multiplyScalar(lit * 0.85).add(glow);
      for (let k = 0; k < 3; k++) col.setXYZ(i + k, out.r, out.g, out.b);
    }
    col.needsUpdate = true;
  }

  /** Potato mode: hide the clouds, islands, birds, specks and stars. Indoors: the sky things go (the specks stay). */
  setDetail(full: boolean, outdoors = true): void {
    for (const o of [this.clouds, this.islands, this.birds]) o.visible = full && outdoors;
    this.motes.visible = full;
    this.stars.visible = full && outdoors && (this.stars.material as THREE.PointsMaterial).opacity > 0;
  }

  /** Animate (call every frame). `center` = where the player / camera is. */
  update(dt: number, center: THREE.Vector3): void {
    this.time += dt;
    const t = this.time;
    this.sky.position.copy(this.w.camera.position);
    this.stars.position.copy(this.w.camera.position);

    this.clouds.rotation.y = t * 0.004;                     // slow drift
    this.islands.position.y = Math.sin(t * 0.25) * 0.8;    // gentle bob

    for (let i = 0; i < this.birdData.length; i++) {
      const b = this.birdData[i];
      const a = b.phase + t * b.speed;
      this.v.set(b.cx + Math.cos(a) * b.r, b.h + Math.sin(t * 0.7 + i) * 1.5, b.cz + Math.sin(a) * b.r);
      this.e.set(0, -a + (b.speed > 0 ? 0 : Math.PI), 0);
      this.q.setFromEuler(this.e);
      const flap = 0.4 + Math.abs(Math.sin(t * 7 + i * 1.7)) * 0.9;   // wings up and down
      this.s.set(1.1, flap, 1.1);
      this.m.compose(this.v, this.q, this.s);
      this.birds.setMatrixAt(i, this.m);
    }
    this.birds.instanceMatrix.needsUpdate = true;

    // specks drift upward; any that get too far from the player wrap round to the other side,
    // so there are always some nearby (and they stay still in the world as you run past)
    const p = this.motePos;
    for (let i = 0; i < p.length; i += 3) {
      p[i + 1] += dt * 0.25;
      p[i] += Math.sin(t * 0.5 + i) * dt * 0.08;
      p[i] = wrap(p[i], center.x, 25);
      p[i + 1] = wrap(p[i + 1], center.y, 12);
      p[i + 2] = wrap(p[i + 2], center.z, 25);
      const dx = p[i] - center.x, dy = p[i + 1] - center.y - 1.5, dz = p[i + 2] - center.z;
      if (dx * dx + dy * dy + dz * dz < 2.5) p[i + 1] += 3;   // too close to your face: move it away
    }
    this.motes.geometry.attributes.position.needsUpdate = true;
  }
}

/** Keep `v` within `half` of `centre`, wrapping round like a screen-edge in old games. */
function wrap(v: number, centre: number, half: number): number {
  const size = half * 2;
  return centre - half + ((((v - centre + half) % size) + size) % size);
}

/** Small seeded random number generator: the scenery looks the same every time. */
function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
