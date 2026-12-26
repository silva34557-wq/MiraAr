import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { WeaponId } from '../shared/protocol';
import type { WeaponMaterialPack } from './weaponMaterials';

export interface WeaponRig {
  id: WeaponId;
  root: THREE.Group;
  slideGroup: THREE.Group | null;
  boltGroup: THREE.Group | null;
  pumpGroup: THREE.Group | null;
  magGroup: THREE.Group | null;
  leftHandGroup: THREE.Group;
  rightHandGroup?: THREE.Group;
  muzzleAnchor: THREE.Object3D;
  ejectionAnchor: THREE.Object3D;
  reloadShell: THREE.Mesh | null;
  defaultMagPos: THREE.Vector3;
  defaultLeftHandPos: THREE.Vector3;
  defaultPumpZ: number;
  defaultSlideZ: number;
  defaultBoltZ: number;
  defaultSlidePos?: THREE.Vector3;
  slideAxisLocal?: THREE.Vector3;
  defaultPumpPos?: THREE.Vector3;
  pumpAxisLocal?: THREE.Vector3;
  magAxisLocal?: THREE.Vector3;
  rightGripLocal?: THREE.Vector3;
  leftGripLocal?: THREE.Vector3;
  isExternalGlb?: boolean;
  dispose: () => void;
}

function addRoundedBox(
  parent: THREE.Object3D,
  w: number,
  h: number,
  d: number,
  r: number,
  mat: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
  segs = 3,
): THREE.Mesh {
  const geo = new RoundedBoxGeometry(w, h, d, segs, r);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

/** Cylinder extending along Z axis (forward -Z / backward +Z). */
function addBarrelCyl(
  parent: THREE.Object3D,
  rTop: number,
  rBot: number,
  len: number,
  mat: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
  radialSegs = 20,
): THREE.Mesh {
  const geo = new THREE.CylinderGeometry(rTop, rBot, len, radialSegs);
  geo.rotateX(Math.PI * 0.5);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

/** Builds a detailed machined Picatinny rail along Z with instanced transverse recoil lugs. */
function addPicatinnyRail(
  parent: THREE.Object3D,
  width: number,
  length: number,
  yBottom: number,
  zCenter: number,
  mats: WeaponMaterialPack,
): void {
  const baseH = 0.008;
  addRoundedBox(parent, width, baseH, length, 0.0018, mats.steelAnodizedBlack, 0, yBottom + baseH * 0.5, zCenter, 2);

  const count = Math.max(4, Math.floor(length / 0.022));
  const toothGeo = new RoundedBoxGeometry(width * 1.04, 0.0055, 0.011, 2, 0.0012);
  const teeth = new THREE.InstancedMesh(toothGeo, mats.steelDark, count);
  const dummy = new THREE.Object3D();
  const zStart = zCenter + length * 0.5 - 0.012;
  const step = (length - 0.024) / Math.max(1, count - 1);
  for (let i = 0; i < count; i++) {
    dummy.position.set(0, yBottom + baseH + 0.0022, zStart - i * step);
    dummy.updateMatrix();
    teeth.setMatrixAt(i, dummy.matrix);
  }
  teeth.instanceMatrix.needsUpdate = true;
  teeth.computeBoundingSphere();
  parent.add(teeth);
}

/** Builds a realistic open reflex red-dot optic with beveled hood, coated glass lens, and floating dot. */
function addReflexSight(parent: THREE.Object3D, yBase: number, zCenter: number, mats: WeaponMaterialPack): void {
  const g = new THREE.Group();
  g.position.set(0, yBase, zCenter);
  parent.add(g);

  // Riser mount base
  addRoundedBox(g, 0.036, 0.014, 0.068, 0.002, mats.steelAnodizedBlack, 0, 0.007, 0);
  // Adjustment screw bolt on right side
  const bolt = addBarrelCyl(g, 0.006, 0.006, 0.01, mats.steelBrushed, 0.021, 0.007, 0, 12);
  bolt.rotation.z = Math.PI * 0.5;
  bolt.rotation.x = 0;

  // Protective outer hood arch (left/right/top walls so player aims right through it!)
  addRoundedBox(g, 0.007, 0.044, 0.046, 0.002, mats.steelAnodizedBlack, -0.022, 0.034, -0.004);
  addRoundedBox(g, 0.007, 0.044, 0.046, 0.002, mats.steelAnodizedBlack, 0.022, 0.034, -0.004);
  addRoundedBox(g, 0.052, 0.007, 0.046, 0.002, mats.steelAnodizedBlack, 0, 0.055, -0.004);

  // Thin tilted AR-coated optic lens
  const lensGeo = new THREE.PlaneGeometry(0.038, 0.036);
  const lens = new THREE.Mesh(lensGeo, mats.opticGlass);
  lens.position.set(0, 0.034, -0.004);
  lens.rotation.x = -0.14;
  lens.renderOrder = 2;
  g.add(lens);

  // Glowing floating red holographic dot inside glass
  const dot = new THREE.Mesh(new THREE.CircleGeometry(0.0024, 16), mats.emissiveRedDot);
  dot.position.set(0, 0.034, -0.003);
  dot.renderOrder = 3;
  g.add(dot);
}

/** Builds a sculpted, ergonomic angled pistol grip via ExtrudeGeometry with real bevels. */
function addAngledGrip(
  parent: THREE.Object3D,
  height: number,
  depth: number,
  width: number,
  slantBack: number,
  mat: THREE.Material,
  yTop: number,
  zTop: number,
): void {
  const shape = new THREE.Shape();
  shape.moveTo(-depth * 0.5, 0);
  shape.lineTo(depth * 0.45, 0);
  shape.lineTo(depth * 0.45 + slantBack, -height);
  shape.lineTo(-depth * 0.45 + slantBack * 0.9, -height);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: width,
    bevelEnabled: true,
    bevelThickness: 0.006,
    bevelSize: 0.005,
    bevelSegments: 3,
  });
  geo.center();
  // Rotate so shape's X runs along weapon's Z (forward/back)
  geo.rotateY(-Math.PI * 0.5);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(0, yTop - height * 0.5, zTop + slantBack * 0.4);
  parent.add(mesh);
}

