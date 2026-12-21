import * as THREE from 'three';
import { DEFAULT_QUALITY_TIER, QUALITY_PRESETS } from './config/presets';
import type { DirectorHooks, GodToolId, QualityTier, SimulationTelemetry } from './config/types';
import { Engine } from './core/Engine';
import { ProceduralTextureBank } from './core/ProceduralTextureBank';
import { LightPool } from './core/LightPool';
import { TimeController } from './core/TimeController';
import { CinematicPostFX } from './postfx/CinematicPostFX';
import { CyberpunkMetropolis } from './world/CyberpunkMetropolis';
import { BioInfectionGrid } from './world/BioInfectionGrid';
import { GPGPUSwarmEngine } from './simulation/GPGPUSwarmEngine';
import { BioCritterSystem } from './simulation/BioCritterSystem';
import { DroneBoidsSystem } from './simulation/DroneBoidsSystem';
import { InstancedDebrisPool } from './simulation/InstancedDebrisPool';
import { OmegaHydraLeviathan } from './entities/OmegaHydraLeviathan';
import { AegisZeroTitan } from './entities/AegisZeroTitan';
import { AutonomousDuelDirector } from './entities/AutonomousDuelDirector';
import { VFXManager } from './vfx/VFXManager';
import { AICinematographer } from './camera/AICinematographer';
import { CinematicShowreel } from './camera/CinematicShowreel';
import { ProceduralAudioEngine } from './audio/ProceduralAudioEngine';
import { DirectorHUD } from './ui/DirectorHUD';

// Module-scoped scratch objects — ZERO runtime heap allocations in animate()
const _lightsScratch: THREE.PointLight[] = [];
const _raycaster = new THREE.Raycaster();
const _ndc = new THREE.Vector2();
const _groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const _hitPoint = new THREE.Vector3();
const _hitDir = new THREE.Vector3(0, 1, 0);
const _upVec = new THREE.Vector3(0, 1, 0);
const _midScratch = new THREE.Vector3();

class LeviathanEclipseApp {
  private readonly engine: Engine;
  private readonly textures: ProceduralTextureBank;
  private readonly lights: LightPool;
  private readonly time: TimeController;
  private readonly postFX: CinematicPostFX;
  private readonly metropolis: CyberpunkMetropolis;
  private readonly bioGrid: BioInfectionGrid;
  private readonly swarm: GPGPUSwarmEngine;
  private readonly critters: BioCritterSystem;
  private readonly drones: DroneBoidsSystem;
  private readonly debris: InstancedDebrisPool;
  private readonly kaiju: OmegaHydraLeviathan;
  private readonly titan: AegisZeroTitan;
  private readonly duel: AutonomousDuelDirector;
  private readonly vfx: VFXManager;
  private readonly camDirector: AICinematographer;
  private readonly showreel: CinematicShowreel;
  private readonly audio: ProceduralAudioEngine;
  private readonly hud: DirectorHUD;

  private qualityTier: QualityTier = DEFAULT_QUALITY_TIER;
  private boost512 = false;
  private activeTool: GodToolId = 'orbital_laser';
  private rafId = 0;
  private lastNow = performance.now();
  private fpsAccum = 0;
  private fpsFrames = 0;
  private fpsValue = 60;
  private frameMsValue = 16.6;
  private telemetryTimer = 0;
  private statusText = 'CHỜ KÍCH HOẠT';
  private started = false;
  private pointerDownPos = { x: 0, y: 0 };

  private readonly onResizeBound: () => void;
  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onPointerDownBound: (e: PointerEvent) => void;
  private readonly onPointerUpBound: (e: PointerEvent) => void;
  private readonly onBeforeUnloadBound: () => void;

