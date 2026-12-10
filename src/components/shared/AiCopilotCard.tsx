import { useState } from 'react';
import { ArrowUpRight, RefreshCw, Settings2, Sparkles } from 'lucide-react';
import type { AiCopilotResponse } from '../../services/adapters/aiCopilotAdapter';
import { useAppStore } from '../../store/useAppStore';
import { useSettingsStore } from '../../store/useSettingsStore';

interface AiCopilotCardProps {
  title: string;
  subtitle: string;
  buttonLabel?: string;
  contextKey: string;
  compact?: boolean;
  onRun: (
    forceRefresh: boolean,
  ) => Promise<{ ok: true; result: AiCopilotResponse } | { ok: false; error: string }>;
  onSelectPickSymbol?: (symbol: string) => void;
}

export function AiCopilotCard({
  title,
  subtitle,
  buttonLabel = 'Analisa AI',
  contextKey,
  compact = false,
  onRun,
  onSelectPickSymbol,
}: AiCopilotCardProps) {
  const aiNewsConfig = useSettingsStore((s) => s.aiNewsConfig);
  const openSettingsModal = useAppStore((s) => s.openSettingsModal);
  const pushToast = useAppStore((s) => s.pushToast);

  const [busy, setBusy] = useState(false);
  const [resultKey, setResultKey] = useState('');
  const [result, setResult] = useState<AiCopilotResponse | null>(null);

  const visibleResult = resultKey === contextKey ? result : null;
  const aiReady = aiNewsConfig.enabled && Boolean(aiNewsConfig.apiKey.trim());

  const handleTrigger = async (forceRefresh = false) => {
    if (!aiReady) {
      openSettingsModal('AI');
      return;
    }
    setBusy(true);
    try {
      const res = await onRun(forceRefresh);
      if (res.ok) {
        setResultKey(contextKey);
        setResult(res.result);
      } else {
        pushToast('AI Co-Pilot Gagal', res.error, 'warning');
      }
    } finally {
      setBusy(false);
    }
  };

  const badgeCls =
    visibleResult?.verdictTone === 'bull'
      ? 'border-[#00C087]/40 bg-[#00C087]/18 text-[#00C087]'
      : visibleResult?.verdictTone === 'bear'
        ? 'border-[#F6465D]/40 bg-[#F6465D]/18 text-[#F6465D]'
        : visibleResult?.verdictTone === 'warn'
          ? 'border-[#F0B90B]/40 bg-[#F0B90B]/18 text-[#F0B90B]'
          : 'border-[#38BDF8]/40 bg-[#38BDF8]/15 text-[#38BDF8]';

  return (
    <div
      className={`rounded-xl border border-[#38BDF8]/30 bg-gradient-to-r from-[#38BDF8]/[0.07] via-[#12161C] to-[#12161C] ${
        compact ? 'p-2.5' : 'p-3.5'
      }`}
    >
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#38BDF8]/35 bg-[#38BDF8]/12 text-[#38BDF8]">
            <Sparkles className="h-3.5 w-3.5" />
          </div>
          <div className="min-w-0">
            <p className="truncate text-xs font-bold text-[#EAECEF]">{title}</p>
            <p className="truncate text-[10px] text-[#8B949E]">{subtitle}</p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {visibleResult && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleTrigger(true)}
              aria-label="Muat ulang analisa AI"
              title="Analisa ulang dengan data terbaru"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-[#0B0E11] text-[#8B949E] transition hover:border-[#38BDF8]/50 hover:text-[#38BDF8] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleTrigger(false)}
            className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-lg px-2.5 text-[11px] font-bold transition active:scale-95 disabled:opacity-50 ${
              aiReady
                ? 'bg-[#38BDF8] text-[#0B0E11] hover:bg-[#38BDF8]/90'
                : 'border border-white/10 bg-[#0B0E11] text-[#B7BDC6] hover:border-[#F0B90B]/50 hover:text-[#F0B90B]'
            }`}
          >
            {aiReady ? (
              <>
                <Sparkles className="h-3.5 w-3.5 shrink-0" />
                <span>{busy ? 'Menganalisa...' : visibleResult ? 'Perbarui' : buttonLabel}</span>
              </>
            ) : (
              <>
                <Settings2 className="h-3.5 w-3.5 shrink-0" />
                <span>Aktifkan AI</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Expanded Concise & Actionable Result */}
      {visibleResult && (
        <div className="mt-3 space-y-2.5 border-t border-white/[0.07] pt-2.5 cp-fade-in">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <span className={`rounded-md border px-2 py-0.5 text-[10px] font-extrabold ${badgeCls}`}>
              {visibleResult.verdictBadge}
            </span>
            <span className="font-mono text-[10px] text-[#848E9C]">
              {visibleResult.providerLabel}
            </span>
          </div>

          <p className="text-xs font-bold leading-snug text-[#EAECEF]">{visibleResult.headline}</p>

          {/* Optional Top Picks Grid (Screener AI) */}
          {visibleResult.picks && visibleResult.picks.length > 0 && (
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
              {visibleResult.picks.map((pick, idx) => (
                <button
                  key={`${pick.symbol}-${idx}`}
                  type="button"
                  onClick={() => onSelectPickSymbol?.(pick.symbol)}
                  className="flex flex-col justify-between rounded-xl border border-[#38BDF8]/30 bg-[#0B0E11] p-2.5 text-left transition hover:border-[#F0B90B]/60"
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-mono text-[11px] font-extrabold text-[#F0B90B]">
                      #{idx + 1} {pick.label}
                    </span>
                    {onSelectPickSymbol && (
                      <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-[#38BDF8]" />
                    )}
                  </div>
                  <p className="mt-1 text-[10px] leading-relaxed text-[#B7BDC6]">{pick.reason}</p>
                </button>
              ))}
            </div>
          )}

          {/* 3 Key Findings */}
          <ul className="space-y-1 text-[11px] leading-relaxed text-[#D0D7DE]">
            {visibleResult.points.map((pt) => (
              <li key={pt} className="flex items-start gap-1.5">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#38BDF8]" />
                <span>{pt}</span>
              </li>
            ))}
          </ul>

          {/* Action Plan Box */}
          <div className="rounded-lg border border-[#F0B90B]/30 bg-[#F0B90B]/[0.07] px-2.5 py-2 text-[11px] leading-relaxed text-[#FDE68A]">
            <span className="font-bold text-[#F0B90B]">Langkah Aksi: </span>
            {visibleResult.actionPlan}
          </div>
        </div>
      )}
    </div>
  );
}
