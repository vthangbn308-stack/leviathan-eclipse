import * as THREE from 'three';
import { LAYER_OPAQUE } from '../core/Engine';
import type { ProceduralTextureBank } from '../core/ProceduralTextureBank';

const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _mat = new THREE.Matrix4();
const _up = new THREE.Vector3(0, 1, 0);
const _velDir = new THREE.Vector3();
const _euler = new THREE.Euler();
const _qSpin = new THREE.Quaternion();

export class InstancedDebrisPool {
  public readonly mesh: THREE.InstancedMesh;
  public readonly maxCount: number;
  private activeLimit: number;
  private writeCursor = 0;

  private readonly px: Float32Array;
  private readonly py: Float32Array;
  private readonly pz: Float32Array;
  private readonly vx: Float32Array;
  private readonly vy: Float32Array;
  private readonly vz: Float32Array;
  private readonly rx: Float32Array;
  private readonly ry: Float32Array;
  private readonly rz: Float32Array;
  private readonly avx: Float32Array;
  private readonly avy: Float32Array;
  private readonly avz: Float32Array;
  private readonly life: Float32Array;
  private readonly maxLife: Float32Array;
  private readonly baseScale: Float32Array;
  private readonly kindAttr: THREE.InstancedBufferAttribute;
  private readonly heatAttr: THREE.InstancedBufferAttribute;
  private readonly kindArr: Float32Array;
  private readonly heatArr: Float32Array;

  private suctionActive = false;
  private readonly suctionOrigin = new THREE.Vector3();
  private suctionStrength = 0;

  constructor(maxCount: number, textures: ProceduralTextureBank) {
    this.maxCount = maxCount;
    this.activeLimit = maxCount;

    const geo = new THREE.BoxGeometry(1, 1.4, 0.55);
    // Slight taper to produce jagged concrete/glass shards instead of plain cubes
    const posAttr = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < posAttr.count; i++) {
      const y = posAttr.getY(i);
      const x = posAttr.getX(i);
      const z = posAttr.getZ(i);
      if (y > 0) {
        posAttr.setX(i, x * 0.55);
        posAttr.setZ(i, z * 0.45);
      } else {
        posAttr.setX(i, x * (0.85 + (i % 3) * 0.14));
      }
    }
    geo.computeVertexNormals();

    this.kindArr = new Float32Array(maxCount);
    this.heatArr = new Float32Array(maxCount);
    this.kindAttr = new THREE.InstancedBufferAttribute(this.kindArr, 1);
    this.heatAttr = new THREE.InstancedBufferAttribute(this.heatArr, 1);
    this.kindAttr.setUsage(THREE.DynamicDrawUsage);
    this.heatAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aShardKind', this.kindAttr);
    geo.setAttribute('aShardHeat', this.heatAttr);

