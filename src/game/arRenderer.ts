import type { HitQuality, MatchMode, WeaponId } from '../shared/protocol';
import {
  WEAPONS,
  ACTIVE_RELOAD_WINDOW_START,
  ACTIVE_RELOAD_WINDOW_END,
} from '../shared/protocol';
import type { DetectedTarget } from './vision';
import type { ArDrone } from './trainingEngine';
import { drawFirstPersonViewmodel } from './viewmodelRenderer';

export interface BeamEffect {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  color: string;
  life: number;
  maxLife: number;
  width: number;
}

export interface ParticleEffect {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  life: number;
  maxLife: number;
}

export interface FloatingCallout {
  x: number;
  y: number;
  vy: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
  scale: number;
}

export interface HitMarkerState {
  active: number;
  quality: HitQuality;
  blocked: boolean;
}

export interface DamageArcEffect {
  /** Screen-space direction angle in radians: -PI/2 = front/top, +PI/2 = behind/bottom, 0 = right, PI = left */
  angleRad: number;
  life: number;
  maxLife: number;
}

export interface MuzzleFlareEffect {
  x: number;
  y: number;
  weapon: WeaponId;
  color: string;
  scale: number;
  life: number;
  maxLife: number;
  seed: number;
  isEdge?: boolean;
  angleRad?: number;
}

export interface OpponentOpticState {
  playerId: string;
  weapon: WeaponId;
  adsActive: boolean;
}

export interface RenderFrameState {
  width: number;
  height: number;
  nowMs: number;
  weapon: WeaponId;
  ammo: number;
  maxAmmo: number;
  reloadProgress: number; // 0 when not reloading, 0..1 while reloading
  activeReloadAttempted: boolean;
  swapProgress: number; // 0 when ready, 0..1 while drawing weapon
  timeSinceShotSec: number;
  shieldActive: boolean;
  shieldProgress: number;
  recoil: number;
  shakeX: number;
  shakeY: number;
  hitMarker: HitMarkerState;
  muzzleFlash: number;
  damageFlash: number;
  isPvp: boolean;
  pvpMode: MatchMode;
  target: DetectedTarget | null;
  allTargets: DetectedTarget[];
  drones: ArDrone[];
  beams: BeamEffect[];
  particles: ParticleEffect[];
  callouts: FloatingCallout[];
  simulatedArena: boolean;
  lookOffsetX: number;
  lookOffsetY: number;
  reticleX: number;
  reticleY: number;
  showViewmodel?: boolean;
  adsActive?: boolean;
  adsZoom?: number;
  hp?: number;
  maxHp?: number;
  alive?: boolean;
  regenerating?: boolean;
  damageArcs?: DamageArcEffect[];
  flares?: MuzzleFlareEffect[];
  opponentOptics?: OpponentOpticState[];
}

export function drawSimulatedArenaBackground(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  lookX: number,
  lookY: number,
): void {
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, '#19222C');
  grad.addColorStop(0.48, '#232C35');
  grad.addColorStop(0.52, '#1A1F24');
  grad.addColorStop(1, '#0E1216');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  const horizonY = h * (0.49 + lookY * 0.6);
  const centerX = w * (0.5 + lookX * 0.7);

  ctx.save();
  ctx.strokeStyle = 'rgba(243, 245, 247, 0.08)';
  ctx.lineWidth = 1;
  for (let i = -8; i <= 8; i++) {
    ctx.beginPath();
    ctx.moveTo(centerX + i * w * 0.04, horizonY);
    ctx.lineTo(centerX + i * w * 0.24, h);
    ctx.stroke();
  }
  for (let r = 1; r <= 7; r++) {
    const t = r / 7;
    const y = horizonY + (h - horizonY) * t * t;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }

  ctx.strokeStyle = 'rgba(255, 90, 31, 0.28)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, horizonY);
  ctx.lineTo(w, horizonY);
  ctx.stroke();

  const pillars = [-0.62, -0.32, 0.34, 0.64];
  for (const px of pillars) {
    const x = w * (0.5 + px + lookX * 0.9);
    const pw = w * 0.045;
    const ph = h * 0.42;
    ctx.fillStyle = 'rgba(11, 14, 17, 0.45)';
    ctx.fillRect(x - pw * 0.5, horizonY - ph * 0.65, pw, ph);
    ctx.strokeStyle = 'rgba(243, 245, 247, 0.1)';
    ctx.strokeRect(x - pw * 0.5, horizonY - ph * 0.65, pw, ph);
  }
  ctx.restore();
}

