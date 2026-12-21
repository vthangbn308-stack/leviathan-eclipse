import * as THREE from 'three';
import { LAYER_OPAQUE, LAYER_VFX } from '../core/Engine';
import type { ProceduralTextureBank } from '../core/ProceduralTextureBank';
import type { RaycastHitInfo } from '../config/types';
import type { DestructibleBuildings } from '../world/DestructibleBuildings';
import type { BioInfectionGrid } from '../world/BioInfectionGrid';
import type { GPGPUSwarmEngine } from '../simulation/GPGPUSwarmEngine';
import { composeSegmentMatrix, solveFABRIK, updateSpineFollow } from './FabrikIKSolver';

const SPINE_COUNT = 18;
const LEG_COUNT = 12;
const FOOTPRINT_POOL = 48;

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _mat = new THREE.Matrix4();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _scale = new THREE.Vector3();
const _hitInfo: RaycastHitInfo = {
  point: new THREE.Vector3(),
  normal: new THREE.Vector3(),
  buildingId: -1,
  hitWall: false
};

interface LegState {
  spineIdx: number;
  side: number;
  joints: THREE.Vector3[];
  lengths: number[];
  footCurrent: THREE.Vector3;
  footStart: THREE.Vector3;
  footTarget: THREE.Vector3;
  stepProgress: number;
  stepping: boolean;
  onWall: boolean;
}

export class OmegaHydraLeviathan {
  public readonly group = new THREE.Group();
  public readonly spineNodes: THREE.Vector3[] = [];
  public readonly headPos = new THREE.Vector3(-42, 42, -16);
  public readonly corePos = new THREE.Vector3(-42, 34, -24);
  public readonly forward = new THREE.Vector3(1, 0, 0.3).normalize();
  public readonly moveTarget = new THREE.Vector3(-24, 34, -8);

  public jawOpen = 0.25;
  public targetJawOpen = 0.22;
  public rageLevel = 0.35;
  public swarmClawMode = 0.0; // 0 = ambient halo, 1 = forward spectral claw surge

  private readonly chitinMat: THREE.ShaderMaterial;
  private readonly finMat: THREE.ShaderMaterial;
  private readonly coreMat: THREE.ShaderMaterial;
  private readonly throatFlareMat: THREE.ShaderMaterial;
  private readonly spineMesh: THREE.InstancedMesh;
  private readonly dorsalMesh: THREE.InstancedMesh;
  private readonly legSegMesh: THREE.InstancedMesh;
  private readonly clawTipMesh: THREE.InstancedMesh;
  private readonly coreMesh: THREE.Mesh;
  private readonly headGroup = new THREE.Group();
  private readonly upperJaw = new THREE.Group();
  private readonly lowerJaw = new THREE.Group();
  private readonly leftMandible: THREE.Mesh;
  private readonly rightMandible: THREE.Mesh;
  private readonly throatCore: THREE.Mesh;
  private readonly beamMesh: THREE.Mesh;
  private readonly beamMat: THREE.ShaderMaterial;

  // Glowing mucus footprint decals
  private readonly footprintMesh: THREE.InstancedMesh;
  private readonly footprintAge = new Float32Array(FOOTPRINT_POOL);
  private readonly footprintAlphaAttr: THREE.InstancedBufferAttribute;
  private footprintCursor = 0;

  private readonly legs: LegState[] = [];
  private readonly clawTargets: THREE.Vector3[] = [];
  private lightPosUniform: THREE.Vector3[];
  private lightColUniform: THREE.Vector3[];
  private beamIntensity = 0;
  private readonly beamDir = new THREE.Vector3(1, 0, 0);
  private roarPulse = 0;

