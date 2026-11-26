import type { SignalValidationCheck, Timeframe } from '../src/types/forex.ts';

export interface SignalValidationInput {
  timeframe: Timeframe;
  candleClosedVerified: boolean;
  candlesReady: boolean;
  h1Close: number;
  h1Ema50: number;
  h1CloseVsEma50Pips: number;
  m15Close: number;
  m15Ema21: number;
  m15Ema50: number;
  m15Ema200: number;
  m15CloseVsEma50Pips: number;
  ema50SlopePips: number;
  lowerHighConfirmed: boolean;
  lowerLowConfirmed: boolean;
  higherHighConfirmed: boolean;
  higherLowConfirmed: boolean;
  supportBreakConfirmed: boolean;
  bearishRetestConfirmed: boolean;
  resistanceBreakConfirmed: boolean;
  bullishRetestConfirmed: boolean;
  nearestBrokenSupport: number | null;
  nearestBrokenResistance: number | null;
  rsiMain: number;
  rsiH1: number;
  bid: number;
  ask: number;
  spreadPips: number;
  maxSpreadPips: number;
  blockingNewsTitle: string | null;
  quoteAgeSec: number;
  maxQuoteDelaySec: number;
  guardianBlocked: boolean;
  guardianScore: number;
  signalsSuspendedForReview: boolean;
}

export interface ValidationFunctionResult {
  decision: 'BUY' | 'SELL' | 'WAIT';
  valid: boolean;
  failedConditions: string[];
  checks: SignalValidationCheck[];
}

/**
 * Validación estricta para operaciones SELL.
 * Bloquea cualquier venta si H1 o el timeframe principal son alcistas, si la EMA50
 * no tiene pendiente bajista, si falta estructura LH+LL, ruptura de soporte y retesteo,
 * o si el mercado está en sobrecompra dentro de una tendencia alcista.
 */
