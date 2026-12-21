import * as THREE from 'three';
import type { VFXCallbacks, VFXEffectId, VFXHandle, VFXPhase } from '../config/types';
import type { ProceduralTextureBank } from '../core/ProceduralTextureBank';
import type { LightPool } from '../core/LightPool';
import type { TimeController } from '../core/TimeController';
import type { CinematicPostFX } from '../postfx/CinematicPostFX';
import type { GPGPUSwarmEngine } from '../simulation/GPGPUSwarmEngine';
import type { InstancedDebrisPool } from '../simulation/InstancedDebrisPool';
import { SlashAndRiftVFX } from './SlashAndRiftVFX';
import { VolumetricSingularityVFX } from './VolumetricSingularityVFX';
import { LightningAndScarsVFX } from './LightningAndScarsVFX';
import { SoftSmokeAndOrbitalVFX } from './SoftSmokeAndOrbitalVFX';

interface PooledSlot extends VFXHandle {
  callbacks: VFXCallbacks | null;
  phaseFlags: number; // bitmask tracking Telegraph / Charge / Impact / Rupture fired once
}

const POOL_SIZE = 10;

const EFFECT_DURATIONS: Record<VFXEffectId, number> = {
  orbital_laser: 4.4,
  space_rift_slash: 2.0,
  spore_mutagen: 3.4,
  emp_dome: 2.8,
  gravity_singularity: 4.8,
  bio_beam_clash: 3.6
};

export interface VFXWorldBindings {
  postFX: CinematicPostFX;
  lights: LightPool;
  time: TimeController;
  swarm: GPGPUSwarmEngine;
  debris: InstancedDebrisPool;
  onCameraTrauma: (amount: number) => void;
  onPlaySfx: (name: string, x?: number, y?: number, z?: number, intensity?: number) => void;
}

/**
 * Standardized triggerVFX() contract & VFXPool driving the mandatory 5-phase lifecycle:
 * 0.00-0.18 Telegraph -> 0.18-0.34 Anticipation -> 0.34-0.52 Climax Snap (4-frame Sakuga + 70ms Hit-Stop)
 * -> 0.52-0.72 Delayed Rupture -> 0.72-1.00 Aftermath.
 */
export class VFXManager {
  public readonly group = new THREE.Group();
  public readonly slash: SlashAndRiftVFX;
  public readonly singularity: VolumetricSingularityVFX;
  public readonly lightning: LightningAndScarsVFX;
  public readonly orbital: SoftSmokeAndOrbitalVFX;

  private readonly pool: PooledSlot[] = [];
  private nextId = 1;
  private bindings: VFXWorldBindings;

  constructor(
    textures: ProceduralTextureBank,
    depthTex: THREE.DepthTexture,
    cameraNear: number,
    cameraFar: number,
    bindings: VFXWorldBindings
  ) {
    this.bindings = bindings;
    this.slash = new SlashAndRiftVFX(textures);
    this.singularity = new VolumetricSingularityVFX(textures);
    this.lightning = new LightningAndScarsVFX(textures);
    this.orbital = new SoftSmokeAndOrbitalVFX(textures, depthTex, cameraNear, cameraFar);

    this.group.add(this.slash.group, this.singularity.group, this.lightning.group, this.orbital.group);

    for (let i = 0; i < POOL_SIZE; i++) {
      const slot: PooledSlot = {
        id: 0,
        effectId: 'orbital_laser',
        origin: new THREE.Vector3(),
        direction: new THREE.Vector3(0, 1, 0),
        intensity: 1,
        phase: 'done',
        progress: 1,
        duration: 2.5,
        active: false,
        callbacks: null,
        phaseFlags: 0,
        cancel() {
          this.active = false;
          this.phase = 'done';
        }
      };
      this.pool.push(slot);
    }
  }

  public setDepthResolution(w: number, h: number, depthTex: THREE.DepthTexture): void {
    this.orbital.setDepthResolution(w, h, depthTex);
  }

  public setRaymarchSteps(steps: number): void {
    this.singularity.setRaymarchSteps(steps);
  }

  public cancelAll(): void {
    for (let i = 0; i < this.pool.length; i++) {
      this.pool[i].cancel();
    }
    this.slash.group.visible = false;
    this.singularity.group.visible = false;
    this.orbital.setOrbitalBeam(false, 0, 0, 1, 0);
    this.orbital.setTelegraph(false, 0, 0, 1, 0, 0);
    this.orbital.setShockwaveDome(false, this.group.position, 1, 0, this.group.position);
    this.bindings.swarm.setSuction(this.group.position, 0);
    this.bindings.debris.setSuction(false);
  }

