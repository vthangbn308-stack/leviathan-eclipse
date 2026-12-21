import * as THREE from 'three';

const _dir = new THREE.Vector3();
const _mid = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _poleOff = new THREE.Vector3();
const _baseVec = new THREE.Vector3();
const _ortho = new THREE.Vector3();

/**
 * Zero-allocation multi-joint FABRIK Inverse Kinematics solver.
 * Modifies `joints` in place to reach `target` while keeping `joints[0]` pinned at `root`.
 */
export function solveFABRIK(
  joints: THREE.Vector3[],
  lengths: number[],
  root: THREE.Vector3,
  target: THREE.Vector3,
  poleHint: THREE.Vector3 | null = null,
  iterations = 6
): void {
  const n = joints.length;
  if (n < 2) return;

  let totalLen = 0;
  for (let i = 0; i < lengths.length; i++) {
    totalLen += lengths[i];
  }

  _dir.subVectors(target, root);
  const dist = _dir.length();

  // Straighten towards target when out of reach
  if (dist >= totalLen - 0.001) {
    if (dist > 0.0001) _dir.multiplyScalar(1 / dist);
    else _dir.set(0, -1, 0);
    joints[0].copy(root);
    for (let i = 0; i < n - 1; i++) {
      joints[i + 1].copy(joints[i]).addScaledVector(_dir, lengths[i]);
    }
    return;
  }

  // Slight pole bend initialization so 3-joint knees never lock straight
  if (poleHint && n >= 3) {
    _baseVec.subVectors(target, root);
    const bl = _baseVec.length();
    if (bl > 0.01) {
      _baseVec.multiplyScalar(1 / bl);
      for (let i = 1; i < n - 1; i++) {
        _poleOff.subVectors(poleHint, joints[i]);
        const proj = _poleOff.dot(_baseVec);
        _ortho.copy(_poleOff).addScaledVector(_baseVec, -proj);
        if (_ortho.lengthSq() > 0.0001) {
          _ortho.normalize();
          joints[i].addScaledVector(_ortho, lengths[i - 1] * 0.14);
        }
      }
    }
  }

  for (let iter = 0; iter < iterations; iter++) {
    // Backward pass: pin end effector to target
    joints[n - 1].copy(target);
    for (let i = n - 2; i >= 0; i--) {
      _dir.subVectors(joints[i], joints[i + 1]);
      const d = _dir.length();
      if (d > 0.0001) {
        _dir.multiplyScalar(lengths[i] / d);
      } else {
        _dir.set(0, 1, 0).multiplyScalar(lengths[i]);
      }
      joints[i].copy(joints[i + 1]).add(_dir);
    }

    // Forward pass: pin root back to anchor
    joints[0].copy(root);
    for (let i = 0; i < n - 1; i++) {
      _dir.subVectors(joints[i + 1], joints[i]);
      const d = _dir.length();
      if (d > 0.0001) {
        _dir.multiplyScalar(lengths[i] / d);
      } else {
        _dir.set(0, -1, 0).multiplyScalar(lengths[i]);
      }
      joints[i + 1].copy(joints[i]).add(_dir);
    }

    // Early exit when converged
    if (joints[n - 1].distanceToSquared(target) < 0.04) break;
  }
}

/**
 * Aligns a Y-up unit cylinder/limb matrix connecting `start` -> `end` with zero allocations.
 */
export function composeSegmentMatrix(
  outMat: THREE.Matrix4,
  start: THREE.Vector3,
  end: THREE.Vector3,
  radiusX: number,
  radiusZ: number
): void {
  _dir.subVectors(end, start);
  const len = _dir.length();
  if (len < 0.001) {
    outMat.makeScale(0, 0, 0);
    return;
  }
  _mid.addVectors(start, end).multiplyScalar(0.5);
  _dir.multiplyScalar(1 / len);
  _quat.setFromUnitVectors(_up, _dir);
  _scale.set(radiusX, len, radiusZ);
  outMat.compose(_mid, _quat, _scale);
}

/**
 * Updates a spring-damper spine node chain trailing a lead position.
 */
export function updateSpineFollow(
  nodes: THREE.Vector3[],
  spacing: number,
  waveAmp: number,
  waveFreq: number,
  time: number,
  rightVec: THREE.Vector3
): void {
  for (let i = 1; i < nodes.length; i++) {
    const prev = nodes[i - 1];
    const curr = nodes[i];
    _dir.subVectors(curr, prev);
    const d = _dir.length();
    if (d > 0.001) {
      _dir.multiplyScalar(spacing / d);
      curr.copy(prev).add(_dir);
    }
    const sway = Math.sin(time * waveFreq - i * 0.58) * waveAmp * (i / nodes.length);
    curr.addScaledVector(rightVec, sway * 0.035);
    curr.y = Math.max(4.5, curr.y);
  }
}
