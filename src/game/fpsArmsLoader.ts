import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { WeaponId } from '../shared/protocol';

// Pre-allocated math helpers outside render loop (zero per-frame GC)
const _vShoulder = new THREE.Vector3();
const _vElbow = new THREE.Vector3();
const _vWrist = new THREE.Vector3();
const _vDir = new THREE.Vector3();
const _vToTarget = new THREE.Vector3();
const _vPole = new THREE.Vector3();
const _vTargetElbow = new THREE.Vector3();
const _vCurSeg = new THREE.Vector3();
const _vNextSeg = new THREE.Vector3();
const _qParentInv = new THREE.Quaternion();
const _qWorld = new THREE.Quaternion();
const _qDelta = new THREE.Quaternion();
const _qParentWorld = new THREE.Quaternion();
const _qHandOffset = new THREE.Quaternion();
const _qHandWorld = new THREE.Quaternion();
const _vGripOffset = new THREE.Vector3();
const _vGripTargetWorld = new THREE.Vector3();
const _vWristTargetWorld = new THREE.Vector3();
const _vShoulderLocal = new THREE.Vector3();
const _vShoulderWorld = new THREE.Vector3();
const _vPoleLocal = new THREE.Vector3();
const _vPoleWorld = new THREE.Vector3();
const _eulerTmp = new THREE.Euler(0, 0, 0, 'YXZ');

interface LimbChain {
  upper: THREE.Bone;
  elbow: THREE.Bone;
  wrist: THREE.Bone;
  upperRestLocal: THREE.Quaternion;
  elbowRestLocal: THREE.Quaternion;
  /** Wrist rest-pose world orientation relative to swayGroup/root (facing -Z, +Y up). */
  wristRestInRootQ: THREE.Quaternion;
  /** Vector from wrist pivot to exact grip/cradle contact point in rest-wrist local frame (meters). */
  gripOffsetInRestWrist: THREE.Vector3;
}

interface WeaponHandPose {
  /** Subtle Euler (rad, YXZ) adjustment applied on top of rest wrist orientation in weapon-root space. */
  rightRot: [number, number, number];
  leftRot: [number, number, number];
  /** Shoulder placement relative to each grip target in swayGroup space (ensures full reach & low entry angle). */
  rightShoulderOff: [number, number, number];
  leftShoulderOff: [number, number, number];
  /** Elbow bend pole offset relative to shoulder in swayGroup space. */
  rightPoleOff: [number, number, number];
  leftPoleOff: [number, number, number];
}

// Per-weapon ergonomic grip pose tuned against exact GLB vertex measurements of all 5 weapons.
// Arms scale = 0.0052 => L1 + L2 = 0.508 m; shoulder offsets give ~70–82% natural extension.
const WEAPON_HAND_POSES: Record<WeaponId, WeaponHandPose> = {
  pulse: {
    rightRot: [0, 0.06, 0],
    leftRot: [0, -0.1, -0.28],
    rightShoulderOff: [0.09, -0.12, 0.34],
    leftShoulderOff: [-0.11, -0.13, 0.34],
    rightPoleOff: [0.14, -0.18, -0.14],
    leftPoleOff: [-0.15, -0.18, -0.14],
  },
  smg: {
    rightRot: [0, 0.06, 0],
    leftRot: [0.06, -0.18, -0.38],
    rightShoulderOff: [0.09, -0.12, 0.34],
    leftShoulderOff: [-0.14, -0.12, 0.34],
    rightPoleOff: [0.14, -0.18, -0.14],
    leftPoleOff: [-0.16, -0.18, -0.14],
  },
  carbine: {
    rightRot: [0, 0.05, 0],
    leftRot: [0.1, -0.14, 0.18],
    rightShoulderOff: [0.09, -0.12, 0.34],
    leftShoulderOff: [-0.14, -0.12, 0.36],
    rightPoleOff: [0.14, -0.18, -0.14],
    leftPoleOff: [-0.16, -0.17, -0.16],
  },
  rifle: {
    rightRot: [0, 0.05, 0],
    leftRot: [-0.16, -0.48, 1.38],
    rightShoulderOff: [0.09, -0.12, 0.34],
    leftShoulderOff: [-0.14, -0.14, 0.36],
    rightPoleOff: [0.14, -0.18, -0.14],
    leftPoleOff: [-0.14, -0.22, -0.12],
  },
  scatter: {
    rightRot: [-0.04, 0.04, 0],
    leftRot: [-0.18, -0.42, 1.48],
    rightShoulderOff: [0.09, -0.12, 0.34],
    leftShoulderOff: [-0.14, -0.14, 0.36],
    rightPoleOff: [0.14, -0.18, -0.14],
    leftPoleOff: [-0.14, -0.22, -0.12],
  },
};

