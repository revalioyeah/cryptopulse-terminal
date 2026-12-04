---
name: cryptopulse-workflow
description: Workflow pengembangan, arsitektur, aturan kode ketat, checklist deploy GitHub Pages, dan panduan operasional (Info Bandar, Futures/Spot Setup, Evaluasi Jurnal) untuk project CryptoPulse Terminal. Gunakan saat melanjutkan pengembangan, debugging, audit, atau evaluasi jurnal di repo cryptopulse-terminal.
---

# CryptoPulse Terminal — Project Workflow & Handoff

Skill/workflow lokal ini merangkum seluruh konteks, keputusan desain, aturan kode, gotchas API, dan alur deploy dari sesi pengembangan **CryptoPulse Terminal** (Nov–Des 2026) agar sesi baru bisa langsung lanjut tanpa kehilangan konteks.

## 1. Identitas & Sumber Daya Project

- **Repository:** `revalioyeah/cryptopulse-terminal` (branch produksi: `main`)
- **Live App (GitHub Pages):** https://revalioyeah.github.io/cryptopulse-terminal/
- **Google Drive Project Folder:** `CryptoPulse/` (`id: 1hH1sP-vKUiHECWoT0cMNq9FGBljs8VEF`)
- **Google Sheets Jurnal Terakhir:** `Crypto Journal (Upgraded)` (`id: 1eGrspgU7_GA7p4os0r-oH-JLXhHSJXwp20BUIy4KTAY`)
- **Stack:** React 19, Vite 8, TypeScript 7 (Strict), Tailwind CSS v4, Zustand (persisted `localStorage` + GitHub Private Gist Cloud Sync), TanStack Query v5, `lightweight-charts` v5, `lucide-react`, Vitest, `oxlint`, Capacitor (Android-ready SPA).

> Untuk detail modul lengkap dan daftar gotchas API/bug yang pernah diselesaikan, baca file referensi:
> - `references/architecture.md`
> - `references/session-history-and-gotchas.md`

---

## 2. Preferensi User & Gaya Komunikasi

1. **Bahasa:** Bahasa Indonesia ringkas, jelas, dan **Bahasa Gampang** untuk label UI trader (hindari jargon mentah tanpa penjelasan singkat).
2. **Format Markdown:** Selalu escape simbol dolar literal sebagai `\$` di dalam prosa (atau bungkus dalam backticks) agar KaTeX tidak salah render.
3. **Preview & Verifikasi:**
   - **JANGAN** mengarahkan user membuka `localhost` (VM berjalan remote).
   - Setiap perubahan kode wajib di-push ke `main`, pantau GitHub Actions `deploy-pages.yml` sampai `conclusion: "success"`, lalu arahkan user membuka https://revalioyeah.github.io/cryptopulse-terminal/ dan hard refresh (`Ctrl + F5`).
4. **Desain UI:** Rapi, minimalis, anti-tumpuk (gunakan sub-tab daripada menumpuk banyak panel vertikal), bebas overflow horizontal di layar mobile (`390px`), dan selalu pakai `CoinLogo` untuk ikon koin.

---

## 3. Aturan Kode Ketat (Wajib Dipatuhi)

- **TypeScript 7 Strict (`tsconfig.app.json`):**
  - `verbatimModuleSyntax: true` → wajib pakai `import type` untuk impor tipe.
  - `erasableSyntaxOnly: true` → **dilarang** memakai TypeScript `enum` (gunakan union type atau `as const`).
  - `noUnusedLocals` & `noUnusedParameters` aktif → bersihkan semua variabel/impor tidak terpakai.
- **Adapter Isolation:** **Dilarang** memanggil `fetch(...)` atau `new WebSocket(...)` langsung di dalam `src/components/**` atau `src/pages/**`. Semua panggilan jaringan wajib lewat `src/services/adapters/`.
- **Tipografi Angka:** Semua harga, persentase, PnL, saldo, dan R:R wajib memakai class `font-mono tabular-nums`.
- **Modal & Notifikasi:** **Dilarang** memakai `window.alert`, `window.confirm`, atau `window.prompt`. Gunakan `ConfirmModal` dan `useAppStore().pushToast(...)`.
- **Lint & Komponen:** Patuhi `oxlint` (termasuk `react(only-export-components)` — jangan export helper non-komponen dari file komponen UI seperti `CoinLogo.tsx`).
- **Keamanan:** Jangan pernah menyimpan token/API key pribadi di repo, workflow, atau skrip. Semua endpoint on-chain client-side harus gratis dan terverifikasi CORS.

---

## 4. Alur Standar Pengembangan & Deploy

Ikuti urutan ini setiap kali menambah fitur atau memperbaiki bug:

