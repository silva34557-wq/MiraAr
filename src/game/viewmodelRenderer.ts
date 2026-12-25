import type { WeaponId } from '../shared/protocol';

export interface ViewmodelState {
  width: number;
  height: number;
  nowMs: number;
  weapon: WeaponId;
  recoil: number; // 0..1
  muzzleFlash: number; // 0..1
  reloadProgress: number; // 0 when idle, 0..1 while reloading
  swapProgress: number; // 0 when ready, 0..1 while drawing
  timeSinceShotSec: number;
  swayX: number;
  swayY: number;
  /** Normalized reticle position (0..1) so the gun physically points toward the aim target */
  reticleX?: number;
  reticleY?: number;
}

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface Vec2 {
  x: number;
  y: number;
  s: number;
}

/**
 * Simple right-handed 3D camera projection looking straight down +Z (forward into the camera feed).
 * x = right, y = up, z = forward away from player's eyes toward the target.
 */
function createProjector(
  width: number,
  height: number,
  originX: number,
  originY: number,
  fovScale: number,
  yaw: number,
  pitch: number,
  roll: number,
  offsetX: number,
  offsetY: number,
  offsetZ: number,
): (p: Vec3) => Vec2 {
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const cosP = Math.cos(pitch);
  const sinP = Math.sin(pitch);
  const cosR = Math.cos(roll);
  const sinR = Math.sin(roll);

  // Pivot slightly behind the grip so rotation feels anchored in the player's shoulder/hands
  const pivotZ = 0.08;

  return (p: Vec3): Vec2 => {
    let lx = p.x;
    let ly = p.y;
    let lz = p.z - pivotZ;

    // Roll (tilt weapon on reload / swap)
    const rx = lx * cosR - ly * sinR;
    const ry = lx * sinR + ly * cosR;
    lx = rx;
    ly = ry;

    // Pitch (recoil kick upward / aim up-down)
    const py = ly * cosP - lz * sinP;
    const pz = ly * sinP + lz * cosP;
    ly = py;
    lz = pz;

    // Yaw (aim left-right toward reticle/target)
    const yx = lx * cosY + lz * sinY;
    const yz = -lx * sinY + lz * cosY;
    lx = yx;
    lz = yz;

    // Translate relative to camera eye
    const wx = lx + offsetX;
    const wy = ly + offsetY;
    const wz = Math.max(0.08, lz + pivotZ + offsetZ + 0.56);

    const scale = fovScale / wz;
    return {
      x: originX + wx * scale,
      y: originY - wy * scale,
      s: scale / Math.max(1, Math.min(width, height)),
    };
  };
}

function drawQuad(
  ctx: CanvasRenderingContext2D,
  pts: [Vec2, Vec2, Vec2, Vec2],
  fill: string,
  stroke = 'rgba(7, 10, 13, 0.92)',
  lineWidth = 1.6,
): void {
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  ctx.lineTo(pts[1].x, pts[1].y);
  ctx.lineTo(pts[2].x, pts[2].y);
  ctx.lineTo(pts[3].x, pts[3].y);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (lineWidth > 0) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.lineJoin = 'round';
    ctx.stroke();
  }
}

/**
 * Draws a solid 3D axis-aligned box extending forward along +Z with top/side/rear shading.
 */
