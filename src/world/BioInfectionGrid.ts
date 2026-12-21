import * as THREE from 'three';
import { BIO_MUTATIONS, WORLD_HALF_EXTENT } from '../config/presets';
import type { BioMutationPreset } from '../config/types';

const MAX_STAMPS = 16;
const CPU_GRID = 32;

function supportsRenderToHalfFloat(renderer: THREE.WebGLRenderer): boolean {
  const gl = renderer.getContext() as WebGL2RenderingContext;
  if (!gl) return false;
  gl.getExtension('EXT_color_buffer_half_float');
  gl.getExtension('EXT_color_buffer_float');
  const rt = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
    stencilBuffer: false
  });
  const prev = renderer.getRenderTarget();
  renderer.setRenderTarget(rt);
  const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  renderer.setRenderTarget(prev);
  rt.dispose();
  return ok;
}

export class BioInfectionGrid {
  public size: number;
  public currentMutationIndex = 0;
  public mutation: BioMutationPreset = BIO_MUTATIONS[0];

  private readonly renderer: THREE.WebGLRenderer;
  private readonly texType: THREE.TextureDataType;
  private rtA: THREE.WebGLRenderTarget;
  private rtB: THREE.WebGLRenderTarget;
  private readIdx = 0;

  private readonly orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly simScene = new THREE.Scene();
  private readonly simMat: THREE.ShaderMaterial;
  private readonly initMat: THREE.ShaderMaterial;
  private readonly quad: THREE.Mesh;

  private readonly stampPos: THREE.Vector2[] = [];
  private readonly stampParam: THREE.Vector2[] = [];
  private stampCount = 0;

  // Low-overhead CPU mirror for infection % telemetry & critter spawn queries (zero GPU stalls!)
  private readonly cpuField = new Float32Array(CPU_GRID * CPU_GRID);
  private infectionPctCached = 8;