export function validate_sell(ctx: SignalValidationInput): ValidationFunctionResult {
  const isBullishRegimeH1M15 = ctx.h1Close > ctx.h1Ema50 && ctx.m15Close > ctx.m15Ema50;

  const checks: SignalValidationCheck[] = [
    {
      key: 'h1_aligned',
      label: '1. Tendencia H1 (cierre vs EMA50)',
      passed: ctx.candleClosedVerified && ctx.h1Close < ctx.h1Ema50,
      expected: 'H1 cierre < EMA50',
      actual: `${ctx.h1Close.toFixed(5)} vs ${ctx.h1Ema50.toFixed(5)} (${ctx.h1CloseVsEma50Pips >= 0 ? '+' : ''}${ctx.h1CloseVsEma50Pips}p)`,
    },
    {
      key: 'm15_aligned',
      label: `2. Tendencia ${ctx.timeframe} (vela cerrada vs EMA50)`,
      passed: ctx.candleClosedVerified && ctx.m15Close < ctx.m15Ema50,
      expected: `${ctx.timeframe} cierre < EMA50`,
      actual: `${ctx.m15Close.toFixed(5)} vs ${ctx.m15Ema50.toFixed(5)} (${ctx.m15CloseVsEma50Pips >= 0 ? '+' : ''}${ctx.m15CloseVsEma50Pips}p)`,
    },
    {
      key: 'ema50_slope',
      label: `3. Pendiente EMA50 (${ctx.timeframe})`,
      passed: ctx.ema50SlopePips < 0,
      expected: 'Pendiente < 0',
      actual: `${ctx.ema50SlopePips >= 0 ? '+' : ''}${ctx.ema50SlopePips} pips`,
    },
    {
      key: 'ema21_ema200_context',
      label: '4. Contexto EMA21 / EMA200',
      passed: ctx.m15Close < ctx.m15Ema21 && ctx.m15Ema21 <= ctx.m15Ema50 + 0.00015,
      expected: 'Cierre < EMA21 ≤ EMA50',
      actual: `EMA21 ${ctx.m15Ema21.toFixed(5)} · EMA200 ${ctx.m15Ema200.toFixed(5)}`,
    },
    {
      key: 'structure_pivots',
      label: '5. Estructura LH + LL',
      passed: ctx.lowerHighConfirmed && ctx.lowerLowConfirmed,
      expected: 'Lower High + Lower Low',
      actual: `LH=${ctx.lowerHighConfirmed ? 'OK' : 'NO'} · LL=${ctx.lowerLowConfirmed ? 'OK' : 'NO'}`,
    },
    {
      key: 'breakout_confirmed',
      label: '6. Ruptura de soporte (vela cerrada)',
      passed: ctx.supportBreakConfirmed,
      expected: 'Ruptura confirmada en cierre',
      actual: ctx.supportBreakConfirmed
        ? `Ruptura < ${ctx.nearestBrokenSupport?.toFixed(5) ?? 'Soporte'}`
        : 'Sin ruptura bajista confirmada',
    },
    {
      key: 'retest_confirmed',
      label: '7. Retesteo y rechazo bajista',
      passed: ctx.bearishRetestConfirmed,
      expected: 'Retesteo válido tras ruptura',
      actual: ctx.bearishRetestConfirmed ? 'Rechazo bajista validado' : 'Sin retesteo bajista',
    },
    {
      key: 'rsi_anti_overbought',
      label: '8. RSI(14) y Regla Anti-Sobrecompra',
      passed: ctx.rsiMain >= 32 && ctx.rsiMain <= 58 && !(isBullishRegimeH1M15 && ctx.rsiMain >= 68),
      expected: 'RSI 32–58 (nunca SELL por sobrecompra si H1/M15 alcista)',
      actual:
        isBullishRegimeH1M15 && ctx.rsiMain >= 68
          ? `RSI ${ctx.rsiMain} en tendencia alcista -> Prohibido SELL`
          : `RSI ${ctx.timeframe}=${ctx.rsiMain} · H1=${ctx.rsiH1}`,
    },
    {
      key: 'spread_ok',
      label: '9. Spread ejecutable en tiempo real',
      passed: ctx.spreadPips <= ctx.maxSpreadPips,
      expected: `≤ ${ctx.maxSpreadPips} pips`,
      actual: `${ctx.spreadPips} pips (Bid ${ctx.bid.toFixed(5)} / Ask ${ctx.ask.toFixed(5)})`,
    },
    {
      key: 'news_ok',
      label: '10. Filtro de noticias USD/EUR',
      passed: !ctx.blockingNewsTitle,
      expected: 'Sin eventos de alto impacto cercanos',
      actual: ctx.blockingNewsTitle ? `Bloqueado: ${ctx.blockingNewsTitle}` : 'Ventana macro despejada',
    },
    {
      key: 'risk_and_fresh_data',
      label: '11. Datos frescos + AI Risk Guardian',
      passed:
        ctx.candlesReady &&
        ctx.quoteAgeSec <= ctx.maxQuoteDelaySec &&
        !ctx.guardianBlocked &&
        !ctx.signalsSuspendedForReview,
      expected: `Feed ≤ ${ctx.maxQuoteDelaySec}s · Sin suspensión post-pérdida`,
      actual: ctx.signalsSuspendedForReview
        ? 'Suspendido tras 3 pérdidas (requiere validar)'
        : `Delay ${ctx.quoteAgeSec}s · Score ${ctx.guardianScore}/100`,
    },
  ];

  const failed = checks.filter((c) => !c.passed);
  const valid = failed.length === 0;
  return {
    decision: valid ? 'SELL' : 'WAIT',
    valid,
    failedConditions: failed.map((c) => `${c.label}: ${c.actual}`),
    checks,
  };
}

/**
 * Validación estricta simétrica para operaciones BUY.
 */
