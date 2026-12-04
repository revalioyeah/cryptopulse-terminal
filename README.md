# CryptoPulse Terminal (Web-First SPA, PWA & Android-Ready)

**CryptoPulse Terminal** adalah platform *Crypto Trading Intelligence, Smart Screener, Backtest-First Setup, Auto-Signal Bot, Multi-Chain Whale Tracker,* dan *Portofolio Akumulasi Spot* berbasis **React + Vite + TypeScript (Strict Mode) + Tailwind CSS + Zustand + TanStack Query + TradingView Lightweight Charts**.

Aplikasi dibangun sebagai **SPA statis (`dist/`)** tanpa ketergantungan backend/SSR sehingga dapat di-host di GitHub Pages, di-install sebagai **PWA (Web/Mobile)**, serta siap di-compile menjadi **Android APK** via **Capacitor**.

---

## Fitur Utama

### 1. Market Overview (`DashboardPage`)
- **Global KPI Strip**: Total Market Cap, Volume 24h, `BTC.D`, `USDT.D`, dan gauge **Fear & Greed Index**.
- **Market Regime, Stablecoin Liquidity & Funding Squeeze Radar**: Deteksi rezim pasar (`RISK-ON`, `BTC Dominance`, `RISK-OFF`, `Sideways/Selektif`), arus likuiditas stablecoin 7D, dan radar funding rate ekstrem.
- **Narrative & Sector Rotation Heatmap**: Performa 24h & leader per narasi (`Layer 1`, `AI`, `DeFi`, `Meme`, `Layer 2`, `RWA`) yang terhubung langsung ke filter Screener.
- **Watchlist Strip & Top Movers**: Pantau koin pilihan beserta akses cepat ke Analisa dan Price Alert.
- **Berita Kripto Live & Agenda Makro / Token Unlock**: Feed berita dengan klasifikasi sentimen & mention koin, jadwal rilis makro resmi (Fed, BLS, BEA), serta jadwal Token Unlock dengan valuasi harga live dan countdown.

### 2. Smart Crypto Screener & Auto-Signal Bot (`ScreenerPage`)
- **Market Screener**: Filter narasi sektor, jenis market (`Semua`, `Futures`, `Spot Only`), pencarian cepat, dan 7 preset teknikal (`Watchlist`, `Volume Spike >200%`, `RSI Oversold <30`, `RSI Overbought >70`, `Near Breakout`, `High OI`).
- **Auto-Signal Scanner Pro**:
  - Mendukung mode `FUTURES`, `SPOT_DCA`, dan `BOTH` (dual engine).
  - **Futures Pro**: Multi-layer screening (Kline 500 bar, Funding/OI anti-squeeze, Relative Strength vs BTC, ATR% & wick guard, directional backtest) dengan anti-spam cooldown dan integrasi Telegram/Jurnal.
  - **Spot Funnel 100 Coin**: Penyaringan bertahap (`Outperformance vs BTC` -> `Tokenomics MCap/FDV` -> `Trend 1D/4H` -> `Watchlist Ready`) + saran alokasi portofolio dan rencana 3-Layer DCA.

### 3. Analisa Coin (`AnalysisPage`)
- **Interactive Candlestick Chart (`lightweight-charts`)**: Timeframe `5m`–`1W` dengan overlay toggle `EMA 20/50/200`, `Rolling VWAP`, `Volume`, `RSI 14`, zona `POI (Supply/Demand)`, `Support/Resistance`, serta garis setup aktif (`Entry`, `SL`, `TP`).
- **Technical Summary & Derivatives Snapshot**: Skor bias teknikal, struktur pasar (`HH/HL`, `LH/LL`, `BOS`, `Squeeze`), `ADX`, rasio volume, divergensi RSI, Funding Rate 8h, Open Interest, dan Long/Short Ratio.
- **Sub-Tab Intelijen Lanjutan**:
  - **Orderbook & CVD Live**: Imbalance Bid/Ask ±2%, tembok beli/jual terbesar, dan delta CVD dari 500 aggTrades terakhir.
  - **MTF & Likuidasi**: Matriks tren `15m/1h/4h/1d` & klaster likuidasi 25x/50x.
  - **Bandingkan 2 Koin**: Perbandingan RS vs BTC, likuiditas, RSI, funding, dan konsensus Hyperliquid.
  - **Berita per Koin**: Filter berita spesifik aset yang sedang dianalisa.

