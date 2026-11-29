import { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  CalendarClock,
  ChevronDown,
  LockOpen,
  ShieldCheck,
} from 'lucide-react';
import type { Coin } from '../../types';
import { getMacroAndUnlockEvents } from '../../services/adapters/calendarAdapter';
import { formatCompactUsd, formatCountdown } from '../../utils/format';

interface MacroCalendarProps {
  coinsMap: Record<string, Coin>;
  onSelectCoin: (symbol: string) => void;
}

type CalendarFilter = 'ALL' | 'MACRO' | 'UNLOCK';

const MONTH_SHORT_ID = [
  'JAN',
  'FEB',
  'MAR',
  'APR',
  'MEI',
  'JUN',
  'JUL',
  'AGU',
  'SEP',
  'OKT',
  'NOV',
  'DES',
];

function formatCalendarBadge(ts: number): { day: string; month: string; time: string } {
  const d = new Date(ts);
  const day = String(d.getDate()).padStart(2, '0');
  const month = MONTH_SHORT_ID[d.getMonth()] ?? '---';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return { day, month, time: `${hh}:${mm}` };
}

export function MacroCalendar({ coinsMap, onSelectCoin }: MacroCalendarProps) {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [filter, setFilter] = useState<CalendarFilter>('ALL');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Re-evaluate upcoming official schedules each minute so passed events roll over automatically
  const minuteBucket = Math.floor(nowMs / 60_000);
  const events = useMemo(
    () => getMacroAndUnlockEvents(minuteBucket * 60_000),
    [minuteBucket],
  );

  const counts = useMemo(() => {
    let unlock = 0;
    let macro = 0;
    for (const ev of events) {
      if (ev.category === 'Token Unlock') unlock += 1;
      else macro += 1;
    }
    return { all: events.length, macro, unlock };
  }, [events]);

  const filteredEvents = useMemo(() => {
    return events.filter((ev) => {
      if (filter === 'ALL') return true;
      if (filter === 'UNLOCK') return ev.category === 'Token Unlock';
      return ev.category !== 'Token Unlock';
    });
  }, [events, filter]);

  const nextEvent = filteredEvents[0] ?? null;
  const upcomingList = filteredEvents.slice(1);

  const resolveUnlockValuation = (ev: (typeof events)[number]) => {
    const isUnlock = ev.category === 'Token Unlock';
    const liveCoin = ev.symbol ? coinsMap[ev.symbol] : undefined;
    const isLivePriced = Boolean(
      isUnlock && ev.unlockTokenAmount && liveCoin && liveCoin.price > 0,
    );
    const unlockUsdValue =
      isLivePriced && ev.unlockTokenAmount && liveCoin
        ? ev.unlockTokenAmount * liveCoin.price
        : ev.unlockUsdValue;
    return { isUnlock, isLivePriced, unlockUsdValue };
  };

  return (
    <section
      aria-label="Macro dan Token Unlock Calendar"
      className="cp-card flex h-full flex-col p-3.5 sm:p-4"
    >
      {/* Header */}
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <CalendarClock className="h-4 w-4 shrink-0 text-[#F0B90B]" />
            <h2 className="text-sm font-semibold text-[#EAECEF]">
              Macro &amp; Token Unlock Agenda
            </h2>
            <span className="inline-flex items-center gap-1 rounded-full border border-[#00C087]/30 bg-[#00C087]/10 px-2 py-0.5 text-[10px] font-medium text-[#00C087]">
              <ShieldCheck className="h-3 w-3" />
              Resmi + Live
            </span>
          </div>
          <p className="mt-0.5 text-[11px] text-[#8B949E]">
            Fed · BLS · BEA · Tokenomist (Waktu Lokal)
          </p>
        </div>
      </div>

      {/* Filter Pills — Swipeable 1 Row on Mobile */}
      <div className="cp-scroll-x cp-scroll-x-sm-wrap mb-3 items-center gap-1.5">
        {(
          [
            { id: 'ALL', label: `Semua (${counts.all})` },
            { id: 'MACRO', label: `Makro AS (${counts.macro})` },
            { id: 'UNLOCK', label: `Token Unlock (${counts.unlock})` },
          ] as const
        ).map((tab) => {
          const active = filter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`min-h-[32px] shrink-0 rounded-lg border px-2.5 text-[11px] font-semibold transition active:scale-95 ${
                active
                  ? 'border-[#F0B90B]/60 bg-[#F0B90B]/15 text-[#F0B90B]'
                  : 'border-white/[0.08] bg-[#0B0E11] text-[#8B949E] hover:text-[#EAECEF]'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {filteredEvents.length === 0 ? (
        <p className="py-6 text-center text-xs text-[#5E6673]">
          Tidak ada jadwal pada kategori ini.
        </p>
      ) : (
        <div className="space-y-2.5">
          {/* Next Event Spotlight Card */}
          {nextEvent &&
            (() => {
              const dt = formatCalendarBadge(nextEvent.timestamp);
              const { isUnlock, isLivePriced, unlockUsdValue } = resolveUnlockValuation(nextEvent);
              const isHigh = nextEvent.impact === 'High';

              return (
                <div
                  className={`rounded-xl border p-3 ${
                    isHigh
                      ? 'border-[#F6465D]/35 bg-[#F6465D]/[0.07]'
                      : 'border-[#F0B90B]/35 bg-[#F0B90B]/[0.07]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                          isHigh
                            ? 'bg-[#F6465D]/20 text-[#F6465D]'
                            : 'bg-[#F0B90B]/20 text-[#F0B90B]'
                        }`}
                      >
                        Terdekat
                      </span>
                      <span className="font-mono tabular-nums text-[11px] font-medium text-[#EAECEF]">
                        {dt.day} {dt.month} · {dt.time}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          isHigh
                            ? 'bg-[#F6465D]/15 text-[#F6465D]'
                            : 'bg-[#F0B90B]/15 text-[#F0B90B]'
                        }`}
                      >
                        {nextEvent.impact} Impact
                      </span>
                    </div>

                    <span className="font-mono tabular-nums rounded-md bg-[#0B0E11] px-2 py-0.5 text-xs font-bold text-[#F0B90B]">
                      {formatCountdown(nextEvent.timestamp, nowMs)}
                    </span>
                  </div>

                  <div className="mt-2 flex flex-wrap items-end justify-between gap-2.5">
                    <div className="min-w-0 flex-1">
                      <h3 className="text-sm font-bold text-[#EAECEF]">{nextEvent.title}</h3>
                      <p className="mt-0.5 text-[11px] leading-relaxed text-[#B7BDC6]">
                        {nextEvent.description}
                      </p>
                    </div>

                    {isUnlock &&
                    nextEvent.symbol &&
                    unlockUsdValue !== undefined &&
                    unlockUsdValue > 0 ? (
                      <button
                        type="button"
                        onClick={() => onSelectCoin(nextEvent.symbol!)}
                        className="inline-flex min-h-[38px] shrink-0 items-center gap-2 rounded-lg border border-white/[0.1] bg-[#0B0E11] px-2.5 py-1.5 text-right transition hover:border-[#F0B90B]/60 active:scale-95"
                      >
                        <div>
                          <span className="flex items-center justify-end gap-1 font-mono tabular-nums text-xs font-bold text-[#EAECEF]">
                            {isLivePriced && (
                              <span
                                className="h-1.5 w-1.5 rounded-full bg-[#00C087]"
                                title="Valuasi dihitung otomatis dari harga live Binance"
                              />
                            )}
                            {formatCompactUsd(unlockUsdValue)}
                          </span>
                          <span className="font-mono tabular-nums block text-[10px] text-[#00C087]">
                            {nextEvent.unlockSupplyPercent?.toFixed(2)}% supply
                          </span>
                        </div>
                        <ArrowUpRight className="h-3.5 w-3.5 text-[#F0B90B]" />
                      </button>
                    ) : (
                      <span className="shrink-0 rounded-lg border border-white/[0.08] bg-[#0B0E11] px-2.5 py-1.5 text-[10px] font-semibold text-[#8B949E]">
                        {nextEvent.source}
                      </span>
                    )}
                  </div>
                </div>
              );
            })()}

          {/* Chronological Agenda Rows — Works Cleanly at ANY Width (360px Mobile to 1440px Desktop) */}
          <div className="space-y-2">
            {upcomingList.map((ev) => {
              const dt = formatCalendarBadge(ev.timestamp);
              const { isUnlock, isLivePriced, unlockUsdValue } = resolveUnlockValuation(ev);
              const isHigh = ev.impact === 'High';
              const isExpanded = expandedId === ev.id;

              return (
                <div
                  key={ev.id}
                  className="rounded-xl border border-white/[0.07] bg-[#0B0E11] p-2.5 transition hover:border-white/[0.16]"
                >
                  <div className="flex items-start gap-2.5">
                    {/* Left Date Pillar with Impact Strip */}
                    <div className="relative flex w-11 shrink-0 flex-col items-center justify-center overflow-hidden rounded-lg border border-white/[0.07] bg-[#14181E] py-1.5 text-center">
                      <span
                        className={`absolute inset-y-0 left-0 w-[3px] ${
                          isHigh ? 'bg-[#F6465D]' : 'bg-[#F0B90B]'
                        }`}
                      />
                      <span className="font-mono tabular-nums text-sm font-bold leading-none text-[#EAECEF]">
                        {dt.day}
                      </span>
                      <span className="mt-0.5 text-[9px] font-bold tracking-wider text-[#8B949E]">
                        {dt.month}
                      </span>
                    </div>

                    {/* Middle Content */}
                    <div className="min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => setExpandedId(isExpanded ? null : ev.id)}
                        className="flex w-full items-start justify-between gap-2 text-left"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                isUnlock
                                  ? 'bg-[#F0B90B]/15 text-[#F0B90B]'
                                  : 'bg-white/[0.07] text-[#EAECEF]'
                              }`}
                            >
                              {isUnlock && <LockOpen className="h-2.5 w-2.5" />}
                              {ev.category}
                            </span>
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                isHigh
                                  ? 'bg-[#F6465D]/15 text-[#F6465D]'
                                  : 'bg-[#F0B90B]/15 text-[#F0B90B]'
                              }`}
                            >
                              {ev.impact}
                            </span>
                            <span className="font-mono tabular-nums text-[10px] text-[#8B949E]">
                              {dt.time}
                            </span>
                          </div>
                          <h3 className="mt-1 truncate text-xs font-semibold text-[#EAECEF]">
                            {ev.title}
                          </h3>
                        </div>

                        <ChevronDown
                          className={`mt-0.5 h-3.5 w-3.5 shrink-0 text-[#5E6673] transition-transform ${
                            isExpanded ? 'rotate-180 text-[#F0B90B]' : ''
                          }`}
                        />
                      </button>

                      {/* Clean Footer Line: Countdown + Unlock CTA / Source (Zero Overlap!) */}
                      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.05] pt-1.5">
                        <span className="font-mono tabular-nums text-[11px] font-bold text-[#F0B90B]">
                          {formatCountdown(ev.timestamp, nowMs)}
                        </span>

                        {isUnlock &&
                        ev.symbol &&
                        unlockUsdValue !== undefined &&
                        unlockUsdValue > 0 ? (
                          <button
                            type="button"
                            onClick={() => onSelectCoin(ev.symbol!)}
                            className="inline-flex items-center gap-1 rounded-md border border-white/[0.08] bg-[#14181E] px-2 py-0.5 font-mono tabular-nums text-[10px] font-semibold text-[#EAECEF] transition hover:border-[#F0B90B]/60 hover:text-[#F0B90B] active:scale-95"
                          >
                            {isLivePriced && (
                              <span
                                className="h-1.5 w-1.5 rounded-full bg-[#00C087]"
                                title="Harga live Binance"
                              />
                            )}
                            <span>{formatCompactUsd(unlockUsdValue)}</span>
                            <span className="text-[#8B949E]">
                              ({ev.unlockSupplyPercent?.toFixed(2)}%)
                            </span>
                            <ArrowUpRight className="h-3 w-3 text-[#F0B90B]" />
                          </button>
                        ) : (
                          <span className="text-[10px] text-[#8B949E]">{ev.source}</span>
                        )}
                      </div>

                      {isExpanded && (
                        <p className="mt-2 rounded-lg bg-[#14181E] px-2.5 py-2 text-[11px] leading-relaxed text-[#B7BDC6]">
                          {ev.description}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
