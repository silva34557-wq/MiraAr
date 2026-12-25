import * as THREE from 'three';

export interface WeaponMaterialPack {
  steelBrushed: THREE.MeshPhysicalMaterial;
  steelDark: THREE.MeshStandardMaterial;
  steelChrome: THREE.MeshPhysicalMaterial;
  steelAnodizedBlack: THREE.MeshStandardMaterial;
  polymerMatte: THREE.MeshStandardMaterial;
  polymerGrip: THREE.MeshStandardMaterial;
  oliveChassis: THREE.MeshStandardMaterial;
  walnutWood: THREE.MeshPhysicalMaterial;
  brass: THREE.MeshStandardMaterial;
  shellRed: THREE.MeshStandardMaterial;
  copper: THREE.MeshStandardMaterial;
  opticGlass: THREE.MeshPhysicalMaterial;
  emissiveOrange: THREE.MeshBasicMaterial;
  emissiveGreen: THREE.MeshBasicMaterial;
  emissiveRedDot: THREE.MeshBasicMaterial;
  gloveLeather: THREE.MeshStandardMaterial;
  gloveKnuckle: THREE.MeshStandardMaterial;
  sleeveFabric: THREE.MeshStandardMaterial;
  skin: THREE.MeshStandardMaterial;
  muzzleBore: THREE.MeshBasicMaterial;
  dispose: () => void;
}

