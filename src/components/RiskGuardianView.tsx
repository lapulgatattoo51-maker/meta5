import React, { useEffect, useState } from 'react';
import {
  AlertOctagon,
  Calculator,
  Check,
  Cpu,
  HardDriveDownload,
  HeartPulse,
  ShieldAlert,
  ShieldCheck,
  Sliders,
} from 'lucide-react';
import type {
  EmergencyActionMode,
  GuardianAutonomyMode,
  GuardianConfig,
  LossAuditSubmission,
  MarketOverviewPayload,
  PortfolioExposureCheck,
  ReportedTradeAuditItem,
  Timeframe,
} from '../types/forex';

const REPORTED_LOSING_TRADES: ReportedTradeAuditItem[] = [
  {
    id: 'MT5-LOSS-1',
    direction: 'SELL',
    lots: 0.5,
    entry: 1.09031,
    exit: 1.09088,
    pipsAgainst: 5.7,
    pnlUsd: -28.5,
    timestampLabel: '2026.11.23 22:10:00',
    rootCause: 'Venta en horario de rollover/baja liquidez (22:10) y con lotaje fijo 0.50 sin confirmación bajista H1/M15.',
  },
  {
    id: 'MT5-LOSS-2',
    direction: 'SELL',
    lots: 0.5,
    entry: 1.08975,
    exit: 1.09133,
    pipsAgainst: 15.8,
    pnlUsd: -79.0,
    timestampLabel: '2026.11.24 01:11:00',
    rootCause: 'Venta en sesión asiática contra rebote de soporte sin ruptura ni retesteo confirmado (-15.8 pips).',
  },
  {
    id: 'MT5-LOSS-3',
    direction: 'SELL',
    lots: 0.5,
    entry: 1.09074,
    exit: 1.0916,
    pipsAgainst: 8.6,
    pnlUsd: -43.0,
    timestampLabel: '2026.11.24 08:30:54',
    rootCause: 'SELL en sobrecompra/rango antes de expansión alcista a 1.09639 (RSI 76.62); precio cerró sobre EMA50.',
  },
];

interface RiskGuardianViewProps {
  overview: MarketOverviewPayload;
  authToken: string | null;
  onRefreshOverview: () => Promise<void>;
  onJumpToSecurity: () => void;
}

const CAPITAL_PRESETS = [500, 1000, 5000, 10000];

