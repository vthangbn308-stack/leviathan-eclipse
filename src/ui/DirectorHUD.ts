import type { GodToolId, QualityTier, SimulationTelemetry } from '../config/types';
import { SHOWREEL_DURATION } from '../config/presets';

export interface HUDActions {
  onIgnite: () => void;
  onSelectTool: (tool: GodToolId) => void;
  onToggleShowreel: () => void;
  onTimeScaleChange: (scale: number) => void;
  onToggleFreeze: () => void;
  onQualityChange: (tier: QualityTier) => void;
  onToggleBoost512: () => void;
  onCycleCamera: () => void;
  onToggleImpactFrames: () => void;
  onRandomizeMutation: () => void;
  onToggleMute: () => void;
  onRebuildCity: () => void;
}

const TOOL_ITEMS: { id: GodToolId; key: string; label: string }[] = [
  { id: 'orbital_laser', key: '1', label: 'PHÁO QUỸ ĐẠO' },
  { id: 'spore_mutagen', key: '2', label: 'BOM BÀO TỬ' },
  { id: 'emp_dome', key: '3', label: 'XUNG EMP' },
  { id: 'gravity_singularity', key: '4', label: 'HỐ ĐEN' },
  { id: 'ultimate_clash', key: '5', label: 'ĐẠI CHIẾN' },
  { id: 'time_freeze', key: '6', label: 'ĐÓNG BĂNG' }
];

/**
 * Sleek Vietnamese Glassmorphism Director HUD + Ignition Veil + Collapsible [H].
 * Zero external assets or CDN fonts.
 */
export class DirectorHUD {
  public visible = true;
  private readonly root: HTMLDivElement;
  private readonly styleEl: HTMLStyleElement;
  private readonly veilEl: HTMLDivElement;
  private readonly veilBtn: HTMLButtonElement;
  private readonly hudWrap: HTMLDivElement;
  private readonly showPill: HTMLButtonElement;
  private readonly showreelBanner: HTMLDivElement;
  private readonly showreelFill: HTMLDivElement;
  private readonly showreelActEl: HTMLSpanElement;

  private readonly fpsEl: HTMLElement;
  private readonly gpuEl: HTMLElement;
  private readonly droneEl: HTMLElement;
  private readonly infEl: HTMLElement;
  private readonly colEl: HTMLElement;
  private readonly statusEl: HTMLElement;
  private readonly speedSlider: HTMLInputElement;
  private readonly speedValEl: HTMLSpanElement;
  private readonly freezeBtn: HTMLButtonElement;
  private readonly showreelBtn: HTMLButtonElement;
  private readonly camBtn: HTMLButtonElement;
  private readonly impactBtn: HTMLButtonElement;
  private readonly muteBtn: HTMLButtonElement;
  private readonly boostBtn: HTMLButtonElement;
  private readonly toolBtns = new Map<GodToolId, HTMLButtonElement>();
  private readonly tierBtns = new Map<QualityTier, HTMLButtonElement>();

