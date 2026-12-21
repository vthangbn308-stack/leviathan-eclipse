import type * as THREE from 'three';

export type QualityTier = 'smooth' | 'cinematic' | 'overdrive';

export type CameraMode = 'director' | 'drone_fpv' | 'free';

export type GodToolId =
  | 'orbital_laser'
  | 'spore_mutagen'
  | 'emp_dome'
  | 'gravity_singularity'
  | 'ultimate_clash'
  | 'time_freeze';

export type VFXEffectId =
  | 'orbital_laser'
  | 'space_rift_slash'
  | 'spore_mutagen'
  | 'emp_dome'
  | 'gravity_singularity'
  | 'bio_beam_clash';

export type VFXPhase = 'telegraph' | 'anticipation' | 'climax' | 'rupture' | 'aftermath' | 'done';

export interface QualityBudget {
  tier: QualityTier;
  label: string;
  dprCap: number;
  gpgpuSize: number;
  gpgpuBoostSize: number;
  droneCount: number;
  bioGridSize: number;
  debrisCount: number;
  critterCount: number;
  rainCount: number;
  enableRefraction: boolean;
  refractionScale: number;
  bloomScale: number;
  enableRadialBlur: boolean;
  enableChromatic: boolean;
  pooledLights: number;
  raymarchSteps: number;
  shadowEnabled: boolean;
}

export interface HDRPalette {
  id: 'bioCyan' | 'plasmaCrimson' | 'voidViolet';
  darkAnchor: [number, number, number];
  midBody: [number, number, number];
  hotCore: [number, number, number];
}

export interface BioMutationPreset {
  name: string;
  feed: number;
  kill: number;
  du: number;
  dv: number;
  hueShift: number;
}

export interface VFXCallbacks {
  onTelegraph?: () => void;
  onCharge?: () => void;
  onImpact?: () => void;
  onRupture?: () => void;
}

export interface VFXHandle {
  readonly id: number;
  readonly effectId: VFXEffectId;
  readonly origin: THREE.Vector3;
  readonly direction: THREE.Vector3;
  readonly intensity: number;
  phase: VFXPhase;
  progress: number;
  duration: number;
  active: boolean;
  cancel: () => void;
}

export interface BuildingBounds {
  id: number;
  cx: number;
  cz: number;
  halfW: number;
  halfD: number;
  baseHeight: number;
  currentHeight: number;
  integrity: number;
  collapsed: boolean;
  infection: number;
  tiltAngle: number;
  tiltAxisX: number;
  tiltAxisZ: number;
}

export interface SimulationTelemetry {
  fps: number;
  frameMs: number;
  gpuParticles: number;
  gpgpuMode: 'FBO-HalfFloat' | 'FBO-Float' | 'Tier1-Kinematic';
  activeDrones: number;
  maxDrones: number;
  infectionPct: number;
  collapsePct: number;
  timeScale: number;
  frozen: boolean;
  statusText: string;
  duelPhase: string;
  showreelActive: boolean;
  showreelTime: number;
  showreelAct: string;
  cameraLabel: string;
  qualityTier: QualityTier;
  activeTool: GodToolId;
  impactFramesEnabled: boolean;
  muted: boolean;
  boost512: boolean;
}

export interface RaycastHitInfo {
  point: THREE.Vector3;
  normal: THREE.Vector3;
  buildingId: number;
  hitWall: boolean;
}

export interface GPGPUConfig {
  supported: boolean;
  tier: 'FBO-HalfFloat' | 'FBO-Float' | 'Tier1-Kinematic';
  textureType: THREE.TextureDataType;
}

export interface DirectorHooks {
  triggerVFX: (
    effectId: VFXEffectId,
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    intensity?: number,
    callbacks?: VFXCallbacks
  ) => VFXHandle | null;
  onImpactFrame: (mode: number, frames: number, blurStrength: number, chromaStrength: number) => void;
  onAnticipationPullback: (amount: number) => void;
  onCameraTrauma: (amount: number) => void;
  onHitStop: (durationSec: number) => void;
  onLightSpike: (pos: THREE.Vector3, r: number, g: number, b: number, intensity: number, decaySec: number, distance?: number) => void;
  onPlaySfx: (name: string, x?: number, y?: number, z?: number, intensity?: number) => void;
}
