import * as THREE from 'three';
import type { BuildingBounds } from '../config/types';
import { LAYER_VFX } from '../core/Engine';
import type { ProceduralTextureBank } from '../core/ProceduralTextureBank';
import type { DestructibleBuildings } from '../world/DestructibleBuildings';

const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _mat = new THREE.Matrix4();
const _fwd = new THREE.Vector3();
const _up = new THREE.Vector3(0, 0, 1);

/**
 * Emergent Particle-Life bioluminescent micro-organisms erupting out of
 * infected ruins and chasing/intercepting low-flying Valkyrie drones.
 */
export class BioCritterSystem {
  public readonly mesh: THREE.InstancedMesh;
  public readonly maxCount: number;
  private activeCount: number;

  private readonly px: Float32Array;
  private readonly py: Float32Array;
  private readonly pz: Float32Array;
  private readonly vx: Float32Array;
  private readonly vy: Float32Array;
  private readonly vz: Float32Array;
  private readonly species: Uint8Array;
  private readonly speciesArr: Float32Array;
  private readonly speciesAttr: THREE.InstancedBufferAttribute;

  // 3x3 Particle-Life attraction/repulsion matrix
  private readonly matrix = new Float32Array([
    0.85, -0.35, 0.55,
    0.65, 0.45, -0.60,
    -0.45, 0.90, 0.30
  ]);

  private readonly ruinScratch: BuildingBounds[] = [];
  private spawnTimer = 0;
  private spawnCursor = 0;

