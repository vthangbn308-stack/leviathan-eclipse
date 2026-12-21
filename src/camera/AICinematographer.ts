import * as THREE from 'three';
import type { CameraMode } from '../config/types';
import type { DroneBoidsSystem } from '../simulation/DroneBoidsSystem';
import type { DestructibleBuildings } from '../world/DestructibleBuildings';

const _desiredPos = new THREE.Vector3();
const _desiredLook = new THREE.Vector3();
const _dronePos = new THREE.Vector3();
const _droneFwd = new THREE.Vector3();
const _droneTarget = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _mid = new THREE.Vector3();

const CAMERA_LABELS: Record<CameraMode, string> = {
  director: 'Đạo Diễn AI',
  drone_fpv: 'Drone Cảm Tử FPV',
  free: 'Tự Do (WASD)'
};

export class AICinematographer {
  public mode: CameraMode = 'director';
  public cameraLabel = CAMERA_LABELS.director;

  private readonly camera: THREE.PerspectiveCamera;
  private readonly domElement: HTMLElement;

  // Orbital / Free-Cam state
  private yaw = 0.72;
  private pitch = 0.24;
  private distance = 152;
  private freePos = new THREE.Vector3(105, 52, 128);
  private dragging = false;
  private lastX = 0;
  private lastY = 0;
  private readonly keys = new Set<string>();

  // Trauma shake state
  private trauma = 0;
  private basePos = new THREE.Vector3(105, 52, 128);
  private baseLook = new THREE.Vector3(0, 32, 0);

  // Director shot cycling
  private shotTimer = 0;
  private shotIndex = 0;
  private scriptedActive = false;
  private scriptedPos = new THREE.Vector3();
  private scriptedLook = new THREE.Vector3();
  private scriptedFov = 54;

  private readonly onPointerDown: (e: PointerEvent) => void;
  private readonly onPointerMove: (e: PointerEvent) => void;
  private readonly onPointerUp: () => void;
  private readonly onWheel: (e: WheelEvent) => void;
  private readonly onKeyDown: (e: KeyboardEvent) => void;
  private readonly onKeyUp: (e: KeyboardEvent) => void;

  constructor(camera: THREE.PerspectiveCamera, domElement: HTMLElement) {
    this.camera = camera;
    this.domElement = domElement;

    this.onPointerDown = (e: PointerEvent) => {
      if (e.button === 0 || e.button === 2) {
        this.dragging = true;
        this.lastX = e.clientX;
        this.lastY = e.clientY;
      }
    };
    this.onPointerMove = (e: PointerEvent) => {
      if (!this.dragging) return;
      const dx = e.clientX - this.lastX;
      const dy = e.clientY - this.lastY;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      this.yaw -= dx * 0.0055;
      this.pitch = Math.max(-0.45, Math.min(1.25, this.pitch + dy * 0.0045));
    };
    this.onPointerUp = () => {
      this.dragging = false;
    };
    this.onWheel = (e: WheelEvent) => {
      this.distance = Math.max(42, Math.min(280, this.distance + e.deltaY * 0.12));
    };
    this.onKeyDown = (e: KeyboardEvent) => {
      this.keys.add(e.code);
    };
    this.onKeyUp = (e: KeyboardEvent) => {
      this.keys.delete(e.code);
    };

    domElement.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    domElement.addEventListener('wheel', this.onWheel, { passive: true });
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
  }

  public addTrauma(amount: number): void {
    this.trauma = Math.min(1.0, this.trauma + amount);
  }

  public cycleMode(): CameraMode {
    const order: CameraMode[] = ['director', 'drone_fpv', 'free'];
    const idx = (order.indexOf(this.mode) + 1) % order.length;
    this.setMode(order[idx]);
    return this.mode;
  }

  public setMode(mode: CameraMode): void {
    this.mode = mode;
    this.cameraLabel = CAMERA_LABELS[mode];
    if (mode === 'free') {
      this.freePos.copy(this.camera.position);
    }
  }

  public setScriptedShot(pos: THREE.Vector3, lookAt: THREE.Vector3, fov = 54): void {
    this.scriptedActive = true;
    this.scriptedPos.copy(pos);
    this.scriptedLook.copy(lookAt);
    this.scriptedFov = fov;
  }

  public clearScriptedShot(): void {
    this.scriptedActive = false;
  }

