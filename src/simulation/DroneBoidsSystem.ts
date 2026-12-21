import * as THREE from 'three';
import { LAYER_OPAQUE, LAYER_VFX } from '../core/Engine';
import type { DestructibleBuildings } from '../world/DestructibleBuildings';

const HASH_GRID = 24;
const HASH_SIZE = HASH_GRID * HASH_GRID;
const CELL_SPAN = 420 / HASH_GRID;
const MAX_TRACERS = 260;

const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _mat = new THREE.Matrix4();
const _fwd = new THREE.Vector3();
const _up = new THREE.Vector3(0, 0, 1);
const _rollQ = new THREE.Quaternion();

function buildDeltaDroneGeometry(): THREE.BufferGeometry {
  // Sleek articulated delta-wing combat drone (not a flat triangle!)
  const positions = new Float32Array([
    // Nose cone top-left
    0, 0.25, 2.1, -1.65, -0.08, -1.25, 0, 0.48, -0.65,
    // Nose cone top-right
    0, 0.25, 2.1, 0, 0.48, -0.65, 1.65, -0.08, -1.25,
    // Belly
    0, 0.25, 2.1, 1.65, -0.08, -1.25, -1.65, -0.08, -1.25,
    // Rear engine cowl left
    -1.65, -0.08, -1.25, 0, -0.18, -1.6, 0, 0.48, -0.65,
    // Rear engine cowl right
    1.65, -0.08, -1.25, 0, 0.48, -0.65, 0, -0.18, -1.6,
    // Vertical stabilizer fins
    -0.8, 0.1, -0.6, -1.05, 0.72, -1.3, -0.55, 0.12, -1.35,
    0.8, 0.1, -0.6, 0.55, 0.12, -1.35, 1.05, 0.72, -1.3
  ]);
  const uvs = new Float32Array((positions.length / 3) * 2);
  for (let i = 0; i < positions.length / 3; i++) {
    uvs[i * 2] = (positions[i * 3] + 1.65) / 3.3;
    uvs[i * 2 + 1] = (positions[i * 3 + 2] + 1.6) / 3.7;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

export class DroneBoidsSystem {
  public readonly group = new THREE.Group();
  public readonly mesh: THREE.InstancedMesh;
  public readonly tracerMesh: THREE.InstancedMesh;
  public readonly maxCount: number;
  public activeCount: number;

  private readonly px: Float32Array;
  private readonly py: Float32Array;
  private readonly pz: Float32Array;
  private readonly vx: Float32Array;
  private readonly vy: Float32Array;
  private readonly vz: Float32Array;
  private readonly state: Uint8Array; // 0 = alive, 1 = crashing spiral
  private readonly stateArr: Float32Array;
  private readonly stateAttr: THREE.InstancedBufferAttribute;

  // Flat linked-list Spatial Hash Grid (zero heap allocations per frame!)
  private readonly cellHead = new Int32Array(HASH_SIZE);
  private readonly nextNode: Int32Array;

  // Instanced laser tracer pool
  private readonly tpx = new Float32Array(MAX_TRACERS);
  private readonly tpy = new Float32Array(MAX_TRACERS);
  private readonly tpz = new Float32Array(MAX_TRACERS);
  private readonly tvx = new Float32Array(MAX_TRACERS);
  private readonly tvy = new Float32Array(MAX_TRACERS);
  private readonly tvz = new Float32Array(MAX_TRACERS);
  private readonly tLife = new Float32Array(MAX_TRACERS);
  private tracerCursor = 0;

  private fireTimer = 0;
  private crashCount = 0;
  private fpvIndex = 0;

  constructor(maxCount = 5000) {
    this.maxCount = maxCount;
    this.activeCount = Math.min(2500, maxCount);

    const droneGeo = buildDeltaDroneGeometry();
    this.stateArr = new Float32Array(maxCount);
    this.stateAttr = new THREE.InstancedBufferAttribute(this.stateArr, 1);
    this.stateAttr.setUsage(THREE.DynamicDrawUsage);
    droneGeo.setAttribute('aDroneState', this.stateAttr);

    const droneMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      toneMapped: false,
      uniforms: {
        uTime: { value: 0 }
      },
      vertexShader: /* glsl */ `
        in float aDroneState;
        out vec2 vUv;
        out vec3 vNormalW;
        out float vState;
        void main() {
          vUv = uv;
          vState = aDroneState;
          vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
          vNormalW = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform float uTime;
        in vec2 vUv;
        in vec3 vNormalW;
        in float vState;
        out vec4 fragColor;
        void main() {
          vec3 N = normalize(vNormalW);
          float rim = 1.0 - abs(N.y);
          vec3 hull = vec3(0.035, 0.052, 0.095) + vec3(0.04, 0.14, 0.22) * rim;
          float thruster = smoothstep(0.28, 0.0, vUv.y) * smoothstep(0.28, 0.0, abs(vUv.x - 0.5));
          float wingtip = smoothstep(0.38, 0.5, abs(vUv.x - 0.5)) * smoothstep(0.3, 0.1, vUv.y);
          float blink = step(0.45, fract(uTime * 3.0 + vUv.x));

          vec3 col = hull;
          if (vState < 0.5) {
            col += vec3(0.08, 0.68, 0.96) * thruster;
            col += vec3(0.95, 0.14, 0.34) * wingtip * blink * 0.55;
          } else {
            // Burning crashing drone
            col += vec3(1.55, 0.42, 0.08) * (0.45 + thruster * 0.95);
          }
          fragColor = vec4(min(col, vec3(1.35)), 1.0);
        }
      `
    });

    this.mesh = new THREE.InstancedMesh(droneGeo, droneMat, maxCount);
    this.mesh.count = this.activeCount;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.layers.set(LAYER_OPAQUE);
    this.mesh.frustumCulled = false;
    this.mesh.name = 'ValkyrieDroneSwarm';

    // Laser tracer bolts
    const tracerGeo = new THREE.BoxGeometry(0.14, 0.14, 8.5);
    const tracerMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
      vertexShader: /* glsl */ `
        out vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        in vec2 vUv;
        out vec4 fragColor;
        void main() {
          float tip = smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.75, vUv.y);
          vec3 col = mix(vec3(0.12, 0.95, 1.35), vec3(1.45, 1.85, 2.1), tip * 0.55);
          fragColor = vec4(col, 0.86);
        }
      `
    });
    this.tracerMesh = new THREE.InstancedMesh(tracerGeo, tracerMat, MAX_TRACERS);
    this.tracerMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.tracerMesh.layers.set(LAYER_VFX);
    this.tracerMesh.frustumCulled = false;
    this.tracerMesh.name = 'DroneLaserTracers';

    this.group.add(this.mesh);
    this.group.add(this.tracerMesh);

    this.px = new Float32Array(maxCount);
    this.py = new Float32Array(maxCount);
    this.pz = new Float32Array(maxCount);
    this.vx = new Float32Array(maxCount);
    this.vy = new Float32Array(maxCount);
    this.vz = new Float32Array(maxCount);
    this.state = new Uint8Array(maxCount);
    this.nextNode = new Int32Array(maxCount);

    for (let i = 0; i < maxCount; i++) {
      this.respawnDrone(i, true);
    }

    _mat.makeScale(0, 0, 0);
    for (let i = 0; i < MAX_TRACERS; i++) {
      this.tracerMesh.setMatrixAt(i, _mat);
    }
    this.tracerMesh.instanceMatrix.needsUpdate = true;
  }

  private respawnDrone(i: number, spread = false): void {
    const a = Math.random() * Math.PI * 2;
    const r = spread ? 35 + Math.random() * 140 : 155 + Math.random() * 45;
    this.px[i] = Math.cos(a) * r;
    this.py[i] = 28 + Math.random() * 98;
    this.pz[i] = Math.sin(a) * r;
    const spd = 28 + Math.random() * 18;
    this.vx[i] = -Math.sin(a) * spd;
    this.vy[i] = (Math.random() - 0.5) * 6;
    this.vz[i] = Math.cos(a) * spd;
    this.state[i] = 0;
    this.stateArr[i] = 0;
  }

  public setActiveCount(count: number): void {
    this.activeCount = Math.max(100, Math.min(this.maxCount, count));
    this.mesh.count = this.activeCount;
    this.fpvIndex = this.fpvIndex % this.activeCount;
  }

  public applyEMPShockwave(origin: THREE.Vector3, radius: number, downRatio = 0.72): number {
    let hit = 0;
    const r2 = radius * radius;
    for (let i = 0; i < this.activeCount; i++) {
      if (this.state[i] !== 0) continue;
      const dx = this.px[i] - origin.x;
      const dy = this.py[i] - origin.y;
      const dz = this.pz[i] - origin.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < r2 && Math.random() < downRatio) {
        this.state[i] = 1;
        this.stateArr[i] = 1.0;
        const d = Math.sqrt(d2) + 1.0;
        this.vx[i] += (dx / d) * 32;
        this.vy[i] += 10 - Math.random() * 16;
        this.vz[i] += (dz / d) * 32;
        hit++;
      }
    }
    if (hit > 0) this.stateAttr.needsUpdate = true;
    return hit;
  }

  public getLiveDroneCount(): number {
    return Math.max(0, this.activeCount - this.crashCount);
  }

  public getLiveDronePose(posOut: THREE.Vector3, fwdOut: THREE.Vector3): boolean {
    if (this.state[this.fpvIndex] !== 0) {
      for (let k = 0; k < 64; k++) {
        const idx = (this.fpvIndex + k * 7 + 1) % this.activeCount;
        if (this.state[idx] === 0) {
          this.fpvIndex = idx;
          break;
        }
      }
    }
    const i = this.fpvIndex % this.activeCount;
    posOut.set(this.px[i], this.py[i], this.pz[i]);
    const spd = Math.hypot(this.vx[i], this.vy[i], this.vz[i]) + 0.001;
    fwdOut.set(this.vx[i] / spd, this.vy[i] / spd, this.vz[i] / spd);
    return this.state[i] === 0;
  }

  private fireTracer(i: number, target: THREE.Vector3): void {
    const k = this.tracerCursor;
    this.tracerCursor = (this.tracerCursor + 1) % MAX_TRACERS;
    const x = this.px[i];
    const y = this.py[i];
    const z = this.pz[i];
    const tx = target.x + (Math.random() - 0.5) * 20;
    const ty = target.y + (Math.random() - 0.5) * 18;
    const tz = target.z + (Math.random() - 0.5) * 20;
    const dx = tx - x;
    const dy = ty - y;
    const dz = tz - z;
    const len = Math.hypot(dx, dy, dz) + 0.001;
    const spd = 295;
    this.tpx[k] = x;
    this.tpy[k] = y;
    this.tpz[k] = z;
    this.tvx[k] = (dx / len) * spd;
    this.tvy[k] = (dy / len) * spd;
    this.tvz[k] = (dz / len) * spd;
    this.tLife[k] = 0.55;
  }

  public update(
    simDt: number,
    totalTime: number,
    kaijuTarget: THREE.Vector3,
    buildings: DestructibleBuildings,
    onCrashImpact?: (pos: THREE.Vector3) => void
  ): void {
    (this.mesh.material as THREE.ShaderMaterial).uniforms.uTime.value = totalTime;
    if (simDt <= 0) return;

    const dt = Math.min(0.033, simDt);
    const n = this.activeCount;

    // 1. Rebuild Spatial Hash Grid
    this.cellHead.fill(-1);
    for (let i = 0; i < n; i++) {
      const cx = Math.max(0, Math.min(HASH_GRID - 1, Math.floor((this.px[i] + 210) / CELL_SPAN)));
      const cz = Math.max(0, Math.min(HASH_GRID - 1, Math.floor((this.pz[i] + 210) / CELL_SPAN)));
      const cell = cz * HASH_GRID + cx;
      this.nextNode[i] = this.cellHead[cell];
      this.cellHead[cell] = i;
    }

    // 2. Boids Update with Building Avoidance & Tactical Strafe
    let crashing = 0;
    let stateChanged = false;
    const bList = buildings.buildings;

    this.fireTimer += dt;
    const shouldFire = this.fireTimer > 0.038;
    if (shouldFire) this.fireTimer = 0;
    let firedThisFrame = 0;

    for (let i = 0; i < n; i++) {
      let x = this.px[i];
      let y = this.py[i];
      let z = this.pz[i];
      let vx = this.vx[i];
      let vy = this.vy[i];
      let vz = this.vz[i];

      if (this.state[i] === 1) {
        // Spiral crash state
        crashing++;
        vy -= 42.0 * dt;
        const spin = Math.cos(totalTime * 14.0 + i) * 18.0;
        vx += spin * dt;
        vz += Math.sin(totalTime * 14.0 + i) * 18.0 * dt;
        x += vx * dt;
        y += vy * dt;
        z += vz * dt;
        if (y < 1.2) {
          if (onCrashImpact && crashing < 6) {
            _pos.set(x, 1.5, z);
            onCrashImpact(_pos);
          }
          this.respawnDrone(i, false);
          stateChanged = true;
          continue;
        }
      } else {
        // Neighbor sampling (capped at 6 neighbors per drone for 5,000 drones @ 60fps!)
        const cx = Math.max(0, Math.min(HASH_GRID - 1, Math.floor((x + 210) / CELL_SPAN)));
        const cz = Math.max(0, Math.min(HASH_GRID - 1, Math.floor((z + 210) / CELL_SPAN)));
        let sepX = 0, sepY = 0, sepZ = 0;
        let aliX = 0, aliY = 0, aliZ = 0;
        let cohX = 0, cohY = 0, cohZ = 0;
        let cnt = 0;

        let nb = this.cellHead[cz * HASH_GRID + cx];
        while (nb !== -1 && cnt < 6) {
          if (nb !== i && this.state[nb] === 0) {
            const dx = x - this.px[nb];
            const dy = y - this.py[nb];
            const dz = z - this.pz[nb];
            const d2 = dx * dx + dy * dy + dz * dz;
            if (d2 > 0.01 && d2 < 240) {
              if (d2 < 38) {
                const inv = 1.0 / (d2 + 1.0);
                sepX += dx * inv * 12.0;
                sepY += dy * inv * 8.0;
                sepZ += dz * inv * 12.0;
              }
              aliX += this.vx[nb];
              aliY += this.vy[nb];
              aliZ += this.vz[nb];
              cohX += this.px[nb];
              cohY += this.py[nb];
              cohZ += this.pz[nb];
              cnt++;
            }
          }
          nb = this.nextNode[nb];
        }

        let ax = 0, ay = 0, az = 0;
        if (cnt > 0) {
          const invC = 1 / cnt;
          ax += sepX * 3.8 + (aliX * invC - vx) * 1.1 + (cohX * invC - x) * 0.42;
          ay += sepY * 2.8 + (aliY * invC - vy) * 1.0 + (cohY * invC - y) * 0.35;
          az += sepZ * 3.8 + (aliZ * invC - vz) * 1.1 + (cohZ * invC - z) * 0.42;
        }

        // Tactical orbiting swarm around Omega-Hydra
        const tx = kaijuTarget.x - x;
        const tz = kaijuTarget.z - z;
        const td = Math.hypot(tx, tz) + 0.01;
        const orbitR = 54 + (i % 5) * 14;
        const dirSign = (i & 1) === 0 ? 1 : -1;
        const radialErr = td - orbitR;
        ax += (tx / td) * Math.max(-24, Math.min(34, radialErr * 0.65)) - (tz / td) * 28.0 * dirSign;
        az += (tz / td) * Math.max(-24, Math.min(34, radialErr * 0.65)) + (tx / td) * 28.0 * dirSign;

        const targetAlt = 38 + (i % 9) * 9.5 + Math.sin(totalTime * 1.1 + i * 0.03) * 8;
        ay += (targetAlt - y) * 0.95;

        // Fast Skyscraper AABB avoidance
        for (let bi = 0; bi < bList.length; bi += 2) {
          const b = bList[bi];
          if (y > b.currentHeight + 8) continue;
          const bdx = x - b.cx;
          const bdz = z - b.cz;
          const clear = b.halfW + 10;
          if (Math.abs(bdx) < clear && Math.abs(bdz) < clear) {
            const bd = Math.hypot(bdx, bdz) + 0.1;
            ax += (bdx / bd) * 65;
            az += (bdz / bd) * 65;
            ay += 24;
          }
        }

        vx += ax * dt;
        vy += ay * dt;
        vz += az * dt;

        const spd = Math.hypot(vx, vy, vz);
        const minSpd = 26;
        const maxSpd = 58;
        if (spd > maxSpd) {
          const k = maxSpd / spd;
          vx *= k; vy *= k; vz *= k;
        } else if (spd < minSpd && spd > 0.01) {
          const k = minSpd / spd;
          vx *= k; vy *= k; vz *= k;
        }

        x += vx * dt;
        y += vy * dt;
        z += vz * dt;
        if (y < 14) {
          y = 14;
          vy = Math.abs(vy) * 0.6;
        }

        // Autonomous laser strafing fire
        if (shouldFire && firedThisFrame < 5 && td < 145 && ((i + Math.floor(totalTime * 17)) % 47 === 0)) {
          this.fireTracer(i, kaijuTarget);
          firedThisFrame++;
        }
      }

      this.px[i] = x;
      this.py[i] = y;
      this.pz[i] = z;
      this.vx[i] = vx;
      this.vy[i] = vy;
      this.vz[i] = vz;

      const spd = Math.hypot(vx, vy, vz) + 0.001;
      _pos.set(x, y, z);
      _fwd.set(vx / spd, vy / spd, vz / spd);
      _quat.setFromUnitVectors(_up, _fwd);
      if (this.state[i] === 1) {
        _rollQ.setFromAxisAngle(_up, totalTime * 14 + i);
        _quat.multiply(_rollQ);
      }
      const s = 0.52 + (i % 4) * 0.08;
      _scale.set(s, s, s);
      _mat.compose(_pos, _quat, _scale);
      this.mesh.setMatrixAt(i, _mat);
    }

    this.crashCount = crashing;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (stateChanged) this.stateAttr.needsUpdate = true;

    // 3. Update Laser Tracers
    for (let k = 0; k < MAX_TRACERS; k++) {
      if (this.tLife[k] <= 0) continue;
      this.tLife[k] -= dt;
      if (this.tLife[k] <= 0) {
        _mat.makeScale(0, 0, 0);
        this.tracerMesh.setMatrixAt(k, _mat);
        continue;
      }
      this.tpx[k] += this.tvx[k] * dt;
      this.tpy[k] += this.tvy[k] * dt;
      this.tpz[k] += this.tvz[k] * dt;
      const len = Math.hypot(this.tvx[k], this.tvy[k], this.tvz[k]) + 0.001;
      _pos.set(this.tpx[k], this.tpy[k], this.tpz[k]);
      _fwd.set(this.tvx[k] / len, this.tvy[k] / len, this.tvz[k] / len);
      _quat.setFromUnitVectors(_up, _fwd);
      _scale.set(1, 1, 1.35);
      _mat.compose(_pos, _quat, _scale);
      this.tracerMesh.setMatrixAt(k, _mat);
    }
    this.tracerMesh.instanceMatrix.needsUpdate = true;
  }

  public dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.tracerMesh.geometry.dispose();
    (this.tracerMesh.material as THREE.Material).dispose();
  }
}
