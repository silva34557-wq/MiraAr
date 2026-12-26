import { Crosshair, Target, Users, Volume2, VolumeX } from 'lucide-react';
import { PWAInstallButton } from './PWAInstallButton';

interface TitleScreenProps {
  muted: boolean;
  onToggleMute: () => void;
  onStartTraining: () => void;
  onOpenLobby: () => void;
  onOpenRange: () => void;
  hasInviteCode: string | null;
  onlineCount?: number;
}

const DESKTOP_HERO = '/src/assets/images/mira_ar_hero_backdrop_1798228696039.jpg';
const MOBILE_HERO = '/src/assets/images/mira_ar_mobile_backdrop_1798228696035.jpg';

export function TitleScreen({
  muted,
  onToggleMute,
  onStartTraining,
  onOpenLobby,
  onOpenRange,
  hasInviteCode,
  onlineCount = 0,
}: TitleScreenProps) {
  return (
    <div className="relative h-full w-full overflow-hidden bg-[#0B0E11] text-[#F3F5F7]">
      {/* Atmospheric photographic backdrop with subtle lens drift */}
      <picture className="pointer-events-none absolute inset-0 h-full w-full">
        <source media="(max-width: 767px)" srcSet={MOBILE_HERO} />
        <img
          src={DESKTOP_HERO}
          alt="Visão de câmera óptica ao ar livre ao pôr do sol"
          referrerPolicy="no-referrer"
          className="animate-kenburns h-full w-full object-cover object-center opacity-95"
        />
      </picture>

      {/* Measured contrast scrim keeping the courtyard photography vivid */}
      <div
        className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#0B0E11]/95 via-[#0B0E11]/55 to-transparent"
        aria-hidden="true"
      />
      <div
        className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#0B0E11]/90 via-transparent to-[#0B0E11]/45"
        aria-hidden="true"
      />

      {/* PWA install & Mute buttons in top-right corner */}
      <div className="absolute right-5 top-5 z-20 flex items-center gap-2.5">
        <PWAInstallButton />
        <button
          type="button"
          onClick={onToggleMute}
          aria-label={muted ? 'Ativar som' : 'Silenciar som'}
          className="flex h-11 w-11 items-center justify-center rounded-lg border border-white/15 bg-[#0B0E11]/65 text-[#F3F5F7] transition-colors hover:border-white/35 hover:bg-[#13181D] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5A1F]"
        >
          {muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
        </button>
      </div>

      {/* Main Title Lockup over calm negative space */}
      <main className="relative z-10 flex h-full w-full flex-col justify-end px-6 pb-10 pt-20 sm:justify-center sm:px-14 sm:pb-12 md:px-20">
        <div className="max-w-xl animate-panel-in">
          {/* Bespoke inline SVG optical rangefinder wordmark */}
          <div className="mb-4">
            <svg
              viewBox="0 0 340 84"
              className="h-16 w-auto sm:h-20"
              role="img"
              aria-label="MiraAR"
            >
              <g transform="translate(34,42)">
                <circle cx="0" cy="0" r="24" fill="none" stroke="#F3F5F7" strokeWidth="2.5" strokeOpacity="0.92" />
                <circle cx="0" cy="0" r="5" fill="#FF5A1F" />
                <line x1="-34" y1="0" x2="-15" y2="0" stroke="#F3F5F7" strokeWidth="2.5" strokeLinecap="round" />
                <line x1="15" y1="0" x2="34" y2="0" stroke="#F3F5F7" strokeWidth="2.5" strokeLinecap="round" />
                <line x1="0" y1="-34" x2="0" y2="-15" stroke="#F3F5F7" strokeWidth="2.5" strokeLinecap="round" />
                <line x1="0" y1="15" x2="0" y2="34" stroke="#F3F5F7" strokeWidth="2.5" strokeLinecap="round" />
                <path d="M-18,-26 L-26,-26 L-26,-18" fill="none" stroke="#FF5A1F" strokeWidth="2.5" strokeLinecap="square" />
                <path d="M18,26 L26,26 L26,18" fill="none" stroke="#FF5A1F" strokeWidth="2.5" strokeLinecap="square" />
              </g>
              <text
                x="82"
                y="62"
                fill="#F3F5F7"
                fontFamily="'Barlow Condensed', sans-serif"
                fontSize="68"
                fontWeight="700"
                letterSpacing="2"
              >
                MIRA
              </text>
              <text
                x="232"
                y="62"
                fill="#FF5A1F"
                fontFamily="'Barlow Condensed', sans-serif"
                fontSize="68"
                fontWeight="700"
                letterSpacing="2"
              >
                AR
              </text>
            </svg>
          </div>

          <p className="mb-8 max-w-md text-base leading-relaxed text-[#E2E7EC] sm:text-lg" style={{ textWrap: 'balance' }}>
            Use a câmera do celular para enxergar seu oponente ao vivo e duelar pessoalmente com realidade aumentada.
          </p>

          {hasInviteCode && (
            <p className="mb-4 text-sm font-medium text-[#FF9B70]">
              Convite detectado para a sala{' '}
              <span className="font-mono font-semibold text-[#F3F5F7]">{hasInviteCode}</span>
            </p>
          )}

          {/* Primary Actions */}
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
            <button
              type="button"
              onClick={onOpenLobby}
              className="flex min-h-[48px] items-center justify-center gap-2.5 whitespace-nowrap rounded-lg bg-[#FF5A1F] px-6 py-3 text-base font-semibold text-white transition-transform duration-150 hover:bg-[#FF6B36] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5A1F] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0B0E11]"
            >
              <Users className="h-5 w-5 shrink-0" />
              <span>{hasInviteCode ? `Entrar na Sala ${hasInviteCode}` : 'Duelo com Câmera'}</span>
              {!hasInviteCode && onlineCount > 0 && (
                <span className="ml-1 rounded bg-black/25 px-1.5 py-0.5 font-mono text-xs font-semibold tabular-nums text-white">
                  {onlineCount} online
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={onStartTraining}
              className="flex min-h-[48px] items-center justify-center gap-2.5 whitespace-nowrap rounded-lg border border-white/25 bg-[#13181D]/80 px-5 py-3 text-base font-medium text-[#F3F5F7] transition-colors duration-150 hover:border-white/45 hover:bg-[#1C232B] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
            >
              <Crosshair className="h-5 w-5 shrink-0" />
              <span>Treino AR</span>
            </button>

            <button
              type="button"
              onClick={onOpenRange}
              className="flex min-h-[48px] items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-white/20 bg-[#13181D]/60 px-5 py-3 text-base font-medium text-[#E2E7EC] transition-colors duration-150 hover:border-white/40 hover:bg-[#1C232B] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
            >
              <Target className="h-5 w-5 shrink-0" />
              <span>Teste de Armas</span>
            </button>
          </div>

          <p className="mt-7 text-xs tracking-wide text-[#B6C0CA] sm:text-sm">
            1–5 Trocar arma · Espaço ou Toque Atirar · R Recarregar · E Escudo
          </p>
        </div>
      </main>
    </div>
  );
}