/** Builds a realistic tactical armored gloved hand & ripstop sleeve forearm. */
export function createTacticalArmAndHand(
  side: 'left' | 'right',
  wristPos: THREE.Vector3,
  shoulderOffset: THREE.Vector3,
  handRot: THREE.Euler,
  mats: WeaponMaterialPack,
  fingerCurl = 0.95,
): THREE.Group {
  const armGroup = new THREE.Group();
  armGroup.position.copy(wristPos);

  const hand = new THREE.Group();
  hand.rotation.copy(handRot);
  armGroup.add(hand);

  const sgn = side === 'left' ? -1 : 1;

  // Palm body (rounded leather glove)
  addRoundedBox(hand, 0.068, 0.044, 0.072, 0.015, mats.gloveLeather, 0, -0.002, 0.012, 4);

  // Molded carbon armored knuckle guard across top of back-of-hand
  addRoundedBox(hand, 0.064, 0.016, 0.022, 0.006, mats.gloveKnuckle, 0, 0.019, -0.008, 3);

  // 4 Articulated curled fingers wrapping naturally around the weapon grip/forend
  const fingerLen = [0.036, 0.041, 0.039, 0.031];
  for (let i = 0; i < 4; i++) {
    const fx = -0.024 + i * 0.016;
    const fGroup = new THREE.Group();
    fGroup.position.set(fx, 0.006, -0.022);
    fGroup.rotation.x = -0.45 * fingerCurl;
    hand.add(fGroup);

    // Proximal phalanx
    const seg1 = new THREE.Mesh(new THREE.CapsuleGeometry(0.0068, fingerLen[i] * 0.55, 4, 10), mats.gloveLeather);
    seg1.rotation.x = Math.PI * 0.5;
    seg1.position.set(0, 0, -fingerLen[i] * 0.35);
    fGroup.add(seg1);

    // Distal curled segment
    const seg2 = new THREE.Mesh(new THREE.CapsuleGeometry(0.0062, fingerLen[i] * 0.45, 4, 10), mats.gloveLeather);
    seg2.position.set(0, 0.012 * fingerCurl, -fingerLen[i] * 0.72);
    seg2.rotation.x = Math.PI * (0.5 - 0.36 * fingerCurl);
    fGroup.add(seg2);
  }

  // Braced thumb pointing slightly forward along side of receiver
  const thumb = new THREE.Group();
  thumb.position.set(-sgn * 0.036, 0.008, -0.008);
  thumb.rotation.set(-0.22, sgn * 0.36, sgn * 0.2);
  hand.add(thumb);
  const tMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.0078, 0.036, 4, 10), mats.gloveLeather);
  tMesh.rotation.x = Math.PI * 0.5;
  tMesh.position.set(0, 0, -0.018);
  thumb.add(tMesh);

  // Exposed subtle wrist skin band between glove cuff and tactical sleeve
  addRoundedBox(hand, 0.056, 0.034, 0.022, 0.01, mats.skin, 0, -0.004, 0.055, 3);
  // Velcro wrist strap cuff on glove
  addRoundedBox(hand, 0.064, 0.038, 0.016, 0.008, mats.gloveKnuckle, 0, -0.003, 0.044, 3);

  // Sculpted tapered forearm sleeve curving cleanly off-screen toward shoulder
  const p0 = new THREE.Vector3(0, -0.006, 0.065);
  const p1 = new THREE.Vector3(
    shoulderOffset.x * 0.45,
    shoulderOffset.y * 0.42 - 0.02,
    shoulderOffset.z * 0.48,
  );
  const p2 = shoulderOffset.clone();
  const curve = new THREE.CatmullRomCurve3([p0, p1, p2]);
  const sleeveGeo = new THREE.TubeGeometry(curve, 14, 0.046, 14, false);
  const sleeve = new THREE.Mesh(sleeveGeo, mats.sleeveFabric);
  armGroup.add(sleeve);

  return armGroup;
}

