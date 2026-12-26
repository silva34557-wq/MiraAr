import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { WeaponId } from '../shared/protocol';
import { WEAPON_LIST, WEAPONS } from '../shared/protocol';

interface WeaponSilhouetteProps {
  weapon: WeaponId;
  className?: string;
}

export function WeaponSilhouette({ weapon, className = 'h-7 w-16' }: WeaponSilhouetteProps) {
  return (
    <svg
      viewBox="0 0 88 32"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      {weapon === 'pulse' && (
        <g>
          {/* Slide & iron sights */}
          <path d="M22 8h3V6.5h2V8h24V6.5h2V8h3l1 2.2V14H22V8Z" />
          {/* Frame, dustcover & grip */}
          <path d="M24 14h26v2.2h-4.5c-.6 0-1 .4-1 1v2.2c0 .6.4 1 1 1h2.5v1.6h-5.8l-3.4 9.5H28.5l2.8-11.2H24V14Zm13.5 2.2v3.6h4.2l1-3.6h-5.2Z" />
        </g>
      )}

      {weapon === 'smg' && (
        <g>
          {/* Compact optic on top rail */}
          <path d="M36 5h10v2.5H36z" />
          {/* Upper & lower receiver + barrel + collapsible stock */}
          <path d="M12 11l10-1h41v3.2h8v2.2h-8v2.4H51v3.2h-4.2v-3.2h-6.5l-1.5 11.2h-4.8l1.2-11.2h-5.5l-2.4 8.5h-5.2l2.1-8.5H16v3.2h-4V11Z" />
        </g>
      )}

      {weapon === 'carbine' && (
        <g>
          {/* Holo optic */}
          <path d="M34 5h11v2.5H34z" />
          {/* Rifle silhouette: stock -> receiver -> handguard -> barrel -> muzzle -> curved mag -> grip */}
          <path d="M6 10.5l14-.8h39v1.8h17v2h-17v2.4h-8.5v2H45l2.4 11h-5.6l-2.7-11h-4.6l-2.2 8.2h-5.4l2.2-8.2H20L6 20.8V10.5Zm16.5-1.5h18v1h-18V9Z" />
        </g>
      )}

      {weapon === 'rifle' && (
        <g>
          {/* Long telescopic scope + rings */}
          <path d="M26 4h24v3.4H26zm5 3.4h2.5V9.5H31zm12 0h2.5V9.5H43z" />
          {/* Long barrel + muzzle brake + sniper stock + folded bipod + mag */}
          <path d="M4 11.5l17-1.2h31v1.4h27.5l2.5-.8v3.4l-2.5-.8H52v2.4h11v1.5H52l-1.2 1.8h-9.2l.8 6.8h-5.4l-1-6.8h-4.2l-2.4 8.4h-5l2.4-8.4H20L4 21.5v-10Zm55 6.3l7.5 4.8h-2.4L57 17.8h2Z" />
        </g>
      )}

      {weapon === 'scatter' && (
        <g>
          {/* Barrel + underbarrel tube + ribbed pump + curved shotgun stock */}
          <path d="M6 14.8L22 11h55v2.4H39v1.2h27v2.2H43.5v1.6h-9.8v-1.6h-4.5L22 19.6l-2.8 6.8h-5.4l2.4-6.2-10.2 3.8V14.8Z" />
        </g>
      )}
    </svg>
  );
}

interface WeaponSwitcherProps {
  weapon: WeaponId;
  ammoByWeapon?: Record<WeaponId, number>;
  onSelectWeapon: (weapon: WeaponId) => void;
  compact?: boolean;
}

export function WeaponSwitcher({
  weapon,
  ammoByWeapon,
  onSelectWeapon,
  compact = false,
}: WeaponSwitcherProps) {
  const idx = Math.max(
    0,
    WEAPON_LIST.findIndex((w) => w.id === weapon),
  );
  const spec = WEAPONS[weapon];
  const curAmmo = ammoByWeapon?.[weapon];

  const step = (delta: -1 | 1) => {
    const nextIdx = (idx + delta + WEAPON_LIST.length) % WEAPON_LIST.length;
    onSelectWeapon(WEAPON_LIST[nextIdx].id);
  };

  return (
    <div className="flex items-center gap-1.5">
      <button
        type="button"
        onClick={() => step(-1)}
        aria-label="Arma anterior"
        className="flex h-11 w-9 shrink-0 items-center justify-center rounded-xl border border-white/25 bg-[#0B0E11]/75 text-[#CBD4DD] transition-colors hover:border-white/50 hover:text-white active:scale-95"
      >
        <ChevronLeft className="h-5 w-5" />
      </button>

      <button
        type="button"
        onClick={() => step(1)}
        aria-label={`Arma atual: ${spec.name}. Toque para trocar`}
        className={`flex shrink-0 flex-col items-center justify-center rounded-xl border border-[#FF5A1F]/65 bg-[#0B0E11]/80 px-3 py-1 text-white transition-transform active:scale-95 ${
          compact ? 'min-h-[44px] min-w-[92px]' : 'min-h-[50px] min-w-[104px]'
        }`}
      >
        <div className="flex w-full items-center justify-between gap-2">
          <span className="text-[10px] font-semibold leading-none tracking-wide text-[#CBD4DD]">
            {spec.shortName}
          </span>
          {typeof curAmmo === 'number' && (
            <span
              className={`font-mono text-[10px] font-semibold leading-none tabular-nums ${
                curAmmo === 0 ? 'text-[#EF4444]' : 'text-[#9AA5B1]'
              }`}
            >
              {curAmmo}
            </span>
          )}
        </div>
        <WeaponSilhouette weapon={weapon} className={compact ? 'mt-0.5 h-6 w-16' : 'mt-0.5 h-7 w-[72px]'} />
      </button>

      <button
        type="button"
        onClick={() => step(1)}
        aria-label="Próxima arma"
        className="flex h-11 w-9 shrink-0 items-center justify-center rounded-xl border border-white/25 bg-[#0B0E11]/75 text-[#CBD4DD] transition-colors hover:border-white/50 hover:text-white active:scale-95"
      >
        <ChevronRight className="h-5 w-5" />
      </button>
    </div>
  );
}
