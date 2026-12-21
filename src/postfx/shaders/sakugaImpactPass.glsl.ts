import * as THREE from 'three';

/**
 * 80% Blade Runner HDR — 20% Sakuga Impact Pass:
 * Zero idle cost when inactive. Fires crisp 4-frame Sakuga Impact Frames:
 * - Mode 1: High-Contrast B&W Ink + Radial Manga Speedlines
 * - Mode 2: Negative Invert High-Energy Flash
 * - Mode 3: Crimson-Black Silhouette Cutout
 * Plus Phase-2 anticipation desaturation/vignette pullback, 8-tap radial blur, and chromatic impulse.
 */
export function createSakugaImpactPassMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: {
      tDiffuse: { value: null },
      uImpactMode: { value: 0 }, // 0=off, 1=B&W ink+speedlines, 2=negative, 3=crimson-black cutout
      uImpactStrength: { value: 0.0 },
      uAnticipation: { value: 0.0 },
      uRadialBlur: { value: 0.0 },
      uChromaImpulse: { value: 0.0 },
      uTime: { value: 0.0 },
      uEnableBlur: { value: 1.0 },
      uEnableChroma: { value: 1.0 },
      uImpactCenter: { value: new THREE.Vector2(0.5, 0.5) }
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
      uniform int uImpactMode;
      uniform float uImpactStrength;
      uniform float uAnticipation;
      uniform float uRadialBlur;
      uniform float uChromaImpulse;
      uniform float uTime;
      uniform float uEnableBlur;
      uniform float uEnableChroma;
      uniform vec2 uImpactCenter;
      in vec2 vUv;
      out vec4 fragColor;

      const int RADIAL_TAPS = 8;

      float hash11(float p) {
        p = fract(p * 0.1031);
        p *= p + 33.33;
        p *= p + p;
        return fract(p);
      }

      void main() {
        // Fast zero-overhead pass-through when idle
        if (uImpactStrength < 0.005 && uAnticipation < 0.005 && uRadialBlur < 0.001 && uChromaImpulse < 0.001) {
          fragColor = texture(tDiffuse, vUv);
          return;
        }

        vec2 toCenter = vUv - uImpactCenter;
        float dist = length(toCenter);
        vec3 col = vec3(0.0);

        if (uEnableBlur > 0.5 && uRadialBlur > 0.002) {
          float blurAmt = uRadialBlur * 0.045;
          for (int i = 0; i < RADIAL_TAPS; i++) {
            float k = (float(i) / float(RADIAL_TAPS)) * blurAmt;
            col += texture(tDiffuse, clamp(vUv - toCenter * k, 0.001, 0.999)).rgb;
          }
          col /= float(RADIAL_TAPS);
        } else {
          col = texture(tDiffuse, vUv).rgb;
        }

        if (uEnableChroma > 0.5 && uChromaImpulse > 0.002) {
          vec2 ca = toCenter * uChromaImpulse * 0.022;
          col.r = texture(tDiffuse, clamp(vUv + ca, 0.001, 0.999)).r;
          col.b = texture(tDiffuse, clamp(vUv - ca, 0.001, 0.999)).b;
        }

        // Phase-2 Anticipation pullback: subtle desaturation & tense dark radial vignette
        if (uAnticipation > 0.005) {
          float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
          col = mix(col, vec3(lum * 0.85), uAnticipation * 0.55);
          float vig = smoothstep(0.25, 0.92, dist);
          col *= mix(1.0, 0.42, vig * uAnticipation);
        }

        // Phase-3 Climax Snap: Crisp Sakuga Impact Frames
        if (uImpactStrength > 0.01 && uImpactMode > 0) {
          float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
          float angle = atan(toCenter.y, toCenter.x);
          float spokeId = floor((angle + 3.14159) * 32.0 + floor(uTime * 60.0) * 7.3);
          float speedLine = step(0.76, hash11(spokeId)) * smoothstep(0.14, 0.62, dist);

          vec3 impactCol = col;
          if (uImpactMode == 1) {
            // Mode 1: Razor B&W Ink + Radial Manga Speedlines
            float ink = smoothstep(0.22, 0.34, lum);
            float bw = max(ink, speedLine * 0.95);
            impactCol = mix(vec3(0.01, 0.012, 0.02), vec3(2.8, 2.9, 3.0), bw);
            // Dark radial slash ring for dramatic composition
            float cutRing = smoothstep(0.04, 0.01, abs(dist - 0.32));
            impactCol = mix(impactCol, vec3(0.0), cutRing * 0.45);
          } else if (uImpactMode == 2) {
            // Mode 2: Negative Invert High-Energy Flash
            vec3 inv = vec3(1.0) - clamp(col * 0.62, 0.0, 1.0);
            impactCol = mix(inv * 2.2, vec3(0.02, 0.03, 0.06), speedLine * 0.65);
          } else {
            // Mode 3: Crimson-Black Silhouette Cutout
            float cut = smoothstep(0.18, 0.48, lum);
            vec3 crimson = vec3(3.1, 0.24, 0.38);
            impactCol = mix(vec3(0.02, 0.005, 0.012), crimson, max(cut, speedLine * 0.85));
            impactCol += vec3(3.4, 3.2, 2.9) * smoothstep(0.85, 1.6, lum);
          }

          col = mix(col, impactCol, clamp(uImpactStrength, 0.0, 1.0));
        }

        fragColor = vec4(max(vec3(0.0), col), 1.0);
      }
    `
  });
}
