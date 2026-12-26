import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { WeaponId } from '../shared/protocol';
import type { WeaponRig } from './weaponModels';

function disposeObjectTree(root: THREE.Object3D): void {
  const seenMats = new Set<THREE.Material>();
  const seenTex = new Set<THREE.Texture>();
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.geometry?.dispose();
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        if (!m || seenMats.has(m)) continue;
        seenMats.add(m);
        for (const val of Object.values(m)) {
          if (val && typeof val === 'object' && (val as THREE.Texture).isTexture) {
            const tex = val as THREE.Texture;
            if (!seenTex.has(tex)) {
              seenTex.add(tex);
              tex.dispose();
            }
          }
        }
        m.dispose();
      }
    }
  });
}

function findNodeByNames(root: THREE.Object3D, patterns: string[]): THREE.Object3D | null {
  let found: THREE.Object3D | null = null;
  const lowers = patterns.map((n) => n.toLowerCase());
  // Exact match first, then substring match
  root.traverse((obj) => {
    if (found) return;
    const n = (obj.name || '').toLowerCase();
    if (lowers.includes(n)) found = obj;
  });
  if (found) return found;
  root.traverse((obj) => {
    if (found) return;
    const n = (obj.name || '').toLowerCase();
    if (lowers.some((p) => n.includes(p))) found = obj;
  });
  return found;
}

function findNodesMatching(root: THREE.Object3D, matchers: string[]): THREE.Object3D[] {
  const out: THREE.Object3D[] = [];
  const lowers = matchers.map((m) => m.toLowerCase());
  root.traverse((obj) => {
    const n = (obj.name || '').toLowerCase();
    if (lowers.some((m) => n.includes(m))) {
      out.push(obj);
    }
  });
  return out;
}

/**
 * Converts a desired world/root-space unit vector into a node's parent-local
 * displacement vector (respecting arbitrary FBX/Blender rotations & 100x scales).
 */
function computeParentLocalAxis(
  node: THREE.Object3D,
  rootWorldInv: THREE.Matrix4,
  desiredRootDir: THREE.Vector3,
  desiredRootDistance = 1,
): THREE.Vector3 {
  const parent = node.parent;
  if (!parent) return desiredRootDir.clone().multiplyScalar(desiredRootDistance);
  parent.updateWorldMatrix(true, false);
  const parentToRoot = new THREE.Matrix4().multiplyMatrices(rootWorldInv, parent.matrixWorld);
  const rootToParent = parentToRoot.clone().invert();
  const origin = new THREE.Vector3(0, 0, 0).applyMatrix4(rootToParent);
  const tip = desiredRootDir.clone().multiplyScalar(desiredRootDistance).applyMatrix4(rootToParent);
  return tip.sub(origin);
}

/**
 * Loads an external `.glb` weapon model and maps it cleanly onto a WeaponRig
 * oriented barrel-forward (-Z), top (+Y), right (+X), centered at grip/receiver.
 */
