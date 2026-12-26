import { useState } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  Crosshair,
  Play,
  Share2,
  Shield,
  Users,
} from 'lucide-react';
import type {
  MatchMode,
  RoomSettings,
  RoomSnapshot,
  VestColorId,
  WeaponId,
} from '../shared/protocol';
import { VEST_COLOR_LIST, VEST_COLORS, WEAPON_LIST } from '../shared/protocol';

interface LobbyModalProps {
  connected: boolean;
  room: RoomSnapshot | null;
  playerId: string | null;
  error: string | null;
  playerName: string;
  vestColor: VestColorId;
  weapon: WeaponId;
  initialJoinCode: string;
  onChangeName: (name: string) => void;
  onChangeVest: (vest: VestColorId) => void;
  onChangeWeapon: (weapon: WeaponId) => void;
  onCreateRoom: (settings?: Partial<RoomSettings>) => void;
  onJoinRoom: (code: string) => void;
  onLeaveRoom: () => void;
  onUpdateSettings: (settings: Partial<RoomSettings>) => void;
  onStartMatch: () => void;
  onBack: () => void;
  onClearError: () => void;
  onOpenVestBeacon: () => void;
}

export function LobbyModal({
  connected,
  room,
  playerId,
  error,
  playerName,
  vestColor,
  weapon,
  initialJoinCode,
  onChangeName,
  onChangeVest,
  onChangeWeapon,
  onCreateRoom,
  onJoinRoom,
  onLeaveRoom,
  onUpdateSettings,
  onStartMatch,
  onBack,
  onClearError,
  onOpenVestBeacon,
}: LobbyModalProps) {
  const [joinCode, setJoinCode] = useState(initialJoinCode);
  const [copied, setCopied] = useState<'code' | 'link' | null>(null);
  const [tab, setTab] = useState<'create' | 'join'>(initialJoinCode ? 'join' : 'create');

  const isHost = room !== null && playerId === room.hostId;

  const copyText = async (text: string, kind: 'code' | 'link') => {
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        ok = false;
      }
    }
    if (ok) {
      setCopied(kind);
      window.setTimeout(() => setCopied(null), 1600);
    }
  };

  const shareInvite = async (code: string) => {
    const url = `${window.location.origin}${window.location.pathname}?sala=${code}`;
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'MiraAR — Duelo ao Vivo',
          text: `Entre na minha sala ${code} para duelar usando a câmera!`,
          url,
        });
        return;
      } catch {
        // user canceled or unsupported
      }
    }
    await copyText(url, 'link');
  };

  return (
    <div className="relative flex h-full w-full flex-col overflow-y-auto bg-[#0B0E11] text-[#F3F5F7]">
      {/* Header bar */}
      <header className="flex shrink-0 items-center justify-between border-b border-white/10 px-5 py-4 sm:px-8">
        <button
          type="button"
          onClick={() => {
            if (room) onLeaveRoom();
            else onBack();
          }}
          className="flex min-h-[40px] items-center gap-2 whitespace-nowrap text-sm font-medium text-[#CBD4DD] transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5A1F]"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>{room ? 'Sair da sala' : 'Voltar'}</span>
        </button>

        <h1 className="font-display text-2xl font-bold tracking-wide text-[#F3F5F7]">
          Duelo ao Vivo
        </h1>

        <span className="whitespace-nowrap text-xs font-medium text-[#9AA5B1]">
          {connected ? 'Servidor ativo' : 'Conectando...'}
        </span>
      </header>

      <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col justify-center gap-8 px-5 py-6 sm:px-8 sm:py-10">
        {error && (
          <div className="flex items-center justify-between gap-4 rounded-lg border border-red-500/40 bg-red-950/50 px-4 py-3 text-sm text-red-200">
            <span>{error}</span>
            <button
              type="button"
              onClick={onClearError}
              className="whitespace-nowrap text-xs font-semibold text-red-100 underline"
            >
              Fechar
            </button>
          </div>
        )}

        {!room ? (
          <div className="grid gap-8 md:grid-cols-2 md:items-start">
            {/* Left: Player identity & gear */}
            <section className="space-y-6">
              <div>
                <h2 className="font-display text-3xl font-bold tracking-tight text-[#F3F5F7]">
                  Seu perfil de campo
                </h2>
                <p className="mt-1 text-sm text-[#9AA5B1]">
                  Escolha seu nome, a cor da sua roupa ou colete para a mira do rival e sua arma inicial.
                </p>
              </div>

              <div className="space-y-2">
                <label htmlFor="player-name" className="block text-xs font-medium text-[#CBD4DD]">
                  Nome de jogador
                </label>
                <input
                  id="player-name"
                  type="text"
                  maxLength={16}
                  value={playerName}
                  onChange={(e) => onChangeName(e.target.value)}
                  placeholder="Ex: Lucas"
                  className="w-full rounded-lg border border-white/15 bg-[#13181D] px-4 py-3 text-base text-white placeholder-[#6A7682] focus:border-[#FF5A1F] focus:outline-none"
                />
              </div>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-[#CBD4DD]">Cor do seu colete / camisa</span>
                  <span className="text-xs text-[#9AA5B1]">{VEST_COLORS[vestColor].label}</span>
                </div>
                <div className="grid grid-cols-6 gap-2.5">
                  {VEST_COLOR_LIST.map((preset) => {
                    const selected = preset.id === vestColor;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => onChangeVest(preset.id)}
                        title={preset.label}
                        aria-label={`Cor ${preset.label}`}
                        className={`flex h-11 items-center justify-center rounded-lg border transition-transform active:scale-95 ${
                          selected ? 'border-white ring-2 ring-white/50' : 'border-white/15 opacity-80 hover:opacity-100'
                        }`}
                        style={{ backgroundColor: preset.hex }}
                      >
                        {selected && <Check className="h-5 w-5 text-[#0B0E11]" strokeWidth={3} />}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2.5">
                <span className="block text-xs font-medium text-[#CBD4DD]">Arma inicial</span>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {WEAPON_LIST.map((spec) => {
                    const selected = spec.id === weapon;
                    return (
                      <button
                        key={spec.id}
                        type="button"
                        onClick={() => onChangeWeapon(spec.id)}
                        className={`flex min-h-[50px] flex-col items-start rounded-lg border px-3 py-2 text-left transition-colors ${
                          selected
                            ? 'border-[#FF5A1F] bg-[#FF5A1F]/15 text-white'
                            : 'border-white/12 bg-[#13181D] text-[#CBD4DD] hover:border-white/25'
                        }`}
                      >
                        <span className="text-sm font-semibold">{spec.shortName}</span>
                        <span className="font-mono text-[11px] tabular-nums text-[#9AA5B1]">
                          {spec.damage} dano · {spec.magazineSize}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </section>

            {/* Right: Create or Join */}
            <section className="space-y-5 rounded-xl border border-white/12 bg-[#13181D] p-6">
              <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#0B0E11] p-1">
                <button
                  type="button"
                  onClick={() => setTab('create')}
                  className={`min-h-[40px] rounded-md px-3 text-sm font-semibold transition-colors ${
                    tab === 'create' ? 'bg-[#1D242C] text-white' : 'text-[#9AA5B1] hover:text-white'
                  }`}
                >
                  Criar sala
                </button>
                <button
                  type="button"
                  onClick={() => setTab('join')}
                  className={`min-h-[40px] rounded-md px-3 text-sm font-semibold transition-colors ${
                    tab === 'join' ? 'bg-[#1D242C] text-white' : 'text-[#9AA5B1] hover:text-white'
                  }`}
                >
                  Entrar com código
                </button>
              </div>

              {tab === 'create' ? (
                <div className="space-y-4">
                  <p className="text-sm leading-relaxed text-[#B6C0CA]">
                    Gere um código de 4 letras e chame seus amigos que estão com você. Todos apontam a câmera uns para os outros e duelam em tempo real.
                  </p>
                  <button
                    type="button"
                    onClick={() => onCreateRoom()}
                    disabled={!connected}
                    className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-lg bg-[#FF5A1F] px-5 py-3 text-base font-semibold text-white transition-transform hover:bg-[#FF6B36] active:scale-[0.98] disabled:opacity-50"
                  >
                    <Users className="h-5 w-5" />
                    <span>Criar sala de duelo</span>
                  </button>
                </div>
              ) : (
                <form
                  className="space-y-4"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (joinCode.trim().length >= 3) {
                      onJoinRoom(joinCode.trim().toUpperCase());
                    }
                  }}
                >
                  <div className="space-y-2">
                    <label htmlFor="room-code" className="block text-xs font-medium text-[#CBD4DD]">
                      Código da sala
                    </label>
                    <input
                      id="room-code"
                      type="text"
                      maxLength={6}
                      value={joinCode}
                      onChange={(e) => setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                      placeholder="Ex: K7M2"
                      className="w-full rounded-lg border border-white/15 bg-[#0B0E11] px-4 py-3 text-center font-mono text-2xl font-semibold tracking-[0.28em] text-white placeholder-[#4E5A66] focus:border-[#FF5A1F] focus:outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={!connected || joinCode.trim().length < 3}
                    className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-lg bg-[#FF5A1F] px-5 py-3 text-base font-semibold text-white transition-transform hover:bg-[#FF6B36] active:scale-[0.98] disabled:opacity-50"
                  >
                    <Crosshair className="h-5 w-5" />
                    <span>Entrar na sala</span>
                  </button>
                </form>
              )}

              <div className="border-t border-white/10 pt-4">
                <button
                  type="button"
                  onClick={onOpenVestBeacon}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-white/15 bg-[#0B0E11]/70 px-4 py-2 text-sm font-medium text-[#CBD4DD] transition-colors hover:border-white/30 hover:text-white"
                >
                  <Shield className="h-4 w-4" />
                  <span>Abrir tela de alvo no peito</span>
                </button>
              </div>
            </section>
          </div>
        ) : (
          /* Active Room Waiting Lobby */
          <div className="grid gap-8 md:grid-cols-5">
            {/* Players list */}
            <section className="space-y-5 md:col-span-3">
              <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/10 pb-4">
                <div>
                  <span className="text-xs font-medium text-[#9AA5B1]">Código da sala</span>
                  <div className="mt-1 flex items-center gap-3">
                    <span className="font-mono text-4xl font-semibold tracking-[0.2em] text-white tabular-nums">
                      {room.code}
                    </span>
                    <button
                      type="button"
                      onClick={() => copyText(room.code, 'code')}
                      className="flex h-10 w-10 items-center justify-center rounded-lg border border-white/15 bg-[#13181D] text-[#CBD4DD] hover:text-white"
                      aria-label="Copiar código"
                    >
                      {copied === 'code' ? <Check className="h-4 w-4 text-[#10D68E]" /> : <Copy className="h-4 w-4" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => shareInvite(room.code)}
                      className="flex h-10 items-center gap-1.5 rounded-lg border border-white/15 bg-[#13181D] px-3 text-xs font-medium text-[#CBD4DD] hover:text-white"
                    >
                      {copied === 'link' ? <Check className="h-4 w-4 text-[#10D68E]" /> : <Share2 className="h-4 w-4" />}
                      <span>{copied === 'link' ? 'Copiado' : 'Convidar'}</span>
                    </button>
                  </div>
                </div>
                <span className="font-mono text-sm text-[#9AA5B1] tabular-nums">
                  {room.players.length}/8 jogadores
                </span>
              </div>

              <div className="divide-y divide-white/8">
                {room.players.map((p) => {
                  const preset = VEST_COLORS[p.vestColor];
                  const isMe = p.id === playerId;
                  return (
                    <div key={p.id} className="flex items-center justify-between gap-4 py-3.5">
                      <div className="flex min-w-0 items-center gap-3.5">
                        <span
                          className="h-7 w-7 shrink-0 rounded-md border border-white/25"
                          style={{ backgroundColor: preset.hex }}
                          title={`Colete ${preset.label}`}
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 truncate text-base font-semibold text-white">
                            <span className="truncate">{p.name}</span>
                            {isMe && <span className="text-xs font-normal text-[#9AA5B1]">(Você)</span>}
                            {p.id === room.hostId && <span className="text-xs font-normal text-[#FF9B70]">· Líder</span>}
                          </div>
                          <div className="text-xs text-[#9AA5B1]">
                            Colete {preset.label} · {WEAPON_LIST.find((w) => w.id === p.weapon)?.name}
                          </div>
                        </div>
                      </div>
                      <span className={`text-xs font-medium ${p.connected ? 'text-[#10D68E]' : 'text-[#9AA5B1]'}`}>
                        {p.connected ? 'Conectado' : 'Reconectando'}
                      </span>
                    </div>
                  );
                })}
              </div>

              {room.players.length < 2 && (
                <p className="text-sm text-[#FBBF24]">
                  Compartilhe o código <span className="font-mono font-semibold text-white">{room.code}</span> com outro celular para iniciar o duelo.
                </p>
              )}
            </section>

            {/* Room Settings & Start CTA */}
            <section className="space-y-5 rounded-xl border border-white/12 bg-[#13181D] p-5 md:col-span-2">
              <div className="space-y-2.5">
                <span className="block text-xs font-medium text-[#CBD4DD]">Modo de mira</span>
                <div className="grid grid-cols-1 gap-2">
                  {(
                    [
                      {
                        id: 'color_ar' as MatchMode,
                        title: 'Mira AR por Cor',
                        desc: 'A câmera trava na camisa/colete do rival. Dano maior no centro.',
                      },
                      {
                        id: 'free_duel' as MatchMode,
                        title: 'Duelo Rápido',
                        desc: 'Qualquer tiro conta quando você vê o rival na tela (ótimo à noite).',
                      },
                    ]
                  ).map((opt) => {
                    const active = room.settings.mode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={!isHost}
                        onClick={() => onUpdateSettings({ mode: opt.id })}
                        className={`rounded-lg border px-3.5 py-2.5 text-left transition-colors ${
                          active
                            ? 'border-[#FF5A1F] bg-[#FF5A1F]/15 text-white'
                            : 'border-white/10 bg-[#0B0E11]/70 text-[#CBD4DD] hover:border-white/25'
                        } disabled:cursor-default`}
                      >
                        <div className="text-sm font-semibold">{opt.title}</div>
                        <div className="mt-0.5 text-xs text-[#9AA5B1]">{opt.desc}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <span className="block text-xs font-medium text-[#CBD4DD]">Meta de abates</span>
                  <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#0B0E11] p-1">
                    {[3, 5, 10].map((k) => (
                      <button
                        key={k}
                        type="button"
                        disabled={!isHost}
                        onClick={() => onUpdateSettings({ targetKills: k })}
                        className={`min-h-[36px] rounded-md font-mono text-sm font-semibold tabular-nums ${
                          room.settings.targetKills === k ? 'bg-[#1D242C] text-white' : 'text-[#9AA5B1]'
                        }`}
                      >
                        {k}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <span className="block text-xs font-medium text-[#CBD4DD]">Tempo</span>
                  <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#0B0E11] p-1">
                    {[
                      { s: 120, l: '2m' },
                      { s: 180, l: '3m' },
                      { s: 300, l: '5m' },
                    ].map((t) => (
                      <button
                        key={t.s}
                        type="button"
                        disabled={!isHost}
                        onClick={() => onUpdateSettings({ durationSec: t.s })}
                        className={`min-h-[36px] rounded-md font-mono text-sm font-semibold tabular-nums ${
                          room.settings.durationSec === t.s ? 'bg-[#1D242C] text-white' : 'text-[#9AA5B1]'
                        }`}
                      >
                        {t.l}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {isHost ? (
                <button
                  type="button"
                  onClick={onStartMatch}
                  disabled={room.players.length < 2}
                  className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-lg bg-[#FF5A1F] px-5 py-3 text-base font-semibold text-white transition-transform hover:bg-[#FF6B36] active:scale-[0.98] disabled:opacity-45"
                >
                  <Play className="h-5 w-5 fill-current" />
                  <span>Iniciar partida</span>
                </button>
              ) : (
                <p className="py-3 text-center text-sm text-[#9AA5B1]">
                  Aguardando o líder iniciar a partida...
                </p>
              )}

              <button
                type="button"
                onClick={onOpenVestBeacon}
                className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-lg border border-white/12 px-4 py-2 text-xs font-medium text-[#CBD4DD] hover:border-white/30 hover:text-white"
              >
                <Shield className="h-3.5 w-3.5" />
                <span>Exibir alvo colorido na tela</span>
              </button>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
