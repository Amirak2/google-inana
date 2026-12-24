import React from 'react';

/**
 * Christmas decoration, shown only while the admin has the Christmas theme switched on.
 * Pine green, berry red and the site's gold on the white site. Everything is pointer-events:none
 * and sits at the edges, so photos, prices and buttons stay readable and clickable.
 */

const PINE = '#1F5135';
const PINE_DARK = '#143A25';
const BERRY = '#B3202E';
const GOLD = '#C9A227';
const ICE = '#9FB8CF';

/** A small fir tree with a gold star and baubles. */
export const ChristmasTree: React.FC<{ className?: string }> = ({ className = '' }) => (
  <svg viewBox="0 0 120 150" className={className} aria-hidden="true">
    <path d="M60 4 l5 11 l12 1 l-9 8 l3 12 l-11 -6 l-11 6 l3 -12 l-9 -8 l12 -1 z" fill={GOLD} />
    <path d="M60 22 L88 62 H74 L98 96 H80 L108 132 H12 L40 96 H22 L46 62 H32 Z" fill={PINE} />
    <path d="M60 22 L88 62 H74 L98 96 H80 L108 132 H60 Z" fill={PINE_DARK} opacity="0.35" />
    <path d="M38 70 q22 10 46 -4 M30 104 q30 12 62 -4" stroke={GOLD} strokeWidth="2.2" fill="none" strokeLinecap="round" />
    {[[50, 52, BERRY], [72, 80, GOLD], [44, 88, BERRY], [80, 112, BERRY], [56, 118, GOLD], [32, 120, GOLD]].map(([x, y, c], i) =>
      <circle key={i} cx={x as number} cy={y as number} r="4.2" fill={c as string} stroke="#fff" strokeWidth="1" />)}
    <rect x="52" y="132" width="16" height="14" rx="2" fill="#7A4A2A" />
  </svg>
);

/** A round bauble on its cap; colour is red or gold. */
export const Bauble = ({ className = '', color = BERRY }: { className?: string; color?: string }) => (
  <svg viewBox="0 0 60 72" className={className} aria-hidden="true">
    <rect x="23" y="6" width="14" height="9" rx="2" fill={GOLD} />
    <path d="M30 0 v6" stroke={GOLD} strokeWidth="2" />
    <circle cx="30" cy="42" r="26" fill={color} />
    <path d="M7 40 q23 10 46 0" stroke="#fff" strokeOpacity="0.55" strokeWidth="2.5" fill="none" />
    <ellipse cx="21" cy="32" rx="6" ry="9" fill="#fff" opacity="0.35" transform="rotate(25 21 32)" />
  </svg>
);

/** A wrapped present with a ribbon and bow. */
export const GiftBox = ({ className = '', color = BERRY, ribbon = GOLD }: { className?: string; color?: string; ribbon?: string }) => (
  <svg viewBox="0 0 80 80" className={className} aria-hidden="true">
    <path d="M40 22 c-10 -16 -26 -10 -18 0 z M40 22 c10 -16 26 -10 18 0 z" fill={ribbon} />
    <rect x="8" y="22" width="64" height="16" rx="2" fill={color} />
    <rect x="12" y="38" width="56" height="38" rx="2" fill={color} />
    <rect x="12" y="38" width="56" height="38" rx="2" fill="#000" opacity="0.12" />
    <rect x="36" y="22" width="8" height="54" fill={ribbon} />
  </svg>
);

/** Two holly leaves and three berries. */
export const HollySprig = ({ className = '' }: { className?: string }) => (
  <svg viewBox="0 0 64 48" className={className} aria-hidden="true">
    <path d="M30 26 C22 10 10 8 2 12 c6 2 4 7 9 8 c-2 4 3 7 7 5 c0 4 6 5 12 1 z" fill={PINE} />
    <path d="M34 26 C42 10 54 8 62 12 c-6 2 -4 7 -9 8 c2 4 -3 7 -7 5 c0 4 -6 5 -12 1 z" fill="#2B6B47" />
    <path d="M30 26 C22 16 12 14 6 14 M34 26 C42 16 52 14 58 14" stroke={PINE_DARK} strokeWidth="1" fill="none" opacity="0.5" />
    <circle cx="27" cy="30" r="5" fill={BERRY} /><circle cx="37" cy="30" r="5" fill={BERRY} /><circle cx="32" cy="23" r="5" fill="#D02B3B" />
    <circle cx="25.5" cy="28.5" r="1.4" fill="#fff" opacity="0.7" /><circle cx="30.5" cy="21.5" r="1.4" fill="#fff" opacity="0.7" />
  </svg>
);

/** A six-armed snowflake. */
export const Snowflake = ({ className = '', style }: { className?: string; style?: React.CSSProperties }) => (
  <svg viewBox="0 0 24 24" className={className} style={style} aria-hidden="true">
    <g stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" fill="none">
      {[0, 60, 120].map(angle => <g key={angle} transform={`rotate(${angle} 12 12)`}>
        <path d="M12 2 v20" /><path d="M9 4.5 l3 2.5 l3 -2.5 M9 19.5 l3 -2.5 l3 2.5" />
      </g>)}
    </g>
  </svg>
);

