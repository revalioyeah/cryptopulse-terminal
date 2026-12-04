# Riwayat Sesi & Daftar Gotchas (Nov–Des 2026)

Dokumen ini mencatat milestone commit utama dari sesi pengembangan sebelumnya serta **bug/gotcha teknis nyata** yang sudah ditemukan dan diperbaiki agar tidak terulang di sesi berikutnya.

---

## 1. Ringkasan Milestone Commit (`94037e3` → `646c9f0`)

- **27 Nov (`94037e3` – `dedc784`):** Build awal CryptoPulse Terminal SPA + GitHub Pages deploy, pemisahan ketat list koin Spot vs Futures, Telegram Chat ID auto-detect, Macro Calendar 2026–2027, SMC Limit POI (OB/FVG/OTE/Sweep), dan Mobile PWA.
- **28 Nov (`9a5d61d` – `50d9b14`):** Cloud Gist Auto-Sync (auto-discover Gist ID + smart merge), 24/7 Cloud Auto-Scanner (GitHub Actions cron 30m), 8-Layer Institutional Futures Pro Scanner, Backtest Walk-Forward 70/30 OOS + Partial TP1+BE, On-Chain Spot Whale + Hyperliquid Whale Tracker, Whale Scanner Confluence, Monthly PnL Calendar & CSV Export, Global Bahasa Gampang Mode.
- **29 Nov (`c10bfb9` – `3d6b1ff`):** Overhaul Telegram anti-spam (3-layer lock + transport dedupe), Active Setup Chart Lines, Live News Sentiment, Multi-Chain DEX Radar, Vitest suite, Rekomendasi Alokasi Spot %, 1-Click Spot Journal -> Portfolio Sync, Head-to-Head 2-Coin Comparison, Portfolio Privacy Mode, Whale Setup Guard, Full UI/UX Mobile Overhaul (`Ctrl+K` Command Palette, Event Agenda MacroCalendar), dan Bitget CORS live failover untuk daftar koin lengkap.
- **30 Nov (`9a97b53` – `c3a3be8`):** Bahasa Gampang Whale Page, Anti-Wick SL & Correlation Guardrail, Coin Analysis Decision Gate + Regime-Aware Spot DCA + EMA200 Backtest, dan `CoinLogo.tsx` (Binance CDN → spothq → inisial berwarna) di seluruh aplikasi.
- **1 Des (`e83eae9` – `86a0a78`):**
  - `e83eae9` & `a6120a8`: Multi-Chain Whale Wallet Inspector & Radar (ETH, AVAX, HyperEVM, HyperCore, OP, L2) + deteksi delta saldo otomatis + seed dompet `0xEf1Ca39Ed10254809E5E37C4c065FECf5f7c60E4`.
  - `48eadd6`: Ekspansi 17 kontrak token ERC-20 Ethereum + 4 Avalanche hot wallets + Katalog Whale terverifikasi.
  - `3289533`: Perbaikan bug R:R TP1/TP2/TP3 Futures (`FET` case) di `setupAdvisor.ts`, `FuturesSetupForm.tsx`, `scannerEngine.ts`, `AutoSignalBotPanel.tsx`, dan `telegramFormatters.ts`.
  - `30bdd81`: Tracking BNB Chain (BSC) BEP-20 & token DEX non-Binance (NodeReal + DexScreener + Rabby L2), diverifikasi live pada `0xb50929a1973Ef2Ff134E361e42c022dc7535e57c`.
  - `16be827`: Whale Auto-Discovery Engine (Fresh Wallet, Multi-Chain, BSC DEX net-buyer, anti-bot EOA).
  - `86a0a78`: Penyederhanaan **1. Spot Bandar** jadi 3 sub-tab rapi + pengetatan filter khusus whale akumulasi besar.
- **4 Des (`f6fd1de` – `646c9f0`):**
  - `f6fd1de`: Upgrade `ActiveSetupJournal.tsx` & `FuturesSetupForm.tsx` (setup journal strategy, fee-aware PnL di `riskCalc.ts`, serta 0 warning `oxlint` di seluruh repo).
  - `646c9f0`: PWA `public/sw.js` & `src/main.tsx` bypass HTTP cache untuk navigasi HTML dan pembaruan service worker agar deploy terbaru langsung aktif.