  constructor(canvas: HTMLCanvasElement) {
    const budget = QUALITY_PRESETS[this.qualityTier];

    this.engine = new Engine(canvas, budget);
    this.textures = new ProceduralTextureBank();
    this.lights = new LightPool(this.engine.scene, budget.pooledLights);
    this.time = new TimeController();
    this.audio = new ProceduralAudioEngine();
    this.postFX = new CinematicPostFX(this.engine.renderer, this.engine.scene, this.engine.camera, budget);

    // World & Bio-Infection
    this.bioGrid = new BioInfectionGrid(this.engine.renderer, budget.bioGridSize);
    this.debris = new InstancedDebrisPool(6000, this.textures);
    this.debris.setActiveLimit(budget.debrisCount);

    this.metropolis = new CyberpunkMetropolis(this.textures, (x, z, r, amt) => {
      this.bioGrid.stampWorld(x, z, r, amt);
      this.metropolis.buildings.addInfectionNear(x, z, r, amt * 0.65);
    });
    this.metropolis.setBioTexture(this.bioGrid.texture);
    this.metropolis.setRainCount(budget.rainCount);
    this.engine.scene.add(this.metropolis.group);
    this.engine.scene.add(this.debris.mesh);

    // Simulation Systems
    this.swarm = new GPGPUSwarmEngine(this.engine.renderer, this.textures, budget.gpgpuSize);
    this.engine.scene.add(this.swarm.points);

    this.critters = new BioCritterSystem(1200, this.textures);
    this.critters.setActiveCount(budget.critterCount);
    this.engine.scene.add(this.critters.mesh);

    this.drones = new DroneBoidsSystem(5000);
    this.drones.setActiveCount(budget.droneCount);
    this.engine.scene.add(this.drones.group);

    // Camera Director
    this.camDirector = new AICinematographer(this.engine.camera, canvas);

    // Trinity Entities
    this.kaiju = new OmegaHydraLeviathan(
      this.textures,
      this.metropolis.lightPosUniform,
      this.metropolis.lightColUniform
    );
    this.kaiju.setRaymarchSteps(budget.raymarchSteps);
    this.engine.scene.add(this.kaiju.group);

    this.titan = new AegisZeroTitan(
      this.textures,
      this.engine.depthTexture,
      this.metropolis.lightPosUniform,
      this.metropolis.lightColUniform,
      this.engine.camera.near,
      this.engine.camera.far
    );
    this.titan.setDepthResolution(this.engine.opaqueDepthRT.width, this.engine.opaqueDepthRT.height, this.engine.depthTexture);
    this.engine.scene.add(this.titan.group);

    // VFX Manager (5-Phase Lifecycle)
    this.vfx = new VFXManager(
      this.textures,
      this.engine.depthTexture,
      this.engine.camera.near,
      this.engine.camera.far,
      {
        postFX: this.postFX,
        lights: this.lights,
        time: this.time,
        swarm: this.swarm,
        debris: this.debris,
        onCameraTrauma: (amt) => this.camDirector.addTrauma(amt),
        onPlaySfx: (name, _x, _y, _z, intensity) => this.audio.playSfx(name, intensity ?? 0.8)
      }
    );
    this.vfx.setRaymarchSteps(budget.raymarchSteps);
    this.vfx.setDepthResolution(this.engine.opaqueDepthRT.width, this.engine.opaqueDepthRT.height, this.engine.depthTexture);
    this.engine.scene.add(this.vfx.group);

    this.metropolis.buildings.onCollapseBurst = (pos, rad) => {
      this.vfx.orbital.spawnSmokeBurst(pos, 10, rad * 0.7, false);
    };

    const hooks: DirectorHooks = {
      triggerVFX: (effectId, origin, direction, intensity, callbacks) =>
        this.vfx.triggerVFX(effectId, origin, direction, intensity, callbacks),
      onImpactFrame: (mode, frames, blur, chroma) => this.postFX.triggerImpactFrames(mode, frames, blur, chroma),
      onAnticipationPullback: (amt) => this.postFX.setAnticipation(amt),
      onCameraTrauma: (amt) => this.camDirector.addTrauma(amt),
      onHitStop: (dur) => this.time.triggerHitStop(dur),
      onLightSpike: (pos, r, g, b, intensity, decaySec, dist) => this.lights.spike(pos, r, g, b, intensity, decaySec, dist),
      onPlaySfx: (name, _x, _y, _z, intensity) => this.audio.playSfx(name, intensity ?? 0.8)
    };

    this.duel = new AutonomousDuelDirector(
      this.kaiju,
      this.titan,
      this.metropolis.buildings,
      this.debris,
      this.bioGrid,
      this.swarm,
      hooks
    );

    this.showreel = new CinematicShowreel(
      this.camDirector,
      this.kaiju,
      this.titan,
      this.duel,
      this.drones,
      this.metropolis.buildings,
      this.debris,
      this.bioGrid,
      this.critters,
      this.swarm,
      this.time,
      hooks,
      () => {
        this.vfx.cancelAll();
        this.lights.reset();
        this.kaiju.setBioBeam(false, this.titan.chestPos, 0);
      }
    );

    this.hud = new DirectorHUD({
      onIgnite: () => this.ignite(),
      onSelectTool: (tool) => this.selectTool(tool),
      onToggleShowreel: () => this.toggleShowreel(),
      onTimeScaleChange: (scale) => {
        this.time.setUserScale(scale);
        if (scale > 0.01) this.time.setFrozen(false);
      },
      onToggleFreeze: () => this.time.toggleFreeze(),
      onQualityChange: (tier) => this.applyQualityTier(tier),
      onToggleBoost512: () => this.toggleBoost512(),
      onCycleCamera: () => this.camDirector.cycleMode(),
      onToggleImpactFrames: () => {
        this.postFX.impactFramesEnabled = !this.postFX.impactFramesEnabled;
      },
      onRandomizeMutation: () => this.randomizeMutation(),
      onToggleMute: () => this.audio.toggleMute(),
      onRebuildCity: () => this.rebuildCity()
    });

    this.engine.setContextLostCallback((lost) => {
      this.statusText = lost ? 'MẤT NGỮ CẢNH WEBGL' : 'ĐANG KHÔI PHỤC';
    });

    // Event handlers
    this.onResizeBound = () => this.handleResize();
    this.onKeyDownBound = (e: KeyboardEvent) => this.handleKeyDown(e);
    this.onPointerDownBound = (e: PointerEvent) => {
      this.pointerDownPos.x = e.clientX;
      this.pointerDownPos.y = e.clientY;
    };
    this.onPointerUpBound = (e: PointerEvent) => this.handleCanvasClick(e);
    this.onBeforeUnloadBound = () => this.dispose();

    window.addEventListener('resize', this.onResizeBound);
    window.addEventListener('keydown', this.onKeyDownBound);
    canvas.addEventListener('pointerdown', this.onPointerDownBound);
    canvas.addEventListener('pointerup', this.onPointerUpBound);
    window.addEventListener('beforeunload', this.onBeforeUnloadBound);

    // Run boot shader compile & hidden 1-frame GPGPU pre-warm
    this.preWarm();
    this.pushTelemetry();

    // Start render loop immediately so the live Blade Runner city animates behind Ignition Veil
    this.rafId = requestAnimationFrame((now) => this.loop(now));
  }

