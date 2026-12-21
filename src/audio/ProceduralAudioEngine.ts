/**
 * Zero-Asset Procedural Web Audio API Synthesizer:
 * Synthesizes Blade Runner rain ambience, 35-55Hz FM sub-bass Kaiju roars,
 * mechanical Titan servo/footstep stomps, railgun cracks, plasma slash sweeps,
 * EMP refractions, and orbital laser charge-to-boom — dynamically pitch/filter
 * scaled by TimeController.effectiveScale!
 */
export class ProceduralAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private masterFilter: BiquadFilterNode | null = null;
  private rainGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private unlocked = false;
  public muted = false;
  private lastScale = 1.0;

  public unlock(): void {
    if (this.unlocked) {
      if (this.ctx?.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    this.masterFilter = this.ctx.createBiquadFilter();
    this.masterFilter.type = 'lowpass';
    this.masterFilter.frequency.value = 14000;
    this.masterFilter.Q.value = 0.7;

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : 0.48;

    this.masterFilter.connect(this.masterGain);
    this.masterGain.connect(this.ctx.destination);

    // Pre-generate 2 seconds of reusable white/pink noise buffer
    const sr = this.ctx.sampleRate;
    const len = sr * 2;
    this.noiseBuffer = this.ctx.createBuffer(1, len, sr);
    const data = this.noiseBuffer.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.950 * b2 + white * 0.048;
      data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + white * 0.18) * 1.4));
    }

    // Continuous filtered rain bed
    const rainSrc = this.ctx.createBufferSource();
    rainSrc.buffer = this.noiseBuffer;
    rainSrc.loop = true;

    const rainBp = this.ctx.createBiquadFilter();
    rainBp.type = 'bandpass';
    rainBp.frequency.value = 2100;
    rainBp.Q.value = 0.55;

    this.rainGain = this.ctx.createGain();
    this.rainGain.gain.value = 0.11;

    rainSrc.connect(rainBp);
    rainBp.connect(this.rainGain);
    this.rainGain.connect(this.masterFilter);
    rainSrc.start();

    this.unlocked = true;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.48, this.ctx.currentTime, 0.04);
    }
  }

  public toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  public updateTimeScale(effectiveScale: number): void {
    this.lastScale = Math.max(0.05, Math.min(2.0, effectiveScale));
    if (!this.ctx || this.ctx.state !== 'running' || !this.masterFilter || !this.rainGain) return;
    const now = this.ctx.currentTime;
    const cutoff = effectiveScale < 0.02 ? 280 : 950 + Math.min(1.5, effectiveScale) * 9000;
    this.masterFilter.frequency.setTargetAtTime(cutoff, now, 0.05);
    this.rainGain.gain.setTargetAtTime(effectiveScale < 0.02 ? 0.02 : 0.11, now, 0.08);
  }

  public playSfx(name: string, intensity = 0.8): void {
    if (!this.ctx || this.ctx.state !== 'running' || !this.masterFilter || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const pitch = Math.max(0.32, Math.min(1.45, this.lastScale));
    const amp = Math.max(0.08, Math.min(1.0, intensity));

    if (name === 'roar') {
      // 35-55Hz FM sub-bass Kaiju roar
      const carrier = this.ctx.createOscillator();
      const mod = this.ctx.createOscillator();
      const modGain = this.ctx.createGain();
      const gain = this.ctx.createGain();
      const bp = this.ctx.createBiquadFilter();
      carrier.type = 'sawtooth';
      carrier.frequency.setValueAtTime(52 * pitch, now);
      carrier.frequency.exponentialRampToValueAtTime(34 * pitch, now + 1.4);
      mod.frequency.value = 18 * pitch;
      modGain.gain.value = 28;
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(220, now);
      bp.frequency.exponentialRampToValueAtTime(680, now + 0.45);
      bp.frequency.exponentialRampToValueAtTime(160, now + 1.4);
      bp.Q.value = 2.2;
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.38 * amp, now + 0.14);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 1.45);
      mod.connect(modGain).connect(carrier.frequency);
      carrier.connect(bp).connect(gain).connect(this.masterFilter);
      carrier.start(now); mod.start(now);
      carrier.stop(now + 1.5); mod.stop(now + 1.5);
    } else if (name === 'footstep') {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(74 * pitch, now);
      osc.frequency.exponentialRampToValueAtTime(26 * pitch, now + 0.28);
      gain.gain.setValueAtTime(0.24 * amp, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
      osc.connect(gain).connect(this.masterFilter);
      osc.start(now); osc.stop(now + 0.35);
    } else if (name === 'railgun') {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'bandpass';
      hp.frequency.setValueAtTime(2400 * pitch, now);
      hp.frequency.exponentialRampToValueAtTime(240 * pitch, now + 0.28);
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.32 * amp, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
      src.connect(hp).connect(gain).connect(this.masterFilter);
      src.start(now); src.stop(now + 0.32);
    } else if (name === 'charge') {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(90 * pitch, now);
      osc.frequency.exponentialRampToValueAtTime(520 * pitch, now + 0.55);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.14 * amp, now + 0.45);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.6);
      osc.connect(gain).connect(this.masterFilter);
      osc.start(now); osc.stop(now + 0.62);
    } else {
      // Heavy cinematic impact / orbital laser / slash / EMP / singularity
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = name === 'emp_dome' ? 'sine' : 'sawtooth';
      osc.frequency.setValueAtTime((name === 'space_rift_slash' ? 280 : 120) * pitch, now);
      osc.frequency.exponentialRampToValueAtTime(28 * pitch, now + 0.72);
      gain.gain.setValueAtTime(0.35 * amp, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.78);
      osc.connect(gain).connect(this.masterFilter);
      osc.start(now); osc.stop(now + 0.8);

      const nSrc = this.ctx.createBufferSource();
      nSrc.buffer = this.noiseBuffer;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(1800 * pitch, now);
      lp.frequency.exponentialRampToValueAtTime(160, now + 0.85);
      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(0.28 * amp, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.9);
      nSrc.connect(lp).connect(nGain).connect(this.masterFilter);
      nSrc.start(now); nSrc.stop(now + 0.92);
    }
  }

  public dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