export async function loadExternalWeaponRig(
  weaponId: WeaponId,
  url: string,
  maxAnisotropy: number,
  targetLengthMeters: number,
): Promise<WeaponRig> {
  const loader = new GLTFLoader();
  const gltf = await loader.loadAsync(url);
  const sceneRoot = gltf.scene;

  // Hide loose display bullets/casings baked off to the side in Sketchfab exports
  sceneRoot.traverse((obj) => {
    const nm = (obj.name || '').toLowerCase();
    if (nm.includes('bullet_casing') || nm.startsWith('bullet.') || nm === 'bullet') {
      obj.visible = false;
    }
  });

  // Tune embedded PBR materials & texture sharpness for live-camera AR lighting
  sceneRoot.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      const std = m as THREE.MeshStandardMaterial;
      if (!std) continue;
      if (std.isMeshStandardMaterial) {
        const lowerName = (std.name || '').toLowerCase();
        if (lowerName.includes('metal') || lowerName.includes('steel') || lowerName.includes('graphite')) {
          std.envMapIntensity = 1.35;
          std.roughness = Math.min(std.roughness, 0.54);
        } else {
          std.envMapIntensity = 0.95;
        }
      }
      const maps = [std.map, std.normalMap, std.roughnessMap, std.metalnessMap, std.aoMap];
      for (const tex of maps) {
        if (tex) {
          tex.anisotropy = Math.min(maxAnisotropy, 8);
          tex.needsUpdate = true;
        }
      }
    }
  });

  // Wrap inside a normalized root Group aligned with weaponStage3d coordinates (-Z forward, +Y up)
  const root = new THREE.Group();
  const modelWrap = new THREE.Group();
  modelWrap.add(sceneRoot);
  root.add(modelWrap);

  // Measure visible weapon body only (exclude hidden loose bullets)
  sceneRoot.updateMatrixWorld(true);
  const box = new THREE.Box3();
  const tmpBox = new THREE.Box3();
  sceneRoot.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    let cur: THREE.Object3D | null = mesh;
    let vis = true;
    while (cur) {
      if (!cur.visible) {
        vis = false;
        break;
      }
      cur = cur.parent;
    }
    if (!vis) return;
    tmpBox.setFromObject(mesh);
    if (!tmpBox.isEmpty()) box.union(tmpBox);
  });

  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  // Normalize scale so gun matches real AR camera viewmodel proportions
  const maxDim = Math.max(size.x, size.y, size.z, 0.001);
  const scaleFactor = targetLengthMeters / maxDim;
  modelWrap.scale.setScalar(scaleFactor);

  // Center X, frame receiver/sights naturally above HUD, and keep long stocks ahead of camera near plane
  const zLead = weaponId === 'pulse' ? -0.05 : -0.14;
  modelWrap.position.set(
    -center.x * scaleFactor,
    -(center.y + size.y * 0.08) * scaleFactor,
    -center.z * scaleFactor + zLead,
  );
  root.updateMatrixWorld(true);

  const rootWorldInv = new THREE.Matrix4().copy(root.matrixWorld).invert();

  // Compute exact muzzle & ejection port anchors from barrel / slide / port geometry
  const barrelNode = findNodeByNames(sceneRoot, ['GL_Barrel', 'Front tube', 'Barrel', 'Muzzle']);
  const slidePrimary = findNodeByNames(sceneRoot, ['GL_Slide', 'Charging handle', 'Slide']);
  const portNode = findNodeByNames(sceneRoot, ['Port / recessed moving', 'Port / shallow closed', 'GL_Slide']);

  const muzzleAnchor = new THREE.Object3D();
  if (barrelNode) {
    const bBox = new THREE.Box3().setFromObject(barrelNode);
    const bCenter = new THREE.Vector3();
    bBox.getCenter(bCenter);
    muzzleAnchor.position.set(bCenter.x, bCenter.y, bBox.min.z - 0.012);
    root.worldToLocal(muzzleAnchor.position);
  } else {
    const worldBox = new THREE.Box3().setFromObject(modelWrap);
    const wCenter = new THREE.Vector3();
    worldBox.getCenter(wCenter);
    muzzleAnchor.position.set(wCenter.x, wCenter.y + 0.03, worldBox.min.z - 0.012);
    root.worldToLocal(muzzleAnchor.position);
  }
  root.add(muzzleAnchor);

  const ejectionAnchor = new THREE.Object3D();
  if (portNode) {
    const sBox = new THREE.Box3().setFromObject(portNode);
    const sCenter = new THREE.Vector3();
    sBox.getCenter(sCenter);
    ejectionAnchor.position.set(
      sBox.max.x + 0.008,
      sCenter.y + (sBox.max.y - sBox.min.y) * 0.14,
      sBox.min.z + (sBox.max.z - sBox.min.z) * 0.44,
    );
    root.worldToLocal(ejectionAnchor.position);
  } else {
    ejectionAnchor.position.set(0.025, 0.036, -0.04);
  }
  root.add(ejectionAnchor);

  // Build unified reciprocating slide/bolt carrier group (supports both single node and multi-node rifles)
  let slideGroup: THREE.Group | null = null;
  if (slidePrimary) {
    if (weaponId !== 'pulse') {
      const boltParts = findNodesMatching(sceneRoot, [
        'charging handle',
        'port / recessed moving occlusion face',
      ]);
      const grp = new THREE.Group();
      root.add(grp);
      for (const part of boltParts) {
        grp.attach(part);
      }
      slideGroup = grp;
    } else {
      slideGroup = slidePrimary as THREE.Group;
    }
  }

  // Build unified detachable magazine group (combines multi-mesh lowers without detaching fixed magwell collar)
  let magGroup: THREE.Group | null = null;
  const directMag = findNodeByNames(sceneRoot, ['GL_Magazine']);
  if (directMag) {
    magGroup = directMag as THREE.Group;
  } else {
    const magParts = findNodesMatching(sceneRoot, [
      'lower box / single exterior shell',
      'lower box / edge seam',
      'lower box / restrained base lip',
      'magazine / centered rear backing plate',
    ]);
    if (magParts.length > 0) {
      const grp = new THREE.Group();
      root.add(grp);
      for (const part of magParts) {
        grp.attach(part);
      }
      magGroup = grp;
    }
  }

  root.updateMatrixWorld(true);

  const defaultSlidePos = slideGroup ? slideGroup.position.clone() : undefined;
  const slideAxisLocal = slideGroup
    ? computeParentLocalAxis(slideGroup, rootWorldInv, new THREE.Vector3(0, 0, 1), 1)
    : undefined;

  const defaultMagPos = magGroup ? magGroup.position.clone() : new THREE.Vector3();
  const magAxisLocal = magGroup
    ? computeParentLocalAxis(magGroup, rootWorldInv, new THREE.Vector3(0, 1, 0), 1)
    : undefined;

  const leftHandGroup = new THREE.Group();
  const defaultLeftHandPos = new THREE.Vector3();

  return {
    id: weaponId,
    root,
    slideGroup,
    boltGroup: null,
    pumpGroup: null,
    magGroup,
    leftHandGroup,
    muzzleAnchor,
    ejectionAnchor,
    reloadShell: null,
    defaultMagPos,
    defaultLeftHandPos,
    defaultPumpZ: 0,
    defaultSlideZ: slideGroup ? slideGroup.position.z : 0,
    defaultBoltZ: 0,
    defaultSlidePos,
    slideAxisLocal,
    magAxisLocal,
    isExternalGlb: true,
    dispose: () => disposeObjectTree(root),
  };
}
