import React, { useEffect, useState } from 'react';
import { Brain, CalendarClock, Cpu, Globe2, Layers, MessageSquare, RefreshCw, ShieldAlert, Sliders, Sparkles } from 'lucide-react';
import type { AIExplanation, MarketOverviewPayload, QuantEngineConfig, Timeframe } from '../types/forex';

interface MotorIAViewProps {
  overview: MarketOverviewPayload;
  selectedTimeframe: Timeframe;
  onToggleActiveTimeframe: (tf: Timeframe) => Promise<void>;
  onSimulateNewsLock: (active: boolean) => Promise<void>;
  onRefreshOverview: () => Promise<void>;
  authToken: string | null;
}

const ALL_TFS: Timeframe[] = ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1'];

const TF_ROLE: Record<Timeframe, string> = {
  M1: 'Microestructura / Ticks',
  M5: 'Confirmación de entradas',
  M15: 'Estructura operativa',
  M30: 'Tendencia intradía',
  H1: 'Dirección principal',
  H4: 'Contexto institucional',
  D1: 'Sesgo macro diario',
};

export const MotorIAView: React.FC<MotorIAViewProps> = ({
  overview,
  selectedTimeframe,
  onToggleActiveTimeframe,
  onSimulateNewsLock,
  onRefreshOverview,
  authToken,
}) => {
  const [quantForm, setQuantForm] = useState<QuantEngineConfig>(overview.quantConfig);
  const [quantMsg, setQuantMsg] = useState<string | null>(null);
  const [savingQuant, setSavingQuant] = useState(false);
  const [refreshingMacro, setRefreshingMacro] = useState(false);

  useEffect(() => {
    setQuantForm(overview.quantConfig);
  }, [overview.quantConfig]);

  const handleSaveQuantConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setQuantMsg(null);
    if (!authToken) {
      setQuantMsg('Inicie sesión de operador en Bróker y 2FA para guardar la arquitectura del Quant Engine.');
      return;
    }
    setSavingQuant(true);
    try {
      const res = await fetch('/api/quant/config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ ...quantForm, selectedTimeframe }),
      });
      const data = await res.json();
      if (!res.ok) {
        setQuantMsg(data.error ?? 'Error al actualizar configuración.');
      } else {
        setQuantMsg('Arquitectura FOREX AI QUANT ENGINE actualizada y aplicada al flujo de evaluación.');
        await onRefreshOverview();
      }
    } finally {
      setSavingQuant(false);
    }
  };

  const handleRefreshMacro = async () => {
    setRefreshingMacro(true);
    try {
      await fetch('/api/macro/refresh', { method: 'POST' });
      await onRefreshOverview();
    } finally {
      setRefreshingMacro(false);
    }
  };
  const [explanation, setExplanation] = useState<AIExplanation | null>(null);
  const [loadingExplain, setLoadingExplain] = useState(false);
  const [explainError, setExplainError] = useState<string | null>(null);

  const [question, setQuestion] = useState('');
  const [qaAnswer, setQaAnswer] = useState<string | null>(null);
  const [loadingAsk, setLoadingAsk] = useState(false);

  const handleExplain = async () => {
    setLoadingExplain(true);
    setExplainError(null);
    try {
      const res = await fetch('/api/ai/explain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ timeframe: selectedTimeframe }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setExplainError(data.error ?? 'Error al generar explicación de Gemini API.');
      } else {
        setExplanation(data.explanation);
      }
    } catch {
      setExplainError('No se pudo conectar con el servicio de análisis IA.');
    } finally {
      setLoadingExplain(false);
    }
  };

  const handleAsk = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!question.trim()) return;
    setLoadingAsk(true);
    setExplainError(null);
    try {
      const res = await fetch('/api/ai/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setExplainError(data.error ?? 'Error al consultar al analista IA.');
      } else {
        setQaAnswer(data.answer);
      }
    } catch {
      setExplainError('No se pudo enviar la pregunta al servidor.');
    } finally {
      setLoadingAsk(false);
    }
  };

  const newsBlocked = overview.calendar.some((ev) => ev.blocksTrading);

  return (
    <div className="space-y-6">
      {/* Quant Engine 4-Axis Configurator */}
      <form
        onSubmit={handleSaveQuantConfig}
        className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] p-4 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <Sliders className="w-4 h-4 text-sky-500" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Configurador FOREX AI QUANT ENGINE (4 Ejes de Operación)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Defina alcance de fuentes, arquitectura de modelos, frecuencia selectiva y política de ejecución
              </p>
            </div>
          </div>

          <button
            type="submit"
            disabled={savingQuant}
            className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
          >
            {savingQuant ? 'Aplicando...' : 'Aplicar Arquitectura Quant'}
          </button>
        </div>

        {quantMsg && (
          <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs text-sky-600 dark:text-sky-300">
            {quantMsg}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <label className="space-y-1">
            <span className="text-slate-500 dark:text-slate-400 block">1. Fuentes de Datos</span>
            <select
              value={quantForm.dataSourceScope}
              onChange={(e) => setQuantForm({ ...quantForm, dataSourceScope: e.target.value as QuantEngineConfig['dataSourceScope'] })}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-2.5 py-2 text-slate-900 dark:text-white"
            >
              <option value="mt5_only">Solo MT5 / Feed en vivo</option>
              <option value="mt5_historical">MT5 + Histórico Real 5Y</option>
              <option value="mt5_hist_macro">MT5 + Histórico + Macro (FRED y BCE)</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-slate-500 dark:text-slate-400 block">2. Arquitectura de IA</span>
            <select
              value={quantForm.aiArchitecture}
              onChange={(e) => setQuantForm({ ...quantForm, aiArchitecture: e.target.value as QuantEngineConfig['aiArchitecture'] })}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-2.5 py-2 text-slate-900 dark:text-white"
            >
              <option value="single_primary">Modelo principal único (LightGBM)</option>
              <option value="tri_ai_consensus">Sistema Tri-IA de consenso</option>
              <option value="ensemble_5_tri_consensus">Ensemble 5 modelos + Consenso Tri-IA</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-slate-500 dark:text-slate-400 block">3. Frecuencia de Señales</span>
            <select
              value={quantForm.signalFrequency}
              onChange={(e) => setQuantForm({ ...quantForm, signalFrequency: e.target.value as QuantEngineConfig['signalFrequency'] })}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-2.5 py-2 text-slate-900 dark:text-white"
            >
              <option value="max_quality">Máxima calidad (WAIT prioritario)</option>
              <option value="balanced">Balanceado intradía</option>
              <option value="intraday_intensive">Intradía intensivo (mayor exposición)</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-slate-500 dark:text-slate-400 block">4. Política de Ejecución</span>
            <select
              value={quantForm.executionPolicy}
              onChange={(e) => setQuantForm({ ...quantForm, executionPolicy: e.target.value as QuantEngineConfig['executionPolicy'] })}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-2.5 py-2 text-slate-900 dark:text-white"
            >
              <option value="signals_manual">Solo señales y alertas push</option>
              <option value="authorized_2fa">Confirmación manual con 2FA</option>
              <option value="auto_demo_controlled">Demo controlada bajo Risk Guardian</option>
            </select>
          </label>
        </div>
      </form>

      {/* Macroeconomic Real Context (FRED + BCE) */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Globe2 className="w-4 h-4 text-sky-500" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Contexto Macroeconómico Real (FRED + Banco Central Europeo)
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Solo contexto estructural de tasas e inflación (no genera entradas en tiempo real) · Serie histórica real: {overview.macroContext.sources.historicalSeriesBars} barras 5Y
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleRefreshMacro}
            disabled={refreshingMacro}
            className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshingMacro ? 'animate-spin' : ''}`} />
            Sincronizar FRED / BCE
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs font-mono tabular-nums">
          <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#0B111A]">
            <div className="text-[11px] font-sans text-slate-500 dark:text-slate-400">Fed Funds (DFF)</div>
            <div className="font-semibold text-slate-900 dark:text-white mt-0.5">
              {overview.macroContext.fedFundsRatePct !== null ? `${overview.macroContext.fedFundsRatePct}%` : '—'}
            </div>
            <div className="text-[10px] text-slate-400">{overview.macroContext.fedDate ?? ''}</div>
          </div>
          <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#0B111A]">
            <div className="text-[11px] font-sans text-slate-500 dark:text-slate-400">Depósito BCE</div>
            <div className="font-semibold text-slate-900 dark:text-white mt-0.5">
              {overview.macroContext.ecbDepositRatePct !== null ? `${overview.macroContext.ecbDepositRatePct}%` : '—'}
            </div>
            <div className="text-[10px] text-slate-400">{overview.macroContext.ecbRateDate ?? ''}</div>
          </div>
          <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#0B111A]">
            <div className="text-[11px] font-sans text-slate-500 dark:text-slate-400">Diferencial BCE-Fed</div>
            <div className="font-semibold text-sky-500 mt-0.5">
              {overview.macroContext.rateDifferentialPct !== null
                ? `${overview.macroContext.rateDifferentialPct >= 0 ? '+' : ''}${overview.macroContext.rateDifferentialPct}%`
                : '—'}
            </div>
            <div className="text-[10px] text-slate-400">Sesgo {overview.macroContext.macroBias}</div>
          </div>
          <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#0B111A]">
            <div className="text-[11px] font-sans text-slate-500 dark:text-slate-400">IPC EE.UU. (CPIAUCSL)</div>
            <div className="font-semibold text-slate-900 dark:text-white mt-0.5">
              {overview.macroContext.usCpiIndex ?? '—'}
            </div>
            <div className="text-[10px] text-slate-400">{overview.macroContext.usCpiDate ?? ''}</div>
          </div>
          <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#0B111A]">
            <div className="text-[11px] font-sans text-slate-500 dark:text-slate-400">Inflación Eurozona</div>
            <div className="font-semibold text-slate-900 dark:text-white mt-0.5">
              {overview.macroContext.ezHicpYoYPct !== null ? `${overview.macroContext.ezHicpYoYPct}%` : '—'}
            </div>
            <div className="text-[10px] text-slate-400">{overview.macroContext.ezHicpDate ?? ''}</div>
          </div>
          <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#0B111A]">
            <div className="text-[11px] font-sans text-slate-500 dark:text-slate-400">Ref. BCE EUR/USD</div>
            <div className="font-semibold text-slate-900 dark:text-white mt-0.5">
              {overview.macroContext.ecbReferenceEurUsd ?? '—'}
            </div>
            <div className="text-[10px] text-slate-400">{overview.macroContext.ecbReferenceDate ?? ''}</div>
          </div>
        </div>
        <p className="text-xs text-slate-600 dark:text-slate-300">{overview.macroContext.summary}</p>
      </div>

      {/* Model Drift Detector (PSI Stability & Auto-Deactivation) */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Detector de Deriva de Modelos (Model Drift PSI en Tiempo Real)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">{overview.modelDrift.summary}</p>
          </div>
          <span
            className={`font-mono text-xs font-bold ${
              overview.modelDrift.status === 'ESTABLE'
                ? 'text-emerald-500'
                : overview.modelDrift.status === 'VIGILANCIA'
                ? 'text-amber-500'
                : 'text-rose-500'
            }`}
          >
            DRIFT {overview.modelDrift.status}
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono tabular-nums">
          <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#0B111A]">
            <div className="font-sans text-[11px] text-slate-500">PSI Volatilidad (ATR)</div>
            <div className="font-semibold text-slate-900 dark:text-white mt-0.5">{overview.modelDrift.psiAtr}</div>
          </div>
          <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#0B111A]">
            <div className="font-sans text-[11px] text-slate-500">PSI Momentum (Ret)</div>
            <div className="font-semibold text-slate-900 dark:text-white mt-0.5">{overview.modelDrift.psiRsi}</div>
          </div>
          <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#0B111A]">
            <div className="font-sans text-[11px] text-slate-500">PSI Spread OTC</div>
            <div className="font-semibold text-slate-900 dark:text-white mt-0.5">{overview.modelDrift.psiSpread}</div>
          </div>
          <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#0B111A]">
            <div className="font-sans text-[11px] text-slate-500">Estrategias Pausadas</div>
            <div className="font-semibold text-amber-500 mt-0.5">
              {overview.modelDrift.autoDeactivatedCount} / {overview.strategyRanking.length}
            </div>
          </div>
        </div>
      </div>

      {/* Quant Research Pro: Adaptive Selector, Kalman/GARCH/Meta-Labeling/Conformal, BMA & Strategy Decay */}
      {overview.quantResearch && (
        <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Selector Adaptativo de Estrategias · Quant Research Pro
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {overview.quantResearch.adaptiveSelector.flowSummary}
              </p>
            </div>
            <span className="font-mono text-xs font-bold tabular-nums text-sky-500">
              {overview.quantResearch.adaptiveSelector.activeRegime} ({overview.quantResearch.adaptiveSelector.regimeConfidencePct}%) · Riesgo {overview.quantResearch.adaptiveSelector.riskMultiplier}x
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs font-mono tabular-nums">
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#0B111A] space-y-1">
              <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">Kalman Filter (Estado Causal)</div>
              <div className="text-sm font-bold text-slate-900 dark:text-white">
                {overview.quantResearch.kalman.statePrice.toFixed(5)}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Pendiente {overview.quantResearch.kalman.kalmanSlopePips >= 0 ? '+' : ''}
                {overview.quantResearch.kalman.kalmanSlopePips}p · Innov Z={overview.quantResearch.kalman.innovationZScore}
              </div>
            </div>

            <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#0B111A] space-y-1">
              <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">Volatilidad GARCH(1,1)</div>
              <div className="text-sm font-bold text-slate-900 dark:text-white">
                {overview.quantResearch.garch.conditionalVolPips} pips ({overview.quantResearch.garch.volRatio}x)
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Régimen {overview.quantResearch.garch.volRegime} · Próx. barra {overview.quantResearch.garch.forecastNextBarPips}p
              </div>
            </div>

            <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#0B111A] space-y-1">
              <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">Meta-Labeling (Filtro Secundario)</div>
              <div className={`text-sm font-bold ${overview.quantResearch.metaLabeling.takeTrade ? 'text-emerald-500' : 'text-amber-500'}`}>
                {overview.quantResearch.metaLabeling.metaScorePct}% (mín {overview.quantResearch.metaLabeling.thresholdPct}%)
              </div>
              <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400 truncate" title={overview.quantResearch.metaLabeling.reason}>
                {overview.quantResearch.metaLabeling.takeTrade ? 'Aprobado para ejecución' : overview.quantResearch.metaLabeling.reason}
              </div>
            </div>

            <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#0B111A] space-y-1">
              <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">Conformal Prediction ({overview.quantResearch.conformal.coverageTargetPct}%)</div>
              <div className={`text-sm font-bold ${overview.quantResearch.conformal.abstainForUncertainty ? 'text-rose-500' : 'text-emerald-500'}`}>
                [{overview.quantResearch.conformal.lowerProbPct}% – {overview.quantResearch.conformal.upperProbPct}%]
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Amplitud {overview.quantResearch.conformal.uncertaintyWidthPp} pp (máx {overview.quantResearch.conformal.maxAllowedWidthPp} pp)
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-1">
            <div className="lg:col-span-6 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0B111A] flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-800 dark:text-slate-200">Bayesian Model Averaging (BMA)</span>
                <span className="font-mono text-[11px] text-slate-400">Pesos posteriores OOS</span>
              </div>
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                    <th className="text-left px-3 py-2 font-medium">Modelo</th>
                    <th className="text-right px-3 py-2 font-medium">Peso BMA</th>
                    <th className="text-right px-3 py-2 font-medium">Log-Score</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                  {overview.quantResearch.bmaWeights.map((b) => (
                    <tr key={b.model}>
                      <td className="px-3 py-2 font-sans font-medium text-slate-900 dark:text-slate-100">{b.model}</td>
                      <td className="px-3 py-2 text-right font-semibold text-sky-500">{b.weightPct}%</td>
                      <td className="px-3 py-2 text-right text-slate-500 dark:text-slate-400">{b.logScore}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="lg:col-span-6 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0B111A] flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-800 dark:text-slate-200">Detector de Desgaste (Strategy Decay)</span>
                <span className="font-mono text-[11px] text-slate-400">
                  {overview.quantResearch.adaptiveSelector.allowedStrategies.length} habilitadas en {overview.quantResearch.adaptiveSelector.activeRegime}
                </span>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs max-h-56 overflow-y-auto">
                {overview.quantResearch.strategyDecay.map((sd) => (
                  <div key={sd.strategyId} className="px-3 py-2 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-medium text-slate-800 dark:text-slate-200 truncate">{sd.strategyName}</div>
                      <div className="font-mono text-[10px] text-slate-400 tabular-nums">
                        Reciente: {sd.recentWinRatePct !== null ? `${sd.recentWinRatePct}%` : 'Por medir'} · Base:{' '}
                        {sd.baselineWinRatePct !== null ? `${sd.baselineWinRatePct}%` : 'Por medir'}
                      </div>
                    </div>
                    <span
                      className={`font-mono text-[11px] font-bold shrink-0 ${
                        sd.decayStatus === 'SALUDABLE'
                          ? 'text-emerald-500'
                          : sd.decayStatus === 'DESGASTE_LEVE'
                          ? 'text-amber-500'
                          : 'text-rose-500'
                      }`}
                    >
                      {sd.decayStatus}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Module 1B: Smart Entry Engine — Strategy Ranking & Abstention Learning */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] overflow-hidden">
          <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Ranking de Estrategias Bidireccionales (Quant Research Pro)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Evaluación causal tras spread, comisión y slippage. Las estrategias con edge negativo se desactivan automáticamente.
              </p>
            </div>
            <span className="font-mono text-xs text-slate-400">
              {overview.strategyRanking.length} estrategias BUY / SELL
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0B111A] text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="py-2.5 px-3 font-medium">Estrategia</th>
                  <th className="py-2.5 px-2 font-medium text-right">Trades</th>
                  <th className="py-2.5 px-2 font-medium text-right">Win Rate</th>
                  <th className="py-2.5 px-2 font-medium text-right">PF</th>
                  <th className="py-2.5 px-2 font-medium text-right">Exp. (R)</th>
                  <th className="py-2.5 px-2 font-medium text-right">DD Máx</th>
                  <th className="py-2.5 px-3 font-medium text-right">Estado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                {overview.strategyRanking.map((st) => (
                  <tr key={st.strategyId} title={st.reason}>
                    <td className="py-2.5 px-3 font-sans">
                      <div className="font-medium text-slate-900 dark:text-slate-100">{st.name}</div>
                      <div className="text-[11px] text-slate-400">
                        {st.category} · BUY {st.buyTrades} / SELL {st.sellTrades}
                      </div>
                    </td>
                    <td className="py-2.5 px-2 text-right text-slate-700 dark:text-slate-300">{st.trades}</td>
                    <td className="py-2.5 px-2 text-right text-slate-900 dark:text-white">
                      {st.trades >= 5 && st.winRatePct !== null ? `${st.winRatePct}%` : 'Por medir'}
                    </td>
                    <td className="py-2.5 px-2 text-right text-slate-700 dark:text-slate-300">
                      {st.trades >= 5 && st.profitFactor !== null ? st.profitFactor.toFixed(2) : '—'}
                    </td>
                    <td
                      className={`py-2.5 px-2 text-right font-semibold ${
                        st.expectancyR === null
                          ? 'text-slate-400'
                          : st.expectancyR >= 0
                          ? 'text-emerald-500'
                          : 'text-rose-500'
                      }`}
                    >
                      {st.trades >= 5 && st.expectancyR !== null
                        ? `${st.expectancyR >= 0 ? '+' : ''}${st.expectancyR}R`
                        : '—'}
                    </td>
                    <td className="py-2.5 px-2 text-right text-slate-500 dark:text-slate-400">
                      {st.maxDrawdownPct !== null ? `${st.maxDrawdownPct}%` : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-sans font-semibold">
                      <span
                        className={
                          st.status === 'ACTIVA'
                            ? 'text-emerald-500'
                            : st.status === 'EVALUACION'
                            ? 'text-sky-500'
                            : 'text-rose-500'
                        }
                      >
                        {st.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="lg:col-span-4 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] overflow-hidden">
          <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Aprendizaje de Abstenciones
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Filtros que están restringiendo entradas reales
              </p>
            </div>
            <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
              {overview.abstentionTracker.totalAbstentions}/{overview.abstentionTracker.totalEvaluations} WAIT
            </span>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {overview.abstentionTracker.byCategory.map((cat) => (
              <div key={cat.key} className="px-4 py-2.5 flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-medium text-slate-800 dark:text-slate-200">{cat.label}</div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5" title={cat.lastReason}>
                    {cat.lastReason}
                  </div>
                </div>
                <span className="font-mono font-bold tabular-nums text-amber-500 shrink-0">
                  {cat.count}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Module 2: 5-Model ML Ensemble */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724]">
        <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Cpu className="w-4 h-4 text-sky-500" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Arquitectura Ensemble Quant ({overview.currentSignal.modelVotes.length} Modelos Estadísticos y ML + BMA)
            </h2>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            Decisión final: {overview.triConsensus.finalAction} · Confianza {overview.currentSignal.confidence}%
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 divide-y md:divide-y-0 md:gap-px bg-slate-200 dark:bg-slate-800">
          {overview.currentSignal.modelVotes.map((m) => (
            <div key={m.id} className="bg-white dark:bg-[#0F1724] p-4 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">{m.name}</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">{m.role}</p>
                </div>
                <span
                  className={`font-mono text-xs font-bold tabular-nums ${
                    m.prediction === 'BUY'
                      ? 'text-emerald-500'
                      : m.prediction === 'SELL'
                      ? 'text-rose-500'
                      : 'text-amber-500'
                  }`}
                >
                  {m.prediction} · {m.probability}%
                </span>
              </div>

              <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <div
                  className={`h-full transition-all ${
                    m.prediction === 'BUY'
                      ? 'bg-emerald-500'
                      : m.prediction === 'SELL'
                      ? 'bg-rose-500'
                      : 'bg-amber-500'
                  }`}
                  style={{ width: `${m.probability}%` }}
                />
              </div>

              <div className="text-xs text-slate-600 dark:text-slate-300 space-y-1 pt-1">
                {m.featureHighlights.map((feat) => (
                  <div key={feat} className="flex items-center justify-between font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    <span>{feat}</span>
                  </div>
                ))}
                <div className="text-[11px] font-mono text-slate-400">
                  Peso en Ensemble: {Math.round(m.weight * 100)}%
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Module 2B: Explainable AI (Gemini 4 Hydrogen — Zero Black Box) */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724]">
        <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Brain className="w-4 h-4 text-sky-500" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Analista Explicable IA (Sin Caja Negra)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Explica los motivos técnicos, multitemporales y de riesgo detrás de cada entrada o abstención
              </p>
            </div>
          </div>

          <button
            onClick={handleExplain}
            disabled={loadingExplain}
            className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {loadingExplain ? 'Analizando con IA...' : 'Generar Explicación Detallada'}
          </button>
        </div>

        <div className="p-4 space-y-4">
          {explainError && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-500">
              {explainError}
            </div>
          )}

          {explanation ? (
            <div className="space-y-4 text-sm">
              <div>
                <div className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">
                  Resumen Ejecutivo · {explanation.modelUsed}
                </div>
                <p className="text-slate-800 dark:text-slate-200 leading-relaxed">
                  {explanation.resumenEjecutivo}
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-100 dark:border-slate-800">
                <div>
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                    Motivos Técnicos Detectados
                  </div>
                  <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300 list-disc pl-4">
                    {explanation.motivosTecnicos.map((item, i) => (
                      <li key={i}>{item}</li>
                    ))}
                  </ul>
                </div>

                <div>
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                    Riesgos y Disciplina
                  </div>
                  <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300 list-disc pl-4">
                    {explanation.riesgosDetectados.map((item, i) => (
                      <li key={i}>{item}</li>
                    ))}
                  </ul>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                <div>
                  <span className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                    Lectura Multitemporal
                  </span>
                  <p className="text-slate-600 dark:text-slate-400">{explanation.lecturaMultitemporal}</p>
                </div>
                <div>
                  <span className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                    Veredicto de Abstención / Entrada
                  </span>
                  <p className="text-slate-600 dark:text-slate-400">{explanation.veredictoAbstencion}</p>
                </div>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Pulse «Generar Explicación Detallada» para obtener un dictamen estructurado de por qué el sistema recomienda{' '}
              <strong>{overview.currentSignal.direction}</strong> en este momento.
            </p>
          )}

          {/* Interactive Q&A */}
          <form onSubmit={handleAsk} className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <MessageSquare className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder="Pregunte al analista IA: ej. ¿Conviene esperar retroceso al Order Block M15?"
                className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-sky-500"
              />
            </div>
            <button
              type="submit"
              disabled={loadingAsk || !question.trim()}
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-medium text-slate-900 dark:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              {loadingAsk ? 'Consultando...' : 'Consultar IA'}
            </button>
          </form>

          {qaAnswer && (
            <div className="rounded-lg bg-slate-50 dark:bg-[#0B111A] p-3 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
              {qaAnswer}
            </div>
          )}
        </div>
      </div>

      {/* Module 3 + 4 Grid: Multi-Timeframe Matrix & Economic Calendar */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Module 3: Multi-Timeframe Analysis */}
        <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724]">
          <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Análisis Multitemporal Simultáneo
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Active o desactive temporalidades evaluadas por el Ensemble (requiere sesión iniciada para guardar cambios)
            </p>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {ALL_TFS.map((tf) => {
              const snap = overview.technicals[tf];
              const isActive = overview.riskConfig.activeTimeframes.includes(tf);
              return (
                <div key={tf} className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
                  <label className="flex items-center gap-3 cursor-pointer min-w-0">
                    <input
                      type="checkbox"
                      checked={isActive}
                      onChange={() => onToggleActiveTimeframe(tf)}
                      disabled={!authToken}
                      className="rounded border-slate-300 dark:border-slate-700 text-sky-600 focus:ring-sky-500"
                    />
                    <div>
                      <span className="font-mono font-semibold text-slate-900 dark:text-white mr-2">{tf}</span>
                      <span className="text-slate-500 dark:text-slate-400">{TF_ROLE[tf]}</span>
                    </div>
                  </label>

                  <div className="flex items-center gap-4 font-mono tabular-nums shrink-0">
                    <span className="text-slate-400">RSI {snap.rsi14}</span>
                    <span
                      className={`font-semibold ${
                        snap.trend === 'ALCISTA'
                          ? 'text-emerald-500'
                          : snap.trend === 'BAJISTA'
                          ? 'text-rose-500'
                          : 'text-amber-500'
                      }`}
                    >
                      {snap.trend}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Module 4: Fundamental Intelligence & News Filter */}
        <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724]">
          <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CalendarClock className="w-4 h-4 text-sky-500" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Inteligencia Fundamental (EE.UU. y Eurozona)
              </h2>
            </div>

            <button
              onClick={() => onSimulateNewsLock(!newsBlocked)}
              disabled={!authToken}
              className="px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer disabled:opacity-50"
            >
              {newsBlocked ? 'Desbloquear Filtro Noticia' : 'Simular Noticia Alto Impacto'}
            </button>
          </div>

          {newsBlocked && (
            <div className="mx-4 mt-3 rounded-lg bg-rose-500/10 border border-rose-500/25 px-3 py-2 flex items-center gap-2 text-xs text-rose-500">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>Filtro de noticias activo: nuevas operaciones bloqueadas (±{overview.riskConfig.newsBlockMinutes} min).</span>
            </div>
          )}

          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {overview.calendar.map((ev) => (
              <div key={ev.id} className="px-4 py-3 flex items-center justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold text-slate-900 dark:text-white">{ev.currency}</span>
                    <span className="text-slate-300 dark:text-slate-600">·</span>
                    <span
                      className={`font-semibold ${
                        ev.impact === 'ALTO'
                          ? 'text-rose-500'
                          : ev.impact === 'MEDIO'
                          ? 'text-amber-500'
                          : 'text-slate-400'
                      }`}
                    >
                      Impacto {ev.impact}
                    </span>
                    <span className="text-slate-300 dark:text-slate-600">·</span>
                    <span className="font-mono tabular-nums text-slate-400">
                      {ev.minutesAway >= 0 ? `en ${ev.minutesAway} min` : `hace ${Math.abs(ev.minutesAway)} min`}
                    </span>
                  </div>
                  <div className="font-medium text-slate-800 dark:text-slate-200 truncate mt-0.5">{ev.title}</div>
                </div>

                <div className="text-right font-mono tabular-nums shrink-0 text-slate-500 dark:text-slate-400">
                  <div>Prev: {ev.forecast}</div>
                  <div>Ant: {ev.previous}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* 10-Stage Live Execution Pipeline + Data Quality Engineering */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724]">
          <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-sky-500" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Pipeline de Análisis y Ejecución en Tiempo Real (10 Etapas)
              </h2>
            </div>
            <span className="font-mono text-xs text-slate-400">
              {overview.triConsensus.finalAction === 'WAIT' ? 'WAIT Activo' : `Flujo ${overview.triConsensus.finalAction}`}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:gap-px bg-slate-200 dark:bg-slate-800">
            {overview.pipelineStages.map((stage) => (
              <div key={stage.step} className="bg-white dark:bg-[#0F1724] px-4 py-2.5 flex items-start justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <div className="font-medium text-slate-900 dark:text-white truncate">{stage.name}</div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5" title={stage.detail}>
                    {stage.detail}
                  </div>
                </div>
                <span
                  className={`font-mono text-[11px] font-bold shrink-0 ${
                    stage.status === 'OK'
                      ? 'text-emerald-500'
                      : stage.status === 'ESPERA'
                      ? 'text-amber-500'
                      : 'text-rose-500'
                  }`}
                >
                  {stage.status}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-4 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] p-4 space-y-3 text-xs">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Ingeniería y Calidad de Datos
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Protección UTC, deduplicación y cola de señales
            </p>
          </div>
          <div className="space-y-2 font-mono tabular-nums">
            <div className="flex justify-between">
              <span className="font-sans text-slate-500 dark:text-slate-400">Reloj UTC estricto</span>
              <span className="text-slate-900 dark:text-white">{overview.dataQuality.utcNowIso.slice(11, 19)}Z</span>
            </div>
            <div className="flex justify-between">
              <span className="font-sans text-slate-500 dark:text-slate-400">Velas duplicadas depuradas</span>
              <span className="text-slate-900 dark:text-white">{overview.dataQuality.duplicateCandlesRemoved}</span>
            </div>
            <div className="flex justify-between">
              <span className="font-sans text-slate-500 dark:text-slate-400">Ticks perdidos / gaps</span>
              <span className="text-slate-900 dark:text-white">{overview.dataQuality.missedTicksDetected}</span>
            </div>
            <div className="flex justify-between">
              <span className="font-sans text-slate-500 dark:text-slate-400">Anomalías rechazadas</span>
              <span className="text-slate-900 dark:text-white">{overview.dataQuality.outOfRangeRejected}</span>
            </div>
            <div className="flex justify-between">
              <span className="font-sans text-slate-500 dark:text-slate-400">Reconexiones MT5</span>
              <span className="text-slate-900 dark:text-white">{overview.dataQuality.mt5ReconnectCount}</span>
            </div>
            <div className="flex justify-between">
              <span className="font-sans text-slate-500 dark:text-slate-400">Latencia del feed</span>
              <span className="text-emerald-500 font-semibold">{overview.dataQuality.feedLatencyMs} ms</span>
            </div>
            <div className="flex justify-between pt-2 border-t border-slate-100 dark:border-slate-800">
              <span className="font-sans text-slate-500 dark:text-slate-400">Modelo activo en producción</span>
              <span className="text-sky-500 font-semibold">{overview.dataQuality.activeModelVersion}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
