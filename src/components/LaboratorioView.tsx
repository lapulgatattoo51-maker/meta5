import React, { useEffect, useState } from 'react';
import { Check, FlaskConical, History, Play, RefreshCw, RotateCcw } from 'lucide-react';
import type { BacktestRequest, BacktestResult, DataQualityTelemetry, RiskProfile, Timeframe } from '../types/forex';

interface LaboratorioViewProps {
  authToken: string | null;
  lastTrainedAt: number;
  dataQuality: DataQualityTelemetry;
  onRetrainComplete: () => Promise<void>;
}

export const LaboratorioView: React.FC<LaboratorioViewProps> = ({
  authToken,
  lastTrainedAt,
  dataQuality,
  onRetrainComplete,
}) => {
  const [form, setForm] = useState<BacktestRequest>({
    modelId: 'Ensemble',
    timeframe: 'M15',
    profile: 'conservador',
    spreadPips: 0.4,
    commissionPerLotUsd: 3.5,
    slippagePips: 0.2,
    lookbackBars: 1500,
  });

  const [result, setResult] = useState<BacktestResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [retraining, setRetraining] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const runBacktest = async (req: BacktestRequest) => {
    setLoading(true);
    try {
      const res = await fetch('/api/lab/backtest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setResult(data.result);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void runBacktest(form);
  }, []);

  const handleRetrain = async () => {
    if (!authToken) {
      setStatusMsg('Inicie sesión (y verifique 2FA si está activo) en Bróker y 2FA para reentrenar modelos.');
      return;
    }
    setRetraining(true);
    setStatusMsg(null);
    try {
      const res = await fetch('/api/lab/retrain', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusMsg(data.error ?? 'Error al reentrenar.');
      } else {
        setStatusMsg(`Reentrenamiento Walk-Forward completado (${data.versionId}). Mejora fuera de muestra estimada: +${data.improvementPct}%.`);
        await onRetrainComplete();
        await runBacktest(form);
      }
    } finally {
      setRetraining(false);
    }
  };

  const handleRollback = async (versionId: string) => {
    if (!authToken) {
      setStatusMsg('Inicie sesión de operador en Bróker y 2FA para hacer rollback de versión.');
      return;
    }
    setStatusMsg(null);
    const res = await fetch('/api/quant/model/rollback', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({ versionId }),
    });
    const data = await res.json();
    if (!res.ok) {
      setStatusMsg(data.error ?? 'No se pudo restaurar la versión.');
    } else {
      setStatusMsg(`Rollback completado: versión activa restaurada a ${versionId}.`);
      await onRetrainComplete();
    }
  };

  // SVG Equity Curve helper
  const renderEquitySvg = (curve: BacktestResult['equityCurve']) => {
    if (curve.length < 2) return null;
    const minEq = Math.min(...curve.map((p) => p.equity));
    const maxEq = Math.max(...curve.map((p) => p.equity));
    const span = Math.max(100, maxEq - minEq);
    const w = 720;
    const h = 180;
    const points = curve
      .map((p, idx) => {
        const x = (idx / (curve.length - 1)) * (w - 20) + 10;
        const y = h - 16 - ((p.equity - minEq) / span) * (h - 32);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');

    return (
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-44">
        <polyline fill="none" stroke="#10B981" strokeWidth="2.5" points={points} />
      </svg>
    );
  };

  return (
    <div className="space-y-6">
      {/* Configuration Header */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <FlaskConical className="w-4 h-4 text-sky-500" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Laboratorio de Aprendizaje y Validación Walk-Forward
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Simulación fuera de muestra con spread, comisiones y deslizamiento reales · Último entrenamiento:{' '}
                {new Date(lastTrainedAt).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={handleRetrain}
              disabled={retraining}
              className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-200 flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${retraining ? 'animate-spin' : ''}`} />
              Reentrenar Modelos
            </button>
            <button
              onClick={() => runBacktest(form)}
              disabled={loading}
              className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5" />
              {loading ? 'Simulando...' : 'Ejecutar Backtest'}
            </button>
          </div>
        </div>

        {statusMsg && (
          <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs text-sky-600 dark:text-sky-300">
            {statusMsg}
          </div>
        )}

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
          <label className="space-y-1">
            <span className="text-slate-500 dark:text-slate-400 block">Modelo</span>
            <select
              value={form.modelId}
              onChange={(e) => setForm({ ...form, modelId: e.target.value })}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-2.5 py-1.5 text-slate-900 dark:text-white"
            >
              <option value="Ensemble">Ensemble</option>
              <option value="LightGBM">LightGBM</option>
              <option value="XGBoost">XGBoost</option>
              <option value="LSTM">LSTM</option>
              <option value="Random Forest">Random Forest</option>
              <option value="CNN 1D">CNN 1D</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-slate-500 dark:text-slate-400 block">Temporalidad</span>
            <select
              value={form.timeframe}
              onChange={(e) => setForm({ ...form, timeframe: e.target.value as Timeframe })}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-2.5 py-1.5 text-slate-900 dark:text-white"
            >
              <option value="M5">M5</option>
              <option value="M15">M15</option>
              <option value="H1">H1</option>
              <option value="H4">H4</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-slate-500 dark:text-slate-400 block">Perfil</span>
            <select
              value={form.profile}
              onChange={(e) => setForm({ ...form, profile: e.target.value as RiskProfile })}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-2.5 py-1.5 text-slate-900 dark:text-white"
            >
              <option value="conservador">Conservador</option>
              <option value="moderado">Moderado</option>
              <option value="agresivo">Agresivo</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-slate-500 dark:text-slate-400 block">Spread (pips)</span>
            <input
              type="number"
              step="0.1"
              min="0.1"
              max="3"
              value={form.spreadPips}
              onChange={(e) => setForm({ ...form, spreadPips: Number(e.target.value) })}
              className="w-full font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-2.5 py-1.5 text-slate-900 dark:text-white"
            />
          </label>

          <label className="space-y-1">
            <span className="text-slate-500 dark:text-slate-400 block">Comisión ($/lote)</span>
            <input
              type="number"
              step="0.5"
              min="0"
              max="15"
              value={form.commissionPerLotUsd}
              onChange={(e) => setForm({ ...form, commissionPerLotUsd: Number(e.target.value) })}
              className="w-full font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-2.5 py-1.5 text-slate-900 dark:text-white"
            />
          </label>

          <label className="space-y-1">
            <span className="text-slate-500 dark:text-slate-400 block">Deslizamiento (pips)</span>
            <input
              type="number"
              step="0.1"
              min="0"
              max="2"
              value={form.slippagePips}
              onChange={(e) => setForm({ ...form, slippagePips: Number(e.target.value) })}
              className="w-full font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-2.5 py-1.5 text-slate-900 dark:text-white"
            />
          </label>
        </div>
      </div>

      {result && (
        <>
          {/* 9 Institutional Precision Metrics Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] p-3.5">
              <div className="text-xs text-slate-500 dark:text-slate-400">Win Rate (OOS / IS)</div>
              <div className="font-mono text-xl font-bold tabular-nums text-emerald-500 mt-1">
                {result.outOfSampleWinRate}%
              </div>
              <div className="text-[11px] text-slate-400 font-mono tabular-nums mt-0.5">
                In-Sample: {result.inSampleWinRate}%
              </div>
            </div>

            <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] p-3.5">
              <div className="text-xs text-slate-500 dark:text-slate-400">Precision / Recall / F1</div>
              <div className="font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-white mt-1">
                {result.precisionPct}% / {result.recallPct}%
              </div>
              <div className="text-[11px] text-slate-400 font-mono tabular-nums mt-0.5">
                F1 Score: {result.f1Score}%
              </div>
            </div>

            <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] p-3.5">
              <div className="text-xs text-slate-500 dark:text-slate-400">Profit Factor &amp; Expectancy</div>
              <div className="font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-white mt-1">
                {result.profitFactor}
              </div>
              <div className="text-[11px] text-slate-400 font-mono tabular-nums mt-0.5">
                Expectancy: {result.expectancyR >= 0 ? '+' : ''}{result.expectancyR}R
              </div>
            </div>

            <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] p-3.5">
              <div className="text-xs text-slate-500 dark:text-slate-400">Sharpe / Brier Score</div>
              <div className="font-mono text-xl font-bold tabular-nums text-sky-500 mt-1">
                {result.sharpeRatio}
              </div>
              <div className="text-[11px] text-slate-400 font-mono tabular-nums mt-0.5">
                Brier: {result.brierScore} (&le;0.24 ok)
              </div>
            </div>

            <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] p-3.5">
              <div className="text-xs text-slate-500 dark:text-slate-400">Max DD &amp; Beneficio Neto</div>
              <div className={`font-mono text-xl font-bold tabular-nums mt-1 ${result.maxDrawdownPct <= 10 ? 'text-emerald-500' : 'text-rose-500'}`}>
                {result.maxDrawdownPct}%
              </div>
              <div className="text-[11px] text-slate-400 font-mono tabular-nums mt-0.5">
                Neto: ${result.netProfitUsd.toLocaleString('en-US')} · {result.abstainedSetups} WAIT
              </div>
            </div>
          </div>

          {/* Equity Curve & Model Comparison */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Curva de Equidad Intrabar Real ({result.historicalBarsUsed} barras · Capital $25,000)
                </h3>
                <span className="font-mono text-xs text-slate-400 tabular-nums">
                  {result.modelId} · {result.timeframe} · Drift {result.driftStatus}
                </span>
              </div>
              {renderEquitySvg(result.equityCurve)}
            </div>

            <div className="lg:col-span-5 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Comparación de Modelos (OOS + Brier + Sharpe)
                </h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                      <th className="text-left px-3 py-2.5 font-medium">Modelo</th>
                      <th className="text-right px-2 py-2.5 font-medium">Win%</th>
                      <th className="text-right px-2 py-2.5 font-medium">PF</th>
                      <th className="text-right px-2 py-2.5 font-medium">Sharpe</th>
                      <th className="text-right px-3 py-2.5 font-medium">Brier</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                    {result.modelComparison.map((row) => (
                      <tr key={row.model} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                        <td className="px-3 py-2.5 font-sans font-medium text-slate-900 dark:text-slate-100">{row.model}</td>
                        <td className="px-2 py-2.5 text-right text-emerald-500 font-semibold">{row.oosWinRate}%</td>
                        <td className="px-2 py-2.5 text-right text-slate-700 dark:text-slate-300">{row.profitFactor}</td>
                        <td className="px-2 py-2.5 text-right text-slate-700 dark:text-slate-300">{row.sharpe}</td>
                        <td className="px-3 py-2.5 text-right text-sky-500">{row.brierScore}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* BUY vs SELL Breakdown + 8-Point Approval Checklist */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-5 space-y-6">
              <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Rendimiento Separado BUY vs SELL
                  </h3>
                </div>
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                      <th className="text-left px-4 py-2 font-medium">Lado</th>
                      <th className="text-right px-3 py-2 font-medium">Ops</th>
                      <th className="text-right px-3 py-2 font-medium">Win Rate</th>
                      <th className="text-right px-3 py-2 font-medium">PF</th>
                      <th className="text-right px-4 py-2 font-medium">Neto</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                    {result.byDirection.map((d) => (
                      <tr key={d.direction}>
                        <td className={`px-4 py-2.5 font-bold ${d.direction === 'BUY' ? 'text-emerald-500' : 'text-rose-500'}`}>
                          {d.direction}
                        </td>
                        <td className="px-3 py-2.5 text-right">{d.trades}</td>
                        <td className="px-3 py-2.5 text-right">{d.winRate}%</td>
                        <td className="px-3 py-2.5 text-right">{d.profitFactor}</td>
                        <td className={`px-4 py-2.5 text-right font-semibold ${d.netUsd >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                          ${d.netUsd}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Model Versioning & Rollback */}
              <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <History className="w-4 h-4 text-sky-500" />
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      Versiones de Modelos y Rollback
                    </h3>
                  </div>
                  <span className="font-mono text-[11px] text-sky-500">{dataQuality.activeModelVersion}</span>
                </div>
                <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {dataQuality.modelVersions.map((ver) => (
                    <div key={ver.versionId} className="px-4 py-2.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="font-mono font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                          <span>{ver.versionId}</span>
                          {ver.active && <span className="text-[10px] text-emerald-500 font-bold">ACTIVA</span>}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          OOS {ver.oosWinRate}% · PF {ver.profitFactor} · Brier {ver.brierScore}
                        </div>
                      </div>
                      {!ver.active && (
                        <button
                          type="button"
                          onClick={() => handleRollback(ver.versionId)}
                          className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-[11px] font-medium flex items-center gap-1 cursor-pointer shrink-0"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Rollback
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* 8-Point Approval Checklist before Live Real Capital */}
            <div className="lg:col-span-7 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Criterios de Aprobación Antes de Dinero Real (8 Puntos)
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Validación estadística e ingeneril obligatoria antes de salir de cuenta DEMO
                  </p>
                </div>
                <span className="font-mono text-xs font-bold text-slate-700 dark:text-slate-200">
                  {result.approvalChecklist.filter((c) => c.passed).length} / {result.approvalChecklist.length} OK
                </span>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {result.approvalChecklist.map((c) => (
                  <div key={c.id} className="px-4 py-2.5 flex items-start justify-between gap-3 text-xs">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <span
                        className={`w-4 h-4 rounded flex items-center justify-center shrink-0 mt-0.5 text-[10px] font-bold ${
                          c.passed ? 'bg-emerald-500/15 text-emerald-500' : 'bg-rose-500/15 text-rose-500'
                        }`}
                      >
                        {c.passed ? <Check className="w-3 h-3" /> : '✕'}
                      </span>
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 dark:text-white">{c.label}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">{c.detail}</div>
                      </div>
                    </div>
                    <span className="font-mono text-[11px] font-semibold tabular-nums text-slate-700 dark:text-slate-200 shrink-0">
                      {c.metric}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Ultimate Lab Additions: Benchmark Comparison, 500x Monte Carlo & Cost Sensitivity Matrix */}
          {(result.benchmarkComparison || result.monteCarlo || result.sensitivityMatrix) && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {result.benchmarkComparison && (
                <div className="lg:col-span-5 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      Regla #8 · Comparación vs Referencia Simple
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      La IA solo aporta valor si supera a un cruce EMA 9/21 básico después de costos reales
                    </p>
                  </div>
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                        <th className="text-left px-3 py-2 font-medium">Estrategia</th>
                        <th className="text-right px-2 py-2 font-medium">Ops</th>
                        <th className="text-right px-2 py-2 font-medium">Win%</th>
                        <th className="text-right px-2 py-2 font-medium">PF</th>
                        <th className="text-right px-3 py-2 font-medium">Neto</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                      {result.benchmarkComparison.map((b) => (
                        <tr key={b.strategy}>
                          <td className="px-3 py-2.5 font-sans font-medium text-slate-900 dark:text-white">
                            {b.strategy}
                          </td>
                          <td className="px-2 py-2.5 text-right">{b.trades}</td>
                          <td className="px-2 py-2.5 text-right">{b.winRate}%</td>
                          <td className="px-2 py-2.5 text-right">{b.profitFactor}</td>
                          <td className={`px-3 py-2.5 text-right font-semibold ${b.netUsd >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                            ${b.netUsd}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {result.monteCarlo && (
                <div className="lg:col-span-3 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] p-4 space-y-3">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      Monte Carlo ({result.monteCarlo.simulations}x)
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Remuestreo bootstrap de múltiplos R fuera de muestra (capital base $25,000)
                    </p>
                  </div>
                  <div className="space-y-2 text-xs font-mono tabular-nums">
                    <div className="flex justify-between">
                      <span className="font-sans text-slate-500">Equidad Mediana</span>
                      <span className="font-bold text-slate-900 dark:text-white">
                        ${result.monteCarlo.medianFinalEquity.toLocaleString('en-US')}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="font-sans text-slate-500">Percentil 5% (Peor)</span>
                      <span className="font-semibold text-amber-500">
                        ${result.monteCarlo.p5WorstEquity.toLocaleString('en-US')}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="font-sans text-slate-500">Percentil 95% (Mejor)</span>
                      <span className="font-semibold text-emerald-500">
                        ${result.monteCarlo.p95BestEquity.toLocaleString('en-US')}
                      </span>
                    </div>
                    <div className="flex justify-between pt-2 border-t border-slate-100 dark:border-slate-800">
                      <span className="font-sans text-slate-500">Prob. Retorno Positivo</span>
                      <span className="font-bold text-emerald-500">{result.monteCarlo.positiveReturnProbPct}%</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="font-sans text-slate-500">Prob. Ruina (&ge;10% DD)</span>
                      <span className={`font-bold ${result.monteCarlo.ruinProbPct <= 5 ? 'text-emerald-500' : 'text-rose-500'}`}>
                        {result.monteCarlo.ruinProbPct}%
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {result.sensitivityMatrix && (
                <div className="lg:col-span-4 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      Sensibilidad a Spread y Slippage
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Estrés de costos de ejecución reales antes de pasar a cuenta real
                    </p>
                  </div>
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                        <th className="text-left px-3 py-2 font-medium">Escenario</th>
                        <th className="text-right px-2 py-2 font-medium">Coste</th>
                        <th className="text-right px-2 py-2 font-medium">PF</th>
                        <th className="text-right px-3 py-2 font-medium">Neto</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                      {result.sensitivityMatrix.map((row) => (
                        <tr key={row.label}>
                          <td className="px-3 py-2.5 font-sans font-medium text-slate-900 dark:text-white">
                            {row.label}
                          </td>
                          <td className="px-2 py-2.5 text-right text-slate-500">
                            {row.spreadPips}p+{row.slippagePips}p
                          </td>
                          <td className={`px-2 py-2.5 text-right font-semibold ${row.viable ? 'text-emerald-500' : 'text-rose-500'}`}>
                            {row.profitFactor}
                          </td>
                          <td className={`px-3 py-2.5 text-right font-semibold ${row.netUsd >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                            ${row.netUsd}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Quant Research Pro Empirical Proof: CPCV + PBO, Calibration Curve (ECE), and Ablation Testing */}
          {(result.cpcvFolds || result.calibrationCurve || result.ablationTests) && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {result.cpcvFolds && (
                  <div className="lg:col-span-7 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] overflow-hidden">
                    <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                          Validación Purged K-Fold / CPCV (Embargo 6 barras) &amp; PBO
                        </h3>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {result.pboAssessment?.summary ?? 'Separación estricta Train/Test con purga temporal para medir riesgo real de sobreajuste.'}
                        </p>
                      </div>
                      {result.pboAssessment && (
                        <span
                          className={`font-mono text-xs font-bold tabular-nums ${
                            result.pboAssessment.overfittingRisk === 'BAJO'
                              ? 'text-emerald-500'
                              : result.pboAssessment.overfittingRisk === 'MODERADO'
                              ? 'text-amber-500'
                              : 'text-rose-500'
                          }`}
                        >
                          PBO {result.pboAssessment.pboPct}% · RIESGO {result.pboAssessment.overfittingRisk}
                        </span>
                      )}
                    </div>

                    {result.pboAssessment && (
                      <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0B111A] grid grid-cols-3 gap-3 text-xs font-mono tabular-nums">
                        <div>
                          <span className="font-sans text-[10px] text-slate-500 block">Prob. Overfitting (PBO)</span>
                          <span className="font-semibold text-slate-900 dark:text-white">{result.pboAssessment.pboPct}%</span>
                        </div>
                        <div>
                          <span className="font-sans text-[10px] text-slate-500 block">Correlación Rank IS/OOS</span>
                          <span className="font-semibold text-sky-500">{result.pboAssessment.isOosRankCorr}</span>
                        </div>
                        <div>
                          <span className="font-sans text-[10px] text-slate-500 block">Mediana OOS / Variantes</span>
                          <span className="font-semibold text-slate-900 dark:text-white">
                            {result.pboAssessment.medianOosRankPct}% ({result.pboAssessment.variantsTested})
                          </span>
                        </div>
                      </div>
                    )}

                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                            <th className="text-left px-3 py-2 font-medium">Fold</th>
                            <th className="text-right px-2 py-2 font-medium">Train / Test</th>
                            <th className="text-right px-2 py-2 font-medium">Win% OOS</th>
                            <th className="text-right px-2 py-2 font-medium">PF</th>
                            <th className="text-right px-2 py-2 font-medium">Sharpe</th>
                            <th className="text-right px-3 py-2 font-medium">Neto</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                          {result.cpcvFolds.map((fold) => (
                            <tr key={fold.fold}>
                              <td className="px-3 py-2 font-semibold text-slate-900 dark:text-white">#{fold.fold}</td>
                              <td className="px-2 py-2 text-right text-slate-500">
                                {fold.trainBars} / {fold.testBars}
                              </td>
                              <td className="px-2 py-2 text-right text-emerald-500 font-semibold">{fold.oosWinRate}%</td>
                              <td className="px-2 py-2 text-right text-slate-700 dark:text-slate-300">{fold.profitFactor}</td>
                              <td className="px-2 py-2 text-right text-slate-700 dark:text-slate-300">{fold.sharpe}</td>
                              <td className={`px-3 py-2 text-right font-semibold ${fold.netUsd >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                                ${fold.netUsd}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {result.calibrationCurve && (
                  <div className="lg:col-span-5 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] overflow-hidden">
                    <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                          Curva de Calibración de Probabilidades
                        </h3>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          Probabilidad predicha por el motor vs tasa real observada OOS
                        </p>
                      </div>
                      {typeof result.ecePct === 'number' && (
                        <span className={`font-mono text-xs font-bold tabular-nums ${result.ecePct <= 8 ? 'text-emerald-500' : 'text-amber-500'}`}>
                          ECE {result.ecePct}%
                        </span>
                      )}
                    </div>
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                          <th className="text-left px-3 py-2 font-medium">Rango</th>
                          <th className="text-right px-2 py-2 font-medium">Ops</th>
                          <th className="text-right px-2 py-2 font-medium">Predicha</th>
                          <th className="text-right px-2 py-2 font-medium">Real OOS</th>
                          <th className="text-right px-3 py-2 font-medium">Brecha</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                        {result.calibrationCurve.map((bin) => (
                          <tr key={bin.binLabel}>
                            <td className="px-3 py-2.5 font-semibold text-slate-900 dark:text-white">{bin.binLabel}</td>
                            <td className="px-2 py-2.5 text-right text-slate-500">{bin.count}</td>
                            <td className="px-2 py-2.5 text-right text-sky-500">{bin.meanPredictedPct}%</td>
                            <td className="px-2 py-2.5 text-right text-emerald-500 font-semibold">{bin.actualWinRatePct}%</td>
                            <td className={`px-3 py-2.5 text-right font-semibold ${Math.abs(bin.gapPp) <= 6 ? 'text-slate-600 dark:text-slate-300' : 'text-amber-500'}`}>
                              {bin.gapPp >= 0 ? '+' : ''}{bin.gapPp} pp
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {result.ablationTests && (
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                        Ablation Testing — Prueba de Aporte Real por Módulo en EUR/USD
                      </h3>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Compara el Stack Completo Quant Research Pro contra versiones sin Meta-Labeling, Kalman+GARCH(1,1) o Selector Adaptativo
                      </p>
                    </div>
                    <span className="font-mono text-[11px] text-slate-400">
                      Criterio: ningún módulo permanece sin mejora OOS medible
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                          <th className="text-left px-4 py-2.5 font-medium">Configuración</th>
                          <th className="text-left px-3 py-2.5 font-medium">Módulo Evaluado</th>
                          <th className="text-right px-2 py-2.5 font-medium">Ops</th>
                          <th className="text-right px-2 py-2.5 font-medium">Win%</th>
                          <th className="text-right px-2 py-2.5 font-medium">PF</th>
                          <th className="text-right px-2 py-2.5 font-medium">Sharpe</th>
                          <th className="text-right px-2 py-2.5 font-medium">Neto</th>
                          <th className="text-right px-3 py-2.5 font-medium">Delta PF / $</th>
                          <th className="text-right px-4 py-2.5 font-medium">Aporte</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                        {result.ablationTests.map((ab) => (
                          <tr key={ab.variant}>
                            <td className="px-4 py-2.5 font-sans font-medium text-slate-900 dark:text-white">{ab.variant}</td>
                            <td className="px-3 py-2.5 font-sans text-slate-500 dark:text-slate-400">{ab.removedModule}</td>
                            <td className="px-2 py-2.5 text-right">{ab.trades}</td>
                            <td className="px-2 py-2.5 text-right">{ab.winRate}%</td>
                            <td className="px-2 py-2.5 text-right font-semibold text-slate-900 dark:text-white">{ab.profitFactor}</td>
                            <td className="px-2 py-2.5 text-right">{ab.sharpe}</td>
                            <td className={`px-2 py-2.5 text-right font-semibold ${ab.netUsd >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                              ${ab.netUsd}
                            </td>
                            <td className="px-3 py-2.5 text-right text-slate-600 dark:text-slate-300">
                              {ab.removedModule === 'Ninguno (Baseline Completo)'
                                ? 'Referencia'
                                : `${ab.pfDelta >= 0 ? '+' : ''}${ab.pfDelta} / ${ab.netDeltaUsd >= 0 ? '+' : ''}$${ab.netDeltaUsd}`}
                            </td>
                            <td className="px-4 py-2.5 text-right font-sans font-semibold">
                              <span className={ab.moduleContributesValue ? 'text-emerald-500' : 'text-amber-500'}>
                                {ab.removedModule === 'Ninguno (Baseline Completo)'
                                  ? 'BASE'
                                  : ab.moduleContributesValue
                                  ? 'APORTA VALOR'
                                  : 'NEUTRO'}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
};
