/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Play, Shield, Users, X } from 'lucide-react';
import { TitleScreen } from './components/TitleScreen';
import { LobbyModal } from './components/LobbyModal';
import { GameHud } from './components/GameHud';
import { ResultModal } from './components/ResultModal';
import { WeaponRange } from './components/WeaponRange';
import { useCamera } from './hooks/useCamera';
import { useGameSocket } from './hooks/useGameSocket';
import { soundEngine } from './game/audio';
import { ArVisionTracker, type CustomColorTarget, type TargetCandidate } from './game/vision';
import type { PersonDetectorStatus } from './game/personDetector';
import { TrainingSimulation, type TrainingSnapshot } from './game/trainingEngine';
import { WeaponStageCanvas, type WeaponStageHandle } from './components/WeaponStageCanvas';
import { OpticOverlay } from './components/OpticOverlay';
import type { WeaponStageInputState } from './game/weaponStage3d';
import {
  renderArFrame,
  type BeamEffect,
  type DamageArcEffect,
  type FloatingCallout,
  type HitMarkerState,
  type MuzzleFlareEffect,
  type OpponentOpticState,
  type ParticleEffect,
} from './game/arRenderer';
import type {
  HitQuality,
  MatchMode,
  RoomSnapshot,
  ShotResultEvent,
  VestColorId,
  WeaponId,
} from './shared/protocol';
import { RESPAWN_DURATION_MS, VEST_COLORS, WEAPONS, createFullAmmoMap } from './shared/protocol';

type AppScreen = 'title' | 'lobby' | 'range' | 'pvp_playing' | 'training_playing' | 'match_over';

const PROFILE_NAME_KEY = 'mira_ar_name';
const PROFILE_VEST_KEY = 'mira_ar_vest';

function loadSavedName(): string {
  try {
    return localStorage.getItem(PROFILE_NAME_KEY) || '';
  } catch {
    return '';
  }
}

function loadSavedVest(): VestColorId {
  try {
    const val = localStorage.getItem(PROFILE_VEST_KEY) as VestColorId | null;
    if (val && val in VEST_COLORS) return val;
  } catch {
    // ignore
  }
  return 'orange';
}

function getInviteCodeFromUrl(): string | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('sala');
    if (code && code.trim().length >= 3) {
      return code.trim().toUpperCase().slice(0, 6);
    }
  } catch {
    // ignore
  }
  return null;
}

/** Requests iOS 13+ Safari motion & compass permissions inside a user gesture (no-op elsewhere). */
function requestSensorPermissions(): void {
  try {
    const orientApi = DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    };
    if (typeof orientApi?.requestPermission === 'function') {
      void orientApi.requestPermission().catch(() => {});
    }
  } catch {
    // ignore unsupported browsers
  }
  try {
    const motionApi = DeviceMotionEvent as unknown as {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    };
    if (typeof motionApi?.requestPermission === 'function') {
      void motionApi.requestPermission().catch(() => {});
    }
  } catch {
    // ignore unsupported browsers
  }
}

/**
 * Projects the device rear camera optical axis (local -Z) through the W3C DeviceOrientation
 * Z-X'-Y'' intrinsic Euler rotation matrix onto the Earth East-North horizontal plane.
 * Avoids upright gimbal lock near beta = 90° and automatically works in portrait & landscape.
 */
function computeRearCameraHeadingDeg(alphaDeg: number, betaDeg: number, gammaDeg: number): number | null {
  const degToRad = Math.PI / 180;
  const a = alphaDeg * degToRad;
  const b = betaDeg * degToRad;
  const g = gammaDeg * degToRad;

  const ca = Math.cos(a);
  const sa = Math.sin(a);
  const cb = Math.cos(b);
  const sb = Math.sin(b);
  const cg = Math.cos(g);
  const sg = Math.sin(g);

  // Rear camera optical axis is local (0, 0, -1) transformed by Rz(a) * Rx(b) * Ry(g)
  const eastX = -ca * sg - sa * sb * cg;
  const northY = -sa * sg + ca * sb * cg;

  // If phone is nearly flat (looking straight up/down), horizontal projection is ill-conditioned
  if (Math.hypot(eastX, northY) < 0.18) {
    return null;
  }

  let heading = (Math.atan2(eastX, northY) * 180) / Math.PI;
  if (heading < 0) heading += 360;
  return heading;
}