export const RiskGuardianView: React.FC<RiskGuardianViewProps> = ({
  overview,
  authToken,
  onRefreshOverview,
  onJumpToSecurity,
}) => {
  const { guardianConfig, guardianState, guardianAssessment } = overview;
  const [form, setForm] = useState<GuardianConfig>(guardianConfig);
  const [balanceInput, setBalanceInput] = useState<number>(overview.riskConfig.accountBalanceUsd);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Diagnostic questionnaire state for post-loss audit
  const [auditTimeframe, setAuditTimeframe] = useState<Timeframe>('M15');
  const [auditOrigin, setAuditOrigin] = useState<LossAuditSubmission['signalOrigin']>('mt5_indicator');
  const [auditSlTp, setAuditSlTp] = useState<LossAuditSubmission['hadSlTp']>('both');
  const [auditBalance, setAuditBalance] = useState<number>(overview.riskConfig.accountBalanceUsd);
  const [auditNotes, setAuditNotes] = useState<string>('');
  const [suspendOnAudit, setSuspendOnAudit] = useState<boolean>(false);

  // Portfolio USD Concentration & Smart Execution Quality
  const [portPos1Dir, setPortPos1Dir] = useState<'BUY' | 'SELL'>('BUY');
  const [portPos1Lots, setPortPos1Lots] = useState<number>(0.05);
  const [portPos2Pair, setPortPos2Pair] = useState<string>('GBP/USD');
  const [portPos2Dir, setPortPos2Dir] = useState<'BUY' | 'SELL'>('BUY');
  const [portPos2Lots, setPortPos2Lots] = useState<number>(0.05);
  const [exposureResult, setExposureResult] = useState<PortfolioExposureCheck | null>(null);

  useEffect(() => {
    setForm(guardianConfig);
    setBalanceInput(overview.riskConfig.accountBalanceUsd);
  }, [guardianConfig, overview.riskConfig.accountBalanceUsd]);

  const callGuardianApi = async (url: string, body: Record<string, unknown>, successMsg: string) => {
    setFeedback(null);
    if (!authToken) {
      setFeedback('Autenticación de operador (y 2FA si está activo) requerida. Pulse «Ir a Seguridad 2FA».');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback(data.error ?? 'Error al aplicar acción en AI Risk Guardian.');
      } else {
        setFeedback(successMsg);
        await onRefreshOverview();
      }
    } finally {
      setSaving(false);
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    await callGuardianApi(
      '/api/guardian/config',
      { ...form, accountBalanceUsd: balanceInput, selectedTimeframe: overview.selectedTimeframe },
      'Reglas de AI Risk Guardian actualizadas y sincronizadas con el motor.'
    );
  };

  const handleSubmitLossAudit = async (e: React.FormEvent) => {
    e.preventDefault();
    await callGuardianApi(
      '/api/guardian/loss-audit',
      {
        timeframeUsed: auditTimeframe,
        signalOrigin: auditOrigin,
        hadSlTp: auditSlTp,
        priorBalanceUsd: auditBalance,
        notes: auditNotes,
        activateSuspension: suspendOnAudit,
        selectedTimeframe: overview.selectedTimeframe,
      },
      suspendOnAudit
        ? 'Auditoría registrada y suspensión preventiva de señales activada hasta superar Walk-Forward.'
        : 'Auditoría diagnóstica de las 3 pérdidas registrada en la bitácora SHA-256.'
    );
  };

  const handleValidateAndReactivate = async () => {
    await callGuardianApi(
      '/api/guardian/validate-reactivate',
      { selectedTimeframe: overview.selectedTimeframe },
      'Validación Walk-Forward aprobada (PF ≥ 1.05 y MaxDD controlado): señales operativas reactivadas con riesgo estándar.'
    );
  };

  const handleEvaluatePortfolioExposure = async () => {
    const res = await fetch('/api/risk/portfolio-exposure', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        positions: [
          { symbol: 'EUR/USD', direction: portPos1Dir, lots: portPos1Lots },
          { symbol: portPos2Pair, direction: portPos2Dir, lots: portPos2Lots },
        ],
      }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data.ok && data.check) {
        setExposureResult(data.check);
      }
    }
  };

  const levelMeta =
    guardianAssessment.protectionLevel === 'NIVEL_1_NORMAL'
      ? {
          title: 'NIVEL 1 — Protección Normal',
          desc: 'Mercado estable, datos confiables y límites de capital respetados. Evaluación de señales habilitada.',
          colorClass: 'text-emerald-500',
          borderClass: 'border-emerald-500/30 bg-emerald-500/5',
        }
      : guardianAssessment.protectionLevel === 'NIVEL_2_PREVENTIVO'
      ? {
          title: 'NIVEL 2 — Protección Preventiva',
          desc: 'Volatilidad, proximidad de noticias o inconsistencia detectada. Nuevas entradas suspendidas preventivamente.',
          colorClass: 'text-amber-500',
          borderClass: 'border-amber-500/30 bg-amber-500/5',
        }
      : {
          title: 'NIVEL 3 — Emergencia Crítica',
          desc: 'Fallo crítico, Kill Switch o límite de pérdidas alcanzado. Nuevas órdenes bloqueadas.',
          colorClass: 'text-rose-500',
          borderClass: 'border-rose-500/40 bg-rose-500/10',
        };

  const lotCalc = guardianAssessment.lotCalculation;
  const margin = guardianAssessment.marginCheck;

  return (
    <div className="space-y-6">
      {/* 3-Level Protection Banner & Emergency Kill Switch */}
      <div className={`border rounded-xl p-4 sm:p-5 ${levelMeta.borderClass}`}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 max-w-2xl">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              AI Risk Guardian · Autoprotección Autónoma del Capital (Módulo independiente de la IA)
            </div>
            <h1 className={`text-lg font-bold tracking-tight ${levelMeta.colorClass}`}>{levelMeta.title}</h1>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{levelMeta.desc}</p>
            {guardianAssessment.criticalBlocks.length > 0 && (
              <ul className="pt-2 space-y-1 text-xs text-rose-500 font-medium">
                {guardianAssessment.criticalBlocks.map((b) => (
                  <li key={b}>• {b}</li>
                ))}
              </ul>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {!authToken && (
              <button
                onClick={onJumpToSecurity}
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer"
              >
                Ir a Seguridad 2FA
              </button>
            )}

            <button
              onClick={() =>
                callGuardianApi(
                  '/api/guardian/kill-switch',
                  {
                    active: !guardianState.killSwitchActive,
                    reason: 'Botón de emergencia activado por operador desde AI Risk Guardian.',
                  },
                  !guardianState.killSwitchActive
                    ? 'Kill Switch activado: todas las nuevas entradas han sido bloqueadas.'
                    : 'Kill Switch desactivado tras verificación del operador.'
                )
              }
              disabled={saving}
              className={`px-4 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-50 ${
                guardianState.killSwitchActive
                  ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                  : 'bg-rose-600 hover:bg-rose-500 text-white'
              }`}
            >
              <AlertOctagon className="w-4 h-4" />
              {guardianState.killSwitchActive ? 'Desactivar Kill Switch' : 'Botón de Emergencia (Kill Switch)'}
            </button>
          </div>
        </div>
      </div>

      {feedback && (
        <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 px-4 py-2.5 text-xs text-sky-700 dark:text-sky-300">
          {feedback}
        </div>
      )}

      {/* 6 Pillars of Multilayer Protection */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        {[
          { num: '01', title: 'Control de exposición', status: margin.passed ? 'Seguro' : 'Excedido', ok: margin.passed },
          { num: '02', title: 'Control de volatilidad', status: guardianAssessment.blackSwanDetected ? 'Anomalía' : 'Estable', ok: !guardianAssessment.blackSwanDetected },
          { num: '03', title: 'Control de pérdidas', status: guardianAssessment.overtradingBlocked ? 'Bloqueado' : 'En límite', ok: !guardianAssessment.overtradingBlocked },
          { num: '04', title: 'Control de ejecución', status: overview.spreadPips <= guardianConfig.maxSpreadPips ? 'Óptimo' : 'Spread alto', ok: overview.spreadPips <= guardianConfig.maxSpreadPips },
          { num: '05', title: 'Control de IA', status: guardianAssessment.totalScore >= 80 ? 'Consistente' : 'Insuficiente', ok: guardianAssessment.totalScore >= 80 },
          { num: '06', title: 'Botón de emergencia', status: guardianState.killSwitchActive ? 'Activo' : 'Armado', ok: !guardianState.killSwitchActive },
        ].map((p) => (
          <div key={p.num} className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] p-3.5">
            <div className="text-[11px] font-mono text-slate-400">{p.num}</div>
            <div className="text-xs font-semibold text-slate-900 dark:text-white mt-0.5">{p.title}</div>
            <div className={`text-xs font-mono font-semibold mt-1.5 ${p.ok ? 'text-emerald-500' : 'text-rose-500'}`}>
              {p.status}
            </div>
          </div>
        ))}
      </div>

      {/* Row 2: AI RISK SCORE (0-100) + Lot Formula & Margin Safety */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* AI Risk Score 0-100 */}
        <div className="lg:col-span-6 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] p-4 space-y-4">
          <div className="flex items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                AI RISK SCORE (Evaluación Independiente 0–100)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                90–100 Apta · 80–89 Confirmación adicional · 70–79 No ejecutar · &lt;70 Rechazar
              </p>
            </div>
            <div className="text-right shrink-0">
              <div
                className={`font-mono text-3xl font-bold tabular-nums ${
                  guardianAssessment.criticalBlocks.length > 0 || guardianAssessment.totalScore < 70
                    ? 'text-rose-500'
                    : guardianAssessment.totalScore >= 90
                    ? 'text-emerald-500'
                    : 'text-amber-500'
                }`}
              >
                {guardianAssessment.totalScore}/100
              </div>
              <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                {guardianAssessment.verdictLabel}
              </div>
            </div>
          </div>

          <div className="space-y-3">
            {guardianAssessment.categories.map((cat) => (
              <div key={cat.id} className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-800 dark:text-slate-200">
                    {cat.label}
                    {cat.criticalFailure && <span className="text-rose-500 ml-2 font-semibold">· Fallo crítico</span>}
                  </span>
                  <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                    {cat.score}/{cat.maxScore}
                  </span>
                </div>
                <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full ${
                      cat.criticalFailure
                        ? 'bg-rose-500'
                        : cat.score / cat.maxScore >= 0.8
                        ? 'bg-emerald-500'
                        : 'bg-amber-500'
                    }`}
                    style={{ width: `${Math.round((cat.score / cat.maxScore) * 100)}%` }}
                  />
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">{cat.detail}</div>
              </div>
            ))}
          </div>
        </div>

        {/* Formula-Based Lot Sizing & Margin Check */}
        <div className="lg:col-span-6 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] p-4 space-y-4">
          <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
            <Calculator className="w-4 h-4 text-sky-500" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Cálculo Automático de Lotaje y Protección de Margen
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Lotes = (Capital × Riesgo%) / (Pérdida por lote al SL) · Ajustado a paso {lotCalc.brokerLotStep}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 font-mono tabular-nums text-xs">
            <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#0B111A]">
              <div className="font-sans text-[11px] text-slate-500">Capital / Riesgo</div>
              <div className="font-semibold text-slate-900 dark:text-white mt-0.5">
                ${lotCalc.capitalUsd.toLocaleString('en-US')} · {lotCalc.riskPct}%
              </div>
              <div className="text-[11px] text-slate-400">(${lotCalc.riskUsd.toFixed(2)})</div>
            </div>

            <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#0B111A]">
              <div className="font-sans text-[11px] text-slate-500">Stop Loss / Lote Teórico</div>
              <div className="font-semibold text-slate-900 dark:text-white mt-0.5">
                {lotCalc.slPips} pips · {lotCalc.rawLots}
              </div>
              <div className="text-[11px] text-slate-400">Valor pip: ${lotCalc.pipValuePerLotUsd}/lote</div>
            </div>

            <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#0B111A]">
              <div className="font-sans text-[11px] text-slate-500">Lote Autorizado Bróker</div>
              <div className={`font-bold text-sm mt-0.5 ${lotCalc.rejectedForMinLotRisk ? 'text-rose-500' : 'text-emerald-500'}`}>
                {lotCalc.rejectedForMinLotRisk ? 'RECHAZADO (0.00)' : `${lotCalc.adjustedLots.toFixed(2)} lotes`}
              </div>
              <div className="text-[11px] text-slate-400">Coste est.: ${lotCalc.estimatedSpreadCommissionUsd}</div>
            </div>
          </div>

          <div className="border-t border-slate-200 dark:border-slate-800 pt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-xs font-mono tabular-nums">
            <div className="flex justify-between">
              <span className="font-sans text-slate-500">Margen requerido (1:{margin.leverage})</span>
              <span className="text-slate-900 dark:text-white font-medium">${margin.requiredMarginUsd.toFixed(2)}</span>
            </div>
            <div className="flex justify-between">
              <span className="font-sans text-slate-500">Margen libre tras orden</span>
              <span className="text-slate-900 dark:text-white font-medium">${margin.freeMarginUsd.toFixed(2)}</span>
            </div>
            <div className="flex justify-between">
              <span className="font-sans text-slate-500">Nivel de margen proyectado</span>
              <span className={margin.projectedMarginLevelPct >= margin.minSafeMarginLevelPct ? 'text-emerald-500 font-semibold' : 'text-rose-500 font-semibold'}>
                {margin.projectedMarginLevelPct}% (mín {margin.minSafeMarginLevelPct}%)
              </span>
            </div>
            <div className="flex justify-between">
              <span className="font-sans text-slate-500">Riesgo real (incl. spread/com.)</span>
              <span className="text-slate-900 dark:text-white font-medium">
                ${lotCalc.actualRiskUsd.toFixed(2)} ({lotCalc.actualRiskPct}%)
              </span>
            </div>
            <div className="flex justify-between">
              <span className="font-sans text-slate-500">Operaciones hoy</span>
              <span className="text-slate-900 dark:text-white">
                {guardianState.dailyTradesCount} / {guardianConfig.maxDailyTrades}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="font-sans text-slate-500">Anti-Martingala</span>
              <span className="text-emerald-500 font-semibold">Bloqueado ON</span>
            </div>
          </div>
        </div>
      </div>

      {/* Row 3: 7 AI Self-Protection Checks + Technical Watchdog/Resilience */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Cpu className="w-4 h-4 text-sky-500" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Protección Específica de la IA (7 Controles)
              </h3>
            </div>
            <button
              onClick={() =>
                callGuardianApi(
                  '/api/guardian/simulate-losses',
                  { losses: guardianState.consecutiveLosses >= 2 ? 0 : 2 },
                  guardianState.consecutiveLosses >= 2
                    ? 'Racha negativa limpiada.'
                    : 'Simuladas 2 pérdidas consecutivas: pausa de 30 min activada.'
                )
              }
              disabled={saving}
              className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              {guardianState.consecutiveLosses >= 2 ? 'Limpiar Pausa Racha' : 'Simular 2 Pérdidas'}
            </button>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {guardianAssessment.aiSafetyControls.map((ctrl) => (
              <div key={ctrl.id} className="px-4 py-2.5 flex items-start justify-between gap-3 text-xs">
                <div>
                  <div className="font-medium text-slate-900 dark:text-white">{ctrl.name}</div>
                  <div className="text-slate-500 dark:text-slate-400">{ctrl.detail}</div>
                </div>
                <div className="text-right font-mono shrink-0">
                  <span
                    className={`font-semibold ${
                      ctrl.status === 'OK' ? 'text-emerald-500' : ctrl.status === 'ALERTA' ? 'text-amber-500' : 'text-rose-500'
                    }`}
                  >
                    {ctrl.status}
                  </span>
                  <div className="text-[11px] text-slate-400">{ctrl.metric}</div>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <HeartPulse className="w-4 h-4 text-emerald-500" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Seguridad Técnica, Watchdog y Fail-Safe
              </h3>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() =>
                  callGuardianApi(
                    '/api/guardian/fail-safe-test',
                    { healthy: !guardianState.guardianHealthy },
                    !guardianState.guardianHealthy
                      ? 'Watchdog reinició Risk Guardian y restauró operaciones.'
                      : 'Fail-Safe probado: con Risk Guardian caído, toda entrada queda bloqueada.'
                  )
                }
                disabled={saving}
                className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                {guardianState.guardianHealthy ? 'Simular Fallo Fail-Safe' : 'Recuperar Watchdog'}
              </button>
              <button
                onClick={() =>
                  callGuardianApi('/api/guardian/backup', {}, 'Copia de seguridad cifrada creada y auditada.')
                }
                disabled={saving}
                className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1 cursor-pointer"
              >
                <HardDriveDownload className="w-3.5 h-3.5" />
                Backup
              </button>
            </div>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {guardianAssessment.technicalControls.map((tc) => (
              <div key={tc.id} className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
                <div>
                  <div className="font-medium text-slate-900 dark:text-white">{tc.name}</div>
                  <div className="text-slate-500 dark:text-slate-400">{tc.detail}</div>
                </div>
                <span
                  className={`font-mono font-semibold shrink-0 ${
                    tc.status === 'OPERATIVO' ? 'text-emerald-500' : tc.status === 'DEGRADADO' ? 'text-amber-500' : 'text-rose-500'
                  }`}
                >
                  {tc.status}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Row 3.5: Reported 3-Loss Audit (-$150.50) & Automatic Post-Loss Escalation Protocol */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] overflow-hidden">
        <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Auditoría de 3 Pérdidas Reportadas (-$150.50) y Protocolo Post-Pérdida
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Racha actual: <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">{guardianState.consecutiveLosses}</span> · Riesgo efectivo:{' '}
              <span className="font-mono font-semibold text-sky-500">{guardianState.effectiveRiskPct}%</span> · Estado:{' '}
              <span className={`font-semibold ${guardianState.signalsSuspendedForReview ? 'text-rose-500' : guardianState.preventiveRiskReductionActive ? 'text-amber-500' : 'text-emerald-500'}`}>
                {guardianState.signalsSuspendedForReview
                  ? 'SUSPENSIÓN TOTAL (requiere validar)'
                  : guardianState.preventiveRiskReductionActive
                  ? 'MODO PREVENTIVO (riesgo reducido 50%)'
                  : 'OPERATIVO NORMAL'}
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {([1, 2, 3, 0] as const).map((cnt) => (
              <button
                key={cnt}
                type="button"
                disabled={saving}
                onClick={() =>
                  callGuardianApi(
                    '/api/guardian/simulate-losses',
                    { losses: cnt, selectedTimeframe: overview.selectedTimeframe },
                    cnt === 0
                      ? 'Racha limpiada manualmente.'
                      : cnt === 1
                      ? '1ª pérdida registrada: evaluación de causa activada.'
                      : cnt === 2
                      ? '2ª pérdida: Modo Preventivo activado (riesgo reducido al 50% + pausa 30 min).'
                      : '3ª pérdida: Suspensión operativa total activada hasta superar Walk-Forward.'
                  )
                }
                className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 ${
                  cnt === 3
                    ? 'border-rose-500/40 text-rose-500 hover:bg-rose-500/10'
                    : cnt === 2
                    ? 'border-amber-500/40 text-amber-500 hover:bg-amber-500/10'
                    : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                {cnt === 0 ? 'Limpiar racha' : `${cnt}ª pérdida`}
              </button>
            ))}

            {guardianState.signalsSuspendedForReview && (
              <button
                type="button"
                disabled={saving}
                onClick={handleValidateAndReactivate}
                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                Ejecutar Walk-Forward y Reactivar
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
          {/* Left: Exact audit of the 3 EURUSD sell 0.50 trades */}
          <div className="lg:col-span-7 divide-y divide-slate-100 dark:divide-slate-800">
            <div className="px-4 py-2.5 bg-slate-50/60 dark:bg-[#0B111A] text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-between">
              <span>Diagnóstico técnico de las 3 operaciones EURUSD sell 0.50</span>
              <span className="font-mono tabular-nums text-rose-500">Total -$150.50 (+30.1 pips en contra)</span>
            </div>
            {REPORTED_LOSING_TRADES.map((t, idx) => (
              <div key={t.id} className="px-4 py-3 text-xs space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2 font-mono tabular-nums">
                  <span className="font-semibold text-slate-900 dark:text-white">
                    #{idx + 1} · {t.direction} {t.lots.toFixed(2)} · {t.entry.toFixed(5)} → {t.exit.toFixed(5)}
                  </span>
                  <span className="text-rose-500 font-bold">
                    {t.pnlUsd.toFixed(2)} USD (-{t.pipsAgainst}p) · {t.timestampLabel}
                  </span>
                </div>
                <p className="text-slate-500 dark:text-slate-400 leading-relaxed">{t.rootCause}</p>
              </div>
            ))}
            <div className="px-4 py-2.5 text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              Corrección aplicada: el motor prohíbe lotaje fijo de 0.50 (usa fórmula dinámica al {guardianState.effectiveRiskPct}% de riesgo), bloquea ventas por sobrecompra cuando H1/M15 están alcistas y exige ruptura + retesteo en vela cerrada.
            </div>
          </div>

          {/* Right: Interactive 4-Question Diagnostic Audit Form */}
          <form onSubmit={handleSubmitLossAudit} className="lg:col-span-5 p-4 space-y-3 text-xs">
            <div className="font-semibold text-slate-900 dark:text-white">
              Registro de Auditoría Operativa (4 preguntas clave)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="text-slate-500 dark:text-slate-400 block">1. Temporalidad utilizada</span>
                <select
                  value={auditTimeframe}
                  onChange={(e) => setAuditTimeframe(e.target.value as Timeframe)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-2.5 py-1.5 text-slate-900 dark:text-white"
                >
                  <option value="M1">M1</option>
                  <option value="M5">M5</option>
                  <option value="M15">M15</option>
                  <option value="M30">M30</option>
                  <option value="H1">H1</option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-slate-500 dark:text-slate-400 block">2. Origen de la señal</span>
                <select
                  value={auditOrigin}
                  onChange={(e) => setAuditOrigin(e.target.value as LossAuditSubmission['signalOrigin'])}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-2.5 py-1.5 text-slate-900 dark:text-white"
                >
                  <option value="mt5_indicator">Indicador de MetaTrader 5</option>
                  <option value="python_ai">Sistema IA Python</option>
                  <option value="chatgpt">Señal manual / ChatGPT</option>
                  <option value="other">Otro origen</option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-slate-500 dark:text-slate-400 block">3. SL y TP configurados</span>
                <select
                  value={auditSlTp}
                  onChange={(e) => setAuditSlTp(e.target.value as LossAuditSubmission['hadSlTp'])}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-2.5 py-1.5 text-slate-900 dark:text-white"
                >
                  <option value="both">Sí, SL y TP configurados</option>
                  <option value="sl_only">Solo Stop Loss</option>
                  <option value="none">Sin SL/TP (cierre manual)</option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-slate-500 dark:text-slate-400 block">4. Saldo previo (USD)</span>
                <input
                  type="number"
                  min="100"
                  value={auditBalance}
                  onChange={(e) => setAuditBalance(Number(e.target.value))}
                  className="w-full font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-2.5 py-1.5 text-slate-900 dark:text-white"
                />
              </label>
            </div>

            <label className="space-y-1 block">
              <span className="text-slate-500 dark:text-slate-400 block">Observaciones adicionales</span>
              <input
                type="text"
                value={auditNotes}
                onChange={(e) => setAuditNotes(e.target.value)}
                placeholder="Ej. Indicador flecha en MT5 con lotaje 0.50 fijo"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-2.5 py-1.5 text-slate-900 dark:text-white"
              />
            </label>

            <label className="flex items-center gap-2 cursor-pointer text-slate-600 dark:text-slate-300">
              <input
                type="checkbox"
                checked={suspendOnAudit}
                onChange={(e) => setSuspendOnAudit(e.target.checked)}
                className="rounded border-slate-300 text-rose-600"
              />
              <span>Activar suspensión obligatoria (3 pérdidas) hasta superar Walk-Forward</span>
            </label>

            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="text-[11px] text-slate-400">
                {guardianState.lastLossAudit
                  ? `Última auditoría: ${guardianState.lastLossAudit.timeframeUsed} · ${guardianState.lastLossAudit.signalOrigin}`
                  : 'Pendiente de registro'}
              </span>
              <button
                type="submit"
                disabled={saving}
                className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                Registrar Auditoría
              </button>
            </div>
          </form>
        </div>
      </div>

      {/* Row 4: Section 11 Autonomy, Capital & Limits Configurator */}
      <form
        onSubmit={handleSaveConfig}
        className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] p-4 space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <Sliders className="w-4 h-4 text-sky-500" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Configuración de Autonomía, Capital de Prueba y Límites Conservadores
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Regla estricta: solo el operador autenticado puede ajustar estos límites; la IA nunca puede elevar su propio riesgo
              </p>
            </div>
          </div>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            Guardar Protección del Capital
          </button>
        </div>

        {/* Section 11 interactive choices */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
          <label className="space-y-1.5">
            <span className="font-medium text-slate-700 dark:text-slate-300 block">1. Control del riesgo</span>
            <select
              value={form.autonomyMode}
              onChange={(e) => setForm({ ...form, autonomyMode: e.target.value as GuardianAutonomyMode })}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-3 py-2 text-slate-900 dark:text-white"
            >
              <option value="hibrido">Híbrido: IA protege y yo autorizo entradas</option>
              <option value="autonoma">IA autónoma: bloquea cuando detecta peligro</option>
              <option value="manual">Control manual: yo autorizo todas las ops</option>
            </select>
          </label>

          <label className="space-y-1.5">
            <span className="font-medium text-slate-700 dark:text-slate-300 block">2. Protocolo ante emergencia</span>
            <select
              value={form.emergencyAction}
              onChange={(e) => setForm({ ...form, emergencyAction: e.target.value as EmergencyActionMode })}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-3 py-2 text-slate-900 dark:text-white"
            >
              <option value="block_and_notify">Bloquear nuevas entradas y avisar</option>
              <option value="block_and_manage">Bloquear y gestionar abiertas según reglas</option>
              <option value="block_and_close_request">Bloquear y solicitar cierre total</option>
            </select>
          </label>

          <div className="space-y-1.5">
            <span className="font-medium text-slate-700 dark:text-slate-300 block">3. Capital de prueba (USD)</span>
            <div className="flex flex-wrap gap-1.5 mb-1.5">
              {CAPITAL_PRESETS.map((amt) => (
                <button
                  type="button"
                  key={amt}
                  onClick={() => setBalanceInput(amt)}
                  className={`px-2 py-1 rounded font-mono text-[11px] border cursor-pointer ${
                    balanceInput === amt
                      ? 'border-sky-500 bg-sky-500/15 text-sky-500 font-semibold'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  ${amt.toLocaleString('en-US')}
                </button>
              ))}
            </div>
            <input
              type="number"
              min="100"
              value={balanceInput}
              onChange={(e) => setBalanceInput(Number(e.target.value))}
              className="w-full font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-3 py-1.5 text-slate-900 dark:text-white"
            />
          </div>

          <label className="space-y-1.5">
            <span className="font-medium text-slate-700 dark:text-slate-300 block">4. Tipo de cuenta inicial</span>
            <select
              value={form.accountType}
              onChange={(e) => setForm({ ...form, accountType: e.target.value as GuardianConfig['accountType'] })}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-3 py-2 text-slate-900 dark:text-white"
            >
              <option value="DEMO">Demo (Recomendado para validación)</option>
              <option value="REAL_SIN_AUTO">Real inicialmente sin ejecución automática</option>
            </select>
          </label>
        </div>

        {/* Conservative thresholds grid */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
          <label className="space-y-1">
            <span className="text-slate-500 block">Riesgo por op. (%)</span>
            <input
              type="number"
              step="0.05"
              min="0.1"
              max="1"
              value={form.standardRiskPct}
              onChange={(e) => setForm({ ...form, standardRiskPct: Number(e.target.value) })}
              className="w-full font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-2.5 py-1.5"
            />
          </label>

          <label className="space-y-1">
            <span className="text-slate-500 block">Riesgo máx. op. (%)</span>
            <input
              type="number"
              step="0.05"
              min="0.2"
              max="1.5"
              value={form.maxRiskPerTradePct}
              onChange={(e) => setForm({ ...form, maxRiskPerTradePct: Number(e.target.value) })}
              className="w-full font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-2.5 py-1.5"
            />
          </label>

          <label className="space-y-1">
            <span className="text-slate-500 block">Pérdida diaria máx (%)</span>
            <input
              type="number"
              step="0.25"
              min="0.5"
              max="5"
              value={form.maxDailyLossPct}
              onChange={(e) => setForm({ ...form, maxDailyLossPct: Number(e.target.value) })}
              className="w-full font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-2.5 py-1.5"
            />
          </label>

          <label className="space-y-1">
            <span className="text-slate-500 block">Pérdida semanal máx (%)</span>
            <input
              type="number"
              step="0.5"
              min="1"
              max="10"
              value={form.maxWeeklyLossPct}
              onChange={(e) => setForm({ ...form, maxWeeklyLossPct: Number(e.target.value) })}
              className="w-full font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-2.5 py-1.5"
            />
          </label>

          <label className="space-y-1">
            <span className="text-slate-500 block">Drawdown bloqueo (%)</span>
            <input
              type="number"
              step="0.5"
              min="2"
              max="15"
              value={form.maxTotalDrawdownPct}
              onChange={(e) => setForm({ ...form, maxTotalDrawdownPct: Number(e.target.value) })}
              className="w-full font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-2.5 py-1.5"
            />
          </label>

          <label className="space-y-1">
            <span className="text-slate-500 block">Spread máx. (pips)</span>
            <input
              type="number"
              step="0.1"
              min="0.5"
              max="3"
              value={form.maxSpreadPips}
              onChange={(e) => setForm({ ...form, maxSpreadPips: Number(e.target.value) })}
              className="w-full font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B111A] px-2.5 py-1.5"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-6 text-xs text-slate-600 dark:text-slate-300">
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={form.requireServerSideStopLoss}
              onChange={(e) => setForm({ ...form, requireServerSideStopLoss: e.target.checked })}
              className="rounded border-slate-300 text-sky-600"
            />
            <span>Stop Loss obligatorio en el servidor del bróker</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={form.avoidLowLiquiditySessions}
              onChange={(e) => setForm({ ...form, avoidLowLiquiditySessions: e.target.checked })}
              className="rounded border-slate-300 text-sky-600"
            />
            <span>Advertir / filtrar sesiones de baja liquidez (Asia / Sídney)</span>
          </label>
          <span className="flex items-center gap-1.5 text-emerald-500 font-medium">
            <ShieldCheck className="w-3.5 h-3.5" />
            Martingala y duplicación tras pérdidas deshabilitadas permanentemente
          </span>
        </div>
      </form>

      {/* Row 5: Smart Execution Quality Score & Portfolio USD Exposure Intelligence */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-6 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Smart Execution Quality Engine
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Auditoría de latencia, slippage efectivo, rechazos y bloqueos por duplicado
              </p>
            </div>
            <span
              className={`font-mono text-lg font-bold tabular-nums ${
                overview.executionQuality.executionScore >= 85
                  ? 'text-emerald-500'
                  : overview.executionQuality.executionScore >= 65
                  ? 'text-amber-500'
                  : 'text-rose-500'
              }`}
            >
              {overview.executionQuality.executionScore}/100
            </span>
          </div>

          <div className="grid grid-cols-4 divide-x divide-slate-200 dark:divide-slate-800 border-b border-slate-200 dark:border-slate-800 text-xs font-mono tabular-nums">
            <div className="p-3">
              <div className="font-sans text-[10px] text-slate-500">Latencia Prom.</div>
              <div className="font-bold text-slate-900 dark:text-white mt-0.5">{overview.executionQuality.avgLatencyMs} ms</div>
            </div>
            <div className="p-3">
              <div className="font-sans text-[10px] text-slate-500">Slippage Prom.</div>
              <div className="font-bold text-slate-900 dark:text-white mt-0.5">{overview.executionQuality.avgSlippagePips}p</div>
            </div>
            <div className="p-3">
              <div className="font-sans text-[10px] text-slate-500">Rechazadas</div>
              <div className="font-bold text-rose-500 mt-0.5">{overview.executionQuality.rejectedOrdersCount}</div>
            </div>
            <div className="p-3">
              <div className="font-sans text-[10px] text-slate-500">Duplicados Bloqs.</div>
              <div className="font-bold text-amber-500 mt-0.5">{overview.executionQuality.duplicateBlocksCount}</div>
            </div>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs max-h-48 overflow-y-auto">
            {overview.executionQuality.recentExecutions.length === 0 ? (
              <div className="p-4 text-slate-500 text-center">
                Sin ejecuciones enviadas aún en esta sesión. Cada orden manual registrará su slippage y latencia real aquí.
              </div>
            ) : (
              overview.executionQuality.recentExecutions.map((ex) => (
                <div key={ex.id} className="px-4 py-2 flex items-center justify-between font-mono tabular-nums">
                  <span>
                    <strong className={ex.direction === 'BUY' ? 'text-emerald-500' : 'text-rose-500'}>{ex.direction}</strong>{' '}
                    {ex.requestedPrice.toFixed(5)} → {ex.executedPrice.toFixed(5)} ({ex.utcTime})
                  </span>
                  <span className={ex.status === 'OK' ? 'text-emerald-500' : 'text-rose-500'}>
                    {ex.status} · {ex.slippagePips}p
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="lg:col-span-6 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Portfolio &amp; USD Exposure Intelligence
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Detecta si abrir dos pares distintos en realidad duplica la misma apuesta al dólar estadounidense
              </p>
            </div>
            <button
              type="button"
              onClick={handleEvaluatePortfolioExposure}
              className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white font-semibold cursor-pointer whitespace-nowrap shrink-0"
            >
              Calcular Exposición USD
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#0B111A] space-y-2">
              <div className="font-semibold text-slate-900 dark:text-white">Posición 1 · EUR/USD</div>
              <div className="flex gap-2">
                <select
                  value={portPos1Dir}
                  onChange={(e) => setPortPos1Dir(e.target.value as 'BUY' | 'SELL')}
                  className="rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F1724] px-2 py-1"
                >
                  <option value="BUY">BUY</option>
                  <option value="SELL">SELL</option>
                </select>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  max="5"
                  value={portPos1Lots}
                  onChange={(e) => setPortPos1Lots(Number(e.target.value))}
                  className="w-24 font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F1724] px-2 py-1"
                />
              </div>
            </div>

            <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#0B111A] space-y-2">
              <div className="font-semibold text-slate-900 dark:text-white">Posición 2 · Par Cruzado</div>
              <div className="flex flex-wrap gap-2">
                <select
                  value={portPos2Pair}
                  onChange={(e) => setPortPos2Pair(e.target.value)}
                  className="rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F1724] px-2 py-1"
                >
                  <option value="GBP/USD">GBP/USD</option>
                  <option value="USD/JPY">USD/JPY</option>
                  <option value="USD/CHF">USD/CHF</option>
                  <option value="AUD/USD">AUD/USD</option>
                </select>
                <select
                  value={portPos2Dir}
                  onChange={(e) => setPortPos2Dir(e.target.value as 'BUY' | 'SELL')}
                  className="rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F1724] px-2 py-1"
                >
                  <option value="BUY">BUY</option>
                  <option value="SELL">SELL</option>
                </select>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  max="5"
                  value={portPos2Lots}
                  onChange={(e) => setPortPos2Lots(Number(e.target.value))}
                  className="w-20 font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F1724] px-2 py-1"
                />
              </div>
            </div>
          </div>

          {exposureResult && (
            <div
              className={`rounded-lg border p-3 space-y-1 ${
                exposureResult.concentrationLevel === 'ALTA_CONCENTRACION'
                  ? 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                  : exposureResult.concentrationLevel === 'MODERADA'
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                  : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              }`}
            >
              <div className="font-mono font-bold">
                Exposición Neta USD: {exposureResult.netUsdEquivalentLots >= 0 ? '+' : ''}
                {exposureResult.netUsdEquivalentLots} lotes · {exposureResult.concentrationLevel}
              </div>
              {exposureResult.warning && <p>{exposureResult.warning}</p>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
