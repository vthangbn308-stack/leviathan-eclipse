import * as THREE from 'three';
import { LAYER_OPAQUE, LAYER_VFX } from '../core/Engine';
import type { ProceduralTextureBank } from '../core/ProceduralTextureBank';
import { composeSegmentMatrix, solveFABRIK } from './FabrikIKSolver';

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _mat = new THREE.Matrix4();

const STEAM_COUNT = 28;
const TRAIL_COUNT = 24;

interface BipedalLeg {
  side: number;
  joints: THREE.Vector3[];
  lengths: number[];
  footCurrent: THREE.Vector3;
  footStart: THREE.Vector3;
  footTarget: THREE.Vector3;
  stepping: boolean;
  progress: number;
}

export class AegisZeroTitan {
  public readonly group = new THREE.Group();
  public readonly position = new THREE.Vector3(44, 0, 18);
  public readonly moveTarget = new THREE.Vector3(34, 0, 12);
  public readonly forward = new THREE.Vector3(-1, 0, -0.3).normalize();
  public readonly chestPos = new THREE.Vector3(44, 54, 18);

  public dashActive = 0;
  public swordSwing = 0; // 0 idle -> 1 peak slash
  public shieldIntensity = 0;
  public overdrive = 0.35;
  public onFootstep: ((pos: THREE.Vector3) => void) | null = null;

  private readonly armorMat: THREE.ShaderMaterial;
  private readonly reactorMat: THREE.ShaderMaterial;
  private readonly bladeMat: THREE.ShaderMaterial;
  private readonly shieldMat: THREE.ShaderMaterial;
  private readonly steamMat: THREE.ShaderMaterial;
  private readonly trailMat: THREE.ShaderMaterial;
  private readonly railBoltMat: THREE.MeshBasicMaterial;

  private readonly torsoGroup = new THREE.Group();
  private readonly reactorRingA: THREE.Mesh;
  private readonly reactorRingB: THREE.Mesh;
  private readonly rightArmGroup = new THREE.Group();
  private readonly leftArmGroup = new THREE.Group();
  private readonly shieldMesh: THREE.Mesh;
  private readonly thrusterConeL: THREE.Mesh;
  private readonly thrusterConeR: THREE.Mesh;
  private readonly legSegMesh: THREE.InstancedMesh;
  private readonly steamMesh: THREE.InstancedMesh;
  private readonly trailMesh: THREE.InstancedMesh;
  private readonly railBoltMesh: THREE.InstancedMesh;

  private readonly legs: BipedalLeg[] = [];
  private readonly steamPos: THREE.Vector3[] = [];
  private readonly steamAge = new Float32Array(STEAM_COUNT);
  private readonly steamScale = new Float32Array(STEAM_COUNT);
  private steamCursor = 0;
  private steamTimer = 0;

  private readonly trailPos: THREE.Vector3[] = [];
  private readonly trailAge = new Float32Array(TRAIL_COUNT);
  private trailCursor = 0;
  private trailTimer = 0;

  private readonly boltPos: THREE.Vector3[] = [];
  private readonly boltVel: THREE.Vector3[] = [];
  private readonly boltLife = new Float32Array(8);
  private boltCursor = 0;

  private readonly shieldHitWorld = new THREE.Vector3(38, 52, 16);
  private shieldHitAge = 9.0;
  private readonly lightPosUniform: THREE.Vector3[];
  private readonly lightColUniform: THREE.Vector3[];
  private readonly depthTex: THREE.DepthTexture;
  private readonly dummyObj = new THREE.Object3D();