function drawBox3D(
  ctx: CanvasRenderingContext2D,
  proj: (p: Vec3) => Vec2,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  z0: number,
  z1: number,
  colors: {
    top: string;
    left: string;
    right: string;
    back: string;
    bottom?: string;
  },
  stroke = 'rgba(7, 10, 13, 0.9)',
  lineWidth = 1.5,
): void {
  const bbl = proj({ x: x0, y: y0, z: z0 }); // back-bottom-left
  const bbr = proj({ x: x1, y: y0, z: z0 });
  const btl = proj({ x: x0, y: y1, z: z0 });
  const btr = proj({ x: x1, y: y1, z: z0 });

  const fbl = proj({ x: x0, y: y0, z: z1 }); // front-bottom-left
  const fbr = proj({ x: x1, y: y0, z: z1 });
  const ftl = proj({ x: x0, y: y1, z: z1 });
  const ftr = proj({ x: x1, y: y1, z: z1 });

  // Bottom (only visible when weapon pitches up)
  if (colors.bottom) {
    drawQuad(ctx, [bbl, bbr, fbr, fbl], colors.bottom, stroke, lineWidth);
  }
  // Draw outward side face first, inward side face (closest to camera center) on top
  const leftAvgX = (bbl.x + fbl.x + ftl.x + btl.x) * 0.25;
  const rightAvgX = (bbr.x + fbr.x + ftr.x + btr.x) * 0.25;
  const midX = (leftAvgX + rightAvgX) * 0.5;
  if (midX >= 0 && leftAvgX <= rightAvgX) {
    // Compare distance of side faces from screen horizontal midline indirectly via face width/order
    const leftSpan = Math.abs(btl.x - ftl.x);
    const rightSpan = Math.abs(btr.x - ftr.x);
    if (leftSpan >= rightSpan) {
      drawQuad(ctx, [bbr, fbr, ftr, btr], colors.right, stroke, lineWidth);
      drawQuad(ctx, [bbl, fbl, ftl, btl], colors.left, stroke, lineWidth);
    } else {
      drawQuad(ctx, [bbl, fbl, ftl, btl], colors.left, stroke, lineWidth);
      drawQuad(ctx, [bbr, fbr, ftr, btr], colors.right, stroke, lineWidth);
    }
  } else {
    drawQuad(ctx, [bbl, fbl, ftl, btl], colors.left, stroke, lineWidth);
    drawQuad(ctx, [bbr, fbr, ftr, btr], colors.right, stroke, lineWidth);
  }
  // Top face (always prominent in FPS perspective looking down at the weapon!)
  drawQuad(ctx, [btl, btr, ftr, ftl], colors.top, stroke, lineWidth);
  // Rear face (closest to player's eyes)
  drawQuad(ctx, [bbl, bbr, btr, btl], colors.back, stroke, lineWidth);
}

/**
 * Draws a tapered 3D cylinder / barrel extending forward along +Z.
 */
function drawCylinder3D(
  ctx: CanvasRenderingContext2D,
  proj: (p: Vec3) => Vec2,
  cx: number,
  cy: number,
  r: number,
  z0: number,
  z1: number,
  colorBody: string,
  colorCap: string,
  colorHighlight = 'rgba(255,255,255,0.22)',
): void {
  const segs = 12;
  const backRing: Vec2[] = [];
  const frontRing: Vec2[] = [];
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const dx = Math.cos(a) * r;
    const dy = Math.sin(a) * r;
    backRing.push(proj({ x: cx + dx, y: cy + dy, z: z0 }));
    frontRing.push(proj({ x: cx + dx, y: cy + dy, z: z1 }));
  }

  // Barrel hull quads ordered from bottom to top for clean shading
  for (let i = 0; i < segs; i++) {
    const ni = (i + 1) % segs;
    const avgSin = (Math.sin((i / segs) * Math.PI * 2) + Math.sin((ni / segs) * Math.PI * 2)) * 0.5;
    const fill = avgSin > 0.35 ? colorHighlight : avgSin < -0.25 ? '#0C1014' : colorBody;
    drawQuad(ctx, [backRing[i], backRing[ni], frontRing[ni], frontRing[i]], fill, 'rgba(0,0,0,0.25)', 0.6);
  }

  // Crisp longitudinal metallic top highlight guiding the eye straight forward
  const hBack = proj({ x: cx, y: cy + r * 0.92, z: z0 });
  const hFront = proj({ x: cx, y: cy + r * 0.92, z: z1 });
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
  ctx.lineWidth = Math.max(1.2, hBack.s * 3);
  ctx.beginPath();
  ctx.moveTo(hBack.x, hBack.y);
  ctx.lineTo(hFront.x, hFront.y);
  ctx.stroke();

  // Rear ring cap
  ctx.beginPath();
  backRing.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  ctx.closePath();
  ctx.fillStyle = colorCap;
  ctx.fill();
  ctx.strokeStyle = 'rgba(7, 10, 13, 0.9)';
  ctx.lineWidth = 1.4;
  ctx.stroke();
}

function drawTacticalArm3D(
  ctx: CanvasRenderingContext2D,
  proj: (p: Vec3) => Vec2,
  shoulder: Vec3,
  wrist: Vec3,
  radius: number,
): void {
  const pS = proj(shoulder);
  const pW = proj(wrist);
  const baseThick = Math.max(22, radius * Math.min(900, Math.max(260, pW.s * 680)));

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Dark outline shadow
  ctx.strokeStyle = '#090C0F';
  ctx.lineWidth = baseThick + 5;
  ctx.beginPath();
  ctx.moveTo(pS.x, pS.y);
  ctx.lineTo(pW.x, pW.y);
  ctx.stroke();

  // Tactical sleeve fabric gradient
  const grad = ctx.createLinearGradient(pS.x, pS.y, pW.x, pW.y);
  grad.addColorStop(0, '#192027');
  grad.addColorStop(0.55, '#2A333D');
  grad.addColorStop(1, '#36414D');
  ctx.strokeStyle = grad;
  ctx.lineWidth = baseThick;
  ctx.beginPath();
  ctx.moveTo(pS.x, pS.y);
  ctx.lineTo(pW.x, pW.y);
  ctx.stroke();

  // Top lighting ridge on sleeve
  ctx.strokeStyle = 'rgba(226, 236, 248, 0.14)';
  ctx.lineWidth = Math.max(3, baseThick * 0.16);
  ctx.beginPath();
  ctx.moveTo(pS.x, pS.y - baseThick * 0.2);
  ctx.lineTo(pW.x, pW.y - baseThick * 0.18);
  ctx.stroke();

  ctx.restore();
}

