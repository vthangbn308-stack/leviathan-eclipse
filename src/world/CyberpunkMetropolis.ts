import * as THREE from 'three';
import { CITY_BLOCK_SIZE, WORLD_HALF_EXTENT } from '../config/presets';
import { LAYER_OPAQUE, LAYER_VFX } from '../core/Engine';
import type { ProceduralTextureBank } from '../core/ProceduralTextureBank';
import { DestructibleBuildings } from './DestructibleBuildings';

function seededRand(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class CyberpunkMetropolis {
  public readonly group = new THREE.Group();
  public readonly buildings: DestructibleBuildings;
  public readonly roadMesh: THREE.Mesh;
  public readonly roadMaterial: THREE.ShaderMaterial;
  public readonly skyMesh: THREE.Mesh;
  public readonly rainMesh: THREE.InstancedMesh;
  public readonly rainMaterial: THREE.ShaderMaterial;
  public readonly signsMesh: THREE.InstancedMesh;
  public readonly signsMaterial: THREE.ShaderMaterial;
  public readonly fogSheets: THREE.InstancedMesh;
  public readonly fogMaterial: THREE.ShaderMaterial;
  public readonly trainMesh: THREE.InstancedMesh;
  public readonly trainMaterial: THREE.ShaderMaterial;
  public readonly lightPosUniform: THREE.Vector3[] = [];
  public readonly lightColUniform: THREE.Vector3[] = [];

  private activeRainCount = 3000;
  private readonly maxRainCount = 3600;
  private readonly fallbackBioTex: THREE.DataTexture;

  constructor(
    textures: ProceduralTextureBank,
    onInjectInfection?: (x: number, z: number, radius: number, amount: number) => void
  ) {
    for (let i = 0; i < 4; i++) {
      this.lightPosUniform.push(new THREE.Vector3(0, -100, 0));
      this.lightColUniform.push(new THREE.Vector3(0, 0, 0));
    }

    this.fallbackBioTex = new THREE.DataTexture(new Uint8Array([255, 0, 0, 255]), 1, 1, THREE.RGBAFormat);
    this.fallbackBioTex.needsUpdate = true;

    // 1. Destructible Skyscrapers
    this.buildings = new DestructibleBuildings(
      textures,
      this.lightPosUniform,
      this.lightColUniform,
      onInjectInfection
    );
    this.group.add(this.buildings.group);

    // 2. Wet-Asphalt Road Shader with Live Rain Ripples, Neon Reflections & Gray-Scott Bio-Infection
    const roadGeo = new THREE.PlaneGeometry(WORLD_HALF_EXTENT * 2.6, WORLD_HALF_EXTENT * 2.6, 1, 1);
    roadGeo.rotateX(-Math.PI / 2);

    this.roadMaterial = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      toneMapped: false,
      uniforms: {
        uTime: { value: 0 },
        uNoisePack: { value: textures.noisePackTex },
        uBioTex: { value: this.fallbackBioTex },
        uLutCyan: { value: textures.lutBioCyan },
        uLutViolet: { value: textures.lutVoidViolet },
        uBioHueShift: { value: 0 },
        uWorldHalf: { value: WORLD_HALF_EXTENT },
        uBlockSize: { value: CITY_BLOCK_SIZE },
        uPointLightPos: { value: this.lightPosUniform },
        uPointLightCol: { value: this.lightColUniform }
      },
      vertexShader: /* glsl */ `
        out vec3 vPosW;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vPosW = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform float uTime;
        uniform sampler2D uNoisePack;
        uniform sampler2D uBioTex;
        uniform sampler2D uLutCyan;
        uniform sampler2D uLutViolet;
        uniform float uBioHueShift;
        uniform float uWorldHalf;
        uniform float uBlockSize;
        uniform vec3 uPointLightPos[4];
        uniform vec3 uPointLightCol[4];
        in vec3 vPosW;
        out vec4 fragColor;

        float hash21(vec2 p) {
          p = fract(p * vec2(127.1, 311.7));
          p += dot(p, p + 34.5);
          return fract(p.x * p.y);
        }

        // Fast procedural concentric raindrop ripples across wet asphalt
        vec2 rainRippleNormal(vec2 xz, float t) {
          vec2 p = xz * 0.48;
          vec2 ip = floor(p);
          vec2 fp = fract(p) - 0.5;
          vec2 accum = vec2(0.0);

          for (int oy = -1; oy <= 1; oy++) {
            for (int ox = -1; ox <= 1; ox++) {
              vec2 nb = vec2(float(ox), float(oy));
              vec2 id = ip + nb;
              float rnd = hash21(id);
              float phase = fract(t * (0.65 + rnd * 0.55) + rnd);
              vec2 center = nb + (vec2(hash21(id + 3.1), hash21(id + 9.7)) - 0.5) * 0.65 - fp;
              float d = length(center);
              float ring = sin((d - phase * 1.15) * 28.0) * exp(-abs(d - phase * 1.15) * 10.0) * (1.0 - phase);
              accum += normalize(center + 0.0001) * ring;
            }
          }
          return accum * 0.14;
        }

        void main() {
          vec2 xz = vPosW.xz;
          vec3 V = normalize(cameraPosition - vPosW);
          float distCam = length(cameraPosition - vPosW);

          vec3 nPack = texture(uNoisePack, xz * 0.012).rgb;
          vec3 nFine = texture(uNoisePack, xz * 0.09).rgb;

          // Dark wet asphalt base
          float puddle = smoothstep(0.32, 0.72, nPack.r * 0.75 + nFine.r * 0.25);
          vec3 ripple = vec3(rainRippleNormal(xz, uTime), 0.0);
          vec3 N = normalize(vec3(ripple.x, 1.0, ripple.y));

          vec3 asphalt = mix(vec3(0.010, 0.014, 0.024), vec3(0.018, 0.024, 0.042), nFine.r);
          asphalt *= mix(1.0, 0.55, puddle);

          // Crisp lane grid lines and central plaza cyber sigil markings
          vec2 gridCell = abs(fract((xz + uBlockSize * 0.5) / uBlockSize) - 0.5) * uBlockSize;
          float inRoad = max(step(15.0, max(gridCell.x, gridCell.y)), step(length(xz), 46.0));
          float centerStripeX = smoothstep(0.32, 0.08, abs(gridCell.x - uBlockSize * 0.5)) * step(0.5, fract(xz.y * 0.18));
          float centerStripeZ = smoothstep(0.32, 0.08, abs(gridCell.y - uBlockSize * 0.5)) * step(0.5, fract(xz.x * 0.18));
          float plazaRing = smoothstep(0.55, 0.08, abs(length(xz) - 34.0)) + smoothstep(0.38, 0.08, abs(length(xz) - 21.0));
          vec3 roadMarks = vec3(0.18, 0.65, 0.85) * (centerStripeX + centerStripeZ) * 0.28 + vec3(0.12, 0.95, 1.15) * plazaRing * 0.45;
          vec3 col = asphalt + roadMarks * inRoad;

          // Blade Runner Wet-Asphalt Neon Reflections (synthetic horizon + skyscraper vertical light bands)
          vec3 R = reflect(-V, N);
          float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.2);
          float reflMask = mix(0.16, 0.92, puddle) * (0.28 + fresnel * 0.95);

          float angR = atan(R.z, R.x);
          float band1 = smoothstep(0.2, 0.92, sin(angR * 9.0 + R.x * 6.0));
          float band2 = smoothstep(0.35, 0.95, sin(angR * 13.0 - R.z * 7.5 + 1.4));
          float band3 = smoothstep(0.45, 0.98, sin(angR * 6.0 + R.y * 8.0 + 3.2));
          float reflElev = exp(-abs(R.y - 0.16) * 5.2);

          vec3 neonRefl =
            vec3(0.05, 0.68, 0.92) * band1 * 0.42 +
            vec3(0.88, 0.14, 0.56) * band2 * 0.34 +
            vec3(0.85, 0.46, 0.12) * band3 * 0.22;
          // Stretch subtle vertical reflections matching surrounding towers
          float puddleRippleGlint = smoothstep(0.08, 0.24, length(ripple.xy)) * 0.85;
          col += neonRefl * reflElev * reflMask + vec3(0.08, 0.48, 0.72) * puddleRippleGlint * reflMask * 0.38;

          // Subtle crack highlights
          float crack = 1.0 - smoothstep(0.015, 0.09, nFine.g);
          col += vec3(0.03, 0.09, 0.16) * crack * puddle * 0.5;

          // Live GPU Gray-Scott Bio-Infection Mycelium Veins
          vec2 bioUV = (xz + uWorldHalf) / (uWorldHalf * 2.0);
          vec4 bioS = texture(uBioTex, clamp(bioUV, 0.002, 0.998));
          float bioV = bioS.g;
          float bioEdge = smoothstep(0.08, 0.58, bioV);
          float veinDetail = texture(uNoisePack, xz * 0.065 + vec2(uTime * 0.008, -uTime * 0.006)).b;
          float pulse = 0.7 + 0.3 * sin(uTime * 3.8 + bioS.b * 8.0 + length(xz) * 0.04);
          float veinIntensity = bioEdge * (0.35 + 0.65 * smoothstep(0.28, 0.92, veinDetail)) * pulse;
          vec3 lutA = texture(uLutCyan, vec2(clamp(veinIntensity * 0.95, 0.0, 1.0), 0.5)).rgb;
          vec3 lutB = texture(uLutViolet, vec2(clamp(veinIntensity * 0.95, 0.0, 1.0), 0.5)).rgb;
          vec3 bioCol = mix(lutA, lutB, clamp(abs(uBioHueShift) * 1.65, 0.0, 1.0));
          col += bioCol * bioEdge * 1.15;

          // Dynamic pooled HDR combat PointLights (with wet specular!)
          for (int i = 0; i < 4; i++) {
            vec3 lp = uPointLightPos[i];
            vec3 lc = uPointLightCol[i];
            if (lc.r + lc.g + lc.b > 0.01) {
              vec3 toL = lp - vPosW;
              float d = length(toL);
              vec3 L = toL / max(d, 0.01);
              float att = 1.0 / (1.0 + d * d * 0.00038);
              float ndl = max(dot(N, L), 0.0);
              vec3 H = normalize(L + V);
              float spec = pow(max(dot(N, H), 0.0), mix(18.0, 72.0, puddle));
              col += min(lc * att * (ndl * 0.28 + spec * (0.45 + puddle * 0.95)) * 0.75, vec3(2.4));
            }
          }

          // Arena edge fade into deep night fog
          float edgeFade = smoothstep(uWorldHalf * 1.18, uWorldHalf * 0.85, max(abs(xz.x), abs(xz.y)));
          float fogFactor = 1.0 - exp(-pow(distCam * 0.0028, 2.0));
          vec3 fogCol = vec3(0.004, 0.009, 0.026);
          col = mix(fogCol, col, edgeFade);
          col = mix(col, fogCol, clamp(fogFactor, 0.0, 1.0));

          fragColor = vec4(min(col, vec3(3.6)), 1.0);
        }
      `
    });

    this.roadMesh = new THREE.Mesh(roadGeo, this.roadMaterial);
    this.roadMesh.layers.set(LAYER_OPAQUE);
    this.roadMesh.name = 'WetAsphaltRoad';
    this.group.add(this.roadMesh);

    // 3. Night Sky Dome with Distant Megastructure Horizon + Eclipsed Solar Corona
    const skyGeo = new THREE.SphereGeometry(720, 32, 20);
    const skyMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      side: THREE.BackSide,
      depthWrite: false,
      toneMapped: false,
      uniforms: {
        uTime: { value: 0 },
        uNoisePack: { value: textures.noisePackTex }
      },
      vertexShader: /* glsl */ `
        out vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform float uTime;
        uniform sampler2D uNoisePack;
        in vec3 vDir;
        out vec4 fragColor;

        void main() {
          vec3 d = normalize(vDir);
          float h = clamp(d.y, 0.0, 1.0);
          // Moody deep-obsidian overcast indigo smog rising to eclipse zenith (calibrated linear space)
          vec3 horizon = vec3(0.009, 0.016, 0.044);
          vec3 mid = vec3(0.003, 0.006, 0.018);
          vec3 zenith = vec3(0.001, 0.002, 0.007);
          vec3 col = mix(horizon, mid, smoothstep(0.0, 0.28, h));
          col = mix(col, zenith, smoothstep(0.22, 0.78, h));

          // Overcast storm clouds drifting
          vec2 cloudUV = d.xz / (h + 0.18) * 0.22 + vec2(uTime * 0.004, uTime * 0.002);
          float cloud = texture(uNoisePack, cloudUV).r;
          col += vec3(0.010, 0.018, 0.042) * cloud * smoothstep(0.02, 0.35, h) * 0.7;

          // Subtle cyan-magenta city light pollution glow
          float az = atan(d.z, d.x);
          float cityGlow = exp(-h * 7.5);
          col += mix(vec3(0.008, 0.048, 0.088), vec3(0.068, 0.012, 0.056), 0.5 + 0.5 * sin(az * 2.0 + 0.8)) * cityGlow * 0.65;

          // Namesake Solar Eclipse Corona high in the sky
          vec3 eclipseDir = normalize(vec3(-0.35, 0.44, -0.82));
          float ang = acos(clamp(dot(d, eclipseDir), -1.0, 1.0));
          float disc = smoothstep(0.072, 0.078, ang);
          float coronaRing = exp(-abs(ang - 0.080) * 38.0);
          float coronaOuter = exp(-max(ang - 0.078, 0.0) * 7.2) * disc;
          float flare = 0.78 + 0.22 * sin(atan(d.y - eclipseDir.y, d.x - eclipseDir.x) * 7.0 + uTime * 0.5);
          vec3 coronaCol = vec3(0.14, 0.68, 0.98) * coronaRing * 1.15 * flare + vec3(0.26, 0.08, 0.48) * coronaOuter * 0.35;
          col = col * mix(0.2, 1.0, disc) + coronaCol * disc;

          fragColor = vec4(col, 1.0);
        }
      `
    });
    this.skyMesh = new THREE.Mesh(skyGeo, skyMat);
    this.skyMesh.layers.set(LAYER_OPAQUE);
    this.skyMesh.name = 'EclipseSkyDome';
    this.group.add(this.skyMesh);

    // 4. Vertical Holographic Neon Billboards mounted on skyscraper flanks
    const signGeo = new THREE.PlaneGeometry(1, 1);
    const signCount = Math.min(180, this.buildings.buildings.length * 2);
    const signMeta = new Float32Array(signCount * 4);
    const rand = seededRand(88123);

    const signMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      side: THREE.DoubleSide,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
      uniforms: {
        uTime: { value: 0 },
        uNoisePack: { value: textures.noisePackTex }
      },
      vertexShader: /* glsl */ `
        in vec4 aSignMeta;
        out vec2 vUv;
        out vec4 vMeta;
        void main() {
          vUv = uv;
          vMeta = aSignMeta;
          gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform float uTime;
        uniform sampler2D uNoisePack;
        in vec2 vUv;
        in vec4 vMeta;
        out vec4 fragColor;

        float hash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }

        void main() {
          float seed = vMeta.x;
          float hueIdx = vMeta.y;
          // Glitch horizontal offset jitter
          float glitch = step(0.96, sin(uTime * 7.0 + seed * 33.0 + vUv.y * 12.0));
          vec2 uv = vec2(vUv.x + glitch * 0.06, vUv.y);

          // Border frame
          float frame = smoothstep(0.08, 0.02, min(min(uv.x, 1.0 - uv.x), min(uv.y * 2.5, (1.0 - uv.y) * 2.5)));
          // Procedural cyber glyph bars inside sign
          vec2 g = floor(vec2(uv.x * 5.0, uv.y * 14.0));
          vec2 gf = fract(vec2(uv.x * 5.0, uv.y * 14.0));
          float glyph = step(0.42, hash21(g + seed * 19.7)) * step(0.18, gf.x) * step(gf.x, 0.82) * step(0.16, gf.y) * step(gf.y, 0.84);
          // Scrolling scanlines
          float scan = 0.72 + 0.28 * sin(vUv.y * 95.0 - uTime * 8.0);
          float pulse = 0.78 + 0.22 * sin(uTime * 2.2 + seed * 11.0);

          vec3 baseCol = hueIdx < 0.34
            ? vec3(0.08, 1.45, 1.85)
            : (hueIdx < 0.68 ? vec3(1.75, 0.18, 0.92) : vec3(1.85, 0.85, 0.14));

          float alpha = clamp((frame * 0.8 + glyph * 0.65) * scan * pulse, 0.0, 1.0);
          if (alpha < 0.05) discard;
          // Subtle soft outer halo background
          vec3 col = baseCol * alpha + baseCol * 0.08;
          fragColor = vec4(col, alpha * 0.88);
        }
      `
    });
    this.signsMaterial = signMat;

    const dummy = new THREE.Object3D();
    let placedSigns = 0;
    const signMatrices: THREE.Matrix4[] = [];
    for (let i = 0; i < this.buildings.buildings.length && placedSigns < signCount; i++) {
      const b = this.buildings.buildings[i];
      if (b.baseHeight < 52) continue;
      const side = Math.floor(rand() * 4);
      const signW = 4.2 + rand() * 3.8;
      const signH = 14 + rand() * 20;
      const sy = Math.min(b.baseHeight - signH * 0.6 - 6, 18 + rand() * (b.baseHeight * 0.45));
      if (side === 0) {
        dummy.position.set(b.cx + b.halfW + 0.85, sy, b.cz + (rand() - 0.5) * b.halfD * 0.9);
        dummy.rotation.set(0, Math.PI / 2, 0);
      } else if (side === 1) {
        dummy.position.set(b.cx - b.halfW - 0.85, sy, b.cz + (rand() - 0.5) * b.halfD * 0.9);
        dummy.rotation.set(0, -Math.PI / 2, 0);
      } else if (side === 2) {
        dummy.position.set(b.cx + (rand() - 0.5) * b.halfW * 0.9, sy, b.cz + b.halfD + 0.85);
        dummy.rotation.set(0, 0, 0);
      } else {
        dummy.position.set(b.cx + (rand() - 0.5) * b.halfW * 0.9, sy, b.cz - b.halfD - 0.85);
        dummy.rotation.set(0, Math.PI, 0);
      }
      dummy.scale.set(signW, signH, 1);
      dummy.updateMatrix();
      signMatrices.push(dummy.matrix.clone());
      signMeta[placedSigns * 4] = rand();
      signMeta[placedSigns * 4 + 1] = rand();
      placedSigns++;
    }

    signGeo.setAttribute('aSignMeta', new THREE.InstancedBufferAttribute(signMeta.subarray(0, placedSigns * 4), 4));
    this.signsMesh = new THREE.InstancedMesh(signGeo, signMat, placedSigns);
    for (let i = 0; i < placedSigns; i++) {
      this.signsMesh.setMatrixAt(i, signMatrices[i]);
    }
    this.signsMesh.instanceMatrix.needsUpdate = true;
    this.signsMesh.layers.set(LAYER_VFX);
    this.signsMesh.frustumCulled = false;
    this.group.add(this.signsMesh);

    // 5. Elevated Transit Arches + Animated Neon Monorail Trains
    const archGroup = new THREE.Group();
    const archMat = new THREE.MeshStandardMaterial({
      color: 0x0b1120,
      roughness: 0.45,
      metalness: 0.85,
      emissive: 0x072638,
      emissiveIntensity: 0.65
    });
    const spanPositions = [-110, 110];
    for (let s = 0; s < spanPositions.length; s++) {
      const zPos = spanPositions[s];
      const beam = new THREE.Mesh(new THREE.BoxGeometry(360, 2.2, 5.2), archMat);
      beam.position.set(0, 28, zPos);
      beam.layers.set(LAYER_OPAQUE);
      archGroup.add(beam);

      const xPos = spanPositions[s];
      const beamZ = new THREE.Mesh(new THREE.BoxGeometry(5.2, 2.2, 360), archMat);
      beamZ.position.set(xPos, 36, 0);
      beamZ.layers.set(LAYER_OPAQUE);
      archGroup.add(beamZ);

      for (let p = -140; p <= 140; p += 70) {
        const pil1 = new THREE.Mesh(new THREE.BoxGeometry(2.6, 28, 3.2), archMat);
        pil1.position.set(p, 14, zPos);
        pil1.layers.set(LAYER_OPAQUE);
        archGroup.add(pil1);
      }
    }
    this.group.add(archGroup);

    const trainGeo = new THREE.BoxGeometry(28, 1.8, 2.4);
    this.trainMaterial = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      toneMapped: false,
      uniforms: { uTime: { value: 0 } },
      vertexShader: /* glsl */ `
        uniform float uTime;
        out vec2 vUv;
        void main() {
          vUv = uv;
          float id = float(gl_InstanceID);
          float track = mod(id, 4.0);
          float dir = mod(id, 2.0) < 0.5 ? 1.0 : -1.0;
          float speed = 42.0 + id * 7.5;
          float along = mod(uTime * speed * dir + id * 91.0 + 220.0, 440.0) - 220.0;
          vec3 wp = position;
          if (track < 2.0) {
            wp.x += along;
            wp.y += 29.8;
            wp.z += (track < 1.0 ? -110.0 : 110.0);
          } else {
            wp = vec3(position.z + (track < 3.0 ? -110.0 : 110.0), position.y + 37.8, position.x + along);
          }
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        in vec2 vUv;
        out vec4 fragColor;
        void main() {
          float glow = smoothstep(0.15, 0.85, sin(vUv.x * 26.0) * 0.5 + 0.5);
          vec3 col = mix(vec3(0.08, 0.95, 1.35), vec3(1.55, 0.35, 0.95), glow);
          fragColor = vec4(col, 1.0);
        }
      `
    });
    this.trainMesh = new THREE.InstancedMesh(trainGeo, this.trainMaterial, 8);
    this.trainMesh.layers.set(LAYER_OPAQUE);
    this.trainMesh.frustumCulled = false;
    this.group.add(this.trainMesh);

    // 6. Volumetric Street Fog Drift Sheets
    const fogGeo = new THREE.PlaneGeometry(140, 32);
    const fogData = new Float32Array(28 * 4);
    for (let i = 0; i < 28; i++) {
      fogData[i * 4] = (rand() - 0.5) * 320;
      fogData[i * 4 + 1] = 8 + rand() * 14;
      fogData[i * 4 + 2] = (rand() - 0.5) * 320;
      fogData[i * 4 + 3] = rand() * Math.PI * 2;
    }
    fogGeo.setAttribute('aFogPos', new THREE.InstancedBufferAttribute(fogData, 4));
    this.fogMaterial = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
      uniforms: {
        uTime: { value: 0 },
        uNoisePack: { value: textures.noisePackTex }
      },
      vertexShader: /* glsl */ `
        in vec4 aFogPos;
        uniform float uTime;
        out vec2 vUv;
        out float vSeed;
        void main() {
          vUv = uv;
          vSeed = aFogPos.w;
          float c = cos(aFogPos.w);
          float s = sin(aFogPos.w);
          vec3 wp = vec3(
            position.x * c - position.z * s + aFogPos.x,
            position.y + aFogPos.y,
            position.x * s + position.z * c + aFogPos.z
          );
          wp.x += sin(uTime * 0.08 + aFogPos.w) * 18.0;
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform float uTime;
        uniform sampler2D uNoisePack;
        in vec2 vUv;
        in float vSeed;
        out vec4 fragColor;
        void main() {
          float n = texture(uNoisePack, vUv * vec2(1.4, 1.0) + vec2(uTime * 0.015 + vSeed, 0.0)).r;
          float edgeX = sin(vUv.x * 3.14159);
          float edgeY = sin(vUv.y * 3.14159);
          float alpha = edgeX * edgeX * edgeY * n * 0.14;
          vec3 col = mix(vec3(0.04, 0.16, 0.28), vec3(0.18, 0.06, 0.24), sin(vSeed) * 0.5 + 0.5);
          fragColor = vec4(col, alpha);
        }
      `
    });
    this.fogSheets = new THREE.InstancedMesh(fogGeo, this.fogMaterial, 28);
    this.fogSheets.layers.set(LAYER_VFX);
    this.fogSheets.frustumCulled = false;
    this.group.add(this.fogSheets);

    // 7. 3,000+ GPU Falling Rain Streaks
    const rainGeo = new THREE.PlaneGeometry(0.11, 6.2);
    const rainSeeds = new Float32Array(this.maxRainCount * 4);
    for (let i = 0; i < this.maxRainCount; i++) {
      rainSeeds[i * 4] = (rand() - 0.5) * 280;
      rainSeeds[i * 4 + 1] = rand() * 165;
      rainSeeds[i * 4 + 2] = (rand() - 0.5) * 280;
      rainSeeds[i * 4 + 3] = 0.7 + rand() * 0.65;
    }
    rainGeo.setAttribute('aRainSeed', new THREE.InstancedBufferAttribute(rainSeeds, 4));
    this.rainMaterial = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
      uniforms: {
        uTime: { value: 0 },
        uCamPos: { value: new THREE.Vector3() }
      },
      vertexShader: /* glsl */ `
        in vec4 aRainSeed;
        uniform float uTime;
        uniform vec3 uCamPos;
        out vec2 vUv;
        out float vBright;
        void main() {
          vUv = uv;
          float speed = 92.0 * aRainSeed.w;
          float rx = mod(aRainSeed.x - uCamPos.x + 140.0, 280.0) - 140.0 + uCamPos.x;
          float rz = mod(aRainSeed.z - uCamPos.z + 140.0, 280.0) - 140.0 + uCamPos.z;
          float ry = mod(aRainSeed.y - uTime * speed + 165.0, 165.0);

          // Wind slant + billboard facing camera XZ
          vec3 center = vec3(rx, ry, rz);
          vec3 toCam = normalize(vec3(uCamPos.x - rx, 0.0, uCamPos.z - rz));
          vec3 right = vec3(-toCam.z, 0.0, toCam.x);
          vec3 up = normalize(vec3(0.08, 1.0, 0.04));
          vec3 wp = center + right * position.x + up * position.y * aRainSeed.w;

          vBright = 0.25 + 0.35 * aRainSeed.w;
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        in vec2 vUv;
        in float vBright;
        out vec4 fragColor;
        void main() {
          float fade = sin(vUv.y * 3.14159);
          vec3 col = vec3(0.28, 0.62, 0.92) * fade * vBright;
          fragColor = vec4(col, fade * 0.42);
        }
      `
    });
    this.rainMesh = new THREE.InstancedMesh(rainGeo, this.rainMaterial, this.maxRainCount);
    this.rainMesh.count = this.activeRainCount;
    this.rainMesh.layers.set(LAYER_VFX);
    this.rainMesh.frustumCulled = false;
    this.group.add(this.rainMesh);

    // Subtle cool ambient hemisphere so silhouettes read sharply against deep blacks
    const hemi = new THREE.HemisphereLight(0x28568a, 0x0b101d, 0.55);
    this.group.add(hemi);
    const moon = new THREE.DirectionalLight(0x5daeff, 0.65);
    moon.position.set(-120, 220, 140);
    this.group.add(moon);
  }

  public setBioTexture(tex: THREE.Texture): void {
    this.roadMaterial.uniforms.uBioTex.value = tex;
    this.buildings.setBioTexture(tex);
  }

  public setBioHueShift(shift: number): void {
    this.roadMaterial.uniforms.uBioHueShift.value = shift;
    this.buildings.setBioHueShift(shift);
  }

  public setRainCount(count: number): void {
    this.activeRainCount = Math.max(200, Math.min(this.maxRainCount, count));
    this.rainMesh.count = this.activeRainCount;
  }

  public syncLights(lights: THREE.PointLight[]): void {
    for (let i = 0; i < 4; i++) {
      if (i < lights.length && lights[i].intensity > 0.01) {
        this.lightPosUniform[i].copy(lights[i].position);
        // Normalize physical candela spikes down to calibrated linear HDR range so bloom stays crisp (never whiteout!)
        const k = Math.min(2.2, lights[i].intensity * 0.0048);
        this.lightColUniform[i].set(lights[i].color.r * k, lights[i].color.g * k, lights[i].color.b * k);
      } else {
        this.lightColUniform[i].set(0, 0, 0);
      }
    }
  }

  public update(simDt: number, totalTime: number, cameraPos: THREE.Vector3): void {
    this.roadMaterial.uniforms.uTime.value = totalTime;
    (this.skyMesh.material as THREE.ShaderMaterial).uniforms.uTime.value = totalTime;
    this.signsMaterial.uniforms.uTime.value = totalTime;
    this.fogMaterial.uniforms.uTime.value = totalTime;
    this.trainMaterial.uniforms.uTime.value = totalTime;
    this.rainMaterial.uniforms.uTime.value = totalTime;
    this.rainMaterial.uniforms.uCamPos.value.copy(cameraPos);
    this.buildings.update(simDt, totalTime);
  }

  public rebuild(): void {
    this.buildings.rebuildCity();
  }

  public dispose(): void {
    this.buildings.dispose();
    this.roadMesh.geometry.dispose();
    this.roadMaterial.dispose();
    this.skyMesh.geometry.dispose();
    (this.skyMesh.material as THREE.Material).dispose();
    this.signsMesh.geometry.dispose();
    this.signsMaterial.dispose();
    this.fogSheets.geometry.dispose();
    this.fogMaterial.dispose();
    this.rainMesh.geometry.dispose();
    this.rainMaterial.dispose();
    this.trainMesh.geometry.dispose();
    this.trainMaterial.dispose();
    this.fallbackBioTex.dispose();
  }
}