function disposeGroupResources(root: THREE.Group): void {
  const seen = new Set<THREE.BufferGeometry>();
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.InstancedMesh) {
      if (obj.geometry && !seen.has(obj.geometry)) {
        seen.add(obj.geometry);
        obj.geometry.dispose();
      }
    }
  });
}

/**
 * 1) PISTOLA TÁTICA 9MM (`pulse`)
 * Brushed stainless/gunmetal serrated slide, polymer rail frame, tritium night sights.
 */
function buildPistol(mats: WeaponMaterialPack): WeaponRig {
  const root = new THREE.Group();

  // Lower polymer frame + dust cover rail
  addRoundedBox(root, 0.038, 0.028, 0.245, 0.005, mats.polymerMatte, 0, -0.008, -0.065, 3);
  // Accessory rail grooves under front dust cover
  for (let i = 0; i < 3; i++) {
    addRoundedBox(root, 0.04, 0.004, 0.008, 0.001, mats.steelAnodizedBlack, 0, -0.022, -0.145 + i * 0.018, 2);
  }

  // Ergonomic stippled grip angled naturally backward (+Z)
  addAngledGrip(root, 0.145, 0.058, 0.034, 0.042, mats.polymerGrip, -0.014, 0.016);

  // Trigger guard loop + steel curved trigger
  addRoundedBox(root, 0.014, 0.007, 0.072, 0.002, mats.polymerMatte, 0, -0.058, -0.045, 2);
  addRoundedBox(root, 0.014, 0.04, 0.007, 0.002, mats.polymerMatte, 0, -0.038, -0.078, 2);
  const trigger = addRoundedBox(root, 0.006, 0.026, 0.008, 0.002, mats.steelDark, 0, -0.036, -0.038, 2);
  trigger.rotation.x = 0.25;

  // Exposed fluted stainless barrel peeking through slide port and front
  addBarrelCyl(root, 0.0095, 0.0095, 0.22, mats.steelChrome, 0, 0.022, -0.095, 20);
  // Dark bore opening at tip
  const bore = addBarrelCyl(root, 0.0062, 0.0062, 0.005, mats.muzzleBore, 0, 0.022, -0.206, 16);
  bore.visible = true;

  // Reciprocating Machined Slide (`slideGroup`)
  const slideGroup = new THREE.Group();
  root.add(slideGroup);
  addRoundedBox(slideGroup, 0.04, 0.044, 0.255, 0.006, mats.steelBrushed, 0, 0.024, -0.068, 4);
  // Rear slide cocking serrations
  for (let i = 0; i < 6; i++) {
    addRoundedBox(slideGroup, 0.0425, 0.032, 0.0045, 0.001, mats.steelAnodizedBlack, 0, 0.024, 0.038 - i * 0.009, 2);
  }
  // Recessed ejection port on right side
  addRoundedBox(slideGroup, 0.008, 0.018, 0.056, 0.002, mats.muzzleBore, 0.019, 0.032, -0.058, 2);
  addRoundedBox(slideGroup, 0.006, 0.016, 0.052, 0.001, mats.steelChrome, 0.015, 0.032, -0.058, 2);

  // Rear tritium two-dot sight + front fiber-optic orange sight
  addRoundedBox(slideGroup, 0.026, 0.012, 0.014, 0.002, mats.steelAnodizedBlack, 0, 0.05, 0.038, 2);
  const rearL = new THREE.Mesh(new THREE.CircleGeometry(0.0028, 12), mats.emissiveGreen);
  rearL.position.set(-0.0075, 0.051, 0.046);
  slideGroup.add(rearL);
  const rearR = new THREE.Mesh(new THREE.CircleGeometry(0.0028, 12), mats.emissiveGreen);
  rearR.position.set(0.0075, 0.051, 0.046);
  slideGroup.add(rearR);
  addRoundedBox(slideGroup, 0.006, 0.011, 0.016, 0.001, mats.steelAnodizedBlack, 0, 0.05, -0.184, 2);
  const frontDot = new THREE.Mesh(new THREE.CircleGeometry(0.0026, 12), mats.emissiveOrange);
  frontDot.position.set(0, 0.051, -0.175);
  slideGroup.add(frontDot);

  // Detachable Magazine (`magGroup`)
  const magGroup = new THREE.Group();
  const defaultMagPos = new THREE.Vector3(0, -0.145, 0.048);
  magGroup.position.copy(defaultMagPos);
  magGroup.rotation.x = 0.28;
  root.add(magGroup);
  addRoundedBox(magGroup, 0.028, 0.09, 0.044, 0.003, mats.steelDark, 0, 0.02, 0, 2);
  addRoundedBox(magGroup, 0.035, 0.014, 0.052, 0.003, mats.polymerMatte, 0, -0.025, 0, 2);

  // Two-hand tactical Weaver / thumbs-forward grip
  const defaultLeftHandPos = new THREE.Vector3(-0.038, -0.072, 0.025);
  const leftHandGroup = createTacticalArmAndHand(
    'left',
    defaultLeftHandPos,
    new THREE.Vector3(-0.34, -0.26, 0.34),
    new THREE.Euler(0.18, -0.35, -0.38),
    mats,
    0.82,
  );
  root.add(leftHandGroup);

  const rightHandGroup = createTacticalArmAndHand(
    'right',
    new THREE.Vector3(0.026, -0.078, 0.045),
    new THREE.Vector3(0.28, -0.24, 0.32),
    new THREE.Euler(0.22, 0.14, 0.18),
    mats,
    1.0,
  );
  root.add(rightHandGroup);

  const muzzleAnchor = new THREE.Object3D();
  muzzleAnchor.position.set(0, 0.022, -0.215);
  root.add(muzzleAnchor);

  const ejectionAnchor = new THREE.Object3D();
  ejectionAnchor.position.set(0.028, 0.036, -0.058);
  root.add(ejectionAnchor);

  return {
    id: 'pulse',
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
    defaultSlideZ: 0,
    defaultBoltZ: 0,
    dispose: () => disposeGroupResources(root),
  };
}

