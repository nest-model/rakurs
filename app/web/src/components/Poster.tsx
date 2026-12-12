import type { Film } from '@shared';

/** Оригинальные процедурные постеры (SVG), без чужих изображений. */
export function Poster({ film, lang }: { film: Film; lang: 'ru' | 'kk' }) {
  const h = film.poster.hue;
  const id = `p-${film.id}`;
  const c1 = `hsl(${h} 35% 62%)`;
  const c2 = `hsl(${h} 30% 28%)`;
  const c3 = `hsl(${h} 25% 12%)`;
  const title = film.title[lang];
  return (
    <svg viewBox="0 0 200 300" width="100%" height="100%" role="img" aria-label={title} preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id={`${id}-bg`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={c1} />
          <stop offset="0.55" stopColor={c2} />
          <stop offset="1" stopColor={c3} />
        </linearGradient>
      </defs>
      <rect width="200" height="300" fill={`url(#${id}-bg)`} />
      {film.poster.motif === 'dunes' && (
        <>
          <circle cx="132" cy="128" r="26" fill="hsl(38 90% 80%)" opacity="0.9" />
          <path d="M0 170 Q50 140 100 165 T200 150 V300 H0Z" fill="hsl(60 18% 36%)" />
          <path d="M0 200 Q70 165 120 195 T200 185 V300 H0Z" fill="hsl(80 14% 24%)" />
          <path d="M0 235 Q60 210 110 232 T200 225 V300 H0Z" fill="hsl(90 12% 14%)" />
          <rect x="86" y="158" width="2.4" height="9" fill="#2a1d16" />
          <circle cx="87.2" cy="156" r="1.8" fill="#2a1d16" />
        </>
      )}
      {film.poster.motif === 'orbit' && (
        <>
          {Array.from({ length: 40 }, (_, i) => (
            <circle key={i} cx={(i * 47) % 200} cy={(i * 83) % 190} r={i % 5 === 0 ? 1.2 : 0.6} fill="#fff" opacity="0.7" />
          ))}
          <circle cx="100" cy="210" r="120" fill="hsl(215 40% 30%)" />
          <ellipse cx="100" cy="118" rx="78" ry="18" fill="none" stroke="#e9eef5" strokeOpacity="0.5" />
          <rect x="92" y="108" width="16" height="10" rx="2" fill="#dfe6ee" />
          <rect x="74" y="111" width="16" height="4" fill="#9fb2c6" />
          <rect x="110" y="111" width="16" height="4" fill="#9fb2c6" />
        </>
      )}
      {film.poster.motif === 'city' && (
        <>
          {Array.from({ length: 12 }, (_, i) => {
            const w = 14 + ((i * 7) % 12);
            const hh = 60 + ((i * 37) % 90);
            return <rect key={i} x={i * 17 - 4} y={250 - hh} width={w} height={hh + 50} fill="hsl(345 20% 10%)" />;
          })}
          {Array.from({ length: 50 }, (_, i) => (
            <rect key={i} x={(i * 29) % 196} y={150 + ((i * 53) % 90)} width="2" height="3" fill="hsl(40 90% 70%)" opacity="0.7" />
          ))}
          <path d="M0 262 H200" stroke="hsl(40 90% 65%)" strokeOpacity="0.5" />
        </>
      )}
      {film.poster.motif === 'wave' && (
        <>
          <circle cx="56" cy="80" r="18" fill="hsl(45 90% 80%)" opacity="0.85" />
          {[0, 1, 2, 3].map((i) => (
            <path key={i} d={`M0 ${170 + i * 26} Q25 ${158 + i * 26} 50 ${170 + i * 26} T100 ${170 + i * 26} T150 ${170 + i * 26} T200 ${170 + i * 26} V300 H0Z`} fill={`hsl(195 45% ${46 - i * 9}%)`} />
          ))}
        </>
      )}
      <text x="14" y="270" fill="#f5f4f1" fontFamily="Inter, sans-serif" fontWeight="600" fontSize={title.length > 12 ? 17 : 20}>
        {title}
      </text>
      <text x="14" y="288" fill="#f5f4f1" opacity="0.6" fontFamily="Inter, sans-serif" fontSize="9" letterSpacing="2">
        {film.age} · ДЕМО
      </text>
    </svg>
  );
}
