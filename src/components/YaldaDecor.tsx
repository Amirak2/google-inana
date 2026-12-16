import React from 'react';

/**
 * Shab-e Yalda decoration, shown only while the admin has the Yalda theme switched on.
 * Pomegranate red and gold on the white site; nothing is laid over product photos.
 */

const RED = '#A3122A';
const WINE = '#6E0F1F';
const GOLD = '#C9A227';

/** A whole pomegranate with its crown. */
export const Pomegranate = ({ className = '' }: { className?: string }) => (
  <svg viewBox="0 0 120 120" className={className} aria-hidden="true">
    <defs>
      <radialGradient id="yalda-pom" cx="38%" cy="35%" r="70%">
        <stop offset="0%" stopColor="#E0475C" />
        <stop offset="55%" stopColor={RED} />
        <stop offset="100%" stopColor={WINE} />
      </radialGradient>
    </defs>
    <path d="M52 22 l4 -10 l4 8 l5 -9 l3 10 l6 -6 l-1 12 z" fill={WINE} />
    <circle cx="62" cy="66" r="44" fill="url(#yalda-pom)" />
    <ellipse cx="46" cy="48" rx="12" ry="7" fill="#fff" opacity="0.28" transform="rotate(-30 46 48)" />
    <path d="M62 24 q8 2 10 10" stroke={GOLD} strokeWidth="2.5" fill="none" strokeLinecap="round" />
  </svg>
);

/** A cut pomegranate showing its seeds. */
export const PomegranateHalf = ({ className = '' }: { className?: string }) => {
  const seeds = [
    [44, 52], [56, 46], [68, 50], [80, 56], [40, 64], [52, 60], [64, 62], [76, 66], [86, 70],
    [46, 76], [58, 74], [70, 78], [82, 82], [54, 86], [66, 90], [42, 88],
  ];
  return (
    <svg viewBox="0 0 120 110" className={className} aria-hidden="true">
      <path d="M14 60 a46 44 0 0 0 92 0 z" fill={WINE} />
      <path d="M18 60 a42 40 0 0 0 84 0 z" fill="#F7E3C9" />
      {seeds.map(([x, y], i) => <ellipse key={i} cx={x} cy={y} rx="4.6" ry="5.6" fill={i % 3 ? RED : '#C41E3A'} transform={`rotate(${(i * 37) % 60 - 30} ${x} ${y})`} />)}
      <path d="M14 60 h92" stroke={GOLD} strokeWidth="2" />
    </svg>
  );
};

/** A watermelon slice. */
export const WatermelonSlice = ({ className = '' }: { className?: string }) => (
  <svg viewBox="0 0 120 70" className={className} aria-hidden="true">
    <path d="M6 8 a54 54 0 0 0 108 0 z" fill="#2F7D3B" />
    <path d="M11 8 a49 49 0 0 0 98 0 z" fill="#EAF2D7" />
    <path d="M15 8 a45 45 0 0 0 90 0 z" fill="#D7263D" />
    {[[36, 20], [52, 30], [68, 30], [84, 20], [60, 44], [44, 38], [76, 38]].map(([x, y], i) =>
      <ellipse key={i} cx={x} cy={y} rx="2.4" ry="4" fill="#2B1B17" transform={`rotate(${i % 2 ? 15 : -15} ${x} ${y})`} />)}
  </svg>
);

/** A thin string of pomegranate seeds under the fixed header, on every page. */
export const YaldaGarland = () => (
  <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 -bottom-[7px] h-[7px] overflow-hidden">
    <div className="h-full w-full" style={{
      backgroundImage: `radial-gradient(circle at 6px 3px, ${RED} 2.6px, transparent 3px), radial-gradient(circle at 18px 4px, ${GOLD} 1.6px, transparent 2px)`,
      backgroundSize: '24px 7px',
    }} />
  </div>
);

/** Greeting and fruit around the brand in the home hero. */
export const YaldaHeroDecor = () => (
  <>
    <div aria-hidden="true" className="pointer-events-none absolute -top-24 left-1/2 h-[420px] w-[760px] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,rgba(163,18,42,0.10),transparent)]" />
    <Pomegranate className="pointer-events-none absolute right-2 top-24 h-14 w-14 rotate-12 opacity-90 sm:right-8 sm:top-28 sm:h-20 sm:w-20 lg:right-[6%]" />
    <PomegranateHalf className="pointer-events-none absolute left-2 top-28 h-12 w-14 -rotate-6 opacity-90 sm:left-8 sm:h-16 sm:w-20 lg:left-auto lg:right-[5%] lg:top-auto lg:bottom-14" />
    <WatermelonSlice className="pointer-events-none absolute bottom-14 right-[24%] hidden h-12 w-20 rotate-[-8deg] opacity-90 lg:block" />
  </>
);

/** The small greeting badge above INANA GOLD. */
export const YaldaGreeting = () => (
  <span className="mb-3 inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold sm:text-sm"
    style={{ color: RED, borderColor: 'rgba(163,18,42,0.35)', background: 'rgba(163,18,42,0.06)' }}>
    <Pomegranate className="h-4 w-4" />
    شب یلدا مبارک
  </span>
);