    const mat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      toneMapped: false,
      uniforms: {
        uLutCrimson: { value: textures.lutPlasmaCrimson },
        uLutCyan: { value: textures.lutBioCyan }
      },
      vertexShader: /* glsl */ `
        in float aShardKind;
        in float aShardHeat;
        out vec3 vNormalW;
        out vec3 vPosW;
        out float vKind;
        out float vHeat;

        void main() {
          vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
          mat3 nMat = mat3(modelMatrix) * mat3(instanceMatrix);
          vNormalW = normalize(nMat * normal);
          vPosW = worldPos.xyz;
          vKind = aShardKind;
          vHeat = aShardHeat;
          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform sampler2D uLutCrimson;
        uniform sampler2D uLutCyan;
        in vec3 vNormalW;
        in vec3 vPosW;
        in float vKind;
        in float vHeat;
        out vec4 fragColor;

        void main() {
          vec3 N = normalize(vNormalW);
          vec3 V = normalize(cameraPosition - vPosW);
          vec3 L = normalize(vec3(0.35, 0.85, 0.4));
          float diff = max(dot(N, L), 0.0) * 0.65 + 0.25;
          float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0);

          vec3 col;
          if (vKind < 0.5) {
            // Dark moody concrete chunk with faint neon bounce
            col = vec3(0.05, 0.07, 0.11) * diff + vec3(0.03, 0.12, 0.18) * rim * 0.6;
            col += texture(uLutCrimson, vec2(clamp(vHeat, 0.0, 1.0), 0.5)).rgb * smoothstep(0.08, 0.85, vHeat) * 0.7;
          } else if (vKind < 1.5) {
            // Reflective cyber glass shard
            col = vec3(0.08, 0.18, 0.28) * diff + texture(uLutCyan, vec2(clamp(0.45 + vHeat * 0.5, 0.0, 1.0), 0.5)).rgb * (0.28 + rim * 0.9);
          } else {
            // Molten glowing rebar / ember shard
            col = texture(uLutCrimson, vec2(clamp(0.28 + vHeat * 0.72, 0.0, 1.0), 0.5)).rgb * (0.95 + vHeat * 0.45);
          }

          float fogFactor = 1.0 - exp(-pow(length(cameraPosition - vPosW) * 0.0028, 2.0));
          col = mix(col, vec3(0.024, 0.043, 0.10), clamp(fogFactor, 0.0, 1.0));
          fragColor = vec4(min(col, vec3(3.8)), 1.0);
        }
      `
    });

    this.mesh = new THREE.InstancedMesh(geo, mat, maxCount);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.layers.set(LAYER_OPAQUE);
    this.mesh.name = 'InstancedDebrisPool';

    this.px = new Float32Array(maxCount);
    this.py = new Float32Array(maxCount);
    this.pz = new Float32Array(maxCount);
    this.vx = new Float32Array(maxCount);
    this.vy = new Float32Array(maxCount);
    this.vz = new Float32Array(maxCount);
    this.rx = new Float32Array(maxCount);
    this.ry = new Float32Array(maxCount);
    this.rz = new Float32Array(maxCount);
    this.avx = new Float32Array(maxCount);
    this.avy = new Float32Array(maxCount);
    this.avz = new Float32Array(maxCount);
    this.life = new Float32Array(maxCount);
    this.maxLife = new Float32Array(maxCount);
    this.baseScale = new Float32Array(maxCount);

    _mat.makeScale(0, 0, 0);
    for (let i = 0; i < maxCount; i++) {
      this.mesh.setMatrixAt(i, _mat);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  public setActiveLimit(limit: number): void {
    this.activeLimit = Math.max(100, Math.min(this.maxCount, limit));
  }

  public setSuction(active: boolean, origin?: THREE.Vector3, strength = 0): void {
    this.suctionActive = active;
    if (origin) this.suctionOrigin.copy(origin);
    this.suctionStrength = strength;
  }

  public spawnBurst(
    origin: THREE.Vector3,
    count: number,
    speedMin: number,
    speedMax: number,
    spreadRadius = 8,
    moltenRatio = 0.25,
    scaleMin = 0.45,
    scaleMax = 2.0
  ): void {
    const n = Math.min(count, this.activeLimit);
    for (let i = 0; i < n; i++) {
      const idx = this.writeCursor;
      this.writeCursor = (this.writeCursor + 1) % this.activeLimit;

      const ang = Math.random() * Math.PI * 2;
      const rad = Math.random() * spreadRadius;
      const elev = Math.random() * spreadRadius * 0.8;

      this.px[idx] = origin.x + Math.cos(ang) * rad;
      this.py[idx] = Math.max(0.5, origin.y + (Math.random() - 0.35) * elev);
      this.pz[idx] = origin.z + Math.sin(ang) * rad;

      const spd = speedMin + Math.random() * (speedMax - speedMin);
      const outAng = ang + (Math.random() - 0.5) * 1.1;
      const upBias = 0.25 + Math.random() * 0.85;
      const invLen = 1 / Math.sqrt(1 + upBias * upBias);
      this.vx[idx] = Math.cos(outAng) * spd * invLen;
      this.vy[idx] = (0.35 + upBias) * spd * invLen;
      this.vz[idx] = Math.sin(outAng) * spd * invLen;

      this.rx[idx] = Math.random() * Math.PI * 2;
      this.ry[idx] = Math.random() * Math.PI * 2;
      this.rz[idx] = Math.random() * Math.PI * 2;
      this.avx[idx] = (Math.random() - 0.5) * 12;
      this.avy[idx] = (Math.random() - 0.5) * 12;
      this.avz[idx] = (Math.random() - 0.5) * 12;

      const ml = 3.2 + Math.random() * 5.2;
      this.life[idx] = ml;
      this.maxLife[idx] = ml;
      this.baseScale[idx] = scaleMin + Math.random() * (scaleMax - scaleMin);

      const roll = Math.random();
      if (roll < moltenRatio) {
        this.kindArr[idx] = 2.0; // molten rebar
        this.heatArr[idx] = 0.65 + Math.random() * 0.35;
      } else if (roll < moltenRatio + 0.42) {
        this.kindArr[idx] = 1.0; // reflective glass
        this.heatArr[idx] = 0.2 + Math.random() * 0.4;
      } else {
        this.kindArr[idx] = 0.0; // dark concrete
        this.heatArr[idx] = Math.random() * 0.35;
      }
    }
    this.kindAttr.needsUpdate = true;
    this.heatAttr.needsUpdate = true;
  }

  public update(simDt: number): void {
    if (simDt <= 0) return;
    const gravity = 38.0;
    const drag = Math.exp(-0.22 * simDt);
    let anyHeatChanged = false;

    for (let i = 0; i < this.activeLimit; i++) {
      const rem = this.life[i];
      if (rem <= 0) {
        continue;
      }

      const nextLife = rem - simDt;
      this.life[i] = nextLife;
      if (nextLife <= 0) {
        _mat.makeScale(0, 0, 0);
        this.mesh.setMatrixAt(i, _mat);
        continue;
      }

      let x = this.px[i];
      let y = this.py[i];
      let z = this.pz[i];
      let vx = this.vx[i];
      let vy = this.vy[i];
      let vz = this.vz[i];

      if (this.suctionActive && this.suctionStrength > 0.01) {
        const dx = this.suctionOrigin.x - x;
        const dy = this.suctionOrigin.y - y;
        const dz = this.suctionOrigin.z - z;
        const d2 = dx * dx + dy * dy + dz * dz + 16;
        const d = Math.sqrt(d2);
        if (d < 170) {
          const pull = (this.suctionStrength * 2600) / d2;
          vx += (dx / d) * pull * simDt;
          vy += (dy / d) * pull * simDt;
          vz += (dz / d) * pull * simDt;
          // Tangential swirl
          vx += (-dz / d) * pull * 0.38 * simDt;
          vz += (dx / d) * pull * 0.38 * simDt;
        }
      }

      vy -= gravity * simDt;
      vx *= drag;
      vy *= drag;
      vz *= drag;

      x += vx * simDt;
      y += vy * simDt;
      z += vz * simDt;

      if (y < 0.25) {
        y = 0.25;
        if (vy < -3.0) {
          vy = -vy * 0.36;
          vx *= 0.68;
          vz *= 0.68;
          this.avx[i] *= 0.72;
          this.avy[i] *= 0.72;
          this.avz[i] *= 0.72;
        } else {
          vy = 0;
          vx *= 0.85;
          vz *= 0.85;
        }
      }

      this.px[i] = x;
      this.py[i] = y;
      this.pz[i] = z;
      this.vx[i] = vx;
      this.vy[i] = vy;
      this.vz[i] = vz;

      this.rx[i] += this.avx[i] * simDt;
      this.ry[i] += this.avy[i] * simDt;
      this.rz[i] += this.avz[i] * simDt;

      // Cool molten shards slowly
      if (this.heatArr[i] > 0.01) {
        this.heatArr[i] = Math.max(0, this.heatArr[i] - simDt * 0.14);
        anyHeatChanged = true;
      }

      const lifeT = nextLife / this.maxLife[i];
      const shrink = lifeT < 0.2 ? lifeT / 0.2 : 1.0;
      const s = this.baseScale[i] * shrink;

      const speed = Math.sqrt(vx * vx + vy * vy + vz * vz);
      const stretch = 1.0 + Math.min(2.6, speed * 0.045);

      _pos.set(x, y, z);
      _euler.set(this.rx[i], this.ry[i], this.rz[i]);
      _qSpin.setFromEuler(_euler);

      if (speed > 8.0) {
        _velDir.set(vx / speed, vy / speed, vz / speed);
        _quat.setFromUnitVectors(_up, _velDir);
        _quat.slerp(_qSpin, 0.28);
      } else {
        _quat.copy(_qSpin);
      }

      _scale.set(s, s * stretch, s);
      _mat.compose(_pos, _quat, _scale);
      this.mesh.setMatrixAt(i, _mat);
    }

    this.mesh.instanceMatrix.needsUpdate = true;
    if (anyHeatChanged) {
      this.heatAttr.needsUpdate = true;
    }
  }

  public clear(): void {
    _mat.makeScale(0, 0, 0);
    for (let i = 0; i < this.maxCount; i++) {
      this.life[i] = 0;
      this.mesh.setMatrixAt(i, _mat);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  public dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