/**
 * 2) SUBMETRALHADORA .45 (`smg`)
 * Suppressed tactical SMG with Picatinny rail, holographic sight, vertical foregrip, long mag.
 */
function buildSmg(mats: WeaponMaterialPack): WeaponRig {
  const root = new THREE.Group();

  // Compact receiver
  addRoundedBox(root, 0.054, 0.068, 0.285, 0.006, mats.steelDark, 0, 0.01, -0.08, 3);
  addRoundedBox(root, 0.056, 0.028, 0.26, 0.004, mats.steelAnodizedBlack, 0, -0.032, -0.06, 2);
  addRoundedBox(root, 0.008, 0.022, 0.06, 0.002, mats.muzzleBore, 0.026, 0.018, -0.085, 2);

  // Full top Picatinny rail + holographic sight
  addPicatinnyRail(root, 0.028, 0.25, 0.044, -0.08, mats);
  addReflexSight(root, 0.056, -0.035, mats);

  // Perforated matte suppressor barrel (LatheGeometry profile)
  const pts = [
    new THREE.Vector2(0.008, 0),
    new THREE.Vector2(0.021, 0),
    new THREE.Vector2(0.021, 0.16),
    new THREE.Vector2(0.018, 0.175),
    new THREE.Vector2(0.018, 0.22),
    new THREE.Vector2(0.009, 0.22),
  ];
  const suppGeo = new THREE.LatheGeometry(pts, 24);
  suppGeo.rotateX(-Math.PI * 0.5);
  const supp = new THREE.Mesh(suppGeo, mats.steelAnodizedBlack);
  supp.position.set(0, 0.012, -0.22);
  root.add(supp);
  // Subtle metallic suppressor heat rings
  for (let i = 0; i < 4; i++) {
    addBarrelCyl(root, 0.022, 0.022, 0.008, mats.steelBrushed, 0, 0.012, -0.26 - i * 0.032, 20);
  }
  addBarrelCyl(root, 0.0085, 0.0085, 0.005, mats.muzzleBore, 0, 0.012, -0.442, 16);

  // Vertical foregrip under front rail
  addBarrelCyl(root, 0.013, 0.014, 0.085, mats.polymerGrip, 0, -0.082, -0.17, 16).rotation.x = 0;
  // Angled pistol grip
  addAngledGrip(root, 0.135, 0.052, 0.034, 0.036, mats.polymerGrip, -0.035, 0.022);

  // Folding stock strut extending backward
  addRoundedBox(root, 0.026, 0.024, 0.14, 0.004, mats.steelDark, 0, 0.018, 0.12, 2);

  // Charging handle knob (`boltGroup`)
  const boltGroup = new THREE.Group();
  root.add(boltGroup);
  addRoundedBox(boltGroup, 0.032, 0.014, 0.018, 0.003, mats.steelChrome, -0.038, 0.026, -0.145, 2);

  // Long straight .45 stick magazine (`magGroup`)
  const magGroup = new THREE.Group();
  const defaultMagPos = new THREE.Vector3(0, -0.135, -0.115);
  magGroup.position.copy(defaultMagPos);
  magGroup.rotation.x = 0.08;
  root.add(magGroup);
  addRoundedBox(magGroup, 0.028, 0.185, 0.038, 0.003, mats.steelDark, 0, 0.01, 0, 2);
  addRoundedBox(magGroup, 0.034, 0.014, 0.044, 0.003, mats.polymerMatte, 0, -0.082, 0, 2);

  const defaultLeftHandPos = new THREE.Vector3(-0.024, -0.082, -0.16);
  const leftHandGroup = createTacticalArmAndHand(
    'left',
    defaultLeftHandPos,
    new THREE.Vector3(-0.36, -0.24, 0.42),
    new THREE.Euler(0.08, -0.45, -1.0),
    mats,
    1.05,
  );
  root.add(leftHandGroup);

  const rightHandGroup = createTacticalArmAndHand(
    'right',
    new THREE.Vector3(0.028, -0.082, 0.038),
    new THREE.Vector3(0.28, -0.24, 0.34),
    new THREE.Euler(0.2, 0.12, 0.16),
    mats,
    1.0,
  );
  root.add(rightHandGroup);

  const muzzleAnchor = new THREE.Object3D();
  muzzleAnchor.position.set(0, 0.012, -0.45);
  root.add(muzzleAnchor);

  const ejectionAnchor = new THREE.Object3D();
  ejectionAnchor.position.set(0.032, 0.022, -0.085);
  root.add(ejectionAnchor);

  return {
    id: 'smg',
    root,
    slideGroup: null,
    boltGroup,
    pumpGroup: null,
    magGroup,
    leftHandGroup,
    muzzleAnchor,
    ejectionAnchor,
    reloadShell: null,
    defaultMagPos,
    defaultLeftHandPos,
    defaultPumpZ: 0,
    defaultSlideZ: 0,
    defaultBoltZ: 0,
    dispose: () => disposeGroupResources(root),
  };
}