  constructor(actions: HUDActions) {
    this.styleEl = document.createElement('style');
    this.styleEl.textContent = /* css */ `
      .le-root { position: fixed; inset: 0; pointer-events: none; z-index: 20; color: #e4f4ff; }
      .le-glass {
        background: rgba(6, 11, 24, 0.72);
        border: 1px solid rgba(0, 242, 254, 0.24);
        backdrop-filter: blur(14px);
        -webkit-backdrop-filter: blur(14px);
        box-shadow: 0 10px 32px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255,255,255,0.08);
        pointer-events: auto;
      }
      .le-veil {
        position: fixed; inset: 0; z-index: 60;
        display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 18px;
        background: radial-gradient(circle at 50% 45%, rgba(10, 20, 42, 0.62), rgba(4, 6, 13, 0.92));
        backdrop-filter: blur(8px);
        transition: opacity 0.55s ease, visibility 0.55s ease;
        pointer-events: auto;
      }
      .le-veil.hidden { opacity: 0; visibility: hidden; pointer-events: none; }
      .le-veil-title {
        font-size: clamp(2rem, 5.2vw, 4.1rem); font-weight: 800; letter-spacing: 0.22em;
        background: linear-gradient(90deg, #00f6ff 0%, #c8e6ff 50%, #ff3e7f 100%);
        -webkit-background-clip: text; background-clip: text; color: transparent;
        text-shadow: 0 0 36px rgba(0, 246, 255, 0.25);
        text-align: center;
      }
      .le-veil-sub {
        font-size: 0.85rem; letter-spacing: 0.34em; color: #7cdcf5; text-transform: uppercase; text-align: center;
      }
      .le-ignite-btn {
        margin-top: 8px; padding: 14px 40px; border-radius: 999px;
        background: linear-gradient(90deg, rgba(0, 238, 255, 0.22), rgba(255, 46, 118, 0.24));
        border: 1px solid #00f6ff; color: #f4fcff; font-weight: 700; font-size: 0.95rem; letter-spacing: 0.24em;
        cursor: pointer; transition: transform 0.2s ease, box-shadow 0.2s ease, background 0.2s ease;
        box-shadow: 0 0 28px rgba(0, 246, 255, 0.3);
      }
      .le-ignite-btn:hover { transform: scale(1.04); box-shadow: 0 0 42px rgba(0, 246, 255, 0.55); background: linear-gradient(90deg, rgba(0, 238, 255, 0.36), rgba(255, 46, 118, 0.38)); }
      .le-hud { position: fixed; inset: 0; pointer-events: none; transition: opacity 0.25s ease; }
      .le-hud.collapsed { opacity: 0; pointer-events: none; }
      .le-hud.collapsed * { pointer-events: none !important; }
      .le-top-left {
        position: absolute; top: 14px; left: 14px; padding: 11px 14px; border-radius: 12px;
        min-width: 224px; font-size: 11px; line-height: 1.5;
      }
      .le-brand { font-weight: 800; letter-spacing: 0.16em; font-size: 11px; color: #00f6ff; margin-bottom: 6px; display: flex; justify-content: space-between; align-items: center; }
      .le-stat-grid { display: grid; grid-template-columns: auto 1fr; gap: 2px 12px; font-variant-numeric: tabular-nums; }
      .le-k { color: #7e98b6; }
      .le-v { color: #eaf7ff; font-weight: 600; text-align: right; }
      .le-top-right {
        position: absolute; top: 14px; right: 14px; display: flex; flex-direction: column; gap: 7px; align-items: flex-end;
      }
      .le-row { display: flex; gap: 6px; flex-wrap: wrap; justify-content: flex-end; }
      .le-chip {
        padding: 6px 10px; border-radius: 8px; border: 1px solid rgba(110, 170, 220, 0.28);
        background: rgba(8, 14, 29, 0.78); color: #cde8ff; font-size: 11px; font-weight: 600;
        cursor: pointer; pointer-events: auto; transition: all 0.16s ease;
      }
      .le-chip:hover { border-color: #00f6ff; color: #fff; background: rgba(0, 180, 220, 0.22); }
      .le-chip.active { border-color: #00f6ff; background: rgba(0, 128, 168, 0.52); color: #eaffff; box-shadow: 0 0 12px rgba(0, 246, 255, 0.28); }
      .le-chip.danger { border-color: rgba(255, 62, 127, 0.45); color: #ffb3cb; }
      .le-chip.danger:hover { background: rgba(255, 46, 99, 0.28); color: #fff; }
      .le-bottom {
        position: absolute; bottom: 14px; left: 50%; transform: translateX(-50%);
        padding: 8px 12px; border-radius: 14px; display: flex; flex-direction: column; gap: 6px;
        max-width: calc(100vw - 24px);
      }
      .le-tools { display: flex; gap: 5px; flex-wrap: nowrap; justify-content: center; overflow-x: auto; }
      .le-tool {
        padding: 6px 9px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.14);
        background: rgba(12, 20, 38, 0.88); color: #c7e0f7; font-size: 10.5px; font-weight: 700;
        cursor: pointer; letter-spacing: 0.03em; transition: all 0.15s ease; white-space: nowrap;
      }
      .le-tool:hover { border-color: #00f6ff; color: #fff; }
      .le-tool.active { border-color: #00f6ff; background: rgba(0, 148, 188, 0.55); color: #fff; box-shadow: 0 0 14px rgba(0, 246, 255, 0.34); }
      .le-tool.movie {
        border-color: rgba(255, 62, 127, 0.65); color: #ffd6e5;
        background: linear-gradient(90deg, rgba(255, 46, 99, 0.25), rgba(145, 50, 255, 0.28));
      }
      .le-tool.movie.active { box-shadow: 0 0 18px rgba(255, 62, 127, 0.55); border-color: #ff4588; color: #fff; }
      .le-time-row { display: flex; align-items: center; gap: 10px; justify-content: center; font-size: 11px; color: #9ec4e5; }
      .le-slider { width: 150px; accent-color: #00f6ff; cursor: pointer; }
      .le-show-pill {
        position: fixed; top: 12px; left: 12px; z-index: 30; display: none;
        padding: 6px 12px; border-radius: 999px; font-size: 11px; font-weight: 700; cursor: pointer; color: #d8f5ff;
      }
      .le-show-pill.visible { display: block; }
      .le-reel-banner {
        position: fixed; top: 16px; left: 50%; transform: translateX(-50%);
        padding: 7px 18px; border-radius: 999px; display: none; flex-direction: column; align-items: center; gap: 4px;
        min-width: 280px; z-index: 25;
      }
      .le-reel-banner.visible { display: flex; }
      .le-reel-act { font-size: 11px; font-weight: 800; letter-spacing: 0.14em; color: #ff699e; }
      .le-reel-track { width: 100%; height: 3px; background: rgba(255,255,255,0.14); border-radius: 2px; overflow: hidden; }
      .le-reel-fill { height: 100%; width: 0%; background: linear-gradient(90deg, #00f6ff, #ff3e7f); }
    `;
    document.head.appendChild(this.styleEl);

    this.root = document.createElement('div');
    this.root.className = 'le-root';

    // Ignition Veil
    this.veilEl = document.createElement('div');
    this.veilEl.className = 'le-veil';
    this.veilEl.innerHTML = `
      <div class="le-veil-title">LEVIATHAN-ECLIPSE</div>
      <div class="le-veil-sub">TRINITY PROTOCOL // KÍCH HOẠT HỆ THỐNG</div>
    `;
    this.veilBtn = document.createElement('button');
    this.veilBtn.className = 'le-ignite-btn';
    this.veilBtn.textContent = 'KÍCH HOẠT';
    this.veilBtn.onclick = () => {
      this.veilEl.classList.add('hidden');
      actions.onIgnite();
    };
    this.veilEl.appendChild(this.veilBtn);

    const hint = document.createElement('div');
    hint.style.cssText = 'font-size:11px;color:#7295b8;letter-spacing:0.1em;margin-top:6px;';
    hint.textContent = 'WebGL2 • GLSL 300 es • Procedural Web Audio • Click để bắn công cụ Chúa Tể';
    this.veilEl.appendChild(hint);

    // Main HUD Container
    this.hudWrap = document.createElement('div');
    this.hudWrap.className = 'le-hud';

    // Top-left Telemetry
    const topLeft = document.createElement('div');
    topLeft.className = 'le-top-left le-glass';
    topLeft.innerHTML = `
      <div class="le-brand"><span>LEVIATHAN-ECLIPSE</span><span style="color:#ff5b95">[H] ẨN</span></div>
      <div class="le-stat-grid">
        <span class="le-k">FPS</span><span class="le-v" data-f="fps">--</span>
        <span class="le-k">Hạt GPU</span><span class="le-v" data-f="gpu">--</span>
        <span class="le-k">Drone AI</span><span class="le-v" data-f="drone">--</span>
        <span class="le-k">Nhiễm Khuẩn</span><span class="le-v" data-f="inf">--</span>
        <span class="le-k">Sụp Đổ</span><span class="le-v" data-f="col">--</span>
        <span class="le-k">Trạng Thái</span><span class="le-v" data-f="status">--</span>
      </div>
    `;
    this.fpsEl = topLeft.querySelector('[data-f="fps"]')!;
    this.gpuEl = topLeft.querySelector('[data-f="gpu"]')!;
    this.droneEl = topLeft.querySelector('[data-f="drone"]')!;
    this.infEl = topLeft.querySelector('[data-f="inf"]')!;
    this.colEl = topLeft.querySelector('[data-f="col"]')!;
    this.statusEl = topLeft.querySelector('[data-f="status"]')!;

    // Top-right Studio Controls
    const topRight = document.createElement('div');
    topRight.className = 'le-top-right';
    const tierRow = document.createElement('div');
    tierRow.className = 'le-row';
    const tiers: { id: QualityTier; label: string }[] = [
      { id: 'smooth', label: 'Smooth' },
      { id: 'cinematic', label: 'Cinematic' },
      { id: 'overdrive', label: 'GPU-Overdrive' }
    ];
    for (const t of tiers) {
      const btn = document.createElement('button');
      btn.className = 'le-chip';
      btn.textContent = t.label;
      btn.onclick = () => actions.onQualityChange(t.id);
      this.tierBtns.set(t.id, btn);
      tierRow.appendChild(btn);
    }

    const utilRow = document.createElement('div');
    utilRow.className = 'le-row';
    this.boostBtn = document.createElement('button');
    this.boostBtn.className = 'le-chip';
    this.boostBtn.textContent = '262K Hạt';
    this.boostBtn.style.display = 'none';
    this.boostBtn.onclick = actions.onToggleBoost512;

    this.camBtn = document.createElement('button');
    this.camBtn.className = 'le-chip';
    this.camBtn.textContent = '[C] Đạo Diễn AI';
    this.camBtn.onclick = actions.onCycleCamera;

    this.impactBtn = document.createElement('button');
    this.impactBtn.className = 'le-chip active';
    this.impactBtn.textContent = 'Sakuga ON';
    this.impactBtn.onclick = actions.onToggleImpactFrames;

    const mutBtn = document.createElement('button');
    mutBtn.className = 'le-chip';
    mutBtn.textContent = 'Đột Biến Sinh Học';
    mutBtn.onclick = actions.onRandomizeMutation;

    this.muteBtn = document.createElement('button');
    this.muteBtn.className = 'le-chip';
    this.muteBtn.textContent = 'Âm Thanh ON';
    this.muteBtn.onclick = actions.onToggleMute;

    const rebuildBtn = document.createElement('button');
    rebuildBtn.className = 'le-chip danger';
    rebuildBtn.textContent = '[R] Tái Tạo Đô Thị';
    rebuildBtn.onclick = actions.onRebuildCity;

    utilRow.append(this.boostBtn, this.camBtn, this.impactBtn, mutBtn, this.muteBtn, rebuildBtn);
    topRight.append(tierRow, utilRow);

    // Bottom Command Dock
    const bottom = document.createElement('div');
    bottom.className = 'le-bottom le-glass';
    const toolsRow = document.createElement('div');
    toolsRow.className = 'le-tools';
    for (const item of TOOL_ITEMS) {
      const btn = document.createElement('button');
      btn.className = 'le-tool';
      btn.textContent = `[${item.key}] ${item.label}`;
      btn.onclick = () => actions.onSelectTool(item.id);
      this.toolBtns.set(item.id, btn);
      toolsRow.appendChild(btn);
    }

    this.showreelBtn = document.createElement('button');
    this.showreelBtn.className = 'le-tool movie';
    this.showreelBtn.textContent = '[M] PHIM 60s';
    this.showreelBtn.onclick = actions.onToggleShowreel;
    toolsRow.appendChild(this.showreelBtn);

    const timeRow = document.createElement('div');
    timeRow.className = 'le-time-row';
    const speedLbl = document.createElement('span');
    speedLbl.textContent = 'Tốc Độ Thời Gian:';
    this.speedSlider = document.createElement('input');
    this.speedSlider.className = 'le-slider';
    this.speedSlider.type = 'range';
    this.speedSlider.min = '0';
    this.speedSlider.max = '2';
    this.speedSlider.step = '0.05';
    this.speedSlider.value = '1';
    this.speedSlider.oninput = () => actions.onTimeScaleChange(parseFloat(this.speedSlider.value));
    this.speedValEl = document.createElement('span');
    this.speedValEl.style.cssText = 'min-width:42px;font-weight:700;color:#eaf8ff;font-variant-numeric:tabular-nums;';
    this.speedValEl.textContent = '1.00x';

    this.freezeBtn = document.createElement('button');
    this.freezeBtn.className = 'le-chip';
    this.freezeBtn.textContent = '[Space] Đóng Băng';
    this.freezeBtn.onclick = actions.onToggleFreeze;

    timeRow.append(speedLbl, this.speedSlider, this.speedValEl, this.freezeBtn);
    bottom.append(toolsRow, timeRow);

    this.hudWrap.append(topLeft, topRight, bottom);

    // Showreel Banner
    this.showreelBanner = document.createElement('div');
    this.showreelBanner.className = 'le-reel-banner le-glass';
    this.showreelActEl = document.createElement('span');
    this.showreelActEl.className = 'le-reel-act';
    const track = document.createElement('div');
    track.className = 'le-reel-track';
    this.showreelFill = document.createElement('div');
    this.showreelFill.className = 'le-reel-fill';
    track.appendChild(this.showreelFill);
    this.showreelBanner.append(this.showreelActEl, track);

    // Show pill when collapsed
    this.showPill = document.createElement('button');
    this.showPill.className = 'le-show-pill le-glass';
    this.showPill.textContent = '[H] HIỆN HUD';
    this.showPill.onclick = () => this.toggleVisible();

    this.root.append(this.hudWrap, this.showreelBanner, this.showPill, this.veilEl);
    document.body.appendChild(this.root);
  }

