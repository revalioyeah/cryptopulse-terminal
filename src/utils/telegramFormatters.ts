import type {
  AutoSignalLog,
  GeneralHlWhaleMove,
  OnChainSpotWhaleEvent,
  PriceAlert,
  SpotSetup,
  TradeSetup,
  WhaleSetupAlert,
} from '../types';
import { formatCompactUsd, formatPrice, formatUsd } from './format';

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

/**
 * 1. Setup Futures — ringkas 6 baris, langsung ke angka inti
 */
export function formatFuturesSetupTelegram(setup: TradeSetup): string {
  const emoji = setup.direction === 'LONG' ? '🟢' : '🔴';
  const tp1 = setup.takeProfits[0]?.price;
  const tp2 = setup.takeProfits[1]?.price;
  const tp3 = setup.takeProfits[2]?.price;
  const tpLine = [
    tp1 ? `TP1 <code>${formatPrice(tp1)}</code>` : '',
    tp2 ? `TP2 <code>${formatPrice(tp2)}</code>` : '',
    tp3 ? `TP3 <code>${formatPrice(tp3)}</code>` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  return [
    `${emoji} <b>${escapeHtml(setup.baseAsset)}/USDT · ${setup.direction} ${setup.leverage}x</b> (${setup.timeframe.toUpperCase()})`,
    `Entry: <code>${formatPrice(setup.avgEntry)}</code> | SL: <code>${formatPrice(setup.stopLoss)}</code>`,
    tpLine,
    `Risk: <code>${formatUsd(setup.riskAmountUsdt)}</code> (${setup.riskPercent}%) · R:R <code>1:${setup.rrTp2.toFixed(1)}</code> · ${setup.btcBetaAligned ? 'Searah BTC' : 'Lawan BTC'}`,
    setup.notes ? `<i>${escapeHtml(setup.notes.slice(0, 90))}</i>` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * 2. Setup Spot DCA — ringkas 6 baris
 */
export function formatSpotSetupTelegram(setup: SpotSetup): string {
  const layers = setup.layers
    .map((l) => `L${l.layer} <code>${formatPrice(l.price)}</code>`)
    .join(' · ');

  return [
    `🟡 <b>SPOT DCA · ${escapeHtml(setup.baseAsset)}/USDT</b> (${setup.qualityScore}/100 · ${escapeHtml(setup.tier)})`,
    `Beli 3-Layer (${formatUsd(setup.budgetUsdt)}): ${layers}`,
    `Avg: <code>${formatPrice(setup.projectedAvgEntry)}</code>`,
    `TP1 <code>${formatPrice(setup.tp1)}</code> · TP2 <code>${formatPrice(setup.tp2)}</code> (jual ${setup.sellPercentAtTp2ForBreakEven.toFixed(0)}% balik modal) · TP3 <code>${formatPrice(setup.tp3)}</code>`,
  ].join('\n');
}

/**
 * 3A. Auto-Scanner Sinyal Tunggal — ringkas, rapi, 5–6 baris tanpa dinding teks
 */
export function formatAutoScannerTelegram(log: AutoSignalLog): string {
  const icon = log.direction === 'SHORT' ? '🔴' : log.direction === 'ACCUMULATE' ? '🟡' : '🟢';
  const tfTag = log.mode === 'FUTURES' ? ` (${(log.timeframe ?? '1h').toUpperCase()})` : ' (SPOT DCA)';
  const whaleTag = log.whaleNote ? ` · ${escapeHtml(log.whaleNote)}` : '';
  const aiBadge = log.aiTopPick
    ? ` · ✨ AI #${log.aiTopPickRank ?? 1}`
    : '';
  const aiLine = log.aiReason
    ? `✨ <i>AI: ${escapeHtml(log.aiReason.slice(0, 120))}</i>`
    : '';

  if (log.mode === 'SPOT_DCA') {
    return [
      `${icon} <b>${escapeHtml(log.baseAsset)}/USDT · SPOT DCA${aiBadge}</b>`,
      `Skor: <b>${escapeHtml(log.scoreOrGrade)}</b>${whaleTag}`,
      `Avg DCA: <code>${formatPrice(log.entryPrice)}</code> | TP2: <code>${formatPrice(log.takeProfit ?? log.entryPrice)}</code>`,
      log.recommendedAllocNote ? `🎯 ${escapeHtml(log.recommendedAllocNote)}` : '',
      aiLine,
      `<i>Aksi: Cicil 3-Layer DCA · Jual sebagian di TP2 agar modal kembali 100%.</i>`,
    ]
      .filter(Boolean)
      .join('\n');
  }

  const entryStr = log.entry2
    ? `<code>${formatPrice(log.entryPrice)}</code> – <code>${formatPrice(log.entry3 ?? log.entry2)}</code>${log.avgEntry ? ` (Avg <code>${formatPrice(log.avgEntry)}</code>)` : ''}`
    : `<code>${formatPrice(log.entryPrice)}</code>`;

  const slTpParts = [
    log.stopLoss ? `SL <code>${formatPrice(log.stopLoss)}</code>` : '',
    log.tp1
      ? `TP1 <code>${formatPrice(log.tp1)}</code>${log.rrTp1 ? ` (1:${log.rrTp1.toFixed(1)})` : ''}`
      : '',
    log.takeProfit
      ? `TP2 <code>${formatPrice(log.takeProfit)}</code>${log.rrRatio ? ` (1:${log.rrRatio.toFixed(1)})` : ''}`
      : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const extraWarn = [
    log.oosVerdict === 'LIMITED' ? '⚠️ OOS Terbatas (disarankan risk 0.5%)' : '',
    log.regimeWarning ? `⚠️ ${escapeHtml(log.regimeWarning)}` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  return [
    `${icon} <b>${escapeHtml(log.baseAsset)}/USDT · ${log.direction}${tfTag}${aiBadge}</b>`,
    `<b>${escapeHtml(log.scoreOrGrade)}</b>${whaleTag}`,
    `Entry${log.poiLabel ? ` (${escapeHtml(log.poiLabel)})` : ''}: ${entryStr}`,
    slTpParts,
    aiLine,
    extraWarn ? `<i>${extraWarn}</i>` : '',
    `<i>Aksi: Pasang Limit POI (risk ${log.oosVerdict === 'LIMITED' ? '0.5%' : '1%'}) · Ambil 40% di TP1 lalu geser SL ke BE.</i>`,
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * 3B. Bundled Digest Auto-Scanner — menggabungkan beberapa sinyal dalam 1 siklus
 * menjadi 1 pesan rapi agar Telegram TIDAK spam beberapa chat berturut-turut!
 */
export function formatAutoScannerDigestTelegram(logs: AutoSignalLog[]): string {
  if (logs.length === 0) return '';
  if (logs.length === 1) return formatAutoScannerTelegram(logs[0]);

  const futures = logs.filter((l) => l.mode === 'FUTURES').slice(0, 3);
  const spots = logs.filter((l) => l.mode === 'SPOT_DCA').slice(0, 3);
  const lines: string[] = [`⚡ <b>SINYAL BARU CRYPTOPULSE (${futures.length + spots.length})</b>`];

  if (futures.length > 0) {
    lines.push('', '<b>Futures Pro (Limit POI · Risk 1%):</b>');
    for (const f of futures) {
      const icon = f.direction === 'SHORT' ? '🔴' : '🟢';
      const whale = f.whaleAligned === 'ALIGNED' ? ' 🐋' : '';
      const aiTag = f.aiTopPick ? ` ✨AI#${f.aiTopPickRank ?? 1}` : '';
      const rr = f.rrRatio ? ` (1:${f.rrRatio.toFixed(1)})` : '';
      lines.push(
        `${icon} <b>${escapeHtml(f.baseAsset)} ${f.direction}</b>${whale}${aiTag} · ${escapeHtml(f.scoreOrGrade)}`,
        `   Entry <code>${formatPrice(f.entryPrice)}</code> · SL <code>${formatPrice(f.stopLoss ?? 0)}</code> · TP <code>${formatPrice(f.takeProfit ?? 0)}</code>${rr}`,
      );
    }
  }

  if (spots.length > 0) {
    lines.push('', '<b>Spot DCA (Cicil 3-Layer · TP2 Balik Modal):</b>');
    for (const s of spots) {
      const bandar = s.whaleNote ? ' 💰' : '';
      const aiTag = s.aiTopPick ? ` ✨AI#${s.aiTopPickRank ?? 1}` : '';
      const alloc = s.recommendedAllocNote ? ` · ${escapeHtml(s.recommendedAllocNote)}` : '';
      lines.push(
        `🟡 <b>${escapeHtml(s.baseAsset)}</b>${bandar}${aiTag} · ${escapeHtml(s.scoreOrGrade)}${alloc}`,
        `   Avg DCA <code>${formatPrice(s.entryPrice)}</code> · TP2 <code>${formatPrice(s.takeProfit ?? s.entryPrice)}</code>`,
      );
    }
  }

  return lines.join('\n');
}

/**
 * 4. Price Alert — ringkas 4 baris
 */
export function formatPriceAlertTelegram(alert: PriceAlert, livePrice: number): string {
  const dirText = alert.condition === 'ABOVE' ? '≥' : '≤';
  const icon = alert.condition === 'ABOVE' ? '🚀' : '📉';

  return [
    `${icon} <b>PRICE ALERT · ${escapeHtml(alert.symbol)}</b>`,
    `Target ${dirText} <code>${formatPrice(alert.targetPrice)}</code> · Live: <b><code>${formatPrice(livePrice)}</code></b>`,
    alert.note ? `<i>${escapeHtml(alert.note)}</i>` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * 5. On-Chain Spot Whale — ringkas 5 baris, jelas tanpa ribet
 */
export function formatSpotWhaleAccumulationTelegram(ev: OnChainSpotWhaleEvent): string {
  const isAcc = ev.flow === 'ACCUMULATION';
  const icon = isAcc ? '💰' : '🔴';
  const title = isAcc ? 'BANDAR AKUMULASI SPOT' : 'WHALE DEPOSIT KE BURSA';

  return [
    `${icon} <b>${title} · $${escapeHtml(ev.baseAsset)}</b>`,
    `Nilai: <b>${escapeHtml(formatCompactUsd(ev.amountUsd))}</b> via ${escapeHtml(ev.exchangeLabel)}`,
    `Area Beli: <code>${formatPrice(ev.estimatedPriceLow)} – ${formatPrice(ev.estimatedPriceHigh)}</code> (Live <code>${formatPrice(ev.livePrice)}</code>)`,
    `Dompet: <code>${ev.whaleAddress.slice(0, 8)}...${ev.whaleAddress.slice(-4)}</code> · <a href="${ev.arkhamAddressUrl}">Arkham</a> · <a href="${ev.etherscanTxUrl}">Tx</a>`,
  ].join('\n');
}

/**
 * 6. Whale Setup Guard — Alert khusus saat Whale Futures Open / Close / Flip / Pangkas
 *    pada koin yang sama dengan Jurnal Futures/Spot aktif atau Holding Portofolio Anda.
 */
export function formatWhaleSetupGuardTelegram(alerts: WhaleSetupAlert[]): string {
  if (alerts.length === 0) return '';
  const items = alerts.slice(0, 4);
  const headerIcon = items.some((a) => a.severity === 'HIGH') ? '🚨' : '🐋';
  const lines: string[] = [
    `${headerIcon} <b>WHALE GUARD · SETUP ANDA (${items.length})</b>`,
  ];

  for (const a of items) {
    const badge =
      a.relation === 'CLOSE_SAME_SIDE'
        ? '🚨'
        : a.relation === 'OPEN_OPPOSITE_SIDE'
          ? '⚠️'
          : a.relation === 'OPEN_SAME_SIDE'
            ? '🟢'
            : '💡';

    const actionText =
      a.action === 'CLOSE'
        ? `TUTUP ${a.whaleDirection}`
        : a.action === 'TRIM'
          ? `PANGKAS ${a.whaleDirection} ≥60%`
          : a.action === 'FLIP'
            ? `BALIK ${a.prevDirection ?? ''}→${a.whaleDirection}`
            : `BUKA ${a.whaleDirection}`;

    const sizeDetail =
      a.action === 'TRIM' && a.prevNotionalUsd
        ? `${formatCompactUsd(a.prevNotionalUsd)} → <b>${formatCompactUsd(a.notionalUsd)}</b>`
        : a.action === 'CLOSE'
          ? `Nilai ditutup <b>${formatCompactUsd(a.notionalUsd)}</b>`
          : `Nilai <b>${formatCompactUsd(a.notionalUsd)}</b>${a.leverage ? ` (${a.leverage}x)` : ''} @ <code>${formatPrice(a.entryPx)}</code>`;

    lines.push(
      '',
      `${badge} <b>${escapeHtml(a.coin)} · Whale ${actionText}</b> (Anda: ${escapeHtml(a.userContextLabel)})`,
      `   ${sizeDetail} · ${escapeHtml(a.whaleLabel)}`,
      `   <i>Aksi: ${escapeHtml(a.actionAdvice)}</i>`,
    );
  }

  return lines.join('\n');
}

/**
 * 7. Gerakan Umum Mega Whale Hyperliquid (koin di luar setup aktif) — 1 pesan ringkas.
 */
export function formatGeneralHlWhaleMovesTelegram(moves: GeneralHlWhaleMove[]): string {
  if (moves.length === 0) return '';
  const lines: string[] = ['🐋 <b>GERAKAN WHALE HYPERLIQUID</b>'];
  for (const m of moves.slice(0, 3)) {
    const tag =
      m.action === 'FLIP'
        ? `🔄 Balik ${m.prevDirection ?? ''}→${m.direction}`
        : m.action === 'CLOSE'
          ? `🏁 Tutup ${m.direction}`
          : `🐋 Buka ${m.direction}`;
    const lev = m.leverage ? ` ${m.leverage}x` : '';
    const entry = m.action === 'CLOSE' ? '' : ` @ <code>${formatPrice(m.entryPx)}</code>`;
    lines.push(
      `• <b>${escapeHtml(m.coin)}</b> ${tag}${lev} · <b>${formatCompactUsd(m.notionalUsd)}</b>${entry} (${escapeHtml(m.whaleLabel)})`,
    );
  }
  return lines.join('\n');
}

