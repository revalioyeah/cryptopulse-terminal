import { useEffect, useMemo, useState } from 'react';
import { Activity, Compass, Crosshair, Layers, ShieldCheck, Zap } from 'lucide-react';
import type {
  Candle,
  DerivativesSnapshot,
  LiquidationCluster,
  MtfTrendItem,
  SetupDraftPayload,
  TechnicalSummary,
  Timeframe,
} from '../../types';
import {
  calculateADX,
  calculateCandleVolumeRatio,
  calculateRSI,
  detectMarketStructure,
  detectPoiZones,
  detectRsiDivergence,
} from '../../services/indicators';
import { buildSmartFuturesLevels } from '../../services/setupAdvisor';
import { evaluateSpotEntryRegime } from '../../services/spotScoring';
import { formatCompactUsd, formatCountdown, formatPercent, formatPrice } from '../../utils/format';

export function TechnicalSummaryCard({
  summary,
  candles,
  mtfItems,
  baseAsset,
  symbol,
  timeframe = '4h',
  hasFutures = true,
  btcHtfTrend,
  candles1d,
  candles4h,
  btc1dCandles,
  derivatives,
  onOpenFuturesSetup,
  onOpenSpotSetup,
}: {
  summary: TechnicalSummary;
  candles?: Candle[];
  mtfItems?: MtfTrendItem[];
  baseAsset?: string;
  symbol?: string;
  timeframe?: Timeframe;
  hasFutures?: boolean;
  btcHtfTrend?: 'Bullish' | 'Bearish' | 'Sideways';
  candles1d?: Candle[];
  candles4h?: Candle[];
  btc1dCandles?: Candle[];
  derivatives?: DerivativesSnapshot;
  onOpenFuturesSetup?: (draft: Omit<SetupDraftPayload, 'symbol' | 'mode'>) => void;
  onOpenSpotSetup?: (draft: Omit<SetupDraftPayload, 'symbol' | 'mode'>) => void;
}) {
  const biasStyles = {
    'Strong Buy': 'bg-[#00C087]/20 text-[#00C087] border-[#00C087]/40',
    Buy: 'bg-[#00C087]/12 text-[#00C087] border-[#00C087]/30',
    Neutral: 'bg-[#F0B90B]/15 text-[#F0B90B] border-[#F0B90B]/30',
    Sell: 'bg-[#F6465D]/12 text-[#F6465D] border-[#F6465D]/30',
    'Strong Sell': 'bg-[#F6465D]/20 text-[#F6465D] border-[#F6465D]/40',
  }[summary.bias];

  const gaugePct = Math.round(((summary.score + 100) / 200) * 100);

  const deepInsight = useMemo(() => {
    if (!candles || candles.length < 32) return null;
    const closed = candles.slice(0, -1);
    const livePrice = candles[candles.length - 1]?.close ?? 0;
    if (closed.length < 30 || livePrice <= 0) return null;

    const structure = detectMarketStructure(closed);
    const adxRes = calculateADX(closed, 14);
    const volRatio = calculateCandleVolumeRatio(closed, 20);
    const rsiSeries = calculateRSI(closed, 14);
    const divergence = detectRsiDivergence(closed, rsiSeries);
    const poi = detectPoiZones(closed, livePrice);
    const atrPct = (summary.atr14 / livePrice) * 100;
    const distFromEma20Atr =
      summary.atr14 > 0 ? Math.abs(livePrice - summary.ema20) / summary.atr14 : 0;

    const bullMtf = (mtfItems ?? []).filter((m) => m.trend === 'Bullish').length;
    const bearMtf = (mtfItems ?? []).filter((m) => m.trend === 'Bearish').length;

    const structureLabel =
      structure.structure === 'UPTREND_HH_HL'
        ? structure.bosBullish
          ? 'Uptrend HH/HL + BOS ↑'
          : 'Uptrend HH/HL'
        : structure.structure === 'DOWNTREND_LH_LL'
          ? structure.bosBearish
            ? 'Downtrend LH/LL + BOS ↓'
            : 'Downtrend LH/LL'
          : structure.structure === 'SQUEEZE'
            ? 'Squeeze (Siap Breakout)'
            : 'Sideways / Range';

    const structureTone =
      structure.structure === 'UPTREND_HH_HL'
        ? 'text-[#00C087] bg-[#00C087]/10 border-[#00C087]/30'
        : structure.structure === 'DOWNTREND_LH_LL'
          ? 'text-[#F6465D] bg-[#F6465D]/10 border-[#F6465D]/30'
          : 'text-[#F0B90B] bg-[#F0B90B]/10 border-[#F0B90B]/30';

    const adxLabel =
      adxRes.adx >= 25
        ? `Tren Kuat (${adxRes.adx})`
        : adxRes.adx >= 18
          ? `Tren Sedang (${adxRes.adx})`
          : `Sideways (${adxRes.adx})`;

    const adxTone =
      adxRes.adx >= 25
        ? 'text-[#00C087]'
        : adxRes.adx >= 18
          ? 'text-[#F0B90B]'
          : 'text-[#848E9C]';

    const volTone =
      volRatio >= 1.4 ? 'text-[#00C087]' : volRatio >= 0.8 ? 'text-[#EAECEF]' : 'text-[#848E9C]';

    // Determine primary Futures direction & anti-drawdown risk flags
    const leanDirection: 'LONG' | 'SHORT' = summary.score >= 0 ? 'LONG' : 'SHORT';
    const isChop = adxRes.adx < 18 && !structure.bosBullish && !structure.bosBearish;
    const isOverextended = distFromEma20Atr >= 1.85 || summary.rsi14 > 72 || summary.rsi14 < 28;
    const btcMacro = btcHtfTrend ?? 'Sideways';
    const counterBtc =
      symbol !== 'BTCUSDT' &&
      ((leanDirection === 'LONG' && btcMacro === 'Bearish') ||
        (leanDirection === 'SHORT' && btcMacro === 'Bullish'));
    const fundingPct = derivatives ? derivatives.fundingRate8h : 0;
    const fundingCrowded =
      (leanDirection === 'LONG' && fundingPct >= 0.04) ||
      (leanDirection === 'SHORT' && fundingPct <= -0.03);

    const riskFlags: string[] = [];
    if (isChop) riskFlags.push(`ADX ${adxRes.adx} (<18) — market choppy, rawan kena SL bolak-balik`);
    if (counterBtc) riskFlags.push(`Melawan tren HTF BTC (${btcMacro}) — rawan terseret balik`);
    if (isOverextended)
      riskFlags.push(`Harga jauh dari EMA20 (${distFromEma20Atr.toFixed(1)}× ATR) — jangan kejar Market`);
    if (fundingCrowded)
      riskFlags.push(`Funding ${fundingPct.toFixed(3)}% ekstrem — waspada squeeze`);

    const smartFutures = buildSmartFuturesLevels(
      closed,
      livePrice,
      leanDirection,
      1.85,
      'POI_LIMIT',
      undefined,
      symbol,
    );
    const futuresSlPct =
      smartFutures.avgEntry > 0
        ? Number(((Math.abs(smartFutures.avgEntry - smartFutures.stopLoss) / smartFutures.avgEntry) * 100).toFixed(2))
        : 0;

    // Decision Gate for Futures
    let futuresGate: 'LAYAK_LIMIT' | 'TUNGGU_PULLBACK' | 'SKIP' = 'TUNGGU_PULLBACK';
    let futuresGateLabel = 'TUNGGU LIMIT POI';
    if (isChop || counterBtc) {
      futuresGate = 'SKIP';
      futuresGateLabel = isChop ? 'SKIP · MARKET SIDEWAYS' : 'SKIP · LAWAN TREN BTC';
    } else if (
      Math.abs(summary.score) >= 22 &&
      ((leanDirection === 'LONG' && (bullMtf >= 3 || structure.structure === 'UPTREND_HH_HL')) ||
        (leanDirection === 'SHORT' && (bearMtf >= 3 || structure.structure === 'DOWNTREND_LH_LL'))) &&
      !isOverextended &&
      !fundingCrowded
    ) {
      futuresGate = 'LAYAK_LIMIT';
      futuresGateLabel = `LAYAK ${leanDirection} (LIMIT POI)`;
    }

    // Spot Regime Strategy (uses real 1D + 4H + BTC 1D candles when available, else falls back to active candles)
    const spotRegime = evaluateSpotEntryRegime(
      livePrice,
      candles1d && candles1d.length > 35 ? candles1d : candles,
      candles4h && candles4h.length > 35 ? candles4h : candles,
      btc1dCandles ?? [],
    );

    const assetLabel = baseAsset ?? 'koin ini';
    let verdictTone: 'bull' | 'bear' | 'warn' = 'warn';
    let verdictTitle = 'Tunggu Konfirmasi — Jangan Kejar Harga';
    let verdictBody = `Struktur ${assetLabel} masih sideways/transisi (ADX ${adxRes.adx}). Hindari FOMO breakout; tunggu harga menyentuh Support ${formatPrice(summary.supports[0] ?? livePrice)} atau Resistance ${formatPrice(summary.resistances[0] ?? livePrice)}.`;

    if (isChop) {
      verdictTone = 'warn';
      verdictTitle = 'SKIP Futures · Market Sideways (Rawan SL)';
      verdictBody = `ADX ${adxRes.adx} (<18) menandakan tren belum kuat. Jangan paksakan entry Futures; tunggu breakout tegas atau antre Spot di Demand ${formatPrice(poi.bestLongPoi.entryPrice)}.`;
    } else if (counterBtc) {
      verdictTone = 'warn';
      verdictTitle = `Hati-hati: Melawan Tren BTC (${btcMacro})`;
      verdictBody = `Arah ${leanDirection} ${assetLabel} berlawanan dengan tren besar BTC (${btcMacro}). Untuk melindungi PnL, skip Futures atau pangkas risk 0.5% dan tunggu searah BTC.`;
    } else if (summary.score >= 22 && (bullMtf >= 3 || structure.structure === 'UPTREND_HH_HL')) {
      verdictTone = 'bull';
      verdictTitle =
        divergence === 'BEARISH' || isOverextended
          ? 'Bias Bullish — Wajib Tunggu Pullback (Jangan FOMO)'
          : 'Arahan: Fokus LONG Limit POI / Cicil Spot';
      verdictBody = `Struktur naik searah momentum (ADX ${adxRes.adx}). Pasang antrean Limit di ${smartFutures.poiLabel} (${formatPrice(smartFutures.entry1)}), SL Anti-Wick ${formatPrice(smartFutures.stopLoss)} (${futuresSlPct}%), ambil 40% di TP1 lalu geser SL ke BEP.`;
    } else if (summary.score <= -22 && (bearMtf >= 3 || structure.structure === 'DOWNTREND_LH_LL')) {
      verdictTone = 'bear';
      verdictTitle =
        divergence === 'BULLISH' || isOverextended
          ? 'Bias Bearish — Tunggu Pantulan ke Supply POI'
          : 'Arahan: Fokus SHORT saat Retest Supply POI';
      verdictBody = `Tekanan jual dominan (ADX ${adxRes.adx}). Antre Limit SHORT di ${smartFutures.poiLabel} (${formatPrice(smartFutures.entry1)}), SL Anti-Wick ${formatPrice(smartFutures.stopLoss)} (${futuresSlPct}%), tunda beli Spot sampai tren 4H berbalik.`;
    }

    return {
      structureLabel,
      structureTone,
      adxLabel,
      adxTone,
      atrPct,
      volRatio,
      volTone,
      divergence,
      verdictTone,
      verdictTitle,
      verdictBody,
      leanDirection,
      riskFlags,
      smartFutures,
      futuresSlPct,
      futuresGate,
      futuresGateLabel,
      spotRegime,
    };
  }, [
    candles,
    candles1d,
    candles4h,
    btc1dCandles,
    btcHtfTrend,
    derivatives,
    mtfItems,
    summary.atr14,
    summary.ema20,
    summary.rsi14,
    summary.score,
    summary.supports,
    summary.resistances,
    baseAsset,
    symbol,
  ]);

  return (
    <div className="cp-card p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4 text-[#F0B90B]" />
          <h2 className="text-sm font-semibold text-[#EAECEF]">Analisa &amp; Keputusan Trade</h2>
        </div>
        <span className={`rounded-lg border px-2.5 py-1 text-xs font-bold ${biasStyles}`}>
          {summary.bias}
        </span>
      </div>

      {/* Bias Spectrum Bar */}
      <div className="mt-3">
        <div className="mb-1 flex justify-between text-[11px] text-[#848E9C]">
          <span>Strong Sell</span>
          <span className="font-mono tabular-nums font-semibold text-[#EAECEF]">
            Skor: {summary.score >= 0 ? `+${summary.score}` : summary.score}
          </span>
          <span>Strong Buy</span>
        </div>
        <div className="relative h-2 w-full rounded-full bg-gradient-to-r from-[#F6465D] via-[#F0B90B] to-[#00C087]">
          <div
            className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[#0B0E11] bg-[#EAECEF] shadow"
            style={{ left: `${gaugePct}%` }}
          />
        </div>
      </div>

      {/* Kualitas Tren, Filter Anti-SL & Rencana Eksekusi Spot + Futures */}
      {deepInsight && (
        <div className="mt-4 space-y-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={`rounded-md border px-2 py-0.5 text-[10px] font-bold ${deepInsight.structureTone}`}>
              {deepInsight.structureLabel}
            </span>
            {btcHtfTrend && symbol !== 'BTCUSDT' && (
              <span
                className={`rounded-md border px-2 py-0.5 text-[10px] font-bold ${
                  btcHtfTrend === 'Bullish'
                    ? 'border-[#00C087]/30 bg-[#00C087]/10 text-[#00C087]'
                    : btcHtfTrend === 'Bearish'
                      ? 'border-[#F6465D]/30 bg-[#F6465D]/10 text-[#F6465D]'
                      : 'border-white/10 bg-white/5 text-[#8B949E]'
                }`}
              >
                BTC HTF: {btcHtfTrend}
              </span>
            )}
            {deepInsight.divergence !== 'NONE' && (
              <span
                className={`rounded-md border px-2 py-0.5 text-[10px] font-bold ${
                  deepInsight.divergence === 'BULLISH'
                    ? 'border-[#00C087]/35 bg-[#00C087]/15 text-[#00C087]'
                    : 'border-[#F6465D]/35 bg-[#F6465D]/15 text-[#F6465D]'
                }`}
              >
                {deepInsight.divergence === 'BULLISH' ? 'RSI Bullish Div ↑' : 'RSI Bearish Div ↓'}
              </span>
            )}
          </div>

          <div className="grid grid-cols-3 gap-1.5 text-center">
            <div className="rounded-lg border border-[#2B3139] bg-[#0B0E11] px-2 py-1.5">
              <span className="block text-[10px] text-[#848E9C]">ADX 14</span>
              <span className={`font-mono tabular-nums text-[11px] font-bold ${deepInsight.adxTone}`}>
                {deepInsight.adxLabel}
              </span>
            </div>
            <div className="rounded-lg border border-[#2B3139] bg-[#0B0E11] px-2 py-1.5">
              <span className="block text-[10px] text-[#848E9C]">Volatilitas ATR</span>
              <span className="font-mono tabular-nums text-[11px] font-bold text-[#EAECEF]">
                {deepInsight.atrPct.toFixed(2)}%
              </span>
            </div>
            <div className="rounded-lg border border-[#2B3139] bg-[#0B0E11] px-2 py-1.5">
              <span className="block text-[10px] text-[#848E9C]">Vol Ratio</span>
              <span className={`font-mono tabular-nums text-[11px] font-bold ${deepInsight.volTone}`}>
                {deepInsight.volRatio.toFixed(2)}x
              </span>
            </div>
          </div>

          {/* Main Verdict Box */}
          <div
            className={`rounded-xl border p-2.5 text-xs ${
              deepInsight.verdictTone === 'bull'
                ? 'border-[#00C087]/35 bg-[#00C087]/8'
                : deepInsight.verdictTone === 'bear'
                  ? 'border-[#F6465D]/35 bg-[#F6465D]/8'
                  : 'border-[#F0B90B]/35 bg-[#F0B90B]/8'
            }`}
          >
            <div className="flex items-center gap-1.5 font-bold text-[#EAECEF]">
              <Compass
                className={`h-3.5 w-3.5 shrink-0 ${
                  deepInsight.verdictTone === 'bull'
                    ? 'text-[#00C087]'
                    : deepInsight.verdictTone === 'bear'
                      ? 'text-[#F6465D]'
                      : 'text-[#F0B90B]'
                }`}
              />
              <span>{deepInsight.verdictTitle}</span>
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-[#B7BDC6]">
              {deepInsight.verdictBody}
            </p>
            {deepInsight.riskFlags.length > 0 && (
              <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-[10px] text-[#F0B90B]">
                {deepInsight.riskFlags.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
            )}
          </div>

          {/* Dual Actionable Strategy Cards: Futures Limit POI & Spot Regime DCA */}
          <div className="space-y-2">
            {hasFutures && (
              <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-2.5">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span className="text-[10px] font-bold uppercase tracking-wide text-[#848E9C]">
                    Strategi Futures ({timeframe.toUpperCase()} · Anti-Wick)
                  </span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[9px] font-bold ${
                      deepInsight.futuresGate === 'LAYAK_LIMIT'
                        ? deepInsight.leanDirection === 'LONG'
                          ? 'bg-[#00C087]/18 text-[#00C087]'
                          : 'bg-[#F6465D]/18 text-[#F6465D]'
                        : deepInsight.futuresGate === 'SKIP'
                          ? 'bg-[#F6465D]/15 text-[#F6465D]'
                          : 'bg-[#F0B90B]/15 text-[#F0B90B]'
                    }`}
                  >
                    {deepInsight.futuresGateLabel}
                  </span>
                </div>
                <div className="font-mono tabular-nums mt-1.5 grid grid-cols-3 gap-1.5 text-[10px]">
                  <div className="rounded bg-[#161A1E] px-2 py-1">
                    <span className="block text-[#848E9C]">Limit POI</span>
                    <strong className="text-[#EAECEF]">{formatPrice(deepInsight.smartFutures.entry1)}</strong>
                  </div>
                  <div className="rounded bg-[#161A1E] px-2 py-1">
                    <span className="block text-[#848E9C]">SL ({deepInsight.futuresSlPct}%)</span>
                    <strong className="text-[#F6465D]">{formatPrice(deepInsight.smartFutures.stopLoss)}</strong>
                  </div>
                  <div className="rounded bg-[#161A1E] px-2 py-1">
                    <span className="block text-[#848E9C]">TP1 (40%+BE)</span>
                    <strong className="text-[#00C087]">{formatPrice(deepInsight.smartFutures.tp1)}</strong>
                  </div>
                </div>
                {onOpenFuturesSetup && (
                  <button
                    type="button"
                    onClick={() =>
                      onOpenFuturesSetup({
                        direction: deepInsight.leanDirection,
                        timeframe: timeframe === '5m' || timeframe === '15m' ? '1h' : timeframe,
                        entryMode: 'LAYERING',
                        entryPrice: deepInsight.smartFutures.entry1,
                        entry2: deepInsight.smartFutures.entry2,
                        entry3: deepInsight.smartFutures.entry3,
                        stopLoss: deepInsight.smartFutures.stopLoss,
                        tp1: deepInsight.smartFutures.tp1,
                        tp2: deepInsight.smartFutures.tp2,
                        tp3: deepInsight.smartFutures.tp3,
                        poiLabel: deepInsight.smartFutures.poiLabel,
                        notes: `Analisa ${timeframe.toUpperCase()} (${deepInsight.futuresGateLabel}) · ${deepInsight.smartFutures.poiLabel} · SL ${deepInsight.smartFutures.slBasisLabel}`,
                      })
                    }
                    className="mt-2 inline-flex min-h-[34px] w-full items-center justify-center gap-1.5 rounded-lg bg-[#F0B90B] px-3 text-[11px] font-bold text-[#0B0E11] transition hover:bg-[#F0B90B]/90"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    <span>Kirim Rencana {deepInsight.leanDirection} ke Setup Futures</span>
                  </button>
                )}
              </div>
            )}

            <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-2.5">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="text-[10px] font-bold uppercase tracking-wide text-[#848E9C]">
                  Strategi Spot (3-Layer DCA)
                </span>
                <span
                  className={`rounded px-1.5 py-0.5 text-[9px] font-bold ${
                    deepInsight.spotRegime.regime === 'AKUMULASI_IDEAL'
                      ? 'bg-[#00C087]/18 text-[#00C087]'
                      : deepInsight.spotRegime.regime === 'MODE_BERTAHAN'
                        ? 'bg-[#F6465D]/18 text-[#F6465D]'
                        : 'bg-[#F0B90B]/15 text-[#F0B90B]'
                  }`}
                >
                  {deepInsight.spotRegime.badgeLabel}
                </span>
              </div>
              <p className="mt-1 text-[10px] leading-relaxed text-[#8B949E]">
                {deepInsight.spotRegime.headline}
              </p>
              {onOpenSpotSetup && (
                <button
                  type="button"
                  onClick={() =>
                    onOpenSpotSetup({
                      notes: `Analisa Spot (${deepInsight.spotRegime.badgeLabel}) · 1D ${deepInsight.spotRegime.trend1d} / 4H ${deepInsight.spotRegime.trend4h} · Demand ${deepInsight.spotRegime.demandPoiLabel}`,
                    })
                  }
                  className="mt-2 inline-flex min-h-[34px] w-full items-center justify-center gap-1.5 rounded-lg border border-[#38BDF8]/45 bg-[#38BDF8]/12 px-3 text-[11px] font-semibold text-[#38BDF8] transition hover:bg-[#38BDF8] hover:text-[#0B0E11]"
                >
                  <Layers className="h-3.5 w-3.5" />
                  <span>Kirim ke Setup Spot DCA ({deepInsight.spotRegime.recommendedProfile === 'BALANCED' ? '30/35/35' : '20/30/50'})</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Patterns */}
      <div className="mt-4">
        <span className="text-[11px] font-medium uppercase tracking-wider text-[#848E9C]">
          Pola &amp; Struktur Terdeteksi
        </span>
        <ul className="mt-1.5 space-y-1.5">
          {summary.patterns.map((pat) => (
            <li
              key={pat}
              className="rounded-lg border border-[#2B3139] bg-[#0B0E11] px-2.5 py-2 text-xs text-[#EAECEF]"
            >
              {pat}
            </li>
          ))}
        </ul>
      </div>

      {/* Key S/R Levels */}
      <div className="mt-4 grid grid-cols-2 gap-2.5">
        <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-2.5">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-[#00C087]">
            Key Supports
          </span>
          <div className="mt-1.5 space-y-1">
            {summary.supports.slice(0, 3).map((s, idx) => (
              <div key={`sup-${idx}`} className="flex justify-between text-xs">
                <span className="text-[#848E9C]">S{idx + 1}</span>
                <span className="font-mono tabular-nums font-semibold text-[#00C087]">
                  {formatPrice(s)}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-2.5">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-[#F6465D]">
            Key Resistances
          </span>
          <div className="mt-1.5 space-y-1">
            {summary.resistances.slice(0, 3).map((r, idx) => (
              <div key={`res-${idx}`} className="flex justify-between text-xs">
                <span className="text-[#848E9C]">R{idx + 1}</span>
                <span className="font-mono tabular-nums font-semibold text-[#F6465D]">
                  {formatPrice(r)}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function DerivativesSnapshotCard({ data }: { data: DerivativesSnapshot }) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const fundingPos = data.fundingRate8h >= 0;
  const oiPos = data.openInterestChange24h >= 0;

  return (
    <div className="cp-card p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Zap className="h-4 w-4 text-[#F0B90B]" />
          <h2 className="text-sm font-semibold text-[#EAECEF]">Derivatives Snapshot</h2>
        </div>
        <span
          className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-semibold ${
            data.isMock
              ? 'bg-[#1E2329] text-[#848E9C]'
              : 'bg-[#00C087]/15 text-[#00C087]'
          }`}
        >
          {!data.isMock && <span className="h-1.5 w-1.5 rounded-full bg-[#00C087]" />}
          {data.isMock ? data.source : `LIVE · ${data.source}`}
        </span>
      </div>

      {data.isMock ? (
        <div className="mt-3 rounded-xl border border-dashed border-[#2B3139] bg-[#0B0E11] p-4 text-center text-xs text-[#848E9C]">
          Kontrak perpetual USDT untuk aset ini tidak tersedia di Gate.io / Bitget / Hyperliquid.
          Data derivatif tidak disimulasikan.
        </div>
      ) : (
        <>
          <div className="mt-3 grid grid-cols-2 gap-2.5">
            <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-3">
              <span className="text-[11px] text-[#848E9C]">Funding Rate (8h)</span>
              <p
                className={`font-mono tabular-nums mt-1 text-lg font-bold ${
                  fundingPos ? 'text-[#00C087]' : 'text-[#F6465D]'
                }`}
              >
                {fundingPos ? '+' : ''}
                {data.fundingRate8h.toFixed(4)}%
              </p>
              <p className="font-mono tabular-nums mt-0.5 text-[10px] text-[#5E6673]">
                Next: {formatCountdown(data.nextFundingTime, nowMs)}
              </p>
            </div>

            <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-3">
              <span className="text-[11px] text-[#848E9C]">Open Interest</span>
              <p className="font-mono tabular-nums mt-1 text-lg font-bold text-[#EAECEF]">
                {formatCompactUsd(data.openInterestUsd)}
              </p>
              {data.oiChangeAvailable ? (
                <p
                  className={`font-mono tabular-nums mt-0.5 text-[11px] font-semibold ${
                    oiPos ? 'text-[#00C087]' : 'text-[#F6465D]'
                  }`}
                >
                  {formatPercent(data.openInterestChange24h)} (24h)
                </p>
              ) : (
                <p className="mt-0.5 text-[10px] text-[#5E6673]">OI Live Aktif</p>
              )}
            </div>
          </div>

          {/* Long / Short Ratio Bar */}
          <div className="mt-3.5 rounded-xl border border-[#2B3139] bg-[#0B0E11] p-3">
            {data.longShortAvailable ? (
              <>
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <span className="font-mono tabular-nums font-semibold text-[#00C087]">
                    Long {data.longRatioPercent.toFixed(1)}%
                  </span>
                  <span className="text-[11px] text-[#848E9C]">Long / Short Account Ratio</span>
                  <span className="font-mono tabular-nums font-semibold text-[#F6465D]">
                    Short {data.shortRatioPercent.toFixed(1)}%
                  </span>
                </div>
                <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-[#1E2329]">
                  <div
                    className="h-full bg-[#00C087]"
                    style={{ width: `${data.longRatioPercent}%` }}
                  />
                  <div
                    className="h-full bg-[#F6465D]"
                    style={{ width: `${data.shortRatioPercent}%` }}
                  />
                </div>
              </>
            ) : (
              <p className="text-center text-[11px] text-[#848E9C]">
                Long/Short Account Ratio tidak dipublikasikan bursa ini untuk pair {data.symbol}.
              </p>
            )}
          </div>

          {/* 3-Exchange Funding Comparison (Gate.io vs Bitget vs Hyperliquid) */}
          {data.multiExchangeFunding && data.multiExchangeFunding.length >= 2 && (
            <div className="mt-3 rounded-xl border border-[#2B3139] bg-[#0B0E11] p-2.5">
              <span className="mb-1.5 block text-[10px] font-semibold uppercase tracking-wide text-[#848E9C]">
                Perbandingan Funding 8h Lintas Bursa
              </span>
              <div className="grid grid-cols-3 gap-1.5">
                {data.multiExchangeFunding.map((ex) => (
                  <div
                    key={ex.exchange}
                    className="rounded-lg border border-[#1E2329] bg-[#161A1E] px-2 py-1.5 text-center"
                  >
                    <span className="block text-[10px] text-[#848E9C]">{ex.exchange}</span>
                    <span
                      className={`font-mono tabular-nums text-[11px] font-bold ${
                        ex.fundingRate8h >= 0 ? 'text-[#00C087]' : 'text-[#F6465D]'
                      }`}
                    >
                      {ex.fundingRate8h >= 0 ? '+' : ''}
                      {ex.fundingRate8h.toFixed(4)}%
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function MtfTrendMatrixCard({ items }: { items: MtfTrendItem[] }) {
  const bullCount = items.filter((i) => i.trend === 'Bullish').length;
  const bearCount = items.filter((i) => i.trend === 'Bearish').length;

  const confluence =
    bullCount >= 3
      ? { label: `Konfluensi Bullish (${bullCount}/4 TF)`, style: 'bg-[#00C087]/15 text-[#00C087]' }
      : bearCount >= 3
        ? { label: `Konfluensi Bearish (${bearCount}/4 TF)`, style: 'bg-[#F6465D]/15 text-[#F6465D]' }
        : { label: 'Konfluensi Campuran / Transisi', style: 'bg-[#F0B90B]/15 text-[#F0B90B]' };

  return (
    <div className="cp-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Layers className="h-4 w-4 text-[#F0B90B]" />
          <h2 className="text-sm font-semibold text-[#EAECEF]">Multi-Timeframe (MTF) Trend Matrix</h2>
        </div>
        <span className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold ${confluence.style}`}>
          {confluence.label}
        </span>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {items.map((item) => {
          const trendColor =
            item.trend === 'Bullish'
              ? 'text-[#00C087] bg-[#00C087]/15'
              : item.trend === 'Bearish'
                ? 'text-[#F6465D] bg-[#F6465D]/15'
                : 'text-[#F0B90B] bg-[#F0B90B]/15';

          return (
            <div
              key={item.timeframe}
              className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-3"
            >
              <div className="flex items-center justify-between">
                <span className="font-mono tabular-nums text-xs font-bold uppercase text-[#EAECEF]">
                  {item.timeframe}
                </span>
                <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${trendColor}`}>
                  {item.trend}
                </span>
              </div>
              <p className="font-mono tabular-nums mt-2 text-xs text-[#EAECEF]">
                RSI: <strong>{item.rsi.toFixed(1)}</strong>
              </p>
              <p className="mt-1 truncate text-[11px] text-[#848E9C]">{item.emaAlignment}</p>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function LiquidationClustersCard({ clusters }: { clusters: LiquidationCluster[] }) {
  return (
    <div className="cp-card p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Crosshair className="h-4 w-4 text-[#F0B90B]" />
          <h2 className="text-sm font-semibold text-[#EAECEF]">
            Liquidation Clusters (Stop-Hunt Zones)
          </h2>
        </div>
        <span className="text-[11px] text-[#848E9C]">Estimasi 25x &amp; 50x</span>
      </div>

      <div className="mt-3 space-y-2">
        {clusters.map((c) => {
          const isShortLiq = c.side === 'SHORT_LIQ';
          return (
            <div
              key={`${c.side}-${c.leverage}`}
              className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-2.5"
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded px-1.5 py-0.5 font-mono tabular-nums text-[10px] font-bold ${
                      isShortLiq
                        ? 'bg-[#F6465D]/15 text-[#F6465D]'
                        : 'bg-[#00C087]/15 text-[#00C087]'
                    }`}
                  >
                    {isShortLiq ? `SHORT LIQ ${c.leverage}` : `LONG LIQ ${c.leverage}`}
                  </span>
                  <span className="font-mono tabular-nums font-semibold text-[#EAECEF]">
                    {formatPrice(c.price)}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`font-mono tabular-nums text-[11px] ${
                      isShortLiq ? 'text-[#F6465D]' : 'text-[#00C087]'
                    }`}
                  >
                    {formatPercent(c.distancePercent)}
                  </span>
                  <span className="font-mono tabular-nums font-semibold text-[#F0B90B]">
                    {formatCompactUsd(c.estimatedVolumeUsd)}
                  </span>
                </div>
              </div>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#1E2329]">
                <div
                  className={`h-full rounded-full ${isShortLiq ? 'bg-[#F6465D]' : 'bg-[#00C087]'}`}
                  style={{ width: `${c.intensity}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