/**
 * 3) FUZIL DE ASSALTO 5.56 (`carbine`)
 * Forged receiver, ventilated M-LOK handguard, curved 30-rd mag, reflex red dot, muzzle brake.
 */
function buildCarbine(mats: WeaponMaterialPack): WeaponRig {
  const root = new THREE.Group();

  // Forged Upper & Lower Receiver
  addRoundedBox(root, 0.056, 0.058, 0.25, 0.006, mats.steelBrushed, 0, 0.015, -0.02, 3);
  addRoundedBox(root, 0.052, 0.04, 0.22, 0.005, mats.steelAnodizedBlack, 0, -0.028, -0.02, 3);
  // Brass deflector bump + ejection port dust cover
  addRoundedBox(root, 0.014, 0.022, 0.026, 0.003, mats.steelDark, 0.03, 0.018, 0.01, 2);
  addRoundedBox(root, 0.008, 0.022, 0.068, 0.002, mats.muzzleBore, 0.026, 0.018, -0.055, 2);

  // Ventilated M-LOK Handguard extending forward
  addRoundedBox(root, 0.048, 0.054, 0.30, 0.007, mats.steelAnodizedBlack, 0, 0.012, -0.295, 3);
  for (let i = 0; i < 4; i++) {
    addRoundedBox(root, 0.052, 0.014, 0.038, 0.002, mats.muzzleBore, 0, 0.012, -0.2 - i * 0.062, 2);
  }

  // Full top Picatinny rail + open reflex red dot
  addPicatinnyRail(root, 0.028, 0.50, 0.042, -0.17, mats);
  addReflexSight(root, 0.055, -0.025, mats);

  // Fluted chrome inner barrel + aggressive slotted muzzle brake
  addBarrelCyl(root, 0.011, 0.011, 0.28, mats.steelChrome, 0, 0.016, -0.44, 20);
  addBarrelCyl(root, 0.016, 0.014, 0.064, mats.steelBrushed, 0, 0.016, -0.585, 20);
  addRoundedBox(root, 0.034, 0.016, 0.014, 0.002, mats.muzzleBore, 0, 0.016, -0.59, 2);
  addBarrelCyl(root, 0.0072, 0.0072, 0.005, mats.muzzleBore, 0, 0.016, -0.619, 14);

  // Stock buffer tube
  addBarrelCyl(root, 0.02, 0.02, 0.16, mats.steelDark, 0, 0.012, 0.165, 16);
  // Pistol grip
  addAngledGrip(root, 0.135, 0.054, 0.034, 0.038, mats.polymerGrip, -0.036, 0.048);

  // Reciprocating Charging Handle (`boltGroup`)
  const boltGroup = new THREE.Group();
  root.add(boltGroup);
  addRoundedBox(boltGroup, 0.058, 0.012, 0.022, 0.002, mats.steelBrushed, 0, 0.044, 0.105, 2);

  // Curved 30-Round Polymer Magazine (`magGroup`)
  const magGroup = new THREE.Group();
  const defaultMagPos = new THREE.Vector3(0, -0.115, -0.095);
  magGroup.position.copy(defaultMagPos);
  root.add(magGroup);
  const magShape = new THREE.Shape();
  magShape.moveTo(-0.026, 0.065);
  magShape.lineTo(0.026, 0.065);
  magShape.quadraticCurveTo(0.018, -0.04, -0.004, -0.11);
  magShape.lineTo(-0.058, -0.095);
  magShape.quadraticCurveTo(-0.036, -0.02, -0.026, 0.065);
  const magGeo = new THREE.ExtrudeGeometry(magShape, {
    depth: 0.026,
    bevelEnabled: true,
    bevelThickness: 0.003,
    bevelSize: 0.002,
    bevelSegments: 2,
  });
  magGeo.center();
  magGeo.rotateY(-Math.PI * 0.5);
  const magMesh = new THREE.Mesh(magGeo, mats.polymerMatte);
  magGroup.add(magMesh);

  // C-clamp forward support hand + right firing hand
  const defaultLeftHandPos = new THREE.Vector3(-0.024, -0.022, -0.32);
  const leftHandGroup = createTacticalArmAndHand(
    'left',
    defaultLeftHandPos,
    new THREE.Vector3(-0.38, -0.26, 0.52),
    new THREE.Euler(0.12, -0.38, -0.95),
    mats,
    0.92,
  );
  root.add(leftHandGroup);

  const rightHandGroup = createTacticalArmAndHand(
    'right',
    new THREE.Vector3(0.028, -0.088, 0.062),
    new THREE.Vector3(0.28, -0.25, 0.34),
    new THREE.Euler(0.22, 0.14, 0.18),
    mats,
    1.0,
  );
  root.add(rightHandGroup);

  const muzzleAnchor = new THREE.Object3D();
  muzzleAnchor.position.set(0, 0.016, -0.625);
  root.add(muzzleAnchor);

  const ejectionAnchor = new THREE.Object3D();
  ejectionAnchor.position.set(0.032, 0.022, -0.055);
  root.add(ejectionAnchor);

  return {
    id: 'carbine',
    root,
    slideGroup: null,
    boltGroup,
    pumpGroup: null,
    magGroup,
    leftHandGroup,
    muzzleAnchor,
    ejectionAnchor,
    reloadShell: null,
    defaultMagPos,
    defaultLeftHandPos,
    defaultPumpZ: 0,
    defaultSlideZ: 0,
    defaultBoltZ: 0,
    dispose: () => disposeGroupResources(root),
  };
}

