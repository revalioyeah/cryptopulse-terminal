import type { AiNewsConfig, TradeDirection } from '../../types';
import { callAiProviderText } from './aiNewsAdapter';

export type AiVerdictTone = 'bull' | 'bear' | 'warn' | 'neutral';

export interface AiCopilotPick {
  symbol: string;
  label: string;
  reason: string;
}

export interface AiCopilotResponse {
  verdictBadge: string;
  verdictTone: AiVerdictTone;
  headline: string;
  points: string[];
  actionPlan: string;
  picks?: AiCopilotPick[];
  providerLabel: string;
  generatedAt: number;
}

const copilotCache = new Map<string, AiCopilotResponse>();
const CACHE_TTL_MS = 600_000; // 10 minutes per unique context to protect free-tier quota

export function parseAiCopilotJson(rawText: string, providerLabel: string): AiCopilotResponse {
  const cleaned = rawText
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/^```(?:json)?/i, '')
    .replace(/```$/i, '')
    .trim();

  const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[0]) as {
        verdictBadge?: string;
        verdictTone?: string;
        headline?: string;
        points?: unknown;
        actionPlan?: string;
        picks?: unknown;
      };
      const rawTone = (parsed.verdictTone ?? 'neutral').toLowerCase();
      const verdictTone: AiVerdictTone =
        rawTone === 'bull' || rawTone === 'bear' || rawTone === 'warn' || rawTone === 'neutral'
          ? rawTone
          : 'neutral';

      const points = Array.isArray(parsed.points)
        ? parsed.points
            .map((p) => (typeof p === 'string' ? p.trim() : ''))
            .filter(Boolean)
            .slice(0, 4)
        : [];

      const picks = Array.isArray(parsed.picks)
        ? parsed.picks
            .map((item) => {
              if (!item || typeof item !== 'object') return null;
              const rec = item as { symbol?: unknown; label?: unknown; reason?: unknown };
              const sym = typeof rec.symbol === 'string' ? rec.symbol.trim().toUpperCase() : '';
              if (!sym) return null;
              return {
                symbol: sym.endsWith('USDT') ? sym : `${sym}USDT`,
                label: typeof rec.label === 'string' && rec.label.trim() ? rec.label.trim() : sym,
                reason:
                  typeof rec.reason === 'string' && rec.reason.trim()
                    ? rec.reason.trim()
                    : 'Konfluensi teknikal & risiko paling bersih.',
              } satisfies AiCopilotPick;
            })
            .filter((x): x is AiCopilotPick => x !== null)
            .slice(0, 3)
        : undefined;

      return {
        verdictBadge: (parsed.verdictBadge ?? 'RINGKASAN AI').trim().toUpperCase().slice(0, 28),
        verdictTone,
        headline: (parsed.headline ?? '').trim() || cleaned.slice(0, 180),
        points:
          points.length > 0
            ? points
            : ['Data telah dievaluasi; tetap ikuti batas risiko maksimal 0.5%–1% per posisi.'],
        actionPlan:
          (parsed.actionPlan ?? '').trim() ||
          'Gunakan Limit Order di zona kunci dan disiplin Stop Loss Anti-Wick.',
        picks: picks && picks.length > 0 ? picks : undefined,
        providerLabel,
        generatedAt: Date.now(),
      };
    } catch {
      // Fallback below
    }
  }

  return {
    verdictBadge: 'RINGKASAN AI',
    verdictTone: 'neutral',
    headline: cleaned.slice(0, 180) || 'Analisa AI selesai diproses.',
    points: ['Tetap utamakan konfirmasi struktur HTF dan batas risiko maksimal 1% ekuitas.'],
    actionPlan: 'Ikuti rencana Limit POI & proteksi SL yang sudah dihitung kalkulator.',
    providerLabel,
    generatedAt: Date.now(),
  };
}

async function runCachedCopilot(
  config: AiNewsConfig,
  cacheKey: string,
  prompt: string,
  forceRefresh = false,
): Promise<{ ok: true; result: AiCopilotResponse } | { ok: false; error: string }> {
  if (!config.enabled || !config.apiKey.trim()) {
    return {
      ok: false,
      error: 'AI Co-Pilot belum aktif — isi API Key ElectronHub di Settings → AI Co-Pilot.',
    };
  }
  const modelKey = config.model?.trim() || 'default';
  const fullKey = `electronhub:${modelKey}:${cacheKey}`;
  const cached = copilotCache.get(fullKey);
  if (!forceRefresh && cached && Date.now() - cached.generatedAt < CACHE_TTL_MS) {
    return { ok: true, result: cached };
  }

  const res = await callAiProviderText(config, prompt, 28_000, 1600);
  if (!res.ok) return res;

  const parsed = parseAiCopilotJson(res.text, res.providerLabel);
  copilotCache.set(fullKey, parsed);
  return { ok: true, result: parsed };
}