  private preWarm(): void {
    this.bioGrid.update(0.016, 1);
    this.swarm.update(0.016, 0.016);
    this.engine.preWarm();
    this.postFX.render(0.016, 0.016);
  }

  public ignite(): void {
    this.started = true;
    this.audio.unlock();
    this.hud.dismissVeil();
    this.statusText = 'GIAO TRANH';
    this.kaiju.triggerRoar(0.95);
    this.audio.playSfx('roar', 0.9);
    // Immediate dramatic welcome spark
    _midScratch.set(0, 28, 0);
    this.lights.spike(_midScratch, 0.2, 2.5, 3.2, 340, 1.0, 180);
  }

  private selectTool(tool: GodToolId): void {
    this.activeTool = tool;
    if (tool === 'ultimate_clash') {
      this.duel.forceUltimateClash();
    } else if (tool === 'time_freeze') {
      this.time.toggleFreeze();
    }
  }

  private toggleShowreel(): void {
    if (!this.started) this.ignite();
    const running = this.showreel.toggle();
    this.statusText = running ? 'PHIM 60 GIÂY' : this.duel.phaseLabel;
  }

  private randomizeMutation(): void {
    const preset = this.bioGrid.randomizeMutation();
    this.critters.mutateRules();
    this.metropolis.setBioHueShift(preset.hueShift);
    this.statusText = `ĐỘT BIẾN: ${preset.name.toUpperCase()}`;
  }

