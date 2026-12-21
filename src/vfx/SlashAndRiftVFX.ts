import * as THREE from 'three';
import { LAYER_DISTORTION, LAYER_VFX } from '../core/Engine';
import type { ProceduralTextureBank } from '../core/ProceduralTextureBank';
import { createDistortionMaskMaterial } from '../postfx/shaders/distortionMask.glsl';

/**
 * 3-Layer Space-Rift Plasma Slash VFX:
 * 1. Curved Crescent Plasma Ribbon (HDR 3-stop LUT)
 * 2. Voronoi Crackle Energy Arc Layer
 * 3. Space-Rift UV Distortion Tear (rendered exclusively to distortionRT)
 */
export class SlashAndRiftVFX {
  public readonly group = new THREE.Group();
  private readonly ribbonMesh: THREE.Mesh;
  private readonly crackleMesh: THREE.Mesh;
  private readonly distortionMesh: THREE.Mesh;
  private readonly ribbonMat: THREE.ShaderMaterial;
  private readonly crackleMat: THREE.ShaderMaterial;
  private readonly distMat: THREE.ShaderMaterial;

  constructor(textures: ProceduralTextureBank) {
    // Curved crescent blade arc geometry
    const arcGeo = new THREE.TorusGeometry(42, 6.2, 6, 36, Math.PI * 0.92);
    arcGeo.rotateZ(-Math.PI * 0.46);
    arcGeo.scale(1.25, 0.9, 0.35);

    this.ribbonMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
      uniforms: {
        uTime: { value: 0 },
        uProgress: { value: 0 },
        uActive: { value: 0 },
        uNoisePack: { value: textures.noisePackTex },
        uLutCrimson: { value: textures.lutPlasmaCrimson },
        uLutCyan: { value: textures.lutBioCyan }
      },
      vertexShader: /* glsl */ `
        out vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform float uTime;
        uniform float uProgress;
        uniform float uActive;
        uniform sampler2D uNoisePack;
        uniform sampler2D uLutCrimson;
        uniform sampler2D uLutCyan;
        in vec2 vUv;
        out vec4 fragColor;
        void main() {
          if (uActive < 0.01) discard;
          float n = texture(uNoisePack, vec2(vUv.x * 4.0 - uTime * 2.8, vUv.y * 2.0)).r;
          float erode = smoothstep(uProgress - 0.18, uProgress + 0.08, 1.0 - n * 0.72);
          float arcFade = sin(vUv.x * 3.14159);
          float core = smoothstep(0.5, 0.08, abs(vUv.y - 0.5));
          float alpha = arcFade * core * erode * uActive;
          if (alpha < 0.03) discard;
          vec3 col = mix(
            texture(uLutCrimson, vec2(clamp(core * 0.95, 0.0, 1.0), 0.5)).rgb,
            texture(uLutCyan, vec2(clamp(0.45 + n * 0.45, 0.0, 1.0), 0.5)).rgb,
            (1.0 - core) * 0.55
          );
          fragColor = vec4(min(col * (0.78 + uActive * 0.35), vec3(2.1)), clamp(alpha, 0.0, 0.88));
        }
      `
    });
    this.ribbonMesh = new THREE.Mesh(arcGeo, this.ribbonMat);
    this.ribbonMesh.layers.set(LAYER_VFX);

    const crackleGeo = new THREE.TorusGeometry(43, 8.5, 4, 32, Math.PI * 0.95);
    crackleGeo.rotateZ(-Math.PI * 0.475);
    crackleGeo.scale(1.3, 0.92, 0.55);
    this.crackleMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
      uniforms: {
        uTime: { value: 0 },
        uActive: { value: 0 },
        uNoisePack: { value: textures.noisePackTex },
        uLutCyan: { value: textures.lutBioCyan }
      },
      vertexShader: /* glsl */ `
        out vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform float uTime;
        uniform float uActive;
        uniform sampler2D uNoisePack;
        uniform sampler2D uLutCyan;
        in vec2 vUv;
        out vec4 fragColor;
        void main() {
          if (uActive < 0.01) discard;
          float vor = 1.0 - smoothstep(0.03, 0.19, texture(uNoisePack, vec2(vUv.x * 5.0 - uTime * 3.5, vUv.y * 2.5)).g);
          float alpha = vor * sin(vUv.x * 3.14159) * uActive;
          if (alpha < 0.04) discard;
          vec3 col = texture(uLutCyan, vec2(clamp(0.4 + alpha * 0.45, 0.0, 1.0), 0.5)).rgb * 0.75;
          fragColor = vec4(min(col, vec3(2.0)), alpha * 0.82);
        }
      `
    });
    this.crackleMesh = new THREE.Mesh(crackleGeo, this.crackleMat);
    this.crackleMesh.layers.set(LAYER_VFX);

    this.distMat = createDistortionMaskMaterial(textures.noisePackTex);
    this.distMat.uniforms.uMode.value = 1.0; // Space-rift tear mode
    this.distortionMesh = new THREE.Mesh(new THREE.PlaneGeometry(118, 38), this.distMat);
    this.distortionMesh.layers.set(LAYER_DISTORTION);

    this.group.add(this.ribbonMesh, this.crackleMesh, this.distortionMesh);
    this.group.visible = false;
  }

  public setState(
    visible: boolean,
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    progress: number,
    intensity: number,
    time: number
  ): void {
    this.group.visible = visible;
    if (!visible) return;
    this.group.position.copy(origin);
    this.group.lookAt(origin.x + direction.x, origin.y + direction.y + 0.12, origin.z + direction.z);
    this.group.rotation.z += 0.42;

    const expand = 0.65 + progress * 1.15;
    this.group.scale.setScalar(expand * Math.min(1.45, intensity));

    const env = progress < 0.34 ? 0.0 : progress < 0.52 ? 1.0 : Math.max(0, 1.0 - (progress - 0.52) / 0.48);
    this.ribbonMat.uniforms.uTime.value = time;
    this.ribbonMat.uniforms.uProgress.value = Math.max(0, (progress - 0.34) / 0.66);
    this.ribbonMat.uniforms.uActive.value = env;
    this.crackleMat.uniforms.uTime.value = time;
    this.crackleMat.uniforms.uActive.value = env * 0.9;
    this.distMat.uniforms.uTime.value = time;
    this.distMat.uniforms.uStrength.value = env * 1.15;
  }

  public dispose(): void {
    this.ribbonMesh.geometry.dispose();
    this.crackleMesh.geometry.dispose();
    this.distortionMesh.geometry.dispose();
    this.ribbonMat.dispose();
    this.crackleMat.dispose();
    this.distMat.dispose();
  }
}
