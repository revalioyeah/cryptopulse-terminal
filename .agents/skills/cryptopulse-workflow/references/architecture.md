# Arsitektur CryptoPulse Terminal

## 1. Struktur Halaman (6 Halaman SPA Lazy-Loaded)

1. **`DashboardPage.tsx`** — Global KPI (Market Cap, BTC.D, USDT.D, Fear & Greed), `MarketRegimeAndSqueezePanel`, `MacroCalendar` (Event Agenda Timeline 2026–2027), `SectorHeatmap`, `TopMovers`, `WatchlistStrip`, `CryptoNewsFeed`.
2. **`ScreenerPage.tsx`** — Full Binance/Bitget Spot (~518+) & Futures (~902+) universe, pagination, `AutoSignalBotPanel` (8-Layer Institutional Futures Pro + 4-Stage 100-Coin Spot Funnel), filter regime & confluence.
3. **`AnalysisPage.tsx`** — `InteractiveCandleChart` (lightweight-charts v5 + POI/VWAP/Volume + garis Active Setup), `AnalysisPanels` (Decision Gate & Verdict), `OrderbookCvdCard`, `CoinCompareCard` (Head-to-Head 2 koin).
4. **`SetupRiskPage.tsx`** — `FuturesSetupForm` (Limit POI / Market, Fee-Adjusted Risk, Liquidation Guard, Gross & Net R:R), `SpotModePanel` (Regime-Aware Spot DCA + Rekomendasi Alokasi %), `BacktestPanel` (EMA200 / Walk-Forward 70/30 OOS / Partial TP1+BE / Equity Curve), `ActiveSetupJournal` (Filter `Running`/`Waiting`/`Closed`, Strategy Optimizer, CSV Export, 1-Click Spot -> Portfolio Sync).
5. **`WhaleActivityPage.tsx`** — 3 Tab Utama:
   - **`1. Spot Bandar` (`SpotAccumulationPanel.tsx`)** — Dibagi jadi **3 Sub-Tab Rapi**:
     - `Akumulasi Besar` *(default)*: Top Whale Akumulasi Besar (maks 6 kartu, filter `Semua · Fresh · ETH · AVAX · BSC`), strip Top 4 koin diborong, & live feed transaksi besar (default `≥$150K`, opsi `≥$50K` s/d `≥$500K`).
     - `Pantau & Cek Dompet` (`WhaleWalletInspectorCard.tsx`): Watchlist dompet tersimpan dengan deteksi delta saldo (`NAMBAH`/`BERKURANG`), tempel alamat `0x…` atau URL Arkham, Katalog Whale terverifikasi, inspeksi saldo multi-chain + estimasi modal Binance + link DEX/Arkham/Explorer.
     - `Radar DEX Tren` (`MultiChainDexRadarCard.tsx`): Flow beli vs jual DEX di Arbitrum, Base, Solana, Optimism.
   - **`2. Futures Whale` (`HyperliquidWhalePanel.tsx`)** — Posisi Long/Short & antrean order smart money Hyperliquid.
   - **`3. Transaksi Besar Live`** — Real-time orderflow stream Binance (`useWhaleStream`).
6. **`PortfolioPage.tsx`** — Hero balance, Privacy Mode, `AllocationDonutChart`, `PortfolioPerfChart`, `PnlCalendarAndRiskCard`, `EditHoldingModal`, `PartialSellModal`, Reset Portofolio, dan sinkronisasi jurnal.

---

## 2. State Persistence & Cloud Sync

- **`src/store/useAppStore.ts`** — Universe koin (Spot & Futures terpisah ketat), navigasi aktif, toast, modal, last live coin cache (anti-overwrite fallback).
- **`src/store/useTradingStore.ts`** — `futuresSetups`, `spotSetups`, `autoSignalLogs`, `scannerConfig`, `cooldowns`.
- **`src/store/usePortfolioStore.ts`** — `holdings`, `usdtCash`, `activityLogs`, kalkulasi PnL & DCA.
- **`src/store/useSettingsStore.ts`** — `priceAlerts`, `telegramConfig`, `cloudSyncConfig`, `beginnerMode`, `privacyMode`, `watchedWallets` (di-seed 1× dengan `0xEf1Ca39Ed10254809E5E37C4c065FECf5f7c60E4` — Whale Multi-Chain ONDO/AVAX/HYPE).
- **`src/services/syncService.ts` + `src/hooks/useCloudSync.ts`** — Sinkronisasi dua arah Mobile <-> Web via GitHub Private Gist (auto-discover Gist ID, smart conflict merge, MAX-MERGE cooldowns, fast 1.2s push + keepalive flush, focus/20s auto-pull).
- **`src/services/backupService.ts`** — Export/Import full Backup JSON (termasuk `watchedWallets`).