  public toggleVisible(): void {
    this.visible = !this.visible;
    this.hudWrap.classList.toggle('collapsed', !this.visible);
    this.showPill.classList.toggle('visible', !this.visible);
  }

  public dismissVeil(): void {
    this.veilEl.classList.add('hidden');
  }

  public updateTelemetry(t: SimulationTelemetry): void {
    this.fpsEl.textContent = `${t.fps} (${t.frameMs.toFixed(1)}ms)`;
    this.gpuEl.textContent = `${(t.gpuParticles / 1000).toFixed(t.gpuParticles >= 10000 ? 0 : 1)}k · ${t.gpgpuMode === 'Tier1-Kinematic' ? 'T1' : 'FBO'}`;
    this.droneEl.textContent = `${t.activeDrones}/${t.maxDrones}`;
    this.infEl.textContent = `${t.infectionPct}%`;
    this.colEl.textContent = `${t.collapsePct}%`;
    this.statusEl.textContent = t.statusText;

    this.speedValEl.textContent = t.frozen ? '0.00x' : `${t.timeScale.toFixed(2)}x`;
    this.freezeBtn.classList.toggle('active', t.frozen);
    this.freezeBtn.textContent = t.frozen ? '[Space] Tiếp Tục' : '[Space] Đóng Băng';
    this.showreelBtn.classList.toggle('active', t.showreelActive);
    this.camBtn.textContent = `[C] ${t.cameraLabel}`;
    this.impactBtn.classList.toggle('active', t.impactFramesEnabled);
    this.impactBtn.textContent = t.impactFramesEnabled ? 'Sakuga ON' : 'Sakuga OFF';
    this.muteBtn.classList.toggle('active', !t.muted);
    this.muteBtn.textContent = t.muted ? 'Âm Thanh OFF' : 'Âm Thanh ON';

    this.boostBtn.style.display = t.qualityTier === 'overdrive' ? 'inline-block' : 'none';
    this.boostBtn.classList.toggle('active', t.boost512);

    this.toolBtns.forEach((btn, id) => {
      btn.classList.toggle('active', id === t.activeTool);
    });
    this.tierBtns.forEach((btn, id) => {
      btn.classList.toggle('active', id === t.qualityTier);
    });

    this.showreelBanner.classList.toggle('visible', t.showreelActive);
    if (t.showreelActive) {
      this.showreelActEl.textContent = `${t.showreelAct} (${Math.floor(t.showreelTime)}s/${SHOWREEL_DURATION}s)`;
      this.showreelFill.style.width = `${Math.min(100, (t.showreelTime / SHOWREEL_DURATION) * 100)}%`;
    }
  }

  public dispose(): void {
    this.root.remove();
    this.styleEl.remove();
  }
}
