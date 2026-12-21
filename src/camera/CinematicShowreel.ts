import * as THREE from 'three';
import { SHOWREEL_DURATION } from '../config/presets';
import type { DirectorHooks } from '../config/types';
import type { AICinematographer } from './AICinematographer';
import type { OmegaHydraLeviathan } from '../entities/OmegaHydraLeviathan';
import type { AegisZeroTitan } from '../entities/AegisZeroTitan';
import type { AutonomousDuelDirector } from '../entities/AutonomousDuelDirector';
import type { DroneBoidsSystem } from '../simulation/DroneBoidsSystem';
import type { DestructibleBuildings } from '../world/DestructibleBuildings';
import type { InstancedDebrisPool } from '../simulation/InstancedDebrisPool';
import type { BioInfectionGrid } from '../world/BioInfectionGrid';
import type { BioCritterSystem } from '../simulation/BioCritterSystem';
import type { GPGPUSwarmEngine } from '../simulation/GPGPUSwarmEngine';
import type { TimeController } from '../core/TimeController';

const _camPos = new THREE.Vector3();
const _camLook = new THREE.Vector3();
const _dronePos = new THREE.Vector3();
const _droneFwd = new THREE.Vector3();
const _mid = new THREE.Vector3();
const _dir = new THREE.Vector3();

/**
 * 1-Click 60-Second Choreographed 5-Act Movie Mode ("KỊCH BẢN ĐIỆN ẢNH 60 GIÂY").
 */
export class CinematicShowreel {
  public active = false;
  public elapsed = 0;
  public currentAct = '';

  private firedFlags = 0;

  private readonly camera: AICinematographer;
  private readonly kaiju: OmegaHydraLeviathan;
  private readonly titan: AegisZeroTitan;
  private readonly duel: AutonomousDuelDirector;
  private readonly drones: DroneBoidsSystem;
  private readonly buildings: DestructibleBuildings;
  private readonly debris: InstancedDebrisPool;
  private readonly bioGrid: BioInfectionGrid;
  private readonly critters: BioCritterSystem;
  private readonly swarm: GPGPUSwarmEngine;
  private readonly time: TimeController;
  private readonly hooks: DirectorHooks;

  private readonly onCancelVFX: (() => void) | null;

  constructor(
    camera: AICinematographer,
    kaiju: OmegaHydraLeviathan,
    titan: AegisZeroTitan,
    duel: AutonomousDuelDirector,
    drones: DroneBoidsSystem,
    buildings: DestructibleBuildings,
    debris: InstancedDebrisPool,
    bioGrid: BioInfectionGrid,
    critters: BioCritterSystem,
    swarm: GPGPUSwarmEngine,
    time: TimeController,
    hooks: DirectorHooks,
    onCancelVFX?: () => void
  ) {
    this.camera = camera;
    this.kaiju = kaiju;
    this.titan = titan;
    this.duel = duel;
    this.drones = drones;
    this.buildings = buildings;
    this.debris = debris;
    this.bioGrid = bioGrid;
    this.critters = critters;
    this.swarm = swarm;
    this.time = time;
    this.hooks = hooks;
    this.onCancelVFX = onCancelVFX ?? null;
  }

  public start(): void {
    this.onCancelVFX?.();
    this.kaiju.setBioBeam(false, this.titan.chestPos, 0);
    this.active = true;
    this.elapsed = 0;
    this.firedFlags = 0;
    this.duel.pausedByShowreel = true;
    this.time.setFrozen(false);
    this.time.setAutoScale(1.0);
    this.currentAct = 'MÀN 1: BÓNG MA TRONG MƯA';
  }

  public stop(): void {
    this.active = false;
    this.duel.pausedByShowreel = false;
    this.camera.clearScriptedShot();
    this.time.setAutoScale(1.0);
    this.currentAct = '';
  }

  public toggle(): boolean {
    if (this.active) {
      this.stop();
    } else {
      this.start();
    }
    return this.active;
  }