function drawGlovedGripHand(
  ctx: CanvasRenderingContext2D,
  pos: Vec2,
  size: number,
  angle: number,
  isLeft: boolean,
): void {
  ctx.save();
  ctx.translate(pos.x, pos.y);
  ctx.rotate(angle);

  // Subtle skin edge between cuff and glove
  ctx.fillStyle = '#C99674';
  ctx.beginPath();
  ctx.roundRect(-size * 0.34, size * 0.18, size * 0.68, size * 0.26, size * 0.1);
  ctx.fill();

  // Main matte tactical glove body wrapping forward onto grip/forend
  const g = ctx.createLinearGradient(-size * 0.4, -size * 0.45, size * 0.4, size * 0.4);
  g.addColorStop(0, '#3D4652');
  g.addColorStop(0.5, '#242A32');
  g.addColorStop(1, '#12161B');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.roundRect(-size * 0.44, -size * 0.42, size * 0.88, size * 0.72, size * 0.22);
  ctx.fill();
  ctx.strokeStyle = '#070A0D';
  ctx.lineWidth = 2.2;
  ctx.stroke();

  // Armored knuckle ridge across back of glove
  ctx.fillStyle = '#4B5563';
  ctx.beginPath();
  ctx.roundRect(-size * 0.35, -size * 0.3, size * 0.7, size * 0.18, size * 0.08);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.16)';
  ctx.lineWidth = 1;
  ctx.stroke();

  // Wrapped finger silhouettes curling upward around weapon
  ctx.fillStyle = '#1B2027';
  for (let i = 0; i < 3; i++) {
    const fx = -size * 0.27 + i * (size * 0.22);
    ctx.beginPath();
    ctx.roundRect(fx, -size * 0.56, size * 0.16, size * 0.22, size * 0.06);
    ctx.fill();
    ctx.strokeStyle = '#070A0D';
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }

  // Thumb bracing along inner side of receiver
  const thumbX = isLeft ? size * 0.32 : -size * 0.46;
  ctx.fillStyle = '#2B323C';
  ctx.beginPath();
  ctx.roundRect(thumbX, -size * 0.36, size * 0.18, size * 0.44, size * 0.08);
  ctx.fill();
  ctx.strokeStyle = '#070A0D';
  ctx.lineWidth = 1.4;
  ctx.stroke();

  ctx.restore();
}

