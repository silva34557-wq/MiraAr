import { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export function PWAInstallButton() {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        aria-label="Instalar aplicativo em tela cheia"
        className="flex h-11 items-center gap-2 rounded-lg border border-[#FF5A1F]/50 bg-[#0B0E11]/75 px-3.5 text-xs font-semibold text-[#F3F5F7] transition-colors hover:border-[#FF5A1F] hover:bg-[#13181D] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5A1F]"
      >
        <Download className="h-4 w-4 text-[#FF5A1F]" />
        <span>Instalar App</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          aria-label="Instalar no iPhone"
          className="flex h-11 items-center gap-2 rounded-lg border border-white/20 bg-[#0B0E11]/70 px-3.5 text-xs font-semibold text-[#E2E7EC] transition-colors hover:border-white/40 hover:bg-[#13181D] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5A1F]"
        >
          <Share className="h-4 w-4 text-[#FF5A1F]" />
          <span>Instalar no iPhone</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-5">
            <div className="animate-panel-in w-full max-w-sm rounded-2xl border border-white/15 bg-[#13181D] p-6 text-[#F3F5F7]">
              <div className="flex items-center justify-between gap-3">
                <h2 className="font-display text-2xl font-bold">Instalar em Tela Cheia</h2>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Fechar"
                  className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/15 text-[#9AA5B1] hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="mt-3 text-sm leading-relaxed text-[#CBD4DD]">
                Para jogar sem barra de endereço no Safari:
              </p>
              <ol className="mt-3 space-y-2 text-sm text-[#E2E7EC]">
                <li>
                  1. Toque no botão <strong className="text-white">Compartilhar</strong> na barra do Safari.
                </li>
                <li>
                  2. Role e toque em <strong className="text-white">Adicionar à Tela de Início</strong>.
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-5 w-full rounded-lg bg-[#FF5A1F] py-2.5 text-sm font-semibold text-white"
              >
                Entendi
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}