1. **Inspeksi:** Baca file target + cek `references/architecture.md` & `references/session-history-and-gotchas.md` agar tidak mengulang bug/gotcha API lama.
2. **Implementasi:** Edit kode sesuai aturan ketat di Bagian 3. Jika menyentuh mesin sinyal/setup/risk (`setupAdvisor.ts`, `backtestEngine.ts`, `riskCalc.ts`, `scannerEngine.ts`), tambahkan/perbarui unit test di `src/services/__tests__/tradingEngine.test.ts`.
3. **Verifikasi Wajib (0 error, 0 warning):**
   ```bash
   npm run typecheck
   npx oxlint <file_yang_diubah>
   npm run test
   npm run build
   ```
4. **Commit & Push ke `main`:**
   ```bash
   git status -s
   git add <file_yang_diubah>
   git commit -m "feat/fix(<scope>): deskripsi singkat"
   git push origin main
   ```
5. **Konfirmasi Live Deploy GitHub Pages:**
   ```bash
   RUN_ID=$(gh run list --workflow=deploy-pages.yml --limit 1 --json databaseId --jq '.[0].databaseId')
   gh run watch "$RUN_ID" --exit-status
   gh run view "$RUN_ID" --json status,conclusion,headSha,url
   ```
   Pastikan `"conclusion": "success"` sebelum melaporkan selesai ke user.

---

## 5. Workflow Operasional Khusus

### A. Upgrade / Debug Info Bandar (Whale Radar)
- Komponen utama: `src/pages/WhaleActivityPage.tsx`, `src/components/whale/SpotAccumulationPanel.tsx`, `src/components/whale/WhaleWalletInspectorCard.tsx`, `src/components/whale/HyperliquidWhalePanel.tsx`, `src/components/whale/MultiChainDexRadarCard.tsx`.
- Adapter utama: `src/services/adapters/whaleDiscoveryEngine.ts`, `src/services/adapters/whaleWalletInspector.ts`, `src/services/adapters/onChainSpotWhaleAdapter.ts`.
- Jaga prinsip tampilan **Spot Bandar (3 Sub-Tab)**:
  1. `Akumulasi Besar` (default: Top max 6 kartu whale + strip Top 4 koin + feed transaksi default `≥$150K`).
  2. `Pantau & Cek Dompet` (Watchlist multi-chain, input `0x…`/URL Arkham, katalog whale, delta saldo).
  3. `Radar DEX Tren` (L2 & Solana DEX flow).
- Selalu pertahankan filter anti-bot: hanya EOA (`eth_getCode === '0x'`), `nonce <= 10_000`, dan ambang akumulasi besar per chain.

### B. Upgrade / Debug Setup Futures & R:R Ladder
- File terkait: `src/services/setupAdvisor.ts`, `src/services/scannerEngine.ts`, `src/components/setup/FuturesSetupForm.tsx`, `src/utils/telegramFormatters.ts`, `src/services/__tests__/tradingEngine.test.ts`.
- Aturan wajib R:R Futures:
  - SL harus melewati `entry3` (bukan di antara entry).
  - Ladder monoton ketat berbasis `avgEntry`: `TP1 >= 1.50R`, `TP2 >= max(TP1 + 0.85R, 2.50R)`, `TP3 >= max(TP2 + 1.10R, 3.60R)`.
  - Jaga `draftAppliedForSymbolRef` di `FuturesSetupForm.tsx` agar load candle tidak menimpa draft signal dari Scanner/Telegram.

### C. Cek & Evaluasi Update Jurnal Trading
1. **Cek Google Drive (readonly dulu):**
   ```bash
   gdrive auth status
   gdrive readonly ls 1hH1sP-vKUiHECWoT0cMNq9FGBljs8VEF --json
   gdrive readonly search --name-contains "Crypto" --json
   ```
   Jika ada spreadsheet jurnal yang di-update, ekspor dengan:
   ```bash
   gdrive readonly export <FILE_ID> /tmp/journal.xlsx --format xlsx
   ```
   (Jangan gunakan CLI `gsheets` kecuali plugin `gsheets` terhubung; parsing `.xlsx` bisa dilakukan lokal dengan Python `zipfile` + `xml.etree.ElementTree`, lalu hapus file `/tmp` setelah selesai).
2. **Cek Upload Lokal:** Periksa `/home/antigravity/upload/` untuk file CSV hasil ekspor `ActiveSetupJournal.tsx` (misal `cryptopulse-jurnal-YYYY-MM-DD.csv`).
3. **Catatan Sinkronisasi:** Data jurnal di web CryptoPulse Terminal disimpan lokal di browser (`localStorage`) dan/atau GitHub Private Gist milik user — tidak otomatis terbaca dari VM tanpa ekspor CSV/Backup JSON dari user atau upload ke folder Drive `CryptoPulse/`.
