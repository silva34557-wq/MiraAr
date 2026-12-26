import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Crosshair,
  Infinity as InfinityIcon,
  RotateCcw,
  ScanEye,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { WeaponId } from '../shared/protocol';
import {
  WEAPON_LIST,
  WEAPONS,
  ACTIVE_RELOAD_WINDOW_START,
  ACTIVE_RELOAD_WINDOW_END,
  ACTIVE_RELOAD_PENALTY_MS,
  computeDistanceFalloff,
  createFullAmmoMap,
} from '../shared/protocol';
import { soundEngine } from '../game/audio';
import { WeaponStageCanvas, type WeaponStageHandle } from './WeaponStageCanvas';
import { OpticOverlay } from './OpticOverlay';
import type { WeaponStageInputState } from '../game/weaponStage3d';
import { drawSimulatedArenaBackground, type BeamEffect, type FloatingCallout, type ParticleEffect } from '../game/arRenderer';
import { useCamera } from '../hooks/useCamera';

interface WeaponRangeProps {
  muted: boolean;
  onToggleMute: () => void;
  onBack: () => void;
}

const DISTANCES = [3, 8, 15, 25] as const;

interface RangeTargetGeometry {
  scale: number;
  cx: number;
  cy: number;
  torsoW: number;
  torsoH: number;
  torsoTop: number;
  shoulderY: number;
  headR: number;
  headCY: number;
}

/**
 * Computes anatomical human target proportions scaled from minDim so the dummy
 * keeps natural silhouette proportions in both portrait phones and landscape screens.
 */
function getRangeTargetGeometry(w: number, h: number, dist: number, zoom = 1): RangeTargetGeometry {
  const baseScale = dist === 3 ? 1.15 : dist === 8 ? 0.84 : dist === 15 ? 0.55 : 0.36;
  const scale = baseScale * zoom;
  const minDim = Math.min(w, h);
  const cx = w * 0.5;
  const cy = h * 0.485;
  const torsoW = minDim * 0.28 * scale;
  const torsoH = minDim * 0.34 * scale;
  const torsoTop = cy - torsoH * 0.46;
  const shoulderY = torsoTop + torsoH * 0.14;
  const headR = minDim * 0.08 * scale;
  const headCY = torsoTop - headR * 1.18;
  return { scale, cx, cy, torsoW, torsoH, torsoTop, shoulderY, headR, headCY };
}

