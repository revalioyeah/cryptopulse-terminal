import type { ActivityLog, SpotSetup, TradeSetup } from '../types';

function csvEscape(value: string | number | undefined | null): string {
  if (value === undefined || value === null) return '';
  const str = String(value);
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replaceAll('"', '""')}"`;
  }
  return str;
}

function formatIsoDate(ts: number): string {
  try {
    return new Date(ts).toISOString().replace('T', ' ').slice(0, 19);
  } catch {
    return '';
  }
}

function triggerCsvDownload(filename: string, rows: Array<Array<string | number>>): void {
  // Prepend UTF-8 BOM so Microsoft Excel on Windows/Mac renders Indonesian text & columns cleanly
  const csvBody = rows.map((row) => row.map(csvEscape).join(',')).join('\r\n');
  const blob = new Blob([`\uFEFF${csvBody}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * Ekspor seluruh Jurnal Setup Futures, Rencana Spot DCA, dan Riwayat Transaksi/TP ke 1 file CSV siap buka di Excel.
 */
export function exportTradingJournalCsv(params: {
  futuresSetups: TradeSetup[];
  spotSetups: SpotSetup[];
  activityLogs: ActivityLog[];
}): number {
  const { futuresSetups, spotSetups, activityLogs } = params;
  const rows: Array<Array<string | number>> = [
    [
      'Tipe',
      'Tanggal (UTC)',
      'Pair',
      'Arah / Aksi',
      'Status / Tier',
      'Entry / Harga',
      'Stop Loss',
      'TP1',
      'TP2',
      'TP3',
      'Ukuran / Budget (USDT)',
      'Risiko (USDT)',
      'Leverage',
      'Realized PnL (USDT)',
      'Catatan',
    ],
  ];

  for (const s of futuresSetups) {
    rows.push([
      'FUTURES_SETUP',
      formatIsoDate(s.closedAt ?? s.createdAt),
      s.symbol,
      s.direction,
      s.status,
      s.avgEntry,
      s.stopLoss,
      s.takeProfits[0]?.price ?? '',
      s.takeProfits[1]?.price ?? '',
      s.takeProfits[2]?.price ?? '',
      s.positionSizeUsdt.toFixed(2),
      s.riskAmountUsdt.toFixed(2),
      `${s.leverage}x`,
      s.realizedPnlUsdt !== undefined ? s.realizedPnlUsdt.toFixed(2) : '',
      s.notes,
    ]);
  }

  for (const s of spotSetups) {
    rows.push([
      'SPOT_DCA_SETUP',
      formatIsoDate(s.closedAt ?? s.createdAt),
      s.symbol,
      'ACCUMULATE',
      `${s.status} (${s.tier} ${s.qualityScore}/100)`,
      s.projectedAvgEntry,
      '',
      s.tp1,
      s.tp2,
      s.tp3,
      s.budgetUsdt.toFixed(2),
      '0',
      '1x',
      '',
      s.notes,
    ]);
  }

  for (const l of activityLogs) {
    rows.push([
      `LOG_${l.category}`,
      formatIsoDate(l.timestamp),
      l.symbol ?? 'USDT',
      l.action,
      l.category,
      l.price ?? '',
      '',
      '',
      '',
      '',
      l.amountUsdt.toFixed(2),
      '',
      '',
      l.pnlUsdt !== undefined ? l.pnlUsdt.toFixed(2) : '',
      l.note,
    ]);
  }

  const today = new Date().toISOString().slice(0, 10);
  triggerCsvDownload(`cryptopulse-jurnal-${today}.csv`, rows);
  return rows.length - 1;
}