function drawCornerBrackets(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  len: number,
  color: string,
  lineWidth = 2.5,
): void {
  ctx.save();
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.72)';
  ctx.lineWidth = lineWidth + 2;
  ctx.lineCap = 'square';
  strokeBracketsPath(ctx, x, y, w, h, len);

  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  strokeBracketsPath(ctx, x, y, w, h, len);
  ctx.restore();
}

function strokeBracketsPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  len: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x, y + len);
  ctx.lineTo(x, y);
  ctx.lineTo(x + len, y);
  ctx.moveTo(x + w - len, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + len);
  ctx.moveTo(x + w, y + h - len);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x + w - len, y + h);
  ctx.moveTo(x + len, y + h);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x, y + h - len);
  ctx.stroke();
}

function drawArDrones(ctx: CanvasRenderingContext2D, state: RenderFrameState): void {
  const { width: w, height: h, drones } = state;
  const zoom = state.adsZoom && state.adsZoom > 1 ? state.adsZoom : 1;
  const minDim = Math.min(w, h);

  for (const d of drones) {
    const px = (0.5 + (d.x - 0.5) * zoom) * w;
    const py = (0.5 + (d.y - 0.5) * zoom) * h;
    const scale = Math.max(0.1, d.spawnAnim);
    const r = d.radius * minDim * 1.15 * scale * zoom;

    ctx.save();
    ctx.translate(px, py);

    if (d.chargeProgress > 0.02) {
      const telegraphR = r * (1.85 - d.chargeProgress * 0.72);
      ctx.beginPath();
      ctx.arc(0, 0, telegraphR, 0, Math.PI * 2);
      ctx.strokeStyle = d.chargeProgress > 0.72 ? 'rgba(239, 68, 68, 0.92)' : 'rgba(251, 191, 36, 0.75)';
      ctx.lineWidth = 2 + d.chargeProgress * 2.5;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(0, 0, r * 1.16, -Math.PI * 0.5, -Math.PI * 0.5 + d.chargeProgress * Math.PI * 2);
      ctx.strokeStyle = '#EF4444';
      ctx.lineWidth = 3.5;
      ctx.stroke();
    }

    const accent =
      d.hitFlash > 0.1
        ? '#FFFFFF'
        : d.archetype === 'armored'
          ? '#FBBF24'
          : d.archetype === 'sentinel'
            ? '#EF4444'
            : '#10D68E';

    ctx.beginPath();
    if (d.archetype === 'armored') {
      for (let i = 0; i < 6; i++) {
        const ang = (i * Math.PI) / 3 - Math.PI / 6;
        const hx = Math.cos(ang) * r;
        const hy = Math.sin(ang) * r;
        if (i === 0) ctx.moveTo(hx, hy);
        else ctx.lineTo(hx, hy);
      }
      ctx.closePath();
    } else if (d.archetype === 'sentinel') {
      ctx.moveTo(0, -r * 1.08);
      ctx.lineTo(r * 1.02, 0);
      ctx.lineTo(0, r * 1.08);
      ctx.lineTo(-r * 1.02, 0);
      ctx.closePath();
    } else {
      ctx.arc(0, 0, r, 0, Math.PI * 2);
    }

    ctx.fillStyle = d.hitFlash > 0.2 ? 'rgba(255, 255, 255, 0.85)' : 'rgba(11, 14, 17, 0.62)';
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2.6;
    ctx.stroke();

    ctx.save();
    ctx.rotate(d.phase * 0.9);
    ctx.strokeStyle = 'rgba(243, 245, 247, 0.65)';
    ctx.lineWidth = 1.6;
    for (let i = 0; i < 3; i++) {
      const a0 = i * ((Math.PI * 2) / 3) + 0.15;
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.72, a0, a0 + 0.95);
      ctx.stroke();
    }
    ctx.restore();

    ctx.beginPath();
    ctx.arc(0, 0, r * 0.34, 0, Math.PI * 2);
    ctx.fillStyle = d.hitFlash > 0.2 ? '#FFFFFF' : d.archetype === 'sentinel' ? '#FF5A1F' : accent;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.14, 0, Math.PI * 2);
    ctx.fillStyle = '#0B0E11';
    ctx.fill();

    const bw = r * 1.5;
    const bh = 4;
    const by = -r - 12;
    const hpRatio = Math.max(0, d.hp / d.maxHp);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
    ctx.fillRect(-bw * 0.5, by, bw, bh);
    ctx.fillStyle = accent;
    ctx.fillRect(-bw * 0.5, by, bw * hpRatio, bh);

    ctx.font = '600 11px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(0, 0, 0, 0.85)';
    ctx.fillText(`${d.distanceM.toFixed(1)}m`, 1, by - 5);
    ctx.fillStyle = '#F3F5F7';
    ctx.fillText(`${d.distanceM.toFixed(1)}m`, 0, by - 6);

    ctx.restore();
  }
}