  constructor(
    textures: ProceduralTextureBank,
    depthTex: THREE.DepthTexture,
    lightPosUniform: THREE.Vector3[],
    lightColUniform: THREE.Vector3[],
    cameraNear: number,
    cameraFar: number
  ) {
    this.depthTex = depthTex;
    this.lightPosUniform = lightPosUniform;
    this.lightColUniform = lightColUniform;

    // 1. Cybernetic Gunmetal Armor Shader (dark moody albedo + cyan seam conduits + HDR lights)
    this.armorMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      toneMapped: false,
      uniforms: {
        uTime: { value: 0 },
        uOverdrive: { value: 0.35 },
        uNoisePack: { value: textures.noisePackTex },
        uLutCyan: { value: textures.lutBioCyan },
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
        uniform float uOverdrive;
        uniform sampler2D uNoisePack;
        uniform sampler2D uLutCyan;
        uniform vec3 uPointLightPos[4];
        uniform vec3 uPointLightCol[4];
        in vec3 vPosW;
        in vec3 vNormalW;
        in vec2 vUv;
        out vec4 fragColor;

        void main() {
          vec3 N = normalize(vNormalW);
          vec3 V = normalize(cameraPosition - vPosW);
          float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.0);
          float sun = max(dot(N, normalize(vec3(0.45, 0.85, 0.35))), 0.0);

          vec3 nPack = texture(uNoisePack, vUv * 3.0).rgb;
          vec3 steel = mix(vec3(0.008, 0.011, 0.022), vec3(0.022, 0.034, 0.058), nPack.r * 0.65);
          vec3 col = steel * (0.55 + sun * 0.85) + vec3(0.04, 0.12, 0.22) * fresnel * 0.55;

          // Machined panel seams & glowing cyan power conduits
          float seam = smoothstep(0.06, 0.015, abs(fract(vUv.x * 4.0) - 0.5)) + smoothstep(0.06, 0.015, abs(fract(vUv.y * 4.0) - 0.5));
          float conduit = smoothstep(0.14, 0.02, abs(vUv.x - 0.5)) * (0.55 + 0.45 * sin(uTime * 4.0 + vPosW.y * 0.12));
          col *= mix(1.0, 0.62, clamp(seam * 0.5, 0.0, 1.0));
          col += texture(uLutCyan, vec2(clamp(0.42 + uOverdrive * 0.45, 0.0, 1.0), 0.5)).rgb * conduit * (0.28 + uOverdrive * 0.45);

          // Metallic specular glint
          vec3 H = normalize(normalize(vec3(-0.35, 0.7, 0.6)) + V);
          col += vec3(0.28, 0.48, 0.72) * pow(max(dot(N, H), 0.0), 28.0) * 0.35;

          for (int i = 0; i < 4; i++) {
            vec3 lc = uPointLightCol[i];
            if (lc.r + lc.g + lc.b > 0.01) {
              vec3 toL = uPointLightPos[i] - vPosW;
              float d = length(toL);
              float att = 1.0 / (1.0 + d * d * 0.00042);
              col += min(lc * att * (0.2 + max(dot(N, toL / max(d, 0.01)), 0.0)) * 0.58, vec3(1.6));
            }
          }

          fragColor = vec4(min(col, vec3(3.4)), 1.0);
        }
      `
    });

    // 2. Build 85m Articulated Titan Upper Body (Pelvis, Chest, Pauldrons, Head, Backpack, Railguns)
    const pelvis = new THREE.Mesh(new THREE.BoxGeometry(16, 10, 12), this.armorMat);
    pelvis.position.set(0, 38, 0);
    pelvis.layers.set(LAYER_OPAQUE);
    this.torsoGroup.add(pelvis);

    const chest = new THREE.Mesh(new THREE.BoxGeometry(24, 24, 16), this.armorMat);
    chest.position.set(0, 54, 1.5);
    chest.layers.set(LAYER_OPAQUE);
    this.torsoGroup.add(chest);

    const waist = new THREE.Mesh(new THREE.CylinderGeometry(7.2, 8.2, 10, 8), this.armorMat);
    waist.position.set(0, 42, 0);
    waist.layers.set(LAYER_OPAQUE);
    this.torsoGroup.add(waist);

    // Wide Heroic Shoulder Pauldrons
    for (const s of [-1, 1]) {
      const pauldron = new THREE.Mesh(new THREE.BoxGeometry(14, 13, 15), this.armorMat);
      pauldron.position.set(s * 17.5, 62, 0.5);
      pauldron.rotation.z = s * -0.22;
      pauldron.layers.set(LAYER_OPAQUE);
      this.torsoGroup.add(pauldron);

      // Shoulder Railgun Cannon
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.6, 26, 8), this.armorMat);
      barrel.rotation.x = Math.PI / 2;
      barrel.position.set(s * 16.5, 70.5, 9.5);
      barrel.layers.set(LAYER_OPAQUE);
      this.torsoGroup.add(barrel);

      // Thermal Steam Vent Stack
      const vent = new THREE.Mesh(new THREE.BoxGeometry(3.8, 7.5, 4.4), this.armorMat);
      vent.position.set(s * 19.5, 69.5, -5.5);
      vent.rotation.z = s * -0.28;
      vent.layers.set(LAYER_OPAQUE);
      this.torsoGroup.add(vent);
    }

    // Head + Glowing Visor Crest (reaches ~82–85m height!)
    const head = new THREE.Mesh(new THREE.BoxGeometry(8.5, 9.2, 9.5), this.armorMat);
    head.position.set(0, 72.5, 3.0);
    head.layers.set(LAYER_OPAQUE);
    this.torsoGroup.add(head);

    const visor = new THREE.Mesh(
      new THREE.BoxGeometry(7.2, 2.0, 2.2),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0.25, 2.6, 3.2), toneMapped: false })
    );
    visor.position.set(0, 72.8, 7.6);
    visor.layers.set(LAYER_VFX);
    this.torsoGroup.add(visor);

    const crest = new THREE.Mesh(new THREE.ConeGeometry(1.6, 13, 4), this.armorMat);
    crest.position.set(0, 81.0, 1.0);
    crest.rotation.x = -0.35;
    crest.layers.set(LAYER_OPAQUE);
    this.torsoGroup.add(crest);

    // Rotating Chest Fusion Reactor
    this.reactorMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
      uniforms: {
        uTime: { value: 0 },
        uOverdrive: { value: 0.35 },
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
        uniform float uOverdrive;
        uniform sampler2D uLutCyan;
        uniform sampler2D uLutCrimson;
        in vec2 vUv;
        out vec4 fragColor;
        void main() {
          float pulse = 0.72 + 0.28 * sin(uTime * 8.0);
          vec3 col = mix(
            texture(uLutCyan, vec2(clamp(0.55 + uOverdrive * 0.4, 0.0, 1.0), 0.5)).rgb,
            texture(uLutCrimson, vec2(clamp(0.55 + uOverdrive * 0.35, 0.0, 1.0), 0.5)).rgb,
            smoothstep(0.65, 1.0, uOverdrive) * 0.6
          );
          fragColor = vec4(min(col * pulse * 0.72, vec3(1.8)), 0.9);
        }
      `
    });
    this.reactorRingA = new THREE.Mesh(new THREE.TorusGeometry(4.8, 0.75, 8, 18), this.reactorMat);
    this.reactorRingA.position.set(0, 56, 9.8);
    this.reactorRingA.layers.set(LAYER_VFX);
    this.reactorRingB = new THREE.Mesh(new THREE.TorusGeometry(2.6, 0.65, 8, 16), this.reactorMat);
    this.reactorRingB.position.set(0, 56, 10.1);
    this.reactorRingB.layers.set(LAYER_VFX);
    const reactorCore = new THREE.Mesh(new THREE.SphereGeometry(2.1, 12, 10), this.reactorMat);
    reactorCore.position.set(0, 56, 9.5);
    reactorCore.layers.set(LAYER_VFX);
    this.torsoGroup.add(this.reactorRingA, this.reactorRingB, reactorCore);

    // Dorsal Thruster Backpack + Cyan Jet Cones
    const thrusterMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.06, 0.72, 1.05),
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false
    });
    const pack = new THREE.Mesh(new THREE.BoxGeometry(16, 18, 8.5), this.armorMat);
    pack.position.set(0, 57, -10.5);
    pack.layers.set(LAYER_OPAQUE);
    this.torsoGroup.add(pack);
    this.thrusterConeL = new THREE.Mesh(new THREE.ConeGeometry(2.8, 18, 10), thrusterMat);
    this.thrusterConeL.rotation.x = -Math.PI * 0.68;
    this.thrusterConeL.position.set(-5.2, 48, -19.5);
    this.thrusterConeL.layers.set(LAYER_VFX);
    this.thrusterConeR = new THREE.Mesh(new THREE.ConeGeometry(2.8, 18, 10), thrusterMat);
    this.thrusterConeR.rotation.x = -Math.PI * 0.68;
    this.thrusterConeR.position.set(5.2, 48, -19.5);
    this.thrusterConeR.layers.set(LAYER_VFX);
    this.torsoGroup.add(this.thrusterConeL, this.thrusterConeR);

    // Right Arm + Space-Rift Plasma Greatsword
    this.rightArmGroup.position.set(17.5, 56, 1.5);
    const rArm = new THREE.Mesh(new THREE.BoxGeometry(6.5, 26, 7.2), this.armorMat);
    rArm.position.set(0, -10, 4.5);
    rArm.rotation.x = -0.35;
    rArm.layers.set(LAYER_OPAQUE);
    this.rightArmGroup.add(rArm);

    const hilt = new THREE.Mesh(new THREE.BoxGeometry(3.2, 11, 3.6), this.armorMat);
    hilt.position.set(0, -21, 14);
    hilt.rotation.x = Math.PI * 0.38;
    hilt.layers.set(LAYER_OPAQUE);
    this.rightArmGroup.add(hilt);

    this.bladeMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
      uniforms: {
        uTime: { value: 0 },
        uNoisePack: { value: textures.noisePackTex },
        uLutCrimson: { value: textures.lutPlasmaCrimson },
        uLutCyan: { value: textures.lutBioCyan }
      },
      vertexShader: /* glsl */ `
        out vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform float uTime;
        uniform sampler2D uNoisePack;
        uniform sampler2D uLutCrimson;
        uniform sampler2D uLutCyan;
        in vec2 vUv;
        out vec4 fragColor;
        void main() {
          float n = texture(uNoisePack, vec2(vUv.x * 2.0, vUv.y * 3.0 - uTime * 2.4)).g;
          float edge = smoothstep(0.0, 0.25, abs(vUv.x - 0.5)) * 2.0;
          float core = 1.0 - abs(vUv.x - 0.5) * 1.6;
          vec3 col = mix(
            texture(uLutCrimson, vec2(clamp(0.45 + core * 0.5, 0.0, 1.0), 0.5)).rgb,
            texture(uLutCyan, vec2(clamp(0.55 + (1.0 - n) * 0.4, 0.0, 1.0), 0.5)).rgb,
            edge * 0.38
          );
          float tip = smoothstep(1.0, 0.85, vUv.y);
          fragColor = vec4(min(col * (0.68 + (1.0 - n) * 0.25), vec3(1.95)), clamp(0.65 + tip * 0.35, 0.0, 0.92));
        }
      `
    });
    const blade = new THREE.Mesh(new THREE.BoxGeometry(1.1, 56, 5.8), this.bladeMat);
    blade.position.set(0, -16, 40);
    blade.rotation.x = Math.PI * 0.42;
    blade.layers.set(LAYER_VFX);
    this.rightArmGroup.add(blade);
    this.torsoGroup.add(this.rightArmGroup);

    // Left Arm + Hexagonal Adaptive Voronoi Energy Shield
    this.leftArmGroup.position.set(-17.5, 56, 1.5);
    const lArm = new THREE.Mesh(new THREE.BoxGeometry(6.5, 26, 7.2), this.armorMat);
    lArm.position.set(0, -10, 4.5);
    lArm.rotation.x = -0.5;
    lArm.layers.set(LAYER_OPAQUE);
    this.leftArmGroup.add(lArm);

    this.shieldMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
      uniforms: {
        uTime: { value: 0 },
        uIntensity: { value: 0.25 },
        uHitPoint: { value: this.shieldHitWorld },
        uHitAge: { value: 9.0 },
        uNoisePack: { value: textures.noisePackTex },
        uLutCyan: { value: textures.lutBioCyan }
      },
      vertexShader: /* glsl */ `
        out vec3 vPosW;
        out vec2 vUv;
        void main() {
          vUv = uv;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vPosW = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform float uTime;
        uniform float uIntensity;
        uniform vec3 uHitPoint;
        uniform float uHitAge;
        uniform sampler2D uNoisePack;
        uniform sampler2D uLutCyan;
        in vec3 vPosW;
        in vec2 vUv;
        out vec4 fragColor;

        void main() {
          float hexEdge = 1.0 - smoothstep(0.03, 0.14, texture(uNoisePack, vUv * 4.5).g);
          float dHit = distance(vPosW, uHitPoint);
          float ripple = exp(-abs(dHit - uHitAge * 44.0) * 0.28) * exp(-uHitAge * 1.4);
          float rim = pow(clamp(length(vUv - 0.5) * 2.0, 0.0, 1.0), 2.5);
          float alpha = (hexEdge * 0.55 + rim * 0.45) * uIntensity + ripple * 1.35;
          if (alpha < 0.03) discard;
          vec3 col = texture(uLutCyan, vec2(clamp(0.4 + hexEdge * 0.35 + ripple * 0.45, 0.0, 1.0), 0.5)).rgb;
          fragColor = vec4(min(col * (0.58 + ripple * 0.75), vec3(1.8)), clamp(alpha * 0.85, 0.0, 0.88));
        }
      `
    });
    this.shieldMesh = new THREE.Mesh(
      new THREE.SphereGeometry(22, 20, 16, -Math.PI * 0.42, Math.PI * 0.84, Math.PI * 0.18, Math.PI * 0.64),
      this.shieldMat
    );
    this.shieldMesh.position.set(-4, -10, 14);
    this.shieldMesh.rotation.y = Math.PI * 0.5;
    this.shieldMesh.layers.set(LAYER_VFX);
    this.leftArmGroup.add(this.shieldMesh);
    this.torsoGroup.add(this.leftArmGroup);

    this.group.add(this.torsoGroup);

    // 3. Heavy Bipedal FABRIK IK Legs
    const legGeo = new THREE.BoxGeometry(5.6, 1.0, 6.2);
    this.legSegMesh = new THREE.InstancedMesh(legGeo, this.armorMat, 4);
    this.legSegMesh.layers.set(LAYER_OPAQUE);
    this.legSegMesh.frustumCulled = false;
    this.group.add(this.legSegMesh);

    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      const fx = this.position.x + side * 9.5;
      const fz = this.position.z;
      this.legs.push({
        side,
        joints: [
          new THREE.Vector3(fx, 36, fz),
          new THREE.Vector3(fx, 18, fz + 4),
          new THREE.Vector3(fx, 0.5, fz)
        ],
        lengths: [20, 20],
        footCurrent: new THREE.Vector3(fx, 0.5, fz),
        footStart: new THREE.Vector3(fx, 0.5, fz),
        footTarget: new THREE.Vector3(fx, 0.5, fz),
        stepping: false,
        progress: 0
      });
    }

    // 4. Shoulder Thermal Steam Vents (soft-particle depth fade against opaqueDepthRT)
    const steamGeo = new THREE.PlaneGeometry(12, 12);
    this.steamMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
      uniforms: {
        uTime: { value: 0 },
        uNoisePack: { value: textures.noisePackTex },
        uSceneDepth: { value: this.depthTex },
        uResolution: { value: new THREE.Vector2(1280, 720) },
        uCameraNear: { value: cameraNear },
        uCameraFar: { value: cameraFar }
      },
      vertexShader: /* glsl */ `
        in float aSteamAlpha;
        out vec2 vUv;
        out float vAlpha;
        out float vViewZ;
        void main() {
          vUv = uv;
          vAlpha = aSteamAlpha;
          vec4 mv = viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
          vViewZ = -mv.z;
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform float uTime;
        uniform sampler2D uNoisePack;
        uniform sampler2D uSceneDepth;
        uniform vec2 uResolution;
        uniform float uCameraNear;
        uniform float uCameraFar;
        in vec2 vUv;
        in float vAlpha;
        in float vViewZ;
        out vec4 fragColor;

        float linearizeDepth(float d) {
          float z = d * 2.0 - 1.0;
          return (2.0 * uCameraNear * uCameraFar) / (uCameraFar + uCameraNear - z * (uCameraFar - uCameraNear));
        }

        void main() {
          if (vAlpha < 0.02) discard;
          vec2 warp = texture(uNoisePack, vUv * 1.4 + vec2(0.0, -uTime * 0.25)).ra;
          float n = texture(uNoisePack, vUv * 1.8 + warp * 0.22).r;
          float rad = 1.0 - smoothstep(0.18, 0.5, length(vUv - 0.5));
          float sceneZ = linearizeDepth(texture(uSceneDepth, gl_FragCoord.xy / uResolution).r);
          float depthFade = smoothstep(0.0, 8.0, sceneZ - vViewZ);
          float alpha = rad * n * vAlpha * depthFade * 0.42;
          vec3 col = mix(vec3(0.28, 0.48, 0.65), vec3(0.75, 0.92, 1.1), n);
          fragColor = vec4(col, alpha);
        }
      `
    });
    steamGeo.setAttribute('aSteamAlpha', new THREE.InstancedBufferAttribute(new Float32Array(STEAM_COUNT), 1));
    this.steamMesh = new THREE.InstancedMesh(steamGeo, this.steamMat, STEAM_COUNT);
    this.steamMesh.layers.set(LAYER_VFX);
    this.steamMesh.frustumCulled = false;
    this.group.add(this.steamMesh);
    for (let i = 0; i < STEAM_COUNT; i++) this.steamPos.push(new THREE.Vector3(0, -100, 0));

    // 5. High-Speed Cyan Thruster Dash Trail Streaks
    const trailGeo = new THREE.PlaneGeometry(14, 14);
    this.trailMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
      uniforms: {
        uLutCyan: { value: textures.lutBioCyan }
      },
      vertexShader: /* glsl */ `
        in float aTrailAlpha;
        out vec2 vUv;
        out float vAlpha;
        void main() {
          vUv = uv;
          vAlpha = aTrailAlpha;
          gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform sampler2D uLutCyan;
        in vec2 vUv;
        in float vAlpha;
        out vec4 fragColor;
        void main() {
          if (vAlpha < 0.02) discard;
          float d = length(vUv - 0.5);
          float glow = exp(-d * d * 12.0) * vAlpha;
          vec3 col = texture(uLutCyan, vec2(clamp(vAlpha * 0.85, 0.0, 1.0), 0.5)).rgb * glow * 1.3;
          fragColor = vec4(col, glow);
        }
      `
    });
    trailGeo.setAttribute('aTrailAlpha', new THREE.InstancedBufferAttribute(new Float32Array(TRAIL_COUNT), 1));
    this.trailMesh = new THREE.InstancedMesh(trailGeo, this.trailMat, TRAIL_COUNT);
    this.trailMesh.layers.set(LAYER_VFX);
    this.trailMesh.frustumCulled = false;
    this.group.add(this.trailMesh);
    for (let i = 0; i < TRAIL_COUNT; i++) this.trailPos.push(new THREE.Vector3(0, -100, 0));

    // 6. Twin Shoulder Railgun Hypersonic Bolts
    const boltGeo = new THREE.CylinderGeometry(0.45, 0.65, 22, 6);
    boltGeo.rotateX(Math.PI / 2);
    this.railBoltMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.45, 1.15, 1.55),
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false
    });
    this.railBoltMesh = new THREE.InstancedMesh(boltGeo, this.railBoltMat, 8);
    this.railBoltMesh.layers.set(LAYER_VFX);
    this.railBoltMesh.frustumCulled = false;
    this.group.add(this.railBoltMesh);
    for (let i = 0; i < 8; i++) {
      this.boltPos.push(new THREE.Vector3());
      this.boltVel.push(new THREE.Vector3());
    }
  }

  public setDepthResolution(w: number, h: number, depthTex: THREE.DepthTexture): void {
    this.steamMat.uniforms.uResolution.value.set(w, h);
    this.steamMat.uniforms.uSceneDepth.value = depthTex;
  }

  public fireRailguns(targetPos: THREE.Vector3): void {
    for (const side of [-1, 1]) {
      const idx = this.boltCursor % 8;
      this.boltCursor++;
      _v1.copy(this.chestPos).addScaledVector(_right, side * 16.5).addScaledVector(_up, 16.5).addScaledVector(this.forward, 14);
      this.boltPos[idx].copy(_v1);
      this.boltVel[idx].subVectors(targetPos, _v1).normalize().multiplyScalar(320);
      this.boltLife[idx] = 0.72;
    }
    this.overdrive = Math.min(1.0, this.overdrive + 0.25);
  }

  public triggerShieldHit(worldPoint: THREE.Vector3): void {
    this.shieldHitWorld.copy(worldPoint);
    this.shieldHitAge = 0;
    this.shieldIntensity = 1.0;
  }

  public triggerSlash(strength = 1.0): void {
    this.swordSwing = Math.max(this.swordSwing, strength);
    this.overdrive = Math.min(1.0, this.overdrive + 0.35);
  }

  public triggerDash(strength = 1.0): void {
    this.dashActive = Math.max(this.dashActive, strength);
  }

  public update(simDt: number, totalTime: number, kaijuPos: THREE.Vector3, camPos: THREE.Vector3): void {
    this.armorMat.uniforms.uTime.value = totalTime;
    this.armorMat.uniforms.uOverdrive.value = this.overdrive;
    this.reactorMat.uniforms.uTime.value = totalTime;
    this.reactorMat.uniforms.uOverdrive.value = this.overdrive;
    this.bladeMat.uniforms.uTime.value = totalTime;
    this.shieldMat.uniforms.uTime.value = totalTime;
    this.shieldMat.uniforms.uIntensity.value = Math.max(0.22, this.shieldIntensity);
    this.shieldMat.uniforms.uHitAge.value = this.shieldHitAge;
    this.steamMat.uniforms.uTime.value = totalTime;

    if (simDt <= 0) return;

    this.shieldHitAge += simDt;
    this.shieldIntensity = Math.max(0.22, this.shieldIntensity - simDt * 0.65);
    this.overdrive = Math.max(0.28, this.overdrive - simDt * 0.24);
    this.dashActive = Math.max(0, this.dashActive - simDt * 1.4);
    this.swordSwing = Math.max(0, this.swordSwing - simDt * 2.2);

    // Move titan smoothly toward moveTarget (boosted during dash)
    _v1.subVectors(this.moveTarget, this.position);
    _v1.y = 0;
    const dist = _v1.length();
    if (dist > 1.2) {
      const spd = (this.dashActive > 0.15 ? 72 : 24) * Math.min(1, dist * 0.12 + 0.45);
      _v1.multiplyScalar(1 / dist);
      this.position.addScaledVector(_v1, spd * simDt);
    }

    // Face Kaiju
    _v2.subVectors(kaijuPos, this.position);
    _v2.y = 0;
    if (_v2.lengthSq() > 1) {
      _v2.normalize();
      this.forward.lerp(_v2, Math.min(1, simDt * 4.5)).normalize();
    }
    _right.crossVectors(_up, this.forward).normalize();

    const bob = Math.sin(totalTime * 3.1) * 1.4;
    this.torsoGroup.position.set(this.position.x, bob, this.position.z);
    this.torsoGroup.rotation.y = Math.atan2(this.forward.x, this.forward.z);
    this.torsoGroup.rotation.x = this.dashActive * 0.22;
    this.chestPos.set(this.position.x, 54 + bob, this.position.z);

    this.reactorRingA.rotation.z = totalTime * (1.8 + this.overdrive * 3.2);
    this.reactorRingB.rotation.z = -totalTime * (3.2 + this.overdrive * 4.5);

    // Right Arm Greatsword Swing Arc
    this.rightArmGroup.rotation.x = -0.35 - Math.sin(this.swordSwing * Math.PI) * 1.85;
    this.rightArmGroup.rotation.y = Math.sin(this.swordSwing * Math.PI) * 0.72;
    this.leftArmGroup.rotation.x = -0.25 - this.shieldIntensity * 0.45;

    // Thruster flame stretch during dash
    const flameScale = 0.65 + this.dashActive * 2.1 + Math.sin(totalTime * 32) * 0.15;
    this.thrusterConeL.scale.set(1, flameScale, 1);
    this.thrusterConeR.scale.set(1, flameScale, 1);

    // Heavy Bipedal FABRIK IK Legs
    for (let i = 0; i < 2; i++) {
      const leg = this.legs[i];
      _v1.set(this.position.x, 36 + bob, this.position.z).addScaledVector(_right, leg.side * 9.5);
      _v2.set(this.position.x, 0.5, this.position.z).addScaledVector(_right, leg.side * 10.5).addScaledVector(this.forward, 2.0);
      if (!leg.stepping && leg.footCurrent.distanceTo(_v2) > 15.0) {
        leg.stepping = true;
        leg.progress = 0;
        leg.footStart.copy(leg.footCurrent);
        leg.footTarget.copy(_v2).addScaledVector(this.forward, 6.0);
      }
      if (leg.stepping) {
        leg.progress += simDt * (this.dashActive > 0.15 ? 6.0 : 2.8);
        const t = Math.min(1, leg.progress);
        leg.footCurrent.lerpVectors(leg.footStart, leg.footTarget, t);
        leg.footCurrent.y += Math.sin(t * Math.PI) * 7.5;
        if (t >= 1) {
          leg.stepping = false;
          this.onFootstep?.(leg.footCurrent);
        }
      }
      _v3.copy(_v1).addScaledVector(this.forward, 18.0);
      solveFABRIK(leg.joints, leg.lengths, _v1, leg.footCurrent, _v3, 4);
      composeSegmentMatrix(_mat, leg.joints[0], leg.joints[1], 1.15, 1.15);
      this.legSegMesh.setMatrixAt(i * 2, _mat);
      composeSegmentMatrix(_mat, leg.joints[1], leg.joints[2], 1.0, 1.25);
      this.legSegMesh.setMatrixAt(i * 2 + 1, _mat);
    }
    this.legSegMesh.instanceMatrix.needsUpdate = true;

    // Shoulder Thermal Steam Vents
    this.steamTimer += simDt;
    if (this.steamTimer > 0.12) {
      this.steamTimer = 0;
      const side = this.steamCursor % 2 === 0 ? -1 : 1;
      const idx = this.steamCursor % STEAM_COUNT;
      this.steamCursor++;
      this.steamPos[idx].copy(this.chestPos).addScaledVector(_right, side * 20.5).addScaledVector(_up, 19.5).addScaledVector(this.forward, -5.5);
      this.steamAge[idx] = 1.0;
      this.steamScale[idx] = 0.8 + Math.random() * 0.5;
    }
    const steamAttr = this.steamMesh.geometry.attributes.aSteamAlpha as THREE.InstancedBufferAttribute;
    const sArr = steamAttr.array as Float32Array;
    for (let i = 0; i < STEAM_COUNT; i++) {
      if (this.steamAge[i] > 0) {
        this.steamAge[i] = Math.max(0, this.steamAge[i] - simDt * 0.65);
        this.steamPos[i].y += 14 * simDt;
        this.steamPos[i].x += Math.sin(totalTime * 2 + i) * 3 * simDt;
        const sc = this.steamScale[i] * (1.0 + (1.0 - this.steamAge[i]) * 2.2);
        this.dummyObj.position.copy(this.steamPos[i]);
        this.dummyObj.lookAt(camPos);
        this.dummyObj.scale.set(sc, sc, 1);
        this.dummyObj.updateMatrix();
        this.steamMesh.setMatrixAt(i, this.dummyObj.matrix);
        sArr[i] = this.steamAge[i];
      } else {
        sArr[i] = 0;
      }
    }
    steamAttr.needsUpdate = true;
    this.steamMesh.instanceMatrix.needsUpdate = true;

    // Cyan Dash Thruster Trails
    this.trailTimer += simDt;
    if (this.dashActive > 0.1 && this.trailTimer > 0.03) {
      this.trailTimer = 0;
      for (const side of [-1, 1]) {
        const idx = this.trailCursor % TRAIL_COUNT;
        this.trailCursor++;
        this.trailPos[idx].copy(this.chestPos).addScaledVector(_right, side * 5.2).addScaledVector(this.forward, -16);
        this.trailAge[idx] = 1.0;
      }
    }
    const trAttr = this.trailMesh.geometry.attributes.aTrailAlpha as THREE.InstancedBufferAttribute;
    const tArr = trAttr.array as Float32Array;
    for (let i = 0; i < TRAIL_COUNT; i++) {
      if (this.trailAge[i] > 0) {
        this.trailAge[i] = Math.max(0, this.trailAge[i] - simDt * 1.9);
        this.dummyObj.position.copy(this.trailPos[i]);
        this.dummyObj.lookAt(camPos);
        const s = 0.8 + (1.0 - this.trailAge[i]) * 1.6;
        this.dummyObj.scale.set(s, s, 1);
        this.dummyObj.updateMatrix();
        this.trailMesh.setMatrixAt(i, this.dummyObj.matrix);
        tArr[i] = this.trailAge[i];
      } else {
        tArr[i] = 0;
      }
    }
    trAttr.needsUpdate = true;
    this.trailMesh.instanceMatrix.needsUpdate = true;

    // Railgun Bolts
    for (let i = 0; i < 8; i++) {
      if (this.boltLife[i] <= 0) {
        _mat.makeScale(0, 0, 0);
        this.railBoltMesh.setMatrixAt(i, _mat);
        continue;
      }
      this.boltLife[i] -= simDt;
      this.boltPos[i].addScaledVector(this.boltVel[i], simDt);
      this.dummyObj.position.copy(this.boltPos[i]);
      _v3.copy(this.boltPos[i]).add(this.boltVel[i]);
      this.dummyObj.lookAt(_v3);
      this.dummyObj.scale.set(1, 1, 1.3);
      this.dummyObj.updateMatrix();
      this.railBoltMesh.setMatrixAt(i, this.dummyObj.matrix);
    }
    this.railBoltMesh.instanceMatrix.needsUpdate = true;
  }

  public reset(): void {
    this.position.set(44, 0, 18);
    this.moveTarget.set(34, 0, 12);
    this.dashActive = 0;
    this.swordSwing = 0;
    this.shieldIntensity = 0.25;
    this.overdrive = 0.35;
    this.boltLife.fill(0);
    this.steamAge.fill(0);
    this.trailAge.fill(0);
  }

  public dispose(): void {
    this.torsoGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
        else if (obj.material !== this.armorMat && obj.material !== this.reactorMat && obj.material !== this.bladeMat && obj.material !== this.shieldMat) {
          obj.material.dispose();
        }
      }
    });
    this.legSegMesh.geometry.dispose();
    this.steamMesh.geometry.dispose();
    this.trailMesh.geometry.dispose();
    this.railBoltMesh.geometry.dispose();
    this.armorMat.dispose();
    this.reactorMat.dispose();
    this.bladeMat.dispose();
    this.shieldMat.dispose();
    this.steamMat.dispose();
    this.trailMat.dispose();
    this.railBoltMat.dispose();
  }
}
