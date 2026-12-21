import * as THREE from 'three';
import { CITY_BLOCK_SIZE, CITY_GRID_COUNT, WORLD_HALF_EXTENT } from '../config/presets';
import type { BuildingBounds, RaycastHitInfo } from '../config/types';
import { LAYER_OPAQUE } from '../core/Engine';
import type { ProceduralTextureBank } from '../core/ProceduralTextureBank';
import type { InstancedDebrisPool } from '../simulation/InstancedDebrisPool';

const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _axis = new THREE.Vector3();
const _scale = new THREE.Vector3();
const _mat = new THREE.Matrix4();
const _impactPt = new THREE.Vector3();

function seededRand(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildMultiTierTowerGeometry(): THREE.BufferGeometry {
  // Merge podium + main shaft + stepped upper tier for anti-slop silhouette (no flat box!)
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const partIds: number[] = [];

  const pushBox = (cx: number, cy: number, cz: number, w: number, h: number, d: number, partId: number): void => {
    const b = new THREE.BoxGeometry(w, h, d, 1, partId === 1 ? 6 : 2, 1);
    b.translate(cx, cy, cz);
    const nonIdx = b.toNonIndexed();
    const p = nonIdx.attributes.position as THREE.BufferAttribute;
    const n = nonIdx.attributes.normal as THREE.BufferAttribute;
    const u = nonIdx.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      positions.push(p.getX(i), p.getY(i), p.getZ(i));
      normals.push(n.getX(i), n.getY(i), n.getZ(i));
      // World-scaled UV mapping relative to normalized unit tower (0..1 height)
      const ny = n.getY(i);
      if (Math.abs(ny) > 0.7) {
        uvs.push(u.getX(i), u.getY(i));
      } else {
        uvs.push(u.getX(i), p.getY(i));
      }
      partIds.push(partId);
    }
    b.dispose();
    nonIdx.dispose();
  };

  // Base podium (0..0.14)
  pushBox(0, 0.07, 0, 1.08, 0.14, 1.08, 0.0);
  // Main skyscraper shaft (0.14..0.82)
  pushBox(0, 0.48, 0, 0.94, 0.68, 0.94, 1.0);
  // Upper stepped mechanical crown (0.82..0.95)
  pushBox(0, 0.885, 0, 0.72, 0.13, 0.72, 2.0);
  // Penthouse roof block (0.95..1.0)
  pushBox(0.08, 0.975, -0.06, 0.36, 0.05, 0.36, 3.0);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aPartId', new THREE.Float32BufferAttribute(partIds, 1));
  geo.computeBoundingSphere();
  return geo;
}

function buildRebarSkeletonGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];

  const pushBeam = (x: number, y: number, z: number, w: number, h: number, d: number): void => {
    const b = new THREE.BoxGeometry(w, h, d);
    b.translate(x, y, z);
    const nonIdx = b.toNonIndexed();
    const p = nonIdx.attributes.position as THREE.BufferAttribute;
    const n = nonIdx.attributes.normal as THREE.BufferAttribute;
    const u = nonIdx.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      positions.push(p.getX(i), p.getY(i), p.getZ(i));
      normals.push(n.getX(i), n.getY(i), n.getZ(i));
      uvs.push(u.getX(i), u.getY(i));
    }
    b.dispose();
    nonIdx.dispose();
  };

  // Vertical exposed corner steel columns + interior jagged rebar
  const cols = [
    [-0.36, -0.36],
    [0.36, -0.36],
    [-0.36, 0.36],
    [0.36, 0.36],
    [0, -0.25],
    [0, 0.25],
    [-0.22, 0],
    [0.22, 0]
  ];
  for (let i = 0; i < cols.length; i++) {
    const h = i < 4 ? 0.52 + (i % 2) * 0.1 : 0.42 + (i % 3) * 0.08;
    pushBeam(cols[i][0], h * 0.5, cols[i][1], 0.055, h, 0.055);
  }
  // Cross floor slab girders
  for (let f = 1; f <= 4; f++) {
    const fy = f * 0.11;
    pushBeam(0, fy, -0.36, 0.78, 0.025, 0.05);
    pushBeam(0, fy, 0.36, 0.78, 0.025, 0.05);
    pushBeam(-0.36, fy, 0, 0.05, 0.025, 0.78);
    pushBeam(0.36, fy, 0, 0.05, 0.025, 0.78);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  return geo;
}