export function validate_buy(ctx: SignalValidationInput): ValidationFunctionResult {
  const isBearishRegimeH1M15 = ctx.h1Close < ctx.h1Ema50 && ctx.m15Close < ctx.m15Ema50;

  const checks: SignalValidationCheck[] = [
    {
      key: 'h1_aligned',
      label: '1. Tendencia H1 (cierre vs EMA50)',
      passed: ctx.candleClosedVerified && ctx.h1Close > ctx.h1Ema50,
      expected: 'H1 cierre > EMA50',
      actual: `${ctx.h1Close.toFixed(5)} vs ${ctx.h1Ema50.toFixed(5)} (${ctx.h1CloseVsEma50Pips >= 0 ? '+' : ''}${ctx.h1CloseVsEma50Pips}p)`,
    },
    {
      key: 'm15_aligned',
      label: `2. Tendencia ${ctx.timeframe} (vela cerrada vs EMA50)`,
      passed: ctx.candleClosedVerified && ctx.m15Close > ctx.m15Ema50,
      expected: `${ctx.timeframe} cierre > EMA50`,
      actual: `${ctx.m15Close.toFixed(5)} vs ${ctx.m15Ema50.toFixed(5)} (${ctx.m15CloseVsEma50Pips >= 0 ? '+' : ''}${ctx.m15CloseVsEma50Pips}p)`,
    },
    {
      key: 'ema50_slope',
      label: `3. Pendiente EMA50 (${ctx.timeframe})`,
      passed: ctx.ema50SlopePips > 0,
      expected: 'Pendiente > 0',
      actual: `${ctx.ema50SlopePips >= 0 ? '+' : ''}${ctx.ema50SlopePips} pips`,
    },
    {
      key: 'ema21_ema200_context',
      label: '4. Contexto EMA21 / EMA200',
      passed: ctx.m15Close > ctx.m15Ema21 && ctx.m15Ema21 >= ctx.m15Ema50 - 0.00015,
      expected: 'Cierre > EMA21 ≥ EMA50',
      actual: `EMA21 ${ctx.m15Ema21.toFixed(5)} · EMA200 ${ctx.m15Ema200.toFixed(5)}`,
    },
    {
      key: 'structure_pivots',
      label: '5. Estructura HH + HL',
      passed: ctx.higherHighConfirmed && ctx.higherLowConfirmed,
      expected: 'Higher High + Higher Low',
      actual: `HH=${ctx.higherHighConfirmed ? 'OK' : 'NO'} · HL=${ctx.higherLowConfirmed ? 'OK' : 'NO'}`,
    },
    {
      key: 'breakout_confirmed',
      label: '6. Ruptura de resistencia (vela cerrada)',
      passed: ctx.resistanceBreakConfirmed,
      expected: 'Ruptura confirmada en cierre',
      actual: ctx.resistanceBreakConfirmed
        ? `Ruptura > ${ctx.nearestBrokenResistance?.toFixed(5) ?? 'Resistencia'}`
        : 'Sin ruptura alcista confirmada',
    },
    {
      key: 'retest_confirmed',
      label: '7. Retesteo y rechazo alcista',
      passed: ctx.bullishRetestConfirmed,
      expected: 'Retesteo válido tras ruptura',
      actual: ctx.bullishRetestConfirmed ? 'Rechazo alcista validado' : 'Sin retesteo alcista',
    },
    {
      key: 'rsi_anti_overbought',
      label: '8. RSI(14) y Regla Anti-Sobreventa',
      passed: ctx.rsiMain >= 45 && ctx.rsiMain <= 68 && !(isBearishRegimeH1M15 && ctx.rsiMain <= 32),
      expected: 'RSI 45–68 (sin agotamiento)',
      actual: `RSI ${ctx.timeframe}=${ctx.rsiMain} · H1=${ctx.rsiH1}`,
    },
    {
      key: 'spread_ok',
      label: '9. Spread ejecutable en tiempo real',
      passed: ctx.spreadPips <= ctx.maxSpreadPips,
      expected: `≤ ${ctx.maxSpreadPips} pips`,
      actual: `${ctx.spreadPips} pips (Bid ${ctx.bid.toFixed(5)} / Ask ${ctx.ask.toFixed(5)})`,
    },
    {
      key: 'news_ok',
      label: '10. Filtro de noticias USD/EUR',
      passed: !ctx.blockingNewsTitle,
      expected: 'Sin eventos de alto impacto cercanos',
      actual: ctx.blockingNewsTitle ? `Bloqueado: ${ctx.blockingNewsTitle}` : 'Ventana macro despejada',
    },
    {
      key: 'risk_and_fresh_data',
      label: '11. Datos frescos + AI Risk Guardian',
      passed:
        ctx.candlesReady &&
        ctx.quoteAgeSec <= ctx.maxQuoteDelaySec &&
        !ctx.guardianBlocked &&
        !ctx.signalsSuspendedForReview,
      expected: `Feed ≤ ${ctx.maxQuoteDelaySec}s · Sin suspensión post-pérdida`,
      actual: ctx.signalsSuspendedForReview
        ? 'Suspendido tras 3 pérdidas (requiere validar)'
        : `Delay ${ctx.quoteAgeSec}s · Score ${ctx.guardianScore}/100`,
    },
  ];

  const failed = checks.filter((c) => !c.passed);
  const valid = failed.length === 0;
  return {
    decision: valid ? 'BUY' : 'WAIT',
    valid,
    failedConditions: failed.map((c) => `${c.label}: ${c.actual}`),
    checks,
  };
}
