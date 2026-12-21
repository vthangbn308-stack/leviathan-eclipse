import * as THREE from 'three';
import type { DirectorHooks } from '../config/types';
import type { DestructibleBuildings } from '../world/DestructibleBuildings';
import type { InstancedDebrisPool } from '../simulation/InstancedDebrisPool';
import type { BioInfectionGrid } from '../world/BioInfectionGrid';
import type { GPGPUSwarmEngine } from '../simulation/GPGPUSwarmEngine';
import type { OmegaHydraLeviathan } from './OmegaHydraLeviathan';
import type { AegisZeroTitan } from './AegisZeroTitan';

export type DuelPhase =
  | 'STALK'
  | 'CLASH'
  | 'GRAPPLE'
  | 'BEAM_STRUGGLE'
  | 'PARRIED_COUNTER'
  | 'ULTIMATE_SYNC';

const _mid = new THREE.Vector3();
const _dir = new THREE.Vector3();

const DUEL_LABELS: Record<DuelPhase, string> = {
  STALK: 'RÌNH MỒI',
  CLASH: 'VA CHẠM',
  GRAPPLE: 'GIẰNG CO',
  BEAM_STRUGGLE: 'ĐỐI ĐẦU TIA',
  PARRIED_COUNTER: 'PHẢN ĐÒN',
  ULTIMATE_SYNC: 'TUYỆT KỸ TỐI THƯỢNG'
};

export class AutonomousDuelDirector {
  public phase: DuelPhase = 'STALK';
  public phaseLabel = DUEL_LABELS.STALK;
  public pausedByShowreel = false;

  private phaseTimer = 0;
  private phaseDuration = 6.5;
  private actionFired = false;
  private railCooldown = 2.0;

  private readonly kaiju: OmegaHydraLeviathan;
  private readonly titan: AegisZeroTitan;
  private readonly buildings: DestructibleBuildings;
  private readonly debris: InstancedDebrisPool;
  private readonly bioGrid: BioInfectionGrid;
  private readonly swarm: GPGPUSwarmEngine;
  private readonly hooks: DirectorHooks;

  constructor(
    kaiju: OmegaHydraLeviathan,
    titan: AegisZeroTitan,
    buildings: DestructibleBuildings,
    debris: InstancedDebrisPool,
    bioGrid: BioInfectionGrid,
    swarm: GPGPUSwarmEngine,
    hooks: DirectorHooks
  ) {
    this.kaiju = kaiju;
    this.titan = titan;
    this.buildings = buildings;
    this.debris = debris;
    this.bioGrid = bioGrid;
    this.swarm = swarm;
    this.hooks = hooks;

    this.titan.onFootstep = (pos: THREE.Vector3) => {
      this.hooks.onCameraTrauma(0.14);
      this.hooks.onPlaySfx('footstep', pos.x, 0, pos.z, 0.45);
    };
  }

  public forceUltimateClash(): void {
    this.enterPhase('ULTIMATE_SYNC', 6.2);
    _mid.addVectors(this.kaiju.headPos, this.titan.chestPos).multiplyScalar(0.5);
    _dir.subVectors(this.titan.chestPos, this.kaiju.headPos).normalize();
    this.kaiju.triggerRoar(1.0);
    this.kaiju.rageLevel = 1.0;
    this.kaiju.swarmClawMode = 1.0;
    this.titan.overdrive = 1.0;
    this.titan.triggerDash(1.0);
    this.titan.triggerSlash(1.0);
    this.titan.triggerShieldHit(_mid);
    this.hooks.triggerVFX('bio_beam_clash', _mid, _dir, 1.25, {
      onImpact: () => {
        this.buildings.damageArea(_mid, 68, 0.55, this.debris, true);
        this.bioGrid.stampWorld(_mid.x, _mid.z, 46, 0.9);
        this.swarm.triggerBurst(_mid, 1.4);
      }
    });
    this.actionFired = true;
  }

  private enterPhase(next: DuelPhase, duration: number): void {
    this.phase = next;
    this.phaseLabel = DUEL_LABELS[next];
    this.phaseTimer = 0;
    this.phaseDuration = duration;
    this.actionFired = false;
  }