export interface FpsArmsPoseInput {
  weaponId: WeaponId;
  rightTargetInParent: THREE.Vector3;
  leftTargetInParent: THREE.Vector3;
  reloadProgress: number;
  isPortrait: boolean;
}

function findBone(root: THREE.Object3D, prefix: string): THREE.Bone | null {
  let found: THREE.Bone | null = null;
  const lower = prefix.toLowerCase();
  root.traverse((obj) => {
    if (found) return;
    if ((obj as THREE.Bone).isBone && obj.name.toLowerCase().startsWith(lower)) {
      found = obj as THREE.Bone;
    }
  });
  return found;
}

function getBoneWorldPos(root: THREE.Object3D, prefix: string): THREE.Vector3 | null {
  const b = findBone(root, prefix);
  if (!b) return null;
  const v = new THREE.Vector3();
  b.getWorldPosition(v);
  return v;
}

function buildLimb(root: THREE.Object3D, side: 'L' | 'R'): LimbChain | null {
  const upper = findBone(root, `${side}_arm`);
  const elbow = findBone(root, `${side}_elbow`);
  const wrist = findBone(root, `${side}_wrist`);
  if (!upper || !elbow || !wrist) return null;

  root.updateMatrixWorld(true);
  const wPos = new THREE.Vector3();
  const wQuat = new THREE.Quaternion();
  wrist.getWorldPosition(wPos);
  wrist.getWorldQuaternion(wQuat);

  const p1 = getBoneWorldPos(root, `${side}_point1`) ?? wPos;
  const m1 = getBoneWorldPos(root, `${side}_middle1`) ?? wPos;
  const m2 = getBoneWorldPos(root, `${side}_middle2`) ?? m1;
  const t2 = getBoneWorldPos(root, `${side}_thumb2`) ?? p1;

  // Measure the exact contact center inside the glove:
  // - Right hand wraps around vertical grips (palm crease + middle/index + thumb web).
  // - Left hand cradles underneath handguards/pumps (upper palm center + finger bases).
  const palmCtr = wPos.clone().lerp(m1, 0.58);
  const gripAnchorWorld =
    side === 'R'
      ? m1
          .clone()
          .multiplyScalar(0.38)
          .addScaledVector(p1, 0.22)
          .addScaledVector(m2, 0.22)
          .addScaledVector(t2, 0.18)
      : palmCtr
          .clone()
          .multiplyScalar(0.45)
          .addScaledVector(m1, 0.35)
          .addScaledVector(p1, 0.2);

  // Express grip offset in the rest-wrist coordinate frame (in meters, scaled with sceneRoot)
  const gripOffsetInRestWrist = gripAnchorWorld
    .sub(wPos)
    .applyQuaternion(wQuat.clone().invert());

  return {
    upper,
    elbow,
    wrist,
    upperRestLocal: upper.quaternion.clone(),
    elbowRestLocal: elbow.quaternion.clone(),
    wristRestInRootQ: wQuat,
    gripOffsetInRestWrist,
  };
}