  private rebuildCity(): void {
    this.metropolis.rebuild();
    this.bioGrid.reset();
    this.debris.clear();
    this.vfx.lightning.clearScars();
    this.kaiju.reset();
    this.titan.reset();
    this.duel.reset();
    this.statusText = 'ĐÃ TÁI TẠO ĐÔ THỊ';
  }

  private applyQualityTier(tier: QualityTier): void {
    this.qualityTier = tier;
    if (tier !== 'overdrive') this.boost512 = false;
    const b = QUALITY_PRESETS[tier];

    this.engine.applyQuality(b);
    this.postFX.applyQuality(b);
    this.lights.setActiveLimit(b.pooledLights);
    this.bioGrid.setSize(b.bioGridSize);
    this.metropolis.setBioTexture(this.bioGrid.texture);
    this.metropolis.setRainCount(b.rainCount);
    this.debris.setActiveLimit(b.debrisCount);
    this.drones.setActiveCount(b.droneCount);
    this.critters.setActiveCount(b.critterCount);
    this.kaiju.setRaymarchSteps(b.raymarchSteps);
    this.vfx.setRaymarchSteps(b.raymarchSteps);
    this.swarm.setResolution(this.boost512 && tier === 'overdrive' ? b.gpgpuBoostSize : b.gpgpuSize, this.engine.pixelRatio);
    this.titan.setDepthResolution(this.engine.opaqueDepthRT.width, this.engine.opaqueDepthRT.height, this.engine.depthTexture);
    this.vfx.setDepthResolution(this.engine.opaqueDepthRT.width, this.engine.opaqueDepthRT.height, this.engine.depthTexture);
  }

  private toggleBoost512(): void {
    if (this.qualityTier !== 'overdrive') return;
    this.boost512 = !this.boost512;
    const b = QUALITY_PRESETS.overdrive;
    this.swarm.setResolution(this.boost512 ? b.gpgpuBoostSize : b.gpgpuSize, this.engine.pixelRatio);
  }

  private handleResize(): void {
    this.engine.resize(window.innerWidth, window.innerHeight);
    this.postFX.resize();
    this.swarm.setResolution(this.swarm.size, this.engine.pixelRatio);
    this.titan.setDepthResolution(this.engine.opaqueDepthRT.width, this.engine.opaqueDepthRT.height, this.engine.depthTexture);
    this.vfx.setDepthResolution(this.engine.opaqueDepthRT.width, this.engine.opaqueDepthRT.height, this.engine.depthTexture);
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (e.repeat) return;
    switch (e.code) {
      case 'Digit1': this.selectTool('orbital_laser'); break;
      case 'Digit2': this.selectTool('spore_mutagen'); break;
      case 'Digit3': this.selectTool('emp_dome'); break;
      case 'Digit4': this.selectTool('gravity_singularity'); break;
      case 'Digit5': this.selectTool('ultimate_clash'); break;
      case 'Digit6': this.selectTool('time_freeze'); break;
      case 'Space':
        e.preventDefault();
        this.time.toggleFreeze();
        break;
      case 'KeyC':
        this.camDirector.cycleMode();
        break;
      case 'KeyM':
        this.toggleShowreel();
        break;
      case 'KeyH':
        this.hud.toggleVisible();
        break;
      case 'KeyR':
        this.rebuildCity();
        break;
      case 'Period':
        if (this.time.frozen) this.time.requestFrameStep();
        break;
      default: break;
    }
  }

