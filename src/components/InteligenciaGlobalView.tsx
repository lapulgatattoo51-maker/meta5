import React, { useState } from 'react';
import {
  Activity,
  Building2,
  CalendarClock,
  ExternalLink,
  Globe2,
  Landmark,
  RefreshCw,
  TrendingUp,
} from 'lucide-react';
import type { MarketOverviewPayload } from '../types/forex';

interface InteligenciaGlobalViewProps {
  overview: MarketOverviewPayload;
  onRefreshOverview: () => Promise<void>;
}

export const InteligenciaGlobalView: React.FC<InteligenciaGlobalViewProps> = ({
  overview,
  onRefreshOverview,
}) => {
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);

  const handleSyncAll = async () => {
    setSyncing(true);
    setSyncMsg(null);
    try {
      const res = await fetch('/api/intelligence/refresh', { method: 'POST' });
      if (res.ok) {
        await onRefreshOverview();
        setSyncMsg('Fuentes institucionales sincronizadas (CFTC COT, Fed/BCE/BoE RSS, Bonos 10Y, DXY y Calendario Semanal).');
      } else {
        setSyncMsg('No se pudo completar la sincronización de fuentes externas.');
      }
    } finally {
      setSyncing(false);
    }
  };

  const { cotIntelligence, globalMacro, researchIntelligence, calendar } = overview;

  return (
    <div className="space-y-6">
      {/* Header Control Bar */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <Globe2 className="w-5 h-5 text-sky-500 shrink-0" />
          <div>
            <h1 className="text-base font-bold text-slate-900 dark:text-white">
              Inteligencia Global, CFTC COT, Bancos Centrales y Correlaciones
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Datos institucionales públicos verificados (CFTC, FRED, BCE, Reserva Federal, BoE, Yahoo Finance) — contexto cuantitativo real sin ruido ni especulación
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleSyncAll}
          disabled={syncing}
          className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
          {syncing ? 'Sincronizando...' : 'Sincronizar Fuentes Institucionales'}
        </button>
      </div>

      {syncMsg && (
        <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 px-4 py-2.5 text-xs text-sky-700 dark:text-sky-300">
          {syncMsg}
        </div>
      )}

      {/* 1. Central Bank Monitor (Fed, BCE, BoE) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {researchIntelligence.centralBanks.map((cb) => (
          <div
            key={cb.bank}
            className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] p-4 space-y-2.5 flex flex-col justify-between"
          >
            <div className="space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Landmark className="w-4 h-4 text-sky-500 shrink-0" />
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-white">{cb.bank}</h2>
                </div>
                <span
                  className={`font-mono text-[11px] font-bold ${
                    cb.stance === 'HAWKISH'
                      ? 'text-rose-500'
                      : cb.stance === 'DOVISH'
                      ? 'text-emerald-500'
                      : 'text-slate-400'
                  }`}
                >
                  {cb.stance}
                </span>
              </div>

              <div className="flex items-baseline justify-between border-y border-slate-100 dark:border-slate-800 py-2 text-xs">
                <span className="text-slate-500 dark:text-slate-400">Tasa de política vigente</span>
                <span className="font-mono text-base font-bold tabular-nums text-slate-900 dark:text-white">
                  {cb.policyRatePct !== null ? `${cb.policyRatePct.toFixed(2)}%` : 'Ref. RSS'}
                </span>
              </div>

              <div className="text-xs font-medium text-slate-800 dark:text-slate-200 line-clamp-2" title={cb.latestTitle}>
                {cb.latestTitle}
              </div>
            </div>

            <div className="pt-1 space-y-1 text-[11px]">
              <p className="text-slate-500 dark:text-slate-400 leading-relaxed">{cb.implicationEurUsd}</p>
              <div className="font-mono text-slate-400 tabular-nums">
                Publicado UTC: {cb.latestDateUtc.slice(0, 16).replace('T', ' ')}Z
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* 2. Global Macro, Sovereign 10Y Yields, DXY & Currency Strength Meter */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] overflow-hidden">
          <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-sky-500" />
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Bonos Soberanos 10Y, DXY y Correlaciones Dinámicas (20D / 60D)
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Correlación de Pearson sobre retornos diarios reales; detecta cuándo una correlación histórica está vigente o rota
                </p>
              </div>
            </div>
          </div>

          {/* Sovereign Yields & DXY Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 divide-x divide-y sm:divide-y-0 divide-slate-200 dark:divide-slate-800 border-b border-slate-200 dark:border-slate-800 text-xs font-mono tabular-nums">
            <div className="p-3">
              <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">Bono EE.UU. 10Y</div>
              <div className="text-base font-bold text-slate-900 dark:text-white mt-0.5">
                {globalMacro.us10yYieldPct !== null ? `${globalMacro.us10yYieldPct.toFixed(2)}%` : '—'}
              </div>
            </div>
            <div className="p-3">
              <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">Bono Eurozona 10Y</div>
              <div className="text-base font-bold text-slate-900 dark:text-white mt-0.5">
                {globalMacro.ez10yYieldPct !== null ? `${globalMacro.ez10yYieldPct.toFixed(2)}%` : '—'}
              </div>
            </div>
            <div className="p-3">
              <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">Spread US-EZ 10Y</div>
              <div className="text-base font-bold text-sky-500 mt-0.5">
                {globalMacro.usEz10ySpreadPct !== null
                  ? `${globalMacro.usEz10ySpreadPct >= 0 ? '+' : ''}${globalMacro.usEz10ySpreadPct.toFixed(2)}%`
                  : '—'}
              </div>
            </div>
            <div className="p-3">
              <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">Índice Dólar (DXY)</div>
              <div className="text-base font-bold text-slate-900 dark:text-white mt-0.5">
                {globalMacro.dxyPrice !== null ? globalMacro.dxyPrice.toFixed(2) : '—'}{' '}
                {globalMacro.dxyChange1dPct !== null && (
                  <span className={`text-[11px] ${globalMacro.dxyChange1dPct >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                    ({globalMacro.dxyChange1dPct >= 0 ? '+' : ''}
                    {globalMacro.dxyChange1dPct}%)
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Correlation Matrix */}
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0B111A] text-slate-500 dark:text-slate-400">
                  <th className="text-left px-4 py-2 font-medium">Activo Cruzado</th>
                  <th className="text-right px-2 py-2 font-medium">Precio</th>
                  <th className="text-right px-2 py-2 font-medium">1D %</th>
                  <th className="text-right px-2 py-2 font-medium">Corr 20D</th>
                  <th className="text-right px-2 py-2 font-medium">Corr 60D</th>
                  <th className="text-right px-4 py-2 font-medium">Régimen</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                {globalMacro.correlations.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-6 text-center font-sans text-slate-500">
                      Pulse «Sincronizar Fuentes Institucionales» para calcular correlaciones multi-activo reales.
                    </td>
                  </tr>
                ) : (
                  globalMacro.correlations.map((c) => (
                    <tr key={c.symbol} title={c.interpretation}>
                      <td className="px-4 py-2.5 font-sans">
                        <div className="font-medium text-slate-900 dark:text-white">{c.name}</div>
                        <div className="text-[11px] font-mono text-slate-400">{c.symbol}</div>
                      </td>
                      <td className="px-2 py-2.5 text-right text-slate-700 dark:text-slate-200">
                        {c.lastPrice !== null ? c.lastPrice.toFixed(c.symbol.includes('USD') || c.symbol.includes('CHF') ? 4 : 2) : '—'}
                      </td>
                      <td
                        className={`px-2 py-2.5 text-right font-semibold ${
                          (c.change1dPct ?? 0) >= 0 ? 'text-emerald-500' : 'text-rose-500'
                        }`}
                      >
                        {c.change1dPct !== null ? `${c.change1dPct >= 0 ? '+' : ''}${c.change1dPct}%` : '—'}
                      </td>
                      <td className="px-2 py-2.5 text-right font-semibold text-slate-900 dark:text-white">
                        {c.corr20d !== null ? c.corr20d.toFixed(2) : '—'}
                      </td>
                      <td className="px-2 py-2.5 text-right text-slate-500 dark:text-slate-400">
                        {c.corr60d !== null ? c.corr60d.toFixed(2) : '—'}
                      </td>
                      <td className="px-4 py-2.5 text-right font-sans font-semibold">
                        <span className={c.regimeValid ? 'text-emerald-500' : 'text-amber-500'}>
                          {c.regimeValid ? 'VIGENTE' : 'DESACOPLADA'}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* 5-Currency Strength Meter */}
        <div className="lg:col-span-5 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] p-4 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-sky-500" />
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Fuerza Relativa de Divisas (Majors G5)
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Índice compuesto de retornos 1D y 5D ponderados contra canasta USD/FX
                </p>
              </div>
            </div>
          </div>

          <div className="space-y-3">
            {globalMacro.currencyStrength.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">
                Calculando fuerza relativa de divisas...
              </p>
            ) : (
              globalMacro.currencyStrength.map((cs) => {
                const widthPct = Math.min(100, Math.max(8, Math.round((Math.abs(cs.score) / 100) * 100)));
                return (
                  <div key={cs.currency} className="space-y-1 text-xs">
                    <div className="flex items-center justify-between font-mono tabular-nums">
                      <span className="font-bold text-slate-900 dark:text-white">{cs.currency}</span>
                      <span className="text-slate-500 dark:text-slate-400">
                        1D {cs.change1dPct >= 0 ? '+' : ''}
                        {cs.change1dPct}% · 5D {cs.change5dPct >= 0 ? '+' : ''}
                        {cs.change5dPct}% ·{' '}
                        <strong className={cs.score >= 0 ? 'text-emerald-500' : 'text-rose-500'}>
                          {cs.score >= 0 ? `+${cs.score}` : cs.score}
                        </strong>
                      </span>
                    </div>
                    <div className="w-full h-2 rounded bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full transition-all ${cs.score >= 0 ? 'bg-emerald-500' : 'bg-rose-500'}`}
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* 3. CFTC Commitment of Traders (COT) — Euro FX Futures 099741 */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] overflow-hidden">
        <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-sky-500" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Posicionamiento Institucional CFTC COT · {cotIntelligence.contractName}
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">{cotIntelligence.disclaimer}</p>
            </div>
          </div>
          <span
            className={`font-mono text-xs font-bold shrink-0 ${
              cotIntelligence.positioningBias === 'LARGO_NETO_EUR'
                ? 'text-emerald-500'
                : cotIntelligence.positioningBias === 'CORTO_NETO_EUR'
                ? 'text-rose-500'
                : 'text-slate-400'
            }`}
          >
            {cotIntelligence.positioningBias}
          </span>
        </div>

        {cotIntelligence.latest ? (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-5 divide-x divide-y sm:divide-y-0 divide-slate-200 dark:divide-slate-800 border-b border-slate-200 dark:border-slate-800 text-xs font-mono tabular-nums">
              <div className="p-3">
                <div className="font-sans text-[11px] text-slate-500">Último Reporte CFTC</div>
                <div className="font-bold text-slate-900 dark:text-white mt-0.5">{cotIntelligence.latest.reportDate}</div>
              </div>
              <div className="p-3">
                <div className="font-sans text-[11px] text-slate-500">Interés Abierto (OI)</div>
                <div className="font-bold text-slate-900 dark:text-white mt-0.5">
                  {cotIntelligence.latest.openInterest.toLocaleString('en-US')}
                </div>
              </div>
              <div className="p-3">
                <div className="font-sans text-[11px] text-slate-500">Fondos / No-Com. Neto</div>
                <div
                  className={`font-bold mt-0.5 ${
                    cotIntelligence.latest.nonCommNet >= 0 ? 'text-emerald-500' : 'text-rose-500'
                  }`}
                >
                  {cotIntelligence.latest.nonCommNet >= 0 ? '+' : ''}
                  {cotIntelligence.latest.nonCommNet.toLocaleString('en-US')}
                </div>
              </div>
              <div className="p-3">
                <div className="font-sans text-[11px] text-slate-500">Cambio Semanal Neto</div>
                <div
                  className={`font-bold mt-0.5 ${
                    cotIntelligence.latest.nonCommNetChange >= 0 ? 'text-emerald-500' : 'text-rose-500'
                  }`}
                >
                  {cotIntelligence.latest.nonCommNetChange >= 0 ? '+' : ''}
                  {cotIntelligence.latest.nonCommNetChange.toLocaleString('en-US')}
                </div>
              </div>
              <div className="p-3">
                <div className="font-sans text-[11px] text-slate-500">% OI No-Com. (L / S)</div>
                <div className="font-bold text-slate-900 dark:text-white mt-0.5">
                  {cotIntelligence.latest.pctOiNonCommLong}% / {cotIntelligence.latest.pctOiNonCommShort}%
                </div>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0B111A] text-slate-500 dark:text-slate-400">
                    <th className="text-left px-4 py-2 font-medium">Fecha Reporte</th>
                    <th className="text-right px-3 py-2 font-medium">Open Interest</th>
                    <th className="text-right px-3 py-2 font-medium">No-Com Long</th>
                    <th className="text-right px-3 py-2 font-medium">No-Com Short</th>
                    <th className="text-right px-3 py-2 font-medium">Neto Fondos</th>
                    <th className="text-right px-4 py-2 font-medium">Comercial Neto</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                  {cotIntelligence.history.slice(0, 8).map((row) => (
                    <tr key={row.reportDate}>
                      <td className="px-4 py-2 text-slate-900 dark:text-white">{row.reportDate}</td>
                      <td className="px-3 py-2 text-right text-slate-600 dark:text-slate-300">
                        {row.openInterest.toLocaleString('en-US')}
                      </td>
                      <td className="px-3 py-2 text-right text-emerald-500">{row.nonCommLong.toLocaleString('en-US')}</td>
                      <td className="px-3 py-2 text-right text-rose-500">{row.nonCommShort.toLocaleString('en-US')}</td>
                      <td className={`px-3 py-2 text-right font-semibold ${row.nonCommNet >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                        {row.nonCommNet >= 0 ? '+' : ''}
                        {row.nonCommNet.toLocaleString('en-US')}
                      </td>
                      <td className="px-4 py-2 text-right text-slate-500 dark:text-slate-400">
                        {row.commNet >= 0 ? '+' : ''}
                        {row.commNet.toLocaleString('en-US')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <div className="p-4 text-xs text-slate-500">
            Esperando sincronización con el endpoint público CFTC Socrata (`099741`). Pulse «Sincronizar Fuentes Institucionales».
          </div>
        )}
      </div>

      {/* 4. Internet Research RSS + Weekly Economic Calendar & Surprise Index */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Verified Central Bank Primary Research Feed */}
        <div className="lg:col-span-6 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Comunicados Oficiales (Fed, BCE y BoE — Fuente Primaria)
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Extracción directa de RSS oficiales verificados (sin rumores ni agregadores anónimos)
              </p>
            </div>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[420px] overflow-y-auto">
            {researchIntelligence.items.length === 0 ? (
              <div className="p-4 text-xs text-slate-500">Sin comunicados descargados aún.</div>
            ) : (
              researchIntelligence.items.map((item, idx) => (
                <div key={`${item.id}-${idx}`} className="p-3.5 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                    <span className="font-bold text-sky-500">
                      {item.institution} · {item.sourceName}
                    </span>
                    <span className="text-slate-400">{item.publishedUtc.slice(0, 16).replace('T', ' ')}Z</span>
                  </div>
                  <div className="font-medium text-slate-900 dark:text-white leading-snug">{item.title}</div>
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span
                      className={`font-mono font-semibold ${
                        item.stance === 'HAWKISH'
                          ? 'text-rose-500'
                          : item.stance === 'DOVISH'
                          ? 'text-emerald-500'
                          : 'text-slate-400'
                      }`}
                    >
                      Tono: {item.stance} · Relevancia {item.relevanceEurUsd}
                    </span>
                    {item.url !== '#' && (
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-sky-500 hover:text-sky-400 flex items-center gap-1 font-medium shrink-0"
                      >
                        Fuente oficial
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Economic Calendar & Economic Surprise Index */}
        <div className="lg:col-span-6 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0F1724] overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CalendarClock className="w-4 h-4 text-sky-500" />
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Calendario Semanal USD/EUR &amp; Economic Surprise Index
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Sorpresas reales publicadas (Actual vs Consenso) + ventanas bloqueantes para micro-entradas
                </p>
              </div>
            </div>
            <span className="font-mono text-xs font-bold text-sky-500">
              {researchIntelligence.surpriseSummary.netSurpriseBias}
            </span>
          </div>

          <div className="grid grid-cols-2 divide-x divide-slate-200 dark:divide-slate-800 border-b border-slate-200 dark:divide-slate-800 text-xs font-mono tabular-nums">
            <div className="p-3">
              <div className="font-sans text-[11px] text-slate-500">Sorpresas USD (Pos / Neg)</div>
              <div className="font-bold text-slate-900 dark:text-white mt-0.5">
                +{researchIntelligence.surpriseSummary.usdPositiveSurprises} / -
                {researchIntelligence.surpriseSummary.usdNegativeSurprises}
              </div>
            </div>
            <div className="p-3">
              <div className="font-sans text-[11px] text-slate-500">Sorpresas EUR (Pos / Neg)</div>
              <div className="font-bold text-slate-900 dark:text-white mt-0.5">
                +{researchIntelligence.surpriseSummary.eurPositiveSurprises} / -
                {researchIntelligence.surpriseSummary.eurNegativeSurprises}
              </div>
            </div>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[345px] overflow-y-auto text-xs">
            {calendar.slice(0, 18).map((ev) => (
              <div key={ev.id} className="px-4 py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 font-mono text-[11px]">
                    <span className="font-bold text-slate-900 dark:text-white">{ev.currency}</span>
                    <span
                      className={
                        ev.impact === 'ALTO' ? 'text-rose-500 font-bold' : ev.impact === 'MEDIO' ? 'text-amber-500' : 'text-slate-400'
                      }
                    >
                      {ev.impact}
                    </span>
                    <span className="text-slate-400">
                      {new Date(ev.time).toISOString().slice(5, 16).replace('T', ' ')}Z
                    </span>
                    {ev.blocksTrading && <span className="text-rose-500 font-bold">· BLOQUEA</span>}
                  </div>
                  <div className="font-medium text-slate-800 dark:text-slate-200 truncate">{ev.title}</div>
                </div>
                <div className="text-right font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                  {ev.actual && <div className="text-sky-500 font-semibold">Act: {ev.actual}</div>}
                  <div>
                    Est: {ev.forecast} · Ant: {ev.previous}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
