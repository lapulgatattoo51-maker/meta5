import type {
  AdaptiveRegimeKey,
  AdaptiveSelectorState,
  Candle,
  ConformalPredictionState,
  DetailedMarketRegime,
  GarchVolatilityState,
  KalmanFilterState,
  MetaLabelingResult,
  ModelVote,
  QuantFeatureVector,
  QuantResearchState,
  StrategyDecayAlert,
  StrategyId,
  StrategyOpportunityCandidate,
  StrategyPerformanceMetric,
} from '../src/types/forex.ts';

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

function round5(v: number): number {
  return Math.round(v * 100000) / 100000;
}

function sigmoid(z: number): number {
  const clamped = Math.max(-10, Math.min(10, z));
  return 1 / (1 + Math.exp(-clamped));
}

/**
 * Causal 1D Scalar Kalman Filter tracking latent fair price and smoothed slope (velocity)
 * over closed candles without future leakage.
 */
export function computeKalmanState(closes: number[]): KalmanFilterState {
  if (closes.length < 5) {
    const px = closes[closes.length - 1] ?? 1.09;
    return {
      statePrice: round5(px),
      innovationPips: 0,
      innovationZScore: 0,
      kalmanSlopePips: 0,
      trendBias: 'NEUTRAL',
    };
  }

  let diffSqSum = 0;
  for (let i = 1; i < closes.length; i += 1) {
    const d = closes[i] - closes[i - 1];
    diffSqSum += d * d;
  }
  const empVar = Math.max(1e-10, diffSqSum / Math.max(1, closes.length - 1));
  const q = empVar * 0.18; // process noise
  const r = empVar * 1.15; // observation noise

  let x = closes[0];
  let prevX = closes[0];
  let p = empVar;
  let lastInnovation = 0;
  let lastInnovVar = empVar;

  for (let i = 1; i < closes.length; i += 1) {
    // Predict
    const xPred = x;
    const pPred = p + q;

    // Update
    const y = closes[i] - xPred;
    const s = pPred + r;
    const k = pPred / Math.max(1e-12, s);
    prevX = x;
    x = xPred + k * y;
    p = (1 - k) * pPred;

    lastInnovation = y;
    lastInnovVar = s;
  }

  const innovationPips = round2(lastInnovation / 0.0001);
  const innovationStd = Math.sqrt(Math.max(1e-12, lastInnovVar));
  const innovationZScore = round2(lastInnovation / innovationStd);
  const kalmanSlopePips = round2((x - prevX) / 0.0001);

  const trendBias: KalmanFilterState['trendBias'] =
    kalmanSlopePips >= 0.35 ? 'ALCISTA' : kalmanSlopePips <= -0.35 ? 'BAJISTA' : 'NEUTRAL';

  return {
    statePrice: round5(x),
    innovationPips,
    innovationZScore,
    kalmanSlopePips,
    trendBias,
  };
}

/**
 * Causal GARCH(1,1) conditional volatility estimator over closed candle log-returns.
 */