export interface AiSetupAuditInput {
  config: AiNewsConfig;
  symbol: string;
  baseAsset: string;
  mode: 'FUTURES' | 'SPOT' | 'ANALYSIS';
  direction: TradeDirection;
  timeframe: string;
  livePrice: number;
  score: number;
  htfTrend: string;
  btcHtfTrend: string;
  poiLabel: string;
  entryPrice: number;
  stopLoss?: number;
  slPercent?: number;
  tp1: number;
  rrTp1?: number;
  riskPercent?: number;
  leverage?: number;
  newsBadge: string;
  newsHeadline?: string;
  whaleSummary?: string | null;
  fundingPct?: number | null;
  warnings: string[];
  strengths: string[];
  forceRefresh?: boolean;
}

export async function runAiSetupAudit(
  input: AiSetupAuditInput,
): Promise<{ ok: true; result: AiCopilotResponse } | { ok: false; error: string }> {
  const { config, forceRefresh = false } = input;
  const cacheKey = `setup:${input.mode}:${input.symbol}:${input.direction}:${input.timeframe}:${Math.round(input.score)}:${input.newsBadge}`;

  const prompt = [
    `Kamu adalah AI Trading Risk Co-Pilot (Bahasa Indonesia gampang, singkat, objektif, Defense First).`,
    `JANGAN mengubah atau mengarang angka baru; evaluasi HANYA data terverifikasi berikut:`,
    `- Mode: ${input.mode} | Koin: ${input.baseAsset} (${input.symbol}) | Arah: ${input.direction} | TF: ${input.timeframe.toUpperCase()}`,
    `- Harga Live: ${input.livePrice} | Skor Engine: ${input.score}/100 | HTF: ${input.htfTrend} | BTC HTF: ${input.btcHtfTrend}`,
    `- POI/Entry: ${input.poiLabel} @ ${input.entryPrice} | TP1: ${input.tp1}${input.stopLoss ? ` | SL: ${input.stopLoss} (${input.slPercent ?? 0}%) | R:R TP1: 1:${(input.rrTp1 ?? 0).toFixed(2)}` : ''}`,
    input.riskPercent !== undefined
      ? `- Risk: ${input.riskPercent}% | Leverage: ${input.leverage ?? 1}x`
      : null,
    `- Kondisi News: ${input.newsBadge}${input.newsHeadline ? ` (${input.newsHeadline})` : ''}`,
    input.fundingPct !== undefined && input.fundingPct !== null
      ? `- Funding 8h: ${input.fundingPct.toFixed(4)}%`
      : null,
    input.whaleSummary ? `- Whale HL: ${input.whaleSummary}` : null,
    input.strengths.length > 0 ? `- Keunggulan: ${input.strengths.slice(0, 3).join('; ')}` : null,
    input.warnings.length > 0 ? `- Peringatan: ${input.warnings.slice(0, 3).join('; ')}` : null,
    ``,
    `Balas HANYA JSON valid tanpa markdown dengan format persis:`,
    `{"verdictBadge":"LAYAK LIMIT|TUNGGU PULLBACK|SKIP / TAHAN|SIAP DCA","verdictTone":"bull|bear|warn|neutral","headline":"1 kalimat tegas Bahasa Gampang","points":["1. Keunggulan utama setup ini","2. Risiko/blind-spot terbesar yang wajib diwaspadai","3. Evaluasi timing/R:R/news"],"actionPlan":"1 kalimat langkah konkret berikutnya"}`,
  ]
    .filter(Boolean)
    .join('\n');

  return runCachedCopilot(config, cacheKey, prompt, forceRefresh);
}

export interface AiScreenerCandidate {
  symbol: string;
  baseAsset: string;
  directionOrTier: string;
  score: number;
  detail: string;
}

