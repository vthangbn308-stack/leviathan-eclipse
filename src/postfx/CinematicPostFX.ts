import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { BLOOM_CONFIG } from '../config/presets';
import type { QualityBudget } from '../config/types';
import { LAYER_DISTORTION, LAYER_OPAQUE, LAYER_VFX } from '../core/Engine';
import { createRefractionPassMaterial } from './shaders/refractionPass.glsl';
import { createSakugaImpactPassMaterial } from './shaders/sakugaImpactPass.glsl';

/**
 * Multi-pass Blade Runner HDR + Sakuga Impact PostFX Pipeline:
 * 1. distortionRT (signed RG displacement + B mask from LAYER_DISTORTION)
 * 2. Main HDR RenderPass into HalfFloatType composer target
 * 3. RefractionPass (screen-space UV warp + RGB edge dispersion)
 * 4. Selective UnrealBloomPass (threshold 0.92, radius 0.42, strength 0.85)
 * 5. SakugaImpactPass (4-frame B&W/Negative/Crimson Impact + Radial Blur + Chromatic)
 * 6. OutputPass (ACESFilmicToneMapping + sRGB)
 */
export class CinematicPostFX {
  public readonly composer: EffectComposer;
  public readonly renderPass: RenderPass;
  public readonly refractionPass: ShaderPass;
  public readonly bloomPass: UnrealBloomPass;
  public readonly sakugaPass: ShaderPass;
  public readonly outputPass: OutputPass;

  public distortionRT: THREE.WebGLRenderTarget;
  public impactFramesEnabled = true;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly clearColorSaved = new THREE.Color();
  private readonly neutralDistortion = new THREE.Color(0.5, 0.5, 0.0);

  private budget: QualityBudget;
  private impactFramesRemaining = 0;
  private impactSequenceIndex = 0;
  private impactBaseMode = 1;
  private anticipationValue = 0;
  private blurStrength = 0;
  private chromaStrength = 0;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    initialBudget: QualityBudget
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.budget = initialBudget;

    const size = new THREE.Vector2();
    renderer.getDrawingBufferSize(size);
    const w = Math.max(2, Math.floor(size.x));
    const h = Math.max(2, Math.floor(size.y));

