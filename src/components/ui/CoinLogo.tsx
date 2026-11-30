import { memo, useState } from 'react';

interface CoinLogoProps {
  /** Base asset (e.g. `BTC`) or full pair symbol (e.g. `BTCUSDT`, `1000PEPEUSDT`). */
  symbol: string;
  size?: number;
  className?: string;
}

const QUOTE_SUFFIX_RE = /(USDT|USDC|FDUSD|BUSD)$/;
const MULTIPLIER_PREFIX_RE = /^(1000000|100000|10000|1000|1M)(?=[A-Z])/;

/** Normalizes a pair/futures symbol into the Binance base asset used by the logo CDN. */
function normalizeLogoBase(symbol: string): string {
  const upper = symbol.trim().toUpperCase();
  const noQuote = upper.length > 4 ? upper.replace(QUOTE_SUFFIX_RE, '') : upper;
  return noQuote.replace(MULTIPLIER_PREFIX_RE, '');
}

function buildSources(base: string): string[] {
  return [
    `https://bin.bnbstatic.com/static/assets/logos/${base}.png`,
    `https://cdn.jsdelivr.net/gh/spothq/cryptocurrency-icons@master/32/color/${base.toLowerCase()}.png`,
  ];
}

const AVATAR_COLORS = ['#F0B90B', '#00C087', '#3B82F6', '#A855F7', '#F97316', '#14B8A6', '#EC4899', '#84CC16'];

function avatarColor(base: string): string {
  let hash = 0;
  for (let i = 0; i < base.length; i += 1) hash = (hash * 31 + base.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}

/** Logo cache shared across instances so a failed URL is never re-requested. */
const failedSources = new Set<string>();

function CoinLogoInner({ symbol, size = 20, className = '' }: CoinLogoProps) {
  const base = normalizeLogoBase(symbol);
  const [failure, setFailure] = useState<{ base: string; minIndex: number }>({ base, minIndex: 0 });
  const minIndex = failure.base === base ? failure.minIndex : 0;
  const allSources = buildSources(base);
  const srcIndex = allSources.findIndex((s, i) => i >= minIndex && !failedSources.has(s));
  const src = srcIndex >= 0 ? allSources[srcIndex] : undefined;

  if (!base || !src) {
    const color = avatarColor(base || '?');
    return (
      <span
        aria-hidden="true"
        className={`inline-flex shrink-0 select-none items-center justify-center rounded-full font-bold ${className}`}
        style={{
          width: size,
          height: size,
          fontSize: Math.max(8, Math.round(size * 0.42)),
          backgroundColor: `${color}26`,
          color,
        }}
      >
        {(base || '?').slice(0, base.length > 3 ? 1 : 2)}
      </span>
    );
  }

  return (
    <img
      key={src}
      src={src}
      alt=""
      aria-hidden="true"
      width={size}
      height={size}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      draggable={false}
      onError={() => {
        failedSources.add(src);
        setFailure({ base, minIndex: srcIndex + 1 });
      }}
      className={`inline-block shrink-0 rounded-full bg-[#1E2329] object-cover ${className}`}
      style={{ width: size, height: size }}
    />
  );
}

/** Coin logo (Binance CDN → spothq fallback → colored initials avatar). */
export const CoinLogo = memo(CoinLogoInner);
