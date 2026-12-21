import * as THREE from 'three';
import type { QualityBudget } from '../config/types';

export const LAYER_OPAQUE = 0;
export const LAYER_VFX = 1;
export const LAYER_DISTORTION = 2;

export class Engine {
  public readonly canvas: HTMLCanvasElement;
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public opaqueDepthRT: THREE.WebGLRenderTarget;
  public width = 1;
  public height = 1;
  public pixelRatio = 1;
  public contextLost = false;

  private dprCap = 1.5;
  private onContextLostHandler: (e: Event) => void;
  private onContextRestoredHandler: () => void;
  private contextLostCallback: ((lost: boolean) => void) | null = null;

  constructor(canvas: HTMLCanvasElement, initialBudget: QualityBudget) {
    this.canvas = canvas;
    this.dprCap = initialBudget.dprCap;

    const gl = canvas.getContext('webgl2', {
      antialias: true,
      alpha: false,
      depth: true,
      stencil: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false
    });

    if (!gl) {
      throw new Error('Trình duyệt hoặc GPU không hỗ trợ WebGL2.');
    }

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      context: gl,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
      stencil: false
    });

    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.autoClear = true;
    this.renderer.shadowMap.enabled = false;
    this.renderer.setClearColor(0x040711, 1);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x040711);
    this.scene.fog = new THREE.FogExp2(0x060b1a, 0.0028);

    const rect = canvas.getBoundingClientRect();
    this.width = Math.max(1, Math.floor(rect.width || window.innerWidth));
    this.height = Math.max(1, Math.floor(rect.height || window.innerHeight));
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, this.dprCap);

    this.camera = new THREE.PerspectiveCamera(54, this.width / this.height, 0.8, 1100);
    this.camera.position.set(110, 48, 145);
    this.camera.layers.enable(LAYER_OPAQUE);
    this.camera.layers.enable(LAYER_VFX);
    this.camera.layers.disable(LAYER_DISTORTION);

    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(this.width, this.height, false);

    this.opaqueDepthRT = this.createDepthTarget(
      Math.max(2, Math.floor(this.width * this.pixelRatio)),
      Math.max(2, Math.floor(this.height * this.pixelRatio))
    );

    this.onContextLostHandler = (e: Event) => {
      e.preventDefault();
      this.contextLost = true;
      this.contextLostCallback?.(true);
    };

    this.onContextRestoredHandler = () => {
      this.contextLost = false;
      this.contextLostCallback?.(false);
    };

    canvas.addEventListener('webglcontextlost', this.onContextLostHandler, false);
    canvas.addEventListener('webglcontextrestored', this.onContextRestoredHandler, false);
  }

  private createDepthTarget(w: number, h: number): THREE.WebGLRenderTarget {
    const depthTex = new THREE.DepthTexture(w, h);
    depthTex.type = THREE.UnsignedIntType;
    depthTex.format = THREE.DepthFormat;
    depthTex.minFilter = THREE.NearestFilter;
    depthTex.magFilter = THREE.NearestFilter;
    depthTex.wrapS = THREE.ClampToEdgeWrapping;
    depthTex.wrapT = THREE.ClampToEdgeWrapping;

    const rt = new THREE.WebGLRenderTarget(w, h, {
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: true,
      stencilBuffer: false,
      depthTexture: depthTex
    });
    return rt;
  }

  public get depthTexture(): THREE.DepthTexture {
    return this.opaqueDepthRT.depthTexture as THREE.DepthTexture;
  }

  public setContextLostCallback(cb: (lost: boolean) => void): void {
    this.contextLostCallback = cb;
  }

  public applyQuality(budget: QualityBudget): void {
    this.dprCap = budget.dprCap;
    this.resize(this.width, this.height);
  }

  public resize(width: number, height: number): void {
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    const dpr = Math.min(window.devicePixelRatio || 1, this.dprCap);

    this.width = w;
    this.height = h;
    this.pixelRatio = dpr;

    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();

    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);

    const rtW = Math.max(2, Math.floor(w * dpr));
    const rtH = Math.max(2, Math.floor(h * dpr));
    if (this.opaqueDepthRT.width !== rtW || this.opaqueDepthRT.height !== rtH) {
      this.opaqueDepthRT.depthTexture?.dispose();
      this.opaqueDepthRT.dispose();
      this.opaqueDepthRT = this.createDepthTarget(rtW, rtH);
    }
  }

  /**
   * Renders only LAYER_OPAQUE geometry into opaqueDepthRT so soft-particle shaders
   * on LAYER_VFX can sample uSceneDepth with zero WebGL feedback loops.
   */
  public renderOpaqueDepthPrePass(): void {
    const prevTarget = this.renderer.getRenderTarget();
    const prevAutoClear = this.renderer.autoClear;
    const prevMask = this.camera.layers.mask;

    this.camera.layers.set(LAYER_OPAQUE);
    this.renderer.autoClear = true;
    this.renderer.setRenderTarget(this.opaqueDepthRT);
    this.renderer.clear(true, true, false);
    this.renderer.render(this.scene, this.camera);

    this.renderer.setRenderTarget(prevTarget);
    this.renderer.autoClear = prevAutoClear;
    this.camera.layers.mask = prevMask;
  }

  public preWarm(): void {
    this.camera.layers.enable(LAYER_OPAQUE);
    this.camera.layers.enable(LAYER_VFX);
    this.camera.layers.enable(LAYER_DISTORTION);
    this.renderer.compile(this.scene, this.camera);
    this.camera.layers.disable(LAYER_DISTORTION);
    this.renderOpaqueDepthPrePass();
  }

  public dispose(): void {
    this.canvas.removeEventListener('webglcontextlost', this.onContextLostHandler);
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestoredHandler);
    this.opaqueDepthRT.depthTexture?.dispose();
    this.opaqueDepthRT.dispose();
    this.renderer.dispose();
  }
}
