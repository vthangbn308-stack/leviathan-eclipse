import type { BioMutationPreset, HDRPalette, QualityBudget, QualityTier } from './types';

export const WORLD_HALF_EXTENT = 240;
export const CITY_GRID_COUNT = 10;
export const CITY_BLOCK_SIZE = 44;
export const CITY_ROAD_WIDTH = 14;
export const CITY_SPAN = CITY_GRID_COUNT * CITY_BLOCK_SIZE;

export const QUALITY_PRESETS: Record<QualityTier, QualityBudget> = {
  smooth: {
    tier: 'smooth',
    label: 'Smooth',
    dprCap: 1.0,
    gpgpuSize: 64,
    gpgpuBoostSize: 128,
    droneCount: 800,
    bioGridSize: 128,
    debrisCount: 1000,
    critterCount: 240,
    rainCount: 1600,
    enableRefraction: false,
    refractionScale: 0.5,
    bloomScale: 0.5,
    enableRadialBlur: false,
    enableChromatic: false,
    pooledLights: 1,
    raymarchSteps: 8,
    shadowEnabled: false
  },
  cinematic: {
    tier: 'cinematic',
    label: 'Cinematic',
    dprCap: 1.5,
    gpgpuSize: 128,
    gpgpuBoostSize: 256,
    droneCount: 2500,
    bioGridSize: 256,
    debrisCount: 2500,
    critterCount: 600,
    rainCount: 3000,
    enableRefraction: true,
    refractionScale: 0.5,
    bloomScale: 0.5,
    enableRadialBlur: true,
    enableChromatic: true,
    pooledLights: 2,
    raymarchSteps: 16,
    shadowEnabled: false
  },
  overdrive: {
    tier: 'overdrive',
    label: 'GPU-Overdrive',
    dprCap: 2.0,
    gpgpuSize: 256,
    gpgpuBoostSize: 512,
    droneCount: 5000,
    bioGridSize: 512,
    debrisCount: 6000,
    critterCount: 1200,
    rainCount: 3600,
    enableRefraction: true,
    refractionScale: 1.0,
    bloomScale: 1.0,
    enableRadialBlur: true,
    enableChromatic: true,
    pooledLights: 4,
    raymarchSteps: 32,
    shadowEnabled: false
  }
};

export const DEFAULT_QUALITY_TIER: QualityTier = 'cinematic';

// 3-Stop Linear HDR Color Ramp LUTs (Anchor 0.03-0.30 -> Saturated Mid 1.2-2.4 -> Clamped Core <= 3.8)
export const HDR_PALETTES: Record<HDRPalette['id'], HDRPalette> = {
  bioCyan: {
    id: 'bioCyan',
    darkAnchor: [0.04, 0.08, 0.22],
    midBody: [0.15, 2.1, 2.4],
    hotCore: [3.5, 3.8, 3.8]
  },
  plasmaCrimson: {
    id: 'plasmaCrimson',
    darkAnchor: [0.28, 0.02, 0.05],
    midBody: [2.4, 0.55, 0.15],
    hotCore: [3.8, 3.4, 2.9]
  },
  voidViolet: {
    id: 'voidViolet',
    darkAnchor: [0.03, 0.01, 0.08],
    midBody: [1.6, 0.25, 2.6],
    hotCore: [3.4, 2.8, 3.8]
  }
};

// Gray-Scott reaction-diffusion mutation presets for live mycelium patterns
export const BIO_MUTATIONS: BioMutationPreset[] = [
  { name: 'San Hô Biến Dị', feed: 0.0545, kill: 0.062, du: 0.21, dv: 0.105, hueShift: 0.0 },
  { name: 'Mê Cung Ký Sinh', feed: 0.029, kill: 0.057, du: 0.21, dv: 0.105, hueShift: 0.18 },
  { name: 'Mạch Xung Huyết Tương', feed: 0.037, kill: 0.06, du: 0.205, dv: 0.10, hueShift: -0.35 },
  { name: 'Tế Bào Phân Bào', feed: 0.03, kill: 0.062, du: 0.21, dv: 0.105, hueShift: 0.48 },
  { name: 'Sóng Thủy Triều Độc', feed: 0.018, kill: 0.051, du: 0.22, dv: 0.11, hueShift: -0.15 }
];

export const BLOOM_CONFIG = {
  threshold: 0.92,
  radius: 0.42,
  strength: 0.85
} as const;

export const SHOWREEL_DURATION = 60.0;