  private handleCanvasClick(e: PointerEvent): void {
    if (!this.started || e.button !== 0) return;
    const dx = e.clientX - this.pointerDownPos.x;
    const dy = e.clientY - this.pointerDownPos.y;
    if (dx * dx + dy * dy > 36) return; // Ignore camera drags

    _ndc.x = (e.clientX / window.innerWidth) * 2 - 1;
    _ndc.y = -(e.clientY / window.innerHeight) * 2 + 1;
    _raycaster.setFromCamera(_ndc, this.engine.camera);
    if (!_raycaster.ray.intersectPlane(_groundPlane, _hitPoint)) return;

    _hitPoint.x = Math.max(-180, Math.min(180, _hitPoint.x));
    _hitPoint.z = Math.max(-180, Math.min(180, _hitPoint.z));
    _hitPoint.y = 4;

    if (this.activeTool === 'orbital_laser') {
      this.vfx.triggerVFX('orbital_laser', _hitPoint, _upVec, 1.2, {
        onImpact: () => {
          this.metropolis.buildings.damageArea(_hitPoint, 68, 0.72, this.debris, true);
          this.bioGrid.stampWorld(_hitPoint.x, _hitPoint.z, 34, 0.85);
        }
      });
    } else if (this.activeTool === 'spore_mutagen') {
      const preset = this.bioGrid.randomizeMutation();
      this.metropolis.setBioHueShift(preset.hueShift);
      this.critters.mutateRules();
      this.vfx.triggerVFX('spore_mutagen', _hitPoint, _upVec, 1.15, {
        onImpact: () => {
          this.bioGrid.stampWorld(_hitPoint.x, _hitPoint.z, 72, 1.0);
          this.metropolis.buildings.addInfectionNear(_hitPoint.x, _hitPoint.z, 84, 0.9);
          this.critters.spawnBurst(_hitPoint, 110);
        }
      });
    } else if (this.activeTool === 'emp_dome') {
      this.vfx.triggerVFX('emp_dome', _hitPoint, _upVec, 1.15, {
        onImpact: () => {
          this.drones.applyEMPShockwave(_hitPoint, 130, 0.72);
          this.titan.triggerShieldHit(_hitPoint);
          this.debris.spawnBurst(_hitPoint, 90, 10, 32, 14, 0.15, 0.4, 1.4);
        }
      });
    } else if (this.activeTool === 'gravity_singularity') {
      _hitPoint.y = 32;
      _hitDir.set(0, 1, 0);
      this.vfx.triggerVFX('gravity_singularity', _hitPoint, _hitDir, 1.25, {
        onRupture: () => {
          this.metropolis.buildings.damageArea(_hitPoint, 82, 0.65, this.debris, true);
          this.drones.applyEMPShockwave(_hitPoint, 110, 0.6);
        }
      });
    } else if (this.activeTool === 'ultimate_clash') {
      this.duel.forceUltimateClash();
    } else if (this.activeTool === 'time_freeze') {
      this.time.toggleFreeze();
    }
  }

  private pushTelemetry(): void {
    const t: SimulationTelemetry = {
      fps: this.fpsValue,
      frameMs: this.frameMsValue,
      gpuParticles: this.swarm.particleCount,
      gpgpuMode: this.swarm.config.tier,
      activeDrones: this.drones.getLiveDroneCount(),
      maxDrones: this.drones.activeCount,
      infectionPct: this.bioGrid.getInfectionPct(),
      collapsePct: this.metropolis.buildings.getCollapsePct(),
      timeScale: this.time.effectiveScale,
      frozen: this.time.frozen,
      statusText: this.showreel.active
        ? 'PHIM 60s'
        : this.time.frozen
          ? 'ĐÓNG BĂNG'
          : this.started
            ? this.duel.phaseLabel
            : this.statusText,
      duelPhase: this.duel.phase,
      showreelActive: this.showreel.active,
      showreelTime: this.showreel.elapsed,
      showreelAct: this.showreel.currentAct,
      cameraLabel: this.camDirector.cameraLabel,
      qualityTier: this.qualityTier,
      activeTool: this.activeTool,
      impactFramesEnabled: this.postFX.impactFramesEnabled,
      muted: this.audio.muted,
      boost512: this.boost512
    };
    this.hud.updateTelemetry(t);
  }

