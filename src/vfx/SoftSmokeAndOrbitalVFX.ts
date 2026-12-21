import * as THREE from 'three';
import { LAYER_DISTORTION, LAYER_VFX } from '../core/Engine';
import type { ProceduralTextureBank } from '../core/ProceduralTextureBank';
import { createDistortionMaskMaterial } from '../postfx/shaders/distortionMask.glsl';

const MAX_SMOKE = 96;

/**
 * 2-Pass Domain-Warped Soft-Particle Fire/Smoke (sampling opaqueDepthRT uSceneDepth
 * with zero WebGL feedback warnings) + Sky-to-Ground Orbital Hyper-Laser Column
 * + Ground Telegraph Sigil Decal + Shockwave Distortion Ring.
 */
export class SoftSmokeAndOrbitalVFX {
  public readonly group = new THREE.Group();
  private readonly smokeMesh: THREE.InstancedMesh;
  private readonly smokeMat: THREE.ShaderMaterial;
  private readonly beamGroup = new THREE.Group();
  private readonly beamCore: THREE.Mesh;
  private readonly beamHalo: THREE.Mesh;
  private readonly beamMat: THREE.ShaderMaterial;
  private readonly sigilMesh: THREE.Mesh;
  private readonly sigilMat: THREE.ShaderMaterial;
  private readonly empRingMesh: THREE.Mesh;
  private readonly empDistMat: THREE.ShaderMaterial;
  private readonly empGlowMesh: THREE.Mesh;
  private readonly empGlowMat: THREE.ShaderMaterial;

  private readonly px = new Float32Array(MAX_SMOKE);
  private readonly py = new Float32Array(MAX_SMOKE);
  private readonly pz = new Float32Array(MAX_SMOKE);
  private readonly vx = new Float32Array(MAX_SMOKE);
  private readonly vy = new Float32Array(MAX_SMOKE);
  private readonly vz = new Float32Array(MAX_SMOKE);
  private readonly life = new Float32Array(MAX_SMOKE);
  private readonly maxLife = new Float32Array(MAX_SMOKE);
  private readonly baseScale = new Float32Array(MAX_SMOKE);
  private readonly heatArr = new Float32Array(MAX_SMOKE);
  private readonly progressArr = new Float32Array(MAX_SMOKE);
  private readonly heatAttr: THREE.InstancedBufferAttribute;
  private readonly progAttr: THREE.InstancedBufferAttribute;
  private smokeCursor = 0;
  private readonly dummy = new THREE.Object3D();

