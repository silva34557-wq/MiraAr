import { Home, RotateCcw, Trophy } from 'lucide-react';
import type { PlayerSnapshot } from '../shared/protocol';

interface ResultModalProps {
  mode: 'pvp' | 'training';
  won: boolean;
  title: string;
  subtitle: string;
  stats: Array<{ label: string; value: string }>;
  players?: PlayerSnapshot[];
  myPlayerId?: string | null;
  canRestart: boolean;
  onRestart: () => void;
  onExit: () => void;
}

export function ResultModal({
  mode,
  won,
  title,
  subtitle,
  stats,
  players,
  myPlayerId,
  canRestart,
  onRestart,
  onExit,
}: ResultModalProps) {
  const sortedPlayers = players
    ? [...players].sort((a, b) => {
        if (b.kills !== a.kills) return b.kills - a.kills;
        if (b.score !== a.score) return b.score - a.score;
        return a.deaths - b.deaths;
      })
    : [];

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#0B0E11]/88 p-5">
      <div className="animate-panel-in w-full max-w-lg rounded-2xl border border-white/15 bg-[#13181D] p-6 text-[#F3F5F7] sm:p-8">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2
              className={`font-display text-5xl font-bold leading-none ${
                won ? 'text-[#10D68E]' : 'text-[#FF5A1F]'
              }`}
            >
              {title}
            </h2>
            <p className="mt-2 text-sm text-[#B6C0CA]">{subtitle}</p>
          </div>
          {won && <Trophy className="h-9 w-9 shrink-0 text-[#FBBF24]" />}
        </div>

        {/* Summary stats row */}
        <div className="mt-6 grid grid-cols-2 gap-4 border-y border-white/10 py-5 sm:grid-cols-4">
          {stats.map((item) => (
            <div key={item.label}>
              <div className="font-display text-3xl font-bold tabular-nums text-white">
                {item.value}
              </div>
              <div className="mt-0.5 text-xs text-[#9AA5B1]">{item.label}</div>
            </div>
          ))}
        </div>

        {/* PvP Standings */}
        {mode === 'pvp' && sortedPlayers.length > 0 && (
          <div className="mt-5 divide-y divide-white/8">
            {sortedPlayers.map((p, idx) => {
              const acc = p.shots > 0 ? Math.round((p.hits / p.shots) * 100) : 0;
              return (
                <div key={p.id} className="flex items-center justify-between py-2.5 text-sm">
                  <div className="flex items-center gap-3">
                    <span className="w-5 font-mono text-xs text-[#9AA5B1] tabular-nums">
                      {idx + 1}.
                    </span>
                    <span className={`font-semibold ${p.id === myPlayerId ? 'text-[#FF9B70]' : 'text-white'}`}>
                      {p.name}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 font-mono text-xs tabular-nums text-[#CBD4DD]">
                    <span>{p.kills} ab.</span>
                    <span>{p.deaths} m.</span>
                    <span>{acc}%</span>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="mt-7 flex flex-col gap-3 sm:flex-row">
          {canRestart && (
            <button
              type="button"
              onClick={onRestart}
              className="flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-lg bg-[#FF5A1F] px-5 py-3 text-base font-semibold text-white transition-transform hover:bg-[#FF6B36] active:scale-[0.98]"
            >
              <RotateCcw className="h-4 w-4" />
              <span>Jogar novamente</span>
            </button>
          )}
          <button
            type="button"
            onClick={onExit}
            className="flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-lg border border-white/20 bg-[#0B0E11] px-5 py-3 text-base font-medium text-[#F3F5F7] transition-colors hover:border-white/40"
          >
            <Home className="h-4 w-4" />
            <span>Menu principal</span>
          </button>
        </div>
      </div>
    </div>
  );
}
