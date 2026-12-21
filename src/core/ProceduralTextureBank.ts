import * as THREE from 'three';
import { HDR_PALETTES } from '../config/presets';
import type { HDRPalette } from '../config/types';

function hash2Periodic(ix: number, iy: number, period: number, seed: number): number {
  const x = ((ix % period) + period) % period;
  const y = ((iy % period) + period) % period;
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = ((h ^ (h >> 13)) * 1274126177) | 0;
  return ((h ^ (h >> 16)) >>> 0) / 4294967295;
}

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function tileableValueNoise(u: number, v: number, period: number, seed: number): number {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = fade(x - ix);
  const fy = fade(y - iy);

  const a = hash2Periodic(ix, iy, period, seed);
  const b = hash2Periodic(ix + 1, iy, period, seed);
  const c = hash2Periodic(ix, iy + 1, period, seed);
  const d = hash2Periodic(ix + 1, iy + 1, period, seed);

  return lerp(lerp(a, b, fx), lerp(c, d, fx), fy);
}

function tileableFBM(u: number, v: number, basePeriod: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let period = basePeriod;
  for (let i = 0; i < octaves; i++) {
    sum += tileableValueNoise(u, v, period, seed + i * 31) * amp;
    norm += amp;
    amp *= 0.5;
    period *= 2;
  }
  return sum / norm;
}

function tileableVoronoiEdge(u: number, v: number, cells: number, seed: number): number {
  const x = u * cells;
  const y = v * cells;
  const ix = Math.floor(x);
  const iy = Math.floor(y);

  let d1 = 99.0;
  let d2 = 99.0;

  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      const cx = ix + ox;
      const cy = iy + oy;
      const px = cx + 0.12 + 0.76 * hash2Periodic(cx, cy, cells, seed);
      const py = cy + 0.12 + 0.76 * hash2Periodic(cx, cy, cells, seed + 97);
      const dx = px - x;
      const dy = py - y;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist < d1) {
        d2 = d1;
        d1 = dist;
      } else if (dist < d2) {
        d2 = dist;
      }
    }
  }
  return Math.max(0, Math.min(1, d2 - d1));
}

function buildHDRLutTexture(palette: HDRPalette): THREE.DataTexture {
  const width = 256;
  // HalfFloatType is guaranteed linearly filterable in core WebGL2 with zero extensions.
  const data = new Uint16Array(width * 4);
  const a = palette.darkAnchor;
  const m = palette.midBody;
  const c = palette.hotCore;

  for (let i = 0; i < width; i++) {
    const t = i / (width - 1);
    let r: number;
    let g: number;
    let b: number;
    if (t < 0.55) {
      const k = Math.pow(t / 0.55, 0.85);
      r = lerp(a[0], m[0], k);
      g = lerp(a[1], m[1], k);
      b = lerp(a[2], m[2], k);
    } else {
      const k = Math.pow((t - 0.55) / 0.45, 1.35);
      r = lerp(m[0], c[0], k);
      g = lerp(m[1], c[1], k);
      b = lerp(m[2], c[2], k);
    }
    const idx = i * 4;
    data[idx] = THREE.DataUtils.toHalfFloat(Math.min(3.8, Math.max(0, r)));
    data[idx + 1] = THREE.DataUtils.toHalfFloat(Math.min(3.8, Math.max(0, g)));
    data[idx + 2] = THREE.DataUtils.toHalfFloat(Math.min(3.8, Math.max(0, b)));
    data[idx + 3] = THREE.DataUtils.toHalfFloat(1.0);
  }

  const tex = new THREE.DataTexture(data, width, 1, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

export class ProceduralTextureBank {
  public readonly noisePackTex: THREE.DataTexture;
  public readonly lutBioCyan: THREE.DataTexture;
  public readonly lutPlasmaCrimson: THREE.DataTexture;
  public readonly lutVoidViolet: THREE.DataTexture;

  constructor() {
    this.noisePackTex = this.bakeNoisePack(512);
    this.lutBioCyan = buildHDRLutTexture(HDR_PALETTES.bioCyan);
    this.lutPlasmaCrimson = buildHDRLutTexture(HDR_PALETTES.plasmaCrimson);
    this.lutVoidViolet = buildHDRLutTexture(HDR_PALETTES.voidViolet);
  }

  /**
   * 512x512 seamless RGBA packed procedural texture:
   * R = Multi-octave FBM
   * G = Voronoi edge distance (fractures, lightning veins, glass cracks)
   * B = Cellular Lenia wave noise (organic chitin & bio veins)
   * A = Smooth 2D curl potential
   */
  private bakeNoisePack(size: number): THREE.DataTexture {
    const data = new Uint8Array(size * size * 4);
    const twoPi = Math.PI * 2;

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const r = tileableFBM(u, v, 8, 4, 11);
        const vor1 = tileableVoronoiEdge(u, v, 10, 47);
        const vor2 = tileableVoronoiEdge(u, v, 20, 131);
        const g = Math.min(1, vor1 * 0.72 + vor2 * 0.28);

        // Lenia-like cellular concentric interference
        const c1 = tileableFBM(u, v, 12, 2, 211);
        const ring = 0.5 + 0.5 * Math.sin(c1 * twoPi * 3.0 + vor1 * 5.0);
        const b = Math.pow(ring, 1.35) * 0.75 + (1.0 - Math.min(1, vor1 * 1.9)) * 0.25;

        // Smooth tileable curl potential field
        const p1 = tileableFBM(u, v, 4, 3, 307);
        const p2 = tileableValueNoise(u, v, 8, 401);
        const a = p1 * 0.7 + p2 * 0.3;

        const idx = (y * size + x) * 4;
        data[idx] = Math.floor(r * 255);
        data[idx + 1] = Math.floor(g * 255);
        data[idx + 2] = Math.floor(Math.max(0, Math.min(1, b)) * 255);
        data[idx + 3] = Math.floor(a * 255);
      }
    }

    const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true;
    tex.needsUpdate = true;
    return tex;
  }

  public dispose(): void {
    this.noisePackTex.dispose();
    this.lutBioCyan.dispose();
    this.lutPlasmaCrimson.dispose();
    this.lutVoidViolet.dispose();
  }
}
