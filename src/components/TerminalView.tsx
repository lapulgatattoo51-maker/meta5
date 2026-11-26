import React, { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Maximize2,
  PauseCircle,
  Play,
  Power,
  Radio,
  RefreshCw,
  Send,
  ShieldAlert,
  Square,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import type { AutoTradeRecord, MarketOverviewPayload, StrategyPresetId, Timeframe } from '../types/forex';
import { CandlestickChart, type ChartOverlayLayout } from './CandlestickChart';
import { MobilePushPreview } from './MobilePushPreview';

interface TerminalViewProps {
  overview: MarketOverviewPayload;
  selectedTimeframe: Timeframe;
  onSelectTimeframe: (tf: Timeframe) => void;
  onEvaluateReal: (refreshCandles?: boolean) => Promise<void>;
  onExecuteManual: () => Promise<void>;
  onToggleAutoTrade: (enabled: boolean) => Promise<void>;
  onTogglePreset: (preset: StrategyPresetId) => Promise<void>;
  onCloseAutoTrade: (tradeId: string) => Promise<void>;
  onTestPush: () => Promise<void>;
  onMarkAllRead: () => Promise<void>;
  onOpenGuardian: () => void;
  onOpenBrokerMt5: () => void;
  operatorEmail: string;
  isDark: boolean;
  isEvaluating: boolean;
  actionFeedback: string | null;
}

const TIMEFRAMES: Timeframe[] = ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1'];
const CONSOLE_TIMEFRAMES: Timeframe[] = ['M1', 'M5', 'M15', 'M30', 'H1'];

const STRATEGY_PRESETS: Array<{ id: StrategyPresetId; label: string; hint: string }> = [
  { id: 'sr_liquidity', label: 'Soportes y Resistencias', hint: 'Liquidity Sweep + Failed Breakout' },
  { id: 'tendencia', label: 'Tendencia H1/M15', hint: 'EMA Pullback + Trend Continuation' },
  { id: 'smart_multitf', label: 'Smart Multi-TF', hint: 'Time-Series Momentum + Volatilidad' },
  { id: 'scalping_m1_m5', label: 'Scalping M1/M5', hint: 'Momentum Scalp M1/M5 alta frecuencia' },
  { id: 'ruptura_retesteo', label: 'Ruptura y Retesteo', hint: 'Break & Retest + Donchian Breakout' },
];

export const TerminalView: React.FC<TerminalViewProps> = ({
  overview,
  selectedTimeframe,
  onSelectTimeframe,
  onEvaluateReal,
  onExecuteManual,
  onToggleAutoTrade,
  onTogglePreset,
  onCloseAutoTrade,
  onTestPush,
  onMarkAllRead,
  onOpenGuardian,
  onOpenBrokerMt5,
  operatorEmail,
  isDark,
  isEvaluating,
  actionFeedback,
}) => {
  const [showOB, setShowOB] = useState(true);
  const [showFvg, setShowFvg] = useState(true);
  const [showLiquidity, setShowLiquidity] = useState(true);
  const [showEmas, setShowEmas] = useState(true);
  const [showTradesOnChart, setShowTradesOnChart] = useState(true);
  const [showAutoConsole, setShowAutoConsole] = useState(true);
  const [focusedTradeId, setFocusedTradeId] = useState<string | null>(null);
  const [tradeFilter, setTradeFilter] = useState<'TODAS' | 'EN_VIVO' | 'GANADA' | 'PERDIDA' | 'VELAS_CAUSAL'>('TODAS');
  const [togglingAuto, setTogglingAuto] = useState(false);
  const [togglingPreset, setTogglingPreset] = useState<StrategyPresetId | null>(null);
  const [closingTradeId, setClosingTradeId] = useState<string | null>(null);
  const [clockText, setClockText] = useState(() =>
    new Date().toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    })
  );

  useEffect(() => {
    const id = setInterval(() => {
      setClockText(
        new Date().toLocaleTimeString('en-US', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: true,
        })
      );
    }, 1000);
    return () => clearInterval(id);
  }, []);

  const technical = overview.technicals[selectedTimeframe];
  const signal = overview.currentSignal;
  const activeBroker = overview.brokers.find((b) => b.status === 'CONECTADO');

  const autoTrades: AutoTradeRecord[] = overview.autoTrades ?? [];

  // Auto-focus newly executed live entries so BUY/SELL arrows & exit highlight immediately on the chart
  useEffect(() => {
    const liveOpen = autoTrades.find((t) => t.origin === 'EN_VIVO' && t.status === 'ABIERTA');
    if (liveOpen) {
      setFocusedTradeId(liveOpen.id);
      return;
    }
    if (!focusedTradeId || !autoTrades.some((t) => t.id === focusedTradeId)) {
      setFocusedTradeId(autoTrades[0]?.id ?? null);
    }
  }, [autoTrades, focusedTradeId]);

  const focusedTrade =
    autoTrades.find((t) => t.id === focusedTradeId) ??
    autoTrades.find((t) => t.status === 'ABIERTA') ??
    autoTrades[0] ??
    null;

  const autoStats = overview.autoTradeStats ?? {
    autoExecuteEnabled: overview.quantConfig.executionPolicy === 'auto_demo_controlled',
    totalLiveTrades: 0,
    openCount: 0,
    liveWins: 0,
    liveLosses: 0,
    liveWinRatePct: 0,
    liveNetUsd: 0,
    liveNetPips: 0,
    liveProfitFactor: 0,
    causalChartTrades: 0,
    causalChartWins: 0,
    causalChartLosses: 0,
    causalChartWinRatePct: 0,
    causalChartNetUsd: 0,
    scanReadinessPct: 0,
    scanStatusText: 'Escaneando mercado en vivo...',
    feedLatencyMs: 12,
  };

  const enabledPresets: StrategyPresetId[] = overview.quantConfig.enabledPresets ?? [
    'sr_liquidity',
    'tendencia',
    'smart_multitf',
    'scalping_m1_m5',
    'ruptura_retesteo',
  ];

  // Resumen del día actual: entradas ejecutadas hoy y porcentaje de efectividad
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const startOfTodayMs = startOfToday.getTime();
  const todayAllTrades = autoTrades.filter((t) => t.openedAt >= startOfTodayMs);
  const todayLiveTrades = todayAllTrades.filter((t) => t.origin === 'EN_VIVO');
  const dailySourceTrades = todayLiveTrades.length > 0 ? todayLiveTrades : todayAllTrades;
  const dailyExecutedCount = dailySourceTrades.length;
  const dailyClosedTrades = dailySourceTrades.filter((t) => t.status !== 'ABIERTA');
  const dailyWinsCount = dailyClosedTrades.filter((t) => t.status === 'GANADA').length;
  const dailyLossesCount = dailyClosedTrades.filter((t) => t.status === 'PERDIDA').length;
  const dailyOpenCount = dailySourceTrades.filter((t) => t.status === 'ABIERTA').length;
  const dailyEffectivenessPct =
    dailyClosedTrades.length > 0
      ? Math.round((dailyWinsCount / dailyClosedTrades.length) * 1000) / 10
      : 0;

  const filteredTrades = autoTrades.filter((t) => {
    if (tradeFilter === 'EN_VIVO') return t.origin === 'EN_VIVO';
    if (tradeFilter === 'VELAS_CAUSAL') return t.origin === 'VELAS_CAUSAL';
    if (tradeFilter === 'GANADA') return t.status === 'GANADA';
    if (tradeFilter === 'PERDIDA') return t.status === 'PERDIDA';
    return true;
  });

  const scanPct = Math.max(0, Math.min(100, Math.round(autoStats.scanReadinessPct ?? 0)));

  const sourceLabel =
    overview.dataSource === 'MT5_BROKER_DIRECTO'
      ? `MT5 Bróker Directo (${overview.mt5Bridge?.brokerServer ?? 'En Vivo'})`
      : overview.dataSource === 'SWISSQUOTE_BBO_REAL'
      ? 'Swissquote BBO · Tiempo Real'
      : overview.dataSource === 'YAHOO_FINANCE_REAL'
      ? 'Yahoo Finance Spot · Tiempo Real'
      : 'Esperando feed en vivo';

  const sourceColorClass =
    overview.dataSource === 'MT5_BROKER_DIRECTO'
      ? 'text-emerald-500'
      : overview.dataSource === 'SIN_CONEXION'
      ? 'text-rose-500'
      : 'text-sky-500';

  const tickTimeStr =
    overview.lastTickTimestamp > 0
      ? new Date(overview.lastTickTimestamp).toLocaleTimeString('es-ES', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        })
      : '—';

  return (
    <div className="space-y-6">
      {/* Interactive Navy-Blue TRADING AUTOMÁTICO Console (Matched to Reference Design) */}
      {showAutoConsole ? (
        <section
          aria-label="Consola Trading Automático"
          className="rounded-xl border border-[#2B4E7E] bg-[#132D4E] text-white shadow-2xl overflow-hidden"
        >
          <div className="grid grid-cols-1 lg:grid-cols-12">
            {/* Left Sidebar: CONFIGURAR */}
            <div className="lg:col-span-4 bg-[#102642] border-b lg:border-b-0 lg:border-r border-[#23436E] p-4 flex flex-col justify-between gap-4">
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-block bg-[#0B1B30] border border-[#23436E] px-2.5 py-1 rounded text-xs font-mono font-semibold tabular-nums tracking-wide text-sky-100">
                    {clockText}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded text-[11px] font-mono font-bold whitespace-nowrap ${
                      autoStats.autoExecuteEnabled
                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                        : 'bg-slate-800/80 text-slate-300 border border-slate-600/60'
                    }`}
                  >
                    {autoStats.autoExecuteEnabled ? 'MOTOR ACTIVO' : 'EN ESPERA'}
                  </span>
                </div>

                <div>
                  <div className="text-2xl font-black tracking-tight leading-none text-white">
                    FOREX AI
                  </div>
                  <div className="text-lg font-extrabold tracking-widest leading-tight text-sky-300">
                    QUANT
                  </div>
                </div>

                <div>
                  <div className="text-center text-xs font-bold tracking-widest uppercase text-slate-200 pb-1.5 border-b border-[#2B4E7E]">
                    CONFIGURAR
                  </div>
                  <div className="mt-2.5 space-y-1.5">
                    {STRATEGY_PRESETS.map((preset) => {
                      const active = enabledPresets.includes(preset.id);
                      const isBusy = togglingPreset === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          disabled={isBusy}
                          title={preset.hint}
                          onClick={async () => {
                            setTogglingPreset(preset.id);
                            try {
                              await onTogglePreset(preset.id);
                            } finally {
                              setTogglingPreset(null);
                            }
                          }}
                          className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded text-left text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                            active
                              ? 'bg-[#1A3B66] text-white border border-sky-400/50'
                              : 'bg-[#0B1B30]/70 text-slate-400 border border-transparent hover:border-[#2B4E7E] hover:text-slate-200'
                          }`}
                        >
                          <span className="flex items-center gap-2 min-w-0 truncate">
                            <span
                              className={`w-2.5 h-2.5 rounded-sm shrink-0 border ${
                                active
                                  ? 'bg-sky-400 border-sky-200'
                                  : 'bg-transparent border-slate-500'
                              }`}
                            />
                            <span className="truncate">{preset.label}</span>
                          </span>
                          <span className="font-mono text-[10px] shrink-0 text-sky-300">
                            {isBusy ? '...' : active ? 'ON' : 'OFF'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Live Dual Price Strip */}
                <div className="space-y-1.5 font-mono tabular-nums text-xs">
                  <div className="flex items-center justify-between bg-[#0B1B30] border border-[#23436E] px-2.5 py-1.5 rounded">
                    <span className="text-slate-300 font-semibold">PRECIO 1:</span>
                    <span className="font-bold text-white">{overview.bid.toFixed(5)}</span>
                  </div>
                  <div className="flex items-center justify-between bg-[#0B1B30] border border-[#23436E] px-2.5 py-1.5 rounded">
                    <span className="text-slate-300 font-semibold">PRECIO 2:</span>
                    <span className="font-bold text-white">{overview.ask.toFixed(5)}</span>
                  </div>
                </div>
              </div>

              {/* Bottom Asset / TF / Live PnL Box */}
              <div className="space-y-2 pt-2 border-t border-[#23436E] text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-300">ACTIVO:</span>
                  <span className="font-mono font-bold text-white bg-[#0B1B30] border border-[#23436E] px-2.5 py-1 rounded">
                    EUR/USD
                  </span>
                </div>

                <div className="flex items-center justify-between gap-1 bg-[#0B1B30] border border-[#23436E] p-1 rounded">
                  {CONSOLE_TIMEFRAMES.map((tf) => (
                    <button
                      key={tf}
                      type="button"
                      onClick={() => onSelectTimeframe(tf)}
                      className={`flex-1 py-1 text-[11px] font-mono font-bold rounded transition-colors cursor-pointer whitespace-nowrap ${
                        selectedTimeframe === tf
                          ? 'bg-[#2563EB] text-white'
                          : 'text-slate-300 hover:bg-[#1A3B66]'
                      }`}
                    >
                      {tf}
                    </button>
                  ))}
                </div>

                <div className="flex items-center justify-between font-mono tabular-nums">
                  <span className="font-sans text-slate-300">Ganancia:</span>
                  <span
                    className={`font-bold text-sm ${
                      autoStats.liveNetUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {autoStats.liveNetUsd >= 0 ? '+' : '-'}${Math.abs(autoStats.liveNetUsd).toFixed(2)}
                  </span>
                </div>

                <div className="flex items-center justify-between font-mono tabular-nums text-[11px] text-sky-200">
                  <span className="font-sans text-slate-300">Hoy:</span>
                  <span>
                    {dailyExecutedCount} entradas · {dailyEffectivenessPct}% efectividad
                  </span>
                </div>
              </div>
            </div>

            {/* Right Main Panel: TRADING AUTOMÁTICO */}
            <div className="lg:col-span-8 p-4 flex flex-col justify-between gap-3">
              <div className="space-y-3">
                {/* Title + Close/Minimize */}
                <div className="flex items-center justify-between gap-3">
                  <div className="w-7" aria-hidden="true" />
                  <h2 className="text-lg sm:text-xl font-extrabold tracking-wider text-center text-white uppercase">
                    TRADING AUTOMÁTICO
                  </h2>
                  <button
                    type="button"
                    onClick={() => setShowAutoConsole(false)}
                    aria-label="Minimizar consola Trading Automático"
                    title="Minimizar consola"
                    className="w-7 h-7 rounded bg-[#0B1B30] hover:bg-[#1E3F6B] border border-[#2B4E7E] flex items-center justify-center text-slate-200 cursor-pointer shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Email & Daily Effectiveness Sub-bar */}
                <div className="bg-[#0B1B30] border border-[#23436E] px-3 py-1.5 rounded flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums">
                  <span className="text-sky-100 truncate">
                    <strong className="text-slate-300 font-semibold">EMAIL:</strong> {operatorEmail}
                  </span>
                  <span className="text-sky-300 whitespace-nowrap">
                    Spread {overview.spreadPips}p · Velas {selectedTimeframe} · Hoy {dailyExecutedCount} ops ({dailyEffectivenessPct}%)
                  </span>
                </div>

                {/* Quick Table Filter Tabs */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1 bg-[#0B1B30] border border-[#23436E] p-1 rounded overflow-x-auto">
                    {(
                      [
                        ['TODAS', `Todas (${autoTrades.length})`],
                        ['EN_VIVO', `En Vivo (${autoStats.totalLiveTrades})`],
                        ['GANADA', `Ganadas (${autoStats.liveWins + autoStats.causalChartWins})`],
                        ['PERDIDA', `Perdidas (${autoStats.liveLosses + autoStats.causalChartLosses})`],
                        ['VELAS_CAUSAL', `Velas ${selectedTimeframe} (${autoStats.causalChartTrades})`],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setTradeFilter(key)}
                        className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          tradeFilter === key
                            ? 'bg-[#2563EB] text-white'
                            : 'text-slate-300 hover:bg-[#1A3B66]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <span className="text-[11px] font-mono tabular-nums text-slate-300">
                    Clic en una fila para ver Entrada y Salida en el gráfico
                  </span>
                </div>

                {/* 8-Column Operations Table */}
                <div className="border border-[#23436E] rounded bg-[#0E233E] overflow-x-auto max-h-60 overflow-y-auto">
                  <table className="w-full text-left border-collapse text-xs font-mono tabular-nums">
                    <thead className="sticky top-0 z-10 bg-[#0B1B30] border-b border-white/80 text-[11px] uppercase tracking-wider text-slate-200">
                      <tr>
                        <th className="py-2 px-2.5">ID</th>
                        <th className="py-2 px-2">HORA</th>
                        <th className="py-2 px-2">ACTIVO</th>
                        <th className="py-2 px-2">DIRECCIÓN</th>
                        <th className="py-2 px-2">STATUS</th>
                        <th className="py-2 px-2">GANANCIA</th>
                        <th className="py-2 px-2">MERCADO</th>
                        <th className="py-2 px-2.5 text-right">MS</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1E3B63]">
                      {filteredTrades.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="py-6 px-4 text-center font-sans text-xs text-slate-300">
                            Sin operaciones en este filtro. Pulsa <strong>START</strong> para buscar entradas reales EUR/USD de alta efectividad.
                          </td>
                        </tr>
                      ) : (
                        filteredTrades.slice(0, 30).map((t, idx) => {
                          const rowId = String(idx + 1).padStart(2, '0');
                          const timeStr = new Date(t.openedAt).toLocaleTimeString('es-ES', {
                            hour: '2-digit',
                            minute: '2-digit',
                            second: '2-digit',
                            hour12: false,
                          });
                          const isSelected = focusedTrade?.id === t.id;
                          const rowTint =
                            t.status === 'GANADA'
                              ? 'bg-emerald-500/10 hover:bg-emerald-500/15'
                              : t.status === 'PERDIDA'
                              ? 'bg-rose-500/15 hover:bg-rose-500/20'
                              : 'bg-sky-500/15 hover:bg-sky-500/20';
                          const statusLabel = t.status === 'ABIERTA' ? 'ACTIVO' : t.status;
                          const marketLabel = t.marketMode ?? (overview.mt5Bridge?.connected ? 'MT5' : 'REAL');
                          const latencyMs = t.executionLatencyMs ?? autoStats.feedLatencyMs ?? 12;

                          return (
                            <tr
                              key={t.id}
                              onClick={() => {
                                setFocusedTradeId(t.id);
                                setShowTradesOnChart(true);
                              }}
                              title={`${t.strategyName} (${t.timeframe}) · Entrada ${t.entryPrice.toFixed(5)}`}
                              className={`cursor-pointer transition-colors ${rowTint} ${
                                isSelected ? 'ring-1 ring-inset ring-sky-400' : ''
                              }`}
                            >
                              <td className="py-2 px-2.5 whitespace-nowrap">
                                <div className="flex items-center gap-2">
                                  <span
                                    className={`w-0.5 h-4 shrink-0 ${
                                      t.status === 'GANADA'
                                        ? 'bg-emerald-400'
                                        : t.status === 'PERDIDA'
                                        ? 'bg-rose-400'
                                        : 'bg-sky-400'
                                    }`}
                                  />
                                  <span className="text-slate-100 font-semibold">{rowId}</span>
                                </div>
                              </td>
                              <td className="py-2 px-2 text-slate-200 whitespace-nowrap">{timeStr}</td>
                              <td className="py-2 px-2 text-slate-100 whitespace-nowrap">EUR/USD</td>
                              <td
                                className={`py-2 px-2 font-bold whitespace-nowrap ${
                                  t.direction === 'BUY' ? 'text-emerald-400' : 'text-rose-400'
                                }`}
                              >
                                {t.direction === 'BUY' ? 'COMPRA' : 'VENTA'}
                              </td>
                              <td
                                className={`py-2 px-2 font-bold whitespace-nowrap ${
                                  t.status === 'GANADA'
                                    ? 'text-emerald-400'
                                    : t.status === 'PERDIDA'
                                    ? 'text-rose-400'
                                    : 'text-sky-300'
                                }`}
                              >
                                {statusLabel}
                              </td>
                              <td className="py-2 px-2 whitespace-nowrap">
                                {t.status === 'ABIERTA' ? (
                                  <div className="flex items-center gap-2">
                                    <span className={t.pnlUsd >= 0 ? 'text-emerald-300' : 'text-rose-300'}>
                                      {t.pnlUsd >= 0 ? '+' : '-'}${Math.abs(t.pnlUsd).toFixed(2)}
                                    </span>
                                    <button
                                      type="button"
                                      disabled={closingTradeId === t.id}
                                      onClick={async (e) => {
                                        e.stopPropagation();
                                        setClosingTradeId(t.id);
                                        try {
                                          await onCloseAutoTrade(t.id);
                                        } finally {
                                          setClosingTradeId(null);
                                        }
                                      }}
                                      className="px-1.5 py-0.5 rounded bg-rose-600/80 hover:bg-rose-500 text-white text-[10px] font-sans font-semibold cursor-pointer"
                                    >
                                      {closingTradeId === t.id ? '...' : 'Cerrar'}
                                    </button>
                                  </div>
                                ) : (
                                  <span className={t.pnlUsd >= 0 ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>
                                    {t.pnlUsd >= 0 ? '+' : '-'}${Math.abs(t.pnlUsd).toFixed(2)}
                                  </span>
                                )}
                              </td>
                              <td className="py-2 px-2 text-slate-200 whitespace-nowrap">{marketLabel}</td>
                              <td className="py-2 px-2.5 text-right text-slate-200 whitespace-nowrap">{latencyMs}ms</td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Scan Confluence Progress Bar & START / STOP Action Row */}
              <div className="space-y-3 pt-1">
                <div className="space-y-1">
                  <div className="relative h-5 w-full rounded bg-[#0B1B30] border border-[#23436E] overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-[#2563EB] to-[#E2E8F0] transition-all duration-300"
                      style={{ width: `${scanPct}%` }}
                    />
                    <div className="absolute inset-0 flex items-center justify-center text-[11px] font-mono font-bold tabular-nums text-white drop-shadow">
                      {scanPct}%
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-sky-200">
                    <span className="truncate">{autoStats.scanStatusText ?? 'Escaneando mercado en vivo...'}</span>
                    <span className="shrink-0">
                      Win Rate Velas {selectedTimeframe}: {autoStats.causalChartWinRatePct}%
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    disabled={togglingAuto || autoStats.autoExecuteEnabled}
                    onClick={async () => {
                      setTogglingAuto(true);
                      try {
                        await onToggleAutoTrade(true);
                      } finally {
                        setTogglingAuto(false);
                      }
                    }}
                    className={`py-2.5 px-4 rounded font-bold text-sm tracking-wider uppercase flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:cursor-default ${
                      autoStats.autoExecuteEnabled
                        ? 'bg-emerald-600 text-white ring-2 ring-emerald-300/60'
                        : 'bg-[#2563EB] hover:bg-[#1D4ED8] text-white shadow-lg'
                    }`}
                  >
                    <Play className="w-4 h-4 fill-current" />
                    {togglingAuto && !autoStats.autoExecuteEnabled
                      ? 'INICIANDO...'
                      : autoStats.autoExecuteEnabled
                      ? 'ESCANEANDO (ON)'
                      : 'START'}
                  </button>

                  <button
                    type="button"
                    disabled={togglingAuto || !autoStats.autoExecuteEnabled}
                    onClick={async () => {
                      setTogglingAuto(true);
                      try {
                        await onToggleAutoTrade(false);
                      } finally {
                        setTogglingAuto(false);
                      }
                    }}
                    className={`py-2.5 px-4 rounded font-bold text-sm tracking-wider uppercase flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-default ${
                      !autoStats.autoExecuteEnabled
                        ? 'bg-[#63313B] text-rose-100 border border-rose-400/40'
                        : 'bg-[#63313B] hover:bg-[#7A3B47] text-white border border-rose-400/50'
                    }`}
                  >
                    <Square className="w-3.5 h-3.5 fill-current" />
                    STOP
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#2B4E7E] bg-[#132D4E] px-4 py-2.5 text-white">
          <div className="flex flex-wrap items-center gap-3 text-xs font-mono tabular-nums">
            <span className="font-bold text-sky-300">TRADING AUTOMÁTICO</span>
            <span>{autoStats.autoExecuteEnabled ? 'ACTIVO' : 'PAUSADO'}</span>
            <span>EUR/USD {overview.bid.toFixed(5)}</span>
            <span>Hoy {dailyExecutedCount} ops ({dailyEffectivenessPct}%)</span>
          </div>
          <button
            type="button"
            onClick={() => setShowAutoConsole(true)}
            className="px-3 py-1 rounded bg-[#2563EB] hover:bg-[#1D4ED8] text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Maximize2 className="w-3.5 h-3.5" />
            Mostrar Consola Trading Automático
          </button>
        </div>
      )}

      {/* Live EUR/USD Market Header Strip */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] px-4 py-3.5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-baseline gap-x-6 gap-y-2">
            <div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span>Par principal · Mercado en tiempo real</span>
                <span aria-hidden="true">·</span>
                <span className={`font-semibold ${sourceColorClass}`}>{sourceLabel}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">Tick {tickTimeStr}</span>
              </div>
              <div className="flex items-baseline gap-3 mt-0.5">
                <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">EUR/USD</h1>
                <span className="font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                  {overview.bid.toFixed(5)}
                </span>
                <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                  Ask {overview.ask.toFixed(5)} · Spread {overview.spreadPips} pips
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-slate-600 dark:text-slate-300 font-mono tabular-nums">
            <div>
              <span className="text-slate-400 block font-sans">Sesión actual</span>
              <span className="font-medium text-slate-900 dark:text-slate-100 font-sans">{overview.session}</span>
            </div>
            <div>
              <span className="text-slate-400 block font-sans">Régimen (6 estados)</span>
              <span className="font-medium text-slate-900 dark:text-slate-100 font-sans">{overview.detailedRegime}</span>
            </div>
            <div>
              <span className="text-slate-400 block font-sans">Bróker activo</span>
              <span className="font-medium text-slate-900 dark:text-slate-100 font-sans">
                {overview.mt5Bridge?.connected
                  ? `MT5 Directo (${overview.mt5Bridge.ticksReceived} ticks)`
                  : activeBroker
                  ? `${activeBroker.name.split(' ')[0]} · Spot Real`
                  : 'Feed Institucional'}
              </span>
            </div>
            <div>
              <span className="text-slate-400 block font-sans">Drawdown cuenta</span>
              <span className={`font-semibold ${overview.riskState.circuitBreakerActive ? 'text-rose-500' : 'text-emerald-500'}`}>
                {overview.riskState.currentDrawdownPct}% / {overview.riskConfig.maxTotalDrawdownPct}% máx
              </span>
            </div>
          </div>
        </div>
      </div>

      {(overview.guardianState.signalsSuspendedForReview || overview.guardianState.preventiveRiskReductionActive) && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs flex flex-wrap items-center justify-between gap-3 ${
            overview.guardianState.signalsSuspendedForReview
              ? 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
              : 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
          }`}
        >
          <div className="space-y-0.5">
            <div className="font-semibold">
              {overview.guardianState.signalsSuspendedForReview
                ? `SUSPENSIÓN OPERATIVA ACTIVA (${overview.guardianState.consecutiveLosses} pérdidas consecutivas)`
                : `MODO PREVENTIVO ACTIVO (${overview.guardianState.consecutiveLosses} pérdidas consecutivas)`}
            </div>
            <p className="opacity-90">
              {overview.guardianState.signalsSuspendedForReview
                ? overview.guardianState.suspensionReason
                : `Riesgo reducido automáticamente a ${overview.guardianState.effectiveRiskPct}% por operación y pausa de enfriamiento aplicada.`}
            </p>
          </div>
          <button
            onClick={onOpenGuardian}
            className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white font-semibold whitespace-nowrap shrink-0 cursor-pointer"
          >
            Auditoría y Validación Walk-Forward →
          </button>
        </div>
      )}

      {actionFeedback && (
        <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 px-4 py-2.5 text-xs text-sky-700 dark:text-sky-300">
          {actionFeedback}
        </div>
      )}

      {/* Main 12-Column Trading Desk Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left/Center Focal Anchor: Chart & Technical SMC Analyzer (8 cols) */}
        <div className="lg:col-span-8 space-y-6">
          <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] overflow-hidden">
            {/* Chart Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-[#0B111A] rounded-lg overflow-x-auto">
                {TIMEFRAMES.map((tf) => (
                  <button
                    key={tf}
                    onClick={() => onSelectTimeframe(tf)}
                    className={`px-2.5 py-1 text-xs font-mono font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      selectedTimeframe === tf
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {tf}
                  </button>
                ))}
              </div>

              {/* SMC Overlay Toggles */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => setShowOB((v) => !v)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    showOB
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                      : 'border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400'
                  }`}
                >
                  Order Blocks
                </button>
                <button
                  onClick={() => setShowFvg((v) => !v)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    showFvg
                      ? 'border-sky-500/40 bg-sky-500/10 text-sky-600 dark:text-sky-400'
                      : 'border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400'
                  }`}
                >
                  FVG
                </button>
                <button
                  onClick={() => setShowLiquidity((v) => !v)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    showLiquidity
                      ? 'border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400'
                      : 'border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400'
                  }`}
                >
                  Liquidez / S&amp;R
                </button>
                <button
                  onClick={() => setShowEmas((v) => !v)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    showEmas
                      ? 'border-slate-400/50 bg-slate-500/10 text-slate-700 dark:text-slate-200'
                      : 'border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400'
                  }`}
                >
                  EMAs 20/50
                </button>
                <button
                  onClick={() => setShowTradesOnChart((v) => !v)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    showTradesOnChart
                      ? 'border-sky-500/40 bg-sky-500/10 text-sky-600 dark:text-sky-400'
                      : 'border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400'
                  }`}
                >
                  Entradas y Salidas
                </button>
                <button
                  onClick={async () => {
                    setTogglingAuto(true);
                    try {
                      await onToggleAutoTrade(!autoStats.autoExecuteEnabled);
                    } finally {
                      setTogglingAuto(false);
                    }
                  }}
                  disabled={togglingAuto}
                  className={`px-2.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5 disabled:opacity-60 ${
                    autoStats.autoExecuteEnabled
                      ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                      : 'border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400'
                  }`}
                >
                  <Power className="w-3.5 h-3.5" />
                  {autoStats.autoExecuteEnabled ? 'Auto-Trading: Activo' : 'Auto-Trading: Pausado'}
                </button>
              </div>
            </div>

            <div className="relative">
              <CandlestickChart
                candles={overview.candles}
                technical={technical}
                signal={signal}
                autoTrades={autoTrades}
                focusedTradeId={focusedTrade?.id ?? null}
                showTradesOnChart={showTradesOnChart}
                showOrderBlocks={showOB}
                showFvg={showFvg}
                showLiquidity={showLiquidity}
                showEmas={showEmas}
                isDark={isDark}
                selectedTimeframe={selectedTimeframe}
                renderTradesOverlay={
                  showTradesOnChart
                    ? (layout: ChartOverlayLayout) => {
                        const trades = (overview.autoTrades ?? [])
                          .filter(
                            (t) =>
                              t.origin === 'EN_VIVO' ||
                              t.status === 'ABIERTA' ||
                              t.openedAt >= layout.minTimeMs
                          )
                          .slice(0, 20);
                        if (trades.length === 0) return null;

                        const minY = layout.padTop;
                        const maxY = layout.height - layout.padBottom;
                        const clampY = (y: number) => Math.max(minY + 10, Math.min(maxY - 10, y));
                        const inPlotY = (y: number) => y >= minY && y <= maxY;
                        const rightEdgeX = layout.width - layout.padRight;

                        return (
                          <svg
                            width={layout.width}
                            height={layout.height}
                            viewBox={`0 0 ${layout.width} ${layout.height}`}
                            className="pointer-events-none absolute inset-0"
                            aria-label="Marcadores de entrada y salida de señales ejecutadas"
                          >
                            {trades.map((trade) => {
                              const isHighlighted = focusedTrade?.id === trade.id;
                              const xEntry =
                                trade.openedAt < layout.minTimeMs
                                  ? layout.padLeft + layout.barStep / 2
                                  : layout.timeToX(Math.min(trade.openedAt, layout.maxTimeMs));
                              const yEntry = clampY(layout.priceToY(trade.entryPrice));

                              const xExitRaw =
                                trade.status !== 'ABIERTA' && trade.closedAt
                                  ? layout.timeToX(Math.min(trade.closedAt, layout.maxTimeMs))
                                  : rightEdgeX;

                              const isBuy = trade.direction === 'BUY';
                              const entryColor = isBuy ? '#10B981' : '#EF4444';
                              const outcomeColor = trade.status === 'GANADA' ? '#10B981' : '#EF4444';
                              const xExit = Math.max(xEntry, xExitRaw);
                              const yExit =
                                trade.exitPrice !== undefined ? clampY(layout.priceToY(trade.exitPrice)) : yEntry;
                              const pipLabel = `${trade.pnlPips >= 0 ? '+' : ''}${trade.pnlPips.toFixed(1)}p`;
                              const pipLabelW = pipLabel.length * 6.4 + 10;
                              const pipLabelX = Math.min(
                                rightEdgeX - pipLabelW - 2,
                                Math.max(layout.padLeft + 2, xExit - pipLabelW / 2)
                              );
                              const pipLabelY = isBuy
                                ? trade.status === 'GANADA'
                                  ? Math.max(minY + 2, yExit - 20)
                                  : Math.min(maxY - 16, yExit + 7)
                                : trade.status === 'GANADA'
                                ? Math.min(maxY - 16, yExit + 7)
                                : Math.max(minY + 2, yExit - 20);

                              const arrowPoints = isBuy
                                ? `${xEntry},${yEntry + 2} ${xEntry - 6},${yEntry + 13} ${xEntry + 6},${yEntry + 13}`
                                : `${xEntry},${yEntry - 2} ${xEntry - 6},${yEntry - 13} ${xEntry + 6},${yEntry - 13}`;
                              const badgeText = isBuy ? 'BUY' : 'SELL';
                              const badgeW = isBuy ? 24 : 30;
                              const badgeX = Math.min(
                                rightEdgeX - badgeW - 2,
                                Math.max(layout.padLeft + 2, xEntry - badgeW / 2)
                              );
                              const badgeY = isBuy
                                ? Math.min(maxY - 14, yEntry + 15)
                                : Math.max(minY + 2, yEntry - 28);

                              return (
                                <g key={trade.id}>
                                  {/* Solo nivel de entrada y salida (sin SL ni TP1) */}
                                  {isHighlighted && inPlotY(yEntry) && (
                                    <>
                                      <line
                                        x1={layout.padLeft}
                                        y1={yEntry}
                                        x2={rightEdgeX}
                                        y2={yEntry}
                                        stroke="#0284C7"
                                        strokeWidth={1.3}
                                        strokeDasharray="4 3"
                                      />
                                      <rect
                                        x={rightEdgeX + 2}
                                        y={yEntry - 9}
                                        width={layout.padRight - 4}
                                        height={18}
                                        fill="#0284C7"
                                      />
                                      <text
                                        x={rightEdgeX + 6}
                                        y={yEntry + 3}
                                        fill="#FFFFFF"
                                        fontSize={10}
                                        fontWeight={700}
                                        fontFamily="JetBrains Mono, monospace"
                                      >
                                        {`ENT ${trade.direction}`}
                                      </text>
                                    </>
                                  )}

                                  {trade.status !== 'ABIERTA' &&
                                    trade.closedAt &&
                                    trade.exitPrice !== undefined && (
                                      <>
                                        {isHighlighted && inPlotY(yExit) && (
                                          <>
                                            <line
                                              x1={layout.padLeft}
                                              y1={yExit}
                                              x2={rightEdgeX}
                                              y2={yExit}
                                              stroke={outcomeColor}
                                              strokeWidth={1.3}
                                              strokeDasharray="4 3"
                                            />
                                            <rect
                                              x={rightEdgeX + 2}
                                              y={yExit - 9}
                                              width={layout.padRight - 4}
                                              height={18}
                                              fill={outcomeColor}
                                            />
                                            <text
                                              x={rightEdgeX + 6}
                                              y={yExit + 3}
                                              fill="#FFFFFF"
                                              fontSize={10}
                                              fontWeight={700}
                                              fontFamily="JetBrains Mono, monospace"
                                            >
                                              SALIDA
                                            </text>
                                          </>
                                        )}
                                        <line
                                          x1={xEntry}
                                          y1={yEntry}
                                          x2={xExit}
                                          y2={yExit}
                                          stroke={outcomeColor}
                                          strokeWidth={1.8}
                                          strokeDasharray="4 3"
                                        />
                                        <circle
                                          cx={xExit}
                                          cy={yExit}
                                          r={4.2}
                                          fill={outcomeColor}
                                          stroke={isDark ? '#0E1623' : '#FFFFFF'}
                                          strokeWidth={1.3}
                                        />
                                        <rect
                                          x={pipLabelX}
                                          y={pipLabelY}
                                          width={pipLabelW}
                                          height={14}
                                          fill={isDark ? 'rgba(11, 17, 26, 0.92)' : 'rgba(255, 255, 255, 0.94)'}
                                          stroke={outcomeColor}
                                          strokeWidth={1}
                                        />
                                        <text
                                          x={pipLabelX + 4}
                                          y={pipLabelY + 10.5}
                                          fill={outcomeColor}
                                          fontSize={10}
                                          fontWeight={700}
                                          fontFamily="JetBrains Mono, monospace"
                                        >
                                          {pipLabel}
                                        </text>
                                      </>
                                    )}

                                  <g
                                    onClick={() => setFocusedTradeId(trade.id)}
                                    className="pointer-events-auto cursor-pointer"
                                  >
                                    <title>
                                      {`${trade.direction} · ${trade.strategyName} (${trade.timeframe}) | Entrada ${trade.entryPrice.toFixed(5)} | Salida ${trade.exitPrice !== undefined ? trade.exitPrice.toFixed(5) : 'Activa'} | ${trade.status} (${pipLabel})`}
                                    </title>
                                    {(trade.status === 'ABIERTA' || isHighlighted) && (
                                      <circle
                                        cx={xEntry}
                                        cy={yEntry}
                                        r={8.5}
                                        fill="none"
                                        stroke={trade.status === 'ABIERTA' ? '#0EA5E9' : '#F59E0B'}
                                        strokeWidth={1.8}
                                      />
                                    )}
                                    <polygon
                                      points={arrowPoints}
                                      fill={entryColor}
                                      stroke={isDark ? '#0E1623' : '#FFFFFF'}
                                      strokeWidth={1.3}
                                    />
                                    <rect
                                      x={badgeX}
                                      y={badgeY}
                                      width={badgeW}
                                      height={12}
                                      rx={2}
                                      fill={entryColor}
                                    />
                                    <text
                                      x={badgeX + 3}
                                      y={badgeY + 9}
                                      fill="#FFFFFF"
                                      fontSize={9}
                                      fontWeight={700}
                                      fontFamily="JetBrains Mono, monospace"
                                    >
                                      {badgeText}
                                    </text>
                                  </g>
                                </g>
                              );
                            })}
                          </svg>
                        );
                      }
                    : undefined
                }
              />

              {/* Overlaid Entry & Exit HUD (without SL/TP1) driven by overview.autoTrades */}
              {showTradesOnChart && focusedTrade && (
                <div className="pointer-events-none absolute top-11 left-3 right-28 flex flex-wrap items-center justify-between gap-2">
                  <div className="pointer-events-auto inline-flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-md border border-slate-200/80 dark:border-slate-700/80 bg-white/90 dark:bg-[#0B111A]/90 backdrop-blur-sm px-2.5 py-1 text-[11px] font-mono tabular-nums shadow-sm">
                    <span
                      className={`inline-flex items-center gap-1 font-bold ${
                        focusedTrade.direction === 'BUY' ? 'text-emerald-500' : 'text-rose-500'
                      }`}
                    >
                      {focusedTrade.direction === 'BUY' ? (
                        <ArrowUp className="w-3.5 h-3.5" />
                      ) : (
                        <ArrowDown className="w-3.5 h-3.5" />
                      )}
                      {focusedTrade.direction}
                    </span>
                    <span className="font-sans font-medium text-slate-700 dark:text-slate-200">
                      {focusedTrade.origin === 'EN_VIVO' ? 'En Vivo' : `Velas ${focusedTrade.timeframe}`}
                    </span>
                    <span className="text-sky-500">Entrada {focusedTrade.entryPrice.toFixed(5)}</span>
                    <span className="text-slate-600 dark:text-slate-300">
                      Salida {focusedTrade.exitPrice !== undefined ? focusedTrade.exitPrice.toFixed(5) : 'En curso'}
                    </span>
                    <span className={focusedTrade.pnlUsd >= 0 ? 'text-emerald-500 font-semibold' : 'text-rose-500 font-semibold'}>
                      {focusedTrade.pnlPips >= 0 ? '+' : ''}
                      {focusedTrade.pnlPips.toFixed(1)}p ({focusedTrade.status})
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* Real-Time Data Feed & Direct MT5 Bridge Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-[#0B111A] text-xs">
              <div className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
                <Radio className={`w-3.5 h-3.5 shrink-0 ${overview.mt5Bridge?.connected ? 'text-emerald-500' : 'text-sky-500'}`} />
                <span>
                  {overview.mt5Bridge?.connected
                    ? `Conectado directamente a su terminal MT5 (${overview.mt5Bridge.brokerServer}) · Velas y precios 100% de su bróker.`
                    : `Precios reales Swissquote BBO + Velas ${
                        overview.dataQuality.candleSource === 'KRAKEN_OHLC_REAL'
                          ? 'Kraken EUR/USD OHLC'
                          : overview.dataQuality.candleSource === 'YAHOO_FINANCE_REAL'
                          ? 'Yahoo Finance OHLC'
                          : 'Ticks en vivo'
                      } (${overview.candles.length} barras) · Conecte MT5 para usar el spread exacto de su bróker.`}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => onEvaluateReal(true)}
                  disabled={isEvaluating}
                  className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-sky-500/10 hover:text-sky-500 text-slate-700 dark:text-slate-300 transition-colors cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-1.5"
                >
                  <RefreshCw className={`w-3 h-3 ${isEvaluating ? 'animate-spin' : ''}`} />
                  Sincronizar Feed Real
                </button>
                <button
                  onClick={onOpenBrokerMt5}
                  className="px-2.5 py-1 rounded-md bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  {overview.mt5Bridge?.connected ? 'Estado MT5 Directo →' : 'Conectar MT5 Bróker Directo →'}
                </button>
              </div>
            </div>
          </div>

          {/* Recuadro Diario: Entradas ejecutadas durante el día y porcentaje de efectividad */}
          <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Rendimiento del Día (Hoy)
              </h2>
              <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {todayLiveTrades.length > 0 ? 'Operaciones en Vivo hoy' : 'Evaluación del día'} ·{' '}
                {new Date().toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' })}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-[#0B111A]">
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Entradas ejecutadas durante el día
                </div>
                <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                  {dailyExecutedCount}
                </div>
                <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {dailyWinsCount} ganadas · {dailyLossesCount} perdidas · {dailyOpenCount} abierta{dailyOpenCount === 1 ? '' : 's'}
                </div>
              </div>
              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-[#0B111A]">
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Porcentaje de efectividad del día
                </div>
                <div
                  className={`mt-1 font-mono text-2xl font-bold tabular-nums ${
                    dailyClosedTrades.length === 0
                      ? 'text-slate-500 dark:text-slate-400'
                      : dailyEffectivenessPct >= 50
                      ? 'text-emerald-500'
                      : 'text-rose-500'
                  }`}
                >
                  {dailyClosedTrades.length > 0 ? `${dailyEffectivenessPct}%` : '0%'}
                </div>
                <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {dailyClosedTrades.length > 0
                    ? `${dailyWinsCount} de ${dailyClosedTrades.length} operaciones cerradas en ganancia`
                    : 'Sin operaciones cerradas registradas hoy todavía'}
                </div>
              </div>
            </div>
          </div>

          {/* Module 1: Smart Technical Analyzer Breakdown */}
          <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724]">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Analizador Técnico Inteligente ({selectedTimeframe})
              </h2>
              <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                Tendencia {technical.trend} · RSI {technical.rsi14} · ATR {technical.atr14Pips} pips · Momentum {technical.momentumScore}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-slate-200 dark:divide-slate-800">
              <div className="p-4 space-y-2.5">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Order Blocks y Fair Value Gaps
                </div>
                <div className="space-y-1.5 text-xs">
                  {technical.orderBlocks.slice(-2).map((ob) => (
                    <div key={ob.id} className="flex items-center justify-between font-mono tabular-nums">
                      <span className={ob.type === 'bullish' ? 'text-emerald-500' : 'text-rose-500'}>
                        OB {ob.type === 'bullish' ? 'Alcista' : 'Bajista'}
                      </span>
                      <span className="text-slate-600 dark:text-slate-300">
                        {ob.low.toFixed(5)}–{ob.high.toFixed(5)}
                      </span>
                    </div>
                  ))}
                  {technical.fvgs.slice(-2).map((fvg) => (
                    <div key={fvg.id} className="flex items-center justify-between font-mono tabular-nums">
                      <span className="text-sky-500">FVG {fvg.type === 'bullish' ? 'Alcista' : 'Bajista'}</span>
                      <span className="text-slate-600 dark:text-slate-300">
                        {fvg.bottom.toFixed(5)}–{fvg.top.toFixed(5)}
                      </span>
                    </div>
                  ))}
                  {technical.orderBlocks.length === 0 && technical.fvgs.length === 0 && (
                    <p className="text-slate-500">Sin desequilibrios activos en esta ventana.</p>
                  )}
                </div>
              </div>

              <div className="p-4 space-y-2.5">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Soportes, Resistencias y Liquidez
                </div>
                <div className="space-y-1.5 text-xs font-mono tabular-nums">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400 font-sans">Resistencia clave</span>
                    <span className="text-rose-500 font-medium">{technical.resistances[0]?.toFixed(5) ?? '—'}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400 font-sans">Soporte clave</span>
                    <span className="text-emerald-500 font-medium">{technical.supports[0]?.toFixed(5) ?? '—'}</span>
                  </div>
                  {technical.liquidityZones.map((lz) => (
                    <div key={lz.id} className="flex items-center justify-between">
                      <span className="text-slate-400 font-sans">{lz.type} {lz.swept ? '(Barrida)' : '(Pendiente)'}</span>
                      <span className="text-slate-700 dark:text-slate-200">{lz.price.toFixed(5)}</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="p-4 space-y-2.5">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Estructura y Patrones de Velas
                </div>
                <div className="space-y-1.5 text-xs">
                  {technical.structureEvents.map((ev) => (
                    <div key={ev.id} className="flex items-center justify-between">
                      <span className={ev.direction === 'bullish' ? 'text-emerald-500 font-medium' : 'text-rose-500 font-medium'}>
                        {ev.label}
                      </span>
                      <span className="font-mono tabular-nums text-slate-500">{ev.price.toFixed(5)}</span>
                    </div>
                  ))}
                  {technical.patterns.map((pat) => (
                    <div key={pat.name} className="flex items-center justify-between">
                      <span className="text-slate-700 dark:text-slate-300">{pat.name}</span>
                      <span className="font-mono tabular-nums text-slate-400">{pat.confidence}%</span>
                    </div>
                  ))}
                  {technical.structureEvents.length === 0 && technical.patterns.length === 0 && (
                    <p className="text-slate-500">Estructura en consolidación sin patrón extremo.</p>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* 24+ Live Quantitative Variables Panel */}
          <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724]">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Variables Cuantitativas en Vivo (24+ Features · {overview.quantFeatures.timeframe})
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Calculado sobre velas cerradas (vela en formación marcada aparte). Tick-VWAP y Tick Volume reflejan actividad de ticks del bróker.
                </p>
              </div>
              <span className="font-mono text-[11px] tabular-nums text-slate-400">
                UTC {overview.quantFeatures.dayOfWeekUtc} · {overview.quantFeatures.isFormingCandle ? 'Vela activa en formación' : 'Vela cerrada'}
              </span>
            </div>

            <div className="p-4 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5 text-xs font-mono tabular-nums">
              {[
                ['EMA 9 / 21', `${overview.quantFeatures.ema9.toFixed(5)} / ${overview.quantFeatures.ema21.toFixed(5)}`],
                ['EMA 50 / 200', `${overview.quantFeatures.ema50.toFixed(5)} / ${overview.quantFeatures.ema200.toFixed(5)}`],
                ['ADX 14 / RSI 14', `${overview.quantFeatures.adx14} / ${overview.quantFeatures.rsi14}`],
                ['ATR 14 / Spread', `${overview.quantFeatures.atr14Pips}p / ${overview.quantFeatures.spreadPips}p`],
                ['MACD / Hist', `${overview.quantFeatures.macdLine} / ${overview.quantFeatures.macdHistogram}`],
                ['BB Sup / Inf', `${overview.quantFeatures.bollingerUpper.toFixed(5)} / ${overview.quantFeatures.bollingerLower.toFixed(5)}`],
                ['Tick-VWAP', `${overview.quantFeatures.tickVwap.toFixed(5)}`],
                ['Tick Vol / Ratio', `${overview.quantFeatures.tickVolume} (${overview.quantFeatures.tickVolumeRatio}x)`],
                ['Dist. Max/Min Día', `${overview.quantFeatures.distDailyHighPips}p / ${overview.quantFeatures.distDailyLowPips}p`],
                ['Dist. S/R', `${overview.quantFeatures.distSupportPips}p / ${overview.quantFeatures.distResistancePips}p`],
                ['Cuerpo / Mechas', `${overview.quantFeatures.candleBodyPips}p · ${overview.quantFeatures.upperWickPips}/${overview.quantFeatures.lowerWickPips}p`],
                ['Vol 5m/15m/60m', `${overview.quantFeatures.vol5mPips}/${overview.quantFeatures.vol15mPips}/${overview.quantFeatures.vol60mPips}p`],
                ['Dir 10/20/50', `${overview.quantFeatures.dirLast10}% / ${overview.quantFeatures.dirLast20}% / ${overview.quantFeatures.dirLast50}%`],
                ['Dist EMA9-50', `${overview.quantFeatures.ema9To50DistPips >= 0 ? '+' : ''}${overview.quantFeatures.ema9To50DistPips} pips`],
                ['Sesión LON / NY', `${overview.quantFeatures.londonSessionActive ? 'ON' : 'OFF'} / ${overview.quantFeatures.nySessionActive ? 'ON' : 'OFF'}`],
                ['Ancho Bollinger', `${overview.quantFeatures.bollingerWidthPips} pips`],
              ].map(([label, val]) => (
                <div key={label} className="p-2 rounded-lg bg-slate-50 dark:bg-[#0B111A]">
                  <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400 truncate">{label}</div>
                  <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5 truncate" title={val}>{val}</div>
                </div>
              ))}
            </div>
          </div>

          {/* OTC Microstructure & Institutional Liquidity Panel */}
          <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724]">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Microestructura de Ticks y Liquidez OTC
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {overview.microstructure.executionVerdictReason}
                </p>
              </div>
              <span
                className={`font-mono text-xs font-bold ${
                  overview.microstructure.executionVerdict === 'OPTIMA'
                    ? 'text-emerald-500'
                    : overview.microstructure.executionVerdict === 'NORMAL'
                    ? 'text-sky-500'
                    : 'text-rose-500'
                }`}
              >
                EJECUCIÓN {overview.microstructure.executionVerdict}
              </span>
            </div>

            <div className="p-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono tabular-nums">
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#0B111A]">
                <div className="font-sans text-[10px] text-slate-500 dark:text-slate-400">Ritmo de Ticks</div>
                <div className="font-semibold text-slate-900 dark:text-white mt-0.5">
                  {overview.microstructure.tickRatePerMin}/min
                </div>
                <div className="text-[10px] text-slate-400">
                  {overview.microstructure.avgInterTickMs} ms · {overview.microstructure.ticksSampled} muestreados
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#0B111A]">
                <div className="font-sans text-[10px] text-slate-500 dark:text-slate-400">Spread vs Avg 5m / P95</div>
                <div className="font-semibold text-slate-900 dark:text-white mt-0.5">
                  {overview.microstructure.currentSpreadPips}p / {overview.microstructure.avgSpread5mPips}p
                </div>
                <div className="text-[10px] text-slate-400">
                  P95 {overview.microstructure.p95SpreadPips}p · Z={overview.microstructure.spreadZScore}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#0B111A]">
                <div className="font-sans text-[10px] text-slate-500 dark:text-slate-400">Flujo Bid/Ask (Upticks)</div>
                <div
                  className={`font-semibold mt-0.5 ${
                    overview.microstructure.bidAskImbalancePct >= 0 ? 'text-emerald-500' : 'text-rose-500'
                  }`}
                >
                  {overview.microstructure.bidAskImbalancePct >= 0 ? '+' : ''}
                  {overview.microstructure.bidAskImbalancePct}%
                </div>
                <div className="text-[10px] text-slate-400">
                  Upticks {overview.microstructure.uptickRatioPct}% · Vol1m {overview.microstructure.intraminuteVolPips}p
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#0B111A]">
                <div className="font-sans text-[10px] text-slate-500 dark:text-slate-400">Zonas BSL/SSL y Spread/ATR</div>
                <div className="font-semibold text-slate-900 dark:text-white mt-0.5">
                  {overview.institutionalLiquidity.sweptZonesCount} barridas · {overview.institutionalLiquidity.spreadToAtrPct}%
                </div>
                <div className="text-[10px] text-slate-400">
                  {overview.institutionalLiquidity.activeLiquidityPools.length} piscinas activas M15
                </div>
              </div>
            </div>

            <div className="px-4 py-2 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
              {overview.institutionalLiquidity.otcNotice}
            </div>
          </div>
        </div>

        {/* Right Column: Active Signal / Abstention Engine & Mobile Push (4 cols) */}
        <div className="lg:col-span-4 space-y-6">
          <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] overflow-hidden">
            <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Quant Research Pro · {signal.strategyName ?? `${overview.strategyRanking.length} Estrategias`} · {signal.timeframe}
                </div>
                <div className="flex items-center gap-2 mt-1">
                  {signal.direction === 'BUY' && <TrendingUp className="w-5 h-5 text-emerald-500" />}
                  {signal.direction === 'SELL' && <TrendingDown className="w-5 h-5 text-rose-500" />}
                  {signal.direction === 'ABSTENERSE' && <PauseCircle className="w-5 h-5 text-amber-500" />}
                  <span
                    className={`text-xl font-bold tracking-tight ${
                      signal.direction === 'BUY'
                        ? 'text-emerald-500'
                        : signal.direction === 'SELL'
                        ? 'text-rose-500'
                        : 'text-amber-500'
                    }`}
                  >
                    {signal.direction === 'ABSTENERSE' ? 'WAIT (ABSTENERSE)' : `SEÑAL ${signal.direction}`}
                  </span>
                </div>
              </div>

              <div className="text-right">
                <div className="text-xs text-slate-500 dark:text-slate-400">Score técnico</div>
                <div className="font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                  {signal.opportunityScore ?? signal.confidence}/100
                </div>
                <div className="text-[11px] font-mono tabular-nums text-slate-400">
                  Prob. calibrada Pg {signal.confidence}%
                </div>
              </div>
            </div>

            {overview.quantResearch && (
              <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0B111A] grid grid-cols-2 gap-2 text-[11px] font-mono tabular-nums">
                <div className="p-2 rounded-md bg-white dark:bg-[#0F1724] border border-slate-200/70 dark:border-slate-800">
                  <div className="font-sans text-[10px] text-slate-500 dark:text-slate-400">Selector Adaptativo</div>
                  <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5 truncate">
                    {overview.quantResearch.adaptiveSelector.activeRegime} · {overview.quantResearch.adaptiveSelector.allowedStrategies.length} activas
                  </div>
                </div>
                <div className="p-2 rounded-md bg-white dark:bg-[#0F1724] border border-slate-200/70 dark:border-slate-800">
                  <div className="font-sans text-[10px] text-slate-500 dark:text-slate-400">Kalman Filter</div>
                  <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5 truncate">
                    {overview.quantResearch.kalman.kalmanSlopePips >= 0 ? '+' : ''}
                    {overview.quantResearch.kalman.kalmanSlopePips}p · Z={overview.quantResearch.kalman.innovationZScore}
                  </div>
                </div>
                <div className="p-2 rounded-md bg-white dark:bg-[#0F1724] border border-slate-200/70 dark:border-slate-800">
                  <div className="font-sans text-[10px] text-slate-500 dark:text-slate-400">GARCH(1,1)</div>
                  <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5 truncate">
                    {overview.quantResearch.garch.conditionalVolPips}p ({overview.quantResearch.garch.volRatio}x) · {overview.quantResearch.garch.volRegime}
                  </div>
                </div>
                <div className="p-2 rounded-md bg-white dark:bg-[#0F1724] border border-slate-200/70 dark:border-slate-800">
                  <div className="font-sans text-[10px] text-slate-500 dark:text-slate-400">Meta-Label / Conformal</div>
                  <div
                    className={`font-semibold mt-0.5 truncate ${
                      overview.quantResearch.conformal.abstainForUncertainty || !overview.quantResearch.metaLabeling.takeTrade
                        ? 'text-amber-500'
                        : 'text-emerald-500'
                    }`}
                  >
                    {overview.quantResearch.metaLabeling.metaScorePct}% · [{overview.quantResearch.conformal.lowerProbPct}–{overview.quantResearch.conformal.upperProbPct}%]
                  </div>
                </div>
              </div>
            )}

            {signal.opportunityTierLabel && (
              <div className="px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0B111A] flex items-center justify-between text-xs">
                <span className="text-slate-500 dark:text-slate-400">Clasificación de oportunidad</span>
                <span className="font-semibold text-slate-900 dark:text-slate-100">{signal.opportunityTierLabel}</span>
              </div>
            )}

            {signal.direction !== 'ABSTENERSE' ? (
              <div className="p-4 space-y-4">
                <div className="grid grid-cols-2 gap-3 font-mono tabular-nums text-sm">
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#0B111A]">
                    <div className="text-[11px] font-sans text-slate-500 dark:text-slate-400">Entrada</div>
                    <div className="font-semibold text-slate-900 dark:text-white mt-0.5">{signal.entry.toFixed(5)}</div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#0B111A]">
                    <div className="text-[11px] font-sans text-slate-500 dark:text-slate-400">Stop Loss (ATR)</div>
                    <div className="font-semibold text-rose-500 mt-0.5">{signal.stopLoss.toFixed(5)}</div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#0B111A]">
                    <div className="text-[11px] font-sans text-slate-500 dark:text-slate-400">Take Profit 1</div>
                    <div className="font-semibold text-emerald-500 mt-0.5">{signal.takeProfit1.toFixed(5)}</div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#0B111A]">
                    <div className="text-[11px] font-sans text-slate-500 dark:text-slate-400">Riesgo / Beneficio</div>
                    <div className="font-semibold text-slate-900 dark:text-white mt-0.5">1:{signal.riskReward}</div>
                  </div>
                </div>

                <div className="border-t border-slate-200 dark:border-slate-800 pt-3 space-y-2 text-xs">
                  {signal.expectedValue && (
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500 dark:text-slate-400">Valor Esperado Real (EV)</span>
                      <span className={`font-mono font-semibold tabular-nums ${signal.expectedValue.positiveAfterCosts ? 'text-emerald-500' : 'text-rose-500'}`}>
                        {signal.expectedValue.evUsd >= 0 ? '+' : ''}${signal.expectedValue.evUsd} ({signal.expectedValue.evPips >= 0 ? '+' : ''}{signal.expectedValue.evPips}p) · Costos ${signal.expectedValue.executionCostUsd}
                      </span>
                    </div>
                  )}
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 dark:text-slate-400">
                      Lotaje dinámico ({overview.guardianState.effectiveRiskPct}% riesgo)
                    </span>
                    <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {signal.recommendedLots.toFixed(2)} lotes (${signal.riskAmountUsd})
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 dark:text-slate-400">Trailing Stop dinámico</span>
                    <span className="font-mono tabular-nums text-sky-500">
                      {signal.trailingStop.enabled
                        ? `${signal.trailingStop.breakEvenMoved ? 'Break-Even activo' : `Activa en +${signal.trailingStop.activationR}R`} · ${signal.trailingStop.currentStop.toFixed(5)}`
                        : 'Desactivado'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 dark:text-slate-400">Take Profit 2 (extendido)</span>
                    <span className="font-mono tabular-nums text-emerald-500">{signal.takeProfit2.toFixed(5)}</span>
                  </div>
                </div>

                {overview.riskConfig.executionMode === 'manual_confirmed' ? (
                  <button
                    onClick={onExecuteManual}
                    disabled={signal.executedManually}
                    className="w-full py-2.5 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {signal.executedManually ? 'Orden enviada al bróker (Demo)' : 'Confirmar y Enviar Orden Manual (2FA)'}
                  </button>
                ) : (
                  <div className="rounded-lg bg-slate-50 dark:bg-[#0B111A] px-3 py-2 text-xs text-slate-600 dark:text-slate-300">
                    Modo activo: <strong>Solo Señales</strong>. Active «Ejecución Manual Confirmada» en Bróker y 2FA cuando desee enviar órdenes a su cuenta demo.
                  </div>
                )}
              </div>
            ) : (
              <div className="p-4 space-y-3">
                <div className="flex items-start gap-2.5 rounded-lg bg-amber-500/10 border border-amber-500/20 p-3 text-xs text-amber-700 dark:text-amber-300">
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                  <p className="leading-relaxed">
                    {signal.abstentionReason ?? 'WAIT: Sin ventaja estadística neta tras costos. El sistema protege el capital absteniéndose de operar.'}
                  </p>
                </div>
              </div>
            )}

            {signal.evaluatedCandidates && signal.evaluatedCandidates.length > 0 && (
              <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    Escáner Bidireccional (BUY / SELL)
                  </span>
                  <span className="font-mono text-[11px] text-slate-400">
                    {signal.evaluatedCandidates.length} candidatas
                  </span>
                </div>
                <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {signal.evaluatedCandidates.slice(0, 4).map((cand, idx) => (
                    <div key={`${cand.strategyId}-${cand.direction}-${cand.timeframe}-${idx}`} className="py-1.5 flex items-center justify-between gap-2 text-[11px]">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className={`font-mono font-bold ${cand.direction === 'BUY' ? 'text-emerald-500' : 'text-rose-500'}`}>
                            {cand.direction}
                          </span>
                          <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                            {cand.strategyName}
                          </span>
                          <span className="font-mono text-slate-400">{cand.timeframe}</span>
                        </div>
                        {cand.blockedByHardRule && (
                          <div className="text-[10px] text-amber-500 truncate" title={cand.blockedByHardRule}>
                            {cand.blockedByHardRule}
                          </div>
                        )}
                      </div>
                      <div className="text-right font-mono tabular-nums shrink-0">
                        <div className={cand.passed ? 'text-emerald-500 font-semibold' : 'text-slate-600 dark:text-slate-300'}>
                          {cand.technicalScore}/100 · Pg {cand.calibratedWinProbPct}%
                        </div>
                        <div className={`text-[10px] ${cand.expectedValue.positiveAfterCosts ? 'text-emerald-500' : 'text-rose-500'}`}>
                          EV {cand.expectedValue.evUsd >= 0 ? '+' : ''}${cand.expectedValue.evUsd}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 space-y-3 text-xs">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="font-semibold text-slate-700 dark:text-slate-200">Expectativa Neta &amp; Costos Reales</span>
                  <span
                    className={`font-mono font-semibold tabular-nums ${
                      overview.tripleBarrier.hasPositiveEdgeAfterCosts ? 'text-emerald-500' : 'text-amber-500'
                    }`}
                  >
                    EV {overview.tripleBarrier.netStatisticalEdgePips >= 0 ? '+' : ''}
                    {overview.tripleBarrier.netStatisticalEdgePips} pips
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2 font-mono tabular-nums text-[11px]">
                  <div className="p-2 rounded-md bg-slate-50 dark:bg-[#0B111A]">
                    <span className="text-slate-400 font-sans block">Pg / Pp Calibrada</span>
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {overview.tripleBarrier.tpProbabilityPct}% / {100 - overview.tripleBarrier.tpProbabilityPct}%
                    </span>
                  </div>
                  <div className="p-2 rounded-md bg-slate-50 dark:bg-[#0B111A]">
                    <span className="text-slate-400 font-sans block">R:R / Est.</span>
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      1:{overview.tripleBarrier.riskReward} · {overview.tripleBarrier.expectedMinutesToTarget}m
                    </span>
                  </div>
                  <div className="p-2 rounded-md bg-slate-50 dark:bg-[#0B111A]">
                    <span className="text-slate-400 font-sans block">Costos Totales</span>
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {overview.tripleBarrier.totalExecutionCostPips} pips
                    </span>
                  </div>
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="font-semibold text-slate-700 dark:text-slate-200">Consenso Tri-IA Independiente</span>
                  <span className={`font-mono font-bold ${overview.triConsensus.consensusAligned ? 'text-emerald-500' : 'text-amber-500'}`}>
                    {overview.triConsensus.finalAction}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2 font-mono text-[11px]">
                  {overview.triConsensus.engines.map((eng) => (
                    <div key={eng.id} className="p-2 rounded-md bg-slate-50 dark:bg-[#0B111A]" title={eng.rationale}>
                      <div className="font-sans text-[10px] text-slate-500 dark:text-slate-400 truncate">
                        {eng.id === 'ia1_tecnica' ? 'IA 1 SmartEntry' : eng.id === 'ia2_ml' ? 'IA 2 EV/Prob' : 'IA 3 Riesgo'}
                      </div>
                      <div
                        className={`font-bold mt-0.5 ${
                          eng.verdict === 'BUY'
                            ? 'text-emerald-500'
                            : eng.verdict === 'SELL'
                            ? 'text-rose-500'
                            : 'text-amber-500'
                        }`}
                      >
                        {eng.verdict} · {eng.confidencePct}{eng.id === 'ia2_ml' ? '%' : '/100'}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {signal.shapAttributions && signal.shapAttributions.length > 0 && (
              <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    Explicabilidad Local SHAP (Contribución pp)
                  </span>
                  <span className="font-mono text-[10px] text-slate-400">Sin caja negra</span>
                </div>
                <div className="space-y-1.5">
                  {signal.shapAttributions.map((attr) => {
                    const widthPct = Math.min(100, Math.max(8, Math.round(Math.abs(attr.contributionPp) * 7.5)));
                    const pos = attr.contributionPp >= 0;
                    return (
                      <div key={attr.feature} className="space-y-0.5">
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="text-slate-700 dark:text-slate-300 truncate" title={attr.value}>
                            {attr.feature} <span className="font-mono text-slate-400">({attr.value})</span>
                          </span>
                          <span className={`font-mono font-bold tabular-nums shrink-0 ${pos ? 'text-emerald-500' : 'text-rose-500'}`}>
                            {pos ? '+' : ''}
                            {attr.contributionPp.toFixed(1)} pp
                          </span>
                        </div>
                        <div className="w-full h-1 rounded bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className={`h-full ${pos ? 'bg-emerald-500' : 'bg-rose-500'}`}
                            style={{ width: `${widthPct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                Reglas Duras y Calidad ({signal.filters.length} controles)
              </div>
              <div className="space-y-1.5">
                {signal.filters.map((f) => (
                  <div key={f.id} className="flex items-start justify-between gap-2 text-xs">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className={`w-4 h-4 rounded flex items-center justify-center shrink-0 text-[10px] font-bold ${
                          f.passed
                            ? 'bg-emerald-500/15 text-emerald-500'
                            : 'bg-rose-500/15 text-rose-500'
                        }`}
                      >
                        {f.passed ? <Check className="w-3 h-3" /> : '✕'}
                      </span>
                      <span className="font-medium text-slate-800 dark:text-slate-200 truncate">{f.name}</span>
                    </div>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 text-right truncate max-w-[170px]" title={f.detail}>
                      {f.passed ? 'Aprobado' : 'Bloqueado'}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {signal.validationReport && (
              <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    Diagnóstico Estructural (11 Condiciones)
                  </span>
                  <span
                    className={`font-mono font-bold ${
                      signal.validationReport.decision === 'BUY_CANDIDATE'
                        ? 'text-emerald-500'
                        : signal.validationReport.decision === 'SELL_CANDIDATE'
                        ? 'text-rose-500'
                        : 'text-amber-500'
                    }`}
                  >
                    {signal.validationReport.decision}
                  </span>
                </div>

                <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  H1 vs EMA50: {signal.validationReport.h1CloseVsEma50Pips >= 0 ? '+' : ''}
                  {signal.validationReport.h1CloseVsEma50Pips}p · {signal.timeframe} vs EMA50:{' '}
                  {signal.validationReport.m15CloseVsEma50Pips >= 0 ? '+' : ''}
                  {signal.validationReport.m15CloseVsEma50Pips}p · Pendiente:{' '}
                  {signal.validationReport.ema50SlopePips >= 0 ? '+' : ''}
                  {signal.validationReport.ema50SlopePips}p
                </div>

                <div className="divide-y divide-slate-100 dark:divide-slate-800/80 text-[11px]">
                  {signal.validationReport.checks.map((chk) => (
                    <div key={chk.key} className="py-1.5 flex items-start justify-between gap-2">
                      <span className={chk.passed ? 'text-emerald-600 dark:text-emerald-400 font-medium' : 'text-rose-600 dark:text-rose-400 font-medium'}>
                        {chk.passed ? '✓ ' : '✕ '}
                        {chk.label}
                      </span>
                      <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400 text-right shrink-0 max-w-[165px] truncate" title={`${chk.expected} | ${chk.actual}`}>
                        {chk.actual}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* AI Risk Guardian Live Summary Card */}
          <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  AI Risk Guardian · Autoprotección
                </div>
                <div
                  className={`text-sm font-bold mt-0.5 ${
                    overview.guardianAssessment.protectionLevel === 'NIVEL_1_NORMAL'
                      ? 'text-emerald-500'
                      : overview.guardianAssessment.protectionLevel === 'NIVEL_2_PREVENTIVO'
                      ? 'text-amber-500'
                      : 'text-rose-500'
                  }`}
                >
                  {overview.guardianAssessment.protectionLevel === 'NIVEL_1_NORMAL'
                    ? 'Nivel 1 · Protección Normal'
                    : overview.guardianAssessment.protectionLevel === 'NIVEL_2_PREVENTIVO'
                    ? 'Nivel 2 · Protección Preventiva'
                    : 'Nivel 3 · Emergencia Crítica'}
                </div>
              </div>
              <div className="text-right">
                <div className="text-[11px] text-slate-400">AI Risk Score</div>
                <div className="font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-white">
                  {overview.guardianAssessment.totalScore}/100
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between text-xs pt-2 border-t border-slate-100 dark:border-slate-800">
              <span className="text-slate-500 dark:text-slate-400">
                Veredicto: <strong className="text-slate-800 dark:text-slate-200">{overview.guardianAssessment.verdictLabel}</strong>
              </span>
              <button
                onClick={onOpenGuardian}
                className="text-sky-500 hover:text-sky-400 font-semibold cursor-pointer whitespace-nowrap shrink-0"
              >
                Abrir Guardián →
              </button>
            </div>
          </div>

          <MobilePushPreview
            signal={signal}
            notifications={overview.notifications}
            onTestPush={onTestPush}
            onMarkAllRead={onMarkAllRead}
          />
        </div>
      </div>
    </div>
  );
};