    const hdrRT = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false
    });

    this.distortionRT = this.createDistortionRT(
      Math.max(2, Math.floor(w * initialBudget.refractionScale)),
      Math.max(2, Math.floor(h * initialBudget.refractionScale))
    );

    this.composer = new EffectComposer(renderer, hdrRT);
    this.composer.setSize(w, h);
    this.composer.setPixelRatio(1);

    this.renderPass = new RenderPass(scene, camera);
    this.composer.addPass(this.renderPass);

    this.refractionPass = new ShaderPass(createRefractionPassMaterial());
    this.refractionPass.uniforms.tDistortion.value = this.distortionRT.texture;
    this.refractionPass.uniforms.uEnabled.value = initialBudget.enableRefraction ? 1.0 : 0.0;
    this.composer.addPass(this.refractionPass);

    const bloomW = Math.max(2, Math.floor(w * initialBudget.bloomScale));
    const bloomH = Math.max(2, Math.floor(h * initialBudget.bloomScale));
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(bloomW, bloomH),
      BLOOM_CONFIG.strength,
      BLOOM_CONFIG.radius,
      BLOOM_CONFIG.threshold
    );
    this.composer.addPass(this.bloomPass);

    this.sakugaPass = new ShaderPass(createSakugaImpactPassMaterial());
    this.sakugaPass.uniforms.uEnableBlur.value = initialBudget.enableRadialBlur ? 1.0 : 0.0;
    this.sakugaPass.uniforms.uEnableChroma.value = initialBudget.enableChromatic ? 1.0 : 0.0;
    this.composer.addPass(this.sakugaPass);

    this.outputPass = new OutputPass();
    this.composer.addPass(this.outputPass);
  }

  private createDistortionRT(w: number, h: number): THREE.WebGLRenderTarget {
    return new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false
    });
  }

  public applyQuality(budget: QualityBudget): void {
    this.budget = budget;
    this.refractionPass.uniforms.uEnabled.value = budget.enableRefraction ? 1.0 : 0.0;
    this.sakugaPass.uniforms.uEnableBlur.value = budget.enableRadialBlur ? 1.0 : 0.0;
    this.sakugaPass.uniforms.uEnableChroma.value = budget.enableChromatic ? 1.0 : 0.0;
    this.resize();
  }

  public resize(): void {
    const size = new THREE.Vector2();
    this.renderer.getDrawingBufferSize(size);
    const w = Math.max(2, Math.floor(size.x));
    const h = Math.max(2, Math.floor(size.y));

    this.composer.setSize(w, h);
    this.composer.setPixelRatio(1);

    const distW = Math.max(2, Math.floor(w * this.budget.refractionScale));
    const distH = Math.max(2, Math.floor(h * this.budget.refractionScale));
    if (this.distortionRT.width !== distW || this.distortionRT.height !== distH) {
      this.distortionRT.dispose();
      this.distortionRT = this.createDistortionRT(distW, distH);
      this.refractionPass.uniforms.tDistortion.value = this.distortionRT.texture;
    }

    const bloomW = Math.max(2, Math.floor(w * this.budget.bloomScale));
    const bloomH = Math.max(2, Math.floor(h * this.budget.bloomScale));
    this.bloomPass.resolution.set(bloomW, bloomH);
  }

  public triggerImpactFrames(
    baseMode = 1,
    frames = 4,
    blurStrength = 0.85,
    chromaStrength = 0.9
  ): void {
    this.blurStrength = Math.max(this.blurStrength, blurStrength);
    this.chromaStrength = Math.max(this.chromaStrength, chromaStrength);
    if (!this.impactFramesEnabled) return;
    this.impactBaseMode = baseMode;
    this.impactFramesRemaining = Math.max(this.impactFramesRemaining, Math.min(4, frames));
    this.impactSequenceIndex = 0;
  }

  public setAnticipation(amount: number): void {
    this.anticipationValue = Math.max(0, Math.min(1, amount));
  }

  public render(realDt: number, realTime: number): void {
    // 1. Distortion mask pre-pass (skipped on Smooth tier for zero cost)
    if (this.budget.enableRefraction) {
      const prevTarget = this.renderer.getRenderTarget();
      const prevMask = this.camera.layers.mask;
      const prevBg = this.scene.background;
      const prevFog = this.scene.fog;
      this.renderer.getClearColor(this.clearColorSaved);
      const prevAlpha = this.renderer.getClearAlpha();

      this.scene.background = null;
      this.scene.fog = null;
      this.camera.layers.set(LAYER_DISTORTION);
      this.renderer.setRenderTarget(this.distortionRT);
      this.renderer.setClearColor(this.neutralDistortion, 1.0);
      this.renderer.clear(true, true, false);
      this.renderer.render(this.scene, this.camera);

      this.scene.background = prevBg;
      this.scene.fog = prevFog;
      this.renderer.setClearColor(this.clearColorSaved, prevAlpha);
      this.renderer.setRenderTarget(prevTarget);
      this.camera.layers.mask = prevMask;
    }

    // 2. Drive crisp 4-frame Sakuga Impact sequence
    if (this.impactFramesRemaining > 0 && this.impactFramesEnabled) {
      // Cycle: Frame 0 = B&W Ink (1), Frame 1 = Negative (2), Frame 2 = Crimson Cutout (3), Frame 3 = B&W Ink (1)
      let mode = 1;
      if (this.impactBaseMode === 1) {
        mode = this.impactSequenceIndex === 1 ? 2 : this.impactSequenceIndex === 2 ? 3 : 1;
      } else if (this.impactBaseMode === 2) {
        mode = this.impactSequenceIndex === 0 ? 2 : this.impactSequenceIndex === 2 ? 3 : 1;
      } else {
        mode = this.impactSequenceIndex === 0 ? 3 : this.impactSequenceIndex === 1 ? 1 : this.impactSequenceIndex === 2 ? 2 : 3;
      }
      this.sakugaPass.uniforms.uImpactMode.value = mode;
      this.sakugaPass.uniforms.uImpactStrength.value = this.impactSequenceIndex === 3 ? 0.72 : 0.96;
      this.impactFramesRemaining--;
      this.impactSequenceIndex++;
    } else {
      this.sakugaPass.uniforms.uImpactMode.value = 0;
      this.sakugaPass.uniforms.uImpactStrength.value = 0.0;
    }

    // Smooth exponential decay for radial motion blur, chromatic impulse, and anticipation
    this.blurStrength *= Math.exp(-8.5 * realDt);
    this.chromaStrength *= Math.exp(-7.2 * realDt);
    this.anticipationValue *= Math.exp(-6.5 * realDt);

    this.refractionPass.uniforms.uChromaBoost.value = this.budget.enableChromatic ? this.chromaStrength * 0.4 : 0;
    this.sakugaPass.uniforms.uAnticipation.value = this.anticipationValue;
    this.sakugaPass.uniforms.uRadialBlur.value = this.blurStrength;
    this.sakugaPass.uniforms.uChromaImpulse.value = this.chromaStrength;
    this.sakugaPass.uniforms.uTime.value = realTime;

    // 3. Render main HDR + Refraction + Bloom + Sakuga + ACES OutputPass
    this.camera.layers.enable(LAYER_OPAQUE);
    this.camera.layers.enable(LAYER_VFX);
    this.camera.layers.disable(LAYER_DISTORTION);
    this.composer.render();
  }

  public dispose(): void {
    this.distortionRT.dispose();
    this.bloomPass.dispose();
    this.composer.dispose();
  }
}