function drawPvpTargetLocks(_ctx: CanvasRenderingContext2D, _state: RenderFrameState): void {
  // Intentionally transparent so the live camera feed stays completely unobstructed;
  // hybrid AI/color person detection continues running for hit registration and reticle feedback.
}

function drawReticle(ctx: CanvasRenderingContext2D, state: RenderFrameState): void {
  const {
    width: w,
    height: h,
    weapon,
    recoil,
    reloadProgress,
    activeReloadAttempted,
    swapProgress,
    ammo,
    maxAmmo,
    hitMarker,
    target,
    isPvp,
    pvpMode,
  } = state;
  const cx = state.reticleX * w;
  const cy = state.reticleY * h;
  const spec = WEAPONS[weapon];

  let lockedOn = false;
  let critOn = false;
  let lockDistM: number | null = null;
  if (isPvp) {
    if (pvpMode === 'color_ar' && target && target.crosshairHit !== 'miss') {
      lockedOn = true;
      critOn = target.crosshairHit === 'crit';
      lockDistM = target.distanceM;
    } else if (pvpMode === 'free_duel') {
      lockedOn = true;
    }
  } else {
    for (const d of state.drones) {
      const dist = Math.hypot(state.reticleX - d.x, (state.reticleY - d.y) * 1.15);
      const cone = weapon === 'scatter' ? 0.045 : weapon === 'rifle' ? 0.014 : 0.02;
      if (dist <= d.radius + cone) {
        lockedOn = true;
        lockDistM = d.distanceM;
        if (dist <= d.radius * 0.48) critOn = true;
        break;
      }
    }
  }

  const baseColor = critOn ? '#FF5A1F' : lockedOn ? '#10D68E' : '#F3F5F7';
  const spread = (weapon === 'scatter' ? 30 : weapon === 'rifle' ? 16 : 22) + recoil * 18 + swapProgress * 16;

  ctx.save();
  ctx.translate(cx, cy);
  if (swapProgress > 0.01) {
    ctx.globalAlpha = Math.max(0.45, 1 - swapProgress * 0.45);
  }

  if (weapon === 'rifle') {
    const scopeR = Math.min(w, h) * 0.42;
    ctx.strokeStyle = 'rgba(243, 245, 247, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(0, 0, scopeR, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(243, 245, 247, 0.28)';
    ctx.lineWidth = 1;
    for (let i = -3; i <= 3; i++) {
      if (i === 0) continue;
      ctx.beginPath();
      ctx.moveTo(i * 22, -4);
      ctx.lineTo(i * 22, 4);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-4, i * 22);
      ctx.lineTo(4, i * 22);
      ctx.stroke();
    }
  }

  // Reload ring with Active Reload sweet-spot zone!
  if (reloadProgress > 0) {
    const r = 40;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.5)';
    ctx.lineWidth = 4.5;
    ctx.stroke();

    // Sweet-spot highlight band for Active Reload (press R / Reload inside zone)
    if (!activeReloadAttempted) {
      const sweetStart = -Math.PI * 0.5 + ACTIVE_RELOAD_WINDOW_START * Math.PI * 2;
      const sweetEnd = -Math.PI * 0.5 + ACTIVE_RELOAD_WINDOW_END * Math.PI * 2;
      const inZone = reloadProgress >= ACTIVE_RELOAD_WINDOW_START && reloadProgress <= ACTIVE_RELOAD_WINDOW_END;
      ctx.beginPath();
      ctx.arc(0, 0, r, sweetStart, sweetEnd);
      ctx.strokeStyle = inZone ? '#10D68E' : 'rgba(255, 255, 255, 0.85)';
      ctx.lineWidth = inZone ? 7 : 5.5;
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.arc(0, 0, r, -Math.PI * 0.5, -Math.PI * 0.5 + reloadProgress * Math.PI * 2);
    ctx.strokeStyle = '#FF5A1F';
    ctx.lineWidth = 3.2;
    ctx.stroke();
  } else if (swapProgress > 0.01) {
    ctx.beginPath();
    ctx.arc(0, 0, 38, -Math.PI * 0.5, -Math.PI * 0.5 + (1 - swapProgress) * Math.PI * 2);
    ctx.strokeStyle = '#FBBF24';
    ctx.lineWidth = 2.5;
    ctx.stroke();
  } else {
    const ammoRatio = maxAmmo > 0 ? ammo / maxAmmo : 0;
    const arcR = 38;
    const startA = Math.PI * 0.65;
    const endA = Math.PI * 1.35;
    ctx.beginPath();
    ctx.arc(0, 0, arcR, startA - Math.PI * 0.5, endA - Math.PI * 0.5);
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(
      0,
      0,
      arcR,
      startA - Math.PI * 0.5,
      startA - Math.PI * 0.5 + (endA - startA) * ammoRatio,
    );
    ctx.strokeStyle = ammoRatio <= 0.25 ? '#EF4444' : spec.beamColor;
    ctx.lineWidth = 2.5;
    ctx.stroke();
  }

  const tickLen = weapon === 'rifle' ? 18 : 11;
  const drawTicks = (stroke: string, lw: number) => {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lw;
    ctx.lineCap = 'round';
    ctx.beginPath();
    if (weapon === 'scatter') {
      ctx.arc(0, 0, spread, -0.45, 0.45);
      ctx.moveTo(Math.cos(Math.PI - 0.45) * spread, Math.sin(Math.PI - 0.45) * spread);
      ctx.arc(0, 0, spread, Math.PI - 0.45, Math.PI + 0.45);
      ctx.moveTo(Math.cos(Math.PI * 0.5 - 0.35) * spread, Math.sin(Math.PI * 0.5 - 0.35) * spread);
      ctx.arc(0, 0, spread, Math.PI * 0.5 - 0.35, Math.PI * 0.5 + 0.35);
    } else {
      ctx.moveTo(0, -spread);
      ctx.lineTo(0, -spread - tickLen);
      ctx.moveTo(0, spread);
      ctx.lineTo(0, spread + tickLen);
      ctx.moveTo(-spread, 0);
      ctx.lineTo(-spread - tickLen, 0);
      ctx.moveTo(spread, 0);
      ctx.lineTo(spread + tickLen, 0);
    }
    ctx.stroke();
  };

  drawTicks('rgba(0, 0, 0, 0.72)', 4.2);
  drawTicks(baseColor, 2.2);

  ctx.beginPath();
  ctx.arc(0, 0, lockedOn ? 3.5 : 2.6, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.75)';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(0, 0, lockedOn ? 2.5 : 1.9, 0, Math.PI * 2);
  ctx.fillStyle = baseColor;
  ctx.fill();

  if (lockDistM !== null && reloadProgress === 0) {
    ctx.font = '600 11px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(0, 0, 0, 0.8)';
    ctx.fillText(`${lockDistM.toFixed(1)}m`, 1, 56);
    ctx.fillStyle = baseColor;
    ctx.fillText(`${lockDistM.toFixed(1)}m`, 0, 55);
  }

  if (hitMarker.active > 0) {
    const a = Math.min(1, hitMarker.active);
    const gap = 8 + (1 - a) * 6;
    const len = hitMarker.quality === 'crit' ? 14 : 10;
    const hmColor = hitMarker.blocked
      ? `rgba(56, 189, 248, ${a})`
      : hitMarker.quality === 'crit'
        ? `rgba(255, 90, 31, ${a})`
        : `rgba(255, 255, 255, ${a})`;
    ctx.strokeStyle = `rgba(0, 0, 0, ${a * 0.75})`;
    ctx.lineWidth = hitMarker.quality === 'crit' ? 5 : 4;
    ctx.beginPath();
    ctx.moveTo(-gap, -gap);
    ctx.lineTo(-gap - len, -gap - len);
    ctx.moveTo(gap, -gap);
    ctx.lineTo(gap + len, -gap - len);
    ctx.moveTo(-gap, gap);
    ctx.lineTo(-gap - len, gap + len);
    ctx.moveTo(gap, gap);
    ctx.lineTo(gap + len, gap + len);
    ctx.stroke();

    ctx.strokeStyle = hmColor;
    ctx.lineWidth = hitMarker.quality === 'crit' ? 3 : 2.2;
    ctx.stroke();
  }

  ctx.restore();
}

