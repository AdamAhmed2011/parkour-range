// ============================================================================
// graphics.ts — how the picture is finished off (the "post-processing").
//
// HIGH quality (computers): the scene is drawn into an HDR image, then
//   1. bloom   — anything brighter than white (glowing edges, lasers, pads,
//                the sun) gets a soft glow around it. Worked out at a quarter
//                of the pixels (a glow is blurry anyway), which halves its cost.
//   2. output  — a little extra colour, a soft dark vignette, filmic tone
//                mapping and screen colours, all in ONE pass
//   3. FXAA    — smooths jagged edges. Much cheaper than 4x multisampling
//                (which cost more than everything else put together).
// Measured in software rendering, this pipeline costs about 40% of the old one.
// LOW quality (phones, or chosen in Settings): drawn straight to the screen,
// no bloom, smaller shadows, and every "physically based" material swapped
// for a simpler one with the same colours and textures (see useMaterials).
// Much faster.
// POTATO quality (very weak devices): like LOW, plus no shadows at all, far fewer pixels
// (a slightly blurry picture), no far-away scenery, clouds, particles or aim arc, and a
// shorter view distance. The game decides what to hide (Game.applyDetail).
// ============================================================================

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { FXAAPass } from 'three/addons/postprocessing/FXAAPass.js';
import { World3D } from './scene';
import { PLATFORM } from './platform';

/** potato = the very cheapest (old phones, school laptops), low = fast, high = everything. */
export type Quality = 'potato' | 'low' | 'high';
/** Potato mode draws at most this many pixels per screen pixel (blurrier, much faster). */
const POTATO_RATIO = 0.6;
const KEY = 'parkour-range-graphics';

/** Bloom is worked out at this fraction of the width and height. */
const BLOOM_SCALE = 0.5;

/** The output pass, with the colour grade (saturation + vignette) added before its tone mapping. */
function gradedOutput(): OutputPass {
  const out = new OutputPass();
  const u = out.uniforms as Record<string, THREE.IUniform>;
  u.vignette = { value: 0.32 };
  u.saturation = { value: 1.1 };
  const m = out.material;
  m.fragmentShader = m.fragmentShader
    .replace('uniform sampler2D tDiffuse;', 'uniform sampler2D tDiffuse; uniform float vignette; uniform float saturation;')
    .replace('gl_FragColor = texture2D( tDiffuse, vUv );', `gl_FragColor = texture2D( tDiffuse, vUv );
      float l = dot( gl_FragColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
      gl_FragColor.rgb = mix( vec3( l ), gl_FragColor.rgb, saturation );                     // a touch more colour
      vec2 d = vUv - 0.5;
      gl_FragColor.rgb *= 1.0 - vignette * smoothstep( 0.25, 0.85, dot( d, d ) * 2.2 );   // darker corners`);
  return out;
}

export class Graphics {
  quality: Quality;
  /** the sharpest the picture goes (screen pixels per CSS pixel) */
  private readonly maxRatio: number;
  /** frame-rate watch for the automatic resolution (see adapt) */
  private slow = 0;
  private fast = 0;
  private fpsAvg = 60;
  private composer: EffectComposer | null = null;
  private bloom: UnrealBloomPass | null = null;
  /** called when the quality changes (to update the Settings label) */
  onChange: (q: Quality) => void = () => {};

  constructor(private w: World3D) {
    let saved: string | null = null;
    try { saved = localStorage.getItem(KEY); } catch { /* ignore */ }
    this.quality = saved === 'potato' || saved === 'low' || saved === 'high' ? saved : PLATFORM.mobile ? 'low' : 'high';
    this.maxRatio = w.renderer.getPixelRatio();
    this.apply();
    addEventListener('resize', () => this.resize());
  }

  setQuality(q: Quality): void {
    if (q === this.quality) return;
    this.quality = q;
    try { localStorage.setItem(KEY, q); } catch { /* ignore */ }
    this.apply();
    this.onChange(q);
  }

  private apply(): void {
    const { renderer, sun } = this.w;
    const high = this.quality === 'high';
    const potato = this.quality === 'potato';
    sun.castShadow = !potato;                                // potato: no shadows at all
    this.setRatio(potato ? Math.min(POTATO_RATIO, this.maxRatio) : this.maxRatio);
    // shadows: sharper on high
    const size = high ? 2048 : PLATFORM.mobile ? 1024 : 1024;
    if (sun.shadow.mapSize.x !== size) {
      sun.shadow.mapSize.setScalar(size);
      sun.shadow.map?.dispose();
      (sun.shadow as unknown as { map: THREE.WebGLRenderTarget | null }).map = null;
    }
    renderer.shadowMap.type = high ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
    // fast mode: shadows are redrawn every other frame (see render), which nobody notices at 60 fps
    renderer.shadowMap.autoUpdate = high;
    renderer.shadowMap.needsUpdate = true;
    if (high && !this.composer) this.build();
    if (!high && this.composer) { this.composer.dispose(); this.composer = null; this.bloom = null; }
  }

