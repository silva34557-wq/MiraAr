export type WeaponId = 'pulse' | 'smg' | 'carbine' | 'rifle' | 'scatter';
export type VestColorId = 'orange' | 'cyan' | 'lime' | 'magenta' | 'yellow' | 'red';
export type MatchMode = 'color_ar' | 'free_duel';
export type MatchStatus = 'lobby' | 'countdown' | 'playing' | 'ended';
export type HitQuality = 'crit' | 'body' | 'miss';

export interface WeaponSpec {
  id: WeaponId;
  name: string;
  shortName: string;
  caliber: string;
  damage: number;
  critMultiplier: number;
  magazineSize: number;
  reloadMs: number;
  tacticalReloadMs: number;
  drawMs: number;
  fireIntervalMs: number;
  zoom: number;
  adsZoom: number;
  adsZoomHigh?: number;
  opticType: 'none' | 'reflex' | 'sniper';
  beamColor: string;
  recoilKick: number;
  pellets: number;
  spread: number;
  optimalRangeM: number;
  maxRangeM: number;
  minFalloff: number;
  damageType: string;
  automatic: boolean;
  description: string;
}

export const WEAPONS: Record<WeaponId, WeaponSpec> = {
  pulse: {
    id: 'pulse',
    name: 'Pistola 9mm',
    shortName: 'Pistola',
    caliber: '9×19mm',
    damage: 20,
    critMultiplier: 1.85,
    magazineSize: 15,
    reloadMs: 1350,
    tacticalReloadMs: 1050,
    drawMs: 240,
    fireIntervalMs: 210,
    zoom: 1,
    adsZoom: 1,
    opticType: 'none',
    beamColor: '#FDE68A',
    recoilKick: 0.95,
    pellets: 1,
    spread: 0.01,
    optimalRangeM: 9,
    maxRangeM: 22,
    minFalloff: 0.45,
    damageType: '9mm Impacto',
    automatic: false,
    description: 'Semiautomática leve e ágil',
  },
  smg: {
    id: 'smg',
    name: 'Submetralhadora',
    shortName: 'SMG',
    caliber: '.45 ACP',
    damage: 13,
    critMultiplier: 1.5,
    magazineSize: 30,
    reloadMs: 1650,
    tacticalReloadMs: 1350,
    drawMs: 290,
    fireIntervalMs: 92,
    zoom: 1,
    adsZoom: 1.45,
    opticType: 'reflex',
    beamColor: '#FDBA74',
    recoilKick: 0.75,
    pellets: 1,
    spread: 0.022,
    optimalRangeM: 6,
    maxRangeM: 16,
    minFalloff: 0.35,
    damageType: 'Rajada Leve',
    automatic: true,
    description: 'Rajada rápida de perto',
  },
  carbine: {
    id: 'carbine',
    name: 'Fuzil de Assalto',
    shortName: 'Fuzil',
    caliber: '5.56 NATO',
    damage: 24,
    critMultiplier: 1.75,
    magazineSize: 24,
    reloadMs: 1950,
    tacticalReloadMs: 1550,
    drawMs: 360,
    fireIntervalMs: 128,
    zoom: 1.15,
    adsZoom: 1.85,
    opticType: 'reflex',
    beamColor: '#FF8A4C',
    recoilKick: 1.15,
    pellets: 1,
    spread: 0.012,
    optimalRangeM: 14,
    maxRangeM: 34,
    minFalloff: 0.6,
    damageType: 'Perfurante',
    automatic: true,
    description: 'Automático estável e potente',
  },
  rifle: {
    id: 'rifle',
    name: 'Rifle Sniper',
    shortName: 'Sniper',
    caliber: '.338 Lapua',
    damage: 56,
    critMultiplier: 2.15, // 120 dmg crit (1-shot elimination)
    magazineSize: 5,
    reloadMs: 2350,
    tacticalReloadMs: 1900,
    drawMs: 460,
    fireIntervalMs: 920,
    zoom: 1.65,
    adsZoom: 3.5,
    adsZoomHigh: 5.5,
    opticType: 'sniper',
    beamColor: '#BAE6FD',
    recoilKick: 2.15,
    pellets: 1,
    spread: 0.002,
    optimalRangeM: 26,
    maxRangeM: 60,
    minFalloff: 0.85,
    damageType: 'Calibre Pesado',
    automatic: false,
    description: 'Zoom óptico e ferrolho manual',
  },
  scatter: {
    id: 'scatter',
    name: 'Escopeta Pump',
    shortName: 'Escopeta',
    caliber: '12 Gauge',
    damage: 18,
    critMultiplier: 1.35,
    magazineSize: 6,
    reloadMs: 2100,
    tacticalReloadMs: 1700,
    drawMs: 390,
    fireIntervalMs: 780,
    zoom: 1,
    adsZoom: 1,
    opticType: 'none',
    beamColor: '#FCD34D',
    recoilKick: 2.35,
    pellets: 5,
    spread: 0.068,
    optimalRangeM: 4,
    maxRangeM: 10,
    minFalloff: 0.25,
    damageType: 'Chumbo Grosso',
    automatic: false,
    description: 'Chumbo pesado com ação pump',
  },
};

