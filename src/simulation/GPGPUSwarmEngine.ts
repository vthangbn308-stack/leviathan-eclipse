import * as THREE from 'three';
import type { GPGPUConfig } from '../config/types';
import { LAYER_VFX } from '../core/Engine';
import type { ProceduralTextureBank } from '../core/ProceduralTextureBank';

const MAX_ATTRACTORS = 4;

/**
 * Probes WebGL2 float/half-float FBO completeness with a 1x1 test render target.
 * If float FBOs are unsupported, cleanly downgrades to Tier-1 kinematic THREE.Points.
 */
export function resolveGPGPUConfig(renderer: THREE.WebGLRenderer): GPGPUConfig {
  const gl = renderer.getContext() as WebGL2RenderingContext;
  if (!gl) {
    return { supported: false, tier: 'Tier1-Kinematic', textureType: THREE.UnsignedByteType };
  }

  gl.getExtension('EXT_color_buffer_float');
  gl.getExtension('EXT_color_buffer_half_float');

  const testType = (texType: THREE.TextureDataType): boolean => {
    const rt = new THREE.WebGLRenderTarget(1, 1, {
      format: THREE.RGBAFormat,
      type: texType,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: false,
      stencilBuffer: false
    });
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(rt);
    const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    renderer.setRenderTarget(prev);
    rt.dispose();
    return complete;
  };

  if (testType(THREE.HalfFloatType)) {
    return { supported: true, tier: 'FBO-HalfFloat', textureType: THREE.HalfFloatType };
  }
  if (testType(THREE.FloatType)) {
    return { supported: true, tier: 'FBO-Float', textureType: THREE.FloatType };
  }
  return { supported: false, tier: 'Tier1-Kinematic', textureType: THREE.UnsignedByteType };
}

export class GPGPUSwarmEngine {
  public readonly config: GPGPUConfig;
  public readonly points: THREE.Points;
  public size: number;
  public particleCount: number;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly textures: ProceduralTextureBank;