export default function App() {
  const [inviteCode] = useState<string | null>(() => getInviteCodeFromUrl());
  const [screen, setScreen] = useState<AppScreen>('title');
  const [lastActiveMode, setLastActiveMode] = useState<'pvp' | 'training'>('training');
  const [paused, setPaused] = useState(false);
  const [vestBeaconOpen, setVestBeaconOpen] = useState(false);
  const [muted, setMuted] = useState(() => soundEngine.isMuted());

  const [playerName, setPlayerName] = useState<string>(() => loadSavedName() || 'Jogador');
  const [vestColor, setVestColor] = useState<VestColorId>(() => loadSavedVest());
  const [weapon, setWeapon] = useState<WeaponId>('pulse');
  const [calibratedTarget, setCalibratedTarget] = useState<CustomColorTarget | null>(null);
  const [killFeedText, setKillFeedText] = useState<string | null>(null);
  const [killBanner, setKillBanner] = useState<{ victim: string; crit: boolean; points: number } | null>(null);
  const [trainingHud, setTrainingHud] = useState<TrainingSnapshot>(() => new TrainingSimulation().getSnapshot());
  const [clockTick, setClockTick] = useState(() => Date.now());
  const [endedRoom, setEndedRoom] = useState<RoomSnapshot | null>(null);
  const [optimisticPvpAmmo, setOptimisticPvpAmmo] = useState<number | null>(null);
  const [adsActive, setAdsActive] = useState(false);
  const [highZoom, setHighZoom] = useState(false);
  const [detectorStatus, setDetectorStatus] = useState<PersonDetectorStatus>('idle');
  const adsActiveRef = useRef(adsActive);
  adsActiveRef.current = adsActive;
  const highZoomRef = useRef(highZoom);
  highZoomRef.current = highZoom;

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const weaponStageRef = useRef<WeaponStageHandle | null>(null);
  const visionRef = useRef<ArVisionTracker | null>(null);
  const trainingRef = useRef<TrainingSimulation | null>(null);
  const screenRef = useRef<AppScreen>(screen);
  screenRef.current = screen;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const weaponRef = useRef<WeaponId>(weapon);
  weaponRef.current = weapon;

  const beamsRef = useRef<BeamEffect[]>([]);
  const particlesRef = useRef<ParticleEffect[]>([]);
  const calloutsRef = useRef<FloatingCallout[]>([]);
  const damageArcsRef = useRef<DamageArcEffect[]>([]);
  const flaresRef = useRef<MuzzleFlareEffect[]>([]);
  const recoilRef = useRef(0);
  const shakeRef = useRef(0);
  const muzzleFlashRef = useRef(0);
  const damageFlashRef = useRef(0);
  const hitMarkerRef = useRef<HitMarkerState>({ active: 0, quality: 'body', blocked: false });
  const reticleRef = useRef({ x: 0.5, y: 0.5 });
  const calibratedRef = useRef<CustomColorTarget | null>(null);
  calibratedRef.current = calibratedTarget;
  const lastLockStateRef = useRef(false);
  const lastCountdownRef = useRef<number>(-1);
  const killFeedTimerRef = useRef<number | null>(null);
  const killBannerTimerRef = useRef<number | null>(null);
  const roomRef = useRef<RoomSnapshot | null>(null);
  const playerIdRef = useRef<string | null>(null);
  const gyroBaseRef = useRef<{ beta: number; gamma: number } | null>(null);
  const headingDegRef = useRef<number | null>(null);
  const lastLocalShotAtRef = useRef(0);
  const lastEmptyClickAtRef = useRef(0);
  const lastHeartbeatAtRef = useRef(0);
  const lastMotionAtRef = useRef(0);
  const runIntensityRef = useRef(0);
  const localDeadUntilRef = useRef(0);
  const timeOffsetRef = useRef(0);
  const fireHeldRef = useRef(false);
  const prevPvpReloadingRef = useRef(false);
  const optimisticPvpAmmoRef = useRef<number | null>(null);
  optimisticPvpAmmoRef.current = optimisticPvpAmmo;
  const handleFireRef = useRef<(aimX?: number, aimY?: number) => void>(() => {});
  const pendingInviteTargetRef = useRef<string | null>(null);

  if (!visionRef.current) visionRef.current = new ArVisionTracker();
  if (!trainingRef.current) trainingRef.current = new TrainingSimulation();

  const camera = useCamera();
  const isMirroredRef = useRef(camera.isMirrored);
  isMirroredRef.current = camera.isMirrored;
  const isSimulatedRef = useRef(camera.isSimulated);
  isSimulatedRef.current = camera.isSimulated;
  const hardwareZoomRef = useRef(camera.hardwareZoom);
  hardwareZoomRef.current = camera.hardwareZoom;
  const getEffectiveZoom = useCallback((wId: WeaponId) => {
    const sp = WEAPONS[wId];
    if (!adsActiveRef.current || sp.opticType === 'none') return sp.zoom;
    return highZoomRef.current && sp.adsZoomHigh ? sp.adsZoomHigh : sp.adsZoom;
  }, []);
  const getResidualDigitalScale = useCallback(
    (wId: WeaponId) => Math.max(1, getEffectiveZoom(wId) / Math.max(1, hardwareZoomRef.current)),
    [getEffectiveZoom],
  );

  const showTransientFeed = useCallback((text: string) => {
    setKillFeedText(text);
    if (killFeedTimerRef.current !== null) {
      window.clearTimeout(killFeedTimerRef.current);
    }
    killFeedTimerRef.current = window.setTimeout(() => {
      setKillFeedText(null);
      killFeedTimerRef.current = null;
    }, 2400);
  }, []);

  const showKillBanner = useCallback((victim: string, crit: boolean, points: number) => {
    setKillBanner({ victim, crit, points });
    if (killBannerTimerRef.current !== null) {
      window.clearTimeout(killBannerTimerRef.current);
    }
    killBannerTimerRef.current = window.setTimeout(() => {
      setKillBanner(null);
      killBannerTimerRef.current = null;
    }, 1700);
  }, []);

  const spawnBurst = useCallback((x: number, y: number, color: string, count = 12, speed = 0.25) => {
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.5;
      const spd = speed * (0.45 + Math.random() * 0.9);
      particlesRef.current.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        size: 2.5 + Math.random() * 3.5,
        color,
        life: 0.32 + Math.random() * 0.22,
        maxLife: 0.54,
      });
    }
  }, []);

  const spawnShotBeams = useCallback(
    (
      targetX: number,
      targetY: number,
      weaponId: WeaponId,
      pelletTargets?: Array<{ x: number; y: number }>,
    ) => {
      const spec = WEAPONS[weaponId];
      const origin = adsActiveRef.current && spec.opticType !== 'none'
        ? { x: 0.5, y: 0.56 }
        : (weaponStageRef.current?.getMuzzleNormalized() ?? { x: 0.56, y: 0.6 });
      if (pelletTargets && pelletTargets.length > 0) {
        pelletTargets.forEach((pt, i) => {
          beamsRef.current.push({
            fromX: origin.x + (i - (pelletTargets.length - 1) / 2) * 0.004,
            fromY: origin.y,
            toX: pt.x,
            toY: pt.y,
            color: spec.beamColor,
            life: weaponId === 'rifle' ? 0.24 : 0.11,
            maxLife: weaponId === 'rifle' ? 0.24 : 0.11,
            width: weaponId === 'rifle' ? 4.8 : weaponId === 'scatter' ? 3.4 : 2.8,
          });
        });
      } else {
        for (let i = 0; i < spec.pellets; i++) {
          const spreadX = (Math.random() - 0.5) * spec.spread * (i === 0 ? 0.2 : 1.35);
          const spreadY = (Math.random() - 0.5) * spec.spread * (i === 0 ? 0.2 : 1.35);
          beamsRef.current.push({
            fromX: origin.x,
            fromY: origin.y,
            toX: targetX + spreadX,
            toY: targetY + spreadY,
            color: spec.beamColor,
            life: weaponId === 'rifle' ? 0.24 : 0.11,
            maxLife: weaponId === 'rifle' ? 0.24 : 0.11,
            width: weaponId === 'rifle' ? 4.8 : weaponId === 'scatter' ? 3.4 : 2.8,
          });
        }
      }
      muzzleFlashRef.current = 1;
      recoilRef.current = Math.min(1, spec.recoilKick * 0.65);
      shakeRef.current = Math.max(shakeRef.current, spec.recoilKick * 5.2);
    },
    [],
  );

  const handleShotEvent = useCallback(
    (ev: ShotResultEvent) => {
      const myId = playerIdRef.current;
      if (ev.shooterId === myId) {
        // Reconcile optimistic ammo back to authoritative server snapshot shortly
        setOptimisticPvpAmmo(null);
        if (ev.outOfRange) {
          calloutsRef.current.push({
            x: 0.5,
            y: 0.42,
            vy: -0.07,
            text: `FORA DE ALCANCE (${Math.round(ev.distanceM)}m)`,
            color: '#9AA5B1',
            life: 0.85,
            maxLife: 0.85,
            scale: 0.94,
          });
        } else if (ev.blocked) {
          soundEngine.playBlocked();
          hitMarkerRef.current = { active: 1, quality: ev.hitQuality, blocked: true };
          calloutsRef.current.push({
            x: 0.5,
            y: 0.42,
            vy: -0.09,
            text: 'ESCUDO',
            color: '#38BDF8',
            life: 0.7,
            maxLife: 0.7,
            scale: 1.05,
          });
        } else if (ev.hitQuality !== 'miss' && ev.damage > 0) {
          soundEngine.playHitMarker(ev.hitQuality === 'crit');
          if (ev.eliminated) {
            soundEngine.playElimination();
            showKillBanner(
              ev.targetName || 'Rival',
              ev.hitQuality === 'crit',
              100 + (ev.hitQuality === 'crit' ? 25 : 0),
            );
          }
          hitMarkerRef.current = { active: 1, quality: ev.hitQuality, blocked: false };
          spawnBurst(0.5, 0.48, ev.hitQuality === 'crit' ? '#FF5A1F' : '#F3F5F7', ev.eliminated ? 22 : 12, 0.34);
          calloutsRef.current.push({
            x: 0.5,
            y: 0.41,
            vy: -0.1,
            text: ev.eliminated ? `ELIMINADO · -${ev.damage}` : ev.hitQuality === 'crit' ? `CRÍTICO -${ev.damage}` : `-${ev.damage}`,
            color: ev.hitQuality === 'crit' ? '#FF5A1F' : '#FFFFFF',
            life: 0.85,
            maxLife: 0.85,
            scale: ev.eliminated ? 1.35 : ev.hitQuality === 'crit' ? 1.2 : 1.0,
          });
        }
      } else {
        // Opponent fired: mirror weapon-specific muzzle flare at opponent's phone & accurate incoming direction
        const spec = WEAPONS[ev.weapon];
        const visionState = visionRef.current?.getCurrent();
        const r = roomRef.current;
        const myPvp = r?.players.find((p) => p.id === myId);
        const myWeapon = myPvp?.weapon ?? weaponRef.current;
        const aliveOps = r?.players.filter((p) => p.id !== myId && p.alive) ?? [];
        const matchedTarget =
          visionState?.all.find((t) => t.id === ev.shooterId && t.locked) ??
          (aliveOps.length === 1 && visionState?.primary?.locked ? visionState.primary : null);

        const isVisible = Boolean(matchedTarget && matchedTarget.locked);
        // Phone (weapon representation) is held centered in front of opponent's upper chest/chin
        const fx = isVisible
          ? Math.max(0.06, Math.min(0.94, matchedTarget!.cx + matchedTarget!.w * 0.03))
          : 0.5;
        const fy = isVisible
          ? Math.max(0.08, Math.min(0.92, matchedTarget!.y + matchedTarget!.h * 0.27))
          : 0.5;

        // Horizontal FOV (~60deg / zoom): maps visible camera position accurately to frontal top sector
        const horizFovRad = 1.05 / Math.max(1, getEffectiveZoom(myWeapon));
        let angRad = -Math.PI * 0.5;
        let hasCompassDir = false;

        if (isVisible) {
          angRad = -Math.PI * 0.5 + (matchedTarget!.cx - 0.5) * horizFovRad;
        } else if (typeof ev.shooterHeadingDeg === 'number' && headingDegRef.current !== null) {
          const incomingBearing = (ev.shooterHeadingDeg + 180) % 360;
          const relDeg = ((incomingBearing - headingDegRef.current + 540) % 360) - 180;
          angRad = -Math.PI * 0.5 + (relDeg * Math.PI) / 180;
          hasCompassDir = true;
        } else if (typeof ev.hitAngleRad === 'number') {
          angRad = ev.hitAngleRad;
          hasCompassDir = true;
        }

        const flareX = isVisible
          ? fx
          : hasCompassDir
            ? Math.max(0.04, Math.min(0.96, 0.5 + Math.cos(angRad) * 0.44))
            : 0.5;
        const flareY = isVisible
          ? fy
          : hasCompassDir
            ? Math.max(0.06, Math.min(0.94, 0.5 + Math.sin(angRad) * 0.44))
            : 0.14;

        const distScale = Math.max(0.6, Math.min(1.5, 5.2 / Math.max(1.8, ev.distanceM || 6)));
        const flareDur =
          ev.weapon === 'rifle'
            ? 0.22
            : ev.weapon === 'scatter'
              ? 0.18
              : ev.weapon === 'carbine'
                ? 0.14
                : 0.12;

        flaresRef.current.push({
          x: flareX,
          y: flareY,
          weapon: ev.weapon,
          color: spec.beamColor,
          scale: distScale * (isVisible ? 1.05 : 0.85),
          life: flareDur,
          maxLife: flareDur,
          seed: Math.random() * Math.PI * 2,
          isEdge: !isVisible,
          angleRad: angRad,
        });

        // Subtle radial muzzle sparks right at opponent's phone (no fake sideways cross-screen lasers)
        if (isVisible) {
          const sparkCount = ev.weapon === 'scatter' ? 8 : ev.weapon === 'rifle' ? 6 : 4;
          for (let i = 0; i < sparkCount; i++) {
            const ang = (Math.PI * 2 * i) / sparkCount + (Math.random() - 0.5) * 0.7;
            const spd = (0.14 + Math.random() * 0.18) * distScale;
            particlesRef.current.push({
              x: flareX,
              y: flareY,
              vx: Math.cos(ang) * spd,
              vy: Math.sin(ang) * spd,
              size: ev.weapon === 'rifle' ? 3.2 : 2.2,
              color: spec.beamColor,
              life: 0.12 + Math.random() * 0.08,
              maxLife: 0.2,
            });
          }
        }

        const stereoPan = isVisible ? (flareX - 0.5) * 1.7 : Math.cos(angRad) * 0.85;
        soundEngine.playRemoteShot(ev.weapon, ev.distanceM, stereoPan);

        if (ev.targetId === myId) {
          if (ev.blocked) {
            soundEngine.playBlocked();
            spawnBurst(0.5, 0.58, '#38BDF8', 11, 0.34);
            showTransientFeed('Disparo bloqueado pelo escudo!');
          } else if (ev.damage > 0) {
            if (ev.eliminated) {
              // Stop firing instantaneously on lethal packet before React re-renders room:state
              fireHeldRef.current = false;
              localDeadUntilRef.current = Date.now() + RESPAWN_DURATION_MS;
              setOptimisticPvpAmmo(null);
            }
            soundEngine.playIncomingHit(ev.eliminated);
            damageFlashRef.current = ev.eliminated ? 1 : 0.8;
            shakeRef.current = Math.max(shakeRef.current, ev.eliminated ? 14 : 9);
            damageArcsRef.current.push({
              angleRad: angRad,
              life: 1.15,
              maxLife: 1.15,
            });
            showTransientFeed(
              ev.eliminated ? `${ev.shooterName} eliminou você!` : `Atingido por ${ev.shooterName} (-${ev.damage})`,
            );
          }
        }
      }
      if (ev.eliminated && ev.shooterId !== myId && ev.targetId !== myId) {
        showTransientFeed(`${ev.shooterName} eliminou ${ev.targetName}`);
      }
    },
    [showTransientFeed, showKillBanner, spawnBurst],
  );

  const handleReloadResult = useCallback(
    (success: boolean) => {
      if (success) {
        soundEngine.playActiveReloadSuccess();
        calloutsRef.current.push({
          x: 0.5,
          y: 0.38,
          vy: -0.08,
          text: 'RECARGA PERFEITA',
          color: '#10D68E',
          life: 0.75,
          maxLife: 0.75,
          scale: 1.08,
        });
      } else {
        soundEngine.playActiveReloadFail();
        calloutsRef.current.push({
          x: 0.5,
          y: 0.38,
          vy: -0.06,
          text: 'ATRASO',
          color: '#EF4444',
          life: 0.6,
          maxLife: 0.6,
          scale: 0.95,
        });
      }
    },
    [],
  );

  const handleMatchEnded = useCallback((finalRoom: RoomSnapshot) => {
    fireHeldRef.current = false;
    localDeadUntilRef.current = 0;
    damageArcsRef.current = [];
    flaresRef.current = [];
    setKillBanner(null);
    setAdsActive(false);
    setHighZoom(false);
    setEndedRoom(finalRoom);
    setScreen('match_over');
    setPaused(false);
    setOptimisticPvpAmmo(null);
    soundEngine.playVictory();
  }, []);

  const handleRoomSync = useCallback((nextRoom: RoomSnapshot, myId: string | null) => {
    roomRef.current = nextRoom;
    if (!myId) return;
    const me = nextRoom.players.find((p) => p.id === myId);
    if (!me) return;
    if (me.alive) {
      localDeadUntilRef.current = 0;
    } else {
      fireHeldRef.current = false;
      localDeadUntilRef.current = Math.max(localDeadUntilRef.current, Date.now() + 250);
    }
  }, []);

  const handleInviteReceived = useCallback(() => {
    soundEngine.unlock();
    soundEngine.playInviteChime();
  }, []);

  const socket = useGameSocket({
    onShotEvent: handleShotEvent,
    onReloadResult: handleReloadResult,
    onMatchEnded: handleMatchEnded,
    onRoomSync: handleRoomSync,
    onInviteReceived: handleInviteReceived,
  });

  roomRef.current = socket.room;
  playerIdRef.current = socket.playerId;
  timeOffsetRef.current = socket.timeOffsetMs;

  // Broadcast live player profile so other users see name, vest color & weapon in real time
  const { registerPresence, sendInvite } = socket;
  useEffect(() => {
    registerPresence(playerName || 'Jogador', vestColor, weapon);
  }, [registerPresence, socket.connected, playerName, vestColor, weapon]);

  // If user clicked Convidar before a room existed, send the invite automatically as soon as the room is created
  useEffect(() => {
    if (socket.room && pendingInviteTargetRef.current) {
      const targetId = pendingInviteTargetRef.current;
      pendingInviteTargetRef.current = null;
      sendInvite(targetId);
    }
  }, [sendInvite, socket.room]);

  // Keep local weapon synced with server state in PvP and play reload complete chime
  useEffect(() => {
    const r = socket.room;
    if (!r) return;
    const me = r.players.find((p) => p.id === socket.playerId);
    if (me) {
      if (screen === 'pvp_playing') {
        setWeapon(me.weapon);
        if (WEAPONS[me.weapon].opticType === 'none') {
          setAdsActive(false);
          setHighZoom(false);
        }
        setOptimisticPvpAmmo(null);
        const nowReloading = me.reloadingUntil > Date.now() + socket.timeOffsetMs;
        if (prevPvpReloadingRef.current && !nowReloading && me.alive && me.ammo >= me.maxAmmo) {
          soundEngine.playReloadComplete();
        }
        prevPvpReloadingRef.current = nowReloading;
      }
    }

    if ((r.status === 'countdown' || r.status === 'playing') && (screen === 'lobby' || screen === 'title')) {
      localDeadUntilRef.current = 0;
      damageArcsRef.current = [];
      flaresRef.current = [];
      setKillBanner(null);
      setLastActiveMode('pvp');
      setScreen('pvp_playing');
      setPaused(false);
      setEndedRoom(null);
      setOptimisticPvpAmmo(null);
      reticleRef.current = { x: 0.5, y: 0.5 };
      void camera.startCamera();
    } else if (r.status === 'lobby' && (screen === 'pvp_playing' || screen === 'match_over' || screen === 'title')) {
      fireHeldRef.current = false;
      localDeadUntilRef.current = 0;
      damageArcsRef.current = [];
      flaresRef.current = [];
      setKillBanner(null);
      setAdsActive(false);
      setHighZoom(false);
      setScreen('lobby');
      setPaused(false);
      setEndedRoom(null);
      setOptimisticPvpAmmo(null);
      camera.stopCamera();
    }
  }, [socket.room, socket.playerId, socket.timeOffsetMs, screen, camera]);

  // Sync ADS state to PvP opponents so sniper scope glint renders accurately
  useEffect(() => {
    if (screen !== 'pvp_playing') return;
    socket.send({ type: 'player:ads', active: adsActive });
  }, [adsActive, screen, socket]);

  // Countdown tick sound and HUD refresh
  useEffect(() => {
    if (screen !== 'pvp_playing' && screen !== 'training_playing') return;
    if (screen === 'pvp_playing') {
      visionRef.current?.ensurePersonDetector();
    }
    const id = window.setInterval(() => {
      const now = Date.now();
      setClockTick(now);
      if (visionRef.current) {
        if (screen === 'pvp_playing') {
          visionRef.current.ensurePersonDetector();
        }
        const st = visionRef.current.getDetectorStatus();
        setDetectorStatus((prev) => (prev === st ? prev : st));
      }
      if (screen === 'pvp_playing' && roomRef.current?.status === 'countdown') {
        const remSec = Math.ceil((roomRef.current.countdownEndsAt - (now + timeOffsetRef.current)) / 1000);
        if (remSec !== lastCountdownRef.current && remSec >= 0 && remSec <= 3) {
          lastCountdownRef.current = remSec;
          soundEngine.playCountdown(remSec === 0);
        }
      }
    }, 100);
    return () => window.clearInterval(id);
  }, [screen]);

  // Request Wake Lock while playing on mobile
  useEffect(() => {
    if (screen !== 'pvp_playing' && screen !== 'training_playing') return;
    let lock: { release?: () => Promise<void> } | null = null;
    const nav = navigator as unknown as { wakeLock?: { request: (type: string) => Promise<{ release: () => Promise<void> }> } };
    if (nav.wakeLock) {
      nav.wakeLock
        .request('screen')
        .then((sentinel) => {
          lock = sentinel;
        })
        .catch(() => {});
    }
    return () => {
      if (lock && typeof lock.release === 'function') {
        void lock.release().catch(() => {});
      }
    };
  }, [screen]);

  useEffect(() => {
    return () => {
      if (killFeedTimerRef.current !== null) window.clearTimeout(killFeedTimerRef.current);
      if (killBannerTimerRef.current !== null) window.clearTimeout(killBannerTimerRef.current);
      visionRef.current?.dispose();
    };
  }, []);

  // Clear held fire on window blur and block mobile long-press menus outside inputs
  useEffect(() => {
    const clearHeld = () => {
      fireHeldRef.current = false;
    };
    const blockNativeMenu = (e: Event) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      e.preventDefault();
    };
    window.addEventListener('blur', clearHeld);
    document.addEventListener('contextmenu', blockNativeMenu, { passive: false });
    document.addEventListener('selectstart', blockNativeMenu, { passive: false });
    document.addEventListener('dragstart', blockNativeMenu, { passive: false });
    return () => {
      window.removeEventListener('blur', clearHeld);
      document.removeEventListener('contextmenu', blockNativeMenu);
      document.removeEventListener('selectstart', blockNativeMenu);
      document.removeEventListener('dragstart', blockNativeMenu);
    };
  }, []);

  // Gyroscope parallax in Training mode & compass heading telemetry in PvP
  useEffect(() => {
    if (screen !== 'training_playing') return;
    gyroBaseRef.current = null;
    const onOrient = (ev: DeviceOrientationEvent) => {
      if (ev.beta === null || ev.gamma === null) return;
      if (!gyroBaseRef.current) {
        gyroBaseRef.current = { beta: ev.beta, gamma: ev.gamma };
        return;
      }
      const dGamma = ev.gamma - gyroBaseRef.current.gamma;
      const dBeta = ev.beta - gyroBaseRef.current.beta;
      if (trainingRef.current) {
        trainingRef.current.lookOffsetX = Math.max(-0.28, Math.min(0.28, -dGamma * 0.011));
        trainingRef.current.lookOffsetY = Math.max(-0.2, Math.min(0.2, -dBeta * 0.008));
      }
    };
    window.addEventListener('deviceorientation', onOrient);
    return () => window.removeEventListener('deviceorientation', onOrient);
  }, [screen]);

  useEffect(() => {
    if (screen !== 'pvp_playing') {
      headingDegRef.current = null;
      return;
    }
    let lastSentAt = 0;
    let lastSentHeading: number | null = null;
    let hasAbsoluteEvent = false;
    const handleHeadingEvent = (ev: DeviceOrientationEvent, isAbsoluteSource: boolean) => {
      if (isAbsoluteSource) hasAbsoluteEvent = true;
      else if (hasAbsoluteEvent) return;

      const webkitCompass = (ev as DeviceOrientationEvent & { webkitCompassHeading?: number }).webkitCompassHeading;
      let heading: number | null = null;
      if (typeof webkitCompass === 'number' && Number.isFinite(webkitCompass)) {
        const screenAngle =
          typeof window.screen?.orientation?.angle === 'number' ? window.screen.orientation.angle : 0;
        heading = ((webkitCompass + screenAngle) % 360 + 360) % 360;
      } else if (
        (isAbsoluteSource || ev.absolute === true) &&
        typeof ev.alpha === 'number' &&
        typeof ev.beta === 'number' &&
        typeof ev.gamma === 'number' &&
        Number.isFinite(ev.alpha) &&
        Number.isFinite(ev.beta) &&
        Number.isFinite(ev.gamma)
      ) {
        heading = computeRearCameraHeadingDeg(ev.alpha, ev.beta, ev.gamma);
      }
      if (heading === null) return;
      headingDegRef.current = heading;
      const now = Date.now();
      const delta =
        lastSentHeading === null
          ? 360
          : Math.abs((((heading - lastSentHeading + 540) % 360) - 180));
      if (now - lastSentAt >= 120 && delta >= 4) {
        lastSentAt = now;
        lastSentHeading = heading;
        socket.send({ type: 'player:heading', headingDeg: Math.round(heading) });
      }
    };
    const onAbsolute = (ev: Event) => handleHeadingEvent(ev as DeviceOrientationEvent, true);
    const onRelative = (ev: DeviceOrientationEvent) => handleHeadingEvent(ev, Boolean(ev.absolute));
    window.addEventListener('deviceorientationabsolute', onAbsolute);
    window.addEventListener('deviceorientation', onRelative);
    return () => {
      window.removeEventListener('deviceorientationabsolute', onAbsolute);
      window.removeEventListener('deviceorientation', onRelative);
    };
  }, [screen, socket]);

  // Detect physical movement/running via phone accelerometer to accelerate health recovery
  useEffect(() => {
    if (screen !== 'pvp_playing' && screen !== 'training_playing') return;
    let lastSentAt = 0;
    let lastMoving = false;
    const onMotion = (ev: DeviceMotionEvent) => {
      const acc = ev.acceleration ?? ev.accelerationIncludingGravity;
      if (!acc || acc.x === null || acc.y === null || acc.z === null) return;
      const mag = Math.hypot(acc.x, acc.y, acc.z);
      const deltaMag = ev.acceleration ? mag : Math.abs(mag - 9.81);
      const isMoving = ev.acceleration ? deltaMag > 1.7 : deltaMag > 2.1;
      const now = Date.now();
      if (isMoving) {
        lastMotionAtRef.current = now;
        const nextIntensity = Math.max(0.25, Math.min(1, deltaMag / 5.5));
        runIntensityRef.current = Math.max(runIntensityRef.current, nextIntensity);
      }
      if (screenRef.current === 'training_playing' && trainingRef.current && isMoving) {
        trainingRef.current.setMoving(true, now);
      }
      if (screenRef.current === 'pvp_playing' && (isMoving !== lastMoving || now - lastSentAt > 650)) {
        if (isMoving || lastMoving) {
          lastMoving = isMoving;
          lastSentAt = now;
          socket.send({ type: 'player:movement', moving: isMoving });
        }
      }
    };
    window.addEventListener('devicemotion', onMotion);
    return () => window.removeEventListener('devicemotion', onMotion);
  }, [screen, socket]);

  const handleChangeName = useCallback((name: string) => {
    setPlayerName(name);
    try {
      localStorage.setItem(PROFILE_NAME_KEY, name);
    } catch {
      // ignore
    }
  }, []);

  const handleChangeVest = useCallback(
    (nextVest: VestColorId) => {
      setVestColor(nextVest);
      try {
        localStorage.setItem(PROFILE_VEST_KEY, nextVest);
      } catch {
        // ignore
      }
      if (socket.room) {
        socket.send({ type: 'player:update', vestColor: nextVest });
      }
    },
    [socket],
  );

  const handleSelectWeapon = useCallback(
    (nextWeapon: WeaponId) => {
      soundEngine.unlock();
      if (screenRef.current === 'training_playing' && trainingRef.current) {
        if (trainingRef.current.setWeapon(nextWeapon, Date.now())) {
          setWeapon(nextWeapon);
          setHighZoom(false);
          if (WEAPONS[nextWeapon].opticType === 'none') setAdsActive(false);
          setTrainingHud(trainingRef.current.getSnapshot());
          soundEngine.playWeaponSwap();
        }
        return;
      }
      if (screenRef.current === 'pvp_playing') {
        const me = roomRef.current?.players.find((p) => p.id === playerIdRef.current);
        if (me && me.weapon === nextWeapon) return;
        setWeapon(nextWeapon);
        setHighZoom(false);
        if (WEAPONS[nextWeapon].opticType === 'none') setAdsActive(false);
        setOptimisticPvpAmmo(null);
        soundEngine.playWeaponSwap();
        socket.send({ type: 'player:update', weapon: nextWeapon });
        return;
      }
      if (weaponRef.current === nextWeapon) return;
      setWeapon(nextWeapon);
      setHighZoom(false);
      if (WEAPONS[nextWeapon].opticType === 'none') setAdsActive(false);
      if (socket.room) {
        socket.send({ type: 'player:update', weapon: nextWeapon });
      }
    },
    [socket],
  );

  const handleStartTraining = useCallback(async () => {
    soundEngine.unlock();
    requestSensorPermissions();
    const sim = trainingRef.current!;
    sim.reset(weaponRef.current);
    setTrainingHud(sim.getSnapshot());
    setLastActiveMode('training');
    setPaused(false);
    setEndedRoom(null);
    setAdsActive(false);
    setHighZoom(false);
    localDeadUntilRef.current = 0;
    damageArcsRef.current = [];
    flaresRef.current = [];
    setKillBanner(null);
    fireHeldRef.current = false;
    reticleRef.current = { x: 0.5, y: 0.5 };
    setScreen('training_playing');
    await camera.startCamera();
  }, [camera]);

  const handleOpenLobby = useCallback(() => {
    soundEngine.unlock();
    requestSensorPermissions();
    setScreen('lobby');
  }, []);

  const handleCalibrate = useCallback(() => {
    soundEngine.unlock();
    const video = camera.videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !visionRef.current || !canvas) {
      showTransientFeed('Câmera ainda carregando...');
      return;
    }
    const zoom = getResidualDigitalScale(weaponRef.current);
    const sample = visionRef.current.calibrateFromVideo(
      video,
      canvas.clientWidth,
      canvas.clientHeight,
      zoom,
      camera.isMirrored,
    );
    if (!sample) {
      showTransientFeed('Aponte para a camisa do rival e tente de novo');
      return;
    }
    setCalibratedTarget(sample);
    soundEngine.playLockChirp();
    showTransientFeed('Cor do rival calibrada!');
  }, [camera.videoRef, camera.isMirrored, showTransientFeed, getResidualDigitalScale]);

  const handleReload = useCallback(() => {
    soundEngine.unlock();
    const now = Date.now();
    if (screenRef.current === 'training_playing' && trainingRef.current) {
      const sim = trainingRef.current;
      if (sim.reloadingUntil > now) {
        const res = sim.attemptActiveReload(now);
        if (res === 'success') {
          soundEngine.playActiveReloadSuccess();
          calloutsRef.current.push({
            x: reticleRef.current.x,
            y: reticleRef.current.y - 0.08,
            vy: -0.08,
            text: 'RECARGA PERFEITA',
            color: '#10D68E',
            life: 0.72,
            maxLife: 0.72,
            scale: 1.08,
          });
        } else if (res === 'fail') {
          soundEngine.playActiveReloadFail();
          calloutsRef.current.push({
            x: reticleRef.current.x,
            y: reticleRef.current.y - 0.08,
            vy: -0.06,
            text: 'ATRASO',
            color: '#EF4444',
            life: 0.55,
            maxLife: 0.55,
            scale: 0.95,
          });
        }
        setTrainingHud(sim.getSnapshot());
        return;
      }
      if (sim.startReload(now)) {
        soundEngine.playReload(sim.weapon, sim.reloadingDurationMs);
        setTrainingHud(sim.getSnapshot());
      }
      return;
    }

    if (screenRef.current === 'pvp_playing') {
      const r = roomRef.current;
      const me = r?.players.find((p) => p.id === playerIdRef.current);
      if (!r || r.status !== 'playing' || !me || !me.alive) return;
      const serverNow = now + timeOffsetRef.current;
      if (me.reloadingUntil > serverNow) {
        if (!me.activeReloadAttempted) {
          socket.send({ type: 'player:active_reload' });
        }
        return;
      }
      if (me.ammo >= me.maxAmmo) return;
      const spec = WEAPONS[me.weapon];
      const dur = me.ammo > 0 ? spec.tacticalReloadMs : spec.reloadMs;
      soundEngine.playReload(me.weapon, dur);
      socket.send({ type: 'player:reload' });
    }
  }, [socket]);

  const handleShield = useCallback(() => {
    soundEngine.unlock();
    if (screenRef.current === 'training_playing' && trainingRef.current) {
      if (trainingRef.current.activateShield(Date.now())) {
        soundEngine.playShieldOn();
        setTrainingHud(trainingRef.current.getSnapshot());
      }
    } else if (screenRef.current === 'pvp_playing') {
      const r = roomRef.current;
      const me = r?.players.find((p) => p.id === playerIdRef.current);
      if (me && me.alive && Date.now() + timeOffsetRef.current >= me.shieldCooldownUntil) {
        soundEngine.playShieldOn();
        socket.send({ type: 'player:shield' });
      }
    }
  }, [socket]);

  const playThrottledEmptyClick = useCallback((now: number) => {
    if (now - lastEmptyClickAtRef.current >= 260) {
      lastEmptyClickAtRef.current = now;
      soundEngine.playEmptyClick();
    }
  }, []);

  const handleFire = useCallback(
    (aimX?: number, aimY?: number) => {
      if (pausedRef.current) return;
      soundEngine.unlock();
      const now = Date.now();
      const curScreen = screenRef.current;
      const targetX = aimX ?? reticleRef.current.x;
      const targetY = aimY ?? reticleRef.current.y;

      if (curScreen === 'training_playing' && trainingRef.current) {
        const sim = trainingRef.current;
        const z = getEffectiveZoom(sim.weapon);
        const isAds = adsActiveRef.current && WEAPONS[sim.weapon].opticType !== 'none';
        const worldAimX = isAds ? 0.5 : 0.5 + (targetX - 0.5) / z;
        const worldAimY = isAds ? 0.5 + (0.485 - 0.5) / z : 0.5 + (targetY - 0.5) / z;
        const result = sim.fire(worldAimX, worldAimY, now, (newWave, heal) => {
          soundEngine.playWaveClear();
          showTransientFeed(heal > 0 ? `Onda ${newWave}! +${heal} vida` : `Onda ${newWave}!`);
        });
        if (!result.fired) {
          if (result.startedReload) {
            soundEngine.playReload(sim.weapon, sim.reloadingDurationMs);
          } else if (result.reason === 'empty' || result.reason === 'reloading') {
            playThrottledEmptyClick(now);
          }
          setTrainingHud(sim.getSnapshot());
          return;
        }
        soundEngine.playShot(sim.weapon);
        const remAmmo = sim.ammoByWeapon[sim.weapon] ?? 0;
        soundEngine.playLowAmmoTick(remAmmo, WEAPONS[sim.weapon].magazineSize);
        weaponStageRef.current?.triggerShot(sim.weapon);
        if (result.startedReload) {
          window.setTimeout(() => soundEngine.playReload(sim.weapon, sim.reloadingDurationMs), 120);
        }
        const screenImpactX = 0.5 + (result.impactX - 0.5) * z;
        const screenImpactY = 0.5 + (result.impactY - 0.5) * z;
        const screenPellets = result.pelletImpacts.map((p) => ({
          x: 0.5 + (p.x - 0.5) * z,
          y: 0.5 + (p.y - 0.5) * z,
        }));
        spawnShotBeams(screenImpactX, screenImpactY, sim.weapon, screenPellets);
        if (result.outOfRange) {
          calloutsRef.current.push({
            x: screenImpactX,
            y: screenImpactY - 0.06,
            vy: -0.07,
            text: 'FORA DE ALCANCE',
            color: '#9AA5B1',
            life: 0.85,
            maxLife: 0.85,
            scale: 0.92,
          });
        } else if (result.hitQuality !== 'miss') {
          soundEngine.playHitMarker(result.hitQuality === 'crit');
          if (result.killed) {
            soundEngine.playElimination();
            if (result.targetArchetype === 'armored') {
              showKillBanner('Drone Blindado', result.hitQuality === 'crit', 150);
            }
          }
          hitMarkerRef.current = { active: 1, quality: result.hitQuality, blocked: false };
          spawnBurst(
            screenImpactX,
            screenImpactY,
            result.hitQuality === 'crit' ? '#FF5A1F' : '#10D68E',
            result.killed ? 20 : 10,
            0.32,
          );
          calloutsRef.current.push({
            x: screenImpactX,
            y: screenImpactY - 0.06,
            vy: -0.1,
            text: result.hitQuality === 'crit' ? `CRÍTICO -${result.damage}` : `-${result.damage}`,
            color: result.hitQuality === 'crit' ? '#FF5A1F' : '#FFFFFF',
            life: 0.72,
            maxLife: 0.72,
            scale: result.killed ? 1.3 : result.hitQuality === 'crit' ? 1.15 : 0.95,
          });
        }
        setTrainingHud(sim.getSnapshot());
        if (sim.gameOver) {
          fireHeldRef.current = false;
          setAdsActive(false);
          setHighZoom(false);
          setScreen('match_over');
        }
        return;
      }

      if (curScreen === 'pvp_playing') {
        if (now < localDeadUntilRef.current) return;
        const r = roomRef.current;
        if (!r || r.status !== 'playing') return;
        const me = r.players.find((p) => p.id === playerIdRef.current);
        if (!me || !me.alive) return;
        const spec = WEAPONS[me.weapon];
        const serverNow = now + timeOffsetRef.current;

        if (me.swapReadyAt > serverNow) return;
        if (me.reloadingUntil > serverNow) {
          playThrottledEmptyClick(now);
          return;
        }
        const localAmmo = optimisticPvpAmmo ?? me.ammo;
        if (localAmmo <= 0) {
          playThrottledEmptyClick(now);
          socket.send({ type: 'player:reload' });
          soundEngine.playReload(me.weapon, spec.reloadMs);
          return;
        }
        if (now - lastLocalShotAtRef.current < spec.fireIntervalMs) return;
        lastLocalShotAtRef.current = now;

        const nextLocalAmmo = Math.max(0, localAmmo - 1);
        setOptimisticPvpAmmo(nextLocalAmmo);
        soundEngine.playLowAmmoTick(nextLocalAmmo, spec.magazineSize);
        if (nextLocalAmmo === 0) {
          window.setTimeout(() => soundEngine.playReload(me.weapon, spec.reloadMs), 120);
        }

        const aliveOpponents = r.players.filter((p) => p.id !== me.id && p.alive);
        let hitQuality: HitQuality = 'miss';
        let chosenTargetId: string | undefined = aliveOpponents[0]?.id;
        let distanceM = spec.optimalRangeM;

        if (r.settings.mode === 'free_duel') {
          if (aliveOpponents.length > 0) {
            hitQuality = 'body';
            distanceM = visionRef.current?.getCurrent().primary.distanceM ?? spec.optimalRangeM;
          }
        } else if (visionRef.current) {
          const detected = visionRef.current.getShotTarget(now);
          hitQuality = detected.crosshairHit;
          if (detected.id && aliveOpponents.some((o) => o.id === detected.id)) {
            chosenTargetId = detected.id;
          }
          distanceM = detected.distanceM;
        }

        soundEngine.playShot(me.weapon);
        weaponStageRef.current?.triggerShot(me.weapon);
        spawnShotBeams(0.5, 0.5, me.weapon);
        socket.send({
          type: 'shot:fired',
          weapon: me.weapon,
          hitQuality,
          targetId: chosenTargetId,
          distanceM,
          screenX: targetX,
          screenY: targetY,
          ads: adsActiveRef.current,
          headingDeg: headingDegRef.current ?? undefined,
        });
      }
    },
    [socket, spawnBurst, spawnShotBeams, playThrottledEmptyClick, showTransientFeed, showKillBanner, optimisticPvpAmmo, getEffectiveZoom],
  );
  handleFireRef.current = handleFire;

  // Isolated 60fps Canvas loop — only depends on screen and camera ref (never restarts on shot/weapon swap!)
  useEffect(() => {
    if (screen !== 'pvp_playing' && screen !== 'training_playing') return;
    let rafId = 0;
    let lastTime = performance.now();
    let hudSyncTimer = 0;

    const frame = (ts: number) => {
      rafId = window.requestAnimationFrame(frame);
      const rawDt = (ts - lastTime) / 1000;
      lastTime = ts;
      const dt = Math.min(rawDt, 0.05);
      const nowMs = Date.now();

      // Continuous fire while holding button/Space on automatic weapon
      if (
        fireHeldRef.current &&
        !pausedRef.current &&
        nowMs >= localDeadUntilRef.current &&
        WEAPONS[weaponRef.current].automatic
      ) {
        handleFireRef.current();
      }

      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cssW = canvas.clientWidth;
      const cssH = canvas.clientHeight;
      if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
        canvas.width = Math.round(cssW * dpr);
        canvas.height = Math.round(cssH * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      recoilRef.current = Math.max(0, recoilRef.current - dt * 6.5);
      shakeRef.current = Math.max(0, shakeRef.current - dt * 28);
      muzzleFlashRef.current = Math.max(0, muzzleFlashRef.current - dt * 11);
      damageFlashRef.current = Math.max(0, damageFlashRef.current - dt * 2.4);
      hitMarkerRef.current.active = Math.max(0, hitMarkerRef.current.active - dt * 4.5);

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
      for (let i = damageArcsRef.current.length - 1; i >= 0; i--) {
        damageArcsRef.current[i].life -= dt;
        if (damageArcsRef.current[i].life <= 0) damageArcsRef.current.splice(i, 1);
      }
      for (let i = flaresRef.current.length - 1; i >= 0; i--) {
        flaresRef.current[i].life -= dt;
        if (flaresRef.current[i].life <= 0) flaresRef.current.splice(i, 1);
      }

      const shakeX = shakeRef.current > 0.2 ? (Math.random() - 0.5) * shakeRef.current * 2 : 0;
      const shakeY = shakeRef.current > 0.2 ? (Math.random() - 0.5) * shakeRef.current * 2 : 0;

      if (screen === 'training_playing' && trainingRef.current) {
        const sim = trainingRef.current;
        if (!pausedRef.current) {
          sim.update(dt, nowMs, {
            onEnemyCharge: () => {
              soundEngine.playChargeWarning();
            },
            onReloadComplete: () => {
              soundEngine.playReloadComplete();
            },
            onEnemyAttack: (dmg, blocked, sx, sy) => {
              flaresRef.current.push({
                x: sx,
                y: sy,
                weapon: 'carbine',
                color: '#FF5A1F',
                scale: 1.05,
                life: 0.16,
                maxLife: 0.16,
                seed: Math.random() * Math.PI * 2,
              });
              beamsRef.current.push({
                fromX: sx,
                fromY: sy,
                toX: 0.5,
                toY: blocked ? 0.58 : 0.84,
                color: '#FF5A1F',
                life: 0.15,
                maxLife: 0.15,
                width: 3.4,
              });
              if (blocked) {
                soundEngine.playBlocked();
                spawnBurst(0.5, 0.58, '#10D68E', 10, 0.3);
                calloutsRef.current.push({
                  x: sx,
                  y: sy,
                  vy: -0.06,
                  text: 'BLOQUEADO',
                  color: '#10D68E',
                  life: 0.7,
                  maxLife: 0.7,
                  scale: 1,
                });
              } else {
                soundEngine.playIncomingHit(sim.gameOver);
                damageFlashRef.current = 0.85;
                shakeRef.current = Math.max(shakeRef.current, 10);
                const horizFovRad = 1.05 / Math.max(1, getEffectiveZoom(sim.weapon));
                damageArcsRef.current.push({
                  angleRad: -Math.PI * 0.5 + (sx - 0.5) * horizFovRad,
                  life: 1.15,
                  maxLife: 1.15,
                });
                calloutsRef.current.push({
                  x: 0.5,
                  y: 0.36,
                  vy: -0.06,
                  text: `-${dmg} VIDA`,
                  color: '#EF4444',
                  life: 0.75,
                  maxLife: 0.75,
                  scale: 1.15,
                });
              }
              setTrainingHud(sim.getSnapshot());
              if (sim.gameOver) {
                fireHeldRef.current = false;
                setAdsActive(false);
                setHighZoom(false);
                setScreen('match_over');
              }
            },
          });
        }

        const spec = WEAPONS[sim.weapon];
        const reloadProgress =
          sim.reloadingUntil > nowMs && sim.reloadingDurationMs > 0
            ? Math.max(0, Math.min(1, (nowMs - sim.reloadingStartedAt) / sim.reloadingDurationMs))
            : 0;
        const swapProgress =
          sim.swapReadyAt > nowMs ? Math.max(0, Math.min(1, (sim.swapReadyAt - nowMs) / spec.drawMs)) : 0;
        const shieldActive = sim.shieldActiveUntil > nowMs;
        const shieldProgress = shieldActive
          ? Math.max(0, Math.min(1, (sim.shieldActiveUntil - nowMs) / 2400))
          : 0;

        renderArFrame(ctx, {
          width: cssW,
          height: cssH,
          nowMs,
          weapon: sim.weapon,
          ammo: sim.ammo,
          maxAmmo: spec.magazineSize,
          reloadProgress,
          activeReloadAttempted: sim.activeReloadAttempted,
          swapProgress,
          timeSinceShotSec: (nowMs - sim.lastShotAt) / 1000,
          shieldActive,
          shieldProgress,
          recoil: recoilRef.current,
          shakeX,
          shakeY,
          hitMarker: hitMarkerRef.current,
          muzzleFlash: muzzleFlashRef.current,
          damageFlash: damageFlashRef.current,
          isPvp: false,
          pvpMode: 'color_ar',
          target: null,
          allTargets: [],
          drones: sim.drones,
          beams: beamsRef.current,
          particles: particlesRef.current,
          callouts: calloutsRef.current,
          simulatedArena: isSimulatedRef.current,
          lookOffsetX: sim.lookOffsetX,
          lookOffsetY: sim.lookOffsetY,
          reticleX: reticleRef.current.x,
          reticleY: reticleRef.current.y,
          showViewmodel: false,
          adsActive: adsActiveRef.current && spec.opticType !== 'none',
          adsZoom: getEffectiveZoom(sim.weapon),
          hp: sim.hp,
          maxHp: sim.maxHp,
          alive: !sim.gameOver,
          regenerating: sim.regenerating,
          damageArcs: damageArcsRef.current,
          flares: flaresRef.current,
        });

        if (
          !pausedRef.current &&
          !sim.gameOver &&
          sim.hp > 0 &&
          sim.hp / Math.max(1, sim.maxHp) <= 0.42
        ) {
          const ratio = sim.hp / Math.max(1, sim.maxHp);
          const intervalMs = Math.max(540, 540 + (ratio / 0.42) * 560);
          if (nowMs - lastHeartbeatAtRef.current >= intervalMs) {
            lastHeartbeatAtRef.current = nowMs;
            soundEngine.playHeartbeat(1 - ratio / 0.42 + 0.3);
          }
        }

        hudSyncTimer += dt;
        if (hudSyncTimer >= 0.09) {
          hudSyncTimer = 0;
          setTrainingHud(sim.getSnapshot());
        }
      } else if (screen === 'pvp_playing') {
        const r = roomRef.current;
        const me = r?.players.find((p) => p.id === playerIdRef.current);
        const opponents = r?.players.filter((p) => p.id !== playerIdRef.current && p.alive) ?? [];
        const pvpMode: MatchMode = r?.settings.mode ?? 'color_ar';
        const myWeapon = me?.weapon ?? weaponRef.current;
        const spec = WEAPONS[myWeapon];

        // Multi-opponent vision candidates synced to exact viewport aspect & optical zoom!
        const candidates: TargetCandidate[] = opponents.map((op) => ({
          id: op.id,
          name: op.name,
          vestColor: op.vestColor,
          customTarget: opponents.length === 1 ? calibratedRef.current : null,
        }));

        const aimY = adsActiveRef.current && spec.opticType !== 'none' ? 0.485 : 0.5;
        // Run vision tracker in both color_ar and free_duel so opponent phone flares & damage direction stay anchored visually
        const visionOut =
          visionRef.current
            ? visionRef.current.processMulti(
                camera.videoRef.current,
                candidates,
                cssW,
                cssH,
                getResidualDigitalScale(myWeapon),
                isMirroredRef.current,
                nowMs,
                getEffectiveZoom(myWeapon),
                0.5,
                aimY,
              )
            : { primary: null, all: [] };

        const detected = visionOut.primary;
        const nowLocked = pvpMode === 'color_ar' && Boolean(detected && detected.crosshairHit !== 'miss');
        if (nowLocked && !lastLockStateRef.current) {
          soundEngine.playLockChirp();
        }
        lastLockStateRef.current = nowLocked;

        const serverNow = nowMs + timeOffsetRef.current;
        const reloadProgress =
          me && me.reloadingUntil > serverNow && me.reloadingDurationMs > 0
            ? Math.max(0, Math.min(1, (serverNow - me.reloadingStartedAt) / me.reloadingDurationMs))
            : 0;
        const swapProgress =
          me && me.swapReadyAt > serverNow
            ? Math.max(0, Math.min(1, (me.swapReadyAt - serverNow) / spec.drawMs))
            : 0;
        const shieldActive = Boolean(me && me.shieldActiveUntil > serverNow);
        const shieldProgress = shieldActive && me
          ? Math.max(0, Math.min(1, (me.shieldActiveUntil - serverNow) / 2400))
          : 0;

        renderArFrame(ctx, {
          width: cssW,
          height: cssH,
          nowMs,
          weapon: myWeapon,
          ammo: optimisticPvpAmmoRef.current ?? me?.ammo ?? spec.magazineSize,
          maxAmmo: me?.maxAmmo ?? spec.magazineSize,
          reloadProgress,
          activeReloadAttempted: Boolean(me?.activeReloadAttempted),
          swapProgress,
          timeSinceShotSec: (nowMs - lastLocalShotAtRef.current) / 1000,
          shieldActive,
          shieldProgress,
          recoil: recoilRef.current,
          shakeX,
          shakeY,
          hitMarker: hitMarkerRef.current,
          muzzleFlash: muzzleFlashRef.current,
          damageFlash: damageFlashRef.current,
          isPvp: true,
          pvpMode,
          target: detected,
          allTargets: visionOut.all,
          drones: [],
          beams: beamsRef.current,
          particles: particlesRef.current,
          callouts: calloutsRef.current,
          simulatedArena: isSimulatedRef.current,
          lookOffsetX: 0,
          lookOffsetY: 0,
          reticleX: 0.5,
          reticleY: 0.5,
          showViewmodel: false,
          adsActive: adsActiveRef.current && spec.opticType !== 'none',
          adsZoom: getEffectiveZoom(myWeapon),
          hp: me?.hp ?? 100,
          maxHp: me?.maxHp ?? 100,
          alive: (me?.alive ?? true) && nowMs >= localDeadUntilRef.current,
          regenerating: Boolean(me?.regenerating),
          damageArcs: damageArcsRef.current,
          flares: flaresRef.current,
          opponentOptics: opponents.map(
            (op): OpponentOpticState => ({
              playerId: op.id,
              weapon: op.weapon,
              adsActive: Boolean(op.adsActive),
            }),
          ),
        });

        const pvpHp = me?.hp ?? 100;
        const pvpMaxHp = Math.max(1, me?.maxHp ?? 100);
        if (
          !pausedRef.current &&
          me?.alive &&
          nowMs >= localDeadUntilRef.current &&
          pvpHp > 0 &&
          pvpHp / pvpMaxHp <= 0.42
        ) {
          const ratio = pvpHp / pvpMaxHp;
          const intervalMs = Math.max(540, 540 + (ratio / 0.42) * 560);
          if (nowMs - lastHeartbeatAtRef.current >= intervalMs) {
            lastHeartbeatAtRef.current = nowMs;
            soundEngine.playHeartbeat(1 - ratio / 0.42 + 0.3);
          }
        }
      }
    };

    rafId = window.requestAnimationFrame(frame);
    return () => window.cancelAnimationFrame(rafId);
  }, [screen, camera.videoRef, getEffectiveZoom, getResidualDigitalScale]);

  // Keyboard bindings with hold-to-fire on Space
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (screen === 'title' && (e.code === 'Enter' || e.code === 'Space')) {
        e.preventDefault();
        if (inviteCode) handleOpenLobby();
        else void handleStartTraining();
        return;
      }
      if (screen !== 'pvp_playing' && screen !== 'training_playing') return;
      if (e.code === 'Escape') {
        e.preventDefault();
        setPaused((prev) => !prev);
      } else if (e.code === 'Space') {
        e.preventDefault();
        if (!e.repeat) {
          fireHeldRef.current = true;
          handleFire();
        }
      } else if (e.code === 'KeyR') {
        handleReload();
      } else if (e.code === 'KeyQ' || e.code === 'KeyF') {
        if (WEAPONS[weaponRef.current].opticType !== 'none') setAdsActive((v) => !v);
      } else if (e.code === 'KeyE' || e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
        handleShield();
      } else if (e.code === 'Digit1') {
        handleSelectWeapon('pulse');
      } else if (e.code === 'Digit2') {
        handleSelectWeapon('smg');
      } else if (e.code === 'Digit3') {
        handleSelectWeapon('carbine');
      } else if (e.code === 'Digit4') {
        handleSelectWeapon('rifle');
      } else if (e.code === 'Digit5') {
        handleSelectWeapon('scatter');
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        fireHeldRef.current = false;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [screen, inviteCode, handleOpenLobby, handleStartTraining, handleFire, handleReload, handleShield, handleSelectWeapon]);

  const handleToggleMute = useCallback(() => {
    setMuted(soundEngine.toggleMute());
  }, []);

  const handleReturnToTitle = useCallback(() => {
    fireHeldRef.current = false;
    localDeadUntilRef.current = 0;
    damageArcsRef.current = [];
    flaresRef.current = [];
    setKillBanner(null);
    setAdsActive(false);
    setHighZoom(false);
    if (socket.room) socket.leaveRoom();
    camera.stopCamera();
    setPaused(false);
    setEndedRoom(null);
    setOptimisticPvpAmmo(null);
    setScreen('title');
  }, [socket, camera]);

  const getWeaponStageState = useCallback((): WeaponStageInputState => {
    const nowMs = Date.now();
    const curScreen = screenRef.current;
    const motionAgeMs = nowMs - lastMotionAtRef.current;
    const activeRun = motionAgeMs < 950 ? runIntensityRef.current * Math.max(0, 1 - motionAgeMs / 950) : 0;
    if (curScreen === 'training_playing' && trainingRef.current) {
      const sim = trainingRef.current;
      const spec = WEAPONS[sim.weapon];
      return {
        weapon: sim.weapon,
        reloadProgress:
          sim.reloadingUntil > nowMs && sim.reloadingDurationMs > 0
            ? Math.max(0, Math.min(1, (nowMs - sim.reloadingStartedAt) / sim.reloadingDurationMs))
            : 0,
        swapProgress:
          sim.swapReadyAt > nowMs ? Math.max(0, Math.min(1, (sim.swapReadyAt - nowMs) / spec.drawMs)) : 0,
        timeSinceShotSec: (nowMs - sim.lastShotAt) / 1000,
        reticleX: reticleRef.current.x,
        reticleY: reticleRef.current.y,
        swayX: sim.lookOffsetX * 2.2,
        swayY: sim.lookOffsetY * 2.2,
        runIntensity: activeRun,
        adsActive: adsActiveRef.current && spec.opticType !== 'none',
        videoEl: isSimulatedRef.current ? null : camera.videoRef.current,
      };
    }

    const r = roomRef.current;
    const me = r?.players.find((p) => p.id === playerIdRef.current);
    const activeW = me?.weapon ?? weaponRef.current;
    const spec = WEAPONS[activeW];
    const sNow = nowMs + timeOffsetRef.current;
    return {
        weapon: activeW,
        reloadProgress:
          me && me.reloadingUntil > sNow && me.reloadingDurationMs > 0
            ? Math.max(0, Math.min(1, (sNow - me.reloadingStartedAt) / me.reloadingDurationMs))
            : 0,
        swapProgress:
          me && me.swapReadyAt > sNow ? Math.max(0, Math.min(1, (me.swapReadyAt - sNow) / spec.drawMs)) : 0,
        timeSinceShotSec: (nowMs - lastLocalShotAtRef.current) / 1000,
        reticleX: 0.5,
        reticleY: 0.5,
        swayX: 0,
        swayY: 0,
        runIntensity: activeRun,
        adsActive: adsActiveRef.current && spec.opticType !== 'none',
        videoEl: isSimulatedRef.current ? null : camera.videoRef.current,
      };
  }, [camera.videoRef]);

  const serverNow = clockTick + socket.timeOffsetMs;
  const activeRoom = socket.room;
  const mePvp = activeRoom?.players.find((p) => p.id === socket.playerId) ?? null;
  const oppPvp = activeRoom?.players.find((p) => p.id !== socket.playerId) ?? null;
  const activeWeapon = screen === 'pvp_playing' ? (mePvp?.weapon ?? weapon) : trainingHud.weapon;
  const activeSpec = WEAPONS[activeWeapon];
  const effectiveAds = adsActive && activeSpec.opticType !== 'none';
  const curHp = screen === 'pvp_playing' ? (mePvp?.hp ?? 100) : trainingHud.hp;
  const curMaxHp = Math.max(1, screen === 'pvp_playing' ? (mePvp?.maxHp ?? 100) : trainingHud.maxHp);
  const curAlive =
    (screen === 'pvp_playing' ? (mePvp?.alive ?? true) : !trainingHud.gameOver) &&
    clockTick >= localDeadUntilRef.current;
  const curRegenerating = screen === 'pvp_playing' ? Boolean(mePvp?.regenerating) : trainingHud.regenerating;
  const injuryRatio = Math.max(0, Math.min(1, 1 - curHp / curMaxHp));
  const opticalZoom = effectiveAds
    ? highZoom && activeSpec.adsZoomHigh
      ? activeSpec.adsZoomHigh
      : activeSpec.adsZoom
    : activeSpec.zoom;
  const digitalScale = Math.max(1, opticalZoom / Math.max(1, camera.hardwareZoom));
  const isPlayingScreen = screen === 'pvp_playing' || screen === 'training_playing';

  useEffect(() => {
    if (isPlayingScreen && !camera.isSimulated && camera.status === 'active') {
      void camera.applyOpticalZoom(opticalZoom);
    }
  }, [isPlayingScreen, opticalZoom, camera.isSimulated, camera.status, camera.applyOpticalZoom]);

  const pvpReloadProgress =
    mePvp && mePvp.reloadingUntil > serverNow && mePvp.reloadingDurationMs > 0
      ? Math.max(0, Math.min(1, (serverNow - mePvp.reloadingStartedAt) / mePvp.reloadingDurationMs))
      : 0;
  const trainReloadProgress =
    trainingHud.reloadingUntil > clockTick && trainingHud.reloadingDurationMs > 0
      ? Math.max(0, Math.min(1, (clockTick - trainingHud.reloadingStartedAt) / trainingHud.reloadingDurationMs))
      : 0;

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#0B0E11]">
      {screen === 'title' && (
        <TitleScreen
          muted={muted}
          onToggleMute={handleToggleMute}
          onStartTraining={() => void handleStartTraining()}
          onOpenLobby={handleOpenLobby}
          onOpenRange={() => {
            soundEngine.unlock();
            setScreen('range');
          }}
          hasInviteCode={inviteCode}
          onlineCount={socket.onlinePlayers.filter((p) => p.id !== socket.onlineId).length}
        />
      )}

      {screen === 'range' && (
        <WeaponRange
          muted={muted}
          onToggleMute={handleToggleMute}
          onBack={handleReturnToTitle}
        />
      )}

      {screen === 'lobby' && (
        <LobbyModal
          connected={socket.connected}
          room={socket.room}
          playerId={socket.playerId}
          onlineId={socket.onlineId}
          onlinePlayers={socket.onlinePlayers}
          sentInvites={socket.sentInvites}
          inviteNotice={socket.inviteNotice}
          error={socket.error}
          playerName={playerName}
          vestColor={vestColor}
          weapon={weapon}
          initialJoinCode={inviteCode ?? ''}
          onChangeName={handleChangeName}
          onChangeVest={handleChangeVest}
          onChangeWeapon={handleSelectWeapon}
          onCreateRoom={(settings) => {
            soundEngine.unlock();
            requestSensorPermissions();
            socket.send({
              type: 'room:create',
              name: playerName || 'Jogador',
              vestColor,
              weapon,
              settings,
            });
          }}
          onJoinRoom={(code) => {
            soundEngine.unlock();
            requestSensorPermissions();
            socket.send({
              type: 'room:join',
              code,
              name: playerName || 'Jogador',
              vestColor,
              weapon,
            });
          }}
          onLeaveRoom={() => {
            pendingInviteTargetRef.current = null;
            socket.leaveRoom();
          }}
          onInvitePlayer={(targetId) => {
            soundEngine.unlock();
            requestSensorPermissions();
            if (socket.room) {
              socket.sendInvite(targetId);
            } else {
              pendingInviteTargetRef.current = targetId;
              socket.send({
                type: 'room:create',
                name: playerName || 'Jogador',
                vestColor,
                weapon,
              });
            }
          }}
          onUpdateSettings={(settings) => socket.send({ type: 'match:configure', settings })}
          onStartMatch={() => {
            soundEngine.unlock();
            requestSensorPermissions();
            socket.send({ type: 'match:start' });
          }}
          onBack={() => {
            pendingInviteTargetRef.current = null;
            handleReturnToTitle();
          }}
          onClearError={socket.clearError}
          onClearInviteNotice={socket.clearInviteNotice}
          onOpenVestBeacon={() => setVestBeaconOpen(true)}
        />
      )}

      {isPlayingScreen && (
        <div
          className="game-touch-lock relative h-full w-full overflow-hidden bg-[#0B0E11]"
          onContextMenu={(e) => e.preventDefault()}
          onPointerMove={(e) => {
            if (screen !== 'training_playing') return;
            const rect = e.currentTarget.getBoundingClientRect();
            const nx = Math.max(0.05, Math.min(0.95, (e.clientX - rect.left) / rect.width));
            const ny = Math.max(0.08, Math.min(0.88, (e.clientY - rect.top) / rect.height));
            reticleRef.current = { x: nx, y: ny };
          }}
          onPointerDown={(e) => {
            if (e.button === 2) {
              e.preventDefault();
              if (WEAPONS[activeWeapon].opticType !== 'none') setAdsActive((v) => !v);
              return;
            }
            e.preventDefault();
            fireHeldRef.current = true;
            if (screen === 'training_playing') {
              const rect = e.currentTarget.getBoundingClientRect();
              const nx = Math.max(0.05, Math.min(0.95, (e.clientX - rect.left) / rect.width));
              const ny = Math.max(0.08, Math.min(0.88, (e.clientY - rect.top) / rect.height));
              reticleRef.current = { x: nx, y: ny };
              handleFire(nx, ny);
            } else {
              handleFire(0.5, 0.5);
            }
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

          <canvas
            ref={canvasRef}
            className="pointer-events-none absolute inset-0 z-10 h-full w-full"
          />

          <WeaponStageCanvas ref={weaponStageRef} getState={getWeaponStageState} />

          <OpticOverlay
            active={effectiveAds}
            type={activeSpec.opticType}
            zoomFactor={opticalZoom}
            highZoomAvailable={Boolean(activeSpec.adsZoomHigh)}
            isHighZoom={highZoom}
            usesHardwareZoom={camera.supportsHardwareZoom && camera.hardwareZoom > 1.05}
            onToggleZoomStep={() => setHighZoom((v) => !v)}
          />

          {/* Full-screen damage & death crimson overlay sitting above the 3D weapon & optics */}
          {(!curAlive || injuryRatio > 0.08) && (
            <div
              className="pointer-events-none absolute inset-0 z-[15] transition-opacity duration-300"
              style={
                !curAlive
                  ? {
                      background:
                        'radial-gradient(circle at 50% 50%, rgba(185, 18, 22, 0.72) 0%, rgba(110, 6, 10, 0.94) 100%)',
                    }
                  : {
                      background: `radial-gradient(circle at 50% 50%, rgba(180, 14, 20, ${Math.max(0, (injuryRatio - 0.52) * 0.3)}) ${Math.round(Math.max(10, 42 - injuryRatio * 24))}%, rgba(155, 8, 12, ${(Math.pow(injuryRatio, 0.9) * 0.7).toFixed(3)}) 100%)`,
                    }
              }
            />
          )}

          <GameHud
            mode={screen === 'pvp_playing' ? 'pvp' : 'training'}
            pvpMode={activeRoom?.settings.mode ?? 'color_ar'}
            hp={curHp}
            maxHp={curMaxHp}
            regenerating={curRegenerating}
            ammo={screen === 'pvp_playing' ? (optimisticPvpAmmo ?? mePvp?.ammo ?? WEAPONS[activeWeapon].magazineSize) : trainingHud.ammo}
            maxAmmo={screen === 'pvp_playing' ? (mePvp?.maxAmmo ?? WEAPONS[activeWeapon].magazineSize) : trainingHud.maxAmmo}
            ammoByWeapon={
              screen === 'pvp_playing'
                ? (mePvp?.ammoByWeapon ?? createFullAmmoMap())
                : trainingHud.ammoByWeapon
            }
            isReloading={
              screen === 'pvp_playing'
                ? Boolean(mePvp && mePvp.reloadingUntil > serverNow)
                : trainingHud.reloadingUntil > clockTick
            }
            reloadProgress={screen === 'pvp_playing' ? pvpReloadProgress : trainReloadProgress}
            activeReloadAttempted={
              screen === 'pvp_playing'
                ? Boolean(mePvp?.activeReloadAttempted)
                : trainingHud.activeReloadAttempted
            }
            isSwapping={
              screen === 'pvp_playing'
                ? Boolean(mePvp && mePvp.swapReadyAt > serverNow)
                : trainingHud.swapReadyAt > clockTick
            }
            shieldActive={
              screen === 'pvp_playing'
                ? Boolean(mePvp && mePvp.shieldActiveUntil > serverNow)
                : trainingHud.shieldActiveUntil > clockTick
            }
            shieldCooldownSec={
              screen === 'pvp_playing'
                ? Math.max(0, ((mePvp?.shieldCooldownUntil ?? 0) - serverNow) / 1000)
                : Math.max(0, (trainingHud.shieldCooldownUntil - clockTick) / 1000)
            }
            weapon={activeWeapon}
            score={screen === 'pvp_playing' ? (mePvp?.score ?? 0) : trainingHud.score}
            kills={screen === 'pvp_playing' ? (mePvp?.kills ?? 0) : trainingHud.kills}
            targetKills={activeRoom?.settings.targetKills}
            wave={trainingHud.wave}
            combo={screen === 'pvp_playing' ? (mePvp?.combo ?? 0) : trainingHud.combo}
            timeRemainingSec={
              activeRoom && activeRoom.status === 'playing'
                ? Math.max(0, (activeRoom.matchEndsAt - serverNow) / 1000)
                : activeRoom?.settings.durationSec
            }
            countdownSec={
              activeRoom && activeRoom.status === 'countdown'
                ? Math.max(0, Math.ceil((activeRoom.countdownEndsAt - serverNow) / 1000))
                : undefined
            }
            opponentName={oppPvp?.name}
            opponentHp={oppPvp?.hp}
            opponentMaxHp={oppPvp?.maxHp}
            opponentKills={oppPvp?.kills}
            alive={curAlive}
            respawnSec={
              mePvp && !mePvp.alive && mePvp.respawnAt > serverNow
                ? Math.ceil((mePvp.respawnAt - serverNow) / 1000)
                : !curAlive && screen === 'pvp_playing' && localDeadUntilRef.current > clockTick
                  ? Math.ceil((localDeadUntilRef.current - clockTick) / 1000)
                  : 0
            }
            calibratedHex={calibratedTarget?.hex ?? null}
            muted={muted}
            killFeedText={killFeedText}
            killBanner={killBanner}
            isSimulatedCamera={camera.isSimulated}
            detectorStatus={detectorStatus}
            connected={socket.connected}
            adsActive={effectiveAds}
            onToggleAds={() => {
              if (activeSpec.opticType !== 'none') setAdsActive((v) => !v);
            }}
            onFireStart={() => {
              fireHeldRef.current = true;
              handleFire();
            }}
            onFireEnd={() => {
              fireHeldRef.current = false;
            }}
            onReload={handleReload}
            onShield={handleShield}
            onSelectWeapon={handleSelectWeapon}
            onCalibrate={handleCalibrate}
            onFlipCamera={() => void camera.flipCamera()}
            onToggleMute={handleToggleMute}
            onPause={() => {
              fireHeldRef.current = false;
              setPaused(true);
            }}
          />

          {paused && (
            <div
              className="fixed inset-0 z-40 flex items-center justify-center bg-[#0B0E11]/82 p-5"
              onPointerDown={(e) => e.stopPropagation()}
            >
              <div className="animate-panel-in w-full max-w-sm rounded-2xl border border-white/15 bg-[#13181D] p-6 text-center text-[#F3F5F7]">
                <h2 className="font-display text-4xl font-bold">Pausado</h2>
                <p className="mt-1 text-sm text-[#9AA5B1]">
                  {screen === 'pvp_playing'
                    ? `Sala ${activeRoom?.code ?? ''} · O duelo continua ao vivo`
                    : `Onda ${trainingHud.wave} · ${trainingHud.score} pontos`}
                </p>
                <div className="mt-6 flex flex-col gap-2.5">
                  <button
                    type="button"
                    onClick={() => setPaused(false)}
                    className="flex min-h-[48px] items-center justify-center gap-2 rounded-lg bg-[#FF5A1F] px-5 py-3 text-base font-semibold text-white"
                  >
                    <Play className="h-4 w-4 fill-current" />
                    <span>Continuar</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setVestBeaconOpen(true)}
                    className="flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-white/15 bg-[#0B0E11] px-4 py-2 text-sm font-medium text-[#CBD4DD]"
                  >
                    <Shield className="h-4 w-4" />
                    <span>Alvo colorido no peito</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleReturnToTitle}
                    className="flex min-h-[44px] items-center justify-center rounded-lg border border-white/15 bg-transparent px-4 py-2 text-sm font-medium text-[#CBD4DD] hover:text-white"
                  >
                    Voltar ao menu
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {screen === 'match_over' && lastActiveMode === 'pvp' && endedRoom && (
        <ResultModal
          mode="pvp"
          won={endedRoom.winnerId === socket.playerId}
          title={endedRoom.winnerId === socket.playerId ? 'Vitória!' : 'Fim de Duelo'}
          subtitle={endedRoom.lastEvent || 'Partida encerrada.'}
          players={endedRoom.players}
          myPlayerId={socket.playerId}
          stats={(() => {
            const me = endedRoom.players.find((p) => p.id === socket.playerId);
            const acc = me && me.shots > 0 ? Math.round((me.hits / me.shots) * 100) : 0;
            return [
              { label: 'Abates', value: String(me?.kills ?? 0) },
              { label: 'Críticos', value: String(me?.crits ?? 0) },
              { label: 'Precisão', value: `${acc}%` },
              { label: 'Pontuação', value: String(me?.score ?? 0) },
            ];
          })()}
          canRestart={socket.playerId === endedRoom.hostId}
          onRestart={() => socket.send({ type: 'match:rematch' })}
          onExit={handleReturnToTitle}
        />
      )}

      {screen === 'match_over' && lastActiveMode === 'training' && (
        <ResultModal
          mode="training"
          won={trainingHud.score >= trainingHud.bestScore && trainingHud.score > 0}
          title={trainingHud.score >= trainingHud.bestScore && trainingHud.score > 0 ? 'Novo Recorde!' : 'Treino Encerrado'}
          subtitle={`Você alcançou a Onda ${trainingHud.wave} · Recorde local: ${trainingHud.bestScore}`}
          stats={[
            { label: 'Pontos', value: String(trainingHud.score) },
            { label: 'Alvos', value: String(trainingHud.kills) },
            { label: 'Críticos', value: String(trainingHud.crits) },
            { label: 'Precisão', value: `${trainingHud.shots > 0 ? Math.round((trainingHud.hits / trainingHud.shots) * 100) : 0}%` },
          ]}
          canRestart={true}
          onRestart={() => void handleStartTraining()}
          onExit={handleReturnToTitle}
        />
      )}

      {vestBeaconOpen && (
        <div
          className="fixed inset-0 z-50 flex flex-col items-center justify-center p-8"
          style={{ backgroundColor: VEST_COLORS[vestColor].hex }}
        >
          <button
            type="button"
            onClick={() => setVestBeaconOpen(false)}
            aria-label="Fechar alvo"
            className="absolute right-5 top-5 flex h-12 w-12 items-center justify-center rounded-full bg-black/50 text-white"
          >
            <X className="h-6 w-6" />
          </button>
          <div className="flex h-64 w-64 items-center justify-center rounded-full border-[14px] border-black/85">
            <div className="flex h-36 w-36 items-center justify-center rounded-full border-[10px] border-white/95">
              <div className="h-12 w-12 rounded-full bg-black/90" />
            </div>
          </div>
          <p className="mt-8 rounded-lg bg-black/60 px-4 py-2 text-center text-sm font-semibold text-white">
            Alvo {VEST_COLORS[vestColor].label} — mostre esta tela para o rival calibrar ou mirar
          </p>
        </div>
      )}

      {socket.incomingInvite && screen !== 'pvp_playing' && (
        <div
          className="fixed inset-x-0 bottom-5 z-50 mx-auto w-[calc(100%-2rem)] max-w-md px-1 sm:bottom-8"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div className="animate-panel-in rounded-2xl border border-[#FF5A1F]/45 bg-[#13181D] p-5 text-[#F3F5F7] shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <span
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-white/25"
                  style={{ backgroundColor: VEST_COLORS[socket.incomingInvite.fromVestColor].hex }}
                >
                  <Users className="h-5 w-5 text-[#0B0E11]" />
                </span>
                <div>
                  <h3 className="font-display text-2xl font-bold leading-tight text-white">
                    Convite para duelo
                  </h3>
                  <p className="mt-0.5 text-sm text-[#CBD4DD]">
                    <span className="font-semibold text-white">{socket.incomingInvite.fromName}</span>{' '}
                    chamou você para a sala{' '}
                    <span className="font-mono font-semibold text-[#FF9B70]">
                      {socket.incomingInvite.roomCode}
                    </span>
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Recusar convite"
                onClick={() => socket.respondInvite(socket.incomingInvite!.id, false)}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#9AA5B1] hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="mt-2 text-xs text-[#9AA5B1]">
              Modo:{' '}
              {socket.incomingInvite.mode === 'free_duel' ? 'Duelo Rápido' : 'Mira AR por Cor'}
            </p>

            <div className="mt-4 grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => socket.respondInvite(socket.incomingInvite!.id, false)}
                className="flex min-h-[46px] items-center justify-center rounded-lg border border-white/15 bg-[#0B0E11] px-4 py-2 text-sm font-semibold text-[#CBD4DD] transition-colors hover:border-white/30 hover:text-white"
              >
                Recusar
              </button>
              <button
                type="button"
                onClick={() => {
                  const inv = socket.incomingInvite!;
                  soundEngine.unlock();
                  requestSensorPermissions();
                  pendingInviteTargetRef.current = null;
                  fireHeldRef.current = false;
                  camera.stopCamera();
                  setPaused(false);
                  setEndedRoom(null);
                  setScreen('lobby');
                  socket.respondInvite(inv.id, true);
                  socket.send({
                    type: 'room:join',
                    code: inv.roomCode,
                    name: playerName || 'Jogador',
                    vestColor,
                    weapon,
                  });
                }}
                className="flex min-h-[46px] items-center justify-center rounded-lg bg-[#FF5A1F] px-4 py-2 text-sm font-semibold text-white transition-transform hover:bg-[#FF6B36] active:scale-[0.98]"
              >
                Aceitar e entrar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