export class DestructibleBuildings {
  public readonly group = new THREE.Group();
  public readonly buildings: BuildingBounds[] = [];
  public readonly towerMesh: THREE.InstancedMesh;
  public readonly rebarMesh: THREE.InstancedMesh;
  public readonly spireMesh: THREE.InstancedMesh;
  public readonly towerMaterial: THREE.ShaderMaterial;
  public readonly rebarMaterial: THREE.ShaderMaterial;

  private readonly metaArr: Float32Array;
  private readonly damageArr: Float32Array;
  private readonly metaAttr: THREE.InstancedBufferAttribute;
  private readonly damageAttr: THREE.InstancedBufferAttribute;
  private readonly lightPosUniform: THREE.Vector3[];
  private readonly lightColUniform: THREE.Vector3[];
  private readonly infectionImpactCb: ((x: number, z: number, radius: number, amount: number) => void) | null;
  private collapseDirty = false;
  private damageDirty = false;
  private flashCooldown = 0;

  public onCollapseBurst: ((pos: THREE.Vector3, radius: number) => void) | null = null;

  constructor(
    textures: ProceduralTextureBank,
    lightPosUniform: THREE.Vector3[],
    lightColUniform: THREE.Vector3[],
    onInjectInfection?: (x: number, z: number, radius: number, amount: number) => void
  ) {
    this.lightPosUniform = lightPosUniform;
    this.lightColUniform = lightColUniform;
    this.infectionImpactCb = onInjectInfection ?? null;

    const rand = seededRand(133709);
    const halfGrid = (CITY_GRID_COUNT - 1) * 0.5;

    for (let gz = 0; gz < CITY_GRID_COUNT; gz++) {
      for (let gx = 0; gx < CITY_GRID_COUNT; gx++) {
        const cx = (gx - halfGrid) * CITY_BLOCK_SIZE;
        const cz = (gz - halfGrid) * CITY_BLOCK_SIZE;
        const distCenter = Math.hypot(cx, cz);

        // Open grand central combat arena plaza so both 85m+ titans & camera sightlines stay unobstructed
        if (Math.abs(cx) < 70 && Math.abs(cz) < 70) {
          continue;
        }
        // Keep perimeter inner-ring corner hero megatowers towering high around the grand arena
        const isCornerHero = Math.abs(Math.abs(cx) - 110) < 25 && Math.abs(Math.abs(cz) - 110) < 25;
        const halfW = isCornerHero ? 14.5 : 10.5 + rand() * 3.8;
        const halfD = isCornerHero ? 14.5 : 10.5 + rand() * 3.8;

        let baseHeight: number;
        if (isCornerHero) {
          baseHeight = 128 + rand() * 38;
        } else if (distCenter < 115) {
          baseHeight = 68 + rand() * 76;
        } else if (distCenter < 185) {
          baseHeight = 48 + rand() * 88;
        } else {
          baseHeight = 35 + rand() * 72;
        }

        const tiltAng = rand() * Math.PI * 2;
        this.buildings.push({
          id: this.buildings.length,
          cx: cx + (rand() - 0.5) * 3.2,
          cz: cz + (rand() - 0.5) * 3.2,
          halfW,
          halfD,
          baseHeight,
          currentHeight: baseHeight,
          integrity: 1.0,
          collapsed: false,
          infection: 0.0,
          tiltAngle: 0.0,
          tiltAxisX: Math.cos(tiltAng),
          tiltAxisZ: Math.sin(tiltAng)
        });
      }
    }

    const count = this.buildings.length;
    this.metaArr = new Float32Array(count * 4);
    this.damageArr = new Float32Array(count * 4);

    for (let i = 0; i < count; i++) {
      const b = this.buildings[i];
      this.metaArr[i * 4] = b.baseHeight;
      this.metaArr[i * 4 + 1] = rand(); // architectural seed
      this.metaArr[i * 4 + 2] = Math.floor(rand() * 3); // color accent style (0=cyan, 1=magenta, 2=amber)
      this.metaArr[i * 4 + 3] = b.halfW * 2;

      this.damageArr[i * 4] = 1.0; // integrity
      this.damageArr[i * 4 + 1] = 0.0; // infection multiplier
      this.damageArr[i * 4 + 2] = 0.0; // flashHeat
      this.damageArr[i * 4 + 3] = 0.0; // collapse progress
    }

    this.metaAttr = new THREE.InstancedBufferAttribute(this.metaArr, 4);
    this.damageAttr = new THREE.InstancedBufferAttribute(this.damageArr, 4);
    this.damageAttr.setUsage(THREE.DynamicDrawUsage);

    const towerGeo = buildMultiTierTowerGeometry();
    towerGeo.setAttribute('aMeta', this.metaAttr);
    towerGeo.setAttribute('aDamage', this.damageAttr);

    const fallbackBio = new THREE.DataTexture(new Uint8Array([255, 0, 0, 255]), 1, 1, THREE.RGBAFormat);
    fallbackBio.needsUpdate = true;

    this.towerMaterial = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      toneMapped: false,
      uniforms: {
        uTime: { value: 0 },
        uNoisePack: { value: textures.noisePackTex },
        uBioTex: { value: fallbackBio },
        uLutCyan: { value: textures.lutBioCyan },
        uLutCrimson: { value: textures.lutPlasmaCrimson },
        uLutViolet: { value: textures.lutVoidViolet },
        uBioHueShift: { value: 0 },
        uWorldHalf: { value: WORLD_HALF_EXTENT },
        uPointLightPos: { value: this.lightPosUniform },
        uPointLightCol: { value: this.lightColUniform }
      },
      vertexShader: /* glsl */ `
        in float aPartId;
        in vec4 aMeta;
        in vec4 aDamage;
        out vec3 vPosW;
        out vec3 vNormalW;
        out vec2 vUv;
        flat out float vPartId;
        flat out vec4 vMeta;
        flat out vec4 vDamage;
        out float vLocalY;

        void main() {
          vec4 localPos = vec4(position, 1.0);
          // Slight horizontal shear when damaged
          float shear = (1.0 - aDamage.x) * 0.14 * max(0.0, position.y - 0.12);
          localPos.x += sin(aMeta.y * 19.3) * shear;
          localPos.z += cos(aMeta.y * 11.7) * shear;

          vec4 worldPos = modelMatrix * instanceMatrix * localPos;
          mat3 nMat = mat3(modelMatrix) * mat3(instanceMatrix);
          vNormalW = normalize(nMat * normal);
          vPosW = worldPos.xyz;
          vUv = uv;
          vPartId = aPartId;
          vMeta = aMeta;
          vDamage = aDamage;
          vLocalY = position.y;
          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform float uTime;
        uniform sampler2D uNoisePack;
        uniform sampler2D uBioTex;
        uniform sampler2D uLutCyan;
        uniform sampler2D uLutCrimson;
        uniform sampler2D uLutViolet;
        uniform float uBioHueShift;
        uniform float uWorldHalf;
        uniform vec3 uPointLightPos[4];
        uniform vec3 uPointLightCol[4];

        in vec3 vPosW;
        in vec3 vNormalW;
        in vec2 vUv;
        flat in float vPartId;
        flat in vec4 vMeta;
        flat in vec4 vDamage;
        in float vLocalY;
        out vec4 fragColor;

        float hash21(vec2 p) {
          vec3 p3 = fract(vec3(p.xyx) * 0.1031);
          p3 += dot(p3, p3.yzx + 33.33);
          return fract((p3.x + p3.y) * p3.z);
        }

        void main() {
          vec3 N = normalize(vNormalW);
          vec3 V = normalize(cameraPosition - vPosW);
          float distCam = length(cameraPosition - vPosW);
          float hMeters = vMeta.x;
          float seed = vMeta.y;
          float style = vMeta.z;
          float integrity = vDamage.x;
          float flashHeat = vDamage.z;

          // Dark Blade Runner concrete/steel base (linear-space dark so ACES outputs rich #050810-#141b2b)
          vec3 noiseS = texture(uNoisePack, vec2(vUv.x * 2.5 + seed, vLocalY * 3.2)).rgb;
          vec3 baseCol = mix(vec3(0.003, 0.005, 0.012), vec3(0.010, 0.015, 0.030), noiseS.r * 0.75 + vLocalY * 0.25);

          // Moonlight & sky hemisphere fill
          float sun = max(dot(N, normalize(vec3(-0.35, 0.8, 0.45))), 0.0);
          float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0);
          vec3 col = baseCol * (0.48 + sun * 0.72) + vec3(0.02, 0.06, 0.14) * rim;

          // Street-level cyan/magenta bounce on lower facades
          float groundBounce = exp(-max(vPosW.y, 0.0) * 0.045);
          vec3 neonBounceCol = style < 0.5 ? vec3(0.02, 0.14, 0.22) : (style < 1.5 ? vec3(0.18, 0.03, 0.14) : vec3(0.18, 0.10, 0.03));
          col += neonBounceCol * groundBounce * (1.0 - abs(N.y)) * 0.85;

          // Procedural Glass Window Matrix on vertical faces
          float isWall = step(abs(N.y), 0.55);
          if (isWall > 0.5) {
            float cols = floor(vMeta.w * 0.42);
            float floors = floor(hMeters * 0.28);
            vec2 gridUV = vec2(vUv.x * max(4.0, cols), vLocalY * max(8.0, floors));
            vec2 cellId = floor(gridUV);
            vec2 cellF = fract(gridUV);

            // Architectural mullions & spandrel dark ribs
            float winMask = step(0.14, cellF.x) * step(cellF.x, 0.86) * step(0.22, cellF.y) * step(cellF.y, 0.84);
            float podiumCut = step(0.15, vLocalY);
            winMask *= podiumCut;

            float rnd = hash21(cellId + vec2(floor(seed * 97.0), floor(seed * 53.0)));
            float flicker = 0.88 + 0.12 * sin(uTime * (1.2 + rnd * 3.5) + rnd * 41.0);
            float litThreshold = mix(0.68, 0.90, (1.0 - integrity) * 0.7 + 0.08);
            float isLit = step(litThreshold, rnd) * step(0.08, fract(cellId.y * 0.13 + floor(seed * 19.0) * 0.05));

            // Room blind/silhouette detail (clean per-cell value, zero pixel stipple)
            float blind = smoothstep(0.2, 0.8, hash21(cellId + vec2(17.0, 31.0)));
            float scanline = 0.88 + 0.12 * sin(cellF.y * 18.0 + uTime * 1.4);

            vec3 winCol;
            if (style < 0.5) {
              winCol = rnd > 0.94 ? vec3(1.15, 0.42, 0.18) : vec3(0.14, 0.82, 1.05);
            } else if (style < 1.5) {
              winCol = rnd > 0.93 ? vec3(0.25, 1.05, 1.2) : vec3(1.05, 0.26, 0.72);
            } else {
              winCol = rnd > 0.92 ? vec3(0.18, 0.95, 1.1) : vec3(1.12, 0.62, 0.16);
            }

            // Glass specular sheen
            float glassSpec = pow(max(dot(reflect(-V, N), normalize(vec3(0.2, 0.5, 0.8))), 0.0), 18.0) * 0.09;
            col += (winCol * isLit * winMask * flicker * blind * scanline * 0.62) + vec3(0.04, 0.09, 0.18) * glassSpec * winMask;

            // Signature rooftop/ledge neon trim strip
            float bandDist = abs(vLocalY - 0.82);
            float crownStrip = smoothstep(0.012, 0.002, bandDist) + smoothstep(0.012, 0.002, abs(vLocalY - 0.145));
            vec3 stripCol = style < 0.5 ? vec3(0.08, 0.92, 1.24) : (style < 1.5 ? vec3(1.18, 0.16, 0.66) : vec3(1.18, 0.56, 0.12));
            col += stripCol * crownStrip * (0.5 + 0.4 * integrity);

            // Vertical cyber edge pilaster light on tall hero corners
            float edge = smoothstep(0.05, 0.008, min(vUv.x, 1.0 - vUv.x));
            col += stripCol * edge * step(0.18, vLocalY) * step(vLocalY, 0.92) * 0.32 * step(0.45, fract(seed * 7.1));
          } else {
            // Rooftop aviation pad markings & red warning pulse
            float rDist = length(vUv - 0.5);
            float ring = smoothstep(0.04, 0.01, abs(rDist - 0.28));
            float blink = step(0.5, fract(uTime * 0.65 + seed));
            col += vec3(0.08, 0.65, 0.85) * ring * 0.35 + vec3(1.6, 0.12, 0.18) * smoothstep(0.08, 0.0, rDist) * blink * 0.6;
          }

          // Live GPU Gray-Scott Bio-Infection crawling up facades
          vec2 bioUV = (vPosW.xz + uWorldHalf) / (uWorldHalf * 2.0);
          vec4 bioS = texture(uBioTex, clamp(bioUV, 0.002, 0.998));
          float bioV = bioS.g;
          float climbLimit = 8.0 + bioV * 145.0 + vDamage.y * 45.0;
          float climbMask = smoothstep(climbLimit, climbLimit * 0.35, vPosW.y);
          float veinTex = texture(uNoisePack, vec2(vUv.x * 1.8 + bioUV.x * 3.0, vLocalY * 3.6 - uTime * 0.02)).b;
          float bioVeins = smoothstep(0.14, 0.62, bioV) * smoothstep(0.32, 0.88, veinTex) * climbMask;
          vec3 bioCol = mix(
            texture(uLutCyan, vec2(clamp(bioVeins * 0.92, 0.0, 1.0), 0.5)).rgb,
            texture(uLutViolet, vec2(clamp(bioVeins * 0.92, 0.0, 1.0), 0.5)).rgb,
            clamp(abs(uBioHueShift) * 1.6, 0.0, 1.0)
          );
          float pulse = 0.72 + 0.28 * sin(uTime * 4.5 + vPosW.y * 0.16 + bioS.b * 5.0);
          col += bioCol * bioVeins * pulse * 0.95;

          // Structural Damage Voronoi Molten Cracks & Shear Line
          float dmg = 1.0 - integrity;
          if (dmg > 0.04) {
            float crackEdge = 1.0 - smoothstep(0.02, 0.18, noiseS.g);
            float dmgMask = smoothstep(0.08, 0.75, dmg) * crackEdge;
            float shearGlow = smoothstep(0.14, 0.02, abs(vLocalY - clamp(integrity * 0.85, 0.12, 0.9))) * smoothstep(0.05, 0.25, dmg);
            vec3 molten = texture(uLutCrimson, vec2(clamp(0.35 + dmg * 0.65 + flashHeat * 0.35, 0.0, 1.0), 0.5)).rgb;
            col = mix(col, col * 0.38, dmg * 0.55);
            col += molten * (dmgMask * 1.15 + shearGlow * 1.4 + flashHeat * 0.75);
          } else if (flashHeat > 0.01) {
            col += texture(uLutCrimson, vec2(clamp(flashHeat, 0.0, 1.0), 0.5)).rgb * flashHeat * 0.65;
          }

          // Pooled dynamic HDR combat lights (zero runtime light recompilation)
          for (int i = 0; i < 4; i++) {
            vec3 lp = uPointLightPos[i];
            vec3 lc = uPointLightCol[i];
            float lLum = lc.r + lc.g + lc.b;
            if (lLum > 0.01) {
              vec3 toL = lp - vPosW;
              float d = length(toL);
              float att = 1.0 / (1.0 + d * d * 0.00048);
              float ndl = max(dot(N, toL / max(d, 0.01)), 0.0);
              col += min(lc * att * (0.22 + ndl * 0.78) * 0.68, vec3(1.8));
            }
          }

          // Distance atmospheric Blade Runner night fog (linear space)
          float fogFactor = 1.0 - exp(-pow(distCam * 0.0028, 2.0));
          col = mix(col, vec3(0.004, 0.009, 0.026), clamp(fogFactor, 0.0, 1.0));

          fragColor = vec4(min(col, vec3(1.95)), 1.0);
        }
      `
    });

    const rebarGeo = buildRebarSkeletonGeometry();
    rebarGeo.setAttribute('aDamage', this.damageAttr);
    this.rebarMaterial = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      toneMapped: false,
      uniforms: {
        uTime: { value: 0 },
        uLutCrimson: { value: textures.lutPlasmaCrimson }
      },
      vertexShader: /* glsl */ `
        in vec4 aDamage;
        out float vDamage;
        out float vLocalY;
        out vec3 vPosW;
        void main() {
          vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
          vDamage = 1.0 - aDamage.x;
          vLocalY = position.y;
          vPosW = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform float uTime;
        uniform sampler2D uLutCrimson;
        in float vDamage;
        in float vLocalY;
        in vec3 vPosW;
        out vec4 fragColor;
        void main() {
          if (vDamage < 0.08) discard;
          float ember = 0.5 + 0.5 * sin(uTime * 5.0 + vPosW.x * 0.2 + vLocalY * 14.0);
          vec3 col = mix(vec3(0.05, 0.04, 0.06), texture(uLutCrimson, vec2(clamp(0.25 + vDamage * 0.65 * ember, 0.0, 1.0), 0.5)).rgb, smoothstep(0.1, 0.6, vDamage) * (0.35 + 0.55 * (1.0 - vLocalY)));
          fragColor = vec4(min(col, vec3(3.2)), 1.0);
        }
      `
    });

    this.towerMesh = new THREE.InstancedMesh(towerGeo, this.towerMaterial, count);
    this.towerMesh.layers.set(LAYER_OPAQUE);
    this.towerMesh.frustumCulled = false;
    this.towerMesh.name = 'DestructibleSkyscrapers';

    this.rebarMesh = new THREE.InstancedMesh(rebarGeo, this.rebarMaterial, count);
    this.rebarMesh.layers.set(LAYER_OPAQUE);
    this.rebarMesh.frustumCulled = false;
    this.rebarMesh.name = 'ExposedRebarRuins';

    // Rooftop antenna spires with blinking beacons
    const spireGeo = new THREE.CylinderGeometry(0.12, 0.35, 1, 6);
    spireGeo.translate(0, 0.5, 0);
    const spireMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      toneMapped: false,
      uniforms: { uTime: { value: 0 } },
      vertexShader: /* glsl */ `
        out float vY;
        out float vSeed;
        void main() {
          vY = position.y;
          vSeed = float(gl_InstanceID) * 1.71;
          gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform float uTime;
        in float vY;
        in float vSeed;
        out vec4 fragColor;
        void main() {
          float tip = smoothstep(0.76, 0.98, vY);
          float pulse = step(0.45, fract(uTime * 0.8 + vSeed));
          vec3 col = mix(vec3(0.04, 0.06, 0.11), vec3(2.4, 0.28, 0.38) * (0.4 + pulse * 0.9), tip);
          fragColor = vec4(col, 1.0);
        }
      `
    });
    this.spireMesh = new THREE.InstancedMesh(spireGeo, spireMat, count);
    this.spireMesh.layers.set(LAYER_OPAQUE);
    this.spireMesh.frustumCulled = false;

    this.group.add(this.towerMesh);
    this.group.add(this.rebarMesh);
    this.group.add(this.spireMesh);

    this.syncAllMatrices();
  }

  public setBioTexture(tex: THREE.Texture): void {
    this.towerMaterial.uniforms.uBioTex.value = tex;
  }

  public setBioHueShift(shift: number): void {
    this.towerMaterial.uniforms.uBioHueShift.value = shift;
  }

  private syncBuildingMatrix(i: number): void {
    const b = this.buildings[i];
    const h = Math.max(8, b.currentHeight);

    _axis.set(b.tiltAxisX, 0, b.tiltAxisZ).normalize();
    _quat.setFromAxisAngle(_axis, b.tiltAngle);
    _pos.set(b.cx, 0, b.cz);
    _scale.set(b.halfW * 2, h, b.halfD * 2);
    _mat.compose(_pos, _quat, _scale);
    this.towerMesh.setMatrixAt(i, _mat);

    // Rebar ruins stay rooted vertically and emerge as building compresses
    if (b.integrity < 0.92) {
      _quat.identity();
      const rebarH = Math.max(10, b.baseHeight * (0.35 + (1 - b.integrity) * 0.25));
      _pos.set(b.cx, 0, b.cz);
      _scale.set(b.halfW * 1.9, rebarH, b.halfD * 1.9);
      _mat.compose(_pos, _quat, _scale);
      this.rebarMesh.setMatrixAt(i, _mat);
    } else {
      _mat.makeScale(0, 0, 0);
      this.rebarMesh.setMatrixAt(i, _mat);
    }

    // Spire sits on top of undamaged towers
    if (b.integrity > 0.65) {
      const spireH = 14 + (this.metaArr[i * 4 + 1] * 18);
      _pos.set(b.cx, h - 1.0, b.cz);
      _scale.set(1, spireH, 1);
      _mat.compose(_pos, _quat, _scale);
      this.spireMesh.setMatrixAt(i, _mat);
    } else {
      _mat.makeScale(0, 0, 0);
      this.spireMesh.setMatrixAt(i, _mat);
    }
  }

  public syncAllMatrices(): void {
    for (let i = 0; i < this.buildings.length; i++) {
      this.syncBuildingMatrix(i);
    }
    this.towerMesh.instanceMatrix.needsUpdate = true;
    this.rebarMesh.instanceMatrix.needsUpdate = true;
    this.spireMesh.instanceMatrix.needsUpdate = true;
  }

  public damageArea(
    center: THREE.Vector3,
    radius: number,
    amount: number,
    debrisPool: InstancedDebrisPool,
    injectBio = true
  ): number {
    let hitCount = 0;
    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i];
      const dx = b.cx - center.x;
      const dz = b.cz - center.z;
      const dist = Math.hypot(dx, dz) - Math.max(b.halfW, b.halfD);
      if (dist > radius) continue;

      hitCount++;
      const falloff = Math.max(0.15, 1.0 - Math.max(0, dist) / radius);
      const dmg = amount * falloff;
      const prevIntegrity = b.integrity;
      b.integrity = Math.max(0.0, b.integrity - dmg);
      if (b.integrity < 0.14 && !b.collapsed) {
        b.collapsed = true;
      }

      // Tilt away from blast
      if (Math.hypot(dx, dz) > 0.5) {
        const len = Math.hypot(dx, dz);
        b.tiltAxisX = -dz / len;
        b.tiltAxisZ = dx / len;
      }

      this.damageArr[i * 4] = b.integrity;
      this.damageArr[i * 4 + 2] = Math.min(1.0, this.damageArr[i * 4 + 2] + dmg * 2.2);
      this.damageDirty = true;
      this.collapseDirty = true;

      const crossedThreshold = prevIntegrity > 0.5 && b.integrity <= 0.5;
      if (this.flashCooldown <= 0 || crossedThreshold || b.collapsed) {
        _impactPt.set(b.cx, Math.min(b.currentHeight * 0.72, Math.max(12, center.y)), b.cz);
        const burstCount = b.collapsed ? 260 : crossedThreshold ? 180 : 65;
        debrisPool.spawnBurst(_impactPt, burstCount, 12, 46, Math.max(8, b.halfW * 0.9), 0.32, 0.55, 2.4);
        this.onCollapseBurst?.(_impactPt, b.halfW * 1.4);
        this.flashCooldown = 0.08;
      }

      if (injectBio && this.infectionImpactCb) {
        this.infectionImpactCb(b.cx, b.cz, b.halfW * 1.65, 0.45 + dmg * 0.55);
      }
    }
    return hitCount;
  }

  public addInfectionNear(x: number, z: number, radius: number, amount: number): void {
    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i];
      const d = Math.hypot(b.cx - x, b.cz - z);
      if (d < radius + Math.max(b.halfW, b.halfD)) {
        b.infection = Math.min(1.0, b.infection + amount * (1.0 - Math.min(1, d / (radius + 25))));
        this.damageArr[i * 4 + 1] = b.infection;
        this.damageDirty = true;
      }
    }
  }

  public getCollapsePct(): number {
    if (this.buildings.length === 0) return 0;
    let totalDmg = 0;
    for (let i = 0; i < this.buildings.length; i++) {
      totalDmg += 1.0 - this.buildings[i].integrity;
    }
    return Math.round((totalDmg / this.buildings.length) * 100);
  }

  public getMostInfectedRuins(outList: BuildingBounds[], maxCount: number): number {
    let count = 0;
    for (let i = 0; i < this.buildings.length && count < maxCount; i++) {
      const b = this.buildings[i];
      if (b.integrity < 0.72 || b.infection > 0.28) {
        outList[count++] = b;
      }
    }
    return count;
  }

  /**
   * Fast AABB wall-clamp query used by Omega-Hydra's 12 FABRIK climbing legs.
   */
  public findNearestWallClamp(px: number, py: number, pz: number, maxReach: number, out: RaycastHitInfo): boolean {
    let bestDist = maxReach;
    let found = false;

    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i];
      if (b.currentHeight < 10) continue;
      if (py > b.currentHeight - 2) continue;

      const minX = b.cx - b.halfW;
      const maxX = b.cx + b.halfW;
      const minZ = b.cz - b.halfD;
      const maxZ = b.cz + b.halfD;

      // Quick reject
      if (px < minX - maxReach || px > maxX + maxReach || pz < minZ - maxReach || pz > maxZ + maxReach) {
        continue;
      }

      const clampedX = Math.max(minX, Math.min(maxX, px));
      const clampedZ = Math.max(minZ, Math.min(maxZ, pz));
      const dx = px - clampedX;
      const dz = pz - clampedZ;
      const dist = Math.hypot(dx, dz);

      if (dist > 0.001 && dist < bestDist) {
        bestDist = dist;
        out.point.set(clampedX, Math.max(2, Math.min(b.currentHeight - 4, py)), clampedZ);
        out.normal.set(dx / dist, 0, dz / dist);
        out.buildingId = b.id;
        out.hitWall = true;
        found = true;
      }
    }
    return found;
  }

  public update(simDt: number, totalTime: number): void {
    this.towerMaterial.uniforms.uTime.value = totalTime;
    this.rebarMaterial.uniforms.uTime.value = totalTime;
    (this.spireMesh.material as THREE.ShaderMaterial).uniforms.uTime.value = totalTime;

    if (this.flashCooldown > 0) {
      this.flashCooldown = Math.max(0, this.flashCooldown - simDt);
    }

    if (simDt <= 0) return;

    let anyMatrixChanged = false;
    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i];
      const targetHeight = b.collapsed
        ? Math.max(9.5, b.baseHeight * 0.14)
        : Math.max(12, b.baseHeight * (0.28 + b.integrity * 0.72));
      const targetTilt = (1.0 - b.integrity) * (b.collapsed ? 0.24 : 0.14);

      if (Math.abs(b.currentHeight - targetHeight) > 0.05 || Math.abs(b.tiltAngle - targetTilt) > 0.001) {
        const lerpRate = Math.min(1, simDt * (b.collapsed ? 2.4 : 3.2));
        b.currentHeight += (targetHeight - b.currentHeight) * lerpRate;
        b.tiltAngle += (targetTilt - b.tiltAngle) * lerpRate;
        this.syncBuildingMatrix(i);
        anyMatrixChanged = true;
      }

      if (this.damageArr[i * 4 + 2] > 0.004) {
        this.damageArr[i * 4 + 2] = Math.max(0, this.damageArr[i * 4 + 2] - simDt * 0.65);
        this.damageDirty = true;
      }
    }

    if (anyMatrixChanged || this.collapseDirty) {
      this.towerMesh.instanceMatrix.needsUpdate = true;
      this.rebarMesh.instanceMatrix.needsUpdate = true;
      this.spireMesh.instanceMatrix.needsUpdate = true;
      this.collapseDirty = false;
    }
    if (this.damageDirty) {
      this.damageAttr.needsUpdate = true;
      this.damageDirty = false;
    }
  }

  public rebuildCity(): void {
    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i];
      b.integrity = 1.0;
      b.collapsed = false;
      b.currentHeight = b.baseHeight;
      b.tiltAngle = 0.0;
      b.infection = 0.0;
      this.damageArr[i * 4] = 1.0;
      this.damageArr[i * 4 + 1] = 0.0;
      this.damageArr[i * 4 + 2] = 0.0;
      this.damageArr[i * 4 + 3] = 0.0;
    }
    this.damageAttr.needsUpdate = true;
    this.syncAllMatrices();
  }

  public dispose(): void {
    this.towerMesh.geometry.dispose();
    this.towerMaterial.dispose();
    this.rebarMesh.geometry.dispose();
    this.rebarMaterial.dispose();
    this.spireMesh.geometry.dispose();
    (this.spireMesh.material as THREE.Material).dispose();
  }
}