/**
 * 4) RIFLE SNIPER .338 BOLT-ACTION (`rifle`)
 * OD Green precision chassis, heavy fluted barrel, huge elevated optic scope, animated bolt handle.
 */
function buildSniper(mats: WeaponMaterialPack): WeaponRig {
  const root = new THREE.Group();

  // Olive Drab precision tactical chassis
  addRoundedBox(root, 0.058, 0.064, 0.52, 0.008, mats.oliveChassis, 0, -0.012, -0.14, 3);
  addRoundedBox(root, 0.048, 0.044, 0.24, 0.006, mats.oliveChassis, 0, -0.006, 0.16, 3);
  // Steel receiver action housing
  addRoundedBox(root, 0.054, 0.056, 0.22, 0.009, mats.steelDark, 0, 0.026, -0.01, 3);
  addRoundedBox(root, 0.008, 0.022, 0.088, 0.002, mats.muzzleBore, 0.025, 0.028, -0.02, 2);

  // Heavy free-floating fluted barrel + huge multi-baffle .338 muzzle brake
  addBarrelCyl(root, 0.013, 0.016, 0.62, mats.steelBrushed, 0, 0.026, -0.42, 24);
  addRoundedBox(root, 0.036, 0.03, 0.082, 0.004, mats.steelAnodizedBlack, 0, 0.026, -0.74, 3);
  addRoundedBox(root, 0.038, 0.012, 0.016, 0.002, mats.muzzleBore, 0, 0.026, -0.73, 2);
  addRoundedBox(root, 0.038, 0.012, 0.016, 0.002, mats.muzzleBore, 0, 0.026, -0.758, 2);
  addBarrelCyl(root, 0.008, 0.008, 0.005, mats.muzzleBore, 0, 0.026, -0.783, 14);

  // Elevated large-objective telescopic optic scope (LatheGeometry silhouette!)
  const scopePts = [
    new THREE.Vector2(0.026, 0),
    new THREE.Vector2(0.026, 0.085),
    new THREE.Vector2(0.019, 0.11),
    new THREE.Vector2(0.019, 0.24),
    new THREE.Vector2(0.034, 0.30),
    new THREE.Vector2(0.034, 0.35),
    new THREE.Vector2(0.03, 0.35),
  ];
  const scopeGeo = new THREE.LatheGeometry(scopePts, 28);
  scopeGeo.rotateX(-Math.PI * 0.5);
  const scope = new THREE.Mesh(scopeGeo, mats.steelAnodizedBlack);
  scope.position.set(0, 0.098, 0.09);
  root.add(scope);

  // Scope rings + windage/elevation turret knobs
  addBarrelCyl(root, 0.024, 0.024, 0.022, mats.steelBrushed, 0, 0.098, 0.02, 20);
  addBarrelCyl(root, 0.024, 0.024, 0.022, mats.steelBrushed, 0, 0.098, -0.14, 20);
  addRoundedBox(root, 0.02, 0.044, 0.02, 0.003, mats.steelAnodizedBlack, 0, 0.068, 0.02, 2);
  addRoundedBox(root, 0.02, 0.044, 0.02, 0.003, mats.steelAnodizedBlack, 0, 0.068, -0.14, 2);
  const elevTurret = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.026, 16), mats.steelDark);
  elevTurret.position.set(0, 0.125, -0.06);
  root.add(elevTurret);
  const windTurret = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.024, 16), mats.steelDark);
  windTurret.rotation.z = Math.PI * 0.5;
  windTurret.position.set(0.028, 0.098, -0.06);
  root.add(windTurret);

  // Blue-coated ocular glass lens facing player
  const ocular = new THREE.Mesh(new THREE.CircleGeometry(0.024, 24), mats.opticGlass);
  ocular.position.set(0, 0.098, 0.091);
  ocular.renderOrder = 2;
  root.add(ocular);

  // Articulated Chrome Bolt Handle (`boltGroup`) on right side
  const boltGroup = new THREE.Group();
  boltGroup.position.set(0, 0.028, 0.02);
  root.add(boltGroup);
  addBarrelCyl(boltGroup, 0.012, 0.012, 0.095, mats.steelChrome, 0, 0, -0.03, 16);
  const handleArm = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.048, 12), mats.steelChrome);
  handleArm.rotation.z = Math.PI * 0.36;
  handleArm.position.set(0.026, -0.008, 0.012);
  boltGroup.add(handleArm);
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.013, 16, 16), mats.steelAnodizedBlack);
  knob.position.set(0.048, -0.018, 0.012);
  boltGroup.add(knob);

  // Grip
  addAngledGrip(root, 0.135, 0.056, 0.036, 0.03, mats.polymerGrip, -0.04, 0.058);

  // Detachable Box Mag
  const magGroup = new THREE.Group();
  const defaultMagPos = new THREE.Vector3(0, -0.088, -0.105);
  magGroup.position.copy(defaultMagPos);
  root.add(magGroup);
  addRoundedBox(magGroup, 0.034, 0.088, 0.072, 0.004, mats.steelDark, 0, 0, 0, 2);
  addRoundedBox(magGroup, 0.038, 0.012, 0.078, 0.003, mats.polymerMatte, 0, -0.044, 0, 2);

  const defaultLeftHandPos = new THREE.Vector3(-0.028, -0.048, -0.34);
  const leftHandGroup = createTacticalArmAndHand(
    'left',
    defaultLeftHandPos,
    new THREE.Vector3(-0.4, -0.26, 0.56),
    new THREE.Euler(0.1, -0.35, -0.78),
    mats,
    0.85,
  );
  root.add(leftHandGroup);

  const rightHandGroup = createTacticalArmAndHand(
    'right',
    new THREE.Vector3(0.03, -0.088, 0.068),
    new THREE.Vector3(0.3, -0.25, 0.34),
    new THREE.Euler(0.22, 0.14, 0.16),
    mats,
    1.0,
  );
  root.add(rightHandGroup);

  const muzzleAnchor = new THREE.Object3D();
  muzzleAnchor.position.set(0, 0.026, -0.79);
  root.add(muzzleAnchor);

  const ejectionAnchor = new THREE.Object3D();
  ejectionAnchor.position.set(0.034, 0.032, -0.02);
  root.add(ejectionAnchor);

  return {
    id: 'rifle',
    root,
    slideGroup: null,
    boltGroup,
    pumpGroup: null,
    magGroup,
    leftHandGroup,
    muzzleAnchor,
    ejectionAnchor,
    reloadShell: null,
    defaultMagPos,
    defaultLeftHandPos,
    defaultPumpZ: 0,
    defaultSlideZ: 0,
    defaultBoltZ: 0.02,
    dispose: () => disposeGroupResources(root),
  };
}

