export interface StablecoinRow {
  symbol: string;
  name: string;
  circulatingUsd: number;
  change7dUsd: number;
  change7dPercent: number;
  change30dUsd: number;
}

export interface StablecoinLiquiditySummary {
  totalSupplyUsd: number;
  change7dUsd: number;
  change7dPercent: number;
  change30dUsd: number;
  change30dPercent: number;
  verdict: 'INFLOW' | 'NEUTRAL' | 'OUTFLOW';
  verdictText: string;
  topAssets: StablecoinRow[];
  fetchedAt: number;
}

interface LlamaStableAssetRaw {
  symbol?: string;
  name?: string;
  circulating?: { peggedUSD?: number };
  circulatingPrevWeek?: { peggedUSD?: number };
  circulatingPrevMonth?: { peggedUSD?: number };
}

interface LlamaStableResponse {
  peggedAssets?: LlamaStableAssetRaw[];
}

let cachedStableLiquidity: StablecoinLiquiditySummary | null = null;

/**
 * Mengambil data likuiditas suplai stablecoin global (USDT, USDC, USDe, DAI, dll.)
 * 100% live & gratis dari DeFiLlama API (CORS *, tanpa API key).
 */
export async function fetchStablecoinLiquidity(): Promise<StablecoinLiquiditySummary | null> {
  const now = Date.now();
  if (cachedStableLiquidity && now - cachedStableLiquidity.fetchedAt < 300_000) {
    return cachedStableLiquidity;
  }

  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch('https://stablecoins.llama.fi/stablecoins?includePrices=false', {
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as LlamaStableResponse;
    const assets = Array.isArray(data.peggedAssets) ? data.peggedAssets : [];
    if (assets.length === 0) return null;

    let totalCur = 0;
    let totalPrev7d = 0;
    let totalPrev30d = 0;
    const rows: StablecoinRow[] = [];

    for (const a of assets) {
      const cur = a.circulating?.peggedUSD ?? 0;
      if (!Number.isFinite(cur) || cur <= 0) continue;
      const prev7 = a.circulatingPrevWeek?.peggedUSD ?? cur;
      const prev30 = a.circulatingPrevMonth?.peggedUSD ?? cur;
      totalCur += cur;
      totalPrev7d += prev7 > 0 ? prev7 : cur;
      totalPrev30d += prev30 > 0 ? prev30 : cur;

      if (rows.length < 6 && a.symbol) {
        const diff7 = cur - prev7;
        rows.push({
          symbol: a.symbol,
          name: a.name || a.symbol,
          circulatingUsd: cur,
          change7dUsd: diff7,
          change7dPercent: prev7 > 0 ? Number(((diff7 / prev7) * 100).toFixed(2)) : 0,
          change30dUsd: cur - prev30,
        });
      }
    }

    const change7dUsd = totalCur - totalPrev7d;
    const change30dUsd = totalCur - totalPrev30d;
    const change7dPercent = totalPrev7d > 0 ? Number(((change7dUsd / totalPrev7d) * 100).toFixed(2)) : 0;
    const change30dPercent =
      totalPrev30d > 0 ? Number(((change30dUsd / totalPrev30d) * 100).toFixed(2)) : 0;

    let verdict: StablecoinLiquiditySummary['verdict'] = 'NEUTRAL';
    let verdictText = 'Likuiditas stablecoin stabil (belum ada arus cetak/tarik besar).';
    if (change7dPercent >= 0.35 || change30dPercent >= 1.5) {
      verdict = 'INFLOW';
      verdictText = 'Uang baru (stablecoin) sedang masuk ke pasar kripto — mendukung tren naik.';
    } else if (change7dPercent <= -0.35 || change30dPercent <= -1.5) {
      verdict = 'OUTFLOW';
      verdictText = 'Suplai stablecoin menyusut (uang keluar dari kripto) — waspada volatilitas turun.';
    }

    const summary: StablecoinLiquiditySummary = {
      totalSupplyUsd: totalCur,
      change7dUsd,
      change7dPercent,
      change30dUsd,
      change30dPercent,
      verdict,
      verdictText,
      topAssets: rows.slice(0, 4),
      fetchedAt: now,
    };
    cachedStableLiquidity = summary;
    return summary;
  } catch {
    return null;
  } finally {
    globalThis.clearTimeout(timer);
  }
}