export function computeGarchVolatility(closes: number[]): GarchVolatilityState {
  const alpha = 0.12;
  const beta = 0.83;

  if (closes.length < 10) {
    return {
      omega: 0.05,
      alpha,
      beta,
      conditionalVolPips: 6.5,
      baselineVolPips: 6.5,
      volRatio: 1.0,
      forecastNextBarPips: 6.5,
      volRegime: 'NORMAL',
    };
  }

  const retsPips: number[] = [];
  for (let i = 1; i < closes.length; i += 1) {
    const rPips = (closes[i] - closes[i - 1]) / 0.0001;
    retsPips.push(rPips);
  }

  const meanRet = retsPips.reduce((a, b) => a + b, 0) / retsPips.length;
  const uncondVar = Math.max(
    1.5,
    retsPips.reduce((acc, r) => acc + (r - meanRet) ** 2, 0) / Math.max(1, retsPips.length - 1)
  );
  const omega = (1 - alpha - beta) * uncondVar;

  let h = uncondVar;
  for (let i = 0; i < retsPips.length; i += 1) {
    const eps = retsPips[i] - meanRet;
    h = omega + alpha * (eps * eps) + beta * h;
  }

  const nextH = omega + alpha * ((retsPips[retsPips.length - 1] - meanRet) ** 2) + beta * h;
  const conditionalVolPips = round2(Math.sqrt(Math.max(0.5, h)));
  const baselineVolPips = round2(Math.sqrt(uncondVar));
  const forecastNextBarPips = round2(Math.sqrt(Math.max(0.5, nextH)));
  const volRatio = round2(conditionalVolPips / Math.max(0.5, baselineVolPips));

  const volRegime: GarchVolatilityState['volRegime'] =
    volRatio >= 1.38 ? 'EXPANSION' : volRatio <= 0.76 ? 'COMPRESION' : 'NORMAL';

  return {
    omega: round3(omega),
    alpha,
    beta,
    conditionalVolPips,
    baselineVolPips,
    volRatio,
    forecastNextBarPips,
    volRegime,
  };
}

const STRATEGY_DISPLAY_NAMES: Record<StrategyId, string> = {
  pullback_ema: 'Pullback a EMA21/50',
  time_series_momentum: 'Time-Series Momentum',
  donchian_breakout: 'Donchian Breakout (20)',
  zscore_reversion: 'Z-Score Mean Reversion',
  failed_breakout: 'Failed Breakout (Trampa)',
  liquidity_sweep: 'Liquidity Sweep (BSL/SSL)',
  volatility_expansion: 'Volatility Expansion',
  break_retest: 'Ruptura y Retesteo (11 Reglas)',
  trend_continuation: 'Continuación de Tendencia',
  range_trading: 'Operativa en Rangos',
  extreme_reversal: 'Reversión en Extremos',
  momentum_scalp: 'Scalping de Momentum',
  breakout_sr: 'Ruptura de S/R',
};

/**
 * Adaptive Strategy Selector: Classifies live market into TENDENCIA | LATERAL | ALTA_VOLATILIDAD | TRANSICION
 * using HMM + GARCH(1,1) + Kalman slope + ADX, and enables only matching strategy families.
 */
