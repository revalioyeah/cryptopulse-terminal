import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  Award,
  Layers,
  PieChart,
  Rocket,
  Save,
  Send,
  ShieldCheck,
  Sparkles,
  Wallet,
} from 'lucide-react';
import type { Coin, DcaLayer, SpotSetup } from '../../types';
import { useBinanceKlinesQuery, useTop100TokenomicsQuery } from '../../hooks/useMarketQueries';
import { runAiSetupAudit } from '../../services/adapters/aiCopilotAdapter';
import { fetchLiveCryptoNews } from '../../services/adapters/newsAdapter';
import { sendTelegramHtmlMessage } from '../../services/adapters/telegramAdapter';
import { detectSupportResistance } from '../../services/indicators';
import { evaluateCoinNewsCondition } from '../../services/newsIntelligence';
import {
  SPOT_DCA_PROFILES,
  type SpotDcaProfileId,
  computeSpotPortfolioAllocation,
  computeSpotTargetsAndMoonbag,
  evaluateSpotEntryRegime,
  evaluateSpotQuality,
  generateSpotDcaPlan,
} from '../../services/spotScoring';
import { useAppStore } from '../../store/useAppStore';
import { usePortfolioStore } from '../../store/usePortfolioStore';
import { useSettingsStore } from '../../store/useSettingsStore';
import { useTradingStore } from '../../store/useTradingStore';
import { formatPercent, formatPrice, formatQty, formatUsd, generateId } from '../../utils/format';
import { formatSpotSetupTelegram } from '../../utils/telegramFormatters';
import { AiCopilotCard } from '../shared/AiCopilotCard';
import { NewsConditionCard } from '../shared/NewsConditionCard';
import { ConfirmModal } from '../ui/ConfirmModal';