  private pushOutOfBuildings(pos: THREE.Vector3, buildings: DestructibleBuildings | null, margin = 10): void {
    if (!buildings) return;
    const list = buildings.buildings;
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      if (pos.y > b.currentHeight + margin) continue;
      const hx = b.halfW + margin;
      const hz = b.halfD + margin;
      const dx = pos.x - b.cx;
      const dz = pos.z - b.cz;
      if (Math.abs(dx) < hx && Math.abs(dz) < hz) {
        const penX = hx - Math.abs(dx);
        const penZ = hz - Math.abs(dz);
        if (penX < penZ) {
          pos.x = b.cx + (dx >= 0 ? hx : -hx);
        } else {
          pos.z = b.cz + (dz >= 0 ? hz : -hz);
        }
      }
    }
  }

  public update(
    realDt: number,
    realTime: number,
    kaijuPos: THREE.Vector3,
    titanPos: THREE.Vector3,
    drones: DroneBoidsSystem,
    buildings: DestructibleBuildings | null = null
  ): void {
    _mid.addVectors(kaijuPos, titanPos).multiplyScalar(0.5);
    _mid.y = Math.max(24, _mid.y);

    let targetFov = 54;

    if (this.scriptedActive) {
      _desiredPos.copy(this.scriptedPos);
      _desiredLook.copy(this.scriptedLook);
      targetFov = this.scriptedFov;
      const damp = 1.0 - Math.exp(-3.4 * realDt);
      this.basePos.lerp(_desiredPos, damp);
      this.baseLook.lerp(_desiredLook, damp);
    } else if (this.mode === 'free') {
      // WASD + Q/E Free-Cam (works smoothly even at 0.00x Time Freeze!)
      _fwd.set(-Math.sin(this.yaw) * Math.cos(this.pitch), -Math.sin(this.pitch), -Math.cos(this.yaw) * Math.cos(this.pitch)).normalize();
      _right.crossVectors(_fwd, _up).normalize();
      const speed = (this.keys.has('ShiftLeft') ? 135 : 72) * realDt;
      if (this.keys.has('KeyW')) this.freePos.addScaledVector(_fwd, speed);
      if (this.keys.has('KeyS')) this.freePos.addScaledVector(_fwd, -speed);
      if (this.keys.has('KeyD')) this.freePos.addScaledVector(_right, speed);
      if (this.keys.has('KeyA')) this.freePos.addScaledVector(_right, -speed);
      if (this.keys.has('KeyE')) this.freePos.y += speed;
      if (this.keys.has('KeyQ')) this.freePos.y = Math.max(3.0, this.freePos.y - speed);

      this.freePos.y = Math.max(3.0, Math.min(260, this.freePos.y));
      this.basePos.copy(this.freePos);
      this.baseLook.copy(this.freePos).addScaledVector(_fwd, 60);
      targetFov = 56;
    } else if (this.mode === 'drone_fpv') {
      drones.getLiveDronePose(_dronePos, _droneFwd);
      _desiredPos.copy(_dronePos).addScaledVector(_droneFwd, -4.5);
      _desiredPos.y += 2.2;
      _droneTarget.copy(_dronePos).addScaledVector(_droneFwd, 65);
      _desiredLook.copy(_mid).lerp(_droneTarget, 0.35);
      const damp = 1.0 - Math.exp(-5.2 * realDt);
      this.basePos.lerp(_desiredPos, damp);
      this.baseLook.lerp(_desiredLook, damp);
      targetFov = 68;
    } else {
      // AI Director Auto-Cinematographer
      this.shotTimer += realDt;
      if (this.shotTimer > 7.8) {
        this.shotTimer = 0;
        this.shotIndex = (this.shotIndex + 1) % 4;
      }

      if (this.shotIndex === 0) {
        // Low-angle Blade Runner wet-asphalt street loom shot framed cleanly inside grand 190m plaza
        const a = 0.62 + realTime * 0.08 + this.yaw * 0.1;
        _desiredPos.set(Math.cos(a) * 86, 22 + Math.sin(realTime * 0.35) * 4, Math.sin(a) * 86);
        _desiredLook.copy(_mid);
        _desiredLook.y += 14;
        targetFov = 58;
      } else if (this.shotIndex === 1) {
        // Heroic over-the-shoulder Titan framing Kaiju jaw flare
        _fwd.subVectors(kaijuPos, titanPos).normalize();
        _right.crossVectors(_fwd, _up).normalize();
        _desiredPos.copy(titanPos).addScaledVector(_fwd, -44).addScaledVector(_right, 26);
        _desiredPos.y = 58;
        _desiredLook.copy(kaijuPos);
        targetFov = 54;
      } else if (this.shotIndex === 2) {
        // High sweeping Helicopter Orbit above inner skyline
        const a = realTime * 0.18 + 1.4;
        _desiredPos.set(Math.cos(a) * 116, 118 + Math.sin(realTime * 0.3) * 14, Math.sin(a) * 116);
        _desiredLook.copy(_mid);
        targetFov = 58;
      } else {
        // Dynamic Kamikaze Drone FPV glimpse
        drones.getLiveDronePose(_dronePos, _droneFwd);
        _desiredPos.copy(_dronePos).addScaledVector(_droneFwd, -6);
        _desiredPos.y += 2.5;
        _desiredLook.copy(_mid);
        targetFov = 64;
      }

      const damp = 1.0 - Math.exp(-2.1 * realDt);
      this.basePos.lerp(_desiredPos, damp);
      this.baseLook.lerp(_desiredLook, damp);
    }

    if (Math.abs(this.camera.fov - targetFov) > 0.1) {
      this.camera.fov += (targetFov - this.camera.fov) * (1.0 - Math.exp(-4.0 * realDt));
      this.camera.updateProjectionMatrix();
    }

    // Apply decaying trauma shake (squared trauma for crisp punchy recoil)
    this.trauma = Math.max(0, this.trauma - realDt * 1.35);
    const shake = this.trauma * this.trauma;
    const sx = shake * Math.sin(realTime * 53.0) * 4.5;
    const sy = shake * Math.cos(realTime * 61.0) * 3.8;
    const sz = shake * Math.sin(realTime * 47.0 + 1.1) * 3.5;

    this.pushOutOfBuildings(this.basePos, buildings, 10);
    this.camera.position.set(this.basePos.x + sx, Math.max(2.6, this.basePos.y + sy), this.basePos.z + sz);
    this.pushOutOfBuildings(this.camera.position, buildings, 8);
    this.camera.lookAt(this.baseLook);
  }

  public dispose(): void {
    this.domElement.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    this.domElement.removeEventListener('wheel', this.onWheel);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
  }
}