/**
 * 5) ESCOPETA PUMP 12G (`scatter`)
 * Thick steel barrel + tube mag, sliding walnut wood pump forend, red 12G shell loader.
 */
function buildShotgun(mats: WeaponMaterialPack): WeaponRig {
  const root = new THREE.Group();

  // Heavy parkerized steel receiver
  addRoundedBox(root, 0.056, 0.072, 0.24, 0.008, mats.steelDark, 0, 0.012, -0.02, 4);
  // Side ejection port with visible chrome bolt face
  addRoundedBox(root, 0.009, 0.028, 0.074, 0.002, mats.muzzleBore, 0.026, 0.02, -0.02, 2);
  addRoundedBox(root, 0.006, 0.024, 0.068, 0.001, mats.steelChrome, 0.022, 0.02, -0.02, 2);

  // Thick 12-Gauge main upper barrel + ventilated rib + brass/orange bead sight
  addBarrelCyl(root, 0.0185, 0.0205, 0.54, mats.steelBrushed, 0, 0.032, -0.40, 24);
  addRoundedBox(root, 0.014, 0.007, 0.50, 0.0015, mats.steelAnodizedBlack, 0, 0.052, -0.39, 2);
  const bead = new THREE.Mesh(new THREE.SphereGeometry(0.0055, 14, 14), mats.emissiveOrange);
  bead.position.set(0, 0.058, -0.635);
  root.add(bead);
  addBarrelCyl(root, 0.014, 0.014, 0.006, mats.muzzleBore, 0, 0.032, -0.672, 20);

  // Full-length lower tubular magazine + knurled cap
  addBarrelCyl(root, 0.0165, 0.0165, 0.48, mats.steelAnodizedBlack, 0, -0.008, -0.37, 20);
  addBarrelCyl(root, 0.0195, 0.0195, 0.026, mats.steelBrushed, 0, -0.008, -0.615, 20);
  // Barrel clamp joining tube mag & barrel
  addRoundedBox(root, 0.044, 0.066, 0.022, 0.005, mats.steelDark, 0, 0.012, -0.585, 2);

  // Oiled walnut wood stock neck extending rearward
  addRoundedBox(root, 0.046, 0.058, 0.14, 0.012, mats.walnutWood, 0, -0.012, 0.15, 3);
  // Angled polymer/walnut pistol grip
  addAngledGrip(root, 0.135, 0.056, 0.036, 0.04, mats.walnutWood, -0.032, 0.072);

  // Sliding Ribbed Walnut Pump Forend (`pumpGroup`) + attached left support hand!
  const pumpGroup = new THREE.Group();
  const defaultPumpZ = -0.32;
  pumpGroup.position.set(0, -0.012, defaultPumpZ);
  root.add(pumpGroup);
  addRoundedBox(pumpGroup, 0.062, 0.054, 0.165, 0.016, mats.walnutWood, 0, 0, 0, 4);
  for (let i = 0; i < 6; i++) {
    addRoundedBox(pumpGroup, 0.065, 0.046, 0.006, 0.002, mats.steelAnodizedBlack, 0, -0.004, 0.055 - i * 0.022, 2);
  }

  const defaultLeftHandPos = new THREE.Vector3(-0.022, -0.036, 0.01);
  const leftHandGroup = createTacticalArmAndHand(
    'left',
    defaultLeftHandPos,
    new THREE.Vector3(-0.38, -0.26, 0.56),
    new THREE.Euler(0.08, -0.36, -0.82),
    mats,
    0.92,
  );
  pumpGroup.add(leftHandGroup);

  // Right firing hand on pistol grip
  const rightHandGroup = createTacticalArmAndHand(
    'right',
    new THREE.Vector3(0.028, -0.088, 0.082),
    new THREE.Vector3(0.28, -0.24, 0.34),
    new THREE.Euler(0.22, 0.14, 0.18),
    mats,
    1.0,
  );
  root.add(rightHandGroup);

  // Red 12-Gauge shell that flashes into bottom loading port during reload!
  const reloadShell = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.068, 16), mats.shellRed);
  reloadShell.rotation.x = Math.PI * 0.5;
  const brassHead = new THREE.Mesh(new THREE.CylinderGeometry(0.0116, 0.0116, 0.016, 16), mats.brass);
  brassHead.position.y = 0.028;
  reloadShell.add(brassHead);
  reloadShell.position.set(0, -0.085, -0.04);
  reloadShell.visible = false;
  root.add(reloadShell);

  const muzzleAnchor = new THREE.Object3D();
  muzzleAnchor.position.set(0, 0.032, -0.68);
  root.add(muzzleAnchor);

  const ejectionAnchor = new THREE.Object3D();
  ejectionAnchor.position.set(0.036, 0.024, -0.02);
  root.add(ejectionAnchor);

  return {
    id: 'scatter',
    root,
    slideGroup: null,
    boltGroup: null,
    pumpGroup,
    magGroup: null,
    leftHandGroup,
    muzzleAnchor,
    ejectionAnchor,
    reloadShell,
    defaultMagPos: new THREE.Vector3(),
    defaultLeftHandPos,
    defaultPumpZ,
    defaultSlideZ: 0,
    defaultBoltZ: 0,
    dispose: () => disposeGroupResources(root),
  };
}

export function buildAllWeapons(mats: WeaponMaterialPack): Record<WeaponId, WeaponRig> {
  return {
    pulse: buildPistol(mats),
    smg: buildSmg(mats),
    carbine: buildCarbine(mats),
    rifle: buildSniper(mats),
    scatter: buildShotgun(mats),
  };
}
