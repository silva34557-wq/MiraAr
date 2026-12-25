interface OpticOverlayProps {
  active: boolean;
  type: 'none' | 'reflex' | 'sniper';
  zoomFactor: number;
  highZoomAvailable?: boolean;
  isHighZoom?: boolean;
  usesHardwareZoom?: boolean;
  onToggleZoomStep?: () => void;
}

/**
 * Full-screen optical sighting overlay rendered transparently above the live camera feed:
 * - 'none': no optic overlay (close-quarters weapons like Pistol and Shotgun)
 * - 'reflex': single clean centered tactical optical sight (SMG / Assault Rifle)
 * - 'sniper': large advanced Mil-Dot ballistic telescopic scope for rifles (3.5× / 5.5× real zoom)
 */
export function OpticOverlay({
  active,
  type,
  zoomFactor,
  highZoomAvailable = false,
  isHighZoom = false,
  usesHardwareZoom = false,
  onToggleZoomStep,
}: OpticOverlayProps) {
  if (!active || type === 'none') return null;

  if (type === 'reflex') {
    return (
      <div className="pointer-events-none absolute inset-0 z-[14] overflow-hidden animate-panel-in">
        <svg
          className="h-full w-full"
          viewBox="0 0 1000 1000"
          preserveAspectRatio="xMidYMid slice"
        >
          <defs>
            <mask id="mira-reflex-mask">
              <rect x="0" y="0" width="1000" height="1000" fill="white" />
              <circle cx="500" cy="485" r="295" fill="black" />
            </mask>
            <radialGradient id="mira-reflex-vignette" cx="50%" cy="48.5%" r="32%">
              <stop offset="72%" stopColor="rgba(0,0,0,0)" />
              <stop offset="93%" stopColor="rgba(6,8,11,0.42)" />
              <stop offset="100%" stopColor="rgba(6,8,11,0.88)" />
            </radialGradient>
          </defs>

          {/* Single-lens matte housing surround */}
          <rect
            x="0"
            y="0"
            width="1000"
            height="1000"
            fill="#06080B"
            fillOpacity="0.9"
            mask="url(#mira-reflex-mask)"
          />
          <rect
            x="0"
            y="0"
            width="1000"
            height="1000"
            fill="url(#mira-reflex-vignette)"
          />

          {/* Single machined optical housing rim */}
          <circle cx="500" cy="485" r="295" fill="none" stroke="rgba(210,225,240,0.28)" strokeWidth="3.5" />
          <circle cx="500" cy="485" r="304" fill="none" stroke="#161C23" strokeWidth="14" />
          <circle cx="500" cy="485" r="276" fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="1.2" />

          {/* Subtle glass AR reflection arc */}
          <path
            d="M 295 365 A 240 240 0 0 1 460 240"
            fill="none"
            stroke="rgba(186,230,253,0.12)"
            strokeWidth="10"
            strokeLinecap="round"
          />

          {/* Single crisp tactical reflex reticle */}
          <line x1="340" y1="485" x2="452" y2="485" stroke="rgba(243,245,247,0.78)" strokeWidth="1.8" />
          <line x1="548" y1="485" x2="660" y2="485" stroke="rgba(243,245,247,0.78)" strokeWidth="1.8" />
          <line x1="500" y1="345" x2="500" y2="437" stroke="rgba(243,245,247,0.78)" strokeWidth="1.8" />
          <line x1="500" y1="533" x2="500" y2="625" stroke="rgba(243,245,247,0.78)" strokeWidth="1.8" />

          {/* Fine inner reference ring & center red-dot */}
          <circle cx="500" cy="485" r="28" fill="none" stroke="rgba(255,90,31,0.52)" strokeWidth="1.6" />
          <circle cx="500" cy="485" r="4" fill="#FF5A1F" />
        </svg>

        {/* Minimal readout */}
        <div className="pointer-events-none absolute left-1/2 top-[15%] -translate-x-1/2 text-center font-mono text-xs font-semibold tabular-nums text-[#E2E7EC] text-shadow-optic sm:top-[12%]">
          <span>MIRA · {zoomFactor.toFixed(1)}×</span>
          {usesHardwareZoom && <span className="ml-2 text-[#10D68E]">ÓPTICO</span>}
        </div>
      </div>
    );
  }

  // Advanced Large Sniper Telescopic Scope (Mil-Dot BDC Reticle)
  return (
    <div className="pointer-events-none absolute inset-0 z-[14] overflow-hidden animate-panel-in">
      <svg
        className="h-full w-full"
        viewBox="0 0 1000 1000"
        preserveAspectRatio="xMidYMid slice"
      >
        <defs>
          <mask id="mira-sniper-mask">
            <rect x="0" y="0" width="1000" height="1000" fill="white" />
            <circle cx="500" cy="485" r="415" fill="black" />
          </mask>
          <radialGradient id="mira-sniper-lens" cx="50%" cy="48.5%" r="42%">
            <stop offset="76%" stopColor="rgba(125,211,252,0)" />
            <stop offset="93%" stopColor="rgba(6,14,24,0.42)" />
            <stop offset="100%" stopColor="rgba(4,6,8,0.96)" />
          </radialGradient>
        </defs>

        {/* Pitch-black rubber scope housing surround */}
        <rect
          x="0"
          y="0"
          width="1000"
          height="1000"
          fill="#040608"
          fillOpacity="0.97"
          mask="url(#mira-sniper-mask)"
        />
        <rect x="0" y="0" width="1000" height="1000" fill="url(#mira-sniper-lens)" />

        {/* Inner machined beveled aluminum scope tube */}
        <circle cx="500" cy="485" r="415" fill="none" stroke="rgba(160,210,255,0.34)" strokeWidth="4" />
        <circle cx="500" cy="485" r="426" fill="none" stroke="#121820" strokeWidth="18" />
        <circle cx="500" cy="485" r="392" fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="1.5" />

        {/* Subtle blue AR glass arc reflection */}
        <path
          d="M 225 320 A 320 320 0 0 1 460 150"
          fill="none"
          stroke="rgba(125,211,252,0.16)"
          strokeWidth="14"
          strokeLinecap="round"
        />

        {/* Heavy outer duplex posts */}
        <line x1="85" y1="485" x2="290" y2="485" stroke="rgba(8,10,12,0.96)" strokeWidth="7" />
        <line x1="710" y1="485" x2="915" y2="485" stroke="rgba(8,10,12,0.96)" strokeWidth="7" />
        <line x1="500" y1="70" x2="500" y2="275" stroke="rgba(8,10,12,0.96)" strokeWidth="7" />
        <line x1="500" y1="695" x2="500" y2="900" stroke="rgba(8,10,12,0.96)" strokeWidth="7" />

        {/* Razor-fine inner Mil-Dot crosshair wires */}
        <line x1="290" y1="485" x2="710" y2="485" stroke="rgba(243,245,247,0.86)" strokeWidth="1.6" />
        <line x1="500" y1="275" x2="500" y2="695" stroke="rgba(243,245,247,0.86)" strokeWidth="1.6" />

        {/* Horizontal windage Mil-Dots */}
        {[-160, -120, -80, -40, 40, 80, 120, 160].map((dx) => (
          <g key={`wx-${dx}`}>
            <circle cx={500 + dx} cy="485" r="2.6" fill="rgba(243,245,247,0.92)" />
            <line
              x1={500 + dx}
              y1="474"
              x2={500 + dx}
              y2="496"
              stroke="rgba(243,245,247,0.55)"
              strokeWidth="1.2"
            />
          </g>
        ))}

        {/* Vertical BDC ballistic drop stadia lines (100m - 500m scale) */}
        {[40, 80, 120, 160, 200].map((dy, idx) => {
          const half = 12 + idx * 8;
          return (
            <g key={`bd-${dy}`}>
              <line
                x1={500 - half}
                y1={485 + dy}
                x2={500 + half}
                y2={485 + dy}
                stroke="rgba(243,245,247,0.85)"
                strokeWidth="1.8"
              />
              <circle cx="500" cy={485 + dy} r="2.5" fill="rgba(243,245,247,0.92)" />
              <text
                x={500 + half + 8}
                y={489 + dy}
                fill="rgba(243,245,247,0.68)"
                fontSize="13"
                fontFamily="JetBrains Mono, monospace"
              >
                {(idx + 1) * 10}m
              </text>
            </g>
          );
        })}

        {/* Upper mildots */}
        {[-120, -80, -40].map((dy) => (
          <circle key={`uy-${dy}`} cx="500" cy={485 + dy} r="2.4" fill="rgba(243,245,247,0.88)" />
        ))}

        {/* Illuminated fine ballistic orange dot */}
        <circle cx="500" cy="485" r="7" fill="none" stroke="rgba(255,90,31,0.45)" strokeWidth="1.6" />
        <circle cx="500" cy="485" r="2.8" fill="#FF5A1F" />
      </svg>

      {/* Top telemetry & quick zoom magnification switch for sniper scope */}
      <div
        className="pointer-events-auto absolute left-1/2 top-[11%] flex -translate-x-1/2 items-center gap-2 rounded-lg border border-white/20 bg-[#040608]/85 px-3 py-1.5 font-mono text-xs font-semibold tabular-nums text-white"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <span className="text-[#BAE6FD]">LUNETA .338 · {zoomFactor.toFixed(1)}×</span>
        {usesHardwareZoom && <span className="text-[#10D68E]">ÓPTICO</span>}
        {highZoomAvailable && onToggleZoomStep && (
          <button
            type="button"
            onClick={onToggleZoomStep}
            className="ml-1 rounded border border-[#BAE6FD]/50 bg-[#BAE6FD]/15 px-2 py-0.5 text-[11px] font-bold text-[#BAE6FD] transition-colors hover:bg-[#BAE6FD]/30"
          >
            {isHighZoom ? '3.5×' : '5.5×'}
          </button>
        )}
      </div>
    </div>
  );
}