---

## 3. Jaringan & Threshold Mesin Whale Radar

### A. Multi-Chain Wallet Inspector (`src/services/adapters/whaleWalletInspector.ts`)
Gratis, tanpa API key, CORS-verified:
- **Ethereum Mainnet:** Blockscout v2 (`eth.blockscout.com/api/v2`) — ETH + ERC-20 + hingga 200 transfer.
- **Avalanche C-Chain:** Avalanche RPC (`api.avax.network/ext/bc/C/rpc`) + Routescan (`api.routescan.io`).
- **BNB Chain (BSC):** NodeReal BSC Enhanced API (`nr_getTokenHoldings` + `nr_getAssetTransfers`, `CORS: *`) + DexScreener live pricing (`liq >= $5K`) untuk token BEP-20 / DEX non-Binance.
- **Hyperliquid:** HyperEVM RPC (`rpc.hyperliquid.xyz/evm`) untuk native `HYPE` + HyperCore Info API (`api.hyperliquid.xyz/info`) untuk Spot, Staking HYPE, & Perps equity.
- **Optimism:** Blockscout v2 (`explorer.optimism.io/api/v2`).
- **Extra L2 (`ARB`, `BASE`, `POL`, `MNT`, `SONIC`, `LINEA`, `ZKSYNC`):** Public RPC native + Rabby API (`api.rabby.io/v1/user`) khusus chain yang belum dicover secara native.
- **Estimasi Harga Modal:** Dihitung dari candle 1 jam Binance pada timestamp tiap transfer masuk.

### B. Auto-Discovery Whale Akumulasi Besar (`src/services/adapters/whaleDiscoveryEngine.ts`)
- **Sumber ETH & AVAX:** Agregasi akumulasi bersih dari `onChainSpotWhaleAdapter.ts` (17 kontrak token ERC-20 institusi + 4 Avalanche hot wallets; dompet distributor dikeluarkan).
- **Sumber BSC:** GeckoTerminal trending + top-volume pools (`liq >= $100K`, `vol 24h >= $250K`, trade `>= $10K`, rasio beli `>= 3×` jual) + penarikan BEP-20 Binance BSC Hot Wallet 6 & 16 (`>= $50K`).
- **Filter Anti-Bot (Live RPC):** Wajib EOA (`eth_getCode === '0x'`) dan `nonce <= 10_000`.
- **Ambang Akumulasi Besar:**
  - ETH / AVAX: `>= $150K` (atau `>= $100K` jika Fresh Wallet `nonce <= 20` atau akumulasi berulang `>= 2×`).
  - BSC DEX: `>= $25K` (atau `>= $15K` khusus Ultra-Fresh `nonce <= 10`).
  - BSC Binance Hot Wallet: `>= $50K`.
- **Output:** Diurutkan berdasarkan nominal terbesar, maksimal **8 dompet** (maks 6 tampil di grid), maksimal **2 tag ringkas** per kartu.

---

## 4. Otomasi GitHub Actions (`.github/workflows/`)

1. **`deploy-pages.yml`** — Auto-build & deploy SPA statis ke GitHub Pages pada setiap push ke `main` (Node 22, `npm ci`, `npm run build`).
2. **`cloud-scanner.yml`** — 24/7 Cloud Auto-Scanner setiap 30 menit (`scripts/cloud-scanner.ts` via `npm run scanner:cloud`). Menjalankan Futures Pro + Spot 100-Coin Funnel + Whale Setup Guard + Price Alerts, lalu mengirim alert Telegram anti-spam (`telegramDedupe.ts`) dan sync ke Private Gist.
