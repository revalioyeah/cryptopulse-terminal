import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Newspaper,
  Settings2,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import type { TradeDirection } from '../../types';
import {
  type AiNewsSynthesisResult,
  synthesizeCoinNewsWithAi,
} from '../../services/adapters/aiNewsAdapter';
import type { CoinNewsCondition } from '../../services/newsIntelligence';
import { useAppStore } from '../../store/useAppStore';
import { useSettingsStore } from '../../store/useSettingsStore';

interface NewsConditionCardProps {
  symbol: string;
  baseAsset: string;
  direction: TradeDirection;
  newsCondition: CoinNewsCondition;
  mode: 'FUTURES' | 'SPOT' | 'ANALYSIS';
  compact?: boolean;
  rightSlot?: React.ReactNode;
}

export function NewsConditionCard({
  symbol,
  baseAsset,
  direction,
  newsCondition,
  mode,
  compact = false,
  rightSlot,
}: NewsConditionCardProps) {
  const aiNewsConfig = useSettingsStore((s) => s.aiNewsConfig);
  const openSettingsModal = useAppStore((s) => s.openSettingsModal);
  const pushToast = useAppStore((s) => s.pushToast);

  const [aiBusy, setAiBusy] = useState(false);
  const [aiCacheKey, setAiCacheKey] = useState<string>('');
  const [aiResult, setAiResult] = useState<AiNewsSynthesisResult | null>(null);

  const currentKey = `${symbol}:${direction}:${newsCondition.regime}`;
  const visibleAiResult = aiCacheKey === currentKey ? aiResult : null;

  const toneStyles =
    newsCondition.tone === 'danger'
      ? {
          wrap: 'border-[#F6465D]/45 bg-[#F6465D]/[0.07]',
          badge: 'bg-[#F6465D]/20 text-[#F6465D] border-[#F6465D]/40',
          icon: 'text-[#F6465D]',
          tag: 'bg-[#F6465D]/15 text-[#FFD1D8]',
        }
      : newsCondition.tone === 'warn'
        ? {
            wrap: 'border-[#F0B90B]/40 bg-[#F0B90B]/[0.07]',
            badge: 'bg-[#F0B90B]/20 text-[#F0B90B] border-[#F0B90B]/40',
            icon: 'text-[#F0B90B]',
            tag: 'bg-[#F0B90B]/15 text-[#FDE68A]',
          }
        : newsCondition.tone === 'good'
          ? {
              wrap: 'border-[#00C087]/35 bg-[#00C087]/[0.06]',
              badge: 'bg-[#00C087]/20 text-[#00C087] border-[#00C087]/40',
              icon: 'text-[#00C087]',
              tag: 'bg-[#00C087]/15 text-[#A7F3D0]',
            }
          : {
              wrap: 'border-[#2B3139] bg-[#0B0E11]',
              badge: 'bg-white/[0.06] text-[#B7BDC6] border-white/10',
              icon: 'text-[#848E9C]',
              tag: 'bg-white/[0.05] text-[#B7BDC6]',
            };

  const summaryTag =
    mode === 'SPOT'
      ? newsCondition.spotAdjustment.summaryTag
      : newsCondition.futuresAdjustment.summaryTag;

  const aiReady = aiNewsConfig.enabled && Boolean(aiNewsConfig.apiKey.trim());

  const handleRunAi = async () => {
    if (!aiReady) {
      openSettingsModal('AI');
      return;
    }
    setAiBusy(true);
    try {
      const res = await synthesizeCoinNewsWithAi({
        config: aiNewsConfig,
        symbol,
        baseAsset,
        direction,
        newsCondition,
      });
      if (res.ok) {
        setAiCacheKey(currentKey);
        setAiResult(res.result);
      } else {
        pushToast('Analisa AI News Gagal', res.error, 'warning');
      }
    } finally {
      setAiBusy(false);
    }
  };

  return (
    <div className={`rounded-xl border ${compact ? 'p-2.5' : 'p-3.5'} ${toneStyles.wrap}`}>
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {newsCondition.tone === 'danger' ? (
            <ShieldAlert className={`h-4 w-4 shrink-0 ${toneStyles.icon}`} />
          ) : newsCondition.tone === 'warn' ? (
            <AlertTriangle className={`h-4 w-4 shrink-0 ${toneStyles.icon}`} />
          ) : newsCondition.tone === 'good' ? (
            <CheckCircle2 className={`h-4 w-4 shrink-0 ${toneStyles.icon}`} />
          ) : (
            <Newspaper className={`h-4 w-4 shrink-0 ${toneStyles.icon}`} />
          )}
          <span className="text-[11px] font-bold text-[#EAECEF]">Kondisi News &amp; Makro</span>
          <span className={`rounded-md border px-1.5 py-0.5 text-[10px] font-bold ${toneStyles.badge}`}>
            {newsCondition.badgeLabel}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {rightSlot}
          <button
            type="button"
            disabled={aiBusy}
            onClick={() => void handleRunAi()}
            className={`inline-flex min-h-[30px] items-center gap-1 rounded-lg border px-2 text-[10px] font-bold transition ${
              aiReady
                ? 'border-[#38BDF8]/40 bg-[#38BDF8]/12 text-[#38BDF8] hover:bg-[#38BDF8] hover:text-[#0B0E11]'
                : 'border-white/10 bg-[#161A1E] text-[#8B949E] hover:border-[#F0B90B]/50 hover:text-[#F0B90B]'
            }`}
          >
            {aiReady ? (
              <>
                <Sparkles className="h-3 w-3 shrink-0" />
                <span>{aiBusy ? 'Menganalisa...' : 'Ringkasan AI'}</span>
              </>
            ) : (
              <>
                <Settings2 className="h-3 w-3 shrink-0" />
                <span>AI News (Opsional)</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Headline & Defense-First Advice */}
      <p className="mt-1.5 text-xs font-bold leading-snug text-[#EAECEF]">{newsCondition.headline}</p>
      <p className="mt-0.5 text-[11px] leading-relaxed text-[#B7BDC6]">
        {newsCondition.actionAdvice}
      </p>

      {/* Auto-Adaptive Setup Parameter Pill */}
      <div className={`mt-2 inline-flex max-w-full items-center rounded-lg px-2 py-1 text-[10px] font-semibold ${toneStyles.tag}`}>
        <span className="truncate">{summaryTag}</span>
      </div>

      {/* Trigger Headlines (Proofs) */}
      {newsCondition.triggerHeadlines.length > 0 && (
        <div className="mt-2.5 space-y-1">
          {newsCondition.triggerHeadlines.slice(0, compact ? 2 : 3).map((item) => {
            const dotCls =
              item.sentiment === 'WASPADA'
                ? 'bg-[#F6465D]'
                : item.sentiment === 'POSITIF'
                  ? 'bg-[#00C087]'
                  : 'bg-[#848E9C]';
            const scopeLabel =
              item.scope === 'COIN' ? baseAsset : item.scope === 'EVENT' ? 'EVENT' : 'MAKRO';
            const content = (
              <div className="flex items-start justify-between gap-2 rounded-lg border border-white/[0.06] bg-[#0B0E11]/80 px-2.5 py-1.5 text-[11px] transition hover:border-[#F0B90B]/40">
                <div className="flex min-w-0 items-start gap-1.5">
                  <span className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${dotCls}`} />
                  <div className="min-w-0">
                    <p className="line-clamp-2 font-medium leading-snug text-[#EAECEF]">
                      {item.title}
                    </p>
                    <p className="mt-0.5 text-[10px] text-[#848E9C]">
                      <span className="font-bold text-[#B7BDC6]">{scopeLabel}</span> · {item.source} ·{' '}
                      {item.ageLabel}
                    </p>
                  </div>
                </div>
                {item.link.startsWith('http') && (
                  <ExternalLink className="mt-0.5 h-3 w-3 shrink-0 text-[#848E9C]" />
                )}
              </div>
            );

            return item.link.startsWith('http') ? (
              <a
                key={item.id}
                href={item.link}
                target="_blank"
                rel="noopener noreferrer"
                className="block"
              >
                {content}
              </a>
            ) : (
              <div key={item.id}>{content}</div>
            );
          })}
        </div>
      )}

      {/* Optional On-Demand AI Synthesis Output */}
      {visibleAiResult && (
        <div className="mt-2.5 rounded-xl border border-[#38BDF8]/35 bg-[#38BDF8]/[0.08] p-2.5 text-[11px]">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <span className="inline-flex items-center gap-1 font-bold text-[#38BDF8]">
              <Sparkles className="h-3.5 w-3.5" />
              Ringkasan AI · {visibleAiResult.providerLabel}
            </span>
            <span
              className={`rounded px-1.5 py-0.5 text-[9px] font-extrabold ${
                visibleAiResult.impact === 'BULLISH'
                  ? 'bg-[#00C087]/20 text-[#00C087]'
                  : visibleAiResult.impact === 'BEARISH'
                    ? 'bg-[#F6465D]/20 text-[#F6465D]'
                    : visibleAiResult.impact === 'VOLATILE'
                      ? 'bg-[#F0B90B]/20 text-[#F0B90B]'
                      : 'bg-white/10 text-[#B7BDC6]'
              }`}
            >
              DAMPAK: {visibleAiResult.impact}
            </span>
          </div>
          <p className="mt-1 leading-relaxed text-[#EAECEF]">{visibleAiResult.summary}</p>
          <p className="mt-1 font-semibold text-[#D2E8F8]">Saran: {visibleAiResult.setupTip}</p>
        </div>
      )}
    </div>
  );
}