function drawMuzzleStarburst(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  intensity: number,
  color: string,
): void {
  if (intensity <= 0.04) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.globalAlpha = Math.min(1, intensity);

  const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, size * 1.6);
  glow.addColorStop(0, 'rgba(255,255,255,0.98)');
  glow.addColorStop(0.32, color);
  glow.addColorStop(1, 'rgba(255,90,31,0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(0, 0, size * 1.6, 0, Math.PI * 2);
  ctx.fill();

  const spikes = 8;
  ctx.fillStyle = '#FFFDF5';
  ctx.beginPath();
  const rot = Math.sin(intensity * 11.7) * 0.5;
  for (let i = 0; i < spikes * 2; i++) {
    const a = rot + (i * Math.PI) / spikes;
    const r = i % 2 === 0 ? size * (0.85 + (i % 3) * 0.2) : size * 0.22;
    const px = Math.cos(a) * r;
    const py = Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawMuzzleTipZ(weapon: WeaponId): number {
  if (weapon === 'pulse') return 0.48;
  if (weapon === 'smg') return 0.72;
  if (weapon === 'carbine') return 0.96;
  if (weapon === 'rifle') return 1.18;
  return 0.92; // shotgun
}

interface CameraParams {
  originX: number;
  originY: number;
  fovScale: number;
  baseOffsetX: number;
  baseOffsetY: number;
  aimYaw: number;
  aimPitch: number;
}

/**
 * Shared horizon-anchored camera parameters so the weapon points straight downrange
 * toward the crosshair from a natural low-right FPS shoulder mount.
 */
function getViewmodelCameraParams(
  width: number,
  height: number,
  reticleX: number,
  reticleY: number,
  swayX = 0,
  swayY = 0,
): CameraParams {
  const isPortrait = height > width;
  // Vanishing point sits on the crosshair horizon so the barrel rises forward into depth
  const originX = width * 0.5;
  const originY = height * (isPortrait ? 0.44 : 0.44);
  const fovScale = Math.min(width, height) * (isPortrait ? 1.08 : 0.92);
  const baseOffsetX = isPortrait ? 0.065 : 0.16;
  const baseOffsetY = isPortrait ? -0.31 : -0.21;
  const aimYaw = (reticleX - 0.5) * 0.48 + swayX * 0.1;
  const aimPitch = (0.46 - reticleY) * 0.36 + swayY * 0.08;
  return { originX, originY, fovScale, baseOffsetX, baseOffsetY, aimYaw, aimPitch };
}

/**
 * Returns the screen-space normalized barrel tip (0..1) aligned directly with the forward-facing 3D gun.
 */
export function getBarrelOriginNormalized(
  width: number,
  height: number,
  weapon: WeaponId,
  reticleX = 0.5,
  reticleY = 0.5,
): { x: number; y: number } {
  const cam = getViewmodelCameraParams(width, height, reticleX, reticleY);
  const proj = createProjector(
    width,
    height,
    cam.originX,
    cam.originY,
    cam.fovScale,
    cam.aimYaw,
    cam.aimPitch,
    0,
    cam.baseOffsetX,
    cam.baseOffsetY,
    0,
  );
  const tipY = weapon === 'scatter' ? 0.034 : 0.015;
  const tip = proj({ x: 0, y: tipY, z: drawMuzzleTipZ(weapon) });
  return {
    x: Math.max(0.05, Math.min(0.95, tip.x / Math.max(1, width))),
    y: Math.max(0.08, Math.min(0.92, tip.y / Math.max(1, height))),
  };
}

/**
 * Renders an authentic FORWARD-FACING (rear-to-front 3D perspective) first-person viewmodel:
 * the gun points directly away from the player's eyes into the camera feed toward the target!
 */
export function drawFirstPersonViewmodel(ctx: CanvasRenderingContext2D, state: ViewmodelState): void {
  const {
    width: w,
    height: h,
    nowMs,
    weapon,
    recoil,
    muzzleFlash,
    reloadProgress,
    swapProgress,
    timeSinceShotSec,
    swayX,
    swayY,
    reticleX = 0.5,
    reticleY = 0.5,
  } = state;

  const t = nowMs * 0.001;

  // Breathing & subtle gyro/aim sway
  const breathX = Math.sin(t * 1.4) * 0.005 + swayX * 0.02;
  const breathY = Math.cos(t * 2.1) * 0.004 + swayY * 0.015;

  // Reload kinematics in 3D space (mag drops down in -Y, gun tilts in roll, bolt pulls back in -Z)
  let reloadRoll = 0;
  let reloadDropY = 0;
  let magDropY = 0;
  let magShiftX = 0;
  let actionBackZ = 0;
  let leftHandReloadY = 0;
  let leftHandReloadX = 0;

  if (reloadProgress > 0) {
    if (reloadProgress < 0.28) {
      const p = reloadProgress / 0.28;
      reloadRoll = 0.34 * p;
      reloadDropY = -0.045 * p;
      magDropY = -0.24 * p;
      magShiftX = -0.05 * p;
      leftHandReloadY = -0.18 * p;
      leftHandReloadX = -0.05 * p;
    } else if (reloadProgress < 0.58) {
      const p = (reloadProgress - 0.28) / 0.3;
      reloadRoll = 0.34;
      reloadDropY = -0.045 + Math.sin(p * Math.PI) * 0.012;
      magDropY = -0.24 * (1 - p);
      magShiftX = -0.05 * (1 - p);
      leftHandReloadY = -0.18 * (1 - p);
      leftHandReloadX = -0.05 * (1 - p);
    } else if (reloadProgress < 0.86) {
      const p = (reloadProgress - 0.58) / 0.28;
      reloadRoll = 0.34 * (1 - p * 0.72);
      reloadDropY = -0.036 * (1 - p * 0.75);
      actionBackZ = -Math.sin(p * Math.PI) * 0.14;
      leftHandReloadY = 0.025 * Math.sin(p * Math.PI);
    } else {
      const p = (reloadProgress - 0.86) / 0.14;
      reloadRoll = 0.095 * (1 - p);
      reloadDropY = -0.009 * (1 - p);
    }
  }

  // Post-shot mechanical cycles along the real forward Z axis!
  let pumpBackZ = 0;
  let boltBackZ = 0;
  if (weapon === 'scatter' && timeSinceShotSec > 0.22 && timeSinceShotSec < 0.58) {
    pumpBackZ = -Math.sin(((timeSinceShotSec - 0.22) / 0.36) * Math.PI) * 0.14;
  }
  if (weapon === 'rifle' && timeSinceShotSec > 0.28 && timeSinceShotSec < 0.74) {
    boltBackZ = -Math.sin(((timeSinceShotSec - 0.28) / 0.46) * Math.PI) * 0.12;
  }

  // Horizon-anchored FPS camera so barrels clearly point forward into the scene!
  const cam = getViewmodelCameraParams(w, h, reticleX, reticleY, swayX, swayY);
  const recoilPitch = recoil * (weapon === 'scatter' ? 0.2 : weapon === 'rifle' ? 0.18 : 0.09);
  const recoilZ = -recoil * (weapon === 'scatter' ? 0.1 : weapon === 'rifle' ? 0.09 : 0.045);
  const swapDropY = -swapProgress * 0.28;
  const swapRoll = -swapProgress * 0.42;

  const proj = createProjector(
    w,
    h,
    cam.originX,
    cam.originY,
    cam.fovScale,
    cam.aimYaw,
    cam.aimPitch + recoilPitch,
    reloadRoll + swapRoll,
    cam.baseOffsetX + breathX,
    cam.baseOffsetY + breathY + reloadDropY + swapDropY,
    recoilZ,
  );

  // Metal/Polymer material palettes
  const darkSteel = { top: '#5B6673', left: '#2E3640', right: '#232A32', back: '#38414C', bottom: '#11151A' };
  const gunMetal = { top: '#6D7987', left: '#37404A', right: '#293038', back: '#414B56', bottom: '#14191F' };
  const polymer = { top: '#3B424B', left: '#22272E', right: '#1B1F25', back: '#2A3038', bottom: '#0E1216' };
  const oliveChassis = { top: '#636E5C', left: '#3A4236', right: '#2D342A', back: '#485243', bottom: '#191D17' };

  const muzzleZ = drawMuzzleTipZ(weapon);
  const muzzlePt = proj({ x: 0, y: weapon === 'scatter' ? 0.034 : 0.015, z: muzzleZ });

  // Draw flash behind barrel tip rim slightly for realistic illumination
  const flashSize = Math.min(w, h) * (weapon === 'rifle' ? 0.16 : weapon === 'scatter' ? 0.17 : 0.11);
  if (weapon === 'rifle') {
    drawMuzzleStarburst(ctx, muzzlePt.x, muzzlePt.y, flashSize, muzzleFlash, '#BAE6FD');
  } else if (weapon === 'scatter') {
    drawMuzzleStarburst(ctx, muzzlePt.x, muzzlePt.y, flashSize, muzzleFlash, '#FCD34D');
  } else {
    drawMuzzleStarburst(ctx, muzzlePt.x, muzzlePt.y, flashSize, muzzleFlash, '#FDE68A');
  }

  // Arms coming naturally from lower-left and lower-right into the weapon grip!
  if (weapon === 'pulse') {
    // ────────── PISTOLA 9MM (Rear-to-Front Perspective) ──────────
    drawTacticalArm3D(ctx, proj, { x: -0.34, y: -0.26, z: -0.18 }, { x: -0.055 + leftHandReloadX, y: -0.095 + leftHandReloadY, z: 0.06 }, 0.062);
    drawTacticalArm3D(ctx, proj, { x: 0.34, y: -0.26, z: -0.18 }, { x: 0.045, y: -0.105, z: 0.03 }, 0.065);

    // Removable magazine sliding out beneath grip during reload
    if (reloadProgress > 0.02 || magDropY < -0.01) {
      drawBox3D(ctx, proj, -0.026 + magShiftX, 0.026 + magShiftX, -0.22 + magDropY, -0.06 + magDropY, 0.02, 0.14, polymer);
    }

    // Grip & lower frame pointing straight forward
    drawBox3D(ctx, proj, -0.038, 0.038, -0.17, -0.025, 0.0, 0.16, polymer);
    drawBox3D(ctx, proj, -0.04, 0.04, -0.035, 0.005, 0.02, 0.44, polymer);

    // Barrel peeking slightly at front
    drawCylinder3D(ctx, proj, 0, 0.022, 0.02, 0.25, 0.48, '#2C343E', '#11151A');

    // Reciprocating Slide (kicks back straight toward player on recoil/reload!)
    const sZ = Math.max(-recoil * 0.11, actionBackZ);
    drawBox3D(ctx, proj, -0.044, 0.044, 0.0, 0.068, 0.0 + sZ, 0.45 + sZ, gunMetal);

    // Rear night sights (two green dots + front orange dot aligned to aim forward!)
    const rl = proj({ x: -0.026, y: 0.072, z: 0.02 + sZ });
    const rr = proj({ x: 0.026, y: 0.072, z: 0.02 + sZ });
    const front = proj({ x: 0, y: 0.076, z: 0.42 + sZ });
    ctx.fillStyle = '#10D68E';
    ctx.beginPath();
    ctx.arc(rl.x, rl.y, Math.max(2.5, rl.s * 5.2), 0, Math.PI * 2);
    ctx.arc(rr.x, rr.y, Math.max(2.5, rr.s * 5.2), 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#FF5A1F';
    ctx.beginPath();
    ctx.arc(front.x, front.y, Math.max(2.2, front.s * 4.5), 0, Math.PI * 2);
    ctx.fill();

    // Two hands cupping the grip cleanly behind the pistol
    drawGlovedGripHand(ctx, proj({ x: -0.055 + leftHandReloadX, y: -0.105 + leftHandReloadY, z: 0.07 }), Math.min(w, h) * 0.125, 0.28, true);
    drawGlovedGripHand(ctx, proj({ x: 0.04, y: -0.115, z: 0.03 }), Math.min(w, h) * 0.132, -0.22, false);
  } else if (weapon === 'smg') {
    // ────────── SUBMETRALHADORA .45 (Rear-to-Front Perspective) ──────────
    drawTacticalArm3D(ctx, proj, { x: -0.36, y: -0.28, z: -0.16 }, { x: -0.055 + leftHandReloadX, y: -0.055 + leftHandReloadY, z: 0.34 }, 0.064);
    drawTacticalArm3D(ctx, proj, { x: 0.34, y: -0.26, z: -0.18 }, { x: 0.045, y: -0.11, z: 0.06 }, 0.065);

    // Long vertical magazine forward of grip
    drawBox3D(ctx, proj, -0.025 + magShiftX, 0.025 + magShiftX, -0.24 + magDropY, -0.03 + magDropY, 0.26, 0.34, polymer);

    // Suppressor / short tactical barrel pointing forward
    drawCylinder3D(ctx, proj, 0, 0.012, 0.034, 0.44, 0.72, '#1F252C', '#0C1014');

    // Compact blocky receiver
    drawBox3D(ctx, proj, -0.058, 0.058, -0.06, 0.065, -0.04, 0.46, darkSteel);

    // Top Picatinny rail + holographic frame pointing straight downrange
    drawBox3D(ctx, proj, -0.036, 0.036, 0.065, 0.08, 0.02, 0.42, polymer);
    // Holographic sight window (player looks right through it!)
    drawBox3D(ctx, proj, -0.042, -0.03, 0.08, 0.145, 0.12, 0.22, darkSteel);
    drawBox3D(ctx, proj, 0.03, 0.042, 0.08, 0.145, 0.12, 0.22, darkSteel);
    drawBox3D(ctx, proj, -0.042, 0.042, 0.145, 0.157, 0.12, 0.22, darkSteel);
    const glass = [
      proj({ x: -0.03, y: 0.08, z: 0.17 }),
      proj({ x: 0.03, y: 0.08, z: 0.17 }),
      proj({ x: 0.03, y: 0.145, z: 0.17 }),
      proj({ x: -0.03, y: 0.145, z: 0.17 }),
    ] as [Vec2, Vec2, Vec2, Vec2];
    drawQuad(ctx, glass, 'rgba(56, 189, 248, 0.16)', 'rgba(255,255,255,0.2)', 0.8);
    const dot = proj({ x: 0, y: 0.112, z: 0.17 });
    ctx.fillStyle = '#FF5A1F';
    ctx.beginPath();
    ctx.arc(dot.x, dot.y, 2.8, 0, Math.PI * 2);
    ctx.fill();

    // Charging handle knob
    drawBox3D(ctx, proj, -0.085, -0.058, 0.025, 0.048, 0.24 + actionBackZ, 0.29 + actionBackZ, gunMetal);

    drawGlovedGripHand(ctx, proj({ x: -0.04 + leftHandReloadX, y: -0.068 + leftHandReloadY, z: 0.34 }), Math.min(w, h) * 0.115, 0.32, true);
    drawGlovedGripHand(ctx, proj({ x: 0.042, y: -0.118, z: 0.06 }), Math.min(w, h) * 0.132, -0.2, false);
  } else if (weapon === 'carbine') {
    // ────────── FUZIL DE ASSALTO 5.56 (Rear-to-Front Perspective) ──────────
    drawTacticalArm3D(ctx, proj, { x: -0.38, y: -0.28, z: -0.16 }, { x: -0.055 + leftHandReloadX, y: -0.055 + leftHandReloadY, z: 0.48 }, 0.064);
    drawTacticalArm3D(ctx, proj, { x: 0.35, y: -0.27, z: -0.18 }, { x: 0.048, y: -0.11, z: 0.05 }, 0.065);

    // Curved Magazine
    drawBox3D(ctx, proj, -0.026 + magShiftX, 0.026 + magShiftX, -0.24 + magDropY, -0.04 + magDropY, 0.24, 0.33, polymer);

    // Long Barrel + Muzzle brake
    drawCylinder3D(ctx, proj, 0, 0.015, 0.02, 0.65, 0.96, '#262E36', '#0E1216');
    drawCylinder3D(ctx, proj, 0, 0.015, 0.028, 0.9, 0.98, '#3B4450', '#11151A');

    // Ventilated Handguard narrowing straight forward
    drawBox3D(ctx, proj, -0.052, 0.052, -0.045, 0.056, 0.24, 0.68, darkSteel);
    // Main Receiver
    drawBox3D(ctx, proj, -0.062, 0.062, -0.065, 0.068, -0.06, 0.26, gunMetal);

    // Full-length Picatinny rail
    drawBox3D(ctx, proj, -0.032, 0.032, 0.068, 0.082, -0.04, 0.64, polymer);

    // Open Reflex Red Dot Sight
    drawBox3D(ctx, proj, -0.048, -0.035, 0.082, 0.156, 0.08, 0.2, darkSteel);
    drawBox3D(ctx, proj, 0.035, 0.048, 0.082, 0.156, 0.08, 0.2, darkSteel);
    drawBox3D(ctx, proj, -0.048, 0.048, 0.156, 0.168, 0.08, 0.2, darkSteel);
    const glass = [
      proj({ x: -0.035, y: 0.082, z: 0.14 }),
      proj({ x: 0.035, y: 0.082, z: 0.14 }),
      proj({ x: 0.035, y: 0.156, z: 0.14 }),
      proj({ x: -0.035, y: 0.156, z: 0.14 }),
    ] as [Vec2, Vec2, Vec2, Vec2];
    drawQuad(ctx, glass, 'rgba(16, 214, 142, 0.14)', 'rgba(255,255,255,0.2)', 0.8);
    const dot = proj({ x: 0, y: 0.118, z: 0.14 });
    ctx.fillStyle = '#FF5A1F';
    ctx.beginPath();
    ctx.arc(dot.x, dot.y, 2.8, 0, Math.PI * 2);
    ctx.fill();

    // Charging handle moving back in -Z on reload
    drawBox3D(ctx, proj, -0.032, 0.032, 0.068, 0.095, -0.08 + actionBackZ, -0.03 + actionBackZ, gunMetal);

    drawGlovedGripHand(ctx, proj({ x: -0.038 + leftHandReloadX, y: -0.068 + leftHandReloadY, z: 0.48 }), Math.min(w, h) * 0.11, 0.34, true);
    drawGlovedGripHand(ctx, proj({ x: 0.044, y: -0.118, z: 0.05 }), Math.min(w, h) * 0.132, -0.22, false);
  } else if (weapon === 'rifle') {
    // ────────── RIFLE SNIPER .338 BOLT-ACTION (Rear-to-Front Perspective) ──────────
    drawTacticalArm3D(ctx, proj, { x: -0.38, y: -0.28, z: -0.16 }, { x: -0.055 + leftHandReloadX, y: -0.06 + leftHandReloadY, z: 0.56 }, 0.064);
    const boltHandLift = Math.abs(boltBackZ) * 0.85;
    drawTacticalArm3D(ctx, proj, { x: 0.36, y: -0.27, z: -0.18 }, { x: 0.055 + boltHandLift * 0.5, y: -0.105 + boltHandLift, z: 0.04 + boltBackZ }, 0.065);

    // Detachable Box Mag
    drawBox3D(ctx, proj, -0.032 + magShiftX, 0.032 + magShiftX, -0.18 + magDropY, -0.04 + magDropY, 0.22, 0.32, polymer);

    // Heavy Free-Floating Long Barrel + Muzzle Brake
    drawCylinder3D(ctx, proj, 0, 0.015, 0.022, 0.56, 1.18, '#3B4450', '#11151A');
    drawBox3D(ctx, proj, -0.038, 0.038, -0.018, 0.048, 1.1, 1.21, darkSteel);

    // Olive Tactical Chassis
    drawBox3D(ctx, proj, -0.064, 0.064, -0.068, 0.058, -0.08, 0.62, oliveChassis);

    // Articulated Bolt Handle jutting out to the right!
    const bZ = 0.08 + boltBackZ + actionBackZ;
    drawCylinder3D(ctx, proj, 0.095, 0.032 + boltHandLift * 0.35, 0.012, bZ - 0.02, bZ + 0.03, '#94A3B8', '#475569');
    const boltKnob = proj({ x: 0.12, y: 0.025 + boltHandLift * 0.35, z: bZ });
    ctx.fillStyle = '#334155';
    ctx.beginPath();
    ctx.arc(boltKnob.x, boltKnob.y, Math.max(4, boltKnob.s * 9), 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#070A0D';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // Large Optic Scope mounted high directly forward
    drawCylinder3D(ctx, proj, 0, 0.135, 0.046, 0.02, 0.44, '#1B2128', '#0C1014');
    // Rear ocular lens glass rim
    const ocular = proj({ x: 0, y: 0.135, z: 0.02 });
    ctx.fillStyle = 'rgba(56, 189, 248, 0.25)';
    ctx.beginPath();
    ctx.arc(ocular.x, ocular.y, Math.max(10, ocular.s * 24), 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#0F1317';
    ctx.lineWidth = 3.5;
    ctx.stroke();

    drawGlovedGripHand(ctx, proj({ x: -0.038 + leftHandReloadX, y: -0.07 + leftHandReloadY, z: 0.56 }), Math.min(w, h) * 0.105, 0.32, true);
    drawGlovedGripHand(ctx, proj({ x: 0.05 + boltHandLift * 0.6, y: -0.11 + boltHandLift, z: 0.04 + boltBackZ }), Math.min(w, h) * 0.132, -0.22, false);
  } else {
    // ────────── ESCOPETA PUMP 12G (Rear-to-Front Perspective!) ──────────
    const pZ = Math.min(0, pumpBackZ + actionBackZ);
    drawTacticalArm3D(ctx, proj, { x: -0.37, y: -0.28, z: -0.16 }, { x: -0.04 + leftHandReloadX, y: -0.068 + leftHandReloadY, z: 0.46 + pZ }, 0.066);
    drawTacticalArm3D(ctx, proj, { x: 0.35, y: -0.27, z: -0.18 }, { x: 0.045, y: -0.112, z: 0.04 }, 0.066);

    // Heavy Lower Tube Magazine
    drawCylinder3D(ctx, proj, 0, -0.03, 0.026, 0.26, 0.86, '#232930', '#0D1014');
    // Thick 12-Gauge Main Barrel directly centered pointing forward!
    drawCylinder3D(ctx, proj, 0, 0.034, 0.03, 0.24, 0.92, '#4A5563', '#14181D');

    // Sliding Ribbed Pump Forend (slides straight backward along -Z on CHK-CHK!)
    drawBox3D(ctx, proj, -0.058, 0.058, -0.068, 0.008, 0.36 + pZ, 0.62 + pZ, {
      top: '#4E3F33',
      left: '#2E251E',
      right: '#261E18',
      back: '#3B2F26',
      bottom: '#14100C',
    });

    // Receiver Body close to player
    drawBox3D(ctx, proj, -0.062, 0.062, -0.062, 0.072, -0.08, 0.28, darkSteel);

    // Ventilated top rib + glowing orange front bead sight directly downrange!
    drawBox3D(ctx, proj, -0.022, 0.022, 0.062, 0.078, 0.26, 0.9, polymer);
    const bead = proj({ x: 0, y: 0.086, z: 0.9 });
    ctx.fillStyle = '#FF5A1F';
    ctx.beginPath();
    ctx.arc(bead.x, bead.y, Math.max(2.6, bead.s * 5.2), 0, Math.PI * 2);
    ctx.fill();

    // Red 12G shell flashing into chamber during reload!
    if (reloadProgress > 0.12 && reloadProgress < 0.72) {
      const sh = proj({ x: -0.02, y: -0.06 + Math.sin(reloadProgress * Math.PI * 3) * 0.04, z: 0.2 });
      ctx.fillStyle = '#DC2626';
      ctx.beginPath();
      ctx.roundRect(sh.x - 9, sh.y - 6, 18, 12, 3);
      ctx.fill();
      ctx.fillStyle = '#FBBF24';
      ctx.fillRect(sh.x + 6, sh.y - 6, 5, 12);
    }

    drawGlovedGripHand(ctx, proj({ x: -0.028 + leftHandReloadX, y: -0.078 + leftHandReloadY, z: 0.46 + pZ }), Math.min(w, h) * 0.12, 0.28, true);
    drawGlovedGripHand(ctx, proj({ x: 0.042, y: -0.12, z: 0.04 }), Math.min(w, h) * 0.135, -0.22, false);
  }
}
