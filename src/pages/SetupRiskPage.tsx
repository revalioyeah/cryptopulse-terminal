import { useCallback, useEffect, useMemo, useState } from 'react';
import { BookOpen, Calculator } from 'lucide-react';
import type { BacktestResult } from '../types';
import { useAppStore } from '../store/useAppStore';
import { useTradingStore } from '../store/useTradingStore';
import { formatPercent, formatPrice } from '../utils/format';
import { CoinSearchSelect } from '../components/ui/CoinSearchSelect';
import { SimpleGuideBanner } from '../components/ui/SimpleGuideBanner';
import { BacktestPanel } from '../components/setup/BacktestPanel';
import { FuturesSetupForm } from '../components/setup/FuturesSetupForm';
import { SpotModePanel } from '../components/setup/SpotModePanel';
import { ActiveSetupJournal } from '../components/setup/ActiveSetupJournal';

export function SetupRiskPage() {
  const coins = useAppStore((s) => s.coins);
  const coinsMap = useAppStore((s) => s.coinsMap);
  const selectedSymbol = useAppStore((s) => s.selectedSymbol);
  const setSelectedSymbol = useAppStore((s) => s.setSelectedSymbol);
  const setupMode = useAppStore((s) => s.setupMode);
  const setSetupMode = useAppStore((s) => s.setSetupMode);
  const pendingSetupDraft = useAppStore((s) => s.pendingSetupDraft);
  const pushToast = useAppStore((s) => s.pushToast);

  const activeSetupsCount = useTradingStore(
    (s) =>
      s.futuresSetups.filter((f) => f.status === 'Running' || f.status === 'Waiting').length +
      s.spotSetups.filter((sp) => sp.status === 'Running' || sp.status === 'Waiting').length,
  );

  const [workspaceTab, setWorkspaceTab] = useState<'PLANNER' | 'JOURNAL'>('PLANNER');
  const [prevPendingDraft, setPrevPendingDraft] = useState(pendingSetupDraft);
  const [appliedBacktest, setAppliedBacktest] = useState<BacktestResult | null>(null);

  // If user opens a coin draft from Screener/Analysis/Journal, ensure Planner tab is active
  if (pendingSetupDraft !== prevPendingDraft) {
    setPrevPendingDraft(pendingSetupDraft);
    if (pendingSetupDraft) {
      setWorkspaceTab('PLANNER');
    }
  }

  const futuresCoins = useMemo(() => coins.filter((c) => c.hasFutures), [coins]);
  const selectableCoins = setupMode === 'FUTURES' && futuresCoins.length > 0 ? futuresCoins : coins;

  // Never allow a Spot-only coin to stay selected when user is in FUTURES mode
  const rawCoin = coinsMap[selectedSymbol] ?? selectableCoins[0] ?? coins[0];
  const isSpotOnlyBlockedInFutures =
    setupMode === 'FUTURES' && futuresCoins.length > 0 && rawCoin && !rawCoin.hasFutures;
  const coin = isSpotOnlyBlockedInFutures ? futuresCoins[0] : rawCoin;

  useEffect(() => {
    if (isSpotOnlyBlockedInFutures && futuresCoins[0]) {
      setSelectedSymbol(futuresCoins[0].symbol);
      pushToast(
        `${rawCoin.baseAsset} Hanya Tersedia di Spot`,
        `Daftar Futures hanya memuat ${futuresCoins.length} pair USDT-M Perpetual Binance. Dialihkan ke ${futuresCoins[0].baseAsset}/USDT.`,
        'info',
      );
    }
  }, [isSpotOnlyBlockedInFutures, futuresCoins, rawCoin?.baseAsset, setSelectedSymbol, pushToast]);

  const btcCoin = coinsMap.BTCUSDT;
  const pos = coin.priceChangePercent24h >= 0;

  const handleApplyBacktest = useCallback(
    (res: BacktestResult) => {
      setAppliedBacktest(res);
      pushToast(
        'Hasil Backtest Diterapkan',
        `${res.suggestedDirection} ${coin.baseAsset} @ ${formatPrice(res.suggestedEntry)} (Grade ${res.grade})`,
        'success',
      );
    },
    [coin.baseAsset, pushToast],
  );

  const clearApplied = useCallback(() => setAppliedBacktest(null), []);

  return (
    <div className="space-y-4 sm:space-y-5">
      <SimpleGuideBanner tab="setup" />

      {/* Top Workspace Switcher: Kalkulator & Backtest vs Jurnal Setup Aktif */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-lg font-bold tracking-tight text-[#EAECEF] sm:text-2xl">
              Setup Coin &amp; Jurnal Aktif
            </h1>
            <span
              className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${
                setupMode === 'FUTURES'
                  ? 'bg-[#F0B90B]/15 text-[#F0B90B]'
                  : 'bg-[#00C087]/15 text-[#00C087]'
              }`}
            >
              {setupMode === 'FUTURES'
                ? `FUTURES (${futuresCoins.length})`
                : `SPOT (${coins.length})`}
            </span>
          </div>
          <p className="mt-0.5 text-[11px] text-[#8B949E] sm:text-xs">
            Susun setup berbasis backtest &amp; manajemen risiko, lalu pantau eksekusi di Jurnal Aktif.
          </p>
        </div>

        <div className="grid w-full grid-cols-2 gap-1 rounded-2xl border border-white/[0.08] bg-[#0B0E11] p-1 sm:w-auto">
          <button
            id="btn-setup-tab-planner"
            type="button"
            onClick={() => setWorkspaceTab('PLANNER')}
            className={`inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold transition active:scale-95 ${
              workspaceTab === 'PLANNER'
                ? 'bg-[#F0B90B] text-[#0B0E11]'
                : 'text-[#8B949E] hover:text-[#EAECEF]'
            }`}
          >
            <Calculator className="h-3.5 w-3.5 shrink-0" />
            <span>Kalkulator</span>
          </button>

          <button
            id="btn-setup-tab-journal"
            type="button"
            onClick={() => setWorkspaceTab('JOURNAL')}
            className={`inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold transition active:scale-95 ${
              workspaceTab === 'JOURNAL'
                ? 'bg-[#F0B90B] text-[#0B0E11]'
                : 'text-[#8B949E] hover:text-[#EAECEF]'
            }`}
          >
            <BookOpen className="h-3.5 w-3.5 shrink-0" />
            <span>Jurnal Aktif</span>
            {activeSetupsCount > 0 && (
              <span
                className={`font-mono tabular-nums rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                  workspaceTab === 'JOURNAL'
                    ? 'bg-black/20 text-[#0B0E11]'
                    : 'bg-[#F0B90B]/20 text-[#F0B90B]'
                }`}
              >
                {activeSetupsCount}
              </span>
            )}
          </button>
        </div>
      </div>

      {workspaceTab === 'JOURNAL' ? (
        <div className="cp-fade-in">
          <ActiveSetupJournal />
        </div>
      ) : (
        <div className="cp-fade-in space-y-4">
          {/* Coin Selector & Futures/Spot Mode Bar */}
          <div className="cp-card flex flex-col gap-2.5 p-3.5 sm:flex-row sm:items-center sm:justify-between sm:p-4">
            <div className="flex items-center justify-between gap-2.5 sm:justify-start">
              <div className="min-w-0 flex-1 sm:w-[210px] sm:flex-none">
                <CoinSearchSelect
                  id="setup-coin-select"
                  coins={selectableCoins}
                  value={coin.symbol}
                  onChange={setSelectedSymbol}
                  placeholder={
                    setupMode === 'FUTURES'
                      ? `Cari dari ${futuresCoins.length} coin Futures...`
                      : `Cari dari ${coins.length} coin Spot...`
                  }
                  showMarketBadge={setupMode === 'SPOT'}
                />
              </div>
              <div className="shrink-0 rounded-xl border border-white/[0.07] bg-[#0B0E11] px-2.5 py-1.5 text-right">
                <p className="font-mono tabular-nums text-xs font-bold text-[#EAECEF]">
                  {formatPrice(coin.price)}
                </p>
                <div className="flex items-center justify-end gap-1">
                  <span
                    className={`font-mono tabular-nums text-[10px] font-semibold ${
                      pos ? 'text-[#00C087]' : 'text-[#F6465D]'
                    }`}
                  >
                    {formatPercent(coin.priceChangePercent24h)}
                  </span>
                  {setupMode === 'FUTURES' && coin.futuresSymbol && coin.futuresSymbol !== coin.symbol && (
                    <span
                      title={`Kontrak perpetual Binance menggunakan multiplier 1000x (${coin.futuresSymbol})`}
                      className="rounded bg-[#F0B90B]/15 px-1 py-0.5 font-mono text-[9px] font-bold text-[#F0B90B]"
                    >
                      {coin.futuresSymbol}
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Dual Mode Switcher */}
            <div className="grid w-full grid-cols-2 gap-1 rounded-xl border border-white/[0.08] bg-[#0B0E11] p-1 sm:w-auto">
              <button
                id="btn-mode-futures"
                type="button"
                onClick={() => setSetupMode('FUTURES')}
                className={`min-h-[38px] rounded-lg px-3 text-xs font-semibold transition active:scale-95 ${
                  setupMode === 'FUTURES'
                    ? 'bg-[#F0B90B] text-[#0B0E11]'
                    : 'text-[#8B949E] hover:text-[#EAECEF]'
                }`}
              >
                Futures ({futuresCoins.length})
              </button>
              <button
                id="btn-mode-spot"
                type="button"
                onClick={() => setSetupMode('SPOT')}
                className={`min-h-[38px] rounded-lg px-3 text-xs font-semibold transition active:scale-95 ${
                  setupMode === 'SPOT'
                    ? 'bg-[#F0B90B] text-[#0B0E11]'
                    : 'text-[#8B949E] hover:text-[#EAECEF]'
                }`}
              >
                Spot ({coins.length})
              </button>
            </div>
          </div>

          {/* Mode Content */}
          {setupMode === 'FUTURES' ? (
            <div className="space-y-4">
              <BacktestPanel coin={coin} onApplyToSetup={handleApplyBacktest} />
              <FuturesSetupForm
                coin={coin}
                btcCoin={btcCoin}
                appliedBacktest={appliedBacktest}
                onClearApplied={clearApplied}
              />
            </div>
          ) : (
            <SpotModePanel coin={coin} />
          )}
        </div>
      )}
    </div>
  );
}