  private loop(now: number): void {
    this.rafId = requestAnimationFrame((t) => this.loop(t));
    if (this.engine.contextLost) return;

    const rawDt = Math.max(0.001, (now - this.lastNow) * 0.001);
    this.lastNow = now;

    // FPS smoother
    this.fpsAccum += rawDt;
    this.fpsFrames++;
    if (this.fpsAccum >= 0.35) {
      this.fpsValue = Math.round(this.fpsFrames / this.fpsAccum);
      this.frameMsValue = (this.fpsAccum / this.fpsFrames) * 1000;
      this.fpsAccum = 0;
      this.fpsFrames = 0;
    }

    const step = this.time.update(rawDt);
    this.audio.updateTimeScale(step.effectiveScale);

    // 1. Update Showreel or Autonomous Duel AI
    if (this.showreel.active) {
      this.showreel.update(step.realDt);
    } else if (this.started) {
      this.duel.update(step.simDt, this.time.simTime);
    }

    // 2. Update Entities
    this.kaiju.update(step.simDt, this.time.simTime, this.metropolis.buildings, this.bioGrid, this.swarm, this.titan.chestPos);
    this.titan.update(step.simDt, this.time.simTime, this.kaiju.headPos, this.engine.camera.position);

    // 3. Update GPU Bio-Infection, GPGPU Swarm, Bio-Critters, Valkyrie Drones & Debris
    this.bioGrid.update(step.simDt, this.qualityTier === 'smooth' ? 1 : 2);
    this.metropolis.setBioTexture(this.bioGrid.texture);
    this.swarm.setColorBias(this.kaiju.rageLevel > 0.85 ? 0.35 : 0.0);
    this.swarm.update(step.simDt, this.time.simTime);
    this.critters.update(step.simDt, this.time.simTime, this.metropolis.buildings, this.kaiju.corePos);
    this.drones.update(step.simDt, this.time.simTime, this.kaiju.corePos, this.metropolis.buildings, (pos) => {
      this.debris.spawnBurst(pos, 18, 8, 22, 4, 0.5, 0.35, 0.9);
      this.vfx.orbital.spawnSmokeBurst(pos, 2, 4, false);
    });
    this.debris.update(step.simDt);

    // 4. Update VFX & Pooled Lights
    this.vfx.update(step.simDt, this.time.simTime, this.engine.camera.position);
    this.lights.update(step.realDt);
    this.lights.getLights(_lightsScratch);
    this.metropolis.syncLights(_lightsScratch);
    this.metropolis.update(step.simDt, this.time.simTime, this.engine.camera.position);

    // 5. Update Camera Director (runs on realDt so user can orbit inside 0.00x freeze!)
    this.camDirector.update(step.realDt, this.time.realTime, this.kaiju.headPos, this.titan.chestPos, this.drones, this.metropolis.buildings);

    // 6. Opaque Depth Pre-Pass (LAYER_OPAQUE -> opaqueDepthRT) for feedback-loop-free soft particles
    this.engine.renderOpaqueDepthPrePass();

    // 7. Blade Runner HDR + Distortion + Refraction + Selective Bloom + Sakuga + ACES OutputPass
    this.postFX.render(step.realDt, this.time.realTime);

    // 8. Throttled HUD Telemetry
    this.telemetryTimer += step.realDt;
    if (this.telemetryTimer >= 0.14) {
      this.telemetryTimer = 0;
      this.pushTelemetry();
    }
  }

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.onResizeBound);
    window.removeEventListener('keydown', this.onKeyDownBound);
    this.engine.canvas.removeEventListener('pointerdown', this.onPointerDownBound);
    this.engine.canvas.removeEventListener('pointerup', this.onPointerUpBound);
    window.removeEventListener('beforeunload', this.onBeforeUnloadBound);
    this.camDirector.dispose();
    this.hud.dispose();
    this.audio.dispose();
    this.vfx.dispose();
    this.kaiju.dispose();
    this.titan.dispose();
    this.drones.dispose();
    this.critters.dispose();
    this.swarm.dispose();
    this.debris.dispose();
    this.bioGrid.dispose();
    this.metropolis.dispose();
    this.postFX.dispose();
    this.textures.dispose();
    this.engine.dispose();
  }
}

const canvas = document.getElementById('scene-canvas') as HTMLCanvasElement | null;
if (canvas) {
  try {
    new LeviathanEclipseApp(canvas);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    document.body.innerHTML = `<div style="display:flex;height:100vh;align-items:center;justify-content:center;background:#050810;color:#ff6b93;font-family:system-ui;padding:24px;text-align:center"><div><h2>LỖI KHỞI TẠO WEBGL2</h2><p style="margin-top:8px;color:#b8d7f5">${msg}</p></div></div>`;
  }
}
