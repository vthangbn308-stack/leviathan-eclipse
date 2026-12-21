import * as THREE from 'three';

export function createRefractionPassMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: {
      tDiffuse: { value: null },
      tDistortion: { value: null },
      uEnabled: { value: 1.0 },
      uDispersion: { value: 0.018 },
      uChromaBoost: { value: 0.0 }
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
      uniform sampler2D tDiffuse;
      uniform sampler2D tDistortion;
      uniform float uEnabled;
      uniform float uDispersion;
      uniform float uChromaBoost;
      in vec2 vUv;
      out vec4 fragColor;

      void main() {
        if (uEnabled < 0.5) {
          fragColor = texture(tDiffuse, vUv);
          return;
        }

        vec3 dSample = texture(tDistortion, vUv).rgb;
        vec2 offset = (dSample.rg - 0.5) * 2.0 * dSample.b * uDispersion;

        // Subtle screen-space chromatic edge dispersion inside shockwaves & space-rifts
        float dispMag = dSample.b * 0.008 + uChromaBoost * 0.006;
        vec2 dir = length(offset) > 0.0001 ? normalize(offset) : normalize(vUv - 0.5 + 0.0001);

        if (dSample.b < 0.005 && uChromaBoost < 0.005) {
          fragColor = texture(tDiffuse, vUv);
          return;
        }

        vec2 uvR = clamp(vUv + offset + dir * dispMag, 0.001, 0.999);
        vec2 uvG = clamp(vUv + offset, 0.001, 0.999);
        vec2 uvB = clamp(vUv + offset - dir * dispMag, 0.001, 0.999);

        float r = texture(tDiffuse, uvR).r;
        float g = texture(tDiffuse, uvG).g;
        float b = texture(tDiffuse, uvB).b;
        fragColor = vec4(r, g, b, 1.0);
      }
    `
  });
}