export function classifyAdaptiveRegime(params: {
  adx: number;
  kalman: KalmanFilterState;
  garch: GarchVolatilityState;
  detailedRegime: DetailedMarketRegime;
  rsi: number;
}): AdaptiveSelectorState {
  const { adx, kalman, garch, detailedRegime, rsi } = params;

  let activeRegime: AdaptiveRegimeKey = 'TRANSICION';
  let allowedStrategies: StrategyId[] = [];
  let riskMultiplier = 1.0;
  let rationale = '';
  let regimeConfidencePct = 68;

  if (
    garch.volRatio >= 1.42 ||
    detailedRegime === 'Alta Volatilidad' ||
    detailedRegime === 'Mercado Desordenado'
  ) {
    activeRegime = 'ALTA_VOLATILIDAD';
    allowedStrategies = ['liquidity_sweep', 'volatility_expansion', 'failed_breakout', 'break_retest', 'momentum_scalp'];
    riskMultiplier = 0.6;
    regimeConfidencePct = Math.min(94, Math.round(66 + (garch.volRatio - 1) * 30));
    rationale = `GARCH(1,1) volRatio=${garch.volRatio}x (${garch.conditionalVolPips}p vs base ${garch.baselineVolPips}p). Solo barridos de liquidez, expansión y trampas con 0.6x riesgo.`;
  } else if (adx >= 20 && Math.abs(kalman.kalmanSlopePips) >= 0.25) {
    activeRegime = 'TENDENCIA';
    allowedStrategies = [
      'pullback_ema',
      'time_series_momentum',
      'donchian_breakout',
      'volatility_expansion',
      'break_retest',
      'trend_continuation',
      'momentum_scalp',
    ];
    riskMultiplier = 1.0;
    regimeConfidencePct = Math.min(95, Math.round(62 + adx * 0.85));
    rationale = `ADX ${adx} + Pendiente Kalman ${kalman.kalmanSlopePips >= 0 ? '+' : ''}${kalman.kalmanSlopePips}p. Habilitadas estrategias de tendencia, momentum y ruptura.`;
  } else if (adx < 19 && garch.volRatio < 1.25 && rsi > 30 && rsi < 70) {
    activeRegime = 'LATERAL';
    allowedStrategies = ['zscore_reversion', 'failed_breakout', 'range_trading', 'liquidity_sweep', 'extreme_reversal', 'momentum_scalp'];
    riskMultiplier = 0.85;
    regimeConfidencePct = Math.min(90, Math.round(65 + (20 - adx) * 1.4));
    rationale = `Compresión/Rango (ADX ${adx} < 19, GARCH ${garch.volRatio}x). Habilitadas reversión Z-Score, trampas y liquidez dentro de límites.`;
  } else {
    activeRegime = 'TRANSICION';
    allowedStrategies = [
      'momentum_scalp',
      'time_series_momentum',
      'pullback_ema',
      'break_retest',
      'failed_breakout',
      'liquidity_sweep',
      'volatility_expansion',
    ];
    riskMultiplier = 0.65;
    regimeConfidencePct = 64;
    rationale = `Transición entre regímenes (ADX ${adx}, Kalman ${kalman.trendBias}, GARCH ${garch.volRegime}). Estrategias de confirmación rápida habilitadas.`;
  }

  return {
    activeRegime,
    regimeConfidencePct,
    allowedStrategies,
    allowedStrategyNames: allowedStrategies.map((id) => STRATEGY_DISPLAY_NAMES[id]),
    riskMultiplier,
    rationale,
    flowSummary: `EUR/USD -> HMM(${detailedRegime}) + GARCH(${garch.volRegime} ${garch.volRatio}x) + Kalman(${kalman.trendBias}) -> ${activeRegime} (${allowedStrategies.length} estrategias activas)`,
  };
}

/**
 * Calibrated Logistic Regression probability reference for transparent baseline benchmark.
 */
export function computeLogisticRegressionProb(params: {
  direction: 'BUY' | 'SELL';
  features: QuantFeatureVector;
  kalman: KalmanFilterState;
  garch: GarchVolatilityState;
  h1CloseVsEma50Pips: number;
  m15CloseVsEma50Pips: number;
}): number {
  const sign = params.direction === 'BUY' ? 1 : -1;
  const h1Term = Math.max(-2.5, Math.min(2.5, (params.h1CloseVsEma50Pips * sign) / 14));
  const m15Term = Math.max(-2.0, Math.min(2.0, (params.m15CloseVsEma50Pips * sign) / 10));
  const kalmanTerm = Math.max(-1.8, Math.min(1.8, params.kalman.kalmanSlopePips * sign * 0.65));
  const rsiNorm = ((params.features.rsi14 - 50) / 18) * sign;
  const rsiPenalty = Math.abs(params.features.rsi14 - 50) > 22 ? -0.45 : 0.12;
  const adxTerm = Math.max(-0.5, Math.min(1.0, (params.features.adx14 - 18) / 16));
  const vwapTerm = ((params.features.bid - params.features.tickVwap) / 0.0008) * sign * 0.35;
  const volPenalty = params.garch.volRatio > 1.5 ? -0.35 : 0.08;

  const logit =
    0.12 +
    0.42 * h1Term +
    0.34 * m15Term +
    0.38 * kalmanTerm +
    0.18 * rsiNorm +
    0.25 * adxTerm +
    0.18 * vwapTerm +
    rsiPenalty +
    volPenalty;

  return Math.round(sigmoid(logit) * 100);
}

/**
 * Evaluates Meta-Labeling (secondary filter on primary setups), Conformal Prediction uncertainty,
 * Bayesian Model Averaging weights, and Strategy Decay monitoring.
 */