  constructor(
    textures: ProceduralTextureBank,
    depthTex: THREE.DepthTexture,
    cameraNear: number,
    cameraFar: number
  ) {
    // 1. Domain-Warped Soft-Particle Smoke / Fire Plumes
    const smokeGeo = new THREE.PlaneGeometry(18, 18);
    this.heatAttr = new THREE.InstancedBufferAttribute(this.heatArr, 1);
    this.progAttr = new THREE.InstancedBufferAttribute(this.progressArr, 1);
    this.heatAttr.setUsage(THREE.DynamicDrawUsage);
    this.progAttr.setUsage(THREE.DynamicDrawUsage);
    smokeGeo.setAttribute('aHeat', this.heatAttr);
    smokeGeo.setAttribute('aProgress', this.progAttr);

    this.smokeMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
      uniforms: {
        uTime: { value: 0 },
        uNoisePack: { value: textures.noisePackTex },
        uLutCrimson: { value: textures.lutPlasmaCrimson },
        uLutCyan: { value: textures.lutBioCyan },
        uSceneDepth: { value: depthTex },
        uResolution: { value: new THREE.Vector2(1280, 720) },
        uCameraNear: { value: cameraNear },
        uCameraFar: { value: cameraFar }
      },
      vertexShader: /* glsl */ `
        in float aHeat;
        in float aProgress;
        out vec2 vUv;
        out float vHeat;
        out float vProgress;
        out float vViewZ;
        void main() {
          vUv = uv;
          vHeat = aHeat;
          vProgress = aProgress;
          vec4 mv = viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
          vViewZ = -mv.z;
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform float uTime;
        uniform sampler2D uNoisePack;
        uniform sampler2D uLutCrimson;
        uniform sampler2D uLutCyan;
        uniform sampler2D uSceneDepth;
        uniform vec2 uResolution;
        uniform float uCameraNear;
        uniform float uCameraFar;
        in vec2 vUv;
        in float vHeat;
        in float vProgress;
        in float vViewZ;
        out vec4 fragColor;

        float linearizeDepth(float d) {
          float z = d * 2.0 - 1.0;
          return (2.0 * uCameraNear * uCameraFar) / (uCameraFar + uCameraNear - z * (uCameraFar - uCameraNear));
        }

        void main() {
          if (vProgress >= 0.99 || vProgress <= 0.001) discard;
          // 2-Pass Domain Warping
          vec2 warp = texture(uNoisePack, vUv * 1.3 + vec2(uTime * 0.08, -uTime * 0.14)).ra;
          float n = texture(uNoisePack, vUv * 2.1 + (warp - 0.5) * 0.42).r;
          float radial = 1.0 - smoothstep(0.12, 0.5, length(vUv - 0.5));
          // Smooth noise erosion driven by particle life uProgress
          float erode = smoothstep(vProgress * 0.9, vProgress * 0.9 + 0.34, n * radial * 1.65);
          if (erode < 0.04) discard;

          float sceneZ = linearizeDepth(texture(uSceneDepth, gl_FragCoord.xy / uResolution).r);
          float depthFade = smoothstep(0.0, 12.0, sceneZ - vViewZ);

          float fireLife = max(0.0, 1.0 - vProgress * 1.65) * abs(vHeat);
          vec3 smokeCol = vec3(0.035, 0.042, 0.068);
          vec3 hotCol = vHeat >= 0.0
            ? texture(uLutCrimson, vec2(clamp(fireLife * 0.95, 0.0, 1.0), 0.5)).rgb
            : texture(uLutCyan, vec2(clamp(fireLife * 0.95, 0.0, 1.0), 0.5)).rgb;

          vec3 col = mix(smokeCol, hotCol * 1.25, smoothstep(0.05, 0.72, fireLife));
          float alpha = erode * depthFade * (1.0 - vProgress) * 0.78;
          fragColor = vec4(min(col, vec3(3.6)), alpha);
        }
      `
    });
    this.smokeMesh = new THREE.InstancedMesh(smokeGeo, this.smokeMat, MAX_SMOKE);
    this.smokeMesh.layers.set(LAYER_VFX);
    this.smokeMesh.frustumCulled = false;
    this.group.add(this.smokeMesh);

    // 2. Sky-to-Ground Orbital Hyper-Laser Column
    this.beamMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
      uniforms: {
        uTime: { value: 0 },
        uIntensity: { value: 0 },
        uNoisePack: { value: textures.noisePackTex },
        uLutCyan: { value: textures.lutBioCyan },
        uLutCrimson: { value: textures.lutPlasmaCrimson }
      },
      vertexShader: /* glsl */ `
        out vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform float uTime;
        uniform float uIntensity;
        uniform sampler2D uNoisePack;
        uniform sampler2D uLutCyan;
        uniform sampler2D uLutCrimson;
        in vec2 vUv;
        out vec4 fragColor;
        void main() {
          if (uIntensity < 0.01) discard;
          float n = texture(uNoisePack, vec2(vUv.x * 4.0, vUv.y * 3.0 + uTime * 4.5)).g;
          float stripe = 0.6 + 0.4 * sin(vUv.y * 42.0 + uTime * 34.0);
          float energy = clamp((1.0 - n * 0.42) * stripe * uIntensity, 0.0, 1.0);
          vec3 col = mix(
            texture(uLutCyan, vec2(energy, 0.5)).rgb,
            texture(uLutCrimson, vec2(energy, 0.5)).rgb,
            0.28
          );
          fragColor = vec4(min(col * (1.2 + uIntensity * 0.7), vec3(3.8)), uIntensity * 0.92);
        }
      `
    });
    this.beamCore = new THREE.Mesh(new THREE.CylinderGeometry(7.2, 10.5, 420, 18, 1, true), this.beamMat);
    this.beamCore.position.y = 210;
    this.beamCore.layers.set(LAYER_VFX);
    this.beamHalo = new THREE.Mesh(new THREE.CylinderGeometry(16, 22, 420, 18, 1, true), this.beamMat);
    this.beamHalo.position.y = 210;
    this.beamHalo.layers.set(LAYER_VFX);
    this.beamGroup.add(this.beamCore, this.beamHalo);
    this.beamGroup.visible = false;
    this.group.add(this.beamGroup);

    // 3. Telegraph Ground Sigil Decal (polygonOffset: true)
    this.sigilMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
      uniforms: {
        uTime: { value: 0 },
        uActive: { value: 0 },
        uColor: { value: new THREE.Color(0.2, 2.2, 2.8) }
      },
      vertexShader: /* glsl */ `
        out vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform float uTime;
        uniform float uActive;
        uniform vec3 uColor;
        in vec2 vUv;
        out vec4 fragColor;
        void main() {
          if (uActive < 0.01) discard;
          vec2 p = vUv - 0.5;
          float d = length(p);
          float ang = atan(p.y, p.x);
          float outer = smoothstep(0.025, 0.006, abs(d - 0.44));
          float inner = smoothstep(0.022, 0.005, abs(d - 0.25));
          float spokes = smoothstep(0.08, 0.02, abs(sin(ang * 3.0 + uTime * 2.2))) * step(d, 0.44) * step(0.14, d);
          float alpha = clamp((outer + inner + spokes * 0.65) * uActive, 0.0, 1.0);
          if (alpha < 0.03) discard;
          fragColor = vec4(uColor * alpha * 1.4, alpha);
        }
      `
    });
    const sigilGeo = new THREE.PlaneGeometry(78, 78);
    sigilGeo.rotateX(-Math.PI / 2);
    this.sigilMesh = new THREE.Mesh(sigilGeo, this.sigilMat);
    this.sigilMesh.layers.set(LAYER_VFX);
    this.sigilMesh.visible = false;
    this.group.add(this.sigilMesh);

    // 4. EMP / Shockwave Refraction Dome + Glow Shell
    this.empDistMat = createDistortionMaskMaterial(textures.noisePackTex);
    this.empDistMat.uniforms.uMode.value = 0.0;
    this.empRingMesh = new THREE.Mesh(new THREE.PlaneGeometry(140, 140), this.empDistMat);
    this.empRingMesh.layers.set(LAYER_DISTORTION);
    this.empRingMesh.visible = false;
    this.group.add(this.empRingMesh);

    this.empGlowMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
      uniforms: {
        uActive: { value: 0 },
        uColor: { value: new THREE.Color(0.25, 2.2, 2.8) }
      },
      vertexShader: /* glsl */ `
        out vec3 vNormalV;
        void main() { vNormalV = normalize(normalMatrix * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform float uActive;
        uniform vec3 uColor;
        in vec3 vNormalV;
        out vec4 fragColor;
        void main() {
          if (uActive < 0.01) discard;
          float rim = pow(1.0 - abs(vNormalV.z), 2.8);
          fragColor = vec4(uColor * rim * uActive * 1.4, rim * uActive * 0.85);
        }
      `
    });
    this.empGlowMesh = new THREE.Mesh(new THREE.SphereGeometry(28, 24, 18), this.empGlowMat);
    this.empGlowMesh.layers.set(LAYER_VFX);
    this.empGlowMesh.visible = false;
    this.group.add(this.empGlowMesh);
  }

  public setDepthResolution(w: number, h: number, depthTex: THREE.DepthTexture): void {
    this.smokeMat.uniforms.uResolution.value.set(w, h);
    this.smokeMat.uniforms.uSceneDepth.value = depthTex;
  }

  public spawnSmokeBurst(origin: THREE.Vector3, count: number, radius = 14, bioCyan = false): void {
    for (let i = 0; i < count; i++) {
      const idx = this.smokeCursor % MAX_SMOKE;
      this.smokeCursor++;
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * radius;
      this.px[idx] = origin.x + Math.cos(a) * r;
      this.py[idx] = Math.max(2, origin.y + Math.random() * radius * 0.45);
      this.pz[idx] = origin.z + Math.sin(a) * r;
      this.vx[idx] = Math.cos(a) * (4 + Math.random() * 14);
      this.vy[idx] = 8 + Math.random() * 18;
      this.vz[idx] = Math.sin(a) * (4 + Math.random() * 14);
      const ml = 1.6 + Math.random() * 1.8;
      this.life[idx] = ml;
      this.maxLife[idx] = ml;
      this.baseScale[idx] = 0.8 + Math.random() * 1.4;
      this.heatArr[idx] = bioCyan ? -(0.7 + Math.random() * 0.3) : 0.75 + Math.random() * 0.25;
      this.progressArr[idx] = 0.01;
    }
    this.heatAttr.needsUpdate = true;
  }

  public setTelegraph(visible: boolean, x: number, z: number, radius: number, active: number, colorHex: number): void {
    this.sigilMesh.visible = visible;
    if (!visible) return;
    this.sigilMesh.position.set(x, 0.25, z);
    this.sigilMesh.scale.setScalar(radius / 39);
    this.sigilMat.uniforms.uActive.value = active;
    (this.sigilMat.uniforms.uColor.value as THREE.Color).setHex(colorHex);
  }

  public setOrbitalBeam(visible: boolean, x: number, z: number, widthScale: number, intensity: number): void {
    this.beamGroup.visible = visible;
    if (!visible) return;
    this.beamGroup.position.set(x, 0, z);
    this.beamCore.scale.set(widthScale, 1, widthScale);
    this.beamHalo.scale.set(widthScale * 1.2, 1, widthScale * 1.2);
    this.beamMat.uniforms.uIntensity.value = intensity;
  }

  public setShockwaveDome(
    visible: boolean,
    origin: THREE.Vector3,
    scale: number,
    alpha: number,
    cameraPos: THREE.Vector3,
    colorHex = 0x16e3ff
  ): void {
    this.empRingMesh.visible = visible;
    this.empGlowMesh.visible = visible;
    if (!visible) return;
    this.empRingMesh.position.copy(origin);
    this.empRingMesh.lookAt(cameraPos);
    this.empRingMesh.scale.setScalar(scale * 0.85);
    this.empDistMat.uniforms.uStrength.value = alpha * 1.25;

    this.empGlowMesh.position.copy(origin);
    this.empGlowMesh.scale.setScalar(scale * 1.35);
    this.empGlowMat.uniforms.uActive.value = alpha;
    (this.empGlowMat.uniforms.uColor.value as THREE.Color).setHex(colorHex);
  }

  public update(simDt: number, totalTime: number, cameraPos: THREE.Vector3): void {
    this.smokeMat.uniforms.uTime.value = totalTime;
    this.beamMat.uniforms.uTime.value = totalTime;
    this.sigilMat.uniforms.uTime.value = totalTime;
    this.empDistMat.uniforms.uTime.value = totalTime;

    if (simDt <= 0) return;
    let dirty = false;
    for (let i = 0; i < MAX_SMOKE; i++) {
      if (this.life[i] <= 0) {
        this.progressArr[i] = 1.0;
        continue;
      }
      this.life[i] -= simDt;
      if (this.life[i] <= 0) {
        this.progressArr[i] = 1.0;
        this.dummy.scale.set(0, 0, 0);
        this.dummy.updateMatrix();
        this.smokeMesh.setMatrixAt(i, this.dummy.matrix);
        dirty = true;
        continue;
      }
      const p = 1.0 - this.life[i] / this.maxLife[i];
      this.progressArr[i] = Math.max(0.01, p);
      this.px[i] += this.vx[i] * simDt;
      this.py[i] += this.vy[i] * simDt;
      this.pz[i] += this.vz[i] * simDt;
      this.vx[i] *= Math.exp(-0.9 * simDt);
      this.vz[i] *= Math.exp(-0.9 * simDt);
      const s = this.baseScale[i] * (0.9 + p * 2.1);
      this.dummy.position.set(this.px[i], this.py[i], this.pz[i]);
      this.dummy.lookAt(cameraPos);
      this.dummy.scale.set(s, s, 1);
      this.dummy.updateMatrix();
      this.smokeMesh.setMatrixAt(i, this.dummy.matrix);
      dirty = true;
    }
    if (dirty) {
      this.progAttr.needsUpdate = true;
      this.smokeMesh.instanceMatrix.needsUpdate = true;
    }
  }

  public dispose(): void {
    this.smokeMesh.geometry.dispose();
    this.smokeMat.dispose();
    this.beamCore.geometry.dispose();
    this.beamHalo.geometry.dispose();
    this.beamMat.dispose();
    this.sigilMesh.geometry.dispose();
    this.sigilMat.dispose();
    this.empRingMesh.geometry.dispose();
    this.empDistMat.dispose();
    this.empGlowMesh.geometry.dispose();
    this.empGlowMat.dispose();
  }
}
