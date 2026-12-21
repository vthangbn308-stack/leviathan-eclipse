import * as THREE from 'three';

interface LightSlot {
  light: THREE.PointLight;
  age: number;
  duration: number;
  peakIntensity: number;
  active: boolean;
}

const MAX_LIGHTS = 4;

/**
 * Pre-allocated pool of 4 dynamic HDR PointLights added once at boot so Three.js
 * never triggers runtime shader recompilation on explosion or weapon impacts.
 */
export class LightPool {
  private readonly slots: LightSlot[] = [];
  private activeLimit = 2;
  private roundRobin = 0;

  constructor(scene: THREE.Scene, initialLimit = 2) {
    this.activeLimit = Math.max(1, Math.min(MAX_LIGHTS, initialLimit));
    for (let i = 0; i < MAX_LIGHTS; i++) {
      const light = new THREE.PointLight(0x00f6ff, 0, 140, 1.45);
      light.position.set(0, -100, 0);
      light.castShadow = false;
      scene.add(light);
      this.slots.push({
        light,
        age: 0,
        duration: 0.5,
        peakIntensity: 0,
        active: false
      });
    }
  }

  public setActiveLimit(limit: number): void {
    this.activeLimit = Math.max(1, Math.min(MAX_LIGHTS, limit));
    for (let i = this.activeLimit; i < MAX_LIGHTS; i++) {
      this.slots[i].active = false;
      this.slots[i].light.intensity = 0;
    }
  }

  public spike(
    pos: THREE.Vector3,
    r: number,
    g: number,
    b: number,
    intensity: number,
    decaySec = 0.65,
    distance = 160
  ): void {
    let targetIdx = -1;
    let lowestIntensity = Infinity;

    for (let i = 0; i < this.activeLimit; i++) {
      const s = this.slots[i];
      if (!s.active) {
        targetIdx = i;
        break;
      }
      if (s.light.intensity < lowestIntensity) {
        lowestIntensity = s.light.intensity;
        targetIdx = i;
      }
    }

    if (targetIdx < 0) {
      targetIdx = this.roundRobin % this.activeLimit;
      this.roundRobin++;
    }

    const slot = this.slots[targetIdx];
    slot.light.position.copy(pos);
    slot.light.color.setRGB(r, g, b);
    slot.light.intensity = intensity;
    slot.light.distance = distance;
    slot.peakIntensity = intensity;
    slot.age = 0;
    slot.duration = Math.max(0.08, decaySec);
    slot.active = true;
  }

  public update(realDt: number): void {
    for (let i = 0; i < MAX_LIGHTS; i++) {
      const slot = this.slots[i];
      if (!slot.active) continue;
      if (i >= this.activeLimit) {
        slot.active = false;
        slot.light.intensity = 0;
        continue;
      }
      slot.age += realDt;
      const t = slot.age / slot.duration;
      if (t >= 1) {
        slot.active = false;
        slot.light.intensity = 0;
      } else {
        // easeOutExpo decay for razor HDR flash falling smoothly into residual glow
        const k = t === 0 ? 1 : Math.pow(2, -10 * t);
        slot.light.intensity = slot.peakIntensity * k;
      }
    }
  }

  public reset(): void {
    for (let i = 0; i < MAX_LIGHTS; i++) {
      this.slots[i].active = false;
      this.slots[i].light.intensity = 0;
    }
  }

  public getLights(out: THREE.PointLight[]): number {
    let count = 0;
    for (let i = 0; i < MAX_LIGHTS; i++) {
      out[count++] = this.slots[i].light;
    }
    return count;
  }
}
