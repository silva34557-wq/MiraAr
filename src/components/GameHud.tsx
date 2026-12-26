import {
  Crosshair,
  Pause,
  RefreshCw,
  RotateCcw,
  ScanEye,
  Shield,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { MatchMode, WeaponId } from '../shared/protocol';
import {
  WEAPON_LIST,
  WEAPONS,
  ACTIVE_RELOAD_WINDOW_START,
  ACTIVE_RELOAD_WINDOW_END,
} from '../shared/protocol';

interface GameHudProps {
  mode: 'pvp' | 'training';
  pvpMode: MatchMode;
  hp: number;
  maxHp: number;
  regenerating?: boolean;
  ammo: number;
  maxAmmo: number;
  ammoByWeapon: Record<WeaponId, number>;
  isReloading: boolean;
  reloadProgress: number;
  activeReloadAttempted: boolean;
  isSwapping: boolean;
  shieldActive: boolean;
  shieldCooldownSec: number;
  weapon: WeaponId;
  score: number;
  kills: number;
  targetKills?: number;
  wave?: number;
  combo: number;
  timeRemainingSec?: number;
  countdownSec?: number;
  opponentName?: string;
  opponentHp?: number;
  opponentMaxHp?: number;
  opponentKills?: number;
  alive: boolean;
  respawnSec: number;
  calibratedHex: string | null;
  muted: boolean;
  killFeedText: string | null;
  killBanner?: { victim: string; crit: boolean; points: number } | null;
  isSimulatedCamera: boolean;
  detectorStatus?: 'idle' | 'loading' | 'ready' | 'error';
  connected?: boolean;
  adsActive: boolean;
  onToggleAds: () => void;
  onFireStart: () => void;
  onFireEnd: () => void;
  onReload: () => void;
  onShield: () => void;
  onSelectWeapon: (weapon: WeaponId) => void;
  onCalibrate: () => void;
  onFlipCamera: () => void;
  onToggleMute: () => void;
  onPause: () => void;
}

function formatClock(totalSec: number): string {
  const s = Math.max(0, Math.ceil(totalSec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

export function GameHud({
  mode,
  pvpMode,
  hp,
  maxHp,
  regenerating = false,
  ammo,
  maxAmmo,
  ammoByWeapon,
  isReloading,
  reloadProgress,
  activeReloadAttempted,
  isSwapping,
  shieldActive,
  shieldCooldownSec,
  weapon,
  score,
  kills,
  targetKills,
  wave,
  combo,
  timeRemainingSec,
  countdownSec,
  opponentName,
  opponentHp,
  opponentMaxHp,
  opponentKills,
  alive,
  respawnSec,
  calibratedHex,
  muted,
  killFeedText,
  killBanner = null,
  isSimulatedCamera,
  detectorStatus = 'idle',
  connected = true,
  adsActive,
  onToggleAds,
  onFireStart,
  onFireEnd,
  onReload,
  onShield,
  onSelectWeapon,
  onCalibrate,
  onFlipCamera,
  onToggleMute,
  onPause,
}: GameHudProps) {
  const hpPct = Math.max(0, Math.min(100, (hp / maxHp) * 100));
  const hpColor = hpPct <= 30 ? '#EF4444' : hpPct <= 60 ? '#FBBF24' : '#10D68E';
  const shieldReady = shieldCooldownSec <= 0 && !shieldActive;
  const ammoFull = ammo >= maxAmmo;
  const inActiveWindow =
    isReloading &&
    !activeReloadAttempted &&
    reloadProgress >= ACTIVE_RELOAD_WINDOW_START &&
    reloadProgress <= ACTIVE_RELOAD_WINDOW_END;

  return (
    <div className="pointer-events-none absolute inset-0 z-20 flex flex-col justify-between p-3 sm:p-5">
      {/* Top Perimeter HUD Bar (zero backdrop-filter over canvas) */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-[140px] max-w-[200px] flex-col gap-1">
          <div className="flex items-baseline justify-between text-shadow-optic">
            <span className="font-display text-2xl font-bold leading-none tabular-nums text-white">
              {hp}
            </span>
            <span
              className={`font-mono text-xs tabular-nums ${
                regenerating ? 'font-semibold text-[#10D68E]' : 'text-[#D4DDE5]'
              }`}
            >
              {shieldActive ? 'ESCUDO' : regenerating ? 'RECUPERANDO' : hpPct <= 30 ? 'CRÍTICO' : 'VIDA'}
            </span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-sm bg-black/60 ring-1 ring-white/20">
            <div
              className="h-full transition-transform duration-150 ease-out"
              style={{
                width: '100%',
                backgroundColor: shieldActive ? '#10D68E' : hpColor,
                transform: `scaleX(${hpPct / 100})`,
                transformOrigin: 'left center',
              }}
            />
          </div>
          {mode === 'pvp' && !connected && (
            <span className="text-[11px] font-semibold text-[#FBBF24] text-shadow-optic">
              Reconectando...
            </span>
          )}
          {isSimulatedCamera && (
            <span className="text-[11px] font-medium text-[#FBBF24] text-shadow-optic">
              Arena virtual
            </span>
          )}
        </div>

        <div className="flex flex-col items-center gap-0.5 text-center text-shadow-optic">
          {mode === 'pvp' ? (
            <>
              <div className="flex items-center gap-3 font-display text-2xl font-bold leading-none tabular-nums">
                <span className="text-[#10D68E]">{kills}</span>
                <span className="font-mono text-sm font-semibold text-white/90">
                  {formatClock(timeRemainingSec ?? 0)}
                </span>
                <span className="text-[#FF5A1F]">{opponentKills ?? 0}</span>
              </div>
              {opponentName && (
                <div className="flex items-center gap-1.5 text-[11px] text-[#E2E7EC]">
                  <span className="max-w-[90px] truncate">{opponentName}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    {opponentHp ?? 0}/{opponentMaxHp ?? 100}
                  </span>
                  {targetKills && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">Alvo {targetKills}</span>
                    </>
                  )}
                </div>
              )}
            </>
          ) : (
            <>
              <div className="font-display text-2xl font-bold leading-none tabular-nums text-white">
                {score}
              </div>
              <div className="text-xs font-medium text-[#E2E7EC] tabular-nums">
                Onda {wave ?? 1} · {kills} alvos{combo >= 2 ? ` · ${combo}x` : ''}
              </div>
            </>
          )}
        </div>

        <div
          className="pointer-events-auto flex items-center gap-1.5"
          onPointerDown={(e) => e.stopPropagation()}
        >
          {!isSimulatedCamera && (
            <button
              type="button"
              onClick={onFlipCamera}
              aria-label="Trocar câmera"
              className="flex h-10 w-10 items-center justify-center rounded-lg border border-white/25 bg-[#0B0E11]/70 text-white transition-colors hover:border-white/50"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onToggleMute}
            aria-label={muted ? 'Ativar som' : 'Silenciar som'}
            className="flex h-10 w-10 items-center justify-center rounded-lg border border-white/25 bg-[#0B0E11]/70 text-white transition-colors hover:border-white/50"
          >
            {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={onPause}
            aria-label="Pausar"
            className="flex h-10 w-10 items-center justify-center rounded-lg border border-white/25 bg-[#0B0E11]/70 text-white transition-colors hover:border-white/50"
          >
            <Pause className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Transient center banners: countdown, kill event, respawn */}
      <div className="flex flex-col items-center justify-center gap-2 text-center">
        {countdownSec !== undefined && countdownSec > 0 && (
          <div className="animate-panel-in text-shadow-optic">
            <div className="font-display text-8xl font-bold leading-none tabular-nums text-[#FF5A1F]">
              {countdownSec}
            </div>
            <div className="mt-1 text-sm font-medium text-white">Aponte a câmera para o rival</div>
          </div>
        )}

        {!alive && respawnSec > 0 && (
          <div className="rounded-lg border border-red-500/50 bg-[#0B0E11]/80 px-6 py-4 text-center">
            <div className="font-display text-3xl font-bold text-[#EF4444]">Eliminado</div>
            <div className="mt-1 font-mono text-sm tabular-nums text-white">
              Retorno em {respawnSec}s
            </div>
          </div>
        )}

        {killBanner && alive && !countdownSec && (
          <div className="animate-panel-in rounded-xl border border-[#FF5A1F]/70 bg-[#0B0E11]/88 px-6 py-3 text-center shadow-2xl">
            <div className="font-display text-3xl font-extrabold leading-none tracking-wide text-[#FF5A1F]">
              {killBanner.crit ? 'ELIMINAÇÃO CRÍTICA' : 'ELIMINADO'}
            </div>
            <div className="mt-1 flex items-center justify-center gap-2 font-mono text-xs font-semibold tabular-nums text-white">
              <span>{killBanner.victim}</span>
              <span className="text-[#10D68E]">+{killBanner.points}</span>
            </div>
          </div>
        )}

        {killFeedText && !killBanner && alive && !countdownSec && (
          <div className="text-sm font-semibold text-[#FBBF24] text-shadow-optic">
            {killFeedText}
          </div>
        )}
      </div>

      {/* Bottom Thumb Action Cluster */}
      <div className="flex flex-col gap-2.5">
        {mode === 'pvp' && pvpMode === 'color_ar' && (
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={onCalibrate}
              className="pointer-events-auto flex min-h-[40px] items-center gap-2 rounded-lg border border-white/25 bg-[#0B0E11]/75 px-3 text-xs font-semibold text-white transition-colors hover:border-[#FF5A1F]"
            >
              <span
                className="h-3.5 w-3.5 rounded-sm border border-white/40"
                style={{ backgroundColor: calibratedHex ?? '#FF5A1F' }}
              />
              <Crosshair className="h-3.5 w-3.5" />
              <span>{calibratedHex ? 'Recalibrar rival' : 'Calibrar cor do rival'}</span>
            </button>
            <span
              className={`font-mono text-[11px] font-semibold text-shadow-optic ${
                detectorStatus === 'ready'
                  ? 'text-[#10D68E]'
                  : detectorStatus === 'loading'
                    ? 'text-[#FBBF24]'
                    : 'text-[#B6C0CA]'
              }`}
            >
              {detectorStatus === 'ready'
                ? 'DETECÇÃO IA ATIVA'
                : detectorStatus === 'loading'
                  ? 'CARREGANDO IA...'
                  : 'DETECÇÃO POR COR'}
            </span>
          </div>
        )}

        <div className="flex items-end justify-between gap-3">
          {/* Left: Weapon switch with individual magazine counts */}
          <div
            className="pointer-events-auto flex flex-col gap-2"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <div className="flex items-baseline gap-2 text-shadow-optic">
              <span
                className={`font-display text-4xl font-bold leading-none tabular-nums ${
                  ammo === 0 ? 'text-[#EF4444]' : 'text-white'
                }`}
              >
                {ammo}
              </span>
              <span className="font-mono text-sm tabular-nums text-[#B6C0CA]">/ {maxAmmo}</span>
              {isReloading && (
                <span className={`text-xs font-semibold ${inActiveWindow ? 'text-[#10D68E]' : 'text-[#FF5A1F]'}`}>
                  {inActiveWindow ? 'Toque R!' : 'Recarregando'}
                </span>
              )}
              {!isReloading && isSwapping && (
                <span className="text-xs font-semibold text-[#FBBF24]">Trocando</span>
              )}
            </div>
            <div className="flex max-w-[54vw] items-center gap-1.5 overflow-x-auto pb-0.5 sm:max-w-none">
              {WEAPON_LIST.map((spec, idx) => {
                const selected = spec.id === weapon;
                const wAmmo = ammoByWeapon[spec.id] ?? spec.magazineSize;
                return (
                  <button
                    key={spec.id}
                    type="button"
                    onClick={() => onSelectWeapon(spec.id)}
                    className={`min-h-[40px] shrink-0 whitespace-nowrap rounded-lg border px-2.5 text-xs font-semibold transition-colors ${
                      selected
                        ? 'border-[#FF5A1F] bg-[#FF5A1F]/25 text-white'
                        : 'border-white/20 bg-[#0B0E11]/70 text-[#CBD4DD] hover:border-white/40'
                    }`}
                  >
                    <span>
                      {idx + 1} · {spec.shortName}
                    </span>
                    <span className={`ml-1.5 font-mono text-[10px] tabular-nums ${wAmmo === 0 ? 'text-[#EF4444]' : 'text-[#9AA5B1]'}`}>
                      {wAmmo}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right: ADS Scope, Reload (with Active Reload state), Shield, and continuous Fire trigger */}
          <div
            className="pointer-events-auto flex items-end gap-2"
            onPointerDown={(e) => e.stopPropagation()}
          >
            {WEAPONS[weapon].opticType !== 'none' && (
              <button
                type="button"
                onClick={onToggleAds}
                aria-label={adsActive ? 'Fechar mira' : 'Abrir mira'}
                className={`relative flex h-12 min-w-[52px] flex-col items-center justify-center rounded-xl border px-2 transition-transform active:scale-95 ${
                  adsActive
                    ? 'border-[#BAE6FD] bg-[#BAE6FD]/25 text-[#BAE6FD]'
                    : 'border-white/25 bg-[#0B0E11]/75 text-white'
                }`}
              >
                <ScanEye className="h-4 w-4" />
                <span className="font-mono text-[10px] font-semibold">
                  {WEAPONS[weapon].opticType === 'sniper' ? 'LUNETA' : 'MIRA'}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={onReload}
              disabled={ammoFull && !isReloading}
              aria-label={isReloading ? 'Recarga ativa' : 'Recarregar arma'}
              className={`relative flex h-12 min-w-[54px] flex-col items-center justify-center overflow-hidden rounded-xl border px-2 transition-transform active:scale-95 ${
                inActiveWindow
                  ? 'border-[#10D68E] bg-[#10D68E]/35 text-white'
                  : isReloading
                    ? 'border-[#FF5A1F] bg-[#0B0E11]/85 text-[#FF9B70]'
                    : ammo === 0
                      ? 'border-[#EF4444] bg-[#EF4444]/25 text-white'
                      : ammoFull
                        ? 'border-white/15 bg-[#0B0E11]/55 text-[#6A7682]'
                        : 'border-white/25 bg-[#0B0E11]/75 text-white'
              }`}
            >
              {isReloading && (
                <div
                  className="pointer-events-none absolute inset-x-0 bottom-0 h-1 bg-[#FF5A1F]"
                  style={{
                    transform: `scaleX(${Math.max(0, Math.min(1, reloadProgress))})`,
                    transformOrigin: 'left center',
                  }}
                />
              )}
              <RotateCcw className="h-4 w-4" />
              <span className="font-mono text-[10px] font-semibold">
                {inActiveWindow ? 'AGORA' : isReloading ? 'ATIVA' : 'RECAR.'}
              </span>
            </button>

            <button
              type="button"
              onClick={onShield}
              disabled={!shieldReady}
              aria-label="Ativar escudo"
              className={`relative flex h-12 min-w-[60px] flex-col items-center justify-center rounded-xl border px-2 transition-transform active:scale-95 ${
                shieldActive
                  ? 'border-[#10D68E] bg-[#10D68E]/30 text-white'
                  : shieldReady
                    ? 'border-[#10D68E]/70 bg-[#0B0E11]/75 text-[#10D68E]'
                    : 'border-white/15 bg-[#0B0E11]/60 text-[#7A8692]'
              }`}
            >
              <Shield className="h-4 w-4" />
              <span className="font-mono text-[10px] font-semibold tabular-nums">
                {shieldActive ? 'ATIVO' : shieldReady ? 'ESCUDO' : `${Math.ceil(shieldCooldownSec)}s`}
              </span>
            </button>

            <button
              type="button"
              onContextMenu={(e) => e.preventDefault()}
              onPointerDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onFireStart();
              }}
              onPointerUp={onFireEnd}
              onPointerCancel={onFireEnd}
              onPointerLeave={onFireEnd}
              aria-label="Atirar"
              className={`game-touch-lock flex h-18 w-18 items-center justify-center rounded-full border-2 text-white shadow-lg transition-transform duration-100 active:scale-90 sm:h-20 sm:w-20 ${
                isReloading || isSwapping
                  ? 'border-white/40 bg-[#6B3726]'
                  : 'border-white/80 bg-[#FF5A1F]'
              }`}
            >
              <Crosshair className="pointer-events-none h-8 w-8" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
