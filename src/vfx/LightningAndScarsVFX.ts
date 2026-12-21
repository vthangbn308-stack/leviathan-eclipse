import * as THREE from 'three';
import { LAYER_VFX } from '../core/Engine';
import type { ProceduralTextureBank } from '../core/ProceduralTextureBank';

const MAX_ARCS = 14;
const SEGMENTS_PER_ARC = 16;
const SCAR_POOL = 24;

/**
 * Recursive Midpoint-Displacement Branching Lightning Arcs
 * + Molten Ground Lichtenberg Burn Scar Decals (polygonOffset: true).
 */
export class LightningAndScarsVFX {
  public readonly group = new THREE.Group();
  private readonly lineSegments: THREE.LineSegments;
  private readonly linePos: Float32Array;
  private readonly lineMat: THREE.LineBasicMaterial;
  private activeTimer = 0;

  private readonly scarMesh: THREE.InstancedMesh;
  private readonly scarAge = new Float32Array(SCAR_POOL);
  private readonly scarAlphaAttr: THREE.InstancedBufferAttribute;
  private scarCursor = 0;
  private readonly dummy = new THREE.Object3D();

  constructor(textures: ProceduralTextureBank) {
    const totalVerts = MAX_ARCS * SEGMENTS_PER_ARC * 2;
    this.linePos = new Float32Array(totalVerts * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.linePos, 3));

    this.lineMat = new THREE.LineBasicMaterial({
      color: new THREE.Color(1.4, 2.8, 3.8),
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false
    });
    this.lineSegments = new THREE.LineSegments(geo, this.lineMat);
    this.lineSegments.layers.set(LAYER_VFX);
    this.lineSegments.frustumCulled = false;
    this.group.add(this.lineSegments);

    // Molten Lichtenberg burn decals
    const scarGeo = new THREE.PlaneGeometry(36, 36);
    scarGeo.rotateX(-Math.PI / 2);
    const alphaArr = new Float32Array(SCAR_POOL);
    this.scarAlphaAttr = new THREE.InstancedBufferAttribute(alphaArr, 1);
    this.scarAlphaAttr.setUsage(THREE.DynamicDrawUsage);
    scarGeo.setAttribute('aScarAge', this.scarAlphaAttr);

