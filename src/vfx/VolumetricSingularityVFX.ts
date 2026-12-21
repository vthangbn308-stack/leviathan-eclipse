import * as THREE from 'three';
import { LAYER_DISTORTION, LAYER_VFX } from '../core/Engine';
import type { ProceduralTextureBank } from '../core/ProceduralTextureBank';
import { createDistortionMaskMaterial } from '../postfx/shaders/distortionMask.glsl';

/**
 * Bounded-Step Object-Space Raymarched Gravity Singularity + Parallax Fresnel Accretion Shells
 * + Gravitational Lensing Distortion Dome (distortionRT mode 2).
 */
export class VolumetricSingularityVFX {
  public readonly group = new THREE.Group();
  private readonly coreMesh: THREE.Mesh;
  private readonly diskMesh: THREE.Mesh;
  private readonly distMesh: THREE.Mesh;
  private readonly coreMat: THREE.ShaderMaterial;
  private readonly diskMat: THREE.ShaderMaterial;
  private readonly distMat: THREE.ShaderMaterial;

  constructor(textures: ProceduralTextureBank) {
    this.coreMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      transparent: true,
      depthWrite: false,
      side: THREE.BackSide,
      toneMapped: false,
      uniforms: {
        uTime: { value: 0 },
        uIntensity: { value: 0 },
        uMaxSteps: { value: 16 },
        uLutViolet: { value: textures.lutVoidViolet },
        uLutCrimson: { value: textures.lutPlasmaCrimson }
      },
      vertexShader: /* glsl */ `
        out vec3 vLocalPos;
        out vec3 vLocalCam;
        void main() {
          vLocalPos = position;
          vLocalCam = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform float uTime;
        uniform float uIntensity;
        uniform int uMaxSteps;
        uniform sampler2D uLutViolet;
        uniform sampler2D uLutCrimson;
        in vec3 vLocalPos;
        in vec3 vLocalCam;
        out vec4 fragColor;

        const int HARD_MAX_STEPS = 32;

        void main() {
          if (uIntensity < 0.01) discard;
          vec3 ro = vLocalCam;
          vec3 rd = normalize(vLocalPos - vLocalCam);
          float R = 20.0;
          float b = dot(ro, rd);
          float c = dot(ro, ro) - R * R;
          float disc = b * b - c;
          if (disc < 0.0) discard;
          float s = sqrt(disc);
          float tNear = max(0.0, -b - s);
          float tFar = -b + s;
          float dt = (tFar - tNear) / float(max(4, min(HARD_MAX_STEPS, uMaxSteps)));

          float horizonHit = 0.0;
          vec3 accumCol = vec3(0.0);
          float accumA = 0.0;

          for (int i = 0; i < HARD_MAX_STEPS; i++) {
            if (i >= uMaxSteps) break;
            float t = tNear + (float(i) + 0.5) * dt;
            vec3 p = ro + rd * t;
            float r = length(p);
            if (r < 6.4) {
              horizonHit = 1.0;
              break;
            }
            float disk = exp(-abs(p.y) * 0.42) * exp(-abs(r - 11.5) * 0.25);
            float swirl = 0.5 + 0.5 * sin(atan(p.z, p.x) * 5.0 - uTime * 7.0 + r * 0.8);
            float photonRing = exp(-abs(r - 7.1) * 1.35);
            float e = (disk * (0.4 + swirl * 0.6) * 0.22 + photonRing * 0.45) * dt * 0.55;
            vec3 lutC = mix(
              texture(uLutViolet, vec2(clamp(e * 2.2 + 0.25, 0.0, 1.0), 0.5)).rgb,
              texture(uLutCrimson, vec2(clamp(photonRing * 0.9, 0.0, 1.0), 0.5)).rgb,
              photonRing * 0.65
            );
            accumCol += lutC * e * (1.0 - accumA);
            accumA += e * 0.6;
            if (accumA > 0.97) break;
          }

          if (horizonHit > 0.5) {
            accumA = 1.0;
            // Pure pitch black event horizon silhouette framed by blazing photon ring
            accumCol *= 1.15;
          }

          fragColor = vec4(min(accumCol * uIntensity * 1.4, vec3(3.8)), clamp(accumA * uIntensity, 0.0, 1.0));
        }
      `
    });
    this.coreMesh = new THREE.Mesh(new THREE.SphereGeometry(20, 24, 18), this.coreMat);
    this.coreMesh.layers.set(LAYER_VFX);

    this.diskMat = new THREE.ShaderMaterial({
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
        uLutViolet: { value: textures.lutVoidViolet },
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
        uniform sampler2D uLutViolet;
        uniform sampler2D uLutCrimson;
        in vec2 vUv;
        out vec4 fragColor;
        void main() {
          vec2 p = vUv - 0.5;
          float r = length(p) * 2.0;
          if (r < 0.24 || r > 1.0) discard;
          float ang = atan(p.y, p.x);
          float n = texture(uNoisePack, vec2(ang * 0.65 - uTime * 1.2, r * 2.0 - uTime * 0.4)).r;
          float band = smoothstep(0.24, 0.36, r) * smoothstep(1.0, 0.45, r) * (0.45 + n * 0.85);
          vec3 col = mix(
            texture(uLutCrimson, vec2(clamp(1.0 - r + 0.35, 0.0, 1.0), 0.5)).rgb,
            texture(uLutViolet, vec2(clamp(n * 0.9, 0.0, 1.0), 0.5)).rgb,
            smoothstep(0.32, 0.85, r)
          );
          fragColor = vec4(min(col * band * uIntensity * 1.5, vec3(3.8)), band * uIntensity * 0.88);
        }
      `
    });
    this.diskMesh = new THREE.Mesh(new THREE.PlaneGeometry(76, 76), this.diskMat);
    this.diskMesh.rotation.x = Math.PI * 0.44;
    this.diskMesh.layers.set(LAYER_VFX);

    this.distMat = createDistortionMaskMaterial(textures.noisePackTex);
    this.distMat.uniforms.uMode.value = 2.0; // gravitational inward pinch
    this.distMesh = new THREE.Mesh(new THREE.PlaneGeometry(92, 92), this.distMat);
    this.distMesh.layers.set(LAYER_DISTORTION);

    this.group.add(this.coreMesh, this.diskMesh, this.distMesh);
    this.group.visible = false;
  }

  public setRaymarchSteps(steps: number): void {
    this.coreMat.uniforms.uMaxSteps.value = steps;
  }

  public setState(
    visible: boolean,
    origin: THREE.Vector3,
    progress: number,
    intensity: number,
    time: number,
    cameraPos: THREE.Vector3
  ): void {
    this.group.visible = visible;
    if (!visible) return;
    this.group.position.copy(origin);
    this.distMesh.lookAt(cameraPos);

    let scale = 1.0;
    let alpha = 1.0;
    if (progress < 0.34) {
      scale = 0.25 + (progress / 0.34) * 1.05;
      alpha = 0.65 + (progress / 0.34) * 0.35;
    } else if (progress < 0.65) {
      scale = 1.3 + Math.sin(progress * 28.0) * 0.08;
      alpha = 1.0;
    } else {
      scale = 1.3 + (progress - 0.65) * 3.8;
      alpha = Math.max(0, 1.0 - (progress - 0.65) / 0.35);
    }

    this.group.scale.setScalar(scale * Math.min(1.4, intensity));
    this.diskMesh.rotation.z = time * 1.4;

    this.coreMat.uniforms.uTime.value = time;
    this.coreMat.uniforms.uIntensity.value = alpha;
    this.diskMat.uniforms.uTime.value = time;
    this.diskMat.uniforms.uIntensity.value = alpha;
    this.distMat.uniforms.uTime.value = time;
    this.distMat.uniforms.uStrength.value = alpha * (progress > 0.5 ? 1.4 : 0.9);
  }

  public dispose(): void {
    this.coreMesh.geometry.dispose();
    this.diskMesh.geometry.dispose();
    this.distMesh.geometry.dispose();
    this.coreMat.dispose();
    this.diskMat.dispose();
    this.distMat.dispose();
  }
}