  private posRTs: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget] | null = null;
  private velRTs: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget] | null = null;
  private readIdx = 0;

  private readonly simScene = new THREE.Scene();
  private readonly orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly simQuad: THREE.Mesh;
  private readonly velMat: THREE.ShaderMaterial | null = null;
  private readonly posMat: THREE.ShaderMaterial | null = null;
  private readonly renderMat: THREE.ShaderMaterial;

  // Dynamic swarm-claw / whip / vortex attractors
  private readonly attractorPos: THREE.Vector3[] = [];
  private readonly attractorParam: THREE.Vector3[] = []; // x=radius, y=strength, z=mode(0=orbit/claw, 1=tidal, 2=burst)
  private readonly suctionOrigin = new THREE.Vector3();
  private suctionStrength = 0;
  private burstPulse = 0;

  // Tier-1 fallback CPU buffers (allocated only if needed)
  private fallbackPositions: Float32Array | null = null;
  private fallbackSeeds: Float32Array | null = null;
  private fallbackTime = 0;

  constructor(renderer: THREE.WebGLRenderer, textures: ProceduralTextureBank, initialSize = 128) {
    this.renderer = renderer;
    this.textures = textures;
    this.config = resolveGPGPUConfig(renderer);
    this.size = this.config.supported ? initialSize : Math.min(96, initialSize);
    this.particleCount = this.size * this.size;

    for (let i = 0; i < MAX_ATTRACTORS; i++) {
      this.attractorPos.push(new THREE.Vector3(0, 35, 0));
      this.attractorParam.push(new THREE.Vector3(24, 0, 0));
    }

    this.simQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.simQuad.frustumCulled = false;
    this.simScene.add(this.simQuad);

    if (this.config.supported) {
      this.velMat = new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        depthTest: false,
        depthWrite: false,
        uniforms: {
          uPosTex: { value: null },
          uVelTex: { value: null },
          uTime: { value: 0 },
          uDt: { value: 0.016 },
          uSuctionPos: { value: this.suctionOrigin },
          uSuctionStrength: { value: 0 },
          uBurstPulse: { value: 0 },
          uAttractorPos: { value: this.attractorPos },
          uAttractorParam: { value: this.attractorParam }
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
          uniform sampler2D uPosTex;
          uniform sampler2D uVelTex;
          uniform float uTime;
          uniform float uDt;
          uniform vec3 uSuctionPos;
          uniform float uSuctionStrength;
          uniform float uBurstPulse;
          uniform vec3 uAttractorPos[4];
          uniform vec3 uAttractorParam[4];
          in vec2 vUv;
          out vec4 fragColor;

          // Smooth divergence-free-inspired 3D curl field (compile-time bounded, zero texture fetch bottleneck)
          vec3 curlField(vec3 p, float t) {
            float s = 0.028;
            vec3 q = p * s + vec3(t * 0.22, t * 0.16, -t * 0.18);
            return vec3(
              sin(q.y * 2.1 + cos(q.z * 1.9)) - cos(q.z * 2.3 + sin(q.x * 1.7)),
              sin(q.z * 2.0 + cos(q.x * 2.2)) - cos(q.x * 1.8 + sin(q.y * 2.1)),
              sin(q.x * 2.2 + cos(q.y * 1.8)) - cos(q.y * 2.0 + sin(q.z * 1.9))
            );
          }

          void main() {
            vec4 pData = texture(uPosTex, vUv);
            vec4 vData = texture(uVelTex, vUv);
            vec3 pos = pData.xyz;
            vec3 vel = vData.xyz;
            float phase = vData.w;

            // Curl turbulence keeps swarm fluid and organic
            vel += curlField(pos, uTime) * 14.0 * uDt;

            // Soft city-arena containment
            float radial = length(pos.xz);
            if (radial > 185.0) {
              vel.xz -= normalize(pos.xz) * (radial - 185.0) * 1.4 * uDt;
            }
            if (pos.y < 1.5) vel.y += (1.5 - pos.y) * 12.0 * uDt;
            if (pos.y > 165.0) vel.y -= (pos.y - 165.0) * 6.0 * uDt;

            // 4 Dynamic Swarm-Claw / Whip / Spore Surge Attractors bound by Omega-Hydra
            float idGroup = fract(vUv.x * 17.3 + vUv.y * 31.7);
            int targetIdx = int(floor(idGroup * 4.0));
            for (int i = 0; i < 4; i++) {
              float str = uAttractorParam[i].y;
              if (str < 0.01) continue;
              if (i != targetIdx && str < 1.8) continue;

              vec3 diff = uAttractorPos[i] - pos;
              float dist = length(diff) + 1.0;
              float rad = uAttractorParam[i].x;
              vec3 dir = diff / dist;
              // Coalesce into claw/tendril swirl shell
              vec3 swirl = normalize(cross(dir, vec3(0.0, 1.0, 0.2)) + vec3(0.001));
              float pull = str * (dist > rad ? 42.0 : 12.0);
              vel += (dir * pull + swirl * str * 28.0) * uDt;
            }

            // Negative-radial Suction (Singularity & Phase-2 Anticipation)
            if (uSuctionStrength > 0.01) {
              vec3 toS = uSuctionPos - pos;
              float d = length(toS) + 2.0;
              vec3 sDir = toS / d;
              vec3 spin = normalize(cross(sDir, vec3(0.0, 1.0, 0.0)) + vec3(0.001));
              float sPull = uSuctionStrength * (185.0 / (1.0 + d * 0.018));
              vel += (sDir * sPull + spin * sPull * 0.52) * uDt;
            }

            // Outward Shockwave / Climax Rupture Pulse
            if (uBurstPulse > 0.01) {
              vec3 fromS = pos - uSuctionPos;
              float d = length(fromS) + 1.5;
              vel += (fromS / d) * uBurstPulse * 240.0 / (1.0 + d * 0.025) * uDt;
            }

            // Damping & max speed clamp for crisp HalfFloat stability
            vel *= exp(-0.92 * uDt);
            float spd = length(vel);
            if (spd > 135.0) {
              vel = (vel / spd) * 135.0;
            }

            fragColor = vec4(vel, phase);
          }
        `
      });

      this.posMat = new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        depthTest: false,
        depthWrite: false,
        uniforms: {
          uPosTex: { value: null },
          uVelTex: { value: null },
          uTime: { value: 0 },
          uDt: { value: 0.016 },
          uRespawnCenter: { value: new THREE.Vector3(0, 28, 0) }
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
          uniform sampler2D uPosTex;
          uniform sampler2D uVelTex;
          uniform float uTime;
          uniform float uDt;
          uniform vec3 uRespawnCenter;
          in vec2 vUv;
          out vec4 fragColor;

          float hash(vec2 p) {
            return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
          }

          void main() {
            vec4 pData = texture(uPosTex, vUv);
            vec4 vData = texture(uVelTex, vUv);
            vec3 pos = pData.xyz + vData.xyz * uDt;
            float life = pData.w - uDt * (0.045 + 0.055 * hash(vUv * 13.7));

            if (life <= 0.0 || length(pos) > 280.0 || pos.y < 0.2) {
              float a = hash(vUv + fract(uTime * 0.13)) * 6.283185;
              float r = 10.0 + hash(vUv * 3.1 + fract(uTime * 0.07)) * 68.0;
              float h = 4.0 + hash(vUv * 7.7 + fract(uTime * 0.09)) * 78.0;
              pos = vec3(
                uRespawnCenter.x + cos(a) * r,
                h,
                uRespawnCenter.z + sin(a) * r
              );
              life = 0.75 + hash(vUv * 11.3) * 0.25;
            }
            fragColor = vec4(pos, life);
          }
        `
      });

      this.renderMat = new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
        uniforms: {
          uPosTex: { value: null },
          uVelTex: { value: null },
          uLutCyan: { value: textures.lutBioCyan },
          uLutViolet: { value: textures.lutVoidViolet },
          uLutCrimson: { value: textures.lutPlasmaCrimson },
          uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 1.5) },
          uSizeScale: { value: 1.0 },
          uColorBias: { value: 0.0 }
        },
        vertexShader: /* glsl */ `
          in vec2 aTexUv;
          uniform sampler2D uPosTex;
          uniform sampler2D uVelTex;
          uniform float uPixelRatio;
          uniform float uSizeScale;
          out float vSpeed;
          out float vLife;
          out float vSeed;

          void main() {
            vec4 pData = texture(uPosTex, aTexUv);
            vec4 vData = texture(uVelTex, aTexUv);
            vec3 wp = pData.xyz;
            vec4 mv = modelViewMatrix * vec4(wp, 1.0);
            float dist = max(6.0, -mv.z);
            vSpeed = length(vData.xyz);
            vLife = pData.w;
            vSeed = vData.w;
            float baseSize = mix(1.3, 2.8, clamp(vSpeed * 0.018, 0.0, 1.0)) * uSizeScale;
            gl_PointSize = clamp((baseSize * 95.0 * uPixelRatio) / dist, 1.0, 7.5);
            gl_Position = projectionMatrix * mv;
          }
        `,
        fragmentShader: /* glsl */ `
          precision highp float;
          uniform sampler2D uLutCyan;
          uniform sampler2D uLutViolet;
          uniform sampler2D uLutCrimson;
          uniform float uColorBias;
          in float vSpeed;
          in float vLife;
          in float vSeed;
          out vec4 fragColor;

          void main() {
            vec2 c = gl_PointCoord - 0.5;
            float d = length(c);
            if (d > 0.5) discard;
            float soft = exp(-d * d * 14.0);
            float energy = clamp(vSpeed * 0.015 + 0.18, 0.0, 1.0);
            vec3 cyanCol = texture(uLutCyan, vec2(energy, 0.5)).rgb;
            vec3 vioCol = texture(uLutViolet, vec2(energy, 0.5)).rgb;
            vec3 criCol = texture(uLutCrimson, vec2(energy, 0.5)).rgb;
            vec3 col = mix(cyanCol, vioCol, smoothstep(0.35, 0.85, vSeed));
            col = mix(col, criCol, clamp(uColorBias, 0.0, 1.0));
            float fade = smoothstep(0.0, 0.16, vLife) * smoothstep(1.0, 0.85, vLife);
            // Low per-particle additive weight prevents whiteout bloom when 16k-65k spores overlap
            fragColor = vec4(min(col, vec3(1.8)) * soft * fade * 0.13, soft * fade * 0.35);
          }
        `
      });
    } else {
      // Tier-1 Kinematic Fallback Material (zero float FBO dependency)
      this.renderMat = new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
        uniforms: {
          uLutCyan: { value: textures.lutBioCyan },
          uLutViolet: { value: textures.lutVoidViolet },
          uPixelRatio: { value: 1.0 },
          uSizeScale: { value: 1.0 },
          uColorBias: { value: 0.0 }
        },
        vertexShader: /* glsl */ `
          in float aSeed;
          uniform float uPixelRatio;
          out float vSeed;
          void main() {
            vSeed = aSeed;
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            gl_PointSize = clamp((240.0 * uPixelRatio) / max(8.0, -mv.z), 1.0, 6.5);
            gl_Position = projectionMatrix * mv;
          }
        `,
        fragmentShader: /* glsl */ `
          precision highp float;
          uniform sampler2D uLutCyan;
          uniform sampler2D uLutViolet;
          in float vSeed;
          out vec4 fragColor;
          void main() {
            float d = length(gl_PointCoord - 0.5);
            if (d > 0.5) discard;
            float soft = exp(-d * d * 12.0);
            vec3 col = mix(
              texture(uLutCyan, vec2(0.55, 0.5)).rgb,
              texture(uLutViolet, vec2(0.65, 0.5)).rgb,
              vSeed
            );
            fragColor = vec4(min(col, vec3(1.8)) * soft * 0.16, soft * 0.35);
          }
        `
      });
    }

    const geo = this.buildPointsGeometry(this.size);
    this.points = new THREE.Points(geo, this.renderMat);
    this.points.frustumCulled = false;
    this.points.layers.set(LAYER_VFX);
    this.points.name = 'GPGPUSwarmPoints';

    if (this.config.supported) {
      this.allocatePingPongRTs(this.size);
    }
  }

  private createSimRT(size: number): THREE.WebGLRenderTarget {
    return new THREE.WebGLRenderTarget(size, size, {
      format: THREE.RGBAFormat,
      type: this.config.textureType,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      depthBuffer: false,
      stencilBuffer: false
    });
  }

  private buildPointsGeometry(size: number): THREE.BufferGeometry {
    const count = size * size;
    const positions = new Float32Array(count * 3);
    const geo = new THREE.BufferGeometry();

    if (this.config.supported) {
      const texUvs = new Float32Array(count * 2);
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const i = y * size + x;
          texUvs[i * 2] = (x + 0.5) / size;
          texUvs[i * 2 + 1] = (y + 0.5) / size;
        }
      }
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geo.setAttribute('aTexUv', new THREE.BufferAttribute(texUvs, 2));
    } else {
      const seeds = new Float32Array(count);
      this.fallbackPositions = positions;
      this.fallbackSeeds = seeds;
      for (let i = 0; i < count; i++) {
        const a = Math.random() * Math.PI * 2;
        const r = 12 + Math.random() * 110;
        positions[i * 3] = Math.cos(a) * r;
        positions[i * 3 + 1] = 4 + Math.random() * 90;
        positions[i * 3 + 2] = Math.sin(a) * r;
        seeds[i] = Math.random();
      }
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
    }
    return geo;
  }

  private allocatePingPongRTs(size: number): void {
    if (this.posRTs) {
      this.posRTs[0].dispose();
      this.posRTs[1].dispose();
    }
    if (this.velRTs) {
      this.velRTs[0].dispose();
      this.velRTs[1].dispose();
    }

    this.posRTs = [this.createSimRT(size), this.createSimRT(size)];
    this.velRTs = [this.createSimRT(size), this.createSimRT(size)];
    this.readIdx = 0;

    // Seed initial particle positions & velocities via GPU DataTexture upload
    const count = size * size;
    const isHalf = this.config.textureType === THREE.HalfFloatType;
    const posBuf = isHalf ? new Uint16Array(count * 4) : new Float32Array(count * 4);
    const velBuf = isHalf ? new Uint16Array(count * 4) : new Float32Array(count * 4);

    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 12 + Math.pow(Math.random(), 0.7) * 115;
      const h = 4 + Math.random() * 88;
      const px = Math.cos(a) * r;
      const py = h;
      const pz = Math.sin(a) * r;
      const life = 0.25 + Math.random() * 0.75;
      const vx = -Math.sin(a) * (6 + Math.random() * 14);
      const vy = (Math.random() - 0.5) * 6;
      const vz = Math.cos(a) * (6 + Math.random() * 14);
      const seed = Math.random();

      const k = i * 4;
      if (isHalf) {
        (posBuf as Uint16Array)[k] = THREE.DataUtils.toHalfFloat(px);
        (posBuf as Uint16Array)[k + 1] = THREE.DataUtils.toHalfFloat(py);
        (posBuf as Uint16Array)[k + 2] = THREE.DataUtils.toHalfFloat(pz);
        (posBuf as Uint16Array)[k + 3] = THREE.DataUtils.toHalfFloat(life);
        (velBuf as Uint16Array)[k] = THREE.DataUtils.toHalfFloat(vx);
        (velBuf as Uint16Array)[k + 1] = THREE.DataUtils.toHalfFloat(vy);
        (velBuf as Uint16Array)[k + 2] = THREE.DataUtils.toHalfFloat(vz);
        (velBuf as Uint16Array)[k + 3] = THREE.DataUtils.toHalfFloat(seed);
      } else {
        (posBuf as Float32Array)[k] = px;
        (posBuf as Float32Array)[k + 1] = py;
        (posBuf as Float32Array)[k + 2] = pz;
        (posBuf as Float32Array)[k + 3] = life;
        (velBuf as Float32Array)[k] = vx;
        (velBuf as Float32Array)[k + 1] = vy;
        (velBuf as Float32Array)[k + 2] = vz;
        (velBuf as Float32Array)[k + 3] = seed;
      }
    }

    const posSeedTex = new THREE.DataTexture(posBuf, size, size, THREE.RGBAFormat, this.config.textureType);
    const velSeedTex = new THREE.DataTexture(velBuf, size, size, THREE.RGBAFormat, this.config.textureType);
    posSeedTex.needsUpdate = true;
    velSeedTex.needsUpdate = true;

    const copyMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      depthTest: false,
      depthWrite: false,
      uniforms: { uTex: { value: posSeedTex } },
      vertexShader: /* glsl */ `
        out vec2 vUv;
        void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform sampler2D uTex;
        in vec2 vUv;
        out vec4 fragColor;
        void main() { fragColor = texture(uTex, vUv); }
      `
    });

    const prev = this.renderer.getRenderTarget();
    this.simQuad.material = copyMat;
    this.renderer.setRenderTarget(this.posRTs[0]);
    this.renderer.render(this.simScene, this.orthoCam);
    this.renderer.setRenderTarget(this.posRTs[1]);
    this.renderer.render(this.simScene, this.orthoCam);

    copyMat.uniforms.uTex.value = velSeedTex;
    this.renderer.setRenderTarget(this.velRTs[0]);
    this.renderer.render(this.simScene, this.orthoCam);
    this.renderer.setRenderTarget(this.velRTs[1]);
    this.renderer.render(this.simScene, this.orthoCam);

    this.renderer.setRenderTarget(prev);
    copyMat.dispose();
    posSeedTex.dispose();
    velSeedTex.dispose();

    this.renderMat.uniforms.uPosTex.value = this.posRTs[0].texture;
    this.renderMat.uniforms.uVelTex.value = this.velRTs[0].texture;
  }

  public setResolution(newSize: number, pixelRatio: number): void {
    this.renderMat.uniforms.uPixelRatio.value = pixelRatio;
    const targetSize = this.config.supported ? newSize : Math.min(96, newSize);
    // Reduce point size slightly when running 512x512 boost so glow stays crisp
    this.renderMat.uniforms.uSizeScale.value = targetSize >= 512 ? 0.56 : targetSize >= 256 ? 0.8 : 1.0;
    if (targetSize === this.size) return;

    this.size = targetSize;
    this.particleCount = targetSize * targetSize;
    this.points.geometry.dispose();
    this.points.geometry = this.buildPointsGeometry(targetSize);
    if (this.config.supported) {
      this.allocatePingPongRTs(targetSize);
    }
  }

  public setAttractor(index: number, pos: THREE.Vector3, radius: number, strength: number, mode = 0): void {
    if (index < 0 || index >= MAX_ATTRACTORS) return;
    this.attractorPos[index].copy(pos);
    this.attractorParam[index].set(radius, strength, mode);
  }

  public setSuction(pos: THREE.Vector3, strength: number): void {
    this.suctionOrigin.copy(pos);
    this.suctionStrength = strength;
  }

  public triggerBurst(pos: THREE.Vector3, strength = 1.0): void {
    this.suctionOrigin.copy(pos);
    this.burstPulse = Math.max(this.burstPulse, strength);
  }

  public setColorBias(crimsonAmount: number): void {
    this.renderMat.uniforms.uColorBias.value = crimsonAmount;
  }

  public setRespawnCenter(pos: THREE.Vector3): void {
    if (this.posMat) {
      this.posMat.uniforms.uRespawnCenter.value.copy(pos);
    }
  }

  public update(simDt: number, totalTime: number): void {
    if (this.config.supported && this.posRTs && this.velRTs && this.velMat && this.posMat) {
      if (simDt <= 0) return;
      const dt = Math.min(0.033, simDt);
      const readPos = this.posRTs[this.readIdx];
      const readVel = this.velRTs[this.readIdx];
      const writeIdx = 1 - this.readIdx;
      const writePos = this.posRTs[writeIdx];
      const writeVel = this.velRTs[writeIdx];

      const prev = this.renderer.getRenderTarget();

      // Step 1: Velocity ping-pong
      this.velMat.uniforms.uPosTex.value = readPos.texture;
      this.velMat.uniforms.uVelTex.value = readVel.texture;
      this.velMat.uniforms.uTime.value = totalTime;
      this.velMat.uniforms.uDt.value = dt;
      this.velMat.uniforms.uSuctionStrength.value = this.suctionStrength;
      this.velMat.uniforms.uBurstPulse.value = this.burstPulse;

      this.simQuad.material = this.velMat;
      this.renderer.setRenderTarget(writeVel);
      this.renderer.render(this.simScene, this.orthoCam);

      // Step 2: Position ping-pong using updated velocity
      this.posMat.uniforms.uPosTex.value = readPos.texture;
      this.posMat.uniforms.uVelTex.value = writeVel.texture;
      this.posMat.uniforms.uTime.value = totalTime;
      this.posMat.uniforms.uDt.value = dt;

      this.simQuad.material = this.posMat;
      this.renderer.setRenderTarget(writePos);
      this.renderer.render(this.simScene, this.orthoCam);

      this.renderer.setRenderTarget(prev);
      this.readIdx = writeIdx;

      this.renderMat.uniforms.uPosTex.value = writePos.texture;
      this.renderMat.uniforms.uVelTex.value = writeVel.texture;
      this.burstPulse = Math.max(0, this.burstPulse - dt * 3.5);
    } else if (this.fallbackPositions && this.fallbackSeeds) {
      // Tier-1 Kinematic Fallback
      if (simDt <= 0) return;
      this.fallbackTime += simDt;
      const att = this.attractorPos[0];
      const attStr = this.attractorParam[0].y;
      const arr = this.fallbackPositions;
      for (let i = 0; i < this.particleCount; i++) {
        const k = i * 3;
        const s = this.fallbackSeeds[i];
        const ang = this.fallbackTime * (0.35 + s * 0.45) + s * 62.83;
        const rad = attStr > 0.1 ? 16 + s * 32 : 25 + s * 88;
        const cx = attStr > 0.1 ? att.x : 0;
        const cz = attStr > 0.1 ? att.z : 0;
        const cy = attStr > 0.1 ? att.y : 35;
        arr[k] = cx + Math.cos(ang) * rad;
        arr[k + 1] = Math.max(2, cy + Math.sin(ang * 1.7 + s * 10) * 28);
        arr[k + 2] = cz + Math.sin(ang) * rad;
      }
      (this.points.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }

    // Unused textures getter reference kept clean
    void this.textures;
  }

  public dispose(): void {
    this.posRTs?.[0].dispose();
    this.posRTs?.[1].dispose();
    this.velRTs?.[0].dispose();
    this.velRTs?.[1].dispose();
    this.simQuad.geometry.dispose();
    this.velMat?.dispose();
    this.posMat?.dispose();
    this.renderMat.dispose();
    this.points.geometry.dispose();
  }
}