function makeCanvas(size = 256): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function configureTex(
  canvas: HTMLCanvasElement,
  isColor: boolean,
  maxAnisotropy: number,
  repeatX = 1,
  repeatY = 1,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

function seededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Brushed directional metal streaks + micro machining wear (for slides, receivers, barrels). */
function createBrushedMetalMaps(maxAniso: number, baseTone: number, streakStrength: number, seed: number) {
  const size = 256;
  const [cCol, ctxCol] = makeCanvas(size);
  const [cBump, ctxBump] = makeCanvas(size);
  const rand = seededRandom(seed);

  ctxCol.fillStyle = `rgb(${baseTone}, ${baseTone + 3}, ${baseTone + 7})`;
  ctxCol.fillRect(0, 0, size, size);
  ctxBump.fillStyle = 'rgb(128,128,128)';
  ctxBump.fillRect(0, 0, size, size);

  for (let i = 0; i < 650; i++) {
    const y = rand() * size;
    const x = rand() * size;
    const len = 30 + rand() * 140;
    const delta = (rand() - 0.5) * streakStrength;
    const lumC = Math.max(12, Math.min(240, Math.round(baseTone + delta)));
    ctxCol.strokeStyle = `rgba(${lumC}, ${lumC + 2}, ${lumC + 5}, 0.22)`;
    ctxCol.lineWidth = rand() < 0.2 ? 1.5 : 0.8;
    ctxCol.beginPath();
    ctxCol.moveTo(x, y);
    ctxCol.lineTo(x + len, y);
    ctxCol.stroke();

    const lumB = Math.max(20, Math.min(240, Math.round(128 + delta * 1.8)));
    ctxBump.strokeStyle = `rgba(${lumB},${lumB},${lumB},0.35)`;
    ctxBump.beginPath();
    ctxBump.moveTo(x, y);
    ctxBump.lineTo(x + len, y);
    ctxBump.stroke();
  }

  // Subtle oiled smudge variation
  for (let i = 0; i < 18; i++) {
    const gx = rand() * size;
    const gy = rand() * size;
    const gr = 20 + rand() * 55;
    const g = ctxCol.createRadialGradient(gx, gy, 2, gx, gy, gr);
    const v = rand() > 0.5 ? baseTone + 18 : Math.max(8, baseTone - 16);
    g.addColorStop(0, `rgba(${v},${v + 2},${v + 6},0.12)`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctxCol.fillStyle = g;
    ctxCol.fillRect(0, 0, size, size);
  }

  return {
    map: configureTex(cCol, true, maxAniso, 2, 2),
    bumpMap: configureTex(cBump, false, maxAniso, 2, 2),
  };
}

/** Tactile diamond stippling texture for realistic polymer grips and leather gloves. */
function createStippleBump(maxAniso: number, density: number, contrast: number, seed: number) {
  const size = 256;
  const [c, ctx] = makeCanvas(size);
  const rand = seededRandom(seed);
  ctx.fillStyle = 'rgb(96,96,96)';
  ctx.fillRect(0, 0, size, size);

  const step = size / density;
  for (let y = 0; y < density; y++) {
    for (let x = 0; x < density; x++) {
      const px = (x + (y % 2) * 0.5) * step;
      const py = y * step;
      const shade = Math.round(145 + (rand() - 0.5) * contrast);
      const r = step * 0.36;
      const g = ctx.createRadialGradient(px, py, 0.5, px, py, r);
      g.addColorStop(0, `rgb(${shade},${shade},${shade})`);
      g.addColorStop(1, 'rgb(70,70,70)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  return configureTex(c, false, maxAniso, 2, 2);
}

/** Bead-blasted matte grain for parkerized steel, OD chassis, and polymer frames. */
function createGrainBump(maxAniso: number, amount = 48, seed = 77) {
  const size = 256;
  const [c, ctx] = makeCanvas(size);
  const img = ctx.createImageData(size, size);
  const rand = seededRandom(seed);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = Math.max(0, Math.min(255, Math.round(128 + (rand() - 0.5) * amount * 2)));
    img.data[i] = v;
    img.data[i + 1] = v;
    img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return configureTex(c, false, maxAniso, 3, 3);
}

/** Rich oiled American walnut wood grain for shotgun pump forend. */
function createWalnutMaps(maxAniso: number) {
  const size = 256;
  const [cCol, ctxCol] = makeCanvas(size);
  const [cBump, ctxBump] = makeCanvas(size);
  const rand = seededRandom(42);

  ctxCol.fillStyle = '#4A2C1A';
  ctxCol.fillRect(0, 0, size, size);
  ctxBump.fillStyle = 'rgb(128,128,128)';
  ctxBump.fillRect(0, 0, size, size);

  for (let x = 0; x < size; x++) {
    const wave = Math.sin(x * 0.14) * 14 + Math.cos(x * 0.05) * 20;
    const tone = (Math.sin((x + wave) * 0.42) + 1) * 0.5;
    const r = Math.round(52 + tone * 46);
    const g = Math.round(28 + tone * 27);
    const b = Math.round(15 + tone * 14);
    ctxCol.fillStyle = `rgb(${r},${g},${b})`;
    ctxCol.fillRect(x, 0, 1, size);

    const bv = Math.round(100 + tone * 58);
    ctxBump.fillStyle = `rgb(${bv},${bv},${bv})`;
    ctxBump.fillRect(x, 0, 1, size);
  }

  // Fine dark wood pores
  for (let i = 0; i < 420; i++) {
    const px = rand() * size;
    const py = rand() * size;
    const h = 6 + rand() * 24;
    ctxCol.fillStyle = 'rgba(20, 10, 5, 0.35)';
    ctxCol.fillRect(px, py, 1.2, h);
    ctxBump.fillStyle = 'rgba(40, 40, 40, 0.45)';
    ctxBump.fillRect(px, py, 1.2, h);
  }

  return {
    map: configureTex(cCol, true, maxAniso, 1, 2),
    bumpMap: configureTex(cBump, false, maxAniso, 1, 2),
  };
}

/** Ripstop tactical uniform weave for realistic matte cloth sleeves. */
function createRipstopMaps(maxAniso: number) {
  const size = 256;
  const [cCol, ctxCol] = makeCanvas(size);
  const [cBump, ctxBump] = makeCanvas(size);
  const rand = seededRandom(99);

  ctxCol.fillStyle = '#242B33';
  ctxCol.fillRect(0, 0, size, size);
  ctxBump.fillStyle = 'rgb(120,120,120)';
  ctxBump.fillRect(0, 0, size, size);

  for (let y = 0; y < size; y += 4) {
    ctxCol.fillStyle = y % 20 === 0 ? 'rgba(52, 62, 72, 0.48)' : 'rgba(18, 22, 26, 0.22)';
    ctxCol.fillRect(0, y, size, y % 20 === 0 ? 2 : 1);
    ctxBump.fillStyle = y % 20 === 0 ? 'rgb(190,190,190)' : 'rgb(100,100,100)';
    ctxBump.fillRect(0, y, size, y % 20 === 0 ? 2 : 1);
  }
  for (let x = 0; x < size; x += 4) {
    ctxCol.fillStyle = x % 20 === 0 ? 'rgba(52, 62, 72, 0.45)' : 'rgba(18, 22, 26, 0.2)';
    ctxCol.fillRect(x, 0, x % 20 === 0 ? 2 : 1, size);
    ctxBump.fillStyle = x % 20 === 0 ? 'rgb(185,185,185)' : 'rgb(100,100,100)';
    ctxBump.fillRect(x, 0, x % 20 === 0 ? 2 : 1, size);
  }

  for (let i = 0; i < 600; i++) {
    const px = rand() * size;
    const py = rand() * size;
    ctxCol.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.06)';
    ctxCol.fillRect(px, py, 2, 2);
  }

  return {
    map: configureTex(cCol, true, maxAniso, 3, 3),
    bumpMap: configureTex(cBump, false, maxAniso, 3, 3),
  };
}

export function createWeaponMaterialPack(maxAnisotropy: number): WeaponMaterialPack {
  const aniso = Math.max(1, Math.min(8, maxAnisotropy || 1));
  const textures: THREE.Texture[] = [];
  const materials: THREE.Material[] = [];

  const brushedGunmetal = createBrushedMetalMaps(aniso, 82, 42, 11);
  const brushedChrome = createBrushedMetalMaps(aniso, 178, 36, 23);
  const parkerizedBump = createGrainBump(aniso, 36, 31);
  const stippleGrip = createStippleBump(aniso, 22, 55, 57);
  const leatherGrain = createStippleBump(aniso, 30, 32, 61);
  const walnut = createWalnutMaps(aniso);
  const ripstop = createRipstopMaps(aniso);

  textures.push(
    brushedGunmetal.map,
    brushedGunmetal.bumpMap,
    brushedChrome.map,
    brushedChrome.bumpMap,
    parkerizedBump,
    stippleGrip,
    leatherGrain,
    walnut.map,
    walnut.bumpMap,
    ripstop.map,
    ripstop.bumpMap,
  );

  const track = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  const steelBrushed = track(
    new THREE.MeshPhysicalMaterial({
      color: 0xd0d7e0,
      map: brushedGunmetal.map,
      bumpMap: brushedGunmetal.bumpMap,
      bumpScale: 0.0018,
      metalness: 0.92,
      roughness: 0.27,
      anisotropy: 0.65,
      anisotropyRotation: 0,
      envMapIntensity: 1.35,
    }),
  );

  const steelDark = track(
    new THREE.MeshStandardMaterial({
      color: 0x3b424b,
      bumpMap: parkerizedBump,
      bumpScale: 0.0014,
      metalness: 0.84,
      roughness: 0.42,
      envMapIntensity: 1.15,
    }),
  );

  const steelChrome = track(
    new THREE.MeshPhysicalMaterial({
      color: 0xe6edf5,
      map: brushedChrome.map,
      bumpMap: brushedChrome.bumpMap,
      bumpScale: 0.0012,
      metalness: 0.98,
      roughness: 0.16,
      anisotropy: 0.8,
      envMapIntensity: 1.55,
    }),
  );

  const steelAnodizedBlack = track(
    new THREE.MeshStandardMaterial({
      color: 0x1c2127,
      bumpMap: parkerizedBump,
      bumpScale: 0.0012,
      metalness: 0.78,
      roughness: 0.36,
      envMapIntensity: 1.1,
    }),
  );

  const polymerMatte = track(
    new THREE.MeshStandardMaterial({
      color: 0x262b31,
      bumpMap: parkerizedBump,
      bumpScale: 0.0016,
      metalness: 0.05,
      roughness: 0.72,
      envMapIntensity: 0.65,
    }),
  );

  const polymerGrip = track(
    new THREE.MeshStandardMaterial({
      color: 0x1d2126,
      bumpMap: stippleGrip,
      bumpScale: 0.0032,
      metalness: 0.03,
      roughness: 0.8,
      envMapIntensity: 0.5,
    }),
  );

  const oliveChassis = track(
    new THREE.MeshStandardMaterial({
      color: 0x4b5442,
      bumpMap: parkerizedBump,
      bumpScale: 0.0015,
      metalness: 0.18,
      roughness: 0.56,
      envMapIntensity: 0.85,
    }),
  );

  const walnutWood = track(
    new THREE.MeshPhysicalMaterial({
      color: 0xc89a78,
      map: walnut.map,
      bumpMap: walnut.bumpMap,
      bumpScale: 0.0028,
      metalness: 0.0,
      roughness: 0.58,
      clearcoat: 0.24,
      clearcoatRoughness: 0.42,
      envMapIntensity: 0.75,
    }),
  );

  const brass = track(
    new THREE.MeshStandardMaterial({
      color: 0xd9a94b,
      metalness: 0.96,
      roughness: 0.22,
      envMapIntensity: 1.4,
    }),
  );

  const shellRed = track(
    new THREE.MeshStandardMaterial({
      color: 0xb91c1c,
      bumpMap: parkerizedBump,
      bumpScale: 0.001,
      metalness: 0.04,
      roughness: 0.5,
      envMapIntensity: 0.65,
    }),
  );

  const copper = track(
    new THREE.MeshStandardMaterial({
      color: 0xb87344,
      metalness: 0.94,
      roughness: 0.28,
      envMapIntensity: 1.25,
    }),
  );

  const opticGlass = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x7dd3fc,
      metalness: 0.12,
      roughness: 0.05,
      transparent: true,
      opacity: 0.26,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      ior: 1.52,
      reflectivity: 0.95,
      side: THREE.DoubleSide,
      depthWrite: false,
      envMapIntensity: 1.8,
    }),
  );

  const emissiveOrange = track(new THREE.MeshBasicMaterial({ color: 0xff6b2c, toneMapped: false }));
  const emissiveGreen = track(new THREE.MeshBasicMaterial({ color: 0x10f0a0, toneMapped: false }));
  const emissiveRedDot = track(
    new THREE.MeshBasicMaterial({
      color: 0xff3b1f,
      transparent: true,
      opacity: 0.95,
      toneMapped: false,
      depthWrite: false,
    }),
  );

  const gloveLeather = track(
    new THREE.MeshStandardMaterial({
      color: 0x2a2f35,
      bumpMap: leatherGrain,
      bumpScale: 0.0024,
      metalness: 0.06,
      roughness: 0.72,
      envMapIntensity: 0.6,
    }),
  );

  const gloveKnuckle = track(
    new THREE.MeshStandardMaterial({
      color: 0x171b20,
      bumpMap: parkerizedBump,
      bumpScale: 0.001,
      metalness: 0.22,
      roughness: 0.36,
      envMapIntensity: 0.9,
    }),
  );

  const sleeveFabric = track(
    new THREE.MeshStandardMaterial({
      color: 0xbac4cf,
      map: ripstop.map,
      bumpMap: ripstop.bumpMap,
      bumpScale: 0.0026,
      metalness: 0.0,
      roughness: 0.92,
      envMapIntensity: 0.4,
    }),
  );

  const skin = track(
    new THREE.MeshStandardMaterial({
      color: 0xc28e6b,
      bumpMap: leatherGrain,
      bumpScale: 0.0008,
      metalness: 0.0,
      roughness: 0.68,
      envMapIntensity: 0.45,
    }),
  );

  const muzzleBore = track(new THREE.MeshBasicMaterial({ color: 0x050608 }));

  return {
    steelBrushed,
    steelDark,
    steelChrome,
    steelAnodizedBlack,
    polymerMatte,
    polymerGrip,
    oliveChassis,
    walnutWood,
    brass,
    shellRed,
    copper,
    opticGlass,
    emissiveOrange,
    emissiveGreen,
    emissiveRedDot,
    gloveLeather,
    gloveKnuckle,
    sleeveFabric,
    skin,
    muzzleBore,
    dispose: () => {
      materials.forEach((m) => m.dispose());
      textures.forEach((t) => t.dispose());
    },
  };
}
