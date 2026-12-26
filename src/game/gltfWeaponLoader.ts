import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import type { WeaponId } from '../shared/protocol';
import type { WeaponMaterialPack } from './weaponMaterials';
import { createTacticalArmAndHand, type WeaponRig } from './weaponModels';

let sharedDracoLoader: DRACOLoader | null = null;
function getDracoLoader(): DRACOLoader {
  if (!sharedDracoLoader) {
    sharedDracoLoader = new DRACOLoader();
    sharedDracoLoader.setDecoderPath('/draco/');
  }
  return sharedDracoLoader;
}

function disposeObjectTree(root: THREE.Object3D, skipMats?: Set<THREE.Material>): void {
  const seenMats = new Set<THREE.Material>();
  const seenTex = new Set<THREE.Texture>();
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.geometry?.dispose();
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        if (!m || seenMats.has(m) || skipMats?.has(m)) continue;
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
  sharedMats: WeaponMaterialPack,
): Promise<WeaponRig> {
  const loader = new GLTFLoader();
  loader.setDRACOLoader(getDracoLoader());
  const gltf = await loader.loadAsync(url);
  const sceneRoot = gltf.scene;

  // Hide loose display bullets/casings, baked VFX meshes, and tabletop display stands/bipods
  sceneRoot.traverse((obj) => {
    const nm = (obj.name || '').toLowerCase();
    if (
      nm.includes('bullet_casing') ||
      nm.startsWith('bullet.') ||
      nm === 'bullet' ||
      nm.includes('display_supports') ||
      nm.includes('display_auto_case_pool') ||
      nm.includes('display_empty_case_prop') ||
      nm.includes('display_muzzle_pulse') ||
      nm.includes('v2_muzzle_flash') ||
      nm.includes('v2_muzzle_smoke') ||
      nm.includes('v2_spent_case')
    ) {
      obj.visible = false;
    }
  });

  // Tune embedded PBR materials & texture sharpness for live-camera AR lighting.
  // Also replace heavy KHR_materials_transmission glass with fast translucent crystal PBR
  // because transmission triggers a second full opaque render pass that turns black over
  // transparent WebGLRenderer({ alpha: true }) AR camera feeds and halves mobile FPS.
  const upgradedCrystalMats = new Map<string, THREE.MeshPhysicalMaterial>();
  let unseenHelperMat: THREE.MeshBasicMaterial | null = null;

  sceneRoot.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = false;
    mesh.receiveShadow = false;

    const isMulti = Array.isArray(mesh.material);
    const mats: THREE.Material[] = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    let hasCrystal = false;

    const nextMats: THREE.Material[] = mats.map((m: THREE.Material) => {
      if (!m) return m;
      const lowerName = (m.name || '').toLowerCase();

      if (lowerName.includes('unseen_occlusion_helper')) {
        if (!unseenHelperMat) {
          unseenHelperMat = new THREE.MeshBasicMaterial({
            transparent: true,
            opacity: 0,
            depthWrite: false,
            colorWrite: false,
          });
        }
        return unseenHelperMat;
      }

      if (lowerName.includes('full_crystal_')) {
        hasCrystal = true;
        let crystal = upgradedCrystalMats.get(lowerName);
        if (!crystal) {
          const isEdge = lowerName.includes('edge_sapphire');
          const isThin = lowerName.includes('thin_clear');
          const isMag = lowerName.includes('magazine');
          crystal = new THREE.MeshPhysicalMaterial({
            name: m.name,
            color: isEdge
              ? new THREE.Color(0x4b9eff)
              : isMag
                ? new THREE.Color(0x7cc8ff)
                : isThin
                  ? new THREE.Color(0xc8ecff)
                  : new THREE.Color(0x98dcff),
            metalness: 0.06,
            roughness: isEdge ? 0.14 : 0.08,
            clearcoat: 1.0,
            clearcoatRoughness: 0.04,
            ior: 1.38,
            reflectivity: 0.9,
            envMapIntensity: 1.75,
            transparent: true,
            opacity: isEdge ? 0.36 : isThin ? 0.16 : isMag ? 0.24 : 0.22,
            depthWrite: false,
            side: THREE.FrontSide,
          });
          upgradedCrystalMats.set(lowerName, crystal);
        }
        return crystal;
      }

      const std = m as THREE.MeshStandardMaterial;
      if (std.isMeshStandardMaterial) {
        if (lowerName.includes('v2_chrome_steel')) {
          std.metalness = 1.0;
          std.roughness = 0.16;
          std.envMapIntensity = 1.6;
        } else if (lowerName.includes('v2_gold_tin')) {
          std.metalness = 1.0;
          std.roughness = 0.2;
          std.envMapIntensity = 1.6;
        } else if (lowerName.includes('v2_polished_brass')) {
          std.metalness = 1.0;
          std.roughness = 0.22;
          std.envMapIntensity = 1.45;
        } else if (lowerName.includes('v2_copper_jacket')) {
          std.metalness = 0.95;
          std.roughness = 0.28;
          std.envMapIntensity = 1.4;
        } else if (lowerName.includes('v2_anodized_orange')) {
          std.metalness = 0.88;
          std.roughness = 0.3;
          std.envMapIntensity = 1.4;
        } else if (lowerName.includes('v2_gunmetal_steel')) {
          std.metalness = 0.92;
          std.roughness = 0.36;
          std.envMapIntensity = 1.35;
        } else if (lowerName === 'lens') {
          std.transparent = true;
          std.opacity = 0.28;
          std.depthWrite = false;
          std.roughness = 0.06;
          std.envMapIntensity = 1.6;
          mesh.renderOrder = 2;
        } else if (lowerName === 'dot_red') {
          std.color.setHex(0xff2a2a);
          std.emissive.setHex(0xff1e1e);
          std.emissiveIntensity = 3.2;
        } else if (lowerName === 'brass') {
          std.metalness = 1.0;
          std.roughness = 0.26;
          std.envMapIntensity = 1.45;
        } else if (lowerName === 'walnut') {
          std.envMapIntensity = 0.9;
        } else if (
          !lowerName.includes('polymer') &&
          !lowerName.includes('rubber') &&
          (lowerName.includes('metal') ||
            lowerName.includes('steel') ||
            lowerName.includes('anodized') ||
            lowerName.includes('graphite'))
        ) {
          std.envMapIntensity = 1.35;
          // Respect authored roughness maps; only cap untextured glTF-default matte metals
          if (!std.roughnessMap) {
            std.roughness = Math.min(std.roughness, 0.54);
          }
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
      return m;
    });

    mesh.material = isMulti ? nextMats : nextMats[0];
    if (hasCrystal) {
      // Draw crystal shell after opaque orange/gold/chrome internal mechanism for clean layering
      mesh.renderOrder = 2;
    }
  });

  // Wrap inside a normalized root Group aligned with weaponStage3d coordinates (-Z forward, +Y up)
  const root = new THREE.Group();
  const modelWrap = new THREE.Group();
  // X50 Prism (rifle.glb) faces +X -> rotate +90° around Y so muzzle points -Z
  // A5 Rifle (carbine.glb) faces -X -> rotate -90° around Y so muzzle points -Z
  // Submachine Gun (smg.glb) & Pump Shotgun (scatter.glb) face +Z -> rotate 180° around Y so muzzle points -Z
  if (weaponId === 'rifle') {
    sceneRoot.rotation.y = Math.PI / 2;
  } else if (weaponId === 'carbine' && findNodeByNames(sceneRoot, ['DISPLAY_Muzzle_Pulse', '02 sealed front cosmetic cap'])) {
    sceneRoot.rotation.y = -Math.PI / 2;
  } else if (weaponId === 'smg' || weaponId === 'scatter') {
    sceneRoot.rotation.y = Math.PI;
  }
  modelWrap.add(sceneRoot);
  root.add(modelWrap);

  // Measure visible weapon body only (exclude hidden loose bullets, VFX & display stands)
  modelWrap.updateMatrixWorld(true);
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
  const zLead =
    weaponId === 'pulse'
      ? -0.05
      : weaponId === 'smg'
        ? -0.11
        : weaponId === 'scatter'
          ? -0.16
          : weaponId === 'rifle'
            ? -0.18
            : -0.14;
  modelWrap.position.set(
    -center.x * scaleFactor,
    -(center.y + size.y * 0.08) * scaleFactor,
    -center.z * scaleFactor + zLead,
  );
  root.updateMatrixWorld(true);

  const rootWorldInv = new THREE.Matrix4().copy(root.matrixWorld).invert();

  // Compute exact muzzle & ejection port anchors from barrel / muzzle brake / slide / port geometry
  const barrelNode = findNodeByNames(sceneRoot, [
    '02 sealed front cosmetic cap',
    'V2_Muzzle_Brake',
    'GL_Barrel',
    'Front tube',
    'Barrel',
    'Muzzle',
  ]);
  const slidePrimary = findNodeByNames(sceneRoot, [
    'Charging_Handle',
    'DISPLAY_Moving_Charcoal_Block',
    'V2_Bolt_Carrier',
    'GL_Slide',
    'Charging handle',
    'Slide',
  ]);
  const pumpNode = weaponId === 'scatter' ? findNodeByNames(sceneRoot, ['Pump']) : null;
  const portNode = findNodeByNames(sceneRoot, [
    'DISPLAY_Empty_Case_Prop',
    'V2_Spent_Case',
    'Port / recessed moving',
    'Port / shallow closed',
    'GL_Slide',
  ]);

  const muzzleAnchor = new THREE.Object3D();
  if (weaponId === 'smg') {
    const tip = new THREE.Vector3(0, 0.18, 0.365);
    sceneRoot.localToWorld(tip);
    root.worldToLocal(tip);
    muzzleAnchor.position.copy(tip);
  } else if (weaponId === 'scatter') {
    const tip = new THREE.Vector3(0, 0.132, 0.528);
    sceneRoot.localToWorld(tip);
    root.worldToLocal(tip);
    muzzleAnchor.position.copy(tip);
  } else if (barrelNode) {
    const bBox = new THREE.Box3().setFromObject(barrelNode);
    const bCenter = new THREE.Vector3();
    bBox.getCenter(bCenter);
    muzzleAnchor.position.set(bCenter.x, bCenter.y, bBox.min.z - 0.014);
    root.worldToLocal(muzzleAnchor.position);
  } else {
    const worldBox = new THREE.Box3().setFromObject(modelWrap);
    const wCenter = new THREE.Vector3();
    worldBox.getCenter(wCenter);
    muzzleAnchor.position.set(wCenter.x, wCenter.y + 0.03, worldBox.min.z - 0.014);
    root.worldToLocal(muzzleAnchor.position);
  }
  root.add(muzzleAnchor);

  const ejectionAnchor = new THREE.Object3D();
  if (weaponId === 'smg') {
    const port = new THREE.Vector3(-0.024, 0.18, 0.04);
    sceneRoot.localToWorld(port);
    root.worldToLocal(port);
    ejectionAnchor.position.copy(port);
  } else if (weaponId === 'scatter') {
    const port = new THREE.Vector3(-0.022, 0.12, 0.01);
    sceneRoot.localToWorld(port);
    root.worldToLocal(port);
    ejectionAnchor.position.copy(port);
  } else if (portNode && (weaponId === 'rifle' || portNode.name.toLowerCase().includes('display_empty_case_prop'))) {
    portNode.updateWorldMatrix(true, false);
    const pWorld = new THREE.Vector3();
    portNode.getWorldPosition(pWorld);
    root.worldToLocal(pWorld);
    ejectionAnchor.position.set(
      pWorld.x + (weaponId === 'rifle' ? 0.034 : 0.022),
      pWorld.y + 0.008,
      pWorld.z,
    );
  } else if (portNode) {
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
    if (weaponId === 'rifle') {
      const boltParts = findNodesMatching(sceneRoot, [
        'v2_bolt_carrier',
        'v2_bolt_head',
        'v2_firing_pin',
        'v2_buffer_plunger',
      ]);
      const grp = new THREE.Group();
      root.add(grp);
      for (const part of boltParts) {
        grp.attach(part);
      }
      slideGroup = grp;
    } else if (weaponId === 'carbine') {
      const a5BoltParts = findNodesMatching(sceneRoot, [
        'display_moving_charcoal_block',
        's02 static rear-top shape lower lip',
        's02 static rear-top shape middle tab',
        's02 static rear-top shape upper step',
        'v5 rear-top static bilateral tab',
      ]);
      const boltParts =
        a5BoltParts.length > 0
          ? a5BoltParts
          : findNodesMatching(sceneRoot, [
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

  const pumpGroup = pumpNode ? (pumpNode as THREE.Group) : null;

  // Build unified detachable magazine group (combines multi-mesh lowers without detaching fixed magwell collar)
  let magGroup: THREE.Group | null = null;
  const directMag = findNodeByNames(sceneRoot, ['GL_Magazine', 'Magazine']);
  if (directMag) {
    magGroup = directMag as THREE.Group;
  } else if (weaponId === 'rifle' || weaponId === 'carbine') {
    const magMatchers =
      weaponId === 'rifle'
        ? [
            'exterior_central_box',
            'v2_mag_body',
            'v2_mag_follower',
            'v2_mag_rounds',
            'v2_mag_spring',
          ]
        : [
            '08 single magazine approved side silhouette',
            'magazine end decorative shoe',
            'lower box / single exterior shell',
            'lower box / edge seam',
            'lower box / restrained base lip',
            'magazine / centered rear backing plate',
          ];
    const magParts = findNodesMatching(sceneRoot, magMatchers);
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

  const defaultPumpPos = pumpGroup ? pumpGroup.position.clone() : undefined;
  const pumpAxisLocal = pumpGroup
    ? computeParentLocalAxis(pumpGroup, rootWorldInv, new THREE.Vector3(0, 0, 1), 1)
    : undefined;

  const defaultMagPos = magGroup ? magGroup.position.clone() : new THREE.Vector3();
  const magAxisLocal = magGroup
    ? computeParentLocalAxis(magGroup, rootWorldInv, new THREE.Vector3(0, 1, 0), 1)
    : undefined;

  // Attach existing tactical gloved hands & forearm sleeves at each weapon's real grip/forend
  const sharedMatSet = new Set<THREE.Material>([
    sharedMats.gloveLeather,
    sharedMats.gloveKnuckle,
    sharedMats.skin,
    sharedMats.sleeveFabric,
  ]);

  let rightWrist: THREE.Vector3;
  let rightShoulder: THREE.Vector3;
  let rightRot: THREE.Euler;
  let leftWrist: THREE.Vector3;
  let leftShoulder: THREE.Vector3;
  let leftRot: THREE.Euler;
  let leftCurl = 0.94;
  let handScale = 0.88;

  if (weaponId === 'pulse') {
    // True Glock 19 frame grip spans y[-0.103..0.020], z[-0.025..0.090], width 0.052m
    rightWrist = new THREE.Vector3(0.018, -0.042, 0.024);
    leftWrist = new THREE.Vector3(-0.022, -0.048, 0.008);
    rightShoulder = new THREE.Vector3(0.28, -0.24, 0.34);
    leftShoulder = new THREE.Vector3(-0.34, -0.26, 0.36);
    rightRot = new THREE.Euler(0.22, 0.14, 0.18);
    leftRot = new THREE.Euler(0.18, -0.35, -0.38);
    leftCurl = 0.84;
    handScale = 0.84;
  } else if (weaponId === 'smg') {
    // True SMG pistol grip: z[-0.080..-0.040], y[-0.071..0.004]; vertical foregrip: z[-0.260..-0.200], y[-0.050..0.004]
    rightWrist = new THREE.Vector3(0.014, -0.036, -0.058);
    rightShoulder = new THREE.Vector3(0.28, -0.24, 0.34);
    rightRot = new THREE.Euler(0.2, 0.12, 0.16);
    leftWrist = new THREE.Vector3(-0.01, -0.024, -0.228);
    leftShoulder = new THREE.Vector3(-0.36, -0.26, 0.42);
    leftRot = new THREE.Euler(0.08, -0.42, -0.92);
    leftCurl = 1.0;
    handScale = 0.84;
  } else if (weaponId === 'carbine') {
    // True A5 grip: y[-0.081..0.019], z[-0.027..0.052]; bottom rail underside: y=0.026, z[-0.451..-0.189]
    rightWrist = new THREE.Vector3(0.012, -0.044, 0.012);
    rightShoulder = new THREE.Vector3(0.28, -0.24, 0.36);
    rightRot = new THREE.Euler(0.22, 0.14, 0.18);
    leftWrist = new THREE.Vector3(-0.012, 0.004, -0.278);
    leftShoulder = new THREE.Vector3(-0.38, -0.27, 0.52);
    leftRot = new THREE.Euler(0.1, -0.38, -0.92);
    leftCurl = 0.94;
    handScale = 0.86;
  } else if (weaponId === 'rifle') {
    // True X50 Prism grip: y[-0.093..-0.023], z[0.039..0.079]; foreend bounds: x[-0.026..0.028], y>=-0.007, z[-0.339..-0.129]
    rightWrist = new THREE.Vector3(0.01, -0.062, 0.056);
    rightShoulder = new THREE.Vector3(0.3, -0.25, 0.38);
    rightRot = new THREE.Euler(0.22, 0.14, 0.18);
    leftWrist = new THREE.Vector3(-0.032, -0.035, -0.238);
    leftShoulder = new THREE.Vector3(-0.4, -0.27, 0.54);
    leftRot = new THREE.Euler(0.1, -0.35, -0.82);
    leftCurl = 0.88;
    handScale = 0.86;
  } else {
    // True Pump Shotgun stock neck: y[-0.029..0.040] @ z=0.06; Pump bounds: x[-0.020..0.020], y>=-0.006, z[-0.385..-0.250]
    rightWrist = new THREE.Vector3(0.014, -0.036, 0.058);
    rightShoulder = new THREE.Vector3(0.28, -0.24, 0.36);
    rightRot = new THREE.Euler(0.22, 0.14, 0.18);
    leftWrist = new THREE.Vector3(-0.026, -0.032, -0.318);
    leftShoulder = new THREE.Vector3(-0.38, -0.26, 0.54);
    leftRot = new THREE.Euler(0.08, -0.36, -0.82);
    leftCurl = 0.92;
    handScale = 0.84;
  }

  const leftHandGroup = createTacticalArmAndHand(
    'left',
    leftWrist,
    leftShoulder,
    leftRot,
    sharedMats,
    leftCurl,
  );
  leftHandGroup.scale.setScalar(handScale);
  root.add(leftHandGroup);

  const rightHandGroup = createTacticalArmAndHand(
    'right',
    rightWrist,
    rightShoulder,
    rightRot,
    sharedMats,
    1.0,
  );
  rightHandGroup.scale.setScalar(handScale);
  root.add(rightHandGroup);

  const defaultLeftHandPos = leftHandGroup.position.clone();

  return {
    id: weaponId,
    root,
    slideGroup,
    boltGroup: null,
    pumpGroup,
    magGroup,
    leftHandGroup,
    rightHandGroup,
    muzzleAnchor,
    ejectionAnchor,
    reloadShell: null,
    defaultMagPos,
    defaultLeftHandPos,
    defaultPumpZ: pumpGroup ? pumpGroup.position.z : 0,
    defaultSlideZ: slideGroup ? slideGroup.position.z : 0,
    defaultBoltZ: 0,
    defaultSlidePos,
    slideAxisLocal,
    defaultPumpPos,
    pumpAxisLocal,
    magAxisLocal,
    rightGripLocal: rightWrist.clone(),
    leftGripLocal: leftWrist.clone(),
    isExternalGlb: true,
    dispose: () => disposeObjectTree(root, sharedMatSet),
  };
}