/**
 * Analytical 2-bone IK solver operating in world space (immune to FBX/cm scales),
 * moving each independent shoulder joint, bending elbow along pole hint, and locking
 * the wrist to an explicit target world orientation so palms/fingers wrap the exact grip.
 */
function solveTwoBoneIK(
  limb: LimbChain,
  shoulderWorld: THREE.Vector3,
  wristTargetWorld: THREE.Vector3,
  handWorldQ: THREE.Quaternion,
  poleWorld: THREE.Vector3,
): void {
  // Position shoulder independently (fps_arms_gloved.glb has 0 shared verts between L and R arms)
  if (limb.upper.parent) {
    limb.upper.parent.updateMatrixWorld(true);
    limb.upper.position.copy(shoulderWorld);
    limb.upper.parent.worldToLocal(limb.upper.position);
  }

  // Restore clean rest rotations before solving to prevent twist drift across frames
  limb.upper.quaternion.copy(limb.upperRestLocal);
  limb.elbow.quaternion.copy(limb.elbowRestLocal);
  limb.upper.updateMatrixWorld(true);

  limb.upper.getWorldPosition(_vShoulder);
  limb.elbow.getWorldPosition(_vElbow);
  limb.wrist.getWorldPosition(_vWrist);

  const L1 = _vShoulder.distanceTo(_vElbow);
  const L2 = _vElbow.distanceTo(_vWrist);
  if (L1 < 1e-4 || L2 < 1e-4) return;

  _vToTarget.subVectors(wristTargetWorld, _vShoulder);
  const rawDist = _vToTarget.length();
  const minDist = Math.abs(L1 - L2) + 0.005;
  const maxDist = (L1 + L2) * 0.992;
  const d = Math.max(minDist, Math.min(maxDist, rawDist));

  if (rawDist > 1e-5) {
    _vDir.copy(_vToTarget).divideScalar(rawDist);
  } else {
    _vDir.set(0, 0, -1);
  }

  // Orthogonalize pole hint against shoulder->target axis so elbow drops outward-down cleanly
  _vPole.subVectors(poleWorld, _vShoulder);
  const proj = _vPole.dot(_vDir);
  _vPole.addScaledVector(_vDir, -proj);
  if (_vPole.lengthSq() < 1e-6) {
    _vPole.set(0, -1, 0);
  } else {
    _vPole.normalize();
  }

  // Law of cosines for elbow hinge angle
  const cosA = Math.max(-1, Math.min(1, (L1 * L1 + d * d - L2 * L2) / (2 * L1 * d)));
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));

  _vTargetElbow
    .copy(_vShoulder)
    .addScaledVector(_vDir, cosA * L1)
    .addScaledVector(_vPole, sinA * L1);

  // 1) Aim upper arm toward target elbow
  _vCurSeg.subVectors(_vElbow, _vShoulder).normalize();
  _vNextSeg.subVectors(_vTargetElbow, _vShoulder).normalize();
  _qDelta.setFromUnitVectors(_vCurSeg, _vNextSeg);

  limb.upper.getWorldQuaternion(_qWorld);
  _qWorld.premultiply(_qDelta);
  if (limb.upper.parent) {
    limb.upper.parent.getWorldQuaternion(_qParentInv).invert();
    limb.upper.quaternion.copy(_qParentInv).multiply(_qWorld);
  } else {
    limb.upper.quaternion.copy(_qWorld);
  }
  limb.upper.updateMatrixWorld(true);

  // 2) Aim forearm from new elbow position straight into wrist target
  limb.elbow.getWorldPosition(_vElbow);
  limb.wrist.getWorldPosition(_vWrist);
  _vCurSeg.subVectors(_vWrist, _vElbow).normalize();
  _vNextSeg.copy(_vShoulder).addScaledVector(_vDir, d).sub(_vElbow);
  if (_vNextSeg.lengthSq() > 1e-6) {
    _vNextSeg.normalize();
    _qDelta.setFromUnitVectors(_vCurSeg, _vNextSeg);
    limb.elbow.getWorldQuaternion(_qWorld);
    _qWorld.premultiply(_qDelta);
    if (limb.elbow.parent) {
      limb.elbow.parent.getWorldQuaternion(_qParentInv).invert();
      limb.elbow.quaternion.copy(_qParentInv).multiply(_qWorld);
    } else {
      limb.elbow.quaternion.copy(_qWorld);
    }
    limb.elbow.updateMatrixWorld(true);
  }

  // 3) Lock wrist to exact weapon-aligned hand orientation so fingers wrap cleanly around grip
  if (limb.wrist.parent) {
    limb.wrist.parent.getWorldQuaternion(_qParentInv).invert();
    limb.wrist.quaternion.copy(_qParentInv).multiply(handWorldQ);
  } else {
    limb.wrist.quaternion.copy(handWorldQ);
  }
  limb.wrist.updateMatrixWorld(true);
}