export async function runAiScreenerRanking(input: {
  config: AiNewsConfig;
  scopeLabel: string;
  btcContext: string;
  candidates: AiScreenerCandidate[];
  forceRefresh?: boolean;
}): Promise<{ ok: true; result: AiCopilotResponse } | { ok: false; error: string }> {
  const topList = input.candidates.slice(0, 12);
  if (topList.length === 0) {
    return { ok: false, error: 'Belum ada kandidat koin yang bisa diranking oleh AI.' };
  }

  const cacheKey = `screen:${input.scopeLabel}:${topList.map((c) => `${c.baseAsset}${Math.round(c.score)}`).join(',')}`;
  const rowsText = topList
    .map(
      (c, i) =>
        `${i + 1}. ${c.baseAsset} (${c.symbol}) | ${c.directionOrTier} | Skor ${Math.round(c.score)} | ${c.detail}`,
    )
    .join('\n');

  const prompt = [
    `Kamu adalah AI Screener Co-Pilot (Bahasa Indonesia gampang, singkat, Defense First).`,
    `Bandingkan daftar kandidat koin hasil filter ${input.scopeLabel} berikut (Konteks BTC: ${input.btcContext}) dan pilih MAKSIMAL 3 koin terbaik yang paling bersih & realistis:`,
    rowsText,
    ``,
    `Balas HANYA JSON valid tanpa markdown dengan format persis:`,
    `{"verdictBadge":"TOP PICKS AI","verdictTone":"bull|warn|neutral","headline":"1 kalimat ringkasan peluang terbaik saat ini","picks":[{"symbol":"BTCUSDT","label":"BTC · LONG / Tier A+","reason":"1 kalimat singkat kenapa unggul dibanding kandidat lain"}],"points":["1. Pola dominan di hasil scan ini","2. Koin/risiko yang sebaiknya dihindari","3. Saran alokasi risiko saat eksekusi"],"actionPlan":"1 kalimat prioritas aksi sekarang"}`,
  ].join('\n');

  return runCachedCopilot(input.config, cacheKey, prompt, input.forceRefresh);
}

export interface AiPortfolioAuditInput {
  config: AiNewsConfig;
  totalPortfolioUsdt: number;
  usdtCash: number;
  cashPct: number;
  unrealizedPnlUsdt: number;
  realizedSpotPnlUsdt: number;
  holdingsSummary: string[];
  sectorSummary: string[];
  futuresStats: {
    closedCount: number;
    winCount: number;
    beCount: number;
    lossCount: number;
    netPnlUsdt: number;
    activeOpenRiskPct: number;
    activeCount: number;
  };
  forceRefresh?: boolean;
}

export async function runAiPortfolioAudit(
  input: AiPortfolioAuditInput,
): Promise<{ ok: true; result: AiCopilotResponse } | { ok: false; error: string }> {
  const { config, futuresStats, forceRefresh = false } = input;
  const cacheKey = `porto:${Math.round(input.totalPortfolioUsdt)}:${Math.round(input.cashPct)}:${input.holdingsSummary.length}:${futuresStats.closedCount}:${Math.round(futuresStats.netPnlUsdt)}`;

  const prompt = [
    `Kamu adalah AI Portfolio & Journal Risk Coach (Bahasa Indonesia gampang, tegas, Defense First).`,
    `Audit kondisi Portofolio Spot & Jurnal Futures terverifikasi berikut:`,
    `- Total Porto: $${input.totalPortfolioUsdt.toFixed(2)} | Kas USDT: $${input.usdtCash.toFixed(2)} (${input.cashPct.toFixed(1)}%)`,
    `- Spot Unrealized PnL: $${input.unrealizedPnlUsdt.toFixed(2)} | Spot Realized PnL: $${input.realizedSpotPnlUsdt.toFixed(2)}`,
    `- Top Aset Spot: ${input.holdingsSummary.length > 0 ? input.holdingsSummary.slice(0, 6).join('; ') : 'Belum ada aset Spot'}`,
    `- Sebaran Sektor: ${input.sectorSummary.length > 0 ? input.sectorSummary.slice(0, 5).join('; ') : '100% Kas USDT'}`,
    `- Jurnal Futures: ${futuresStats.closedCount} closed (${futuresStats.winCount} Win / ${futuresStats.beCount} BE / ${futuresStats.lossCount} SL), Net PnL $${futuresStats.netPnlUsdt.toFixed(2)}, Posisi Aktif ${futuresStats.activeCount} (Risiko Terbuka ${futuresStats.activeOpenRiskPct.toFixed(1)}%)`,
    ``,
    `Balas HANYA JSON valid tanpa markdown dengan format persis:`,
    `{"verdictBadge":"PORTO SEHAT|PERLU REBALANCE|WASPADA RISIKO|DEFENSIF KAS","verdictTone":"bull|warn|bear|neutral","headline":"1 kalimat rapor kesehatan portofolio & trading Anda","points":["1. Evaluasi alokasi aset, sektor, & cadangan kas USDT","2. Evaluasi performa & disiplin Jurnal Futures/Spot","3. Hal paling mendesak yang perlu diperbaiki minggu ini"],"actionPlan":"1 kalimat langkah perbaikan paling konkret sekarang"}`,
  ].join('\n');

  return runCachedCopilot(config, cacheKey, prompt, forceRefresh);
}