### 4. Setup Coin, Backtest & Jurnal Aktif (`SetupRiskPage`)
- **Backtest Engine Anti-Repaint & Auto-Optimize**: 5 strategi (`High-Conviction`, `SMC Liquidity Sweep Reclaim`, `EMA 20/50 Pullback`, `Breakout + Volume Spike`, `RSI Reversal`), mode exit `PARTIAL_BE` / `FIXED_RR`, validasi **Out-of-Sample (OOS)** (`ROBUST` / `MODERATE` / `OVERFIT`), kurva ekuitas, dan tombol apply ke form setup.
- **Futures Setup & Risk Calculator**: Auto-level berbasis SMC POI (`POI_LIMIT` / `MARKET`), mode `LAYERING` (3 entry) atau `SINGLE`, 3 target TP, checklist konfluensi, audit kesiapan dual-bias Long vs Short, guard korelasi arah yang sama, dan **Daily SL Hit Cooldown**.
- **Spot Mode & 3-Layer DCA Planner**: Skor kualitas & tokenomics (`MCap/FDV`), deteksi rezim entry Spot, saran alokasi modal dari portofolio, target TP1/TP2/TP3 + **Break-Even & Moonbag**.
- **Jurnal Setup Aktif**: Kelola status `Waiting`, `Running`, `Hit TP`, `Hit SL`, metrik performa (Win Rate, Non-Loss Rate, Profit Factor, Payoff Ratio, Expectancy R, Leak Detector), dan export CSV.

### 5. Pantauan Bandar & Whale (`WhaleActivityPage`)
- **Spot Bandar (On-Chain)**: Feed akumulasi/distribusi besar + estimasi modal bandar vs harga live, **Multi-Chain Whale Discovery** (ETH, AVAX, BSC, HyperEVM), **Whale Wallet Inspector**, dan **Multi-Chain DEX Radar** (`Arbitrum`, `Base`, `Solana`, `Optimism`).
- **Futures Whale (Hyperliquid)**: Konsensus Long vs Short top whale Hyperliquid, detail posisi/likuidasi/PnL/open orders, serta pelacakan dompet custom.
- **Transaksi Besar Live (Binance Spot Tape)**: Stream order besar (`≥$25K` s/d `≥$500K`), dominasi pembeli vs penjual, dan Top 5 akumulasi/distribusi.
- **Whale Setup Guard** (`useWhaleSetupGuard`): Memantau pergerakan whale Hyperliquid (`OPEN` / `CLOSE` / `FLIP` / `TRIM ≥60%`) yang bersinggungan dengan setup aktif atau holding Spot user.

### 6. Portofolio Akumulasi Spot (`PortfolioPage`)
- **Ringkasan & Privasi**: Total portofolio, kas USDT, Unrealized PnL, Best Performer, Realized TP, **Mode Privasi** (masking nominal), dan **Reset Portofolio**.
- **Visualisasi & Transaksi**: Kurva kinerja historis, Donut alokasi aset, manajemen kas USDT (`Deposit`, `Tarik`, `Set Saldo`), form Beli/DCA Spot, Edit Holding, dan **Partial Sell / TP**.
- **Kalender PnL & Konsentrasi Risiko**: Kalender PnL harian bulanan (Futures + Spot TP), peringatan konsentrasi aset/sektor, export CSV, dan Rekap Historis Terpadu.

### 7. Utilitas Global, Sync & Telegram
- **Quick Search (`⌘K` / `Ctrl+K`)** & **Price Alerts Real-Time** lintas tab.
- **Telegram Bot**: Auto-send per kategori (`Futures`, `Spot`, `Scanner`, `Alerts`), deteksi Chat ID otomatis, Test Koneksi, dan pratinjau formatter HTML.
- **Sinkronisasi Lintas Perangkat**:
  - **Sync Instan Web ↔ Mobile (Tanpa Akun)** via link `#cp-sync=` atau kode terkompresi `CP1Z:...`.
  - **Cloud Auto-Sync Real-Time (Private GitHub Gist)** dengan Smart Merge dua arah.
  - **Backup & Restore JSON** lokal.

---

## Arsitektur Modular

- `src/types/` — Interface eksplisit (`Coin`, `Candle`, `TradeSetup`, `SpotSetup`, `SpotHolding`, `ActivityLog`, `WhaleTx`, `PriceAlert`, `TelegramConfig`, dan tipe pendukung).
- `src/services/` — Engine pure TypeScript (`indicators.ts`, `backtestEngine.ts`, `spotScoring.ts`, `setupAdvisor.ts`, `scannerEngine.ts`, `whaleSetupGuard.ts`, `backupService.ts`, `syncService.ts`).
- `src/services/adapters/` — Adapter REST & WebSocket dengan fallback otomatis:
  - `binanceAdapter.ts` — Ticker 24h, OHLCV Klines, & WebSocket `!miniTicker@arr`
  - `coinGeckoAdapter.ts` — Global Market Cap, `BTC.D`, `USDT.D`, dan data tokenomics
  - `fearGreedAdapter.ts` — Alternative.me Fear & Greed Index
  - `derivativesAdapter.ts` — Funding Rate (8h), Open Interest, L/S Ratio, Liquidation Clusters
  - `orderflowAdapter.ts` — Orderbook Depth (±2%) & CVD dari aggTrades
  - `macroLiquidityAdapter.ts` & `calendarAdapter.ts` — Likuiditas stablecoin 7D & agenda makro/token unlock
  - `newsAdapter.ts` — Feed berita kripto & klasifikasi sentimen
  - `whaleAdapter.ts`, `onChainSpotWhaleAdapter.ts`, `hyperliquidWhaleAdapter.ts`, `multiChainDexAdapter.ts`, `whaleDiscoveryEngine.ts`, `whaleWalletInspector.ts` — Intelijen whale spot, Hyperliquid, dan multi-chain DEX
  - `telegramAdapter.ts` — Telegram Bot API (`sendMessage` HTML, deteksi Chat ID & Test Koneksi)