export const WEAPON_LIST: WeaponSpec[] = [
  WEAPONS.pulse,
  WEAPONS.smg,
  WEAPONS.carbine,
  WEAPONS.rifle,
  WEAPONS.scatter,
];

export const ACTIVE_RELOAD_WINDOW_START = 0.52;
export const ACTIVE_RELOAD_WINDOW_END = 0.74;
export const ACTIVE_RELOAD_PENALTY_MS = 260;

export function createFullAmmoMap(): Record<WeaponId, number> {
  return {
    pulse: WEAPONS.pulse.magazineSize,
    smg: WEAPONS.smg.magazineSize,
    carbine: WEAPONS.carbine.magazineSize,
    rifle: WEAPONS.rifle.magazineSize,
    scatter: WEAPONS.scatter.magazineSize,
  };
}

export function computeDistanceFalloff(weaponId: WeaponId, distanceM: number): number {
  const spec = WEAPONS[weaponId];
  const d = Number.isFinite(distanceM) ? Math.max(0.5, Math.min(80, distanceM)) : spec.optimalRangeM;
  if (d > spec.maxRangeM) return 0; // Beyond weapon effective range: shot does not connect
  if (d <= spec.optimalRangeM) return 1;
  const t = (d - spec.optimalRangeM) / (spec.maxRangeM - spec.optimalRangeM);
  // Smooth progressive drop-off so closer range feels lethal and long range sharply weakens
  return 1 - Math.pow(t, 1.15) * (1 - spec.minFalloff);
}

export interface VestColorPreset {
  id: VestColorId;
  label: string;
  hex: string;
  h: number;
  hTol: number;
  sMin: number;
  vMin: number;
}

export const VEST_COLORS: Record<VestColorId, VestColorPreset> = {
  orange: { id: 'orange', label: 'Laranja', hex: '#FF5A1F', h: 18, hTol: 22, sMin: 0.42, vMin: 0.30 },
  cyan: { id: 'cyan', label: 'Ciano', hex: '#06B6D4', h: 192, hTol: 24, sMin: 0.38, vMin: 0.28 },
  lime: { id: 'lime', label: 'Verde', hex: '#22C55E', h: 138, hTol: 28, sMin: 0.36, vMin: 0.25 },
  yellow: { id: 'yellow', label: 'Amarelo', hex: '#FACC15', h: 52, hTol: 20, sMin: 0.40, vMin: 0.38 },
  red: { id: 'red', label: 'Vermelho', hex: '#EF4444', h: 0, hTol: 18, sMin: 0.45, vMin: 0.28 },
  magenta: { id: 'magenta', label: 'Rosa', hex: '#EC4899', h: 330, hTol: 24, sMin: 0.38, vMin: 0.28 },
};

export const VEST_COLOR_LIST: VestColorPreset[] = [
  VEST_COLORS.orange,
  VEST_COLORS.cyan,
  VEST_COLORS.lime,
  VEST_COLORS.yellow,
  VEST_COLORS.red,
  VEST_COLORS.magenta,
];

export const SHIELD_DURATION_MS = 2400;
export const SHIELD_COOLDOWN_MS = 6500;
export const RESPAWN_DURATION_MS = 3200;
export const INVULN_AFTER_RESPAWN_MS = 1400;
export const MAX_HP = 100;
export const COUNTDOWN_MS = 3200;
export const HEALTH_REGEN_DELAY_MS = 4500;
export const HEALTH_REGEN_MOVING_DELAY_MS = 2800;
export const HEALTH_REGEN_RATE_PER_SEC = 10;
export const HEALTH_REGEN_MOVING_RATE_PER_SEC = 18;

export type OnlinePlayerStatus = 'available' | 'in_room' | 'in_match';

