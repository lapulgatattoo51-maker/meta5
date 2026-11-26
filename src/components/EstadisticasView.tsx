import React, { useEffect, useState } from 'react';
import { BarChart3 } from 'lucide-react';
import type { BacktestResult, MarketOverviewPayload } from '../types/forex';

interface EstadisticasViewProps {
  overview: MarketOverviewPayload;
}

export const EstadisticasView: React.FC<EstadisticasViewProps> = ({ overview }) => {
  const [filterStatus, setFilterStatus] = useState<'TODAS' | 'OPERADAS' | 'ABSTENCION'>('TODAS');
  const [perfStats, setPerfStats] = useState<BacktestResult | null>(null);

  useEffect(() => {
    fetch('/api/lab/backtest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        modelId: 'Ensemble',
        timeframe: 'M15',
        profile: overview.riskConfig.profile,
        spreadPips: overview.spreadPips || 0.3,
        commissionPerLotUsd: 3.5,
        slippagePips: 0.2,
        lookbackBars: 1500,
      }),
    })
      .then((r) => r.json())
      .then((d) => {
        if (d.ok) setPerfStats(d.result);
      })
      .catch(() => {});
  }, [overview.riskConfig.profile]);

  const history = overview.signalHistory.filter((item) => {
    if (filterStatus === 'ABSTENCION') return item.direction === 'ABSTENERSE';
    if (filterStatus === 'OPERADAS') return item.direction !== 'ABSTENERSE';
    return true;
  });

  const closedTrades = overview.signalHistory.filter((s) => typeof s.pnlUsd === 'number');
  const wins = closedTrades.filter((s) => (s.pnlUsd ?? 0) > 0);
  const netRealizedUsd = closedTrades.reduce((acc, s) => acc + (s.pnlUsd ?? 0), 0);
  const winRateRealized = closedTrades.length > 0 ? Math.round((wins.length / closedTrades.length) * 1000) / 10 : 0;

  return (
    <div className="space-y-6">
      {/* Top Performance Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Operaciones Ganadoras (OOS / Demo)</div>
          <div className="font-mono text-2xl font-bold tabular-nums text-emerald-500 mt-1">
            {perfStats ? `${perfStats.outOfSampleWinRate}%` : `${winRateRealized}%`}
          </div>
          <div className="text-[11px] text-slate-400 font-mono tabular-nums mt-0.5">
            Demo reciente: {wins.length}/{closedTrades.length} ({winRateRealized}%)
          </div>
        </div>

        <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Beneficio Neto</div>
          <div className={`font-mono text-2xl font-bold tabular-nums mt-1 ${netRealizedUsd >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
            {netRealizedUsd >= 0 ? '+' : ''}${netRealizedUsd.toFixed(2)}
          </div>
          <div className="text-[11px] text-slate-400 font-mono tabular-nums mt-0.5">
            Balance: ${overview.riskConfig.accountBalanceUsd.toLocaleString('en-US')}
          </div>
        </div>

        <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Drawdown Máximo</div>
          <div className="font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white mt-1">
            {perfStats ? `${perfStats.maxDrawdownPct}%` : `${overview.riskState.currentDrawdownPct}%`}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">
            Límite configurado: {overview.riskConfig.maxTotalDrawdownPct}%
          </div>
        </div>

        <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Profit Factor</div>
          <div className="font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white mt-1">
            {perfStats ? perfStats.profitFactor : '—'}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">
            Perfil activo: {overview.riskConfig.profile}
          </div>
        </div>
      </div>

      {/* Timeframe & Session Breakdown */}
      {perfStats && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-sky-500" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Rentabilidad por Temporalidad
              </h3>
            </div>
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                  <th className="text-left px-4 py-2.5 font-medium">Marco</th>
                  <th className="text-right px-3 py-2.5 font-medium">Señales</th>
                  <th className="text-right px-3 py-2.5 font-medium">Win Rate</th>
                  <th className="text-right px-4 py-2.5 font-medium">Profit Factor</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                {perfStats.byTimeframe.map((row) => (
                  <tr key={row.timeframe}>
                    <td className="px-4 py-2.5 font-semibold text-slate-900 dark:text-white">{row.timeframe}</td>
                    <td className="px-3 py-2.5 text-right text-slate-600 dark:text-slate-300">{row.trades}</td>
                    <td className="px-3 py-2.5 text-right text-emerald-500 font-semibold">{row.winRate}%</td>
                    <td className="px-4 py-2.5 text-right text-slate-700 dark:text-slate-200">{row.profitFactor}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Rendimiento por Sesión de Mercado
              </h3>
            </div>
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                  <th className="text-left px-4 py-2.5 font-medium">Sesión</th>
                  <th className="text-right px-3 py-2.5 font-medium">Operaciones</th>
                  <th className="text-right px-3 py-2.5 font-medium">Win Rate</th>
                  <th className="text-right px-4 py-2.5 font-medium">Neto Sim.</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                {perfStats.bySession.map((row) => (
                  <tr key={row.session}>
                    <td className="px-4 py-2.5 font-sans font-medium text-slate-900 dark:text-white">{row.session}</td>
                    <td className="px-3 py-2.5 text-right text-slate-600 dark:text-slate-300">{row.trades}</td>
                    <td className="px-3 py-2.5 text-right text-slate-700 dark:text-slate-200">{row.winRate}%</td>
                    <td className={`px-4 py-2.5 text-right font-semibold ${row.netUsd >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                      {row.netUsd >= 0 ? '+' : ''}${row.netUsd.toLocaleString('en-US')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Full Signal & Abstention History */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            Historial de Señales y Decisiones de Abstención
          </h3>

          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-[#0B111A] rounded-lg">
            {(['TODAS', 'OPERADAS', 'ABSTENCION'] as const).map((tab) => (
              <button
                key={tab}
                onClick={() => setFilterStatus(tab)}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  filterStatus === tab
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tab === 'TODAS' ? 'Todas' : tab === 'OPERADAS' ? 'Señales BUY/SELL' : 'Abstenciones'}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                <th className="text-left px-4 py-2.5 font-medium">Hora</th>
                <th className="text-left px-3 py-2.5 font-medium">Marco</th>
                <th className="text-left px-3 py-2.5 font-medium">Decisión</th>
                <th className="text-right px-3 py-2.5 font-medium">Confianza</th>
                <th className="text-right px-3 py-2.5 font-medium">Entrada</th>
                <th className="text-right px-3 py-2.5 font-medium">SL / Trailing</th>
                <th className="text-right px-3 py-2.5 font-medium">TP1</th>
                <th className="text-left px-3 py-2.5 font-medium">Estado</th>
                <th className="text-right px-4 py-2.5 font-medium">Resultado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
              {history.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-4 py-6 text-center font-sans text-slate-500 dark:text-slate-400">
                    Sin historial ficticio: las nuevas señales reales y decisiones de abstención (WAIT) aparecerán aquí conforme el motor evalúe el mercado en tiempo real.
                  </td>
                </tr>
              )}
              {history.map((s) => (
                <tr key={s.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                  <td className="px-4 py-2.5 text-slate-500 dark:text-slate-400">
                    {new Date(s.timestamp).toLocaleString('es-ES', {
                      day: '2-digit',
                      month: '2-digit',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </td>
                  <td className="px-3 py-2.5 text-slate-800 dark:text-slate-200">{s.timeframe}</td>
                  <td
                    className={`px-3 py-2.5 font-bold ${
                      s.direction === 'BUY'
                        ? 'text-emerald-500'
                        : s.direction === 'SELL'
                        ? 'text-rose-500'
                        : 'text-amber-500'
                    }`}
                  >
                    {s.direction}
                  </td>
                  <td className="px-3 py-2.5 text-right text-slate-700 dark:text-slate-200">{s.confidence}%</td>
                  <td className="px-3 py-2.5 text-right text-slate-700 dark:text-slate-200">{s.entry.toFixed(5)}</td>
                  <td className="px-3 py-2.5 text-right text-slate-500 dark:text-slate-400">
                    {s.trailingStop.currentStop.toFixed(5)}
                  </td>
                  <td className="px-3 py-2.5 text-right text-slate-500 dark:text-slate-400">{s.takeProfit1.toFixed(5)}</td>
                  <td className="px-3 py-2.5 font-sans text-slate-700 dark:text-slate-300">{s.status}</td>
                  <td
                    className={`px-4 py-2.5 text-right font-semibold ${
                      (s.pnlUsd ?? 0) > 0
                        ? 'text-emerald-500'
                        : (s.pnlUsd ?? 0) < 0
                        ? 'text-rose-500'
                        : 'text-slate-400'
                    }`}
                  >
                    {typeof s.pnlUsd === 'number'
                      ? `${s.pnlUsd >= 0 ? '+' : ''}$${s.pnlUsd.toFixed(2)} (${s.pnlPips}p)`
                      : 'Protegido'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Signal Autopsy: Root Cause Analysis of Losses & Applied Safeguards */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Signal Autopsy · Autopsia Forense de Operaciones Perdedoras
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Reconstrucción de régimen, spread, RSI y causa raíz para impedir repetición de errores sin elevar el riesgo
            </p>
          </div>
          <span className="font-mono text-xs text-slate-400">
            {overview.signalAutopsies.length} autopsias registradas
          </span>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
          {overview.signalAutopsies.map((aut) => (
            <div key={aut.id} className="p-4 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2 font-mono tabular-nums">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-rose-500">{aut.direction}</span>
                  <span className="font-sans font-semibold text-slate-900 dark:text-white">{aut.strategyName}</span>
                  <span className="text-slate-400">({aut.timestampUtc.slice(0, 16).replace('T', ' ')}Z)</span>
                </div>
                <span className="font-bold text-rose-500">
                  {aut.pnlUsd.toFixed(2)} USD ({aut.pnlPips}p) · {aut.entry.toFixed(5)} → {aut.exit.toFixed(5)}
                </span>
              </div>
              <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                Causa: <strong className="text-amber-500">{aut.rootCause}</strong> · Régimen: {aut.regimeAtEntry} · Spread: {aut.spreadAtEntry}p · RSI: {aut.rsiAtEntry}
              </div>
              <p className="text-slate-700 dark:text-slate-300 leading-relaxed">{aut.explanation}</p>
              <div className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
                Regla preventiva activa: {aut.preventiveRule}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