- `src/hooks/` — Custom hooks (`useBinanceStream`, `useMarketQueries`, `useAutoScanner`, `usePriceAlertWatcher`, `useWhaleStream`, `useWhaleSetupGuard`, `useCloudSync`, `usePwaInstall`).
- `src/store/` — State lokal ter-persist via **Zustand `persist`** (`localStorage`) pada `useAppStore`, `useTradingStore`, `usePortfolioStore`, dan `useSettingsStore`.
- `scripts/cloud-scanner.ts` — Runner Node.js headless untuk Cloud Auto-Scanner 24/7.

---

## Menjalankan Web App & Verifikasi Lokal

```bash
# 1. Instal dependensi
npm install

# 2. (Opsional) Salin environment variables
cp .env.example .env

# 3. Jalankan development server
npm run dev

# 4. Verifikasi TypeScript, Lint (oxlint), Unit Test (Vitest), & Build Produksi (dist/)
npm run typecheck
npm run lint
npm run test
npm run build
```

> Semua variabel environment client memakai prefix `VITE_` (lihat [`.env.example`](./.env.example)). Jika API key belum diisi atau API publik terkena rate-limit, aplikasi otomatis beralih ke fallback data tanpa crash.

---

## Cara Build Android APK via Capacitor

Proyek sudah dilengkapi [`capacitor.config.ts`](./capacitor.config.ts) (`webDir: 'dist'`), `viewport-fit=cover`, dan dukungan `env(safe-area-inset-bottom)` pada Bottom Navigation Bar.

### Prasyarat
- Node.js 20+
- Java JDK 17+ & Android SDK (Android Studio)

### Langkah Build APK

```bash
# 1. Instal paket Capacitor Android (cukup sekali)
npm install @capacitor/core @capacitor/android
npm install -D @capacitor/cli

# 2. Build SPA statis terlebih dahulu
npm run build

# 3. Tambahkan platform Android (cukup sekali)
npm run cap:add:android

# 4. Sinkronkan bundle dist/ ke project Android
npm run build:android

# 5a. Buka di Android Studio untuk build / signing APK atau AAB
npm run cap:open:android

# 5b. Atau compile Debug APK langsung via Gradle CLI
cd android && ./gradlew assembleDebug
# Output APK: android/app/build/outputs/apk/debug/app-debug.apk
```

---

## Cloud Auto-Scanner 24/7 via GitHub Actions

Selain berjalan di browser saat tab terbuka, proyek ini sudah menyertakan workflow **GitHub Actions** ([`.github/workflows/cloud-scanner.yml`](./.github/workflows/cloud-scanner.yml)) yang menjalankan [`scripts/cloud-scanner.ts`](./scripts/cloud-scanner.ts) (`npm run scanner:cloud`) setiap **30 menit** secara gratis 24/7:

1. **Sinkronisasi State via Private GitHub Gist**: Cloud scanner membaca `cryptopulse-sync.json` dari Private Gist Anda untuk mengambil konfigurasi scanner, Price Alerts, watchlist, setup jurnal, holding Spot, dan dompet whale yang dipantau, lalu menulis kembali cooldown/log agar sinkron dengan aplikasi web/mobile.
2. **Pemindaian Terpadu per Siklus**:
   - Evaluasi **Price Alerts** real-time
   - **Futures Pro** & **Spot 100-Coin Funnel** (terkirim dalam 1 digest rapi jika ada sinyal lolos filter & cooldown)
   - **On-Chain Spot Whale Accumulation** (`≥$350K` dalam 24 jam)
   - **Whale Setup Guard** & pergerakan besar **Hyperliquid Whale**
   - **Morning & Evening Executive Briefing** otomatis (`07:00` & `19:00` WIB)
3. **Konfigurasi GitHub Repository Secrets**:
   - `TELEGRAM_BOT_TOKEN`
   - `TELEGRAM_CHAT_ID`
   - `SYNC_GIST_TOKEN` (GitHub Personal Access Token dengan scope `gist`)
   - `SYNC_GIST_ID` *(opsional — otomatis mendeteksi Gist `cryptopulse-sync.json` jika dikosongkan)*

Deploy web statis ke **GitHub Pages** juga sudah terotomasi melalui [`.github/workflows/deploy-pages.yml`](./.github/workflows/deploy-pages.yml) setiap push ke branch `main`.