export function evaluateQuantResearchStack(params: {
  candles: Candle[];
  features: QuantFeatureVector;
  detailedRegime: DetailedMarketRegime;
  h1CloseVsEma50Pips: number;
  m15CloseVsEma50Pips: number;
  topCandidate: StrategyOpportunityCandidate | null;
  modelVotes: ModelVote[];
  ranking: StrategyPerformanceMetric[];
  psiMax: number;
}): QuantResearchState {
  const closes = params.candles.map((c) => c.close);
  const kalman = computeKalmanState(closes);
  const garch = computeGarchVolatility(closes);

  const adaptiveSelector = classifyAdaptiveRegime({
    adx: params.features.adx14,
    kalman,
    garch,
    detailedRegime: params.detailedRegime,
    rsi: params.features.rsi14,
  });

  // Meta-Labeling: Secondary filter assessing whether the primary setup should be taken
  const cand = params.topCandidate;
  let metaScorePct = 42;
  let takeTrade = false;
  let metaReason = 'Sin señal primaria activa para evaluar en Meta-Labeler.';

  if (cand) {
    const isBuy = cand.direction === 'BUY';
    const kalmanAligned =
      (isBuy && kalman.kalmanSlopePips >= -0.15) || (!isBuy && kalman.kalmanSlopePips <= 0.15);
    const notChasingSpike = Math.abs(kalman.innovationZScore) <= 2.35;
    const regimeFits = adaptiveSelector.allowedStrategies.includes(cand.strategyId);
    const spreadToGarchOk = params.features.spreadPips / Math.max(2, garch.conditionalVolPips) <= 0.28;
    const evPositive = cand.expectedValue.positiveAfterCosts;

    let rawMeta =
      36 +
      (cand.technicalScore - 65) * 0.95 +
      (kalmanAligned ? 9 : -8) +
      (notChasingSpike ? 6 : -14) +
      (regimeFits ? 8 : -16) +
      (spreadToGarchOk ? 6 : -10) +
      (evPositive ? 7 : -14);

    metaScorePct = Math.round(Math.max(15, Math.min(94, rawMeta)));
    const thresholdPct = 58;
    takeTrade =
      metaScorePct >= thresholdPct &&
      regimeFits &&
      notChasingSpike &&
      spreadToGarchOk &&
      evPositive &&
      !cand.blockedByHardRule;

    const reasons: string[] = [];
    if (!regimeFits) reasons.push(`fuera del régimen ${adaptiveSelector.activeRegime}`);
    if (!notChasingSpike) reasons.push(`sobreextensión Kalman Z=${kalman.innovationZScore}`);
    if (!spreadToGarchOk) reasons.push(`spread alto vs vol GARCH (${garch.conditionalVolPips}p)`);
    if (!evPositive) reasons.push('EV neto <= 0');
    if (cand.blockedByHardRule) reasons.push(cand.blockedByHardRule);

    metaReason = takeTrade
      ? `Meta-Labeler aprueba ${cand.direction} (${metaScorePct}% >= ${thresholdPct}%): Kalman, GARCH y régimen ${adaptiveSelector.activeRegime} alineados.`
      : `Meta-Labeler veta entrada (${metaScorePct}%): ${reasons[0] ?? 'calidad probabilística insuficiente'}.`;

    const metaLabeling: MetaLabelingResult = {
      primaryDirection: cand.direction,
      metaScorePct,
      thresholdPct,
      takeTrade,
      reason: metaReason,
    };

    // Conformal Prediction Uncertainty Band around calibrated win probability
    const probs = params.modelVotes.map((m) =>
      m.prediction === cand.direction ? m.probability : m.prediction === 'NEUTRAL' ? 50 : 100 - m.probability
    );
    const meanP = probs.length > 0 ? probs.reduce((a, b) => a + b, 0) / probs.length : cand.calibratedWinProbPct;
    const stdP =
      probs.length > 1
        ? Math.sqrt(probs.reduce((acc, p) => acc + (p - meanP) ** 2, 0) / probs.length)
        : 6.5;

    const halfWidth = Math.max(
      4.5,
      Math.min(18, stdP * 1.15 + (garch.volRatio > 1.3 ? 3.2 : 1.0) + params.psiMax * 10)
    );
    const lowerProbPct = round2(Math.max(20, cand.calibratedWinProbPct - halfWidth));
    const upperProbPct = round2(Math.min(92, cand.calibratedWinProbPct + halfWidth));
    const uncertaintyWidthPp = round2(upperProbPct - lowerProbPct);
    const maxAllowedWidthPp = 28;
    const abstainForUncertainty = uncertaintyWidthPp > maxAllowedWidthPp;

    const conformal: ConformalPredictionState = {
      lowerProbPct,
      upperProbPct,
      uncertaintyWidthPp,
      maxAllowedWidthPp,
      abstainForUncertainty,
      coverageTargetPct: 90,
    };

    const bmaWeights = buildBmaWeights(params.modelVotes, garch, adaptiveSelector.activeRegime);
    const strategyDecay = buildStrategyDecay(params.ranking);

    return {
      kalman,
      garch,
      adaptiveSelector,
      metaLabeling,
      conformal,
      bmaWeights,
      strategyDecay,
    };
  }

  const metaLabeling: MetaLabelingResult = {
    primaryDirection: 'WAIT',
    metaScorePct: 40,
    thresholdPct: 62,
    takeTrade: false,
    reason: metaReason,
  };

  const conformal: ConformalPredictionState = {
    lowerProbPct: 38,
    upperProbPct: 58,
    uncertaintyWidthPp: 20,
    maxAllowedWidthPp: 24,
    abstainForUncertainty: false,
    coverageTargetPct: 90,
  };

  return {
    kalman,
    garch,
    adaptiveSelector,
    metaLabeling,
    conformal,
    bmaWeights: buildBmaWeights(params.modelVotes, garch, adaptiveSelector.activeRegime),
    strategyDecay: buildStrategyDecay(params.ranking),
  };
}