  constructor(
    textures: ProceduralTextureBank,
    lightPosUniform: THREE.Vector3[],
    lightColUniform: THREE.Vector3[]
  ) {
    this.lightPosUniform = lightPosUniform;
    this.lightColUniform = lightColUniform;

    for (let i = 0; i < SPINE_COUNT; i++) {
      this.spineNodes.push(new THREE.Vector3(-42 - i * 4.5, 36 - Math.min(20, i * 1.1), -16));
    }
    for (let i = 0; i < 4; i++) {
      this.clawTargets.push(new THREE.Vector3());
    }

    // Translucent Chitin + Pulsing Cellular Lenia Shader
    this.chitinMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      toneMapped: false,
      uniforms: {
        uTime: { value: 0 },
        uRage: { value: 0.35 },
        uNoisePack: { value: textures.noisePackTex },
        uLutCyan: { value: textures.lutBioCyan },
        uLutViolet: { value: textures.lutVoidViolet },
        uPointLightPos: { value: this.lightPosUniform },
        uPointLightCol: { value: this.lightColUniform }
      },
      vertexShader: /* glsl */ `
        out vec3 vPosW;
        out vec3 vNormalW;
        out vec2 vUv;
        void main() {
          vUv = uv;
          #ifdef USE_INSTANCING
            vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
            vNormalW = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
          #else
            vec4 wp = modelMatrix * vec4(position, 1.0);
            vNormalW = normalize(mat3(modelMatrix) * normal);
          #endif
          vPosW = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform float uTime;
        uniform float uRage;
        uniform sampler2D uNoisePack;
        uniform sampler2D uLutCyan;
        uniform sampler2D uLutViolet;
        uniform vec3 uPointLightPos[4];
        uniform vec3 uPointLightCol[4];
        in vec3 vPosW;
        in vec3 vNormalW;
        in vec2 vUv;
        out vec4 fragColor;

        void main() {
          vec3 N = normalize(vNormalW);
          vec3 V = normalize(cameraPosition - vPosW);
          float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.4);

          vec3 nPack = texture(uNoisePack, vUv * 2.2 + vec2(0.0, uTime * 0.04)).rgb;
          float lenia = nPack.b;
          float cracks = 1.0 - smoothstep(0.05, 0.28, nPack.g);

          // Dark obsidian-indigo biomechanical chitin carapace with sharp silhouette (linear space)
          vec3 base = mix(vec3(0.003, 0.005, 0.012), vec3(0.010, 0.018, 0.036), nPack.r);
          float sun = max(dot(N, normalize(vec3(-0.3, 0.9, 0.4))), 0.0);
          vec3 col = base * (0.48 + sun * 0.85);

          // Pulsing translucent Lenia cellular veins + subsurface rim glow
          float pulse = 0.65 + 0.35 * sin(uTime * (3.5 + uRage * 4.5) - vPosW.y * 0.12 + lenia * 6.0);
          vec3 cyanV = texture(uLutCyan, vec2(clamp(0.28 + lenia * 0.45 * pulse + uRage * 0.16, 0.0, 1.0), 0.5)).rgb;
          vec3 vioV = texture(uLutViolet, vec2(clamp(0.24 + cracks * 0.48 + uRage * 0.18, 0.0, 1.0), 0.5)).rgb;
          col += cyanV * (cracks * 0.34 + fresnel * (0.38 + uRage * 0.28)) * 0.44;
          col += vioV * smoothstep(0.45, 0.9, lenia) * (0.18 + fresnel * 0.32) * 0.34;

          for (int i = 0; i < 4; i++) {
            vec3 lc = uPointLightCol[i];
            if (lc.r + lc.g + lc.b > 0.01) {
              vec3 toL = uPointLightPos[i] - vPosW;
              float d = length(toL);
              float att = 1.0 / (1.0 + d * d * 0.00045);
              col += min(lc * att * (0.2 + max(dot(N, toL / max(d, 0.01)), 0.0)) * 0.52, vec3(1.6));
            }
          }

          fragColor = vec4(min(col, vec3(1.85)), 1.0);
        }
      `
    });

    // Pulsating Bioluminescent Dorsal Fin Shader
    this.finMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
      uniforms: {
        uTime: { value: 0 },
        uRage: { value: 0.35 },
        uLutCyan: { value: textures.lutBioCyan },
        uLutViolet: { value: textures.lutVoidViolet }
      },
      vertexShader: /* glsl */ `
        out vec2 vUv;
        out float vIdx;
        void main() {
          vUv = uv;
          vIdx = float(gl_InstanceID);
          gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform float uTime;
        uniform float uRage;
        uniform sampler2D uLutCyan;
        uniform sampler2D uLutViolet;
        in vec2 vUv;
        in float vIdx;
        out vec4 fragColor;
        void main() {
          float wave = 0.5 + 0.5 * sin(uTime * (4.5 + uRage * 7.0) - vIdx * 0.65);
          float tip = smoothstep(0.0, 0.85, vUv.y);
          float spine = smoothstep(0.45, 0.0, abs(vUv.x - 0.5));
          float lum = (0.38 + wave * 0.62) * (tip * 0.8 + spine * 0.45) * (0.85 + uRage * 0.65);
          vec3 col = mix(
            texture(uLutCyan, vec2(clamp(lum * 0.78, 0.0, 1.0), 0.5)).rgb,
            texture(uLutViolet, vec2(clamp(lum * 0.82, 0.0, 1.0), 0.5)).rgb,
            wave * 0.45
          );
          fragColor = vec4(min(col * lum * 0.34, vec3(1.35)), lum * 0.58);
        }
      `
    });

    // Spine Carapace Segments
    const segGeo = new THREE.CylinderGeometry(1.0, 1.18, 1.0, 9, 1);
    this.spineMesh = new THREE.InstancedMesh(segGeo, this.chitinMat, SPINE_COUNT);
    this.spineMesh.layers.set(LAYER_OPAQUE);
    this.spineMesh.frustumCulled = false;
    this.group.add(this.spineMesh);

    // Dual Dorsal Fins per spine segment (36 fins)
    const finGeo = new THREE.ConeGeometry(1.4, 1.0, 4);
    finGeo.scale(0.32, 1.0, 1.25);
    finGeo.translate(0, 0.5, 0);
    this.dorsalMesh = new THREE.InstancedMesh(finGeo, this.finMat, SPINE_COUNT * 2);
    this.dorsalMesh.layers.set(LAYER_VFX);
    this.dorsalMesh.frustumCulled = false;
    this.group.add(this.dorsalMesh);

    // 12 Multi-Joint Climbing Legs (3 segments each = 36 instanced limb segments + 12 claws)
    const limbGeo = new THREE.CylinderGeometry(0.68, 0.95, 1.0, 7);
    this.legSegMesh = new THREE.InstancedMesh(limbGeo, this.chitinMat, LEG_COUNT * 3);
    this.legSegMesh.layers.set(LAYER_OPAQUE);
    this.legSegMesh.frustumCulled = false;
    this.group.add(this.legSegMesh);

    const clawGeo = new THREE.ConeGeometry(1.25, 5.2, 5);
    clawGeo.rotateX(Math.PI);
    this.clawTipMesh = new THREE.InstancedMesh(clawGeo, this.chitinMat, LEG_COUNT);
    this.clawTipMesh.layers.set(LAYER_OPAQUE);
    this.clawTipMesh.frustumCulled = false;
    this.group.add(this.clawTipMesh);

    // Initialize 12 FABRIK legs
    for (let i = 0; i < LEG_COUNT; i++) {
      const pairIdx = Math.floor(i / 2);
      const side = i % 2 === 0 ? 1 : -1;
      const spineIdx = 2 + pairIdx;
      const sx = this.spineNodes[spineIdx].x;
      const sz = this.spineNodes[spineIdx].z + side * 22;
      const foot = new THREE.Vector3(sx, 0.5, sz);
      this.legs.push({
        spineIdx,
        side,
        joints: [
          this.spineNodes[spineIdx].clone(),
          new THREE.Vector3(sx, 24, sz * 0.8),
          new THREE.Vector3(sx, 12, sz * 0.95),
          foot.clone()
        ],
        lengths: [18, 17, 15],
        footCurrent: foot.clone(),
        footStart: foot.clone(),
        footTarget: foot.clone(),
        stepProgress: (i % 4) * 0.25,
        stepping: false,
        onWall: false
      });
    }

    // Bounded-Step Object-Space Raymarched Volumetric Bio-Core inside ribcage
    this.coreMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.BackSide,
      toneMapped: false,
      uniforms: {
        uTime: { value: 0 },
        uRage: { value: 0.35 },
        uMaxSteps: { value: 16 },
        uLutCyan: { value: textures.lutBioCyan },
        uLutViolet: { value: textures.lutVoidViolet }
      },
      vertexShader: /* glsl */ `
        out vec3 vLocalPos;
        out vec3 vLocalCam;
        void main() {
          vLocalPos = position;
          vec4 invCam = inverse(modelMatrix) * vec4(cameraPosition, 1.0);
          vLocalCam = invCam.xyz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform float uTime;
        uniform float uRage;
        uniform int uMaxSteps;
        uniform sampler2D uLutCyan;
        uniform sampler2D uLutViolet;
        in vec3 vLocalPos;
        in vec3 vLocalCam;
        out vec4 fragColor;

        const int HARD_MAX_STEPS = 32;

        float bioField(vec3 p, float t) {
          float r = length(p);
          float pulse = sin(r * 1.15 - t * (4.2 + uRage * 4.0));
          float swirl = sin(p.x * 0.65 + cos(p.y * 0.72 + t)) * cos(p.z * 0.68 - sin(p.x * 0.52 - t * 1.3));
          float density = exp(-r * 0.24) * (0.55 + 0.45 * pulse + 0.45 * abs(swirl));
          return density;
        }

        void main() {
          vec3 ro = vLocalCam;
          vec3 rd = normalize(vLocalPos - vLocalCam);
          float radius = 9.5;
          float b = dot(ro, rd);
          float c = dot(ro, ro) - radius * radius;
          float disc = b * b - c;
          if (disc < 0.0) discard;
          float s = sqrt(disc);
          float tNear = max(0.0, -b - s);
          float tFar = -b + s;
          if (tFar <= tNear) discard;

          float stepsF = float(max(4, min(HARD_MAX_STEPS, uMaxSteps)));
          float dt = (tFar - tNear) / stepsF;
          float accum = 0.0;
          vec3 col = vec3(0.0);

          for (int i = 0; i < HARD_MAX_STEPS; i++) {
            if (i >= uMaxSteps) break;
            float t = tNear + (float(i) + 0.5) * dt;
            vec3 p = ro + rd * t;
            float d = bioField(p, uTime);
            float e = d * dt * 0.16;
            vec3 sampleCol = mix(
              texture(uLutCyan, vec2(clamp(d * 0.75 + uRage * 0.2, 0.0, 1.0), 0.5)).rgb,
              texture(uLutViolet, vec2(clamp(d * 0.85, 0.0, 1.0), 0.5)).rgb,
              smoothstep(2.0, 8.5, length(p))
            );
            col += sampleCol * e * (1.0 - accum);
            accum += e * 0.55;
            if (accum > 0.96) break;
          }

          fragColor = vec4(min(col * (0.58 + uRage * 0.32), vec3(1.55)), clamp(accum * 0.95, 0.0, 0.85));
        }
      `
    });
    this.coreMesh = new THREE.Mesh(new THREE.SphereGeometry(9.5, 24, 18), this.coreMat);
    this.coreMesh.layers.set(LAYER_VFX);
    this.group.add(this.coreMesh);

    // Articulated Head + Snapping Roar Jaw + Predator Mandibles + Throat Core Flare
    const skull = new THREE.Mesh(new THREE.ConeGeometry(6.8, 16.5, 7), this.chitinMat);
    skull.rotation.x = Math.PI / 2;
    skull.position.set(0, 1.6, 5.5);
    skull.scale.set(1.1, 1.0, 0.78);
    skull.layers.set(LAYER_OPAQUE);
    this.upperJaw.add(skull);

    // 4 Swept Biomechanical Horns
    for (let h = 0; h < 4; h++) {
      const side = h % 2 === 0 ? 1 : -1;
      const tier = Math.floor(h / 2);
      const horn = new THREE.Mesh(new THREE.ConeGeometry(1.1, 11.5 - tier * 2.5, 5), this.chitinMat);
      horn.position.set(side * (3.6 + tier * 1.5), 4.6 - tier * 1.6, -0.5 - tier * 2.2);
      horn.rotation.set(-0.95, 0, side * -0.45);
      horn.layers.set(LAYER_OPAQUE);
      this.upperJaw.add(horn);
    }

    // Glowing Hydra Eyes (4 pairs on upper skull)
    const eyeMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.16, 1.45, 1.85), toneMapped: false });
    for (let e = 0; e < 2; e++) {
      for (const s of [-1, 1]) {
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.68 - e * 0.14, 8, 6), eyeMat);
        eye.position.set(s * (3.4 - e * 0.7), 2.5 - e * 0.6, 5.2 + e * 2.8);
        eye.layers.set(LAYER_VFX);
        this.upperJaw.add(eye);
      }
    }

    const lowerMesh = new THREE.Mesh(new THREE.ConeGeometry(5.6, 13.5, 6), this.chitinMat);
    lowerMesh.rotation.x = Math.PI / 2;
    lowerMesh.scale.set(1.05, 1.0, 0.58);
    lowerMesh.position.set(0, -1.8, 4.8);
    lowerMesh.layers.set(LAYER_OPAQUE);
    this.lowerJaw.add(lowerMesh);

    const mandibleGeo = new THREE.ConeGeometry(1.4, 11.5, 5);
    mandibleGeo.rotateX(Math.PI / 2);
    this.leftMandible = new THREE.Mesh(mandibleGeo, this.chitinMat);
    this.leftMandible.position.set(-4.8, -0.4, 8.8);
    this.leftMandible.layers.set(LAYER_OPAQUE);
    this.rightMandible = new THREE.Mesh(mandibleGeo, this.chitinMat);
    this.rightMandible.position.set(4.8, -0.4, 8.8);
    this.rightMandible.layers.set(LAYER_OPAQUE);
    this.headGroup.add(this.leftMandible, this.rightMandible);

    // Inner Roar Throat Core Flare
    this.throatFlareMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
      uniforms: {
        uFlare: { value: 0.2 },
        uTime: { value: 0 },
        uLutCyan: { value: textures.lutBioCyan }
      },
      vertexShader: /* glsl */ `
        out vec3 vNormalV;
        void main() {
          vNormalV = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform float uFlare;
        uniform float uTime;
        uniform sampler2D uLutCyan;
        in vec3 vNormalV;
        out vec4 fragColor;
        void main() {
          float center = pow(abs(vNormalV.z), 1.4);
          float pulse = 0.8 + 0.2 * sin(uTime * 22.0);
          vec3 col = texture(uLutCyan, vec2(clamp(0.42 + uFlare * 0.45, 0.0, 1.0), 0.5)).rgb * center * uFlare * 0.82 * pulse;
          fragColor = vec4(min(col, vec3(1.85)), clamp(center * uFlare * 0.82, 0.0, 0.88));
        }
      `
    });
    this.throatCore = new THREE.Mesh(new THREE.SphereGeometry(4.2, 16, 12), this.throatFlareMat);
    this.throatCore.position.set(0, 0.2, 3.6);
    this.throatCore.layers.set(LAYER_VFX);
    this.headGroup.add(this.upperJaw, this.lowerJaw, this.throatCore);
    this.group.add(this.headGroup);

    // Bio-Beam Attack Cylinder (active during Beam Struggle / Ultimate Clash)
    const beamGeo = new THREE.CylinderGeometry(2.6, 5.2, 1.0, 16, 1, true);
    beamGeo.translate(0, 0.5, 0);
    beamGeo.rotateX(Math.PI / 2);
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
        uLutCyan: { value: textures.lutBioCyan }
      },
      vertexShader: /* glsl */ `
        out vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform float uTime;
        uniform float uIntensity;
        uniform sampler2D uNoisePack;
        uniform sampler2D uLutCyan;
        in vec2 vUv;
        out vec4 fragColor;
        void main() {
          if (uIntensity < 0.02) discard;
          float n = texture(uNoisePack, vec2(vUv.x * 3.0, vUv.y * 1.6 - uTime * 3.2)).g;
          float core = 0.55 + 0.45 * sin(vUv.y * 30.0 - uTime * 28.0);
          float energy = clamp((1.0 - n * 0.55) * core * uIntensity, 0.0, 1.0);
          vec3 col = texture(uLutCyan, vec2(energy, 0.5)).rgb * (0.62 + uIntensity * 0.42);
          float endFade = smoothstep(0.0, 0.06, vUv.y) * smoothstep(1.0, 0.88, vUv.y);
          fragColor = vec4(min(col, vec3(2.0)), endFade * uIntensity * 0.86);
        }
      `
    });
    this.beamMesh = new THREE.Mesh(beamGeo, this.beamMat);
    this.beamMesh.layers.set(LAYER_VFX);
    this.beamMesh.visible = false;
    this.group.add(this.beamMesh);

    // Glowing Bioluminescent Mucus Footprint Decal Pool
    const fpGeo = new THREE.PlaneGeometry(9.5, 9.5);
    fpGeo.rotateX(-Math.PI / 2);
    const fpAlphaArr = new Float32Array(FOOTPRINT_POOL);
    this.footprintAlphaAttr = new THREE.InstancedBufferAttribute(fpAlphaArr, 1);
    this.footprintAlphaAttr.setUsage(THREE.DynamicDrawUsage);
    fpGeo.setAttribute('aAlpha', this.footprintAlphaAttr);

    const fpMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
      uniforms: {
        uTime: { value: 0 },
        uNoisePack: { value: textures.noisePackTex },
        uLutCyan: { value: textures.lutBioCyan }
      },
      vertexShader: /* glsl */ `
        in float aAlpha;
        out vec2 vUv;
        out float vAlpha;
        void main() {
          vUv = uv;
          vAlpha = aAlpha;
          gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform float uTime;
        uniform sampler2D uNoisePack;
        uniform sampler2D uLutCyan;
        in vec2 vUv;
        in float vAlpha;
        out vec4 fragColor;
        void main() {
          if (vAlpha < 0.02) discard;
          vec2 p = vUv - 0.5;
          float d = length(p);
          float vein = texture(uNoisePack, vUv * 2.0).b;
          // 3-claw kaiju mucus print silhouette
          float clawA = smoothstep(0.18, 0.06, length(p - vec2(0.0, 0.16)));
          float clawB = smoothstep(0.15, 0.05, length(p - vec2(-0.18, -0.02)));
          float clawC = smoothstep(0.15, 0.05, length(p - vec2(0.18, -0.02)));
          float palm = smoothstep(0.28, 0.14, d);
          float mask = clamp((clawA + clawB + clawC + palm * 0.55) * (0.55 + vein * 0.65), 0.0, 1.0);
          if (mask < 0.05) discard;
          float pulse = 0.75 + 0.25 * sin(uTime * 5.0 + d * 10.0);
          vec3 col = texture(uLutCyan, vec2(clamp(mask * 0.85, 0.0, 1.0), 0.5)).rgb * pulse * vAlpha;
          fragColor = vec4(col, mask * vAlpha * 0.85);
        }
      `
    });
    this.footprintMesh = new THREE.InstancedMesh(fpGeo, fpMat, FOOTPRINT_POOL);
    this.footprintMesh.layers.set(LAYER_VFX);
    this.footprintMesh.frustumCulled = false;
    _mat.makeScale(0, 0, 0);
    for (let i = 0; i < FOOTPRINT_POOL; i++) {
      this.footprintMesh.setMatrixAt(i, _mat);
    }
    this.footprintMesh.instanceMatrix.needsUpdate = true;
    this.group.add(this.footprintMesh);
  }

  public setRaymarchSteps(steps: number): void {
    this.coreMat.uniforms.uMaxSteps.value = steps;
  }

  public triggerRoar(intensity = 1.0): void {
    this.targetJawOpen = 1.0;
    this.roarPulse = Math.max(this.roarPulse, intensity);
  }

  public setBioBeam(active: boolean, targetPos: THREE.Vector3, intensity = 1.0): void {
    if (!active || intensity <= 0.02) {
      this.beamIntensity = 0;
      this.beamMat.uniforms.uIntensity.value = 0;
      this.beamMesh.visible = false;
      return;
    }
    this.beamIntensity = intensity;
    this.beamMesh.visible = true;
    _v1.copy(this.headPos).addScaledVector(this.forward, 6.5);
    this.beamDir.subVectors(targetPos, _v1);
    const len = Math.max(10, this.beamDir.length());
    this.beamDir.multiplyScalar(1 / len);
    this.beamMesh.position.copy(_v1);
    this.beamMesh.lookAt(targetPos);
    this.beamMesh.scale.set(1.0 + intensity * 0.35, 1.0 + intensity * 0.35, len);
  }

  private dropFootprint(pos: THREE.Vector3, bioGrid: BioInfectionGrid): void {
    const idx = this.footprintCursor % FOOTPRINT_POOL;
    this.footprintCursor++;
    _v1.set(pos.x, 0.12, pos.z);
    _euler.set(0, Math.atan2(this.forward.x, this.forward.z), 0);
    _quat.setFromEuler(_euler);
    _scale.set(1, 1, 1);
    _mat.compose(_v1, _quat, _scale);
    this.footprintMesh.setMatrixAt(idx, _mat);
    this.footprintMesh.instanceMatrix.needsUpdate = true;
    this.footprintAge[idx] = 1.0;
    (this.footprintAlphaAttr.array as Float32Array)[idx] = 1.0;
    this.footprintAlphaAttr.needsUpdate = true;
    bioGrid.stampWorld(pos.x, pos.z, 14, 0.72);
  }

  public update(
    simDt: number,
    totalTime: number,
    buildings: DestructibleBuildings,
    bioGrid: BioInfectionGrid,
    swarm: GPGPUSwarmEngine,
    titanPos: THREE.Vector3
  ): void {
    this.chitinMat.uniforms.uTime.value = totalTime;
    this.chitinMat.uniforms.uRage.value = this.rageLevel;
    this.finMat.uniforms.uTime.value = totalTime;
    this.finMat.uniforms.uRage.value = this.rageLevel;
    this.coreMat.uniforms.uTime.value = totalTime;
    this.coreMat.uniforms.uRage.value = this.rageLevel;
    this.throatFlareMat.uniforms.uTime.value = totalTime;
    this.beamMat.uniforms.uTime.value = totalTime;
    this.beamMat.uniforms.uIntensity.value = this.beamIntensity;
    (this.footprintMesh.material as THREE.ShaderMaterial).uniforms.uTime.value = totalTime;

    if (simDt <= 0) return;

    // 1. Steer lead spine head toward moveTarget while facing Titan during combat
    _v1.subVectors(this.moveTarget, this.headPos);
    const dist = _v1.length();
    if (dist > 1.5) {
      const spd = Math.min(28, dist * 1.15);
      _v1.multiplyScalar(1 / dist);
      this.headPos.addScaledVector(_v1, spd * simDt);
    }
    this.headPos.y = Math.max(24, this.headPos.y + Math.sin(totalTime * 1.9) * 3.5 * simDt);

    // Orient forward smoothly toward Titan
    _v2.subVectors(titanPos, this.headPos);
    _v2.y = Math.max(-18, Math.min(18, _v2.y));
    if (_v2.lengthSq() > 1) {
      _v2.normalize();
      this.forward.lerp(_v2, Math.min(1, simDt * 3.4)).normalize();
    }
    _right.crossVectors(_up, this.forward).normalize();

    this.spineNodes[0].copy(this.headPos);
    updateSpineFollow(this.spineNodes, 5.2, 6.5, 2.8, totalTime, _right);

    // Ribcage core positioned at segment 3
    this.corePos.copy(this.spineNodes[3]);
    this.coreMesh.position.copy(this.corePos);
    this.coreMesh.rotation.y = totalTime * 0.4;

    // 2. Jaw & Mandible articulation + Roar Throat Flare
    this.roarPulse = Math.max(0, this.roarPulse - simDt * 0.85);
    const desiredJaw = Math.max(this.targetJawOpen, this.roarPulse);
    this.jawOpen += (desiredJaw - this.jawOpen) * Math.min(1, simDt * 8.0);
    this.targetJawOpen = Math.max(0.14, this.targetJawOpen - simDt * 0.6);

    this.headGroup.position.copy(this.headPos);
    _v3.copy(this.headPos).add(this.forward);
    this.headGroup.lookAt(_v3);

    this.upperJaw.rotation.x = -this.jawOpen * 0.34;
    this.lowerJaw.rotation.x = this.jawOpen * 0.68;
    this.leftMandible.rotation.y = -this.jawOpen * 0.65;
    this.rightMandible.rotation.y = this.jawOpen * 0.65;
    this.throatFlareMat.uniforms.uFlare.value = 0.25 + this.jawOpen * 1.1 + this.beamIntensity * 0.9;
    this.throatCore.scale.setScalar(0.85 + this.jawOpen * 0.55 + this.beamIntensity * 0.35);

    // 3. Render Spine & Dorsal Fins
    for (let i = 0; i < SPINE_COUNT; i++) {
      const a = this.spineNodes[i];
      const b = i < SPINE_COUNT - 1 ? this.spineNodes[i + 1] : _v3.copy(a).addScaledVector(this.forward, -5.0);
      const taper = 1.0 - (i / SPINE_COUNT) * 0.68;
      const rad = 5.6 * taper;
      composeSegmentMatrix(_mat, a, b, rad, rad * 1.18);
      this.spineMesh.setMatrixAt(i, _mat);

      // Dual angled bioluminescent dorsal fins
      for (let side = 0; side < 2; side++) {
        const sSign = side === 0 ? 1 : -1;
        _v1.copy(a);
        _v1.y += rad * 0.65;
        _v1.addScaledVector(_right, sSign * rad * 0.42);
        const finH = (12.5 * taper + 2.5) * (0.85 + this.rageLevel * 0.45);
        _euler.set(-0.35, Math.atan2(this.forward.x, this.forward.z), sSign * -0.34);
        _quat.setFromEuler(_euler);
        _scale.set(1.0 + taper * 0.4, finH, 1.4);
        _mat.compose(_v1, _quat, _scale);
        this.dorsalMesh.setMatrixAt(i * 2 + side, _mat);
      }
    }
    this.spineMesh.instanceMatrix.needsUpdate = true;
    this.dorsalMesh.instanceMatrix.needsUpdate = true;

    // 4. Solve 12 Wall-Climbing FABRIK Legs + Footprints
    for (let i = 0; i < LEG_COUNT; i++) {
      const leg = this.legs[i];
      const root = this.spineNodes[leg.spineIdx];
      const spread = 24 + (leg.spineIdx % 3) * 4;
      _v1.copy(root).addScaledVector(_right, leg.side * spread).addScaledVector(this.forward, 8.0);

      // Check skyscraper wall-clamp opportunity!
      let wallClamped = false;
      if (buildings.findNearestWallClamp(_v1.x, root.y * 0.85, _v1.z, 26, _hitInfo)) {
        _v2.copy(_hitInfo.point);
        wallClamped = true;
      } else {
        _v2.set(_v1.x, 0.4, _v1.z);
      }

      const dErr = leg.footCurrent.distanceTo(_v2);
      if (!leg.stepping && dErr > 17.5) {
        leg.stepping = true;
        leg.stepProgress = 0;
        leg.footStart.copy(leg.footCurrent);
        leg.footTarget.copy(_v2);
        leg.onWall = wallClamped;
      }

      if (leg.stepping) {
        leg.stepProgress += simDt * 3.8;
        const t = Math.min(1, leg.stepProgress);
        leg.footCurrent.lerpVectors(leg.footStart, leg.footTarget, t);
        if (!leg.onWall) {
          leg.footCurrent.y += Math.sin(t * Math.PI) * 9.5;
        }
        if (t >= 1) {
          leg.stepping = false;
          if (!leg.onWall && i % 2 === 0) {
            this.dropFootprint(leg.footCurrent, bioGrid);
          }
        }
      }

      // Pole bends outward & upward like predatory arachnid/hydra legs
      _v3.copy(root).addScaledVector(_right, leg.side * 19.0);
      _v3.y += 18.0;
      solveFABRIK(leg.joints, leg.lengths, root, leg.footCurrent, _v3, 5);

      for (let s = 0; s < 3; s++) {
        const thick = (1.65 - s * 0.36);
        composeSegmentMatrix(_mat, leg.joints[s], leg.joints[s + 1], thick, thick);
        this.legSegMesh.setMatrixAt(i * 3 + s, _mat);
      }

      // Claw tip aligned to foot
      _fwd.subVectors(leg.joints[3], leg.joints[2]).normalize();
      _quat.setFromUnitVectors(_up, _fwd.negate());
      _scale.set(1.1, 1.1, 1.1);
      _mat.compose(leg.joints[3], _quat, _scale);
      this.clawTipMesh.setMatrixAt(i, _mat);
    }
    this.legSegMesh.instanceMatrix.needsUpdate = true;
    this.clawTipMesh.instanceMatrix.needsUpdate = true;

    // 5. Fade glowing footprints
    let fpDirty = false;
    const fpArr = this.footprintAlphaAttr.array as Float32Array;
    for (let i = 0; i < FOOTPRINT_POOL; i++) {
      if (this.footprintAge[i] > 0) {
        this.footprintAge[i] = Math.max(0, this.footprintAge[i] - simDt * 0.085);
        fpArr[i] = this.footprintAge[i];
        fpDirty = true;
      }
    }
    if (fpDirty) this.footprintAlphaAttr.needsUpdate = true;

    // 6. Drive GPGPU Swarm-Claw / Spectral Whip Attractors
    swarm.setRespawnCenter(this.corePos);
    for (let c = 0; c < 4; c++) {
      const ang = totalTime * (1.2 + c * 0.35) + c * 1.57;
      if (this.swarmClawMode > 0.25) {
        // Coalesce into surging spectral claw/whip reaching toward Aegis-Zero!
        const reach = 0.35 + c * 0.22;
        this.clawTargets[c].lerpVectors(this.corePos, titanPos, reach);
        this.clawTargets[c].x += Math.cos(ang * 1.7) * (12 * (1 - reach * 0.5));
        this.clawTargets[c].y += Math.sin(ang * 2.1) * 14 + 6;
        this.clawTargets[c].z += Math.sin(ang * 1.7) * (12 * (1 - reach * 0.5));
        swarm.setAttractor(c, this.clawTargets[c], 14, 2.2 * this.swarmClawMode + 0.5, 1);
      } else {
        this.clawTargets[c].set(
          this.corePos.x + Math.cos(ang) * 32,
          this.corePos.y + Math.sin(ang * 1.5) * 16 + 8,
          this.corePos.z + Math.sin(ang) * 32
        );
        swarm.setAttractor(c, this.clawTargets[c], 20, 0.85, 0);
      }
    }
    this.swarmClawMode = Math.max(0, this.swarmClawMode - simDt * 0.32);
  }

  public reset(): void {
    this.headPos.set(-42, 42, -16);
    this.moveTarget.set(-24, 34, -8);
    this.jawOpen = 0.2;
    this.rageLevel = 0.35;
    this.beamIntensity = 0;
    this.beamMesh.visible = false;
    this.footprintAge.fill(0);
    (this.footprintAlphaAttr.array as Float32Array).fill(0);
    this.footprintAlphaAttr.needsUpdate = true;
  }

  public dispose(): void {
    this.spineMesh.geometry.dispose();
    this.dorsalMesh.geometry.dispose();
    this.legSegMesh.geometry.dispose();
    this.clawTipMesh.geometry.dispose();
    this.coreMesh.geometry.dispose();
    this.beamMesh.geometry.dispose();
    this.footprintMesh.geometry.dispose();
    this.chitinMat.dispose();
    this.finMat.dispose();
    this.coreMat.dispose();
    this.throatFlareMat.dispose();
    this.beamMat.dispose();
    (this.footprintMesh.material as THREE.Material).dispose();
  }
}