  public triggerVFX(
    effectId: VFXEffectId,
    originVec3: THREE.Vector3,
    directionVec3: THREE.Vector3,
    intensity = 1.0,
    callbacks?: VFXCallbacks
  ): VFXHandle | null {
    let slot = this.pool.find((s) => !s.active);
    if (!slot) {
      // Recycle oldest active slot
      slot = this.pool.reduce((a, b) => (a.progress > b.progress ? a : b));
    }

    (slot as { id: number }).id = this.nextId++;
    (slot as { effectId: VFXEffectId }).effectId = effectId;
    slot.origin.copy(originVec3);
    slot.direction.copy(directionVec3);
    if (slot.direction.lengthSq() < 0.001) slot.direction.set(0, 1, 0);
    slot.direction.normalize();
    (slot as { intensity: number }).intensity = Math.max(0.4, Math.min(1.6, intensity));
    slot.phase = 'telegraph';
    slot.progress = 0;
    slot.duration = EFFECT_DURATIONS[effectId];
    slot.active = true;
    slot.callbacks = callbacks ?? null;
    slot.phaseFlags = 0;
    return slot;
  }

  private getPhase(p: number): VFXPhase {
    if (p < 0.18) return 'telegraph';
    if (p < 0.34) return 'anticipation';
    if (p < 0.52) return 'climax';
    if (p < 0.72) return 'rupture';
    if (p < 1.0) return 'aftermath';
    return 'done';
  }