    const scarMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
      uniforms: {
        uTime: { value: 0 },
        uNoisePack: { value: textures.noisePackTex },
        uLutCrimson: { value: textures.lutPlasmaCrimson }
      },
      vertexShader: /* glsl */ `
        in float aScarAge;
        out vec2 vUv;
        out float vHeat;
        void main() {
          vUv = uv;
          vHeat = aScarAge;
          gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform float uTime;
        uniform sampler2D uNoisePack;
        uniform sampler2D uLutCrimson;
        in vec2 vUv;
        in float vHeat;
        out vec4 fragColor;
        void main() {
          if (vHeat < 0.02) discard;
          vec2 p = vUv - 0.5;
          float d = length(p);
          float vor = 1.0 - smoothstep(0.02, 0.16, texture(uNoisePack, vUv * 3.0).g);
          float radial = smoothstep(0.5, 0.06, d);
          float branch = vor * radial * (0.75 + 0.25 * sin(uTime * 6.0));
          float crater = smoothstep(0.22, 0.02, d) * 0.65;
          float energy = clamp((branch * 1.15 + crater) * vHeat, 0.0, 1.0);
          if (energy < 0.04) discard;
          vec3 col = texture(uLutCrimson, vec2(clamp(energy * 0.92, 0.0, 1.0), 0.5)).rgb * 1.35;
          fragColor = vec4(min(col, vec3(3.6)), energy * 0.9);
        }
      `
    });
    this.scarMesh = new THREE.InstancedMesh(scarGeo, scarMat, SCAR_POOL);
    this.scarMesh.layers.set(LAYER_VFX);
    this.scarMesh.frustumCulled = false;
    this.dummy.scale.set(0, 0, 0);
    this.dummy.updateMatrix();
    for (let i = 0; i < SCAR_POOL; i++) {
      this.scarMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.scarMesh.instanceMatrix.needsUpdate = true;
    this.group.add(this.scarMesh);
  }

  private fillArc(arcIdx: number, start: THREE.Vector3, end: THREE.Vector3, jitter: number): void {
    const pts: THREE.Vector3[] = [start.clone(), end.clone()];
    // 4 recursive midpoint subdivisions = 16 segments
    let curJitter = jitter;
    for (let pass = 0; pass < 4; pass++) {
      const next: THREE.Vector3[] = [];
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
        mid.x += (Math.random() - 0.5) * curJitter;
        mid.y += (Math.random() - 0.5) * curJitter;
        mid.z += (Math.random() - 0.5) * curJitter;
        next.push(a, mid);
      }
      next.push(pts[pts.length - 1]);
      pts.length = 0;
      pts.push(...next);
      curJitter *= 0.52;
    }

    const baseOffset = arcIdx * SEGMENTS_PER_ARC * 2 * 3;
    for (let s = 0; s < SEGMENTS_PER_ARC; s++) {
      const a = pts[s];
      const b = pts[s + 1];
      const o = baseOffset + s * 6;
      this.linePos[o] = a.x;
      this.linePos[o + 1] = a.y;
      this.linePos[o + 2] = a.z;
      this.linePos[o + 3] = b.x;
      this.linePos[o + 4] = b.y;
      this.linePos[o + 5] = b.z;
    }
  }

  public strikeBurst(origin: THREE.Vector3, radius = 58, crimson = false): void {
    const end = new THREE.Vector3();
    for (let i = 0; i < MAX_ARCS; i++) {
      const a = (i / MAX_ARCS) * Math.PI * 2 + Math.random() * 0.4;
      const r = radius * (0.45 + Math.random() * 0.65);
      end.set(
        origin.x + Math.cos(a) * r,
        Math.max(1.5, origin.y + (Math.random() - 0.35) * radius * 0.75),
        origin.z + Math.sin(a) * r
      );
      this.fillArc(i, origin, end, 14.0);
    }
    this.lineMat.color.setRGB(crimson ? 3.2 : 1.1, crimson ? 0.65 : 2.5, crimson ? 1.0 : 3.8);
    (this.lineSegments.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    this.lineSegments.visible = true;
    this.activeTimer = 0.28;
  }

  public stampBurnScar(x: number, z: number, radius = 26): void {
    const idx = this.scarCursor % SCAR_POOL;
    this.scarCursor++;
    this.dummy.position.set(x, 0.16, z);
    this.dummy.rotation.set(0, Math.random() * Math.PI * 2, 0);
    this.dummy.scale.setScalar(radius / 18);
    this.dummy.updateMatrix();
    this.scarMesh.setMatrixAt(idx, this.dummy.matrix);
    this.scarMesh.instanceMatrix.needsUpdate = true;
    this.scarAge[idx] = 1.0;
    (this.scarAlphaAttr.array as Float32Array)[idx] = 1.0;
    this.scarAlphaAttr.needsUpdate = true;
  }

  public update(simDt: number, totalTime: number): void {
    (this.scarMesh.material as THREE.ShaderMaterial).uniforms.uTime.value = totalTime;
    if (simDt <= 0) return;

    if (this.activeTimer > 0) {
      this.activeTimer = Math.max(0, this.activeTimer - simDt);
      this.lineMat.opacity = Math.min(1, this.activeTimer / 0.22);
      if (this.activeTimer <= 0) this.lineSegments.visible = false;
    }

    let dirty = false;
    const arr = this.scarAlphaAttr.array as Float32Array;
    for (let i = 0; i < SCAR_POOL; i++) {
      if (this.scarAge[i] > 0) {
        this.scarAge[i] = Math.max(0, this.scarAge[i] - simDt * 0.055);
        arr[i] = this.scarAge[i];
        dirty = true;
      }
    }
    if (dirty) this.scarAlphaAttr.needsUpdate = true;
  }

  public clearScars(): void {
    this.scarAge.fill(0);
    (this.scarAlphaAttr.array as Float32Array).fill(0);
    this.scarAlphaAttr.needsUpdate = true;
  }

  public dispose(): void {
    this.lineSegments.geometry.dispose();
    this.lineMat.dispose();
    this.scarMesh.geometry.dispose();
    (this.scarMesh.material as THREE.Material).dispose();
  }
}