/** A string of coloured lights on a pine branch, under the fixed header, on every page. */
export const ChristmasGarland = () => (
  <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 -bottom-[12px] h-[12px] overflow-hidden">
    <div className="absolute inset-x-0 top-0 h-[5px]" style={{
      backgroundImage: `radial-gradient(ellipse 7px 4px at 7px 2px, ${PINE} 90%, transparent 100%), radial-gradient(ellipse 7px 4px at 19px 3px, #2B6B47 90%, transparent 100%)`,
      backgroundSize: '24px 5px',
    }} />
    <div className="inana-xmas-lights absolute inset-x-0 top-[3px] h-[9px]" style={{
      backgroundImage: `radial-gradient(circle at 6px 5px, ${BERRY} 2.8px, transparent 3.3px), radial-gradient(circle at 18px 6px, ${GOLD} 2.8px, transparent 3.3px), radial-gradient(circle at 30px 5px, #2E8B57 2.8px, transparent 3.3px), radial-gradient(circle at 42px 6px, #3A6EA5 2.8px, transparent 3.3px)`,
      backgroundSize: '48px 9px',
    }} />
  </div>
);

// Fixed positions so every visit looks the same and nothing jumps between renders.
const FLAKES = Array.from({ length: 26 }, (_, i) => ({
  left: (i * 37 + 11) % 100,
  size: 10 + ((i * 7) % 4) * 4,
  duration: 11 + ((i * 5) % 9),
  delay: -((i * 13) % 17),
  drift: ((i % 5) - 2) * 18,
  opacity: 0.45 + ((i * 3) % 4) * 0.12,
}));

/** Gentle falling snow over the whole site. Hidden for visitors who ask for less motion. */
export const Snowfall = () => (
  <div aria-hidden="true" className="inana-snowfall pointer-events-none fixed inset-0 z-[35] overflow-hidden">
    {FLAKES.map((flake, i) => (
      <span key={i} className="inana-snowflake absolute -top-8 block" style={{
        left: `${flake.left}%`, width: flake.size, height: flake.size, color: ICE, opacity: flake.opacity,
        animationDuration: `${flake.duration}s`, animationDelay: `${flake.delay}s`, ['--drift' as string]: `${flake.drift}px`,
      }}>
        <Snowflake className="h-full w-full" />
      </span>
    ))}
  </div>
);

/** Tree, presents and hanging baubles around the brand in the home hero. */
export const ChristmasHeroDecor = () => (
  <>
    <div aria-hidden="true" className="pointer-events-none absolute -top-24 left-1/2 h-[420px] w-[760px] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,rgba(31,81,53,0.10),transparent)]" />
    {/* Baubles hanging from the top edge on thin gold strings. */}
    {[
      { side: 'right-[8%]', length: 'h-16 sm:h-24', color: BERRY, size: 'h-9 w-8 sm:h-12 sm:w-10' },
      { side: 'right-[22%] hidden sm:block', length: 'h-10', color: GOLD, size: 'h-9 w-8' },
      { side: 'left-[8%]', length: 'h-20 sm:h-28', color: GOLD, size: 'h-9 w-8 sm:h-12 sm:w-10' },
      { side: 'left-[24%] hidden sm:block', length: 'h-12', color: BERRY, size: 'h-9 w-8' },
    ].map((b, i) => (
      <div key={i} aria-hidden="true" className={`pointer-events-none absolute top-[104px] flex flex-col items-center inana-xmas-swing ${b.side}`} style={{ animationDelay: `${i * -0.8}s` }}>
        <span className={`block w-px bg-[#C9A227]/70 ${b.length}`} />
        <Bauble className={b.size} color={b.color} />
      </div>
    ))}
    <ChristmasTree className="pointer-events-none absolute bottom-6 right-1 hidden h-40 w-32 opacity-95 sm:block lg:right-[3%]" />
    <div aria-hidden="true" className="pointer-events-none absolute bottom-6 left-2 hidden items-end gap-1 sm:flex lg:left-auto lg:right-[13%]">
      <GiftBox className="h-14 w-14" />
      <GiftBox className="h-10 w-10" color={PINE} ribbon={BERRY} />
      <GiftBox className="h-12 w-12" color={GOLD} ribbon={BERRY} />
    </div>
  </>
);

/** The small greeting badge above INANA GOLD. */
export const ChristmasGreeting = () => (
  <span className="mb-3 inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold sm:text-sm"
    style={{ color: PINE, borderColor: 'rgba(31,81,53,0.35)', background: 'rgba(31,81,53,0.06)' }}>
    <HollySprig className="h-4 w-5" />
    کریسمس مبارک
  </span>
);

/** A holly sprig tucked into the top corner of a product card or window. */
export const CardHolly = ({ className = '' }: { className?: string }) => (
  <HollySprig className={`pointer-events-none absolute z-20 drop-shadow-[0_1px_1px_rgba(0,0,0,0.25)] ${className}`} />
);

/** Snowy hills with small trees along the top of the footer. */
export const SnowyFooterEdge = () => (
  <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-10 overflow-hidden">
    <svg viewBox="0 0 1200 40" preserveAspectRatio="none" className="absolute inset-0 h-full w-full">
      <path d="M0 40 V26 Q120 8 260 22 T540 18 T820 24 T1060 14 T1200 22 V40 Z" fill="#EEF4F9" />
      <path d="M0 40 V32 Q160 20 330 30 T700 28 T1000 32 T1200 28 V40 Z" fill="#FFFFFF" />
    </svg>
    {['left-[6%]', 'left-[9%] scale-75', 'right-[12%]', 'right-[15%] scale-75', 'left-[48%] hidden sm:block'].map((place, i) => (
      <ChristmasTree key={i} className={`absolute bottom-1 h-8 w-7 origin-bottom ${place}`} />
    ))}
  </div>
);