  constructor(renderer: THREE.WebGLRenderer, size = 256) {
    this.renderer = renderer;
    this.size = size;
    this.texType = supportsRenderToHalfFloat(renderer) ? THREE.HalfFloatType : THREE.UnsignedByteType;

    this.rtA = this.createRT(size);
    this.rtB = this.createRT(size);

    for (let i = 0; i < MAX_STAMPS; i++) {
      this.stampPos.push(new THREE.Vector2(-10, -10));
      this.stampParam.push(new THREE.Vector2(0, 0));
    }

    const geo = new THREE.PlaneGeometry(2, 2);

    this.initMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      depthTest: false,
      depthWrite: false,
      fragmentShader: /* glsl */ `
        precision highp float;
        in vec2 vUv;
        out vec4 fragColor;

        void main() {
          float u = 1.0;
          float v = 0.0;
          // 5 starting bio-infection fissures framing the central arena
          vec2 seeds[5];
          seeds[0] = vec2(0.50, 0.50);
          seeds[1] = vec2(0.38, 0.44);
          seeds[2] = vec2(0.62, 0.56);
          seeds[3] = vec2(0.46, 0.62);
          seeds[4] = vec2(0.56, 0.38);

          for (int i = 0; i < 5; i++) {
            float d = length(vUv - seeds[i]);
            if (d < 0.036) {
              v = max(v, smoothstep(0.036, 0.008, d) * 0.92);
              u = min(u, 0.45);
            }
          }
          fragColor = vec4(u, v, v * 0.7, 1.0);
        }
      `,
      vertexShader: /* glsl */ `
        out vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `
    });

    this.simMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uPrev: { value: this.rtA.texture },
        uTexel: { value: new THREE.Vector2(1 / size, 1 / size) },
        uFeed: { value: this.mutation.feed },
        uKill: { value: this.mutation.kill },
        uDu: { value: this.mutation.du },
        uDv: { value: this.mutation.dv },
        uDt: { value: 1.0 },
        uStampCount: { value: 0 },
        uStampPos: { value: this.stampPos },
        uStampParam: { value: this.stampParam }
      },
      vertexShader: /* glsl */ `
        out vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform sampler2D uPrev;
        uniform vec2 uTexel;
        uniform float uFeed;
        uniform float uKill;
        uniform float uDu;
        uniform float uDv;
        uniform float uDt;
        uniform int uStampCount;
        uniform vec2 uStampPos[16];
        uniform vec2 uStampParam[16];
        in vec2 vUv;
        out vec4 fragColor;

        void main() {
          vec4 c = texture(uPrev, vUv);
          float u = c.r;
          float v = c.g;
          float heat = c.b;

          // 9-point Gray-Scott Laplacian kernel
          vec2 n = texture(uPrev, vUv + vec2(0.0, uTexel.y)).rg;
          vec2 s = texture(uPrev, vUv - vec2(0.0, uTexel.y)).rg;
          vec2 e = texture(uPrev, vUv + vec2(uTexel.x, 0.0)).rg;
          vec2 w = texture(uPrev, vUv - vec2(uTexel.x, 0.0)).rg;
          vec2 ne = texture(uPrev, vUv + uTexel).rg;
          vec2 nw = texture(uPrev, vUv + vec2(-uTexel.x, uTexel.y)).rg;
          vec2 se = texture(uPrev, vUv + vec2(uTexel.x, -uTexel.y)).rg;
          vec2 sw = texture(uPrev, vUv - uTexel).rg;

          vec2 lap = (n + s + e + w) * 0.2 + (ne + nw + se + sw) * 0.05 - vec2(u, v);

          float uvv = u * v * v;
          float nextU = u + (uDu * lap.x - uvv + uFeed * (1.0 - u)) * uDt;
          float nextV = v + (uDv * lap.y + uvv - (uFeed + uKill) * v) * uDt;
          float nextHeat = max(heat * 0.992, nextV);

          // Apply live spore stamps from impacts, footprints, ruins & mutagen bombs
          for (int i = 0; i < 16; i++) {
            if (i >= uStampCount) break;
            float d = length(vUv - uStampPos[i]);
            float rad = uStampParam[i].x;
            float amt = uStampParam[i].y;
            if (d < rad) {
              float fall = smoothstep(rad, rad * 0.15, d);
              nextV = clamp(nextV + fall * amt * 0.55, 0.0, 1.0);
              nextU = clamp(nextU - fall * amt * 0.35, 0.12, 1.0);
              nextHeat = clamp(nextHeat + fall * amt * 0.85, 0.0, 1.0);
            }
          }

          fragColor = vec4(clamp(nextU, 0.0, 1.0), clamp(nextV, 0.0, 1.0), clamp(nextHeat, 0.0, 1.0), 1.0);
        }
      `
    });

    this.quad = new THREE.Mesh(geo, this.initMat);
    this.quad.frustumCulled = false;
    this.simScene.add(this.quad);

    this.reset();
  }

  private createRT(size: number): THREE.WebGLRenderTarget {
    return new THREE.WebGLRenderTarget(size, size, {
      format: THREE.RGBAFormat,
      type: this.texType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      depthBuffer: false,
      stencilBuffer: false
    });
  }

  public get texture(): THREE.Texture {
    return this.readIdx === 0 ? this.rtA.texture : this.rtB.texture;
  }

  public setSize(newSize: number): void {
    if (newSize === this.size) return;
    this.size = newSize;
    this.rtA.dispose();
    this.rtB.dispose();
    this.rtA = this.createRT(newSize);
    this.rtB = this.createRT(newSize);
    this.simMat.uniforms.uTexel.value.set(1 / newSize, 1 / newSize);
    this.readIdx = 0;
    this.reset();
  }

  public stampWorld(worldX: number, worldZ: number, worldRadius: number, amount = 0.85): void {
    const u = (worldX + WORLD_HALF_EXTENT) / (WORLD_HALF_EXTENT * 2);
    const v = (worldZ + WORLD_HALF_EXTENT) / (WORLD_HALF_EXTENT * 2);
    if (u < -0.05 || u > 1.05 || v < -0.05 || v > 1.05) return;

    const uvRadius = Math.max(0.012, Math.min(0.18, worldRadius / (WORLD_HALF_EXTENT * 2)));
    if (this.stampCount < MAX_STAMPS) {
      this.stampPos[this.stampCount].set(u, v);
      this.stampParam[this.stampCount].set(uvRadius, amount);
      this.stampCount++;
    }

    // Mirror to CPU telemetry field
    const cx = Math.floor(u * CPU_GRID);
    const cz = Math.floor(v * CPU_GRID);
    const cr = Math.max(1, Math.ceil(uvRadius * CPU_GRID));
    for (let dz = -cr; dz <= cr; dz++) {
      const z = cz + dz;
      if (z < 0 || z >= CPU_GRID) continue;
      for (let dx = -cr; dx <= cr; dx++) {
        const x = cx + dx;
        if (x < 0 || x >= CPU_GRID) continue;
        const d = Math.hypot(dx, dz) / cr;
        if (d <= 1.0) {
          const idx = z * CPU_GRID + x;
          this.cpuField[idx] = Math.min(1.0, this.cpuField[idx] + (1.0 - d) * amount * 0.45);
        }
      }
    }
  }

  public randomizeMutation(): BioMutationPreset {
    this.currentMutationIndex = (this.currentMutationIndex + 1) % BIO_MUTATIONS.length;
    this.mutation = BIO_MUTATIONS[this.currentMutationIndex];
    this.simMat.uniforms.uFeed.value = this.mutation.feed;
    this.simMat.uniforms.uKill.value = this.mutation.kill;
    this.simMat.uniforms.uDu.value = this.mutation.du;
    this.simMat.uniforms.uDv.value = this.mutation.dv;
    // Inject a small mutation pulse so user immediately sees it react
    this.stampWorld((Math.random() - 0.5) * 90, (Math.random() - 0.5) * 90, 26, 0.9);
    return this.mutation;
  }

  public reset(): void {
    this.cpuField.fill(0);
    // Match starting GPU seeds
    const starts: [number, number][] = [
      [0, 0],
      [-55, -28],
      [55, 28],
      [-18, 56],
      [28, -56]
    ];
    for (let i = 0; i < starts.length; i++) {
      this.stampWorld(starts[i][0], starts[i][1], 24, 0.9);
    }
    this.stampCount = 0;

    const prev = this.renderer.getRenderTarget();
    this.quad.material = this.initMat;
    this.renderer.setRenderTarget(this.rtA);
    this.renderer.render(this.simScene, this.orthoCam);
    this.renderer.setRenderTarget(this.rtB);
    this.renderer.render(this.simScene, this.orthoCam);
    this.renderer.setRenderTarget(prev);
    this.readIdx = 0;
  }

  public update(simDt: number, substeps = 2): void {
    if (simDt <= 0 && this.stampCount === 0) return;
    const prev = this.renderer.getRenderTarget();
    this.quad.material = this.simMat;

    const steps = Math.max(1, Math.min(4, substeps));
    for (let i = 0; i < steps; i++) {
      const readRT = this.readIdx === 0 ? this.rtA : this.rtB;
      const writeRT = this.readIdx === 0 ? this.rtB : this.rtA;
      this.simMat.uniforms.uPrev.value = readRT.texture;
      this.simMat.uniforms.uStampCount.value = i === 0 ? this.stampCount : 0;
      this.simMat.uniforms.uDt.value = 1.0;

      this.renderer.setRenderTarget(writeRT);
      this.renderer.render(this.simScene, this.orthoCam);
      this.readIdx = 1 - this.readIdx;
    }

    this.stampCount = 0;
    this.renderer.setRenderTarget(prev);

    // Gentle CPU spread mirror approximation for HUD % readout
    let sum = 0;
    const grow = simDt * 0.0045;
    for (let i = 0; i < this.cpuField.length; i++) {
      const val = this.cpuField[i];
      if (val > 0.05) {
        this.cpuField[i] = Math.min(1.0, val + grow * (1.0 - val));
      }
      sum += this.cpuField[i];
    }
    this.infectionPctCached = Math.min(100, Math.round((sum / this.cpuField.length) * 145));
  }

  public getInfectionPct(): number {
    return this.infectionPctCached;
  }

  public dispose(): void {
    this.rtA.dispose();
    this.rtB.dispose();
    this.quad.geometry.dispose();
    this.simMat.dispose();
    this.initMat.dispose();
  }
}