export function WeaponRange({ muted, onToggleMute, onBack }: WeaponRangeProps) {
  const [weapon, setWeapon] = useState<WeaponId>('pulse');
  const [distanceM, setDistanceM] = useState<number>(8);
  const [infiniteAmmo, setInfiniteAmmo] = useState<boolean>(false);
  const [ammoByWeapon, setAmmoByWeapon] = useState<Record<WeaponId, number>>(() => createFullAmmoMap());
  const [lastDamage, setLastDamage] = useState<number>(0);
  const [totalDamage, setTotalDamage] = useState<number>(0);
  const [shotsFired, setShotsFired] = useState<number>(0);
  const [adsActive, setAdsActive] = useState<boolean>(false);
  const [highZoom, setHighZoom] = useState<boolean>(false);
  const [reloadState, setReloadState] = useState<{ active: boolean; progress: number; attempted: boolean }>({
    active: false,
    progress: 0,
    attempted: false,
  });

  const camera = useCamera();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<WeaponStageHandle | null>(null);
  const weaponRef = useRef<WeaponId>(weapon);
  weaponRef.current = weapon;
  const distanceRef = useRef(distanceM);
  distanceRef.current = distanceM;
  const infiniteRef = useRef(infiniteAmmo);
  infiniteRef.current = infiniteAmmo;
  const ammoRef = useRef<Record<WeaponId, number>>(ammoByWeapon);
  const fireHeldRef = useRef(false);
  const lastShotAtRef = useRef(0);
  const reloadStartRef = useRef(0);
  const reloadEndRef = useRef(0);
  const reloadDurRef = useRef(0);
  const reloadWeaponRef = useRef<WeaponId | null>(null);
  const reloadAttemptedRef = useRef(false);
  const swapEndRef = useRef(0);
  const targetHitFlashRef = useRef(0);
  const recoilRef = useRef(0);
  const shakeRef = useRef(0);
  const muzzleFlashRef = useRef(0);
  const reticleRef = useRef({ x: 0.5, y: 0.44 });
  const beamsRef = useRef<BeamEffect[]>([]);
  const particlesRef = useRef<ParticleEffect[]>([]);
  const calloutsRef = useRef<FloatingCallout[]>([]);
  const isSimulatedRef = useRef(camera.isSimulated);
  isSimulatedRef.current = camera.isSimulated;
  const gyroBaseRef = useRef<{ beta: number; gamma: number } | null>(null);
  const gyroSwayRef = useRef({ x: 0, y: 0 });
  const adsActiveRef = useRef(adsActive);
  adsActiveRef.current = adsActive;
  const highZoomRef = useRef(highZoom);
  highZoomRef.current = highZoom;

  const activeSpec = WEAPONS[weapon];
  const adsAllowed = activeSpec.opticType !== 'none';
  const effectiveAds = adsActive && adsAllowed;
  const targetZoom = effectiveAds
    ? highZoom && activeSpec.adsZoomHigh
      ? activeSpec.adsZoomHigh
      : activeSpec.adsZoom
    : activeSpec.zoom;
  const targetZoomRef = useRef(targetZoom);
  targetZoomRef.current = targetZoom;

  useEffect(() => {
    if (!camera.isSimulated && camera.status === 'active') {
      void camera.applyOpticalZoom(targetZoom);
    }
  }, [targetZoom, camera.isSimulated, camera.status, camera.applyOpticalZoom]);

  const getWeaponStageState = useCallback((): WeaponStageInputState => {
    const now = Date.now();
    const wId = weaponRef.current;
    const spec = WEAPONS[wId];
    return {
      weapon: wId,
      reloadProgress:
        reloadEndRef.current > now && reloadDurRef.current > 0
          ? Math.max(0, Math.min(1, (now - reloadStartRef.current) / reloadDurRef.current))
          : 0,
      swapProgress:
        swapEndRef.current > now ? Math.max(0, Math.min(1, (swapEndRef.current - now) / spec.drawMs)) : 0,
      timeSinceShotSec: (now - lastShotAtRef.current) / 1000,
      reticleX: reticleRef.current.x,
      reticleY: reticleRef.current.y,
      swayX: gyroSwayRef.current.x,
      swayY: gyroSwayRef.current.y,
      adsActive: adsActiveRef.current && spec.opticType !== 'none',
      videoEl: isSimulatedRef.current ? null : camera.videoRef.current,
    };
  }, [camera.videoRef]);

  useEffect(() => {
    void camera.startCamera();
    return () => {
      fireHeldRef.current = false;
      soundEngine.cancelReloadSounds();
      camera.stopCamera();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Gentle mobile gyroscope parallax so tilting the phone physically turns the weapon
  useEffect(() => {
    gyroBaseRef.current = null;
    const onOrient = (ev: DeviceOrientationEvent) => {
      if (ev.beta === null || ev.gamma === null) return;
      if (!gyroBaseRef.current) {
        gyroBaseRef.current = { beta: ev.beta, gamma: ev.gamma };
        return;
      }
      const dGamma = ev.gamma - gyroBaseRef.current.gamma;
      const dBeta = ev.beta - gyroBaseRef.current.beta;
      gyroSwayRef.current = {
        x: Math.max(-0.6, Math.min(0.6, dGamma * 0.022)),
        y: Math.max(-0.5, Math.min(0.5, -dBeta * 0.018)),
      };
    };
    window.addEventListener('deviceorientation', onOrient);
    return () => window.removeEventListener('deviceorientation', onOrient);
  }, []);

  const clearReload = useCallback(() => {
    reloadStartRef.current = 0;
    reloadEndRef.current = 0;
    reloadDurRef.current = 0;
    reloadWeaponRef.current = null;
    reloadAttemptedRef.current = false;
    setReloadState({ active: false, progress: 0, attempted: false });
  }, []);

  const startReload = useCallback(() => {
    const now = Date.now();
    const wId = weaponRef.current;
    const spec = WEAPONS[wId];

    // Active reload check if already reloading
    if (reloadEndRef.current > now) {
      if (reloadAttemptedRef.current || reloadDurRef.current <= 0) return;
      const prog = (now - reloadStartRef.current) / reloadDurRef.current;
      if (prog < 0.18) return;
      reloadAttemptedRef.current = true;
      if (prog >= ACTIVE_RELOAD_WINDOW_START && prog <= ACTIVE_RELOAD_WINDOW_END) {
        const rw = reloadWeaponRef.current ?? wId;
        ammoRef.current = { ...ammoRef.current, [rw]: WEAPONS[rw].magazineSize };
        setAmmoByWeapon({ ...ammoRef.current });
        clearReload();
        soundEngine.playActiveReloadSuccess();
        calloutsRef.current.push({
          x: 0.5,
          y: 0.3,
          vy: -0.07,
          text: 'RECARGA PERFEITA',
          color: '#10D68E',
          life: 0.78,
          maxLife: 0.78,
          scale: 1.15,
        });
      } else {
        reloadEndRef.current += ACTIVE_RELOAD_PENALTY_MS;
        reloadDurRef.current += ACTIVE_RELOAD_PENALTY_MS;
        soundEngine.playActiveReloadFail();
        calloutsRef.current.push({
          x: 0.5,
          y: 0.3,
          vy: -0.05,
          text: 'ATRASO',
          color: '#EF4444',
          life: 0.6,
          maxLife: 0.6,
          scale: 1,
        });
      }
      return;
    }

    const curAmmo = ammoRef.current[wId] ?? spec.magazineSize;
    if (curAmmo >= spec.magazineSize) return;
    const dur = curAmmo > 0 ? spec.tacticalReloadMs : spec.reloadMs;
    reloadWeaponRef.current = wId;
    reloadStartRef.current = now;
    reloadDurRef.current = dur;
    reloadEndRef.current = now + dur;
    reloadAttemptedRef.current = false;
    soundEngine.playReload(wId, dur);
    setReloadState({ active: true, progress: 0, attempted: false });
  }, [clearReload]);

  const selectWeapon = useCallback(
    (next: WeaponId) => {
      soundEngine.unlock();
      if (next === weaponRef.current) return;
      clearReload();
      soundEngine.playWeaponSwap();
      weaponRef.current = next;
      setWeapon(next);
      setHighZoom(false);
      if (WEAPONS[next].opticType === 'none') {
        setAdsActive(false);
      }
      swapEndRef.current = Date.now() + WEAPONS[next].drawMs;
    },
    [clearReload],
  );

  const fire = useCallback((aimX?: number, aimY?: number) => {
    soundEngine.unlock();
    const now = Date.now();
    const wId = weaponRef.current;
    const spec = WEAPONS[wId];

    if (swapEndRef.current > now) return;
    if (reloadEndRef.current > now) return;

    const curAmmo = ammoRef.current[wId] ?? spec.magazineSize;
    if (!infiniteRef.current && curAmmo <= 0) {
      startReload();
      return;
    }
    if (now - lastShotAtRef.current < spec.fireIntervalMs) return;

    lastShotAtRef.current = now;
    soundEngine.playShot(wId);
    stageRef.current?.triggerShot(wId);
    muzzleFlashRef.current = 1;
    recoilRef.current = Math.min(1, spec.recoilKick * 0.72);
    shakeRef.current = Math.max(shakeRef.current, spec.recoilKick * 5.2);
    setShotsFired((s) => s + 1);

    if (!infiniteRef.current) {
      const nextAmmo = Math.max(0, curAmmo - 1);
      ammoRef.current = { ...ammoRef.current, [wId]: nextAmmo };
      setAmmoByWeapon({ ...ammoRef.current });
      soundEngine.playLowAmmoTick(nextAmmo, spec.magazineSize);
      if (nextAmmo === 0) {
        window.setTimeout(() => startReload(), 110);
      }
    }

    const isAds = adsActiveRef.current && spec.opticType !== 'none';
    const tx = isAds ? 0.5 : (aimX ?? reticleRef.current.x);
    const ty = isAds ? 0.485 : (aimY ?? reticleRef.current.y);
    const canvas = canvasRef.current;
    const cw = canvas?.clientWidth || 1280;
    const ch = canvas?.clientHeight || 720;
    const origin = isAds
      ? { x: 0.5, y: 0.56 }
      : (stageRef.current?.getMuzzleNormalized() ?? { x: 0.56, y: 0.6 });

    // Hit check uses the exact same minDim geometry & optical zoom rendered on canvas
    const dist = distanceRef.current;
    const geo = getRangeTargetGeometry(cw, ch, dist, isAds ? targetZoomRef.current / Math.max(1, spec.zoom) : 1);
    const dummyCX = geo.cx / cw;
    const headCY = geo.headCY / ch;

    let pelletsHit = 0;
    let isCrit = false;
    const spreadMult = isAds ? 0.35 : 1;
    for (let i = 0; i < spec.pellets; i++) {
      const sx = i === 0 ? 0 : (Math.random() - 0.5) * spec.spread * spreadMult * (dist / 8 + 0.55);
      const sy = i === 0 ? 0 : (Math.random() - 0.5) * spec.spread * spreadMult * (dist / 8 + 0.55);
      const px = tx + sx;
      const py = ty + sy;
      const pxs = px * cw;
      const pys = py * ch;

      beamsRef.current.push({
        fromX: origin.x,
        fromY: origin.y,
        toX: px,
        toY: py,
        color: spec.beamColor,
        life: wId === 'rifle' ? 0.24 : 0.12,
        maxLife: wId === 'rifle' ? 0.24 : 0.12,
        width: wId === 'rifle' ? 4.5 : 3,
      });

      const hitHead = Math.hypot(pxs - geo.cx, pys - geo.headCY) <= geo.headR * 1.06;
      const hitBody =
        Math.abs(pxs - geo.cx) <= geo.torsoW * 0.52 &&
        pys >= geo.torsoTop &&
        pys <= geo.torsoTop + geo.torsoH;
      if (hitHead || hitBody) {
        pelletsHit++;
        if (hitHead) isCrit = true;
        for (let k = 0; k < (isCrit ? 5 : 3); k++) {
          const ang = Math.random() * Math.PI * 2;
          const spd = 0.12 + Math.random() * 0.24;
          particlesRef.current.push({
            x: px,
            y: py,
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd,
            size: 2.5 + Math.random() * 3,
            color: hitHead ? '#FF5A1F' : '#FDE68A',
            life: 0.28 + Math.random() * 0.18,
            maxLife: 0.46,
          });
        }
      }
    }

    if (pelletsHit > 0) {
      const falloff = computeDistanceFalloff(wId, dist);
      if (falloff <= 0) {
        calloutsRef.current.push({
          x: dummyCX,
          y: headCY - 0.05,
          vy: -0.07,
          text: `FORA DE ALCANCE (${dist}m > ${spec.maxRangeM}m)`,
          color: '#9AA5B1',
          life: 0.9,
          maxLife: 0.9,
          scale: 0.92,
        });
      } else {
        const dmg = Math.max(3, Math.round(spec.damage * pelletsHit * (isCrit ? spec.critMultiplier : 1) * falloff));
        targetHitFlashRef.current = 1;
        setLastDamage(dmg);
        setTotalDamage((d) => d + dmg);
        soundEngine.playHitMarker(isCrit);
        calloutsRef.current.push({
          x: dummyCX + (Math.random() - 0.5) * 0.04,
          y: isCrit ? headCY - 0.05 : geo.cy / ch - 0.06,
          vy: -0.09,
          text: isCrit ? `CRÍTICO -${dmg}` : `-${dmg}`,
          color: isCrit ? '#FF5A1F' : '#FFFFFF',
          life: 0.78,
          maxLife: 0.78,
          scale: isCrit ? 1.25 : 1.05,
        });
      }
    }
  }, [startReload]);

  // Isolated 60fps loop for viewmodel + test target + beams
  useEffect(() => {
    let rafId = 0;
    let lastTs = performance.now();
    let syncTimer = 0;

    const frame = (ts: number) => {
      rafId = window.requestAnimationFrame(frame);
      const dt = Math.min((ts - lastTs) / 1000, 0.05);
      lastTs = ts;
      const now = Date.now();

      if (fireHeldRef.current && WEAPONS[weaponRef.current].automatic) {
        fire();
      }

      if (reloadEndRef.current > 0 && now >= reloadEndRef.current) {
        const rw = reloadWeaponRef.current ?? weaponRef.current;
        ammoRef.current = { ...ammoRef.current, [rw]: WEAPONS[rw].magazineSize };
        setAmmoByWeapon({ ...ammoRef.current });
        soundEngine.playReloadComplete();
        clearReload();
      }

      recoilRef.current = Math.max(0, recoilRef.current - dt * 6.2);
      shakeRef.current = Math.max(0, shakeRef.current - dt * 28);
      muzzleFlashRef.current = Math.max(0, muzzleFlashRef.current - dt * 12);
      targetHitFlashRef.current = Math.max(0, targetHitFlashRef.current - dt * 6);

      for (let i = beamsRef.current.length - 1; i >= 0; i--) {
        beamsRef.current[i].life -= dt;
        if (beamsRef.current[i].life <= 0) beamsRef.current.splice(i, 1);
      }
      for (let i = particlesRef.current.length - 1; i >= 0; i--) {
        const p = particlesRef.current[i];
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.life -= dt;
        if (p.life <= 0) particlesRef.current.splice(i, 1);
      }
      for (let i = calloutsRef.current.length - 1; i >= 0; i--) {
        const c = calloutsRef.current[i];
        c.y += c.vy * dt;
        c.life -= dt;
        if (c.life <= 0) calloutsRef.current.splice(i, 1);
      }

      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      if (isSimulatedRef.current) {
        drawSimulatedArenaBackground(ctx, w, h, 0, 0);
      }

      const shakeX = shakeRef.current > 0.2 ? (Math.random() - 0.5) * shakeRef.current * 2 : 0;
      const shakeY = shakeRef.current > 0.2 ? (Math.random() - 0.5) * shakeRef.current * 2 : 0;

      ctx.save();
      ctx.translate(shakeX, shakeY);

      // Draw anatomically proportioned tactical silhouette dummy scaled by distance & active ADS zoom
      const dist = distanceRef.current;
      const curSpec = WEAPONS[weaponRef.current];
      const isAdsFrame = adsActiveRef.current && curSpec.opticType !== 'none';
      const visualZoom = isAdsFrame ? targetZoomRef.current / Math.max(1, curSpec.zoom) : 1;
      const geo = getRangeTargetGeometry(w, h, dist, visualZoom);
      const flash = targetHitFlashRef.current;

      ctx.save();
      const halfW = geo.torsoW * 0.5;
      const chestBottom = geo.torsoTop + geo.torsoH;
      const neckHalfW = geo.headR * 0.4;

      // Support post extending below torso
      ctx.fillStyle = 'rgba(20, 25, 31, 0.72)';
      ctx.fillRect(geo.cx - geo.torsoW * 0.07, chestBottom - 4, geo.torsoW * 0.14, geo.torsoH * 0.36);

      // Shoulders & torso tactical cardboard/steel silhouette
      ctx.beginPath();
      ctx.moveTo(geo.cx - neckHalfW, geo.headCY + geo.headR * 0.86);
      ctx.lineTo(geo.cx - halfW * 0.82, geo.torsoTop + 2);
      ctx.quadraticCurveTo(geo.cx - halfW, geo.torsoTop + 8, geo.cx - halfW, geo.shoulderY + 8);
      ctx.lineTo(geo.cx - halfW * 0.84, chestBottom - 10);
      ctx.quadraticCurveTo(geo.cx - halfW * 0.8, chestBottom, geo.cx - halfW * 0.62, chestBottom);
      ctx.lineTo(geo.cx + halfW * 0.62, chestBottom);
      ctx.quadraticCurveTo(geo.cx + halfW * 0.8, chestBottom, geo.cx + halfW * 0.84, chestBottom - 10);
      ctx.lineTo(geo.cx + halfW, geo.shoulderY + 8);
      ctx.quadraticCurveTo(geo.cx + halfW, geo.torsoTop + 8, geo.cx + halfW * 0.82, geo.torsoTop + 2);
      ctx.lineTo(geo.cx + neckHalfW, geo.headCY + geo.headR * 0.86);
      ctx.closePath();

      ctx.fillStyle = flash > 0.15 ? 'rgba(255, 255, 255, 0.85)' : 'rgba(18, 24, 30, 0.86)';
      ctx.fill();
      ctx.strokeStyle = flash > 0.15 ? '#FF5A1F' : 'rgba(243, 245, 247, 0.8)';
      ctx.lineWidth = 2.4;
      ctx.stroke();

      // Head critical zone
      ctx.beginPath();
      ctx.arc(geo.cx, geo.headCY, geo.headR, 0, Math.PI * 2);
      ctx.fillStyle = flash > 0.15 ? '#FF5A1F' : 'rgba(255, 90, 31, 0.25)';
      ctx.fill();
      ctx.strokeStyle = '#FF5A1F';
      ctx.lineWidth = 2.5;
      ctx.stroke();

      // Subtle inner head cross ring
      ctx.beginPath();
      ctx.arc(geo.cx, geo.headCY, geo.headR * 0.42, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255, 90, 31, 0.65)';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      // Bullseye scoring rings on chest
      const chestCenterY = geo.torsoTop + geo.torsoH * 0.42;
      ctx.strokeStyle = 'rgba(243, 245, 247, 0.5)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(geo.cx, chestCenterY, geo.torsoW * 0.3, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(geo.cx, chestCenterY, geo.torsoW * 0.14, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(geo.cx, chestCenterY, Math.max(2.5, geo.torsoW * 0.03), 0, Math.PI * 2);
      ctx.fillStyle = '#FF5A1F';
      ctx.fill();

      // Distance tag above dummy
      ctx.font = '600 12px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(0, 0, 0, 0.85)';
      ctx.fillText(`ALVO · ${dist}m`, geo.cx + 1, geo.headCY - geo.headR - 9);
      ctx.fillStyle = '#F3F5F7';
      ctx.fillText(`ALVO · ${dist}m`, geo.cx, geo.headCY - geo.headR - 10);
      ctx.restore();

      // Beams
      for (const b of beamsRef.current) {
        const t = Math.max(0, b.life / b.maxLife);
        ctx.save();
        ctx.globalAlpha = t * 0.85;
        ctx.strokeStyle = b.color;
        ctx.lineWidth = b.width * t;
        ctx.beginPath();
        ctx.moveTo(b.fromX * w, b.fromY * h);
        ctx.lineTo(b.toX * w, b.toY * h);
        ctx.stroke();
        ctx.restore();
      }

      // Sparks
      for (const p of particlesRef.current) {
        const t = Math.max(0, p.life / p.maxLife);
        ctx.save();
        ctx.globalAlpha = t;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x * w, p.y * h, Math.max(1, p.size * t), 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Floating damage callouts
      for (const c of calloutsRef.current) {
        const t = Math.max(0, c.life / c.maxLife);
        ctx.save();
        ctx.globalAlpha = Math.min(1, t * 1.4);
        ctx.font = `700 ${Math.round(20 * c.scale)}px "Barlow Condensed", sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillStyle = 'rgba(0,0,0,0.85)';
        ctx.fillText(c.text, c.x * w + 1, c.y * h + 1);
        ctx.fillStyle = c.color;
        ctx.fillText(c.text, c.x * w, c.y * h);
        ctx.restore();
      }

      const reloadProg =
        reloadEndRef.current > now && reloadDurRef.current > 0
          ? Math.max(0, Math.min(1, (now - reloadStartRef.current) / reloadDurRef.current))
          : 0;

      // Crosshair (hidden during ADS since OpticOverlay draws reflex/Mil-Dot reticle)
      if (!isAdsFrame) {
        const rx = reticleRef.current.x * w;
        const ry = reticleRef.current.y * h;
        ctx.save();
        ctx.translate(rx, ry);
        if (reloadProg > 0) {
          const r = 36;
          ctx.beginPath();
          ctx.arc(0, 0, r, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(0,0,0,0.5)';
          ctx.lineWidth = 4;
          ctx.stroke();
          if (!reloadAttemptedRef.current) {
            ctx.beginPath();
            ctx.arc(0, 0, r, -Math.PI * 0.5 + ACTIVE_RELOAD_WINDOW_START * Math.PI * 2, -Math.PI * 0.5 + ACTIVE_RELOAD_WINDOW_END * Math.PI * 2);
            ctx.strokeStyle = reloadProg >= ACTIVE_RELOAD_WINDOW_START && reloadProg <= ACTIVE_RELOAD_WINDOW_END ? '#10D68E' : '#FFFFFF';
            ctx.lineWidth = 6;
            ctx.stroke();
          }
          ctx.beginPath();
          ctx.arc(0, 0, r, -Math.PI * 0.5, -Math.PI * 0.5 + reloadProg * Math.PI * 2);
          ctx.strokeStyle = '#FF5A1F';
          ctx.lineWidth = 3;
          ctx.stroke();
        }
        ctx.strokeStyle = '#F3F5F7';
        ctx.lineWidth = 2;
        const gap = 8 + recoilRef.current * 14;
        ctx.beginPath();
        ctx.moveTo(0, -gap);
        ctx.lineTo(0, -gap - 10);
        ctx.moveTo(0, gap);
        ctx.lineTo(0, gap + 10);
        ctx.moveTo(-gap, 0);
        ctx.lineTo(-gap - 10, 0);
        ctx.moveTo(gap, 0);
        ctx.lineTo(gap + 10, 0);
        ctx.stroke();
        ctx.fillStyle = '#FF5A1F';
        ctx.beginPath();
        ctx.arc(0, 0, 2.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      ctx.restore();

      syncTimer += dt;
      if (syncTimer >= 0.06) {
        syncTimer = 0;
        setReloadState({
          active: reloadEndRef.current > now,
          progress: reloadProg,
          attempted: reloadAttemptedRef.current,
        });
      }
    };

    rafId = window.requestAnimationFrame(frame);
    return () => window.cancelAnimationFrame(rafId);
  }, [clearReload, fire]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Escape') onBack();
      else if (e.code === 'Space') {
        e.preventDefault();
        if (!e.repeat) {
          fireHeldRef.current = true;
          fire();
        }
      } else if (e.code === 'KeyR') startReload();
      else if (e.code === 'KeyQ' || e.code === 'KeyF') {
        if (WEAPONS[weaponRef.current].opticType !== 'none') setAdsActive((v) => !v);
      }
      else if (e.code === 'Digit1') selectWeapon('pulse');
      else if (e.code === 'Digit2') selectWeapon('smg');
      else if (e.code === 'Digit3') selectWeapon('carbine');
      else if (e.code === 'Digit4') selectWeapon('rifle');
      else if (e.code === 'Digit5') selectWeapon('scatter');
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') fireHeldRef.current = false;
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [fire, onBack, selectWeapon, startReload]);

  const spec = WEAPONS[weapon];
  const curAmmo = ammoByWeapon[weapon] ?? spec.magazineSize;
  const digitalScale = Math.max(1, targetZoom / Math.max(1, camera.hardwareZoom));

  return (
    <div
      className="game-touch-lock relative h-full w-full overflow-hidden bg-[#0B0E11]"
      onContextMenu={(e) => e.preventDefault()}
      onPointerMove={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        reticleRef.current = {
          x: Math.max(0.05, Math.min(0.95, (e.clientX - rect.left) / rect.width)),
          y: Math.max(0.08, Math.min(0.82, (e.clientY - rect.top) / rect.height)),
        };
      }}
      onPointerDown={(e) => {
        if (e.button === 2) {
          e.preventDefault();
          if (WEAPONS[weaponRef.current].opticType !== 'none') setAdsActive((v) => !v);
          return;
        }
        e.preventDefault();
        const rect = e.currentTarget.getBoundingClientRect();
        const nx = Math.max(0.05, Math.min(0.95, (e.clientX - rect.left) / rect.width));
        const ny = Math.max(0.08, Math.min(0.82, (e.clientY - rect.top) / rect.height));
        reticleRef.current = { x: nx, y: ny };
        fireHeldRef.current = true;
        fire(nx, ny);
      }}
      onPointerUp={() => {
        fireHeldRef.current = false;
      }}
      onPointerCancel={() => {
        fireHeldRef.current = false;
      }}
    >
      <video
        ref={camera.videoRef}
        autoPlay
        playsInline
        muted
        className={`pointer-events-none absolute inset-0 h-full w-full object-cover transition-transform duration-200 ${
          camera.isSimulated ? 'opacity-0' : 'opacity-100'
        }`}
        style={{
          transform: `${camera.isMirrored ? 'scaleX(-1) ' : ''}scale(${digitalScale})`,
        }}
      />

      <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 z-10 h-full w-full" />

      <WeaponStageCanvas ref={stageRef} getState={getWeaponStageState} />

      <OpticOverlay
        active={effectiveAds}
        type={spec.opticType}
        zoomFactor={targetZoom}
        highZoomAvailable={Boolean(spec.adsZoomHigh)}
        isHighZoom={highZoom}
        usesHardwareZoom={camera.supportsHardwareZoom && camera.hardwareZoom > 1.05}
        onToggleZoomStep={() => setHighZoom((v) => !v)}
      />

      {/* Top HUD */}
      <div
        className="pointer-events-auto absolute inset-x-0 top-0 z-20 flex flex-wrap items-center justify-between gap-2 p-3 sm:p-5"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onBack}
          className="flex min-h-[40px] items-center gap-2 rounded-lg border border-white/25 bg-[#0B0E11]/75 px-3 text-sm font-medium text-white hover:border-white/50"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Voltar</span>
        </button>

        {/* Distance selector */}
        <div className="flex items-center gap-1 rounded-lg border border-white/20 bg-[#0B0E11]/75 p-1">
          {DISTANCES.map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setDistanceM(d)}
              className={`min-h-[32px] rounded-md px-3 font-mono text-xs font-semibold tabular-nums ${
                distanceM === d ? 'bg-[#FF5A1F] text-white' : 'text-[#CBD4DD] hover:text-white'
              }`}
            >
              {d}m
            </button>
          ))}
        </div>

        {/* Stats + Infinite + Mute */}
        <div className="flex items-center gap-2">
          <div className="hidden text-right text-shadow-optic sm:block">
            <div className="font-mono text-xs font-semibold tabular-nums text-white">
              Último: {lastDamage} · Total: {totalDamage}
            </div>
            <div className="text-[11px] tabular-nums text-[#B6C0CA]">{shotsFired} disparos</div>
          </div>
          <button
            type="button"
            onClick={() => setInfiniteAmmo((v) => !v)}
            title="Munição infinita"
            className={`flex h-10 w-10 items-center justify-center rounded-lg border transition-colors ${
              infiniteAmmo
                ? 'border-[#10D68E] bg-[#10D68E]/25 text-[#10D68E]'
                : 'border-white/25 bg-[#0B0E11]/75 text-white'
            }`}
          >
            <InfinityIcon className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onToggleMute}
            aria-label={muted ? 'Ativar som' : 'Silenciar som'}
            className="flex h-10 w-10 items-center justify-center rounded-lg border border-white/25 bg-[#0B0E11]/75 text-white"
          >
            {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {/* Bottom Weapons Shelf + Fire & Reload Triggers */}
      <div
        className="pointer-events-auto absolute inset-x-0 bottom-0 z-20 flex flex-col gap-2.5 bg-gradient-to-t from-[#0B0E11]/92 via-[#0B0E11]/55 to-transparent px-3 pb-3 pt-10 sm:p-5"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-end justify-between gap-3">
          {/* Selected weapon specs + magazine */}
          <div className="text-shadow-optic min-w-0">
            <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
              <span className="font-display text-3xl font-bold leading-none text-white sm:text-4xl">
                {spec.name}
              </span>
              <span className="font-mono text-xs text-[#FF9B70]">{spec.caliber}</span>
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-xs tabular-nums text-[#E2E7EC]">
              <span>{infiniteAmmo ? '∞' : `${curAmmo}/${spec.magazineSize}`}</span>
              <span aria-hidden="true">·</span>
              <span>{spec.damage} dano</span>
              <span aria-hidden="true">·</span>
              <span>{spec.damageType}</span>
              <span aria-hidden="true">·</span>
              <span className={distanceM > spec.maxRangeM ? 'text-[#EF4444]' : 'text-[#10D68E]'}>
                máx {spec.maxRangeM}m
              </span>
            </div>
          </div>

          {/* Action triggers */}
          <div className="flex shrink-0 items-end gap-2">
            {adsAllowed && (
              <button
                type="button"
                onClick={() => setAdsActive((v) => !v)}
                aria-label={effectiveAds ? 'Fechar mira' : 'Abrir mira'}
                className={`relative flex h-12 min-w-[54px] flex-col items-center justify-center rounded-xl border px-2 transition-transform active:scale-95 ${
                  effectiveAds
                    ? 'border-[#BAE6FD] bg-[#BAE6FD]/25 text-[#BAE6FD]'
                    : 'border-white/25 bg-[#0B0E11]/85 text-white'
                }`}
              >
                <ScanEye className="h-4 w-4" />
                <span className="font-mono text-[10px] font-semibold">
                  {spec.opticType === 'sniper' ? 'LUNETA' : 'MIRA'}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={startReload}
              aria-label="Testar recarga"
              className={`relative flex h-12 min-w-[58px] flex-col items-center justify-center overflow-hidden rounded-xl border px-2 transition-transform active:scale-95 ${
                reloadState.active
                  ? 'border-[#10D68E] bg-[#10D68E]/25 text-white'
                  : 'border-white/25 bg-[#0B0E11]/85 text-white'
              }`}
            >
              {reloadState.active && (
                <div
                  className="pointer-events-none absolute inset-x-0 bottom-0 h-1 bg-[#FF5A1F]"
                  style={{
                    transform: `scaleX(${Math.max(0, Math.min(1, reloadState.progress))})`,
                    transformOrigin: 'left center',
                  }}
                />
              )}
              <RotateCcw className="h-4 w-4" />
              <span className="font-mono text-[10px] font-semibold">
                {reloadState.active ? 'ATIVA' : 'RECAR.'}
              </span>
            </button>

            <button
              type="button"
              onContextMenu={(e) => e.preventDefault()}
              onPointerDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                fireHeldRef.current = true;
                fire();
              }}
              onPointerUp={() => {
                fireHeldRef.current = false;
              }}
              onPointerCancel={() => {
                fireHeldRef.current = false;
              }}
              onPointerLeave={() => {
                fireHeldRef.current = false;
              }}
              aria-label="Testar disparo"
              className="game-touch-lock flex h-16 w-16 items-center justify-center rounded-full border-2 border-white/85 bg-[#FF5A1F] text-white shadow-lg transition-transform active:scale-90 sm:h-18 sm:w-18"
            >
              <Crosshair className="pointer-events-none h-7 w-7" />
            </button>
          </div>
        </div>

        {/* Full-width 5-Weapon Switch Bar so buttons never collide on portrait phones */}
        <div className="grid w-full grid-cols-5 gap-1.5 sm:flex sm:w-auto sm:gap-2">
          {WEAPON_LIST.map((w, i) => (
            <button
              key={w.id}
              type="button"
              onClick={() => selectWeapon(w.id)}
              className={`min-h-[42px] truncate rounded-lg border px-1.5 text-[11px] font-semibold transition-colors sm:px-3 sm:text-xs ${
                weapon === w.id
                  ? 'border-[#FF5A1F] bg-[#FF5A1F]/30 text-white'
                  : 'border-white/20 bg-[#0B0E11]/85 text-[#CBD4DD] hover:border-white/45'
              }`}
            >
              <span className="sm:hidden">{i + 1}·{w.shortName}</span>
              <span className="hidden sm:inline">{i + 1} · {w.shortName}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