  private build(): void {
    const { renderer, scene, camera } = this.w;
    const pr = renderer.getPixelRatio();
    const w = window.innerWidth, h = window.innerHeight;
    const target = new THREE.WebGLRenderTarget(w * pr, h * pr, { type: THREE.HalfFloatType });
    const composer = new EffectComposer(renderer, target);
    composer.addPass(new RenderPass(scene, camera));
    // strength, radius, threshold (HDR: only things brighter than white glow)
    this.bloom = new UnrealBloomPass(new THREE.Vector2(w * BLOOM_SCALE, h * BLOOM_SCALE), this.bloomStrength, 0.45, 1.0);
    const bloomSize = this.bloom.setSize.bind(this.bloom);
    this.bloom.setSize = (W: number, H: number) => bloomSize(W * BLOOM_SCALE, H * BLOOM_SCALE);
    composer.addPass(this.bloom);
    composer.addPass(gradedOutput());
    composer.addPass(new FXAAPass());
    this.composer = composer;
  }

  private resize(): void {
    this.composer?.setSize(window.innerWidth, window.innerHeight);
  }

  /**
   * Automatic resolution: if the game can't keep up (under ~50 frames a second for a few
   * seconds), draw fewer pixels; when there's room again, go back up. Call once per frame
   * while playing. Changes the sharpness only, never the Graphics setting.
   */
  adapt(dt: number): void {
    if (dt <= 0 || dt > 0.25) return;                       // (a hitch or a pause: ignore)
    this.fpsAvg += (1 / dt - this.fpsAvg) * 0.05;
    this.slow = this.fpsAvg < 50 ? this.slow + dt : 0;
    this.fast = this.fpsAvg > 58 ? this.fast + dt : 0;
    const r = this.w.renderer.getPixelRatio();
    const lowest = this.quality === 'potato' ? 0.4 : 0.75, highest = this.quality === 'potato' ? Math.min(POTATO_RATIO, this.maxRatio) : this.maxRatio;
    if (this.slow > 2.5 && r > lowest) { this.setRatio(Math.max(lowest, r - 0.25)); this.slow = 0; }
    else if (this.fast > 6 && r < highest) { this.setRatio(Math.min(highest, r + 0.25)); this.fast = 0; }
  }

  /** How sharp the picture is right now (1 = one pixel per screen pixel on a normal screen). */
  get pixelRatio(): number { return this.w.renderer.getPixelRatio(); }

  private setRatio(r: number): void {
    this.w.renderer.setPixelRatio(r);
    this.w.renderer.setSize(window.innerWidth, window.innerHeight);
    this.composer?.setPixelRatio(r);
    this.composer?.setSize(window.innerWidth, window.innerHeight);
  }

  /**
   * Fast mode: swap every MeshStandardMaterial in the scene for a cheap MeshLambertMaterial with
   * the same colour, texture and glow (about a third cheaper to draw); high mode: swap back.
   * Call after anything new is added to the scene (a level load). Each pair is made once and kept.
   */
  useMaterials(): void {
    const cheap = this.quality !== 'high';
    this.w.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || Array.isArray(m.material)) return;
      const mat = m.material as THREE.Material;
      if (cheap && (mat as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
        const full = mat as THREE.MeshStandardMaterial;
        let lam = full.userData.cheap as THREE.MeshLambertMaterial | undefined;
        if (!lam) {
          lam = new THREE.MeshLambertMaterial();
          lam.userData.full = full;
          full.userData.cheap = lam;
          full.addEventListener('dispose', () => lam!.dispose());
        }
        // (copied every time: the level look changes colours between levels)
        lam.color.copy(full.color); lam.map = full.map; lam.emissive.copy(full.emissive);
        lam.emissiveIntensity = full.emissiveIntensity; lam.emissiveMap = full.emissiveMap;
        lam.transparent = full.transparent; lam.opacity = full.opacity; lam.side = full.side;
        lam.vertexColors = full.vertexColors; lam.flatShading = full.flatShading; lam.depthWrite = full.depthWrite;
        lam.needsUpdate = true;
        m.material = lam;
      } else if (!cheap && mat.userData.full) {
        m.material = mat.userData.full as THREE.Material;
      }
    });
  }

  /** How strong the glow (bloom) is: indoors it's turned down, so the lamps don't blind you. */
  bloomStrength = 0.6;
  setBloom(strength: number): void { this.bloomStrength = strength; if (this.bloom) this.bloom.strength = strength; }

  /** Get every material's shader ready now (on level load) instead of stuttering the first time it's seen. */
  warmUp(): void {
    try { this.w.renderer.compile(this.w.scene, this.w.camera); } catch { /* fine: it compiles when drawn */ }
  }

  private frame = 0;

  /** Draw a frame. */
  render(): void {
    if (this.quality === 'low' && (this.frame++ & 1) === 0) this.w.renderer.shadowMap.needsUpdate = true;
    if (this.quality === 'potato') this.w.renderer.shadowMap.needsUpdate = false;
    if (this.composer) this.composer.render();
    else this.w.renderer.render(this.w.scene, this.w.camera);
  }
}