  constructor(maxCount: number, textures: ProceduralTextureBank) {
    this.maxCount = maxCount;
    this.activeCount = Math.min(600, maxCount);

    // Tapered micro-organic spore dart silhouette
    const geo = new THREE.ConeGeometry(0.24, 1.45, 5);
    geo.rotateX(Math.PI / 2);

    this.speciesArr = new Float32Array(maxCount);
    this.speciesAttr = new THREE.InstancedBufferAttribute(this.speciesArr, 1);
    geo.setAttribute('aSpecies', this.speciesAttr);

    const mat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      toneMapped: false,
      uniforms: {
        uTime: { value: 0 },
        uLutCyan: { value: textures.lutBioCyan },
        uLutViolet: { value: textures.lutVoidViolet }
      },
      vertexShader: /* glsl */ `
        in float aSpecies;
        out float vSpecies;
        out float vLen;
        out vec3 vNormalW;
        void main() {
          vSpecies = aSpecies;
          vLen = position.z;
          vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
          vNormalW = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform float uTime;
        uniform sampler2D uLutCyan;
        uniform sampler2D uLutViolet;
        in float vSpecies;
        in float vLen;
        in vec3 vNormalW;
        out vec4 fragColor;
        void main() {
          float pulse = 0.65 + 0.35 * sin(uTime * 11.0 + vSpecies * 5.0 + vLen * 3.0);
          vec3 col;
          if (vSpecies < 0.5) {
            col = texture(uLutCyan, vec2(clamp(0.32 + pulse * 0.35, 0.0, 1.0), 0.5)).rgb * 0.36;
          } else if (vSpecies < 1.5) {
            col = vec3(0.08, 0.76, 0.38) * (0.55 + pulse * 0.35);
          } else {
            col = texture(uLutViolet, vec2(clamp(0.38 + pulse * 0.32, 0.0, 1.0), 0.5)).rgb * 0.38;
          }
          fragColor = vec4(min(col, vec3(1.15)), 1.0);
        }
      `
    });

    this.mesh = new THREE.InstancedMesh(geo, mat, maxCount);
    this.mesh.count = this.activeCount;
    this.mesh.layers.set(LAYER_VFX);
    this.mesh.frustumCulled = false;
    this.mesh.name = 'BioCritterSystem';

    this.px = new Float32Array(maxCount);
    this.py = new Float32Array(maxCount);
    this.pz = new Float32Array(maxCount);
    this.vx = new Float32Array(maxCount);
    this.vy = new Float32Array(maxCount);
    this.vz = new Float32Array(maxCount);
    this.species = new Uint8Array(maxCount);

    for (let i = 0; i < maxCount; i++) {
      const ang = Math.random() * Math.PI * 2;
      const rad = 18 + Math.random() * 88;
      this.px[i] = Math.cos(ang) * rad;
      this.py[i] = 3 + Math.random() * 34;
      this.pz[i] = Math.sin(ang) * rad;
      this.vx[i] = (Math.random() - 0.5) * 16;
      this.vy[i] = (Math.random() - 0.5) * 6;
      this.vz[i] = (Math.random() - 0.5) * 16;
      const sp = i % 3;
      this.species[i] = sp;
      this.speciesArr[i] = sp;
    }
    this.speciesAttr.needsUpdate = true;
  }

  public setActiveCount(count: number): void {
    this.activeCount = Math.max(40, Math.min(this.maxCount, count));
    this.mesh.count = this.activeCount;
  }

  public mutateRules(): void {
    for (let i = 0; i < 9; i++) {
      this.matrix[i] = (Math.random() * 2 - 1) * 1.1;
    }
  }

  public spawnBurst(origin: THREE.Vector3, count: number): void {
    const n = Math.min(count, this.activeCount);
    for (let i = 0; i < n; i++) {
      const idx = this.spawnCursor % this.activeCount;
      this.spawnCursor++;
      const a = Math.random() * Math.PI * 2;
      this.px[idx] = origin.x + Math.cos(a) * (2 + Math.random() * 10);
      this.py[idx] = Math.max(2, origin.y + Math.random() * 14);
      this.pz[idx] = origin.z + Math.sin(a) * (2 + Math.random() * 10);
      this.vx[idx] = Math.cos(a) * (12 + Math.random() * 18);
      this.vy[idx] = 8 + Math.random() * 16;
      this.vz[idx] = Math.sin(a) * (12 + Math.random() * 18);
    }
  }

  public update(
    simDt: number,
    totalTime: number,
    buildings: DestructibleBuildings,
    swarmTargetPos: THREE.Vector3
  ): void {
    (this.mesh.material as THREE.ShaderMaterial).uniforms.uTime.value = totalTime;
    if (simDt <= 0) return;

    const dt = Math.min(0.035, simDt);
    this.spawnTimer += dt;
    if (this.spawnTimer > 0.32) {
      this.spawnTimer = 0;
      const ruinCount = buildings.getMostInfectedRuins(this.ruinScratch, 12);
      if (ruinCount > 0) {
        const b = this.ruinScratch[Math.floor(Math.random() * ruinCount)];
        _pos.set(b.cx, Math.min(b.currentHeight * 0.4, 24), b.cz);
        this.spawnBurst(_pos, 10);
      }
    }

    const n = this.activeCount;
    // Sample up to 16 neighbors in a stride window for O(n) Particle-Life feel with zero lag
    const stride = Math.max(1, Math.floor(n / 18));
    const drag = Math.exp(-1.15 * dt);

    for (let i = 0; i < n; i++) {
      const xi = this.px[i];
      const yi = this.py[i];
      const zi = this.pz[i];
      const si = this.species[i] * 3;

      let fx = 0;
      let fy = 0;
      let fz = 0;

      for (let j = i % stride; j < n; j += stride) {
        if (i === j) continue;
        const dx = this.px[j] - xi;
        const dy = this.py[j] - yi;
        const dz = this.pz[j] - zi;
        const d2 = dx * dx + dy * dy + dz * dz + 1.5;
        if (d2 > 2200) continue;
        const d = Math.sqrt(d2);
        let force: number;
        if (d < 5.5) {
          force = -28.0 / d; // core repulsion
        } else {
          force = this.matrix[si + this.species[j]] * 22.0 * (1.0 - d / 47.0);
        }
        fx += (dx / d) * force;
        fy += (dy / d) * force * 0.55;
        fz += (dz / d) * force;
      }

      // Loose attraction toward active combat front (intercepts low-flying drones)
      const tx = swarmTargetPos.x - xi;
      const ty = (24 + Math.sin(totalTime * 1.4 + i) * 14) - yi;
      const tz = swarmTargetPos.z - zi;
      const td = Math.hypot(tx, tz) + 1.0;
      fx += (tx / td) * 8.5 - (tz / td) * 5.0;
      fy += ty * 0.45;
      fz += (tz / td) * 8.5 + (tx / td) * 5.0;

      let vx = (this.vx[i] + fx * dt) * drag;
      let vy = (this.vy[i] + fy * dt) * drag;
      let vz = (this.vz[i] + fz * dt) * drag;

      const spd = Math.hypot(vx, vy, vz);
      if (spd > 44) {
        const k = 44 / spd;
        vx *= k;
        vy *= k;
        vz *= k;
      }

      let nx = xi + vx * dt;
      let ny = yi + vy * dt;
      let nz = zi + vz * dt;
      if (ny < 2.2) {
        ny = 2.2;
        vy = Math.abs(vy) * 0.7;
      } else if (ny > 110) {
        ny = 110;
        vy = -Math.abs(vy) * 0.5;
      }

      this.px[i] = nx;
      this.py[i] = ny;
      this.pz[i] = nz;
      this.vx[i] = vx;
      this.vy[i] = vy;
      this.vz[i] = vz;

      _pos.set(nx, ny, nz);
      if (spd > 0.5) {
        _fwd.set(vx / spd, vy / spd, vz / spd);
        _quat.setFromUnitVectors(_up, _fwd);
      } else {
        _quat.identity();
      }
      const s = 0.85 + 0.35 * Math.sin(totalTime * 8.0 + i * 0.7);
      _scale.set(s, s, s * (1.0 + Math.min(1.4, spd * 0.025)));
      _mat.compose(_pos, _quat, _scale);
      this.mesh.setMatrixAt(i, _mat);
    }

    this.mesh.instanceMatrix.needsUpdate = true;
  }

  public dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