export interface OnlinePlayerInfo {
  id: string;
  name: string;
  vestColor: VestColorId;
  weapon: WeaponId;
  status: OnlinePlayerStatus;
  roomCode: string | null;
}

export interface RoomInviteInfo {
  id: string;
  roomCode: string;
  fromId: string;
  fromName: string;
  fromVestColor: VestColorId;
  mode: MatchMode;
  expiresAt: number;
}

export interface PlayerSnapshot {
  id: string;
  name: string;
  vestColor: VestColorId;
  weapon: WeaponId;
  ready: boolean;
  connected: boolean;
  hp: number;
  maxHp: number;
  ammo: number;
  maxAmmo: number;
  ammoByWeapon: Record<WeaponId, number>;
  reloadingUntil: number;
  reloadingStartedAt: number;
  reloadingDurationMs: number;
  reloadingWeapon: WeaponId | null;
  activeReloadAttempted: boolean;
  swapReadyAt: number;
  shieldActiveUntil: number;
  shieldCooldownUntil: number;
  respawnAt: number;
  invulnUntil: number;
  lastDamagedAt: number;
  regenerating: boolean;
  alive: boolean;
  adsActive?: boolean;
  kills: number;
  deaths: number;
  hits: number;
  shots: number;
  crits: number;
  combo: number;
  maxCombo: number;
  score: number;
}

export interface RoomSettings {
  mode: MatchMode;
  targetKills: number;
  durationSec: number;
}

export interface RoomSnapshot {
  code: string;
  hostId: string;
  status: MatchStatus;
  settings: RoomSettings;
  players: PlayerSnapshot[];
  countdownEndsAt: number;
  matchEndsAt: number;
  serverTime: number;
  winnerId: string | null;
  lastEvent: string | null;
}

export interface ShotResultEvent {
  type: 'combat:shot';
  shooterId: string;
  shooterName: string;
  targetId: string | null;
  targetName: string | null;
  weapon: WeaponId;
  hitQuality: HitQuality;
  damage: number;
  blocked: boolean;
  eliminated: boolean;
  outOfRange?: boolean;
  hitAngleRad?: number;
  shooterHeadingDeg?: number;
  ads?: boolean;
  distanceM: number;
  screenX: number;
  screenY: number;
  timestamp: number;
}

export type ClientMessage =
  | { type: 'presence:register'; name: string; vestColor: VestColorId; weapon: WeaponId }
  | { type: 'invite:send'; targetId: string }
  | { type: 'invite:respond'; inviteId: string; accepted: boolean }
  | { type: 'room:create'; name: string; vestColor: VestColorId; weapon: WeaponId; settings?: Partial<RoomSettings> }
  | { type: 'room:join'; code: string; name: string; vestColor: VestColorId; weapon: WeaponId; playerId?: string }
  | { type: 'room:leave' }
  | { type: 'player:update'; name?: string; vestColor?: VestColorId; weapon?: WeaponId; ready?: boolean }
  | { type: 'player:ads'; active: boolean }
  | { type: 'match:configure'; settings: Partial<RoomSettings> }
  | { type: 'match:start' }
  | { type: 'match:rematch' }
  | {
      type: 'shot:fired';
      weapon: WeaponId;
      hitQuality: HitQuality;
      targetId?: string;
      distanceM?: number;
      headingDeg?: number;
      ads?: boolean;
      screenX: number;
      screenY: number;
    }
  | { type: 'player:reload' }
  | { type: 'player:active_reload' }
  | { type: 'player:shield' }
  | { type: 'player:movement'; moving: boolean }
  | { type: 'player:heading'; headingDeg: number }
  | { type: 'ping'; clientTime: number };

export type ServerMessage =
  | { type: 'presence:welcome'; onlineId: string; players: OnlinePlayerInfo[] }
  | { type: 'presence:list'; players: OnlinePlayerInfo[] }
  | { type: 'invite:received'; invite: RoomInviteInfo }
  | { type: 'invite:sent'; inviteId: string; targetId: string; targetName: string }
  | { type: 'invite:declined'; inviteId: string; targetId: string; targetName: string; roomCode: string }
  | { type: 'room:joined'; code: string; playerId: string; room: RoomSnapshot }
  | { type: 'room:state'; room: RoomSnapshot }
  | { type: 'room:error'; message: string }
  | ShotResultEvent
  | { type: 'reload:result'; playerId: string; success: boolean }
  | { type: 'match:ended'; room: RoomSnapshot; winnerId: string | null }
  | { type: 'pong'; clientTime: number; serverTime: number };