  public update(simDt: number, totalTime: number, cameraPos: THREE.Vector3): void {
    this.lightning.update(simDt, totalTime);
    this.orbital.update(simDt, totalTime, cameraPos);

    let showSlash = false;
    let showSingularity = false;
    let showOrbital = false;
    let showTelegraph = false;
    let showShockwave = false;
    let suctionActive = false;

    for (let i = 0; i < this.pool.length; i++) {
      const s = this.pool[i];
      if (!s.active) continue;

      if (simDt > 0) {
        s.progress += simDt / s.duration;
      }

      if (s.progress >= 1.0) {
        s.active = false;
        s.phase = 'done';
        continue;
      }

      s.phase = this.getPhase(s.progress);
      const p = s.progress;

      // Phase 1: Telegraph (0.00–0.18)
      if ((s.phaseFlags & 1) === 0) {
        s.phaseFlags |= 1;
        s.callbacks?.onTelegraph?.();
        this.bindings.onPlaySfx('charge', s.origin.x, s.origin.y, s.origin.z, s.intensity);
      }

      if (p < 0.34 && (s.effectId === 'orbital_laser' || s.effectId === 'spore_mutagen' || s.effectId === 'emp_dome' || s.effectId === 'gravity_singularity')) {
        showTelegraph = true;
        const hex = s.effectId === 'orbital_laser' ? 0xff3b6e : s.effectId === 'gravity_singularity' ? 0xb438ff : 0x00f6ff;
        this.orbital.setTelegraph(true, s.origin.x, s.origin.z, 34 + p * 85, p < 0.18 ? p / 0.18 : 1.0, hex);
      }

      // Phase 2: Anticipation (0.18–0.34) — negative-radial suction & desaturation pullback
      if (p >= 0.18 && p < 0.34) {
        if ((s.phaseFlags & 2) === 0) {
          s.phaseFlags |= 2;
          s.callbacks?.onCharge?.();
        }
        const k = (p - 0.18) / 0.16;
        this.bindings.postFX.setAnticipation(Math.sin(k * Math.PI) * 0.72);
        this.bindings.swarm.setSuction(s.origin, 1.35 * s.intensity);
        suctionActive = true;
        if (s.effectId === 'gravity_singularity') {
          this.bindings.debris.setSuction(true, s.origin, 1.25);
        }
      }

      // Phase 3: Climax Snap (0.34–0.52) — 4-Frame Sakuga + 70ms Hit-Stop + LightPool HDR spike
      if (p >= 0.34 && (s.phaseFlags & 4) === 0) {
        s.phaseFlags |= 4;
        s.callbacks?.onImpact?.();

        const isHeavySakuga =
          s.effectId === 'space_rift_slash' ||
          s.effectId === 'orbital_laser' ||
          s.effectId === 'bio_beam_clash' ||
          s.effectId === 'gravity_singularity';

        if (isHeavySakuga) {
          const mode = s.effectId === 'space_rift_slash' ? 1 : s.effectId === 'orbital_laser' ? 3 : 2;
          this.bindings.postFX.triggerImpactFrames(mode, 4, 0.92 * s.intensity, 0.95);
          this.bindings.time.triggerHitStop(0.07);
        }

        const crimson = s.effectId === 'orbital_laser' || s.effectId === 'space_rift_slash';
        this.bindings.lights.spike(
          s.origin,
          crimson ? 3.2 : s.effectId === 'gravity_singularity' ? 2.1 : 0.4,
          crimson ? 0.65 : s.effectId === 'gravity_singularity' ? 0.45 : 2.6,
          crimson ? 0.4 : 3.4,
          crimson ? 520 * s.intensity : 420 * s.intensity,
          0.95,
          210
        );
        this.bindings.onCameraTrauma(isHeavySakuga ? 0.88 : 0.56);
        this.bindings.swarm.triggerBurst(s.origin, 1.2 * s.intensity);
        this.orbital.spawnSmokeBurst(s.origin, 18, 18, !crimson);
        this.lightning.strikeBurst(s.origin, 54 * s.intensity, crimson);
        this.lightning.stampBurnScar(s.origin.x, s.origin.z, 26 * s.intensity);
        this.bindings.onPlaySfx(s.effectId, s.origin.x, s.origin.y, s.origin.z, s.intensity);
      }

      // Phase 4: Delayed Rupture (0.52–0.72) — secondary lightning & collapse cascade
      if (p >= 0.52 && (s.phaseFlags & 8) === 0) {
        s.phaseFlags |= 8;
        s.callbacks?.onRupture?.();
        this.lightning.strikeBurst(s.origin, 68 * s.intensity, s.effectId === 'orbital_laser');
        this.orbital.spawnSmokeBurst(s.origin, 14, 24, s.effectId === 'spore_mutagen');
        if (s.effectId === 'gravity_singularity') {
          this.bindings.swarm.triggerBurst(s.origin, 1.85);
          this.bindings.postFX.triggerImpactFrames(2, 4, 1.0, 1.0);
          this.bindings.time.triggerHitStop(0.07);
        }
      }

      // Render active effect visuals
      if (s.effectId === 'space_rift_slash') {
        showSlash = true;
        this.slash.setState(true, s.origin, s.direction, p, s.intensity, totalTime);
      } else if (s.effectId === 'gravity_singularity') {
        showSingularity = true;
        this.singularity.setState(true, s.origin, p, s.intensity, totalTime, cameraPos);
        if (p < 0.56) {
          this.bindings.swarm.setSuction(s.origin, 2.2);
          this.bindings.debris.setSuction(true, s.origin, 1.8);
          suctionActive = true;
        }
      } else if (s.effectId === 'orbital_laser') {
        if (p >= 0.34) {
          showOrbital = true;
          const beamT = (p - 0.34) / 0.66;
          const fade = beamT < 0.55 ? 1.0 : Math.max(0, 1.0 - (beamT - 0.55) / 0.45);
          this.orbital.setOrbitalBeam(true, s.origin.x, s.origin.z, (0.85 + Math.sin(beamT * 3.14) * 0.65) * s.intensity, fade);
          showShockwave = true;
          this.orbital.setShockwaveDome(true, s.origin, 0.5 + beamT * 3.8, fade * 0.85, cameraPos, 0xff3b6e);
        }
      } else if (s.effectId === 'emp_dome' || s.effectId === 'spore_mutagen' || s.effectId === 'bio_beam_clash') {
        if (p >= 0.3) {
          const t = (p - 0.3) / 0.7;
          const fade = Math.max(0, 1.0 - t);
          showShockwave = true;
          const hex = s.effectId === 'bio_beam_clash' ? 0xff4593 : s.effectId === 'spore_mutagen' ? 0x1aff9c : 0x00f6ff;
          this.orbital.setShockwaveDome(true, s.origin, 0.4 + t * 4.4, fade, cameraPos, hex);
          if (s.effectId === 'bio_beam_clash') {
            showSlash = true;
            this.slash.setState(true, s.origin, s.direction, p, s.intensity * 1.15, totalTime);
          }
        }
      }
    }

    if (!showSlash) this.slash.group.visible = false;
    if (!showSingularity) this.singularity.group.visible = false;
    if (!showOrbital) this.orbital.setOrbitalBeam(false, 0, 0, 1, 0);
    if (!showTelegraph) this.orbital.setTelegraph(false, 0, 0, 1, 0, 0);
    if (!showShockwave) this.orbital.setShockwaveDome(false, this.group.position, 1, 0, cameraPos);
    if (!suctionActive) {
      this.bindings.swarm.setSuction(this.group.position, 0);
      this.bindings.debris.setSuction(false);
    }
  }

  public dispose(): void {
    this.slash.dispose();
    this.singularity.dispose();
    this.lightning.dispose();
    this.orbital.dispose();
  }
}