  public update(realDt: number): void {
    if (!this.active) return;

    this.elapsed += realDt;
    const t = this.elapsed;

    if (t >= SHOWREEL_DURATION) {
      this.stop();
      return;
    }

    _mid.addVectors(this.kaiju.headPos, this.titan.chestPos).multiplyScalar(0.5);
    _dir.subVectors(this.titan.chestPos, this.kaiju.headPos).normalize();

    if (t < 12) {
      // ACT 1 (0-12s): Rain-soaked street low angle; Omega-Hydra emerges roaring as bio-veins ignite asphalt
      this.currentAct = 'MÀN 1/5: BÓNG MA TRONG MƯA';
      this.time.setAutoScale(1.0);
      this.kaiju.moveTarget.set(-18, 38, -6);
      this.titan.moveTarget.set(78, 0, 26);
      this.kaiju.setBioBeam(false, this.titan.chestPos, 0);

      if ((this.firedFlags & 1) === 0) {
        this.firedFlags |= 1;
        this.kaiju.triggerRoar(1.0);
        this.kaiju.rageLevel = 0.72;
        this.bioGrid.stampWorld(-18, -6, 52, 1.0);
        this.hooks.onPlaySfx('roar', -18, 40, -6, 1.0);
        this.hooks.onLightSpike(this.kaiju.headPos, 0.2, 2.2, 2.8, 220, 1.1, 160);
      }

      const p = t / 12;
      _camPos.set(-46 + p * 28, 12.5 + p * 12, 74 - p * 16);
      _camLook.copy(this.kaiju.headPos);
      this.camera.setScriptedShot(_camPos, _camLook, 56);
    } else if (t < 24) {
      // ACT 2 (12-24s): Kamikaze Drone FPV dive-bombing run through skyscraper canyon
      this.currentAct = 'MÀN 2/5: BÃO DRONE VALKYRIE';
      this.time.setAutoScale(1.0);
      this.kaiju.rageLevel = 0.9;
      this.kaiju.moveTarget.set(-28, 42, -12);

      if ((this.firedFlags & 2) === 0) {
        this.firedFlags |= 2;
        this.titan.fireRailguns(this.kaiju.corePos);
        this.hooks.onPlaySfx('railgun', this.titan.chestPos.x, 60, this.titan.chestPos.z, 0.9);
      }

      this.drones.getLiveDronePose(_dronePos, _droneFwd);
      _camPos.copy(_dronePos).addScaledVector(_droneFwd, -6.5);
      _camPos.y += 3.0;
      _camLook.copy(this.kaiju.corePos);
      this.camera.setScriptedShot(_camPos, _camLook, 68);
    } else if (t < 38) {
      // ACT 3 (24-38s): Aegis-Zero thruster dash + Space-Rift Plasma Greatsword cleave (4-frame Sakuga)
      this.currentAct = 'MÀN 3/5: LƯỠI KIẾM XÉ KHÔNG GIAN';
      const local = t - 24;
      this.titan.moveTarget.set(16, 0, 8);
      this.titan.triggerDash(local < 5 ? 1.0 : 0.25);

      if (local > 3.2 && (this.firedFlags & 4) === 0) {
        this.firedFlags |= 4;
        this.titan.triggerSlash(1.0);
        this.hooks.triggerVFX('space_rift_slash', _mid, _dir, 1.3, {
          onImpact: () => {
            this.buildings.damageArea(_mid, 60, 0.45, this.debris, true);
          }
        });
      }

      this.time.setAutoScale(local > 4.2 && local < 7.2 ? 0.32 : 1.0);
      const a = 0.55 + local * 0.14;
      _camPos.set(Math.cos(a) * 88, 44 + local * 1.4, Math.sin(a) * 88);
      _camLook.copy(_mid);
      this.camera.setScriptedShot(_camPos, _camLook, 54);
    } else if (t < 50) {
      // ACT 4 (38-50s): GPGPU Spore-Claw tidal surge + Dual Destruction collapsing central towers + Bio-Critters
      this.currentAct = 'MÀN 4/5: THỦY TRIỀU BÀO TỬ';
      const local = t - 38;
      this.time.setAutoScale(1.0);
      this.kaiju.swarmClawMode = 1.0;
      this.kaiju.rageLevel = 1.0;

      if ((this.firedFlags & 8) === 0) {
        this.firedFlags |= 8;
        this.kaiju.triggerRoar(1.0);
        this.hooks.triggerVFX('spore_mutagen', _mid, _dir, 1.25, {
          onImpact: () => {
            this.bioGrid.stampWorld(_mid.x, _mid.z, 78, 1.0);
            this.buildings.damageArea(_mid, 92, 0.65, this.debris, true);
            this.critters.spawnBurst(_mid, 140);
            this.swarm.triggerBurst(_mid, 1.5);
          }
        });
      }

      if (local > 5.5 && (this.firedFlags & 16) === 0) {
        this.firedFlags |= 16;
        this.hooks.triggerVFX('gravity_singularity', _mid, _dir, 1.1);
      }

      const a = 2.4 + local * 0.18;
      _camPos.set(Math.cos(a) * 114, 98 + Math.sin(local * 0.5) * 14, Math.sin(a) * 114);
      _camLook.copy(_mid);
      this.camera.setScriptedShot(_camPos, _camLook, 58);
    } else {
      // ACT 5 (50-60s): Synchronized Beam-vs-Slash Ultimate Clash + Orbital Hyper-Laser in 0.15x Bullet-Time
      this.currentAct = 'MÀN 5/5: ĐẠI CHIẾN NHẬT THỰC';
      const local = t - 50;
      this.kaiju.moveTarget.set(-38, 42, -12);
      this.titan.moveTarget.set(38, 0, 12);
      this.kaiju.setBioBeam(local < 7.5, _mid, 1.25);
      this.titan.overdrive = 1.0;
      this.titan.triggerShieldHit(_mid);

      if ((this.firedFlags & 32) === 0) {
        this.firedFlags |= 32;
        this.hooks.triggerVFX('bio_beam_clash', _mid, _dir, 1.35);
      }
      if (local > 2.8 && (this.firedFlags & 64) === 0) {
        this.firedFlags |= 64;
        this.hooks.triggerVFX('orbital_laser', _mid, _dir, 1.35, {
          onImpact: () => {
            this.buildings.damageArea(_mid, 110, 0.72, this.debris, true);
          }
        });
      }

      this.time.setAutoScale(local > 3.5 && local < 7.5 ? 0.15 : 0.75);
      const a = 4.2 + local * 0.25;
      _camPos.set(Math.cos(a) * 118, 86 + local * 4.2, Math.sin(a) * 118);
      _camLook.copy(_mid);
      this.camera.setScriptedShot(_camPos, _camLook, 56);
    }
  }
}
