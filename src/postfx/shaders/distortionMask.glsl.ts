import * as THREE from 'three';

/**
 * Signed RG displacement + B mask shader rendered exclusively into distortionRT (LAYER_DISTORTION).
 * Background clears to (0.5, 0.5, 0.0, 1.0) so zero displacement = 0.5.
 */
export function createDistortionMaskMaterial(noisePack: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uStrength: { value: 0.6 },
      uMode: { value: 0 }, // 0 = radial shockwave/EMP ring, 1 = directional space-rift slash, 2 = gravitational pinch
      uNoisePack: { value: noisePack }
    },
    vertexShader: /* glsl */ `
      out vec2 vUv;
      out vec3 vNormalV;
      void main() {
        vUv = uv;
        vNormalV = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform float uTime;
      uniform float uStrength;
      uniform float uMode;
      uniform sampler2D uNoisePack;
      in vec2 vUv;
      in vec3 vNormalV;
      out vec4 fragColor;

      void main() {
        vec2 centered = vUv - 0.5;
        float dist = length(centered);
        float noise = texture(uNoisePack, vUv * 2.5 + vec2(uTime * 0.4, -uTime * 0.3)).r - 0.5;
        vec2 disp = vec2(0.0);
        float mask = 0.0;

        if (uMode < 0.5) {
          // Shockwave / EMP expanding refraction ring
          float ring = exp(-pow((dist - 0.36) * 10.5, 2.0));
          disp = normalize(centered + 0.0001) * ring * uStrength + vNormalV.xy * 0.12 * ring;
          mask = ring * uStrength;
        } else if (uMode < 1.5) {
          // Space-rift crescent slash UV tear
          float tear = smoothstep(0.45, 0.0, abs(centered.y)) * smoothstep(0.5, 0.05, abs(centered.x));
          vec2 tangent = normalize(vec2(-centered.y + noise * 0.4, centered.x + 0.12) + 0.0001);
          disp = tangent * tear * uStrength * 1.15;
          mask = tear * uStrength;
        } else {
          // Gravity singularity inward lensing warp
          float pinch = smoothstep(0.5, 0.04, dist) * (1.0 - smoothstep(0.12, 0.0, dist));
          disp = -normalize(centered + 0.0001) * pinch * uStrength * 1.35;
          mask = pinch * uStrength;
        }

        if (mask < 0.01) discard;
        vec2 encoded = clamp(0.5 + disp * 0.5, 0.0, 1.0);
        fragColor = vec4(encoded.x, encoded.y, clamp(mask, 0.0, 1.0), clamp(mask * 1.5, 0.0, 1.0));
      }
    `
  });
}