function drawShieldOverlay(ctx: CanvasRenderingContext2D, w: number, h: number, progress: number): void {
  const alpha = Math.min(1, progress * 3) * 0.24;
  const edgeAlpha = Math.min(1, progress * 3) * 0.65;

  const grad = ctx.createRadialGradient(w * 0.5, h * 0.5, Math.min(w, h) * 0.2, w * 0.5, h * 0.5, Math.max(w, h) * 0.7);
  grad.addColorStop(0, 'rgba(16, 214, 142, 0)');
  grad.addColorStop(0.75, `rgba(16, 214, 142, ${alpha * 0.4})`);
  grad.addColorStop(1, `rgba(16, 214, 142, ${alpha * 1.4})`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  ctx.save();
  ctx.strokeStyle = `rgba(16, 214, 142, ${edgeAlpha})`;
  ctx.lineWidth = 3;
  ctx.strokeRect(8, 8, w - 16, h - 16);
  ctx.restore();
}

function drawBeamsAndParticles(ctx: CanvasRenderingContext2D, state: RenderFrameState): void {
  const { width: w, height: h, beams, particles, callouts } = state;

  for (const b of beams) {
    const t = Math.max(0, b.life / b.maxLife);
    ctx.save();
    ctx.lineCap = 'round';
    ctx.globalAlpha = t * 0.55;
    ctx.strokeStyle = b.color;
    ctx.lineWidth = b.width * 2.8 * t;
    ctx.beginPath();
    ctx.moveTo(b.fromX * w, b.fromY * h);
    ctx.lineTo(b.toX * w, b.toY * h);
    ctx.stroke();

    ctx.globalAlpha = t * 0.95;
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = Math.max(1.2, b.width * 0.85 * t);
    ctx.stroke();
    ctx.restore();
  }

  for (const p of particles) {
    const t = Math.max(0, p.life / p.maxLife);
    ctx.save();
    ctx.globalAlpha = t;
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x * w, p.y * h, Math.max(1, p.size * t), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  for (const c of callouts) {
    const t = Math.max(0, c.life / c.maxLife);
    ctx.save();
    ctx.globalAlpha = Math.min(1, t * 1.4);
    ctx.font = `700 ${Math.round(18 * c.scale)}px "Barlow Condensed", sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(0, 0, 0, 0.85)';
    ctx.fillText(c.text, c.x * w + 1, c.y * h + 1);
    ctx.fillStyle = c.color;
    ctx.fillText(c.text, c.x * w, c.y * h);
    ctx.restore();
  }
}

function drawMuzzleFlares(ctx: CanvasRenderingContext2D, state: RenderFrameState): void {
  const flares = state.flares;
  if (!flares || flares.length === 0) return;
  const { width: w, height: h } = state;

  for (const f of flares) {
    const t = Math.max(0, Math.min(1, f.life / f.maxLife));
    const intensity = Math.pow(t, 0.55);
    const px = f.x * w;
    const py = f.y * h;

    const baseR =
      f.weapon === 'rifle'
        ? 64
        : f.weapon === 'scatter'
          ? 54
          : f.weapon === 'carbine'
            ? 40
            : f.weapon === 'smg'
              ? 28
              : 32;
    const radius = baseR * f.scale * (0.65 + intensity * 0.65);

    ctx.save();
    ctx.translate(px, py);
    if (f.isEdge && typeof f.angleRad === 'number') {
      ctx.rotate(f.angleRad);
    }

    // Soft glowing outer halo matched to weapon caliber color
    const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, radius);
    grad.addColorStop(0, `rgba(255, 255, 255, ${0.95 * intensity})`);
    grad.addColorStop(0.28, f.color);
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.globalAlpha = intensity * 0.92;
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.fill();

    // Weapon-characteristic starburst spikes
    const spikes = f.weapon === 'scatter' ? 9 : f.weapon === 'rifle' ? 6 : 5;
    ctx.globalAlpha = intensity;
    ctx.fillStyle = '#FFFFFF';
    for (let i = 0; i < spikes; i++) {
      const ang = f.seed + (i * Math.PI * 2) / spikes;
      const len = radius * (i % 2 === 0 ? 1.18 : 0.78);
      const wid = Math.max(2, radius * 0.14);
      ctx.save();
      ctx.rotate(ang);
      ctx.beginPath();
      ctx.moveTo(0, -wid * 0.5);
      ctx.lineTo(len, 0);
      ctx.lineTo(0, wid * 0.5);
      ctx.lineTo(-wid * 0.4, 0);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // Subtle dissipating smoke halo near end of flash
    if (t < 0.72) {
      ctx.globalAlpha = (1 - t / 0.72) * 0.24;
      ctx.fillStyle = '#D5DCE4';
      ctx.beginPath();
      ctx.arc(0, -radius * 0.15, radius * 0.55, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }
}

function drawOpponentScopeGlints(ctx: CanvasRenderingContext2D, state: RenderFrameState): void {
  if (!state.isPvp || !state.opponentOptics || state.opponentOptics.length === 0) return;
  const { width: w, height: h, nowMs } = state;

  for (const op of state.opponentOptics) {
    if (!op.adsActive) continue;
    const spec = WEAPONS[op.weapon];
    if (spec.opticType === 'none') continue;
    const t = state.allTargets.find((cand) => cand.id === op.playerId && cand.locked);
    if (!t) continue;

    const gx = (t.cx + t.w * 0.03) * w;
    const gy = (t.y + t.h * 0.22) * h;
    const pulse = 0.85 + 0.15 * Math.sin(nowMs * 0.015);
    const isSniper = spec.opticType === 'sniper';
    const r = (isSniper ? 26 : 14) * pulse;

    ctx.save();
    ctx.translate(gx, gy);
    const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
    grad.addColorStop(0, 'rgba(255, 255, 255, 0.98)');
    grad.addColorStop(0.25, isSniper ? 'rgba(186, 230, 253, 0.85)' : 'rgba(255, 190, 140, 0.65)');
    grad.addColorStop(1, 'rgba(186, 230, 253, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();

    // Horizontal & vertical optical flare streak
    ctx.strokeStyle = isSniper ? 'rgba(224, 242, 254, 0.92)' : 'rgba(255, 235, 210, 0.7)';
    ctx.lineWidth = isSniper ? 2.2 : 1.4;
    ctx.beginPath();
    ctx.moveTo(-r * 1.45, 0);
    ctx.lineTo(r * 1.45, 0);
    ctx.moveTo(0, -r * 0.85);
    ctx.lineTo(0, r * 0.85);
    ctx.stroke();
    ctx.restore();
  }
}

export function renderArFrame(ctx: CanvasRenderingContext2D, state: RenderFrameState): void {
  const { width: w, height: h } = state;
  ctx.clearRect(0, 0, w, h);

  if (state.simulatedArena) {
    drawSimulatedArenaBackground(ctx, w, h, state.lookOffsetX, state.lookOffsetY);
  }

  ctx.save();
  ctx.translate(state.shakeX, state.shakeY);

  if (state.isPvp) {
    drawPvpTargetLocks(ctx, state);
    drawOpponentScopeGlints(ctx, state);
  } else {
    drawArDrones(ctx, state);
  }

  drawMuzzleFlares(ctx, state);
  drawBeamsAndParticles(ctx, state);

  // First-person articulated tactical hands & weapon right over the camera feed!
  if (state.showViewmodel !== false) {
    drawFirstPersonViewmodel(ctx, {
      width: w,
      height: h,
      nowMs: state.nowMs,
      weapon: state.weapon,
      recoil: state.recoil,
      muzzleFlash: state.muzzleFlash,
      reloadProgress: state.reloadProgress,
      swapProgress: state.swapProgress,
      timeSinceShotSec: state.timeSinceShotSec,
      swayX: state.lookOffsetX,
      swayY: state.lookOffsetY,
      reticleX: state.reticleX,
      reticleY: state.reticleY,
    });
  }

  if (!state.adsActive) {
    drawReticle(ctx, state);
  }

  // Directional incoming damage arcs (CoD/Valorant style curved crimson chevrons)
  if (state.damageArcs && state.damageArcs.length > 0) {
    const arcR = Math.min(w, h) * 0.255;
    for (const arc of state.damageArcs) {
      const t = Math.max(0, Math.min(1, arc.life / arc.maxLife));
      const alpha = Math.pow(t, 0.72) * 0.92;
      const halfSpan = 0.42;
      ctx.save();
      ctx.translate(w * 0.5, h * 0.5);
      ctx.rotate(arc.angleRad);
      ctx.beginPath();
      ctx.arc(0, 0, arcR + 10, -halfSpan, halfSpan, false);
      ctx.arc(0, 0, arcR - 4, halfSpan, -halfSpan, true);
      ctx.closePath();
      ctx.fillStyle = `rgba(255, 42, 42, ${alpha})`;
      ctx.fill();

      // Bright inner core pointing sharply toward the shooter's direction
      ctx.beginPath();
      ctx.moveTo(arcR + 16, 0);
      ctx.lineTo(arcR + 6, -9);
      ctx.lineTo(arcR + 6, 9);
      ctx.closePath();
      ctx.fillStyle = `rgba(255, 210, 195, ${alpha * 0.85})`;
      ctx.fill();
      ctx.restore();
    }
  }

  ctx.restore();

  if (state.shieldActive) {
    drawShieldOverlay(ctx, w, h, state.shieldProgress);
  }

  const hpVal = state.hp ?? 100;
  const maxHpVal = Math.max(1, state.maxHp ?? 100);
  const isAlive = state.alive !== false && hpVal > 0;
  const hpRatio = Math.max(0, Math.min(1, hpVal / maxHpVal));
  const injury = 1 - hpRatio;

  if (!isAlive) {
    // Full-screen intense crimson red screen upon elimination/death
    const pulse = 0.06 * Math.sin(state.nowMs * 0.004);
    ctx.fillStyle = `rgba(148, 12, 16, ${0.84 + pulse})`;
    ctx.fillRect(0, 0, w, h);
    const deadGrad = ctx.createRadialGradient(
      w * 0.5,
      h * 0.5,
      Math.min(w, h) * 0.1,
      w * 0.5,
      h * 0.5,
      Math.max(w, h) * 0.72,
    );
    deadGrad.addColorStop(0, 'rgba(200, 18, 24, 0.25)');
    deadGrad.addColorStop(1, 'rgba(72, 4, 8, 0.85)');
    ctx.fillStyle = deadGrad;
    ctx.fillRect(0, 0, w, h);
  } else {
    // Persistent damage-proportional red vignette that clears as HP recovers
    const lowHpBase = injury > 0.06 ? Math.pow(injury, 0.88) * 0.74 : 0;
    const heartbeat =
      hpRatio < 0.42
        ? Math.max(0, Math.sin(state.nowMs * (0.006 + (0.42 - hpRatio) * 0.014))) * (0.42 - hpRatio) * 0.55
        : 0;
    const impactBoost = state.damageFlash * 0.55;
    const redAlpha = Math.min(0.92, Math.max(lowHpBase + heartbeat, impactBoost) + impactBoost * 0.35);

    if (redAlpha > 0.02) {
      const innerR = Math.min(w, h) * Math.max(0.06, 0.34 - injury * 0.22);
      const outerR = Math.max(w, h) * 0.68;
      const grad = ctx.createRadialGradient(w * 0.5, h * 0.5, innerR, w * 0.5, h * 0.5, outerR);
      grad.addColorStop(0, `rgba(180, 16, 22, ${Math.max(0, (injury - 0.55) * 0.38)})`);
      grad.addColorStop(0.55, `rgba(195, 22, 26, ${redAlpha * 0.42})`);
      grad.addColorStop(1, `rgba(155, 8, 12, ${redAlpha})`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
    }

    // Subtle soft emerald edge glow while recovering HP out of combat
    if (state.regenerating && hpRatio < 0.99) {
      const healPulse = 0.08 + 0.04 * Math.sin(state.nowMs * 0.006);
      const hGrad = ctx.createRadialGradient(
        w * 0.5,
        h * 0.5,
        Math.min(w, h) * 0.38,
        w * 0.5,
        h * 0.5,
        Math.max(w, h) * 0.7,
      );
      hGrad.addColorStop(0, 'rgba(16, 214, 142, 0)');
      hGrad.addColorStop(1, `rgba(16, 214, 142, ${healPulse})`);
      ctx.fillStyle = hGrad;
      ctx.fillRect(0, 0, w, h);
    }
  }
}