export function SpotModePanel({ coin }: { coin: Coin }) {
  const coins = useAppStore((s) => s.coins);
  const coinsMap = useAppStore((s) => s.coinsMap);
  const pendingSetupDraft = useAppStore((s) => s.pendingSetupDraft);
  const clearPendingSetupDraft = useAppStore((s) => s.clearPendingSetupDraft);
  const pushToast = useAppStore((s) => s.pushToast);
  const openSettingsModal = useAppStore((s) => s.openSettingsModal);

  const addSpotSetup = useTradingStore((s) => s.addSpotSetup);
  const defaultSpotBudget = useTradingStore((s) => s.scannerConfig.defaultSpotBudget);
  const updateScannerConfig = useTradingStore((s) => s.updateScannerConfig);
  const usdtCash = usePortfolioStore((s) => s.usdtBalance);
  const holdings = usePortfolioStore((s) => s.holdings);
  const telegramConfig = useSettingsStore((s) => s.telegramConfig);
  const aiNewsConfig = useSettingsStore((s) => s.aiNewsConfig);

  const btcCoin = coinsMap.BTCUSDT;
  const klines1dQuery = useBinanceKlinesQuery(coin.symbol, '1d', 200, coin.price);
  const klines4hQuery = useBinanceKlinesQuery(coin.symbol, '4h', 120, coin.price);
  const btc1dQuery = useBinanceKlinesQuery('BTCUSDT', '1d', 120, btcCoin?.price);
  const tokenomicsQuery = useTop100TokenomicsQuery(coins);
  const newsQuery = useQuery({
    queryKey: ['crypto-news-live'],
    queryFn: () => fetchLiveCryptoNews(false),
    staleTime: 240_000,
    refetchInterval: 300_000,
  });

  const newsCondition = useMemo(
    () =>
      evaluateCoinNewsCondition({
        coin,
        newsItems: newsQuery.data ?? [],
      }),
    [coin, newsQuery.data],
  );

  const candles1d = useMemo(() => klines1dQuery.data?.candles ?? [], [klines1dQuery.data?.candles]);
  const candles4h = useMemo(() => klines4hQuery.data?.candles ?? [], [klines4hQuery.data?.candles]);
  const btcCandles1d = useMemo(() => btc1dQuery.data?.candles ?? [], [btc1dQuery.data?.candles]);

  const { coinTokenomics, btcBench7d, btcBench30d } = useMemo(() => {
    const recs = tokenomicsQuery.data?.records ?? [];
    const found = recs.find((r) => r.symbol === coin.symbol);
    const btc = recs.find((r) => r.symbol === 'BTCUSDT');
    return {
      coinTokenomics: found,
      btcBench7d: btc?.change7dPercent,
      btcBench30d: btc?.change30dPercent,
    };
  }, [tokenomicsQuery.data, coin.symbol]);

  const quality = useMemo(
    () =>
      evaluateSpotQuality(coin, candles1d, {
        tokenomics: coinTokenomics,
        btcBench7d,
        btcBench30d,
        h4Candles: candles4h,
      }),
    [coin, candles1d, candles4h, coinTokenomics, btcBench7d, btcBench30d],
  );

  const spotRegime = useMemo(
    () => evaluateSpotEntryRegime(coin.price, candles1d, candles4h, btcCandles1d),
    [coin.price, candles1d, candles4h, btcCandles1d],
  );

  const allocRec = useMemo(
    () =>
      computeSpotPortfolioAllocation({
        coin,
        qualityScore: quality.totalScore,
        tier: quality.tier,
        mcapFdvRatio:
          coinTokenomics && !coinTokenomics.isFallback
            ? coinTokenomics.mcapToFdvRatio
            : undefined,
        holdings,
        usdtBalance: usdtCash,
        coinsMap,
      }),
    [coin, quality.totalScore, quality.tier, coinTokenomics, holdings, usdtCash, coinsMap],
  );

  const { supports, resistances } = useMemo(
    () => detectSupportResistance(candles1d),
    [candles1d],
  );

  const [dcaProfile, setDcaProfile] = useState<SpotDcaProfileId>('CONSERVATIVE');
  const [newsAdaptEnabled, setNewsAdaptEnabled] = useState<boolean>(true);
  const [confirmSpotNewsGuard, setConfirmSpotNewsGuard] = useState(false);
  const [budgetUsdt, setBudgetUsdt] = useState<number>(() =>
    defaultSpotBudget >= 20 ? defaultSpotBudget : 1000,
  );
  const [layerPrices, setLayerPrices] = useState<[number, number, number]>([
    Number((coin.price * 0.975).toPrecision(6)),
    Number((coin.price * 0.91).toPrecision(6)),
    Number((coin.price * 0.83).toPrecision(6)),
  ]);
  const [tp1, setTp1] = useState<number>(() => Number((coin.price * 1.25).toPrecision(6)));
  const [tp2, setTp2] = useState<number>(() => Number((coin.price * 1.65).toPrecision(6)));
  const [tp3, setTp3] = useState<number>(() => Number((coin.price * 2.45).toPrecision(6)));
  const [notes, setNotes] = useState('');

  const activeWeights = SPOT_DCA_PROFILES[dcaProfile].weights;

  const effectiveRecommendedProfile: SpotDcaProfileId =
    newsAdaptEnabled && newsCondition.spotAdjustment.forceProfile
      ? newsCondition.spotAdjustment.forceProfile
      : spotRegime.recommendedProfile;

  const regimeAdjustedBudget = useMemo(() => {
    if (allocRec.recommendedBudgetUsdt >= 20) {
      const newsMul = newsAdaptEnabled ? newsCondition.spotAdjustment.budgetMultiplier : 1;
      return Math.max(
        20,
        Math.round(allocRec.recommendedBudgetUsdt * spotRegime.budgetMultiplier * newsMul),
      );
    }
    return 0;
  }, [
    allocRec.recommendedBudgetUsdt,
    spotRegime.budgetMultiplier,
    newsAdaptEnabled,
    newsCondition.spotAdjustment.budgetMultiplier,
  ]);

  const handleAutoGenerateDca = (profileOverride?: SpotDcaProfileId, customBudget?: number) => {
    const nextProf = profileOverride ?? dcaProfile;
    const weights = SPOT_DCA_PROFILES[nextProf].weights;
    const useBudget = customBudget && customBudget >= 20 ? customBudget : budgetUsdt;
    const plan = generateSpotDcaPlan(coin.price, useBudget, supports, resistances, weights, {
      regime:
        newsAdaptEnabled && newsCondition.spotAdjustment.holdAggressiveBuy
          ? 'MODE_BERTAHAN'
          : spotRegime.regime,
      demandPoiPrice: spotRegime.demandPoiPrice,
    });
    setLayerPrices([plan.layers[0].price, plan.layers[1].price, plan.layers[2].price]);
    setTp1(plan.tp1);
    setTp2(plan.tp2);
    setTp3(plan.tp3);
    pushToast(
      `Strategi 3-Layer DCA ${coin.baseAsset} Diterapkan`,
      `${spotRegime.badgeLabel} · ${newsCondition.badgeLabel} · Profil ${weights.join('/')} · Avg ${formatPrice(plan.projectedAvgEntry)}`,
      'success',
    );
  };

  const handleApplyOptimalSpotStrategy = () => {
    setDcaProfile(effectiveRecommendedProfile);
    if (regimeAdjustedBudget >= 20) {
      setBudgetUsdt(regimeAdjustedBudget);
    }
    const newsTag =
      newsAdaptEnabled && newsCondition.regime !== 'NEUTRAL'
        ? ` · News: ${newsCondition.badgeLabel}`
        : '';
    setNotes(
      `${spotRegime.badgeLabel} (1D ${spotRegime.trend1d} · 4H ${spotRegime.trend4h}) · Demand ${spotRegime.demandPoiLabel} · Profil ${SPOT_DCA_PROFILES[effectiveRecommendedProfile].weights.join('/')}${newsTag}`,
    );
    handleAutoGenerateDca(effectiveRecommendedProfile, regimeAdjustedBudget || budgetUsdt);
  };

  const spotInitKey = `${coin.symbol}|${candles1d.length}|${newsAdaptEnabled ? newsCondition.regime : 'OFF'}`;
  const [prevSpotInitKey, setPrevSpotInitKey] = useState(spotInitKey);
  const [prevConsumedDraft, setPrevConsumedDraft] = useState<typeof pendingSetupDraft>(null);

  // Re-initialize when selected coin, candles, or news risk regime changes
  if (spotInitKey !== prevSpotInitKey) {
    setPrevSpotInitKey(spotInitKey);
    const nextProf =
      newsAdaptEnabled && newsCondition.spotAdjustment.forceProfile
        ? newsCondition.spotAdjustment.forceProfile
        : dcaProfile;
    if (nextProf !== dcaProfile) {
      setDcaProfile(nextProf);
    }
    const initWeights = SPOT_DCA_PROFILES[nextProf].weights;
    const plan = generateSpotDcaPlan(coin.price, budgetUsdt, supports, resistances, initWeights, {
      regime:
        newsAdaptEnabled && newsCondition.spotAdjustment.holdAggressiveBuy
          ? 'MODE_BERTAHAN'
          : spotRegime.regime,
      demandPoiPrice: spotRegime.demandPoiPrice,
    });
    setLayerPrices([plan.layers[0].price, plan.layers[1].price, plan.layers[2].price]);
    setTp1(plan.tp1);
    setTp2(plan.tp2);
    setTp3(plan.tp3);
  }

  // Consume optional draft from Scanner Pro Spot Funnel or Analysis Page
  const matchingSpotDraft =
    pendingSetupDraft && pendingSetupDraft.mode === 'SPOT' && pendingSetupDraft.symbol === coin.symbol
      ? pendingSetupDraft
      : null;

  if (matchingSpotDraft && matchingSpotDraft !== prevConsumedDraft) {
    setPrevConsumedDraft(matchingSpotDraft);
    if (matchingSpotDraft.budgetUsdt && matchingSpotDraft.budgetUsdt >= 20) {
      setBudgetUsdt(Math.floor(matchingSpotDraft.budgetUsdt));
    }
    if (matchingSpotDraft.layerPrices && matchingSpotDraft.layerPrices.length === 3) {
      setLayerPrices(matchingSpotDraft.layerPrices);
    }
    if (matchingSpotDraft.tp1) setTp1(matchingSpotDraft.tp1);
    if (matchingSpotDraft.tp2) setTp2(matchingSpotDraft.tp2);
    if (matchingSpotDraft.tp3) setTp3(matchingSpotDraft.tp3);
    if (matchingSpotDraft.notes) setNotes(matchingSpotDraft.notes);
  }

  useEffect(() => {
    if (matchingSpotDraft) {
      clearPendingSetupDraft();
    }
  }, [matchingSpotDraft, clearPendingSetupDraft]);

  const layers: DcaLayer[] = useMemo(() => {
    const specs: Array<{ layer: 1 | 2 | 3; label: string; pct: number; price: number }> = [
      { layer: 1, label: 'Layer 1 (Entry Awal)', pct: activeWeights[0], price: Math.max(layerPrices[0], 1e-8) },
      { layer: 2, label: 'Layer 2 (Support Utama)', pct: activeWeights[1], price: Math.max(layerPrices[1], 1e-8) },
      { layer: 3, label: 'Layer 3 (Deep Value)', pct: activeWeights[2], price: Math.max(layerPrices[2], 1e-8) },
    ];
    return specs.map((s) => {
      const b = (budgetUsdt * s.pct) / 100;
      return {
        layer: s.layer,
        label: s.label,
        price: s.price,
        allocationPercent: s.pct,
        budgetUsdt: Number(b.toFixed(2)),
        estimatedQty: b / s.price,
      };
    });
  }, [budgetUsdt, layerPrices, activeWeights]);

  const plan = useMemo(
    () => computeSpotTargetsAndMoonbag(layers, budgetUsdt, tp1, tp2, tp3),
    [layers, budgetUsdt, tp1, tp2, tp3],
  );

  const buildSpotRecord = (): SpotSetup => ({
    id: generateId('spot'),
    symbol: coin.symbol,
    baseAsset: coin.baseAsset,
    budgetUsdt,
    qualityScore: quality.totalScore,
    tier: quality.tier,
    layers,
    projectedAvgEntry: plan.projectedAvgEntry,
    tp1,
    tp2,
    tp3,
    roiTp1Percent: plan.roiTp1Percent,
    roiTp2Percent: plan.roiTp2Percent,
    roiTp3Percent: plan.roiTp3Percent,
    sellPercentAtTp2ForBreakEven: plan.sellPercentAtTp2ForBreakEven,
    moonbagQty: plan.moonbagQty,
    moonbagValueAtTp3Usdt: plan.moonbagValueAtTp3Usdt,
    notes:
      notes.trim() ||
      `Profil DCA ${activeWeights.join('/')} · Saran Alokasi ${allocRec.targetTotalPercent}% Porto · Invalidation < ${formatPrice(plan.invalidationPrice)}${newsCondition.regime !== 'NEUTRAL' ? ` · News: ${newsCondition.badgeLabel}` : ''}`,
    status: 'Waiting',
    source: 'Manual',
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });

  const executeSpotSave = async () => {
    const rec = buildSpotRecord();
    addSpotSetup(rec);
    if (budgetUsdt >= 20) {
      updateScannerConfig({ defaultSpotBudget: budgetUsdt });
    }
    pushToast(
      `Setup Spot DCA ${rec.baseAsset} Disimpan`,
      `Budget ${formatUsd(rec.budgetUsdt)} · Tier ${rec.tier} (${rec.qualityScore}/100)`,
      'success',
    );
    if (telegramConfig.enabled && telegramConfig.autoSendSpot && telegramConfig.botToken && telegramConfig.chatId) {
      await sendTelegramHtmlMessage(telegramConfig, formatSpotSetupTelegram(rec));
    }
  };

  const handleSave = async () => {
    if (newsCondition.spotAdjustment.holdAggressiveBuy) {
      setConfirmSpotNewsGuard(true);
      return;
    }
    await executeSpotSave();
  };

  const handleSendTelegram = async () => {
    if (!telegramConfig.botToken || !telegramConfig.chatId) {
      pushToast('Telegram Belum Diatur', 'Isi Bot Token & Chat ID di Settings & Backup.', 'warning');
      openSettingsModal();
      return;
    }
    const res = await sendTelegramHtmlMessage(telegramConfig, formatSpotSetupTelegram(buildSpotRecord()));
    pushToast(
      res.ok ? 'Setup Spot Terkirim' : 'Gagal Kirim Telegram',
      res.message,
      res.ok ? 'success' : 'error',
    );
  };

  const tierStyle =
    quality.tier === 'Core'
      ? 'bg-[#00C087]/15 text-[#00C087] border-[#00C087]/40'
      : quality.tier === 'Growth'
        ? 'bg-[#F0B90B]/15 text-[#F0B90B] border-[#F0B90B]/40'
        : 'bg-[#F6465D]/15 text-[#F6465D] border-[#F6465D]/40';

  const allocTone =
    allocRec.status === 'IDEAL'
      ? 'border-[#00C087]/40 bg-[#00C087]/8 text-[#00C087]'
      : allocRec.status === 'SUDAH_CUKUP'
        ? 'border-[#38BDF8]/40 bg-[#38BDF8]/8 text-[#38BDF8]'
        : allocRec.status === 'TERBATAS_KAS'
          ? 'border-[#F0B90B]/40 bg-[#F0B90B]/8 text-[#F0B90B]'
          : 'border-[#F6465D]/40 bg-[#F6465D]/8 text-[#F6465D]';

  return (
    <div className="space-y-4">
      {/* Spot Quality Score (0-100) */}
      <section aria-label="Spot Quality Score" className="cp-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#2B3139] pb-3">
          <div className="flex items-start gap-2.5">
            <Award className="mt-0.5 h-5 w-5 shrink-0 text-[#F0B90B]" />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-[#EAECEF]">
                  Spot Quality Score — {coin.baseAsset} ({coin.name})
                </h2>
                {coinTokenomics && !coinTokenomics.isFallback && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-[#00C087]/35 bg-[#00C087]/10 px-2 py-0.5 text-[10px] font-medium text-[#00C087]">
                    <ShieldCheck className="h-3 w-3" />
                    CoinGecko MCap/FDV + 1D/4H Live
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-xs text-[#848E9C]">{quality.verdict}</p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <span className="font-mono tabular-nums text-2xl font-bold text-[#F0B90B]">
              {quality.totalScore}
              <span className="text-xs text-[#848E9C]">/100</span>
            </span>
            <span className={`rounded-lg border px-2.5 py-1 text-xs font-bold ${tierStyle}`}>
              Tier: {quality.tier}
            </span>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          {quality.pillars.map((pillar) => {
            const pct = Math.round((pillar.score / pillar.maxScore) * 100);
            const barColor = pct >= 72 ? 'bg-[#00C087]' : pct >= 52 ? 'bg-[#F0B90B]' : 'bg-[#F6465D]';
            return (
              <div
                key={pillar.name}
                className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-3"
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[#EAECEF]">{pillar.name}</span>
                  <span className="font-mono tabular-nums font-bold text-[#F0B90B]">
                    {pillar.score}/{pillar.maxScore}
                  </span>
                </div>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#1E2329]">
                  <div className={`h-full rounded-full ${barColor}`} style={{ width: `${pct}%` }} />
                </div>
                <p className="mt-2 text-[11px] leading-relaxed text-[#848E9C]">{pillar.note}</p>
              </div>
            );
          })}
        </div>
      </section>

      {/* Live News & Macro Condition Radar (Spot Defense First) */}
      <NewsConditionCard
        symbol={coin.symbol}
        baseAsset={coin.baseAsset}
        direction="LONG"
        newsCondition={newsCondition}
        mode="SPOT"
        rightSlot={
          <button
            id="btn-toggle-news-adapt-spot"
            type="button"
            onClick={() => setNewsAdaptEnabled((v) => !v)}
            className={`min-h-[30px] rounded-lg border px-2 text-[10px] font-bold transition ${
              newsAdaptEnabled
                ? 'border-[#00C087]/45 bg-[#00C087]/15 text-[#00C087]'
                : 'border-white/10 bg-[#161A1E] text-[#8B949E]'
            }`}
          >
            Adaptif News: {newsAdaptEnabled ? 'ON' : 'OFF'}
          </button>
        }
      />

      {/* AI Second Opinion for Spot DCA Setup */}
      <AiCopilotCard
        title={`AI Audit Spot DCA ${coin.baseAsset}`}
        subtitle="Validasi kualitas koin, profil DCA 3-layer, porsi porto & kondisi news"
        buttonLabel="Audit Spot AI"
        contextKey={`spot-setup:${coin.symbol}:${quality.totalScore}:${spotRegime.regime}:${newsCondition.regime}:${dcaProfile}`}
        onRun={(forceRefresh) =>
          runAiSetupAudit({
            config: aiNewsConfig,
            symbol: coin.symbol,
            baseAsset: coin.baseAsset,
            mode: 'SPOT',
            direction: 'LONG',
            timeframe: '1d',
            livePrice: coin.price,
            score: quality.totalScore,
            htfTrend: `1D ${spotRegime.trend1d} / 4H ${spotRegime.trend4h}`,
            btcHtfTrend: spotRegime.btcTrend1d,
            poiLabel: `Spot DCA ${activeWeights.join('/')} · ${spotRegime.demandPoiLabel}`,
            entryPrice: plan.projectedAvgEntry,
            tp1,
            newsBadge: newsCondition.badgeLabel,
            newsHeadline: newsCondition.triggerHeadlines[0]?.title,
            warnings: [
              ...(newsCondition.regime !== 'NEUTRAL' ? [newsCondition.headline] : []),
              ...(allocRec.status !== 'IDEAL' ? [allocRec.headline] : []),
            ],
            strengths: [
              `Tier ${quality.tier} (${quality.totalScore}/100)`,
              `Regime ${spotRegime.badgeLabel}`,
              `Alokasi disarankan ${allocRec.targetTotalPercent}% porto`,
            ],
            forceRefresh,
          })
        }
      />

      {/* Spot Market Regime & Anti-Drawdown Strategy Gate */}
      <section aria-label="Strategi & Regime Entry Spot" className="cp-card p-4">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#2B3139] pb-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                  spotRegime.regime === 'AKUMULASI_IDEAL'
                    ? 'bg-[#00C087]/18 text-[#00C087]'
                    : spotRegime.regime === 'MODE_BERTAHAN'
                      ? 'bg-[#F6465D]/18 text-[#F6465D]'
                      : 'bg-[#F0B90B]/18 text-[#F0B90B]'
                }`}
              >
                {spotRegime.badgeLabel}
              </span>
              <span className="font-mono tabular-nums text-[10px] text-[#848E9C]">
                1D: {spotRegime.trend1d} · 4H: {spotRegime.trend4h} · BTC 1D: {spotRegime.btcTrend1d} · RSI 1D {spotRegime.rsi1d}
              </span>
            </div>
            <p className="mt-1.5 text-xs font-semibold text-[#EAECEF]">{spotRegime.headline}</p>
          </div>

          <button
            type="button"
            onClick={handleApplyOptimalSpotStrategy}
            className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl bg-[#F0B90B] px-3.5 text-xs font-bold text-[#0B0E11] transition hover:bg-[#F0B90B]/90 active:scale-95"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>
              Terapkan Strategi Optimal
              {regimeAdjustedBudget >= 20 ? ` (${formatUsd(regimeAdjustedBudget)})` : ''}
            </span>
          </button>
        </div>

        <ul className="mt-2.5 list-disc space-y-1 pl-4 text-[11px] leading-relaxed text-[#B7BDC6]">
          {spotRegime.actionSteps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ul>
      </section>

      {/* Rekomendasi Porsi Portofolio (Tokenomic + Fundamental + Kondisi Porto Live) */}
      <section aria-label="Rekomendasi Porsi Portofolio Spot" className="cp-card p-4">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#2B3139] pb-3">
          <div className="flex items-start gap-2.5">
            <PieChart className="mt-0.5 h-5 w-5 shrink-0 text-[#38BDF8]" />
            <div>
              <h2 className="text-sm font-semibold text-[#EAECEF]">
                Rekomendasi Porsi Portofolio — {coin.baseAsset}
              </h2>
              <p className="mt-0.5 text-xs text-[#848E9C]">
                Dihitung otomatis dari kondisi Portofolio Spot Anda + Tokenomic (MCap/FDV &amp; Unlock) + Fundamental koin.
              </p>
            </div>
          </div>

          {allocRec.recommendedBudgetUsdt >= 20 && (
            <button
              id="btn-apply-spot-alloc"
              type="button"
              onClick={() => {
                setBudgetUsdt(allocRec.recommendedBudgetUsdt);
                pushToast(
                  `Budget Rekomendasi Diterapkan`,
                  `Budget DCA diatur ke ${formatUsd(allocRec.recommendedBudgetUsdt)} (+${allocRec.recommendedNewPercent}% portofolio).`,
                  'success',
                );
              }}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#00C087] px-3.5 text-xs font-bold text-[#0B0E11] transition hover:bg-[#00C087]/90"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>Pakai Budget {formatUsd(allocRec.recommendedBudgetUsdt)}</span>
            </button>
          )}
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
          <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-3">
            <span className="text-[11px] text-[#848E9C]">Target Ideal di {coin.baseAsset}</span>
            <p className="font-mono tabular-nums mt-1 text-xl font-bold text-[#F0B90B]">
              {allocRec.targetTotalPercent}%
              <span className="ml-1 text-[11px] font-normal text-[#848E9C]">
                (maks {allocRec.maxCapPercent}%)
              </span>
            </p>
            <span className="text-[10px] text-[#5E6673]">Berdasarkan Tier &amp; Tokenomic</span>
          </div>

          <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-3">
            <span className="text-[11px] text-[#848E9C]">Saran Masuk Baru</span>
            <p className="font-mono tabular-nums mt-1 text-xl font-bold text-[#00C087]">
              +{allocRec.recommendedNewPercent}%
            </p>
            <span className="font-mono tabular-nums text-[10px] text-[#EAECEF]">
              {allocRec.totalPortfolioUsdt > 0
                ? `≈ ${formatUsd(allocRec.recommendedBudgetUsdt)}`
                : 'Isi Kas di Tab Porto'}
            </span>
          </div>

          <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-3">
            <span className="text-[11px] text-[#848E9C]">Kepemilikan Saat Ini</span>
            <p className="font-mono tabular-nums mt-1 text-xl font-bold text-[#EAECEF]">
              {allocRec.currentCoinPercent}%
            </p>
            <span className="font-mono tabular-nums text-[10px] text-[#848E9C]">
              Sektor {coin.sector}: {allocRec.currentSectorPercent}%
            </span>
          </div>

          <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-3">
            <span className="text-[11px] text-[#848E9C]">Kas USDT (Dry Powder)</span>
            <p className="font-mono tabular-nums mt-1 text-xl font-bold text-[#38BDF8]">
              {allocRec.currentCashPercent}%
            </p>
            <span className="font-mono tabular-nums text-[10px] text-[#848E9C]">
              Siap pakai: {formatUsd(allocRec.deployableCashUsdt)} (sisa ≥20%)
            </span>
          </div>
        </div>

        <div className={`mt-3 rounded-xl border p-3 text-xs ${allocTone}`}>
          <p className="font-bold">{allocRec.headline}</p>
          <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-[11px] text-[#EAECEF]/90">
            {allocRec.reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </div>
      </section>

      {/* 3-Layer DCA + Moonbag Planner */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <div className="cp-card space-y-4 p-4 xl:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4 text-[#F0B90B]" />
              <h3 className="text-sm font-semibold text-[#EAECEF]">
                Smart 3-Layer DCA ({activeWeights.join('% / ')}%)
              </h3>
            </div>
            <button
              type="button"
              onClick={() => handleAutoGenerateDca()}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#F0B90B] px-3 text-xs font-semibold text-[#0B0E11] hover:bg-[#F0B90B]/90"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Auto-Generate Support 1D
            </button>
          </div>

          {/* DCA Weight Profile Selector */}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {(Object.keys(SPOT_DCA_PROFILES) as SpotDcaProfileId[]).map((pid) => {
              const prof = SPOT_DCA_PROFILES[pid];
              const active = dcaProfile === pid;
              return (
                <button
                  key={pid}
                  type="button"
                  onClick={() => {
                    setDcaProfile(pid);
                    handleAutoGenerateDca(pid);
                  }}
                  className={`min-h-[44px] rounded-xl border px-3 py-2 text-left transition ${
                    active
                      ? 'border-[#F0B90B] bg-[#F0B90B]/12 text-[#F0B90B]'
                      : 'border-[#2B3139] bg-[#0B0E11] text-[#848E9C] hover:text-[#EAECEF]'
                  }`}
                >
                  <span className="block text-xs font-semibold">{prof.label}</span>
                  <span className="block truncate text-[10px] opacity-80">{prof.desc}</span>
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <div className="mb-1 flex items-center justify-between gap-2">
                <label className="text-[11px] text-[#848E9C]">Total Budget Spot (USDT)</label>
                {usdtCash > 0 && (
                  <button
                    type="button"
                    onClick={() => setBudgetUsdt(Math.floor(usdtCash))}
                    className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#00C087] hover:underline"
                  >
                    <Wallet className="h-3 w-3" />
                    Kas: {formatUsd(usdtCash)}
                  </button>
                )}
              </div>
              <input
                type="number"
                min={20}
                step={50}
                value={budgetUsdt}
                onChange={(e) => {
                  const val = Math.max(10, Number(e.target.value) || 0);
                  setBudgetUsdt(val);
                  if (val >= 20) updateScannerConfig({ defaultSpotBudget: val });
                }}
                className="font-mono tabular-nums min-h-[42px] w-full rounded-xl border border-[#2B3139] bg-[#0B0E11] px-3 text-sm font-bold text-[#F0B90B]"
              />
            </div>
            <div className="flex flex-col justify-center rounded-xl border border-[#2B3139] bg-[#0B0E11] px-3 py-2">
              <span className="text-[11px] text-[#848E9C]">Proyeksi Average Entry (All Filled)</span>
              <span className="font-mono tabular-nums text-base font-bold text-[#00C087]">
                {formatPrice(plan.projectedAvgEntry)}
              </span>
            </div>
          </div>

          {/* 3 Layers Editable */}
          <div className="space-y-2">
            {layers.map((layer, idx) => {
              const discPct =
                coin.price > 0 ? ((layer.price - coin.price) / coin.price) * 100 : 0;
              return (
                <div
                  key={layer.layer}
                  className="grid grid-cols-1 gap-2 rounded-xl border border-[#2B3139] bg-[#0B0E11] p-3 sm:grid-cols-12 sm:items-center"
                >
                  <div className="sm:col-span-4">
                    <span className="text-xs font-semibold text-[#EAECEF]">{layer.label}</span>
                    <p className="font-mono tabular-nums text-[11px] text-[#F0B90B]">
                      {layer.allocationPercent}% · {formatUsd(layer.budgetUsdt)}
                    </p>
                  </div>
                  <div className="sm:col-span-4">
                    <label className="mb-0.5 flex items-center justify-between text-[10px] text-[#5E6673]">
                      <span>Harga Beli</span>
                      <span className="font-mono tabular-nums text-[#848E9C]">
                        {formatPercent(discPct, 1)}
                      </span>
                    </label>
                    <input
                      type="number"
                      step="any"
                      value={layerPrices[idx]}
                      onChange={(e) => {
                        const next: [number, number, number] = [...layerPrices];
                        next[idx] = Number(e.target.value) || 0;
                        setLayerPrices(next);
                      }}
                      className="font-mono tabular-nums min-h-[40px] w-full rounded-lg border border-[#2B3139] bg-[#161A1E] px-2.5 text-xs font-semibold text-[#EAECEF]"
                    />
                  </div>
                  <div className="sm:col-span-4 sm:text-right">
                    <span className="block text-[10px] text-[#5E6673]">Est. Qty</span>
                    <span className="font-mono tabular-nums text-xs font-semibold text-[#EAECEF]">
                      {formatQty(layer.estimatedQty)} {coin.baseAsset}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* TP1 - TP3 */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {[
              { label: 'TP1', val: tp1, set: setTp1, roi: plan.roiTp1Percent, profit: plan.profitTp1Usdt },
              { label: 'TP2 (Balik Modal)', val: tp2, set: setTp2, roi: plan.roiTp2Percent, profit: plan.profitTp2Usdt },
              { label: 'TP3 (Moonbag)', val: tp3, set: setTp3, roi: plan.roiTp3Percent, profit: plan.profitTp3Usdt },
            ].map((t) => (
              <div key={t.label} className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-2.5">
                <div className="mb-1 flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-[#EAECEF]">{t.label}</span>
                  <span className="font-mono tabular-nums font-bold text-[#00C087]">
                    {formatPercent(t.roi, 1)}
                  </span>
                </div>
                <input
                  type="number"
                  step="any"
                  value={t.val}
                  onChange={(e) => t.set(Number(e.target.value) || 0)}
                  className="font-mono tabular-nums min-h-[40px] w-full rounded-lg border border-[#2B3139] bg-[#161A1E] px-2.5 text-xs font-semibold text-[#00C087]"
                />
                <span className="font-mono tabular-nums mt-1 block text-[10px] text-[#848E9C]">
                  Est. Profit: {formatUsd(t.profit, true)}
                </span>
              </div>
            ))}
          </div>

          <textarea
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Catatan akumulasi jangka menengah / katalis..."
            className="w-full rounded-xl border border-[#2B3139] bg-[#0B0E11] p-2.5 text-xs text-[#EAECEF] placeholder-[#5E6673]"
          />
        </div>

        {/* Right: Moonbag / Balik Modal Planner */}
        <div className="cp-card flex flex-col justify-between p-4 xl:col-span-5">
          <div className="space-y-3">
            <div className="flex items-center gap-2 border-b border-[#2B3139] pb-3">
              <Rocket className="h-4 w-4 text-[#F0B90B]" />
              <h3 className="text-sm font-semibold text-[#EAECEF]">
                Moonbag &amp; Balik Modal Planner
              </h3>
            </div>

            <div className="rounded-xl border border-[#00C087]/30 bg-[#00C087]/8 p-3.5">
              <span className="text-[11px] font-medium text-[#848E9C]">
                Persentase Jual di TP2 agar 100% Modal Awal Kembali ke USDT
              </span>
              <p className="font-mono tabular-nums mt-1 text-3xl font-bold text-[#00C087]">
                {plan.sellPercentAtTp2ForBreakEven.toFixed(1)}%
              </p>
              <p className="font-mono tabular-nums mt-1 text-xs text-[#EAECEF]">
                Jual {formatQty(plan.qtySoldAtTp2)} {coin.baseAsset} @ {formatPrice(tp2)} ={' '}
                <strong className="text-[#F0B90B]">{formatUsd(budgetUsdt)}</strong> kembali aman.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-3">
                <span className="text-[11px] text-[#848E9C]">Sisa Coin Moonbag</span>
                <p className="font-mono tabular-nums mt-1 text-base font-bold text-[#EAECEF]">
                  {formatQty(plan.moonbagQty)} {coin.baseAsset}
                </p>
                <span className="font-mono tabular-nums text-[10px] text-[#00C087]">
                  {(100 - plan.sellPercentAtTp2ForBreakEven).toFixed(1)}% Risk-Free
                </span>
              </div>

              <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-3">
                <span className="text-[11px] text-[#848E9C]">Est. Nilai Moonbag @ TP3</span>
                <p className="font-mono tabular-nums mt-1 text-base font-bold text-[#F0B90B]">
                  {formatUsd(plan.moonbagValueAtTp3Usdt)}
                </p>
                <span className="text-[10px] text-[#848E9C]">Pure Profit Gratis</span>
              </div>
            </div>

            {/* Structural Invalidation Reference + Worst-Case Drawdown */}
            <div className="flex items-start gap-2 rounded-xl border border-[#F6465D]/30 bg-[#F6465D]/8 p-3 text-xs">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#F6465D]" />
              <div>
                <span className="font-semibold text-[#EAECEF]">
                  Batas Cut-Loss / Invalidasi (1D Close):{' '}
                  <span className="font-mono tabular-nums text-[#F6465D]">
                    &lt; {formatPrice(plan.invalidationPrice)}
                  </span>
                </span>
                <p className="font-mono tabular-nums mt-0.5 text-[11px] font-semibold text-[#F6465D]">
                  Maks Risiko jika jebol: -{formatUsd(plan.maxInvalidationLossUsdt)} (-{plan.maxInvalidationLossPct}%)
                </p>
                <p className="mt-0.5 text-[11px] text-[#848E9C]">
                  Jika candle 1D tutup di bawah zona ini, hentikan DCA tambahan &amp; pangkas posisi agar tidak nyangkut dalam.
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-3 text-xs leading-relaxed text-[#848E9C]">
              Total estimasi coin jika 3 layer terisi:{' '}
              <strong className="font-mono tabular-nums text-[#EAECEF]">
                {formatQty(plan.totalEstimatedQty)} {coin.baseAsset}
              </strong>{' '}
              (avg{' '}
              <strong className="font-mono tabular-nums text-[#EAECEF]">
                {formatPrice(plan.projectedAvgEntry)}
              </strong>
              ). Skema Exit: <strong className="text-[#EAECEF]">30% TP1</strong> ·{' '}
              <strong className="text-[#00C087]">Balik Modal TP2</strong> ·{' '}
              <strong className="text-[#F0B90B]">Moonbag Gratis ke TP3</strong>.
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => void handleSave()}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#F0B90B] px-4 text-xs font-bold text-[#0B0E11] transition hover:bg-[#F0B90B]/90"
            >
              <Save className="h-4 w-4" />
              Simpan Setup Spot
            </button>
            <button
              type="button"
              onClick={() => void handleSendTelegram()}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[#2B3139] bg-[#1E2329] px-4 text-xs font-semibold text-[#EAECEF] transition hover:border-[#F0B90B]/60 hover:text-[#F0B90B]"
            >
              <Send className="h-4 w-4" />
              Kirim Telegram
            </button>
          </div>
        </div>
      </div>

      <ConfirmModal
        open={confirmSpotNewsGuard}
        title={`Peringatan Kritis News pada ${coin.baseAsset}`}
        description={`${newsCondition.headline}. ${newsCondition.actionAdvice} Tetap simpan rencana Spot DCA ${coin.baseAsset} ke Jurnal sekarang?`}
        confirmLabel="Tetap Simpan Setup Spot"
        onConfirm={() => {
          setConfirmSpotNewsGuard(false);
          void executeSpotSave();
        }}
        onCancel={() => setConfirmSpotNewsGuard(false)}
      />
    </div>
  );
}