---

## 2. Daftar Gotchas & Perbaikan Wajib Diingat

### A. API, CORS & Rate-Limit
1. **Binance CORS / Geo-block Failover (`binanceAdapter.ts`):**
   - Beberapa jaringan user bisa memblokir sebagian endpoint Binance. Tetap pertahankan failover ke Bitget CORS live + persistensi `lastLiveCoins` di `useAppStore.ts` agar daftar koin tidak pernah tertimpa mock list kecil.
2. **Rabby API `429 Too Many Requests` (`whaleWalletInspector.ts`):**
   - Jangan memanggil `api.rabby.io` secara paralel brutal untuk semua chain. Lewati chain yang sudah di-cover native (`eth`, `bsc`, `op`, `avax`, `hyper`), gunakan antrean sopan, dan **JANGAN pernah menyimpan `[]` ke cache saat mendapat HTTP 429**.
3. **NodeReal BSC `tokenDecimals` Berbentuk Hex (`whaleWalletInspector.ts`, `whaleDiscoveryEngine.ts`):**
   - `nr_getTokenHoldings` dan `nr_getAssetTransfers` mengembalikan desimal dalam string hex seperti `"0x12"` (18). Memakai `parseInt('0x12', 10)` akan menghasilkan `0` dan merusak saldo! Selalu gunakan helper `parseHexOrDecInt`.
4. **GeckoTerminal BSC Trades Mengandung Bot Arbitrase & Hot Wallet Exchange (`whaleDiscoveryEngine.ts`):**
   - Selalu cek `eth_getCode === '0x'` (wajib EOA), batas atas `nonce <= 10_000` (membuang exchange hot wallet & bot frekuensi tinggi), dan rasio `buyUsd >= sellUsd * 3` (membuang wash-trader/arb bot). Beri jeda ~260ms antar pool agar tidak kena rate-limit 429.

### B. Mesin Setup Futures & UI State
5. **Race Condition Overwrite di `FuturesSetupForm.tsx`:**
   - Saat user membuka draft sinyal dari Scanner/Auto-Signal Bot, candle yang selesai dimuat belakangan sempat menimpa harga `entry/SL/TP` draft. Pertahankan guard `draftAppliedForSymbolRef` dan jangkar perhitungan pada `avgEntry` (bukan `entry1`), serta tampilkan Gross R:R di samping Net R:R.
6. **Quick Search Auto-Clear (`QuickSearchModal.tsx`):**
   - Jangan reset input pencarian saat ticker harga live update; pastikan state query terisolasi dari live price rerender.
7. **`oxlint` `react(only-export-components)` (`CoinLogo.tsx`):**
   - Biarkan helper internal seperti `normalizeLogoBase` tetap module-private (jangan di-export dari file komponen React).

---

## 3. Alamat Whale Uji & Sumber Jurnal

- **Dompet Uji Multi-Chain:** `0xEf1Ca39Ed10254809E5E37C4c065FECf5f7c60E4` (ONDO di Ethereum, AVAX di Avalanche, HYPE di HyperEVM).
- **Dompet Uji BSC DEX Non-Binance:** `0xb50929a1973Ef2Ff134E361e42c022dc7535e57c` (BEP-20 DEX token + USDT di BNB Chain).
- **Jurnal Trading:**
  - Google Drive Folder: `CryptoPulse/` (`1hH1sP-vKUiHECWoT0cMNq9FGBljs8VEF`).
  - Google Sheets: `Crypto Journal (Upgraded)` (`1eGrspgU7_GA7p4os0r-oH-JLXhHSJXwp20BUIy4KTAY`, update terakhir 27 Nov 2026: 43 trade, +\$152.83 realized, 63.2% WR).
  - CSV Export terakhir dari app: `cryptopulse-jurnal-2026-11-30.csv` (30 Nov 2026). Untuk evaluasi transaksi terbaru dari web app, minta user ekspor CSV di halaman **Setup & Jurnal** atau unggah ke folder Drive `CryptoPulse/`.