  public update(simDt: number, totalTime: number): void {
    if (simDt <= 0 || this.pausedByShowreel) return;

    this.phaseTimer += simDt;
    this.railCooldown -= simDt;

    const orbitAng = totalTime * 0.19;
    _mid.addVectors(this.kaiju.headPos, this.titan.chestPos).multiplyScalar(0.5);
    _dir.subVectors(this.titan.chestPos, this.kaiju.headPos).normalize();

    if (this.phase === 'STALK') {
      this.kaiju.moveTarget.set(Math.cos(orbitAng) * 44, 34 + Math.sin(totalTime * 0.9) * 14, Math.sin(orbitAng) * 44);
      this.titan.moveTarget.set(-Math.cos(orbitAng) * 42, 0, -Math.sin(orbitAng) * 42);
      this.kaiju.setBioBeam(false, this.titan.chestPos, 0);

      if (this.railCooldown <= 0) {
        this.railCooldown = 3.8;
        this.titan.fireRailguns(this.kaiju.corePos);
        this.hooks.onPlaySfx('railgun', this.titan.chestPos.x, 60, this.titan.chestPos.z, 0.7);
        this.hooks.onLightSpike(this.titan.chestPos, 0.4, 2.2, 3.0, 260, 0.35, 140);
      }
      if (!this.actionFired && this.phaseTimer > 2.4) {
        this.actionFired = true;
        this.kaiju.triggerRoar(0.85);
        this.hooks.onPlaySfx('roar', this.kaiju.headPos.x, 42, this.kaiju.headPos.z, 0.85);
      }
    } else if (this.phase === 'CLASH') {
      this.kaiju.moveTarget.set(Math.cos(orbitAng) * 26, 36, Math.sin(orbitAng) * 26);
      this.titan.moveTarget.set(-Math.cos(orbitAng) * 26, 0, -Math.sin(orbitAng) * 26);
      this.kaiju.setBioBeam(false, this.titan.chestPos, 0);

      if (!this.actionFired && this.phaseTimer > 1.2) {
        this.actionFired = true;
        this.titan.triggerDash(1.0);
        this.titan.triggerSlash(1.0);
        this.kaiju.rageLevel = 0.85;
        this.kaiju.swarmClawMode = 0.85;
        this.hooks.triggerVFX('space_rift_slash', _mid, _dir, 1.0, {
          onImpact: () => {
            this.buildings.damageArea(_mid, 52, 0.35, this.debris, true);
            this.swarm.triggerBurst(_mid, 0.85);
          }
        });
      }
    } else if (this.phase === 'GRAPPLE') {
      this.kaiju.moveTarget.set(Math.cos(orbitAng) * 19, 32, Math.sin(orbitAng) * 19);
      this.titan.moveTarget.set(-Math.cos(orbitAng) * 19, 0, -Math.sin(orbitAng) * 19);
      this.kaiju.rageLevel = 0.72;
      this.kaiju.swarmClawMode = 1.0;

      if (!this.actionFired && this.phaseTimer > 1.5) {
        this.actionFired = true;
        this.titan.triggerShieldHit(_mid);
        this.kaiju.triggerRoar(0.95);
        this.hooks.onCameraTrauma(0.55);
        this.hooks.onPlaySfx('roar', this.kaiju.headPos.x, 38, this.kaiju.headPos.z, 0.9);
        this.bioGrid.stampWorld(_mid.x, _mid.z, 34, 0.75);
      }
    } else if (this.phase === 'BEAM_STRUGGLE') {
      this.kaiju.moveTarget.set(-48, 42, -16);
      this.titan.moveTarget.set(46, 0, 16);
      this.kaiju.triggerRoar(1.0);
      this.kaiju.setBioBeam(true, _mid, 1.0);
      this.titan.triggerShieldHit(_mid);

      if (!this.actionFired && this.phaseTimer > 0.9) {
        this.actionFired = true;
        this.hooks.triggerVFX('bio_beam_clash', _mid, _dir, 1.0, {
          onImpact: () => {
            this.buildings.damageArea(_mid, 48, 0.32, this.debris, true);
          }
        });
      }
    } else if (this.phase === 'PARRIED_COUNTER') {
      this.kaiju.setBioBeam(false, this.titan.chestPos, 0);
      this.titan.triggerShieldHit(_mid);
      this.titan.moveTarget.set(22, 0, 8);
      this.kaiju.moveTarget.set(-56, 38, -22);

      if (!this.actionFired && this.phaseTimer > 1.0) {
        this.actionFired = true;
        this.titan.fireRailguns(this.kaiju.corePos);
        this.hooks.triggerVFX('emp_dome', this.titan.chestPos, _dir, 0.9, {
          onImpact: () => {
            this.buildings.damageArea(this.kaiju.headPos, 46, 0.36, this.debris, true);
          }
        });
      }
    } else if (this.phase === 'ULTIMATE_SYNC') {
      this.kaiju.moveTarget.set(-40, 44, -14);
      this.titan.moveTarget.set(40, 0, 14);
      this.kaiju.rageLevel = 1.0;
      this.kaiju.swarmClawMode = 1.0;
      this.kaiju.setBioBeam(this.phaseTimer < 4.5, _mid, 1.15);
      this.titan.overdrive = 1.0;
    }

    if (this.phaseTimer >= this.phaseDuration) {
      const order: DuelPhase[] = [
        'STALK',
        'CLASH',
        'GRAPPLE',
        'BEAM_STRUGGLE',
        'PARRIED_COUNTER',
        'ULTIMATE_SYNC'
      ];
      const nextIdx = (order.indexOf(this.phase) + 1) % order.length;
      const next = order[nextIdx];
      const dur = next === 'BEAM_STRUGGLE' ? 5.2 : next === 'ULTIMATE_SYNC' ? 5.6 : 4.8;
      this.enterPhase(next, dur);
    }
  }

  public reset(): void {
    this.enterPhase('STALK', 5.0);
    this.railCooldown = 1.8;
  }
}