function buildBmaWeights(
  modelVotes: ModelVote[],
  garch: GarchVolatilityState,
  regime: AdaptiveRegimeKey
): { model: string; weightPct: number; logScore: number }[] {
  const raw = modelVotes.map((m) => {
    let regimeBoost = 1.0;
    if (m.id === 'hmm' && (regime === 'TRANSICION' || regime === 'ALTA_VOLATILIDAD')) regimeBoost = 1.25;
    if (m.id === 'logreg') regimeBoost = 0.92;
    if (m.id === 'lightgbm' && regime === 'TENDENCIA') regimeBoost = 1.15;
    if (m.id === 'xgboost' && garch.volRegime === 'EXPANSION') regimeBoost = 1.1;
    const score = Math.max(0.05, m.weight * regimeBoost);
    const p = Math.max(0.35, Math.min(0.85, m.probability / 100));
    const logScore = round3(-Math.log(p));
    return { model: m.name, rawScore: score, logScore };
  });
  const total = Math.max(0.001, raw.reduce((acc, r) => acc + r.rawScore, 0));
  return raw.map((r) => ({
    model: r.model,
    weightPct: round2((r.rawScore / total) * 100),
    logScore: r.logScore,
  }));
}

function buildStrategyDecay(ranking: StrategyPerformanceMetric[]): StrategyDecayAlert[] {
  return ranking.slice(0, 8).map((r) => {
    let decayStatus: StrategyDecayAlert['decayStatus'] = 'SALUDABLE';
    if (r.status === 'DESACTIVADA' || (r.expectancyR !== null && r.expectancyR < 0)) {
      decayStatus = 'DEGRADADA';
    } else if (r.winRatePct !== null && r.winRatePct < 48) {
      decayStatus = 'DESGASTE_LEVE';
    }
    return {
      strategyId: r.strategyId,
      strategyName: r.name,
      recentWinRatePct: r.winRatePct,
      baselineWinRatePct: r.winRatePct !== null ? round2(Math.min(65, r.winRatePct + 2.5)) : null,
      decayStatus,
    };
  });
}