export class FpsArmsRig {
  public readonly root: THREE.Group;
  private readonly leftLimb: LimbChain;
  private readonly rightLimb: LimbChain;
  private readonly disposedMats: THREE.Material[] = [];
  private readonly disposedTex: THREE.Texture[] = [];
  private readonly disposedGeos: THREE.BufferGeometry[] = [];

  private constructor(
    root: THREE.Group,
    leftLimb: LimbChain,
    rightLimb: LimbChain,
  ) {
    this.root = root;
    this.leftLimb = leftLimb;
    this.rightLimb = rightLimb;

    const seenMats = new Set<THREE.Material>();
    const seenTex = new Set<THREE.Texture>();
    const seenGeos = new Set<THREE.BufferGeometry>();
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.frustumCulled = false;
      if (mesh.geometry && !seenGeos.has(mesh.geometry)) {
        seenGeos.add(mesh.geometry);
        this.disposedGeos.push(mesh.geometry);
      }
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        if (!m || seenMats.has(m)) continue;
        seenMats.add(m);
        this.disposedMats.push(m);
        for (const val of Object.values(m)) {
          if (val && typeof val === 'object' && (val as THREE.Texture).isTexture) {
            const tex = val as THREE.Texture;
            if (!seenTex.has(tex)) {
              seenTex.add(tex);
              this.disposedTex.push(tex);
            }
          }
        }
      }
    });
  }

  public static async load(url: string, maxAnisotropy: number): Promise<FpsArmsRig> {
    const loader = new GLTFLoader();
    const gltf = await loader.loadAsync(url);
    const sceneRoot = gltf.scene;

    // Tune PBR material sharpness for live-camera AR lighting
    sceneRoot.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        const std = m as THREE.MeshStandardMaterial;
        if (!std || !std.isMeshStandardMaterial) continue;
        const lower = (std.name || '').toLowerCase();
        if (lower.includes('glove')) {
          std.envMapIntensity = 1.15;
          std.roughness = 0.56;
          std.metalness = 0.14;
        } else {
          std.envMapIntensity = 0.85;
          std.roughness = 0.88;
          std.metalness = 0.0;
        }
        for (const tex of [std.map, std.normalMap, std.roughnessMap]) {
          if (tex) {
            tex.anisotropy = Math.min(maxAnisotropy, 8);
            tex.needsUpdate = true;
          }
        }
      }
    });

    // fps_arms_gloved.glb is authored in centimeters (~100x) facing +Z with L_arm at +X.
    // Rotate 180° around Y so arms reach forward (-Z), L_arm at -X, R_arm at +X.
    // Scale 0.0052 matches real adult palm proportions (~8.9cm palm, ~6.6cm width, ~0.508m reach).
    const root = new THREE.Group();
    sceneRoot.rotation.y = Math.PI;
    sceneRoot.scale.setScalar(0.0052);
    root.add(sceneRoot);
    root.updateMatrixWorld(true);

    const leftLimb = buildLimb(sceneRoot, 'L');
    const rightLimb = buildLimb(sceneRoot, 'R');
    if (!leftLimb || !rightLimb) {
      throw new Error('Esqueleto de braços incompleto em fps_arms_gloved.glb');
    }

    return new FpsArmsRig(root, leftLimb, rightLimb);
  }

  private solveHand(
    parent: THREE.Object3D,
    limb: LimbChain,
    gripTargetInParent: THREE.Vector3,
    rotEuler: [number, number, number],
    shoulderOff: [number, number, number],
    poleOff: [number, number, number],
  ): void {
    parent.getWorldQuaternion(_qParentWorld);

    // Build exact weapon-aligned hand orientation in world space
    _eulerTmp.set(rotEuler[0], rotEuler[1], rotEuler[2], 'YXZ');
    _qHandOffset.setFromEuler(_eulerTmp);
    _qHandWorld
      .copy(_qParentWorld)
      .multiply(_qHandOffset)
      .multiply(limb.wristRestInRootQ);

    // Compute exact wrist world target so the glove's palm/finger grip hole lands squarely on gripTarget
    _vGripTargetWorld.copy(gripTargetInParent);
    parent.localToWorld(_vGripTargetWorld);

    _vGripOffset.copy(limb.gripOffsetInRestWrist).applyQuaternion(_qHandWorld);
    _vWristTargetWorld.subVectors(_vGripTargetWorld, _vGripOffset);

    // Anchor shoulder relative to wrist target in parent space so arms always reach comfortably
    // and enter smoothly from the lower-outer screen corners (never behind grip or through receiver)
    _vShoulderLocal.copy(gripTargetInParent);
    _vShoulderLocal.x += shoulderOff[0];
    _vShoulderLocal.y += shoulderOff[1];
    _vShoulderLocal.z += shoulderOff[2];

    _vPoleLocal.set(
      _vShoulderLocal.x + poleOff[0],
      _vShoulderLocal.y + poleOff[1],
      _vShoulderLocal.z + poleOff[2],
    );

    _vShoulderWorld.copy(_vShoulderLocal);
    parent.localToWorld(_vShoulderWorld);

    _vPoleWorld.copy(_vPoleLocal);
    parent.localToWorld(_vPoleWorld);

    solveTwoBoneIK(limb, _vShoulderWorld, _vWristTargetWorld, _qHandWorld, _vPoleWorld);
  }

  public update(input: FpsArmsPoseInput): void {
    const parent = this.root.parent;
    if (!parent) return;

    parent.updateWorldMatrix(true, false);
    this.root.position.set(0, 0, 0);
    this.root.updateMatrixWorld(true);

    const pose = WEAPON_HAND_POSES[input.weaponId];
    const zPortraitPull = input.isPortrait ? 0.02 : 0;

    // Slight reload tilt/drop hint on support hand
    const reloadExtraY = input.reloadProgress > 0 && input.reloadProgress < 0.6 ? -0.025 : 0;
    const rOff: [number, number, number] = [
      pose.rightShoulderOff[0],
      pose.rightShoulderOff[1],
      pose.rightShoulderOff[2] + zPortraitPull,
    ];
    const lOff: [number, number, number] = [
      pose.leftShoulderOff[0],
      pose.leftShoulderOff[1] + reloadExtraY,
      pose.leftShoulderOff[2] + zPortraitPull,
    ];

    this.solveHand(
      parent,
      this.rightLimb,
      input.rightTargetInParent,
      pose.rightRot,
      rOff,
      pose.rightPoleOff,
    );
    this.solveHand(
      parent,
      this.leftLimb,
      input.leftTargetInParent,
      pose.leftRot,
      lOff,
      pose.leftPoleOff,
    );
  }

  public dispose(): void {
    this.disposedGeos.forEach((g) => g.dispose());
    this.disposedMats.forEach((m) => m.dispose());
    this.disposedTex.forEach((t) => t.dispose());
  }
}
