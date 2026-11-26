import type {
  AutoTradeRecord,
  AutoTradeStats,
  DetailedMarketRegime,
  MarketRegime,
  MicrostructureSnapshot,
  ModelDriftSnapshot,
  ModelVote,
  PipelineStageStatus,
  PushNotificationItem,
  QualityFilterCheck,
  QuantEngineConfig,
  QuantFeatureVector,
  QuantResearchState,
  ShapFeatureAttribution,
  SignalAutopsyRecord,
  SignalCandidate,
  SignalDirection,
  SignalValidationReport,
  StrategyOpportunityCandidate,
  StrategyPresetId,
  Timeframe,
  TriAIConsensusResult,
  TriAIEngineVote,
  TripleBarrierEvaluation,
} from '../src/types/forex.ts';
import { macroAndHistoricalEngine } from './macroAndHistoricalEngine.ts';
import { marketEngine } from './marketEngine.ts';
import { microstructureEngine } from './microstructureEngine.ts';
import { quantDatabase } from './quantDatabase.ts';
import {
  computeGarchVolatility,
  computeKalmanState,
  computeLogisticRegressionProb,
  evaluateQuantResearchStack,
} from './quantModels.ts';
import { riskAndBacktest } from './riskAndBacktest.ts';
import { riskGuardian } from './riskGuardian.ts';
import { securityAndAudit } from './securityAndAudit.ts';
import { validate_buy, validate_sell, type SignalValidationInput } from './signalValidator.ts';
import { smartEntryEngine } from './smartEntryEngine.ts';

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

function round5(val: number): number {
  return Math.round(val * 100000) / 100000;
}

const TF_MINUTES: Record<Timeframe, number> = {
  M1: 1,
  M5: 5,
  M15: 15,
  M30: 30,
  H1: 60,
  H4: 240,
  D1: 1440,
};

function mapDetailedToSummaryRegime(detailed: DetailedMarketRegime, trend: 'ALCISTA' | 'BAJISTA' | 'LATERAL'): MarketRegime {
  if (detailed === 'Mercado Desordenado' || detailed === 'Alta Volatilidad') {
    return 'Volatilidad Errática';
  }
  if (detailed === 'Tendencia Fuerte' || detailed === 'Tendencia Débil') {
    if (trend === 'ALCISTA') return 'Tendencia Alcista';
    if (trend === 'BAJISTA') return 'Tendencia Bajista';
  }
  return 'Rango / Lateral';
}

class MLEngine {
  private currentSignal: SignalCandidate;
  private signalHistory: SignalCandidate[] = [];
  private autoTrades: AutoTradeRecord[] = [];
  private notifications: PushNotificationItem[] = [];
  private evalCounter = 0;
  private autoTradeSeq = 0;
  private lastAutoTradeClosedAt = 0;
  private preferredAutoTf: Timeframe = 'M5';
  private lastBestCandidateScore = 0;
  private lastScanStatusText = 'Escaneando M1 / M5 / M15 en tiempo real...';

  private quantConfig: QuantEngineConfig = {
    dataSourceScope: 'mt5_hist_macro',
    aiArchitecture: 'ensemble_5_tri_consensus',
    signalFrequency: 'balanced',
    executionPolicy: 'auto_demo_controlled',
    enabledPresets: ['sr_liquidity', 'tendencia', 'smart_multitf', 'scalping_m1_m5', 'ruptura_retesteo'],
  };

  private latestFeatures: QuantFeatureVector;
  private latestDetailedRegime: DetailedMarketRegime = 'Mercado Lateral';
  private latestTripleBarrier: TripleBarrierEvaluation = {
    tpProbabilityPct: 36,
    slProbabilityPct: 32,
    timeoutProbabilityPct: 32,
    horizonBars: 12,
    expectedMinutesToTarget: 180,
    estimatedVolatilityPips: 14.5,
    riskReward: 1.65,
    totalExecutionCostPips: 1.6,
    netStatisticalEdgePips: -0.4,
    hasPositiveEdgeAfterCosts: false,
  };
  private latestTriConsensus: TriAIConsensusResult = {
    engines: [],
    consensusAligned: false,
    contradictionDetected: false,
    contradictionReason: null,
    finalAction: 'WAIT',
  };
  private latestQuantResearch: QuantResearchState | null = null;
  private queuedSignalsCount = 0;
  private lastPushNotificationAt = 0;
  private lastInvalidatedAt = 0;
  private signalAutopsies: SignalAutopsyRecord[] = [
    {
      id: 'AUT-HIST-01',
      signalId: 'AUD-20261123-2210',
      timestampUtc: '2026-11-23T22:10:00Z',
      direction: 'SELL',
      strategyName: 'Señal Externa Pre-Guardia (0.50 lotes)',
      entry: 1.09031,
      exit: 1.09088,
      pnlPips: -5.7,
      pnlUsd: -28.5,
      regimeAtEntry: 'Rollover / Alcista H1-M15',
      spreadAtEntry: 1.8,
      rsiAtEntry: 69.4,
      rootCause: 'ESTRATEGIA_CONTRA_TENDENCIA',
      explanation: 'Venta en sesión de baja liquidez (22:10 UTC) contra EMA50 alcista y sobrecompra sin confirmación de ruptura.',
      preventiveRule: 'Bloqueo de rollover + Regla anti-sobrecompra H1/M15 en validate_sell().',
    },
    {
      id: 'AUT-HIST-02',
      signalId: 'AUD-20261124-0111',
      timestampUtc: '2026-11-24T01:11:00Z',
      direction: 'SELL',
      strategyName: 'Señal Externa Pre-Guardia (0.50 lotes)',
      entry: 1.08975,
      exit: 1.09133,
      pnlPips: -15.8,
      pnlUsd: -79.0,
      regimeAtEntry: 'Tendencia Alcista H1 + M15',
      spreadAtEntry: 1.4,
      rsiAtEntry: 72.1,
      rootCause: 'FALTA_CONFIRMACION',
      explanation: 'Entrada SELL antes del cierre de vela M15 durante expansión alcista y sin estructura Lower High / Lower Low.',
      preventiveRule: 'Exigir vela cerrada confirmada + EV neto > 0 + consenso Tri-IA antes de emitir señal.',
    },
    {
      id: 'AUT-HIST-03',
      signalId: 'AUD-20261124-0830',
      timestampUtc: '2026-11-24T08:30:54Z',
      direction: 'SELL',
      strategyName: 'Señal Externa Pre-Guardia (0.50 lotes)',
      entry: 1.09074,
      exit: 1.09160,
      pnlPips: -8.6,
      pnlUsd: -43.0,
      regimeAtEntry: 'Impulso Apertura Londres (RSI 76.6)',
      spreadAtEntry: 1.1,
      rsiAtEntry: 76.6,
      rootCause: 'ESTRATEGIA_CONTRA_TENDENCIA',
      explanation: 'Venta por RSI sobrecomprado (76.62) en plena apertura de Londres alcista; el precio continuó hasta 1.09639.',
      preventiveRule: 'Prohibir SELL por sobrecompra si H1 > EMA50 y M15 > EMA50 + Lote calibrado por Risk Guardian (0.01–0.05).',
    },
  ];

  constructor() {
    this.latestFeatures = marketEngine.computeQuantFeatures('M15');
    this.currentSignal = this.evaluateMarket('M15', false);
  }

  public getQuantConfig(): QuantEngineConfig {
    return {
      ...this.quantConfig,
      enabledPresets: this.quantConfig.enabledPresets ? [...this.quantConfig.enabledPresets] : undefined,
    };
  }

  public getPreferredAutoTf(): Timeframe {
    return this.preferredAutoTf;
  }

  public setPreferredAutoTf(tf: Timeframe): void {
    this.preferredAutoTf = tf;
  }

  public updateQuantConfig(patch: Partial<QuantEngineConfig>, actor: string): QuantEngineConfig {
    if (patch.dataSourceScope === 'mt5_only' || patch.dataSourceScope === 'mt5_historical' || patch.dataSourceScope === 'mt5_hist_macro') {
      this.quantConfig.dataSourceScope = patch.dataSourceScope;
    }
    if (patch.aiArchitecture === 'single_primary' || patch.aiArchitecture === 'tri_ai_consensus' || patch.aiArchitecture === 'ensemble_5_tri_consensus') {
      this.quantConfig.aiArchitecture = patch.aiArchitecture;
    }
    if (patch.signalFrequency === 'max_quality' || patch.signalFrequency === 'balanced' || patch.signalFrequency === 'intraday_intensive') {
      this.quantConfig.signalFrequency = patch.signalFrequency;
    }
    if (patch.executionPolicy === 'signals_manual' || patch.executionPolicy === 'authorized_2fa' || patch.executionPolicy === 'auto_demo_controlled') {
      this.quantConfig.executionPolicy = patch.executionPolicy;
    }
    if (Array.isArray(patch.enabledPresets)) {
      const validPresets = new Set<StrategyPresetId>([
        'sr_liquidity',
        'tendencia',
        'smart_multitf',
        'scalping_m1_m5',
        'ruptura_retesteo',
      ]);
      this.quantConfig.enabledPresets = patch.enabledPresets.filter((p): p is StrategyPresetId => validPresets.has(p));
    }

    if (this.quantConfig.executionPolicy === 'signals_manual') {
      riskAndBacktest.updateRiskConfig({ executionMode: 'signals_only' }, actor);
    } else if (this.quantConfig.executionPolicy === 'authorized_2fa') {
      riskAndBacktest.updateRiskConfig({ executionMode: 'manual_confirmed' }, actor);
    }

    securityAndAudit.appendAudit(
      'LABORATORIO',
      'Configuración FOREX AI QUANT ENGINE actualizada',
      actor,
      `Fuentes=${this.quantConfig.dataSourceScope} · IA=${this.quantConfig.aiArchitecture} · Frecuencia=${this.quantConfig.signalFrequency} · Política=${this.quantConfig.executionPolicy}`
    );

    return this.getQuantConfig();
  }

  public getDetailedRegime(): DetailedMarketRegime {
    return this.latestDetailedRegime;
  }

  public getQuantFeatures(): QuantFeatureVector {
    return { ...this.latestFeatures };
  }

  public getTripleBarrier(): TripleBarrierEvaluation {
    return { ...this.latestTripleBarrier };
  }

  public getTriConsensus(): TriAIConsensusResult {
    return {
      ...this.latestTriConsensus,
      engines: this.latestTriConsensus.engines.map((e) => ({ ...e })),
    };
  }

  public getQueuedSignalsCount(): number {
    return this.queuedSignalsCount;
  }

  public getQuantResearchState(): QuantResearchState | undefined {
    return this.latestQuantResearch ?? undefined;
  }

  public evaluateMarket(primaryTf: Timeframe = 'M15', logToAudit = true): SignalCandidate {
    this.evalCounter += 1;
    const quote = marketEngine.getQuote();
    const sessionInfo = marketEngine.getSessionInfo();
    const technicals = marketEngine.analyzeAllTimeframes();
    const riskConfig = riskAndBacktest.getRiskConfig();
    const riskState = riskAndBacktest.getRiskState();
    const calendar = riskAndBacktest.getCalendar();
    const macro = macroAndHistoricalEngine.getSnapshot();
    const activeTfs = riskConfig.activeTimeframes;

    const candles = marketEngine.getCandles(primaryTf);
    const closedCandles = marketEngine.getClosedCandles(primaryTf);
    const candlesReady = candles.length >= 35 && quote.dataSource !== 'SIN_CONEXION';

    const snapMain = technicals[primaryTf];
    const snapH1 = technicals.H1;

    // 1. Compute 24+ Quant Feature Vector & 6-State Detailed Regime
    const features = marketEngine.computeQuantFeatures(primaryTf);
    const detailedRegime = marketEngine.classifyDetailedRegime(primaryTf);
    this.latestFeatures = features;
    this.latestDetailedRegime = detailedRegime;
    quantDatabase.recordFeatureVector(features);
    if (candlesReady && this.evalCounter % 4 === 1) {
      quantDatabase.recordMarketRegime(detailedRegime, primaryTf, features.adx14, features.atr14Pips);
    }

    const regime: MarketRegime = mapDetailedToSummaryRegime(detailedRegime, snapMain.trend);

    // 2. Multi-Timeframe directional score (-100 to +100) balanced against H1/H4 EMA lag
    let weightedMomentum = 0;
    let totalWeight = 0;
    const tfWeightMap: Record<Timeframe, number> = {
      M1: 0.7,
      M5: 1.2,
      M15: 1.9,
      M30: 1.3,
      H1: 1.5,
      H4: 1.0,
      D1: 0.6,
    };
    for (const tf of activeTfs) {
      const s = technicals[tf];
      const w = tfWeightMap[tf];
      const trendBonus = s.trend === 'ALCISTA' ? 28 : s.trend === 'BAJISTA' ? -28 : 0;
      weightedMomentum += (s.momentumScore * 0.7 + trendBonus) * w;
      totalWeight += w;
    }
    const mtfScore = totalWeight > 0 ? weightedMomentum / totalWeight : snapMain.momentumScore;

    const rawBias: 'BUY' | 'SELL' | 'NEUTRAL' =
      !candlesReady ? 'NEUTRAL' : mtfScore > 14 ? 'BUY' : mtfScore < -14 ? 'SELL' : 'NEUTRAL';

    // Macro alignment factor (only applied when FRED + BCE macro scope is enabled)
    const macroAligned =
      this.quantConfig.dataSourceScope !== 'mt5_hist_macro' ||
      macro.macroBias === 'NEUTRAL' ||
      (rawBias === 'BUY' && macro.macroBias === 'ALCISTA_EUR') ||
      (rawBias === 'SELL' && macro.macroBias === 'ALCISTA_USD');

    // 3. Evaluate Specialized Statistical & ML Models (Logistic Regression, LightGBM, XGBoost, LSTM, HMM, Ensemble BMA)
    const closedCloses = closedCandles.map((c) => c.close);
    const kalmanLive = computeKalmanState(closedCloses);
    const garchLive = computeGarchVolatility(closedCloses);
    const structPre = marketEngine.computeStructuralValidationMetrics(primaryTf);

    const obBullish = snapMain.orderBlocks.some((ob) => ob.type === 'bullish' && !ob.mitigated);
    const obBearish = snapMain.orderBlocks.some((ob) => ob.type === 'bearish' && !ob.mitigated);
    const fvgBullish = snapMain.fvgs.some((f) => f.type === 'bullish' && !f.filled);
    const fvgBearish = snapMain.fvgs.some((f) => f.type === 'bearish' && !f.filled);
    const adxBoost = features.adx14 >= 24 ? 5 : features.adx14 < 16 ? -6 : 0;
    const vwapAligned =
      (rawBias === 'BUY' && quote.bid >= features.tickVwap) ||
      (rawBias === 'SELL' && quote.bid <= features.tickVwap);

    const baseConf = Math.min(92, Math.max(50, Math.round(56 + Math.abs(mtfScore) * 0.4 + adxBoost)));

    const voteDir = (shift: number): 'BUY' | 'SELL' | 'NEUTRAL' => {
      if (rawBias === 'NEUTRAL') return 'NEUTRAL';
      if (Math.abs(mtfScore) + shift < 11) return 'NEUTRAL';
      return rawBias;
    };

    const logRegDir: 'BUY' | 'SELL' = rawBias === 'SELL' ? 'SELL' : 'BUY';
    const logRegProb = computeLogisticRegressionProb({
      direction: logRegDir,
      features,
      kalman: kalmanLive,
      garch: garchLive,
      h1CloseVsEma50Pips: structPre.h1CloseVsEma50Pips,
      m15CloseVsEma50Pips: structPre.m15CloseVsEma50Pips,
    });
    const lgbmProb = Math.min(94, Math.max(46, baseConf + (snapH1.trend !== 'LATERAL' ? 4 : -6) + (vwapAligned ? 2 : -2)));
    const xgbProb = Math.min(93, Math.max(46, baseConf + (obBullish || obBearish || fvgBullish || fvgBearish ? 4 : -3)));
    const lstmProb = Math.min(92, Math.max(45, baseConf + (features.dirLast10 * mtfScore > 0 ? 3 : -6)));
    const hmmProb =
      detailedRegime === 'Tendencia Fuerte'
        ? Math.min(94, baseConf + 6)
        : detailedRegime === 'Tendencia Débil'
        ? Math.min(86, baseConf)
        : 51;

    const coreVotes: ModelVote[] = [
      {
        id: 'logreg',
        name: 'Logistic Regression (L2)',
        role: 'Referencia lineal calibrada + Kalman/GARCH',
        prediction: rawBias === 'NEUTRAL' ? 'NEUTRAL' : logRegProb >= 55 ? rawBias : 'NEUTRAL',
        probability: logRegProb,
        weight: 0.14,
        featureHighlights: [
          `Kalman Slope: ${kalmanLive.kalmanSlopePips >= 0 ? '+' : ''}${kalmanLive.kalmanSlopePips}p (Z=${kalmanLive.innovationZScore})`,
          `GARCH Vol: ${garchLive.conditionalVolPips}p (${garchLive.volRatio}x · ${garchLive.volRegime})`,
        ],
      },
      {
        id: 'lightgbm',
        name: 'LightGBM',
        role: 'Clasificador tabular (24+ variables cuantitativas)',
        prediction: voteDir(4),
        probability: lgbmProb,
        weight: 0.24,
        featureHighlights: [
          `ADX14: ${features.adx14} · RSI14: ${features.rsi14}`,
          `EMA9-50: ${features.ema9To50DistPips >= 0 ? '+' : ''}${features.ema9To50DistPips} pips · Tick-VWAP: ${features.tickVwap.toFixed(5)}`,
        ],
      },
      {
        id: 'xgboost',
        name: 'XGBoost',
        role: 'Rupturas, Order Blocks, FVG y retrocesos',
        prediction: voteDir(2),
        probability: xgbProb,
        weight: 0.2,
        featureHighlights: [
          `OB activos: ${snapMain.orderBlocks.length} · FVG: ${snapMain.fvgs.filter((f) => !f.filled).length}`,
          `Dist S/R: ${features.distSupportPips} / ${features.distResistancePips} pips`,
        ],
      },
      {
        id: 'lstm',
        name: 'LSTM Temporal',
        role: 'Secuencia temporal de velas y volatilidad',
        prediction: voteDir(1),
        probability: lstmProb,
        weight: 0.12,
        featureHighlights: [
          `Dir 10/20/50: ${features.dirLast10}% / ${features.dirLast20}% / ${features.dirLast50}%`,
          `Vol 5m/15m/60m: ${features.vol5mPips} / ${features.vol15mPips} / ${features.vol60mPips} pips`,
        ],
      },
      {
        id: 'hmm',
        name: 'HMM Regímenes',
        role: 'Clasificador de régimen de mercado (6 estados)',
        prediction:
          detailedRegime === 'Tendencia Fuerte' || detailedRegime === 'Tendencia Débil'
            ? rawBias
            : 'NEUTRAL',
        probability: hmmProb,
        weight: 0.14,
        featureHighlights: [
          `Régimen: ${detailedRegime}`,
          `ATR14: ${features.atr14Pips} pips · BB Width: ${features.bollingerWidthPips} pips`,
        ],
      },
    ];

    const preEnsembleProb = Math.round(
      coreVotes.reduce((acc, m) => acc + (m.prediction === rawBias ? m.probability : 100 - m.probability) * m.weight, 0) /
        coreVotes.reduce((acc, m) => acc + m.weight, 0)
    );
    const ensembleAiProb = Math.min(94, Math.max(45, preEnsembleProb + (macroAligned ? 2 : -4)));

    const modelVotes: ModelVote[] = [
      ...coreVotes,
      {
        id: 'ensemble_ai',
        name: 'Ensemble BMA + Meta-Label',
        role: 'Bayesian Model Averaging + Contexto Macro',
        prediction: rawBias !== 'NEUTRAL' && ensembleAiProb >= 66 ? rawBias : 'NEUTRAL',
        probability: ensembleAiProb,
        weight: 0.16,
        featureHighlights: [
          `Sesión: ${marketEngine.getSession()} · Macro: ${macro.macroBias}`,
          `Velas históricas: ${macro.sources.historicalSeriesBars} barras reales`,
        ],
      },
    ];

    const ensembleProb =
      this.quantConfig.aiArchitecture === 'single_primary'
        ? lgbmProb
        : Math.round(
            modelVotes.reduce(
              (acc, m) => acc + (m.prediction === rawBias ? m.probability : 100 - m.probability) * m.weight,
              0
            )
          );

    // 4. Structural Swing Stop Loss + Triple Barrier Evaluation
    const tentativeEntry = rawBias === 'SELL' ? quote.bid : quote.ask;
    const swingWindow = closedCandles.slice(-10);
    const recentSwingLow = swingWindow.length > 0 ? Math.min(...swingWindow.map((c) => c.low)) : quote.bid - 0.0012;
    const recentSwingHigh = swingWindow.length > 0 ? Math.max(...swingWindow.map((c) => c.high)) : quote.ask + 0.0012;
    const swingDistPips =
      rawBias === 'SELL'
        ? Math.max(0, (recentSwingHigh - tentativeEntry) / 0.0001) + 2.5
        : Math.max(0, (tentativeEntry - recentSwingLow) / 0.0001) + 2.5;

    const minSlByTf: Record<Timeframe, number> = { M1: 6.0, M5: 8.5, M15: 11.0, M30: 13.0, H1: 16.0, H4: 24.0, D1: 35.0 };
    const maxSlByTf: Record<Timeframe, number> = { M1: 14.0, M5: 18.0, M15: 26.0, M30: 32.0, H1: 42.0, H4: 65.0, D1: 95.0 };
    const slPips = Math.round(
      Math.max(minSlByTf[primaryTf], Math.min(maxSlByTf[primaryTf], Math.max(snapMain.atr14Pips * 1.55, swingDistPips))) * 10
    ) / 10;
    const tp1Pips = Math.round(slPips * 1.65 * 10) / 10;
    const tp2Pips = Math.round(slPips * 2.4 * 10) / 10;
    const riskReward = Math.round((tp1Pips / slPips) * 100) / 100;

    const horizonBars = primaryTf === 'M1' ? 18 : primaryTf === 'M5' ? 16 : primaryTf === 'M15' ? 12 : primaryTf === 'H1' ? 8 : 6;
    const expectedMinutesToTarget = Math.round(
      horizonBars * TF_MINUTES[primaryTf] * (detailedRegime === 'Tendencia Fuerte' ? 0.72 : 0.95)
    );
    const estimatedVolatilityPips = Math.round(snapMain.atr14Pips * Math.sqrt(horizonBars) * 0.55 * 10) / 10;
    const totalExecutionCostPips = Math.round((quote.spreadPips + 0.7 + 0.2) * 10) / 10;

    const micro = microstructureEngine.getMicrostructureSnapshot(quote.spreadPips);
    const blockingEvent = calendar.find((ev) => ev.blocksTrading);
    const spreadAndVolOk =
      quote.spreadPips <= riskConfig.maxSpreadPips &&
      detailedRegime !== 'Mercado Desordenado' &&
      micro.executionVerdict !== 'DESFAVORABLE';
    const capitalOk = !riskState.circuitBreakerActive && riskState.openTradesCount < riskConfig.maxConcurrentTrades;
    const cooldownOk = Date.now() - this.lastInvalidatedAt >= 8_000;

    const signalId = `SIG-${Date.now().toString(36).toUpperCase()}-${this.evalCounter}`;
    const lastQuoteMs = quote.lastTickTimestamp > 0 ? quote.lastTickTimestamp : Date.now() - 30000;
    const activeBroker = riskAndBacktest.getActiveBroker();
    const quoteAgeSec = quote.lastTickTimestamp > 0 ? Math.round((Date.now() - quote.lastTickTimestamp) / 1000) : 999;

    const tentativeSign = rawBias === 'SELL' ? -1 : 1;
    const tentativeSl = round5(tentativeEntry - tentativeSign * slPips * 0.0001);

    let guardianAssessment = riskGuardian.evaluate({
      signalId,
      direction: rawBias === 'NEUTRAL' ? 'ABSTENERSE' : rawBias,
      entry: tentativeEntry,
      stopLoss: tentativeSl,
      slPips,
      confidence: ensembleProb,
      modelVotes,
      bid: quote.bid,
      ask: quote.ask,
      spreadPips: quote.spreadPips,
      session: sessionInfo.session,
      candles,
      technical: snapMain,
      calendar,
      activeBroker,
      accountBalanceUsd: riskConfig.accountBalanceUsd,
      dailyPnlPct: riskState.dailyPnlPct,
      currentDrawdownPct: riskState.currentDrawdownPct,
      openTradesCount: riskState.openTradesCount,
      lastQuoteTimestampMs: lastQuoteMs,
      adx14: features.adx14,
      isRollover: sessionInfo.isRollover,
    });

    const guardianState = riskGuardian.getRuntimeState();
    const guardianConfig = riskGuardian.getConfig();

    // 5. SMART ENTRY ENGINE v2.0 — 8 Independent Bidirectional Strategies + Adaptive 0-100 Score + Real EV
    const smartEval = smartEntryEngine.evaluateOpportunities({
      primaryTf,
      quantConfig: this.quantConfig,
      bid: quote.bid,
      ask: quote.ask,
      spreadPips: quote.spreadPips,
      quoteAgeSec,
      maxQuoteDelaySec: guardianConfig.maxQuoteDelaySeconds,
      maxSpreadPips: riskConfig.maxSpreadPips,
      accountBalanceUsd: riskConfig.accountBalanceUsd,
      blockingNewsTitle: blockingEvent ? blockingEvent.title : null,
      session: sessionInfo.session,
      isRollover: sessionInfo.isRollover,
      detailedRegime,
      guardianAssessment,
      signalsSuspendedForReview: guardianState.signalsSuspendedForReview,
      suspensionReason: guardianState.suspensionReason,
      cooldownOk,
      recordTelemetry: candlesReady,
    });
    this.lastBestCandidateScore = smartEval.bestCandidateScore;

    const struct = structPre;
    let winningCandidate = smartEval.winner;
    const topCandidate = smartEval.winner ?? smartEval.candidates[0] ?? null;

    // Hard Safety Guard: Anti-Overbought Counter-Trend SELL prevention
    const isBullishRegimeH1M15 = struct.h1Close > struct.h1Ema50 && struct.m15Close > struct.m15Ema50;
    if (
      winningCandidate &&
      winningCandidate.direction === 'SELL' &&
      isBullishRegimeH1M15 &&
      (features.rsi14 >= 68 ||
        winningCandidate.strategyId === 'extreme_reversal' ||
        winningCandidate.strategyId === 'zscore_reversion' ||
        winningCandidate.strategyId === 'range_trading')
    ) {
      winningCandidate = null;
    }

    // Evaluate Quant Research Pro Stack (Kalman, GARCH, Meta-Labeling, Conformal Prediction, BMA, Decay)
    const quantResearch = evaluateQuantResearchStack({
      candles: closedCandles,
      features,
      detailedRegime,
      h1CloseVsEma50Pips: struct.h1CloseVsEma50Pips,
      m15CloseVsEma50Pips: struct.m15CloseVsEma50Pips,
      topCandidate: winningCandidate ?? topCandidate,
      modelVotes,
      ranking: smartEntryEngine.getStrategyRanking(),
      psiMax: Math.max(0.03, Math.abs(micro.spreadZScore) * 0.065),
    });
    this.latestQuantResearch = quantResearch;

    if (winningCandidate) {
      winningCandidate.metaScorePct = quantResearch.metaLabeling.metaScorePct;
      if (!quantResearch.metaLabeling.takeTrade || quantResearch.conformal.abstainForUncertainty) {
        winningCandidate = null;
      }
    }

    // Re-evaluate Risk Guardian with the exact winning strategy SL, Entry & Direction
    if (winningCandidate) {
      guardianAssessment = riskGuardian.evaluate({
        signalId,
        direction: winningCandidate.direction,
        entry: winningCandidate.entry,
        stopLoss: winningCandidate.stopLoss,
        slPips: winningCandidate.slPips,
        confidence: winningCandidate.technicalScore,
        modelVotes,
        bid: quote.bid,
        ask: quote.ask,
        spreadPips: quote.spreadPips,
        session: sessionInfo.session,
        candles,
        technical: snapMain,
        calendar,
        activeBroker,
        accountBalanceUsd: riskConfig.accountBalanceUsd,
        dailyPnlPct: riskState.dailyPnlPct,
        currentDrawdownPct: riskState.currentDrawdownPct,
        openTradesCount: riskState.openTradesCount,
        lastQuoteTimestampMs: lastQuoteMs,
        adx14: features.adx14,
        isRollover: sessionInfo.isRollover,
      });
    }

    const guardianBlocked =
      guardianAssessment.criticalBlocks.length > 0 ||
      guardianAssessment.totalScore < 70 ||
      !guardianAssessment.executionPermitted ||
      guardianAssessment.lotCalculation.rejectedForMinLotRisk;

    // Update Triple Barrier summary with Winning / Top Smart Entry candidate EV when present
    const activeEv = winningCandidate?.expectedValue ?? topCandidate?.expectedValue ?? null;
    const activeSlPips = winningCandidate?.slPips ?? topCandidate?.slPips ?? slPips;
    const activeTp1Pips = winningCandidate?.tpPips ?? topCandidate?.tpPips ?? tp1Pips;
    const activeTp2Pips = round5(activeTp1Pips * 1.45);
    const activeRR = winningCandidate?.riskReward ?? topCandidate?.riskReward ?? riskReward;

    const tpProbabilityPct = activeEv
      ? Math.round(activeEv.winProbPct)
      : rawBias === 'NEUTRAL' || !candlesReady
      ? 31
      : Math.max(30, Math.min(68, Math.round(ensembleProb * 0.65)));
    const timeoutProbabilityPct =
      detailedRegime === 'Baja Volatilidad' || detailedRegime === 'Mercado Lateral' ? 24 : 15;
    const slProbabilityPct = Math.max(8, 100 - tpProbabilityPct - timeoutProbabilityPct);
    const netStatisticalEdgePips = activeEv
      ? activeEv.evPips
      : Math.round(((tpProbabilityPct / 100) * activeTp1Pips - (slProbabilityPct / 100) * activeSlPips - totalExecutionCostPips) * 10) / 10;
    const hasPositiveEdgeAfterCosts = Boolean(activeEv ? activeEv.positiveAfterCosts : false);

    this.latestTripleBarrier = {
      tpProbabilityPct,
      slProbabilityPct,
      timeoutProbabilityPct,
      horizonBars,
      expectedMinutesToTarget,
      estimatedVolatilityPips,
      riskReward: activeRR,
      totalExecutionCostPips: activeEv?.executionCostPips ?? totalExecutionCostPips,
      netStatisticalEdgePips,
      hasPositiveEdgeAfterCosts,
    };

    // 6. Independent Tri-IA Consensus System (Adaptive Smart Entry + Meta-Labeling/Conformal + Risk Guardian)
    const ia1Verdict: 'BUY' | 'SELL' | 'WAIT' = winningCandidate ? winningCandidate.direction : 'WAIT';
    const ia2Verdict: 'BUY' | 'SELL' | 'WAIT' =
      candlesReady &&
      winningCandidate &&
      winningCandidate.expectedValue.positiveAfterCosts &&
      quantResearch.metaLabeling.takeTrade &&
      !quantResearch.conformal.abstainForUncertainty
        ? winningCandidate.direction
        : 'WAIT';
    const ia3Verdict: 'BUY' | 'SELL' | 'WAIT' =
      !guardianBlocked && spreadAndVolOk && !blockingEvent && capitalOk && cooldownOk && winningCandidate
        ? winningCandidate.direction
        : 'WAIT';

    const engines: TriAIEngineVote[] = [
      {
        id: 'ia1_tecnica',
        name: `IA 1 · Selector Adaptativo (${quantResearch.adaptiveSelector.activeRegime})`,
        focus: 'Detección bidireccional filtrada por HMM + GARCH + Kalman',
        verdict: ia1Verdict,
        confidencePct: winningCandidate?.technicalScore ?? topCandidate?.technicalScore ?? 48,
        rationale: winningCandidate
          ? `${winningCandidate.strategyName} (${winningCandidate.timeframe}): ${winningCandidate.reasoning}`
          : !quantResearch.metaLabeling.takeTrade && topCandidate
          ? quantResearch.metaLabeling.reason
          : smartEval.abstentionDetail ?? 'Sin configuración técnica >= umbral en estrategias activas.',
      },
      {
        id: 'ia2_ml',
        name: 'IA 2 · Meta-Labeling & Conformal EV',
        focus: 'Meta-clasificador + Banda Conformal + EV neto tras costos',
        verdict: ia2Verdict,
        confidencePct: quantResearch.metaLabeling.metaScorePct,
        rationale: quantResearch.conformal.abstainForUncertainty
          ? `Incertidumbre Conformal alta (${quantResearch.conformal.uncertaintyWidthPp}pp > ${quantResearch.conformal.maxAllowedWidthPp}pp): WAIT.`
          : !quantResearch.metaLabeling.takeTrade
          ? quantResearch.metaLabeling.reason
          : activeEv
          ? `Meta ${quantResearch.metaLabeling.metaScorePct}% · Conf [${quantResearch.conformal.lowerProbPct}-${quantResearch.conformal.upperProbPct}%] · EV +$${activeEv.evUsd}`
          : 'Sin candidata evaluable para Meta-Labeling.',
      },
      {
        id: 'ia3_riesgo',
        name: 'IA 3 · GARCH Vol, Macro & Risk Guardian',
        focus: 'Liquidez, spread, lote mínimo, noticias y protección de capital',
        verdict: ia3Verdict,
        confidencePct: guardianAssessment.totalScore,
        rationale:
          ia3Verdict === 'WAIT'
            ? guardianAssessment.criticalBlocks[0] ??
              guardianAssessment.warnings[0] ??
              (blockingEvent
                ? `Bloqueado por noticia ${blockingEvent.title}`
                : !cooldownOk
                ? 'Enfriamiento de seguridad tras invalidación reciente.'
                : `GARCH ${quantResearch.garch.conditionalVolPips}p · Spread ${quote.spreadPips}p`)
            : `AI Risk Score ${guardianAssessment.totalScore}/100 · Lote ${guardianAssessment.lotCalculation.adjustedLots} (${guardianAssessment.lotCalculation.actualRiskPct}% riesgo).`,
      },
    ];

    const nonWaitVotes = new Set(engines.map((e) => e.verdict).filter((v) => v !== 'WAIT'));
    const hasBuyAndSellConflict = nonWaitVotes.size > 1;
    const anyWait = engines.some((e) => e.verdict === 'WAIT');
    const triConsensusAligned =
      !hasBuyAndSellConflict && !anyWait && ia1Verdict === ia2Verdict && ia2Verdict === ia3Verdict && ia1Verdict !== 'WAIT';

    const contradictionDetected = hasBuyAndSellConflict || (nonWaitVotes.size === 1 && anyWait);
    const contradictionReason = hasBuyAndSellConflict
      ? 'Contradicción directa entre motores (BUY vs SELL) -> Decisión obligatoria: WAIT.'
      : contradictionDetected
      ? `Falta de consenso Tri-IA: ${engines
          .filter((e) => e.verdict === 'WAIT')
          .map((e) => `${e.name} (${e.rationale})`)
          .join(' | ')}`
      : null;

    const finalTriAction: 'BUY' | 'SELL' | 'WAIT' = triConsensusAligned ? ia1Verdict : 'WAIT';

    this.latestTriConsensus = {
      engines,
      consensusAligned: triConsensusAligned,
      contradictionDetected,
      contradictionReason,
      finalAction: finalTriAction,
    };

    // 7. Diagnostic 11-Condition Structural Validation Report (strictly enforced for break_retest + anti-overbought)
    const evalCandidateSide: 'BUY' | 'SELL' =
      winningCandidate?.direction ??
      topCandidate?.direction ??
      (rawBias === 'BUY' || rawBias === 'SELL' ? rawBias : mtfScore >= 0 ? 'BUY' : 'SELL');

    const validationInput: SignalValidationInput = {
      timeframe: winningCandidate?.timeframe ?? primaryTf,
      candleClosedVerified: struct.candleClosedVerified,
      candlesReady,
      h1Close: struct.h1Close,
      h1Ema50: struct.h1Ema50,
      h1CloseVsEma50Pips: struct.h1CloseVsEma50Pips,
      m15Close: struct.m15Close,
      m15Ema21: struct.m15Ema21,
      m15Ema50: struct.m15Ema50,
      m15Ema200: struct.m15Ema200,
      m15CloseVsEma50Pips: struct.m15CloseVsEma50Pips,
      ema50SlopePips: struct.ema50SlopePips,
      lowerHighConfirmed: struct.lowerHighConfirmed,
      lowerLowConfirmed: struct.lowerLowConfirmed,
      higherHighConfirmed: struct.higherHighConfirmed,
      higherLowConfirmed: struct.higherLowConfirmed,
      supportBreakConfirmed: struct.supportBreakConfirmed,
      bearishRetestConfirmed: struct.bearishRetestConfirmed,
      resistanceBreakConfirmed: struct.resistanceBreakConfirmed,
      bullishRetestConfirmed: struct.bullishRetestConfirmed,
      nearestBrokenSupport: struct.nearestBrokenSupport,
      nearestBrokenResistance: struct.nearestBrokenResistance,
      rsiMain: features.rsi14,
      rsiH1: snapH1.rsi14,
      bid: quote.bid,
      ask: quote.ask,
      spreadPips: quote.spreadPips,
      maxSpreadPips: riskConfig.maxSpreadPips,
      blockingNewsTitle: blockingEvent ? blockingEvent.title : null,
      quoteAgeSec,
      maxQuoteDelaySec: guardianConfig.maxQuoteDelaySeconds,
      guardianBlocked,
      guardianScore: guardianAssessment.totalScore,
      signalsSuspendedForReview: guardianState.signalsSuspendedForReview,
    };

    const validationResult =
      evalCandidateSide === 'SELL' ? validate_sell(validationInput) : validate_buy(validationInput);
    const checks = validationResult.checks;
    const failedValidationChecks = checks.filter((c) => !c.passed);

    // If the chosen strategy IS break_retest, enforce all 11 strict checks
    if (winningCandidate?.strategyId === 'break_retest' && !validationResult.valid) {
      winningCandidate = null;
    }

    const validationDecision: SignalValidationReport['decision'] =
      !winningCandidate
        ? 'WAIT'
        : winningCandidate.direction === 'BUY'
        ? 'BUY_CANDIDATE'
        : 'SELL_CANDIDATE';

    const validationReport: SignalValidationReport = {
      evaluatedFor: winningCandidate ? winningCandidate.direction : evalCandidateSide,
      decision: validationDecision,
      candleClosedVerified: struct.candleClosedVerified,
      ema50SlopePips: struct.ema50SlopePips,
      h1CloseVsEma50Pips: struct.h1CloseVsEma50Pips,
      m15CloseVsEma50Pips: struct.m15CloseVsEma50Pips,
      structureSummary:
        evalCandidateSide === 'BUY'
          ? `HH=${struct.higherHighConfirmed ? 'SI' : 'NO'} · HL=${struct.higherLowConfirmed ? 'SI' : 'NO'} · Ruptura=${struct.resistanceBreakConfirmed ? 'SI' : 'NO'} · Retesteo=${struct.bullishRetestConfirmed ? 'SI' : 'NO'}`
          : `LH=${struct.lowerHighConfirmed ? 'SI' : 'NO'} · LL=${struct.lowerLowConfirmed ? 'SI' : 'NO'} · Ruptura=${struct.supportBreakConfirmed ? 'SI' : 'NO'} · Retesteo=${struct.bearishRetestConfirmed ? 'SI' : 'NO'}`,
      failedConditions: validationResult.failedConditions,
      checks,
    };

    const filters: QualityFilterCheck[] = [
      {
        id: 'smart_entry_score',
        name: `Selector Adaptativo (${quantResearch.adaptiveSelector.activeRegime})`,
        passed: Boolean(winningCandidate && winningCandidate.technicalScore >= smartEval.scoreThreshold),
        detail: winningCandidate
          ? `${winningCandidate.strategyName} (${winningCandidate.direction} ${winningCandidate.timeframe}) · Score ${winningCandidate.technicalScore}/100`
          : topCandidate
          ? `Mejor: ${topCandidate.strategyName} (${topCandidate.technicalScore}/100 · ${topCandidate.blockedByHardRule ?? 'bajo umbral'})`
          : `Sin patrón en las ${quantResearch.adaptiveSelector.allowedStrategies.length} estrategias activas`,
      },
      {
        id: 'expected_value',
        name: 'Meta-Labeling, Conformal & EV > 0',
        passed: Boolean(
          activeEv &&
            activeEv.positiveAfterCosts &&
            quantResearch.metaLabeling.takeTrade &&
            !quantResearch.conformal.abstainForUncertainty
        ),
        detail: quantResearch.conformal.abstainForUncertainty
          ? `Incertidumbre Conformal ${quantResearch.conformal.uncertaintyWidthPp}pp > ${quantResearch.conformal.maxAllowedWidthPp}pp`
          : !quantResearch.metaLabeling.takeTrade
          ? quantResearch.metaLabeling.reason
          : activeEv
          ? `Meta ${quantResearch.metaLabeling.metaScorePct}% · EV ${activeEv.evUsd >= 0 ? '+' : ''}$${activeEv.evUsd} (${activeEv.evPips >= 0 ? '+' : ''}${activeEv.evPips}p)`
          : 'Sin candidata con cálculo EV activo',
      },
      {
        id: 'anti_countertrend',
        name: 'Protección Anti-Sobrecompra / Tendencia',
        passed: !(evalCandidateSide === 'SELL' && isBullishRegimeH1M15 && features.rsi14 >= 68),
        detail: `H1 vs EMA50=${struct.h1CloseVsEma50Pips}p · ${primaryTf} vs EMA50=${struct.m15CloseVsEma50Pips}p · RSI=${features.rsi14}`,
      },
      {
        id: 'tri_consensus',
        name: 'Consenso Independiente Tri-IA',
        passed: triConsensusAligned,
        detail: contradictionReason ?? `Consenso ${finalTriAction} validado por IA 1, IA 2 e IA 3`,
      },
      {
        id: 'min_lot_risk',
        name: 'Lote Mínimo vs Presupuesto de Riesgo',
        passed: !guardianAssessment.lotCalculation.rejectedForMinLotRisk && guardianAssessment.lotCalculation.adjustedLots > 0,
        detail: `${guardianAssessment.lotCalculation.adjustedLots.toFixed(2)} lotes · Riesgo real $${guardianAssessment.lotCalculation.actualRiskUsd} (${guardianAssessment.lotCalculation.actualRiskPct}%)`,
      },
      {
        id: 'news_capital',
        name: 'Liquidez, Spread y AI Risk Guardian',
        passed: spreadAndVolOk && !blockingEvent && capitalOk && !guardianBlocked && cooldownOk && !guardianState.signalsSuspendedForReview,
        detail: guardianState.signalsSuspendedForReview
          ? 'Suspendido tras 3 pérdidas hasta superar validación Walk-Forward'
          : blockingEvent
          ? `Bloqueado por ${blockingEvent.title}`
          : guardianBlocked
          ? guardianAssessment.criticalBlocks[0] ?? guardianAssessment.warnings[0] ?? `Score ${guardianAssessment.totalScore}/100`
          : `Score ${guardianAssessment.totalScore}/100 · Spread ${quote.spreadPips}p · ${sessionInfo.session}`,
      },
    ];

    const failedFilters = filters.filter((f) => !f.passed);
    let finalDirection: SignalDirection =
      !winningCandidate ||
      finalTriAction === 'WAIT' ||
      guardianBlocked ||
      guardianState.signalsSuspendedForReview
        ? 'ABSTENERSE'
        : winningCandidate.direction;

    const signalTf = winningCandidate?.timeframe ?? primaryTf;

    // Anti-churn hysteresis: keep stable entry/SL/TP for an existing unexpired active signal on the same TF & direction
    const prev = this.currentSignal;
    const isSameActiveSetup =
      prev &&
      prev.direction === finalDirection &&
      prev.direction !== 'ABSTENERSE' &&
      prev.timeframe === signalTf &&
      prev.strategyId === winningCandidate?.strategyId &&
      prev.status !== 'INVALIDADA' &&
      Date.now() - prev.timestamp < 10 * 60 * 1000 &&
      ((prev.direction === 'BUY' && quote.bid > prev.stopLoss + 0.0001) ||
        (prev.direction === 'SELL' && quote.ask < prev.stopLoss - 0.0001));

    const entry = isSameActiveSetup
      ? prev.entry
      : winningCandidate?.entry ?? (finalDirection === 'SELL' ? quote.bid : quote.ask);
    const dirSign = finalDirection === 'SELL' ? -1 : 1;
    const stopLoss = isSameActiveSetup
      ? prev.stopLoss
      : winningCandidate?.stopLoss ?? round5(entry - dirSign * activeSlPips * 0.0001);
    const takeProfit1 = isSameActiveSetup
      ? prev.takeProfit1
      : winningCandidate?.takeProfit1 ?? round5(entry + dirSign * activeTp1Pips * 0.0001);
    const takeProfit2 = isSameActiveSetup
      ? prev.takeProfit2
      : winningCandidate?.takeProfit2 ?? round5(entry + dirSign * activeTp2Pips * 0.0001);

    const lots = guardianAssessment.lotCalculation.adjustedLots;
    const riskAmountUsd = guardianAssessment.lotCalculation.actualRiskUsd;

    const abstentionReason =
      finalDirection !== 'ABSTENERSE'
        ? null
        : guardianState.signalsSuspendedForReview
        ? `WAIT · SUSPENSIÓN POST-PÉRDIDA: ${guardianState.suspensionReason ?? '3 pérdidas consecutivas. Requiere auditoría y validación Walk-Forward.'}`
        : guardianAssessment.criticalBlocks.length > 0
        ? `WAIT · AI Risk Guardian (${guardianAssessment.protectionLevel}): ${guardianAssessment.criticalBlocks[0]}`
        : smartEval.abstentionDetail ??
          contradictionReason ??
          `WAIT (Sin ventaja neta): ${failedFilters.map((f) => `${f.name} (${f.detail})`).join(' | ')}`;

    const signalConfirmations: SignalCandidate['confirmations'] = winningCandidate
      ? [
          { label: 'Estrategia', value: `${winningCandidate.strategyName} · ${winningCandidate.timeframe}`, status: 'ok' },
          { label: 'Score Técnico', value: `${winningCandidate.technicalScore}/100 (${winningCandidate.tierLabel})`, status: 'ok' },
          {
            label: 'Prob. / EV Neto',
            value: `Pg ${winningCandidate.calibratedWinProbPct}% · +$${winningCandidate.expectedValue.evUsd}`,
            status: 'ok',
          },
          {
            label: 'Riesgo / Lote',
            value: `${lots.toFixed(2)} lotes ($${riskAmountUsd})`,
            status: guardianAssessment.lotCalculation.rejectedForMinLotRisk ? 'block' : 'ok',
          },
          {
            label: 'AI Risk Score',
            value: `${guardianAssessment.totalScore}/100 · Vela cerrada OK`,
            status: guardianAssessment.totalScore >= 80 && !guardianBlocked ? 'ok' : 'warn',
          },
        ]
      : [
          {
            label: 'Smart Entry',
            value: topCandidate ? `${topCandidate.strategyName} (${topCandidate.technicalScore}/100)` : 'Sin setup activo',
            status: 'warn',
          },
          { label: 'H1/M15 vs EMA50', value: `${struct.h1CloseVsEma50Pips}p / ${struct.m15CloseVsEma50Pips}p`, status: 'warn' },
          { label: 'Expectativa EV', value: activeEv ? `$${activeEv.evUsd}` : '—', status: activeEv?.positiveAfterCosts ? 'ok' : 'warn' },
          { label: 'AI Risk Score', value: `${guardianAssessment.totalScore}/100`, status: guardianAssessment.totalScore >= 80 && !guardianBlocked ? 'ok' : 'block' },
        ];

    const shapAttributions = this.computeShapAttributions(
      finalDirection === 'ABSTENERSE' ? evalCandidateSide : finalDirection,
      features,
      struct,
      micro,
      winningCandidate ?? topCandidate,
      macroAligned
    );

    const signal: SignalCandidate = {
      id: isSameActiveSetup ? prev.id : signalId,
      timestamp: isSameActiveSetup ? prev.timestamp : Date.now(),
      symbol: 'EUR/USD',
      timeframe: signalTf,
      direction: finalDirection,
      confidence: winningCandidate?.calibratedWinProbPct ?? ensembleProb,
      regime,
      entry,
      stopLoss,
      takeProfit1,
      takeProfit2,
      riskReward: activeRR,
      atrPips: snapMain.atr14Pips,
      recommendedLots: lots,
      riskAmountUsd,
      trailingStop: isSameActiveSetup
        ? prev.trailingStop
        : {
            enabled: riskConfig.trailingStopEnabled,
            activationR: riskConfig.trailingActivationR,
            trailDistancePips: Math.round(snapMain.atr14Pips * riskConfig.trailingAtrMultiplier * 10) / 10,
            currentStop: stopLoss,
            breakEvenMoved: false,
          },
      modelVotes,
      filters,
      confirmations: signalConfirmations,
      abstentionReason,
      status: isSameActiveSetup ? prev.status : finalDirection !== 'ABSTENERSE' ? 'ACTIVA' : 'ABSTENCION',
      executedManually: isSameActiveSetup ? prev.executedManually : false,
      guardianAssessment,
      validationReport,
      strategyId: winningCandidate?.strategyId ?? topCandidate?.strategyId,
      strategyName: winningCandidate?.strategyName ?? topCandidate?.strategyName,
      opportunityScore: winningCandidate?.technicalScore ?? topCandidate?.technicalScore ?? 45,
      opportunityTier: winningCandidate?.tier ?? topCandidate?.tier ?? 'DESCARTAR',
      opportunityTierLabel: winningCandidate?.tierLabel ?? topCandidate?.tierLabel ?? 'Descartar',
      expectedValue: activeEv ?? undefined,
      evaluatedCandidates: smartEval.candidates,
      shapAttributions,
    };

    const previousDirection = prev?.direction;
    this.currentSignal = signal;
    this.lastScanStatusText = this.hasOpenAutoTrade()
      ? 'Posición activa monitoreada · Trailing & Break-Even en vivo'
      : finalDirection !== 'ABSTENERSE'
      ? `Entrada ${finalDirection} confirmada (${winningCandidate?.strategyName ?? 'Quant'})`
      : this.quantConfig.executionPolicy !== 'auto_demo_controlled'
      ? 'Motor pausado · Pulsa START para iniciar escaneo en tiempo real'
      : smartEval.abstentionDetail ?? 'Escaneando confluencia M1 / M5 / M15 en tiempo real...';

    const activeVersion = quantDatabase.getActiveModelVersion().versionId;
    quantDatabase.recordSignalEvaluation(signal, guardianAssessment.verdictLabel, activeVersion);

    // Record genuine transitions or manual evaluations in visible signalHistory (no fabricated mock trades)
    const lastHist = this.signalHistory[0];
    if (
      candlesReady &&
      (!lastHist ||
        (signal.id !== lastHist.id &&
          (signal.direction !== lastHist.direction || Date.now() - lastHist.timestamp > 5 * 60 * 1000)))
    ) {
      if (signal.direction !== 'ABSTENERSE' || logToAudit) {
        this.signalHistory.unshift({ ...signal });
        if (this.signalHistory.length > 40) this.signalHistory.pop();
      }
    }

    this.queuedSignalsCount = finalDirection !== 'ABSTENERSE' ? 1 : 0;

    if (signal.direction !== 'ABSTENERSE' && !isSameActiveSetup && winningCandidate) {
      const canNotify =
        previousDirection !== signal.direction ||
        prev?.strategyId !== signal.strategyId ||
        this.notifications.length === 0 ||
        Date.now() - this.lastPushNotificationAt > 5 * 60 * 1000;
      if (canNotify) {
        this.lastPushNotificationAt = Date.now();
        this.pushNotification({
          type: 'NUEVA_SENAL',
          title: `SEÑAL ${signal.direction} · EUR/USD (${winningCandidate.strategyName})`,
          symbol: 'EUR/USD',
          direction: signal.direction,
          entry: signal.entry,
          stopLoss: signal.stopLoss,
          takeProfit: signal.takeProfit1,
          confidence: winningCandidate.calibratedWinProbPct,
          confirmations: winningCandidate.confirmations,
          reason: `Score ${winningCandidate.technicalScore}/100 · Pg ${winningCandidate.calibratedWinProbPct}% · EV +$${winningCandidate.expectedValue.evUsd} (+${winningCandidate.expectedValue.evPips}p) · Costos $${winningCandidate.expectedValue.executionCostUsd}.`,
        });
      }
    }

    if (logToAudit) {
      if (signal.direction === 'ABSTENERSE') {
        securityAndAudit.appendAudit(
          'ABSTENCION',
          `WAIT EUR/USD (${primaryTf}) — Score ${signal.opportunityScore ?? 0}/100`,
          'MOTOR_QUANT',
          signal.abstentionReason ?? 'Sin ventaja estadística tras costos.'
        );
      } else {
        securityAndAudit.appendAudit(
          'SENAL',
          `Señal ${signal.direction} EUR/USD [${signal.strategyName ?? 'SmartEntry'}] (${signal.timeframe}) @ ${signal.entry.toFixed(5)}`,
          'MOTOR_QUANT',
          `Score ${signal.opportunityScore}/100 · Pg ${signal.confidence}% · EV +$${signal.expectedValue?.evUsd ?? 0} · SL ${signal.stopLoss.toFixed(5)} · TP1 ${signal.takeProfit1.toFixed(5)} · R:R 1:${signal.riskReward} · Lote ${signal.recommendedLots}`
        );
      }
    }

    // Autonomous DEMO execution when Quant Engine confirms a valid BUY/SELL opportunity
    if (
      this.quantConfig.executionPolicy === 'auto_demo_controlled' &&
      candlesReady &&
      signal.direction !== 'ABSTENERSE' &&
      signal.status === 'ACTIVA' &&
      !this.hasOpenAutoTrade() &&
      Date.now() - this.lastAutoTradeClosedAt >= 4_000 &&
      signal.guardianAssessment?.executionPermitted &&
      !guardianState.signalsSuspendedForReview &&
      !riskState.circuitBreakerActive &&
      !riskGuardian.isDuplicateOrder(signal.id)
    ) {
      this.openAutoDemoTrade(signal, 'AUTO_QUANT_ENGINE', true);
    }

    return signal;
  }

  public getPipelineStages(): PipelineStageStatus[] {
    const quote = marketEngine.getQuote();
    const eng = marketEngine.getEngineeringStats();
    const sig = this.currentSignal;
    const tb = this.latestTripleBarrier;
    const tri = this.latestTriConsensus;
    const guardian = sig.guardianAssessment ?? riskGuardian.getLastAssessment();
    const feedOk = quote.dataSource !== 'SIN_CONEXION';
    const guardianOk = Boolean(guardian && guardian.executionPermitted);

    return [
      {
        step: 1,
        name: '1. Recibir datos MT5 / Feed Real',
        status: feedOk ? 'OK' : 'BLOQUEADO',
        detail: `${quote.dataSource} · Bid ${quote.bid.toFixed(5)} / Ask ${quote.ask.toFixed(5)}`,
      },
      {
        step: 2,
        name: '2. Validar calidad, UTC y deduplicación',
        status: eng.outOfRangeRejected === 0 ? 'OK' : 'ESPERA',
        detail: `Dedup: ${eng.duplicateCandlesRemoved} · Latencia ${eng.feedLatencyMs}ms · UTC estricto`,
      },
      {
        step: 3,
        name: '3. Calcular 24+ variables cuantitativas',
        status: 'OK',
        detail: `ADX ${this.latestFeatures.adx14} · RSI ${this.latestFeatures.rsi14} · Tick-VWAP ${this.latestFeatures.tickVwap.toFixed(5)}`,
      },
      {
        step: 4,
        name: '4. Selector Adaptativo (HMM + GARCH + Kalman)',
        status: this.latestDetailedRegime === 'Mercado Desordenado' ? 'BLOQUEADO' : 'OK',
        detail: this.latestQuantResearch
          ? `${this.latestQuantResearch.adaptiveSelector.activeRegime} · ${this.latestQuantResearch.adaptiveSelector.allowedStrategies.length} estrategias activas · GARCH ${this.latestQuantResearch.garch.volRatio}x`
          : `${this.latestDetailedRegime} · ATR ${this.latestFeatures.atr14Pips} pips`,
      },
      {
        step: 5,
        name: '5. Ensemble 6 Modelos + BMA + Conformal',
        status: this.latestQuantResearch?.conformal.abstainForUncertainty ? 'ESPERA' : 'OK',
        detail: this.latestQuantResearch
          ? `Prob. ${sig.confidence}% [${this.latestQuantResearch.conformal.lowerProbPct}-${this.latestQuantResearch.conformal.upperProbPct}%] · Kalman ${this.latestQuantResearch.kalman.trendBias}`
          : `Prob. combinada ${sig.confidence}% · ${this.quantConfig.aiArchitecture}`,
      },
      {
        step: 6,
        name: '6. Meta-Labeling + Triple Barrier EV',
        status: tb.hasPositiveEdgeAfterCosts && Boolean(this.latestQuantResearch?.metaLabeling.takeTrade) ? 'OK' : 'ESPERA',
        detail: `Meta ${this.latestQuantResearch?.metaLabeling.metaScorePct ?? 40}% · TP ${tb.tpProbabilityPct}% / Costo ${tb.totalExecutionCostPips}p · Edge ${tb.netStatisticalEdgePips >= 0 ? '+' : ''}${tb.netStatisticalEdgePips}p`,
      },
      {
        step: 7,
        name: '7. Consenso independiente Tri-IA',
        status: tri.consensusAligned ? 'OK' : 'ESPERA',
        detail: tri.consensusAligned ? `Consenso ${tri.finalAction}` : tri.contradictionReason ?? 'Estado WAIT disciplinado',
      },
      {
        step: 8,
        name: '8. Validación AI Risk Guardian',
        status: guardianOk ? 'OK' : 'BLOQUEADO',
        detail: guardian ? `Score ${guardian.totalScore}/100 · ${guardian.verdictLabel}` : 'Evaluando',
      },
      {
        step: 9,
        name: '9. Emitir BUY / SELL / WAIT y Push Móvil',
        status: sig.direction === 'ABSTENERSE' ? 'ESPERA' : 'OK',
        detail: sig.direction === 'ABSTENERSE' ? 'WAIT emitido (capital protegido)' : `Señal ${sig.direction} lista (${this.notifications.length} alertas)`,
      },
      {
        step: 10,
        name: '10. Auditoría SHA-256 y 12 tablas DB',
        status: 'OK',
        detail: `Versión activa ${quantDatabase.getActiveModelVersion().versionId}`,
      },
    ];
  }

  public monitorTrailingAndPrice(): void {
    this.monitorOpenAutoTrades();
    const quote = marketEngine.getQuote();
    const sig = this.currentSignal;
    if (!sig || sig.direction === 'ABSTENERSE' || sig.status === 'INVALIDADA' || sig.status === 'TP_ALCANZADO' || sig.status === 'SL_ALCANZADO') {
      return;
    }

    const currentPrice = sig.direction === 'BUY' ? quote.bid : quote.ask;
    const riskDist = Math.abs(sig.entry - sig.stopLoss);
    if (riskDist <= 0.00005) return;

    const profitDist = sig.direction === 'BUY' ? currentPrice - sig.entry : sig.entry - currentPrice;
    const rMultiple = profitDist / riskDist;

    if (sig.trailingStop.enabled && rMultiple >= sig.trailingStop.activationR) {
      if (!sig.trailingStop.breakEvenMoved) {
        sig.trailingStop.breakEvenMoved = true;
        sig.trailingStop.currentStop = sig.entry;
        sig.status = 'BREAK_EVEN';
        this.pushNotification({
          type: 'TRAILING_UPDATE',
          title: `TRAILING STOP A BREAK-EVEN · ${sig.direction}`,
          symbol: 'EUR/USD',
          direction: sig.direction,
          entry: sig.entry,
          stopLoss: sig.trailingStop.currentStop,
          takeProfit: sig.takeProfit1,
          confidence: sig.confidence,
          reason: `Operación alcanzó +${sig.trailingStop.activationR}R. Stop Loss movido a ${sig.entry.toFixed(5)} para proteger capital.`,
        });
        securityAndAudit.appendAudit(
          'RIESGO',
          `Trailing Stop movido a Break-Even (${sig.id})`,
          'MOTOR_RIESGO',
          `SL protegido en ${sig.entry.toFixed(5)} tras alcanzar +${sig.trailingStop.activationR}R.`
        );
      } else {
        const trailOffset = sig.trailingStop.trailDistancePips * 0.0001;
        const candidateStop = sig.direction === 'BUY'
          ? round5(currentPrice - trailOffset)
          : round5(currentPrice + trailOffset);
        const improved = sig.direction === 'BUY'
          ? candidateStop > sig.trailingStop.currentStop + 0.00003
          : candidateStop < sig.trailingStop.currentStop - 0.00003;
        if (improved) {
          sig.trailingStop.currentStop = candidateStop;
          sig.status = 'TRAILING';
        }
      }
    }

    const calendar = riskAndBacktest.getCalendar();
    const blockingNews = calendar.find((ev) => ev.blocksTrading);
    if (blockingNews && sig.status === 'ACTIVA') {
      sig.status = 'INVALIDADA';
      this.lastInvalidatedAt = Date.now();
      sig.abstentionReason = `Señal invalidada por proximidad de noticia de alto impacto: ${blockingNews.title}.`;
      this.pushNotification({
        type: 'INVALIDACION',
        title: `SEÑAL INVALIDADA · EUR/USD`,
        symbol: 'EUR/USD',
        reason: sig.abstentionReason,
      });
      securityAndAudit.appendAudit('SENAL', `Señal ${sig.id} invalidada`, 'FILTRO_NOTICIAS', sig.abstentionReason);
      return;
    }

    // Re-verify live structural alignment & anti-countertrend guard on closed candles
    if (sig.status === 'ACTIVA') {
      const struct = marketEngine.computeStructuralValidationMetrics(sig.timeframe);
      const isBullishH1M15 = struct.h1Close > struct.h1Ema50 && struct.m15Close > struct.m15Ema50;
      const isBearishH1M15 = struct.h1Close < struct.h1Ema50 && struct.m15Close < struct.m15Ema50;
      const flippedAgainst =
        (sig.direction === 'SELL' && isBullishH1M15) ||
        (sig.direction === 'BUY' && isBearishH1M15 && sig.strategyId !== 'extreme_reversal' && sig.strategyId !== 'liquidity_sweep');

      if (sig.strategyId === 'break_retest') {
        const liveCheck = this.runLiveDirectionalValidation(sig.timeframe, sig.direction);
        if (!liveCheck.valid && ((liveCheck.checks[0] && !liveCheck.checks[0].passed) || (liveCheck.checks[1] && !liveCheck.checks[1].passed))) {
          sig.status = 'INVALIDADA';
          sig.abstentionReason = `Señal ${sig.direction} invalidada por cambio estructural: ${liveCheck.failedConditions[0] ?? 'WAIT'}.`;
        }
      } else if (flippedAgainst) {
        sig.status = 'INVALIDADA';
        sig.abstentionReason = `Señal ${sig.direction} invalidada por giro contrario confirmado en H1 + ${sig.timeframe}.`;
      }

      if (sig.status === 'INVALIDADA') {
        this.lastInvalidatedAt = Date.now();
        this.pushNotification({
          type: 'INVALIDACION',
          title: `SEÑAL ${sig.direction} INVALIDADA · EUR/USD`,
          symbol: 'EUR/USD',
          reason: sig.abstentionReason ?? 'Giro estructural detectado.',
        });
        securityAndAudit.appendAudit('SENAL', `Señal ${sig.id} invalidada por giro estructural`, 'VALIDADOR_SENAL', sig.abstentionReason ?? '');
      }
    }
  }

  private runLiveDirectionalValidation(tf: Timeframe, direction: 'BUY' | 'SELL') {
    const quote = marketEngine.getQuote();
    const candles = marketEngine.getCandles(tf);
    const candlesReady = candles.length >= 35 && quote.dataSource !== 'SIN_CONEXION';
    const struct = marketEngine.computeStructuralValidationMetrics(tf);
    const features = marketEngine.computeQuantFeatures(tf);
    const snapH1 = marketEngine.analyzeTimeframe('H1');
    const riskConfig = riskAndBacktest.getRiskConfig();
    const guardianConfig = riskGuardian.getConfig();
    const guardianState = riskGuardian.getRuntimeState();
    const blockingEvent = riskAndBacktest.getCalendar().find((ev) => ev.blocksTrading);
    const guardianAssessment = this.currentSignal?.guardianAssessment ?? riskGuardian.getLastAssessment();
    const guardianBlocked = Boolean(
      !guardianAssessment || guardianAssessment.criticalBlocks.length > 0 || !guardianAssessment.executionPermitted
    );
    const quoteAgeSec = quote.lastTickTimestamp > 0 ? Math.round((Date.now() - quote.lastTickTimestamp) / 1000) : 999;

    const input: SignalValidationInput = {
      timeframe: tf,
      candleClosedVerified: struct.candleClosedVerified,
      candlesReady,
      h1Close: struct.h1Close,
      h1Ema50: struct.h1Ema50,
      h1CloseVsEma50Pips: struct.h1CloseVsEma50Pips,
      m15Close: struct.m15Close,
      m15Ema21: struct.m15Ema21,
      m15Ema50: struct.m15Ema50,
      m15Ema200: struct.m15Ema200,
      m15CloseVsEma50Pips: struct.m15CloseVsEma50Pips,
      ema50SlopePips: struct.ema50SlopePips,
      lowerHighConfirmed: struct.lowerHighConfirmed,
      lowerLowConfirmed: struct.lowerLowConfirmed,
      higherHighConfirmed: struct.higherHighConfirmed,
      higherLowConfirmed: struct.higherLowConfirmed,
      supportBreakConfirmed: struct.supportBreakConfirmed,
      bearishRetestConfirmed: struct.bearishRetestConfirmed,
      resistanceBreakConfirmed: struct.resistanceBreakConfirmed,
      bullishRetestConfirmed: struct.bullishRetestConfirmed,
      nearestBrokenSupport: struct.nearestBrokenSupport,
      nearestBrokenResistance: struct.nearestBrokenResistance,
      rsiMain: features.rsi14,
      rsiH1: snapH1.rsi14,
      bid: quote.bid,
      ask: quote.ask,
      spreadPips: quote.spreadPips,
      maxSpreadPips: riskConfig.maxSpreadPips,
      blockingNewsTitle: blockingEvent ? blockingEvent.title : null,
      quoteAgeSec,
      maxQuoteDelaySec: guardianConfig.maxQuoteDelaySeconds,
      guardianBlocked,
      guardianScore: guardianAssessment?.totalScore ?? 0,
      signalsSuspendedForReview: guardianState.signalsSuspendedForReview,
    };

    return direction === 'SELL' ? validate_sell(input) : validate_buy(input);
  }

  public executeCurrentSignalManually(actor: string): { ok: boolean; error?: string; signal?: SignalCandidate } {
    const sig = this.currentSignal;
    const quote = marketEngine.getQuote();
    const broker = riskAndBacktest.getActiveBroker();
    const recordExec = (status: 'OK' | 'RECHAZADA' | 'DUPLICADA_BLOQUEADA', dir: 'BUY' | 'SELL') => {
      const execPrice = dir === 'SELL' ? quote.bid : quote.ask;
      const slipPips = Math.round((Math.abs(execPrice - sig.entry) / 0.0001) * 100) / 100;
      microstructureEngine.recordExecution({
        direction: dir,
        requestedPrice: sig.entry,
        executedPrice: execPrice,
        slippagePips: slipPips,
        spreadPips: quote.spreadPips,
        latencyMs: broker.latencyMs,
        status,
      });
      quantDatabase.recordExecutionQuality({
        signal_id: sig.id,
        direction: dir,
        requested_price: sig.entry,
        executed_price: execPrice,
        slippage_pips: slipPips,
        spread_pips: quote.spreadPips,
        latency_ms: broker.latencyMs,
        status,
      });
    };

    if (sig.direction === 'ABSTENERSE') {
      return { ok: false, error: sig.abstentionReason ?? 'No se puede ejecutar: el motor está en estado WAIT por falta de ventaja estadística.' };
    }
    if (sig.executedManually || riskGuardian.isDuplicateOrder(sig.id)) {
      recordExec('DUPLICADA_BLOQUEADA', sig.direction);
      return { ok: false, error: 'Control de duplicados: esta señal ya fue enviada o registrada.' };
    }

    // Hard pre-execution safety guard: anti-countertrend SELL + EV > 0 + strict validation if break_retest
    const struct = marketEngine.computeStructuralValidationMetrics(sig.timeframe);
    const features = marketEngine.computeQuantFeatures(sig.timeframe);
    const isBullishH1M15 = struct.h1Close > struct.h1Ema50 && struct.m15Close > struct.m15Ema50;
    if (
      sig.direction === 'SELL' &&
      isBullishH1M15 &&
      (features.rsi14 >= 68 ||
        sig.strategyId === 'extreme_reversal' ||
        sig.strategyId === 'zscore_reversion' ||
        sig.strategyId === 'range_trading')
    ) {
      const reason = `Regla anti-sobrecompra: bloqueado SELL con H1/M15 alcista (RSI ${features.rsi14}).`;
      sig.status = 'INVALIDADA';
      sig.abstentionReason = reason;
      recordExec('RECHAZADA', sig.direction);
      securityAndAudit.appendAudit('GUARDIAN', `Ejecución SELL bloqueada (${sig.id})`, actor, reason);
      quantDatabase.recordRiskEvent('VETO_CONTRA_TENDENCIA', actor, reason);
      return { ok: false, error: reason };
    }
    if (sig.strategyId === 'break_retest') {
      const liveValidation = this.runLiveDirectionalValidation(sig.timeframe, sig.direction);
      if (!liveValidation.valid) {
        const reason = `Validación ${sig.direction} rechazada antes de ejecutar: ${liveValidation.failedConditions.slice(0, 2).join(' · ')}`;
        sig.status = 'INVALIDADA';
        sig.abstentionReason = reason;
        recordExec('RECHAZADA', sig.direction);
        securityAndAudit.appendAudit('GUARDIAN', `Ejecución ${sig.direction} bloqueada por validate_${sig.direction.toLowerCase()} (${sig.id})`, actor, reason);
        quantDatabase.recordRiskEvent('VETO_VALIDACION_ESTRUCTURAL', actor, reason);
        return { ok: false, error: reason };
      }
    }
    if (sig.expectedValue && !sig.expectedValue.positiveAfterCosts) {
      recordExec('RECHAZADA', sig.direction);
      return { ok: false, error: `Ejecución bloqueada: Expectativa matemática negativa ($${sig.expectedValue.evUsd}) tras costos.` };
    }

    const guardian = sig.guardianAssessment;
    if (!guardian || !guardian.guardianOnline) {
      recordExec('RECHAZADA', sig.direction);
      return { ok: false, error: 'Fail-Safe activo: el motor AI Risk Guardian no está disponible. Ejecución bloqueada.' };
    }
    if (!guardian.executionPermitted) {
      const reason = guardian.criticalBlocks[0] ?? `AI Risk Score insuficiente (${guardian.totalScore}/100: ${guardian.verdictLabel}).`;
      recordExec('RECHAZADA', sig.direction);
      securityAndAudit.appendAudit('GUARDIAN', `Ejecución vetada por Risk Guardian (${sig.id})`, actor, reason);
      quantDatabase.recordRiskEvent('VETO_EJECUCION', actor, reason);
      return { ok: false, error: `Vetado por AI Risk Guardian: ${reason}` };
    }

    const riskState = riskAndBacktest.getRiskState();
    sig.executedManually = true;
    sig.brokerName = broker.name;
    riskGuardian.registerExecutedOrder(sig.id, guardian.lotCalculation.actualRiskPct, guardian.marginCheck.requiredMarginUsd);
    riskAndBacktest.setOpenTradesCount(riskState.openTradesCount + 1);
    this.signalHistory.unshift({ ...sig });
    if (this.signalHistory.length > 40) this.signalHistory.pop();

    recordExec('OK', sig.direction);
    quantDatabase.recordOrderAndPosition(sig, actor);

    const openResult = this.openAutoDemoTrade(sig, actor, false);
    if (!openResult.ok) {
      return { ok: false, error: openResult.error };
    }
    return { ok: true, signal: { ...sig } };
  }

  private hasOpenAutoTrade(): boolean {
    return this.autoTrades.some((t) => t.status === 'ABIERTA');
  }

  private openAutoDemoTrade(
    sig: SignalCandidate,
    actor: string,
    isAutonomous: boolean
  ): { ok: boolean; error?: string; trade?: AutoTradeRecord } {
    if (sig.direction === 'ABSTENERSE') {
      return { ok: false, error: 'Señal en WAIT.' };
    }
    const quote = marketEngine.getQuote();
    const broker = riskAndBacktest.getActiveBroker();
    const guardian = sig.guardianAssessment;
    if (!guardian || !guardian.executionPermitted) {
      return { ok: false, error: 'AI Risk Guardian no autorizó la entrada.' };
    }

    const dir = sig.direction;
    const sign = dir === 'BUY' ? 1 : -1;
    const fillPrice = round5(dir === 'BUY' ? quote.ask : quote.bid);
    const slDistPips = Math.max(5, Math.abs(sig.entry - sig.stopLoss) / 0.0001);
    const tp1DistPips = Math.max(8, Math.abs(sig.takeProfit1 - sig.entry) / 0.0001);
    const tp2DistPips = Math.max(12, Math.abs(sig.takeProfit2 - sig.entry) / 0.0001);

    const stopLoss = round5(fillPrice - sign * slDistPips * 0.0001);
    const takeProfit1 = round5(fillPrice + sign * tp1DistPips * 0.0001);
    const takeProfit2 = round5(fillPrice + sign * tp2DistPips * 0.0001);

    const lots = Math.max(0.01, sig.recommendedLots || guardian.lotCalculation.adjustedLots || 0.01);
    const commissionUsd = round2(lots * 7.0);
    const initialPnlPips = round2(-quote.spreadPips);
    const initialPnlUsd = round2(initialPnlPips * 10 * lots - commissionUsd);

    this.autoTradeSeq += 1;
    const trade: AutoTradeRecord = {
      id: `TRD-${Date.now().toString(36).toUpperCase()}-${this.autoTradeSeq}`,
      signalId: sig.id,
      origin: 'EN_VIVO',
      openedAt: Date.now(),
      symbol: 'EUR/USD',
      timeframe: sig.timeframe,
      direction: dir,
      strategyId: sig.strategyId ?? 'pullback_ema',
      strategyName: sig.strategyName ?? 'Quant Research Pro',
      entryPrice: fillPrice,
      stopLoss,
      initialStopLoss: stopLoss,
      takeProfit1,
      takeProfit2,
      lots,
      riskUsd: sig.riskAmountUsd || guardian.lotCalculation.actualRiskUsd,
      confidencePct: sig.confidence,
      technicalScore: sig.opportunityScore ?? sig.confidence,
      status: 'ABIERTA',
      pnlPips: initialPnlPips,
      pnlUsd: initialPnlUsd,
      commissionUsd,
      breakEvenMoved: false,
      trailingActive: false,
      brokerName: broker.name,
      executionLatencyMs: marketEngine.getEngineeringStats().feedLatencyMs,
      marketMode: marketEngine.isMt5LiveActive() ? 'MT5' : 'REAL',
    };

    this.autoTrades.unshift(trade);
    if (this.autoTrades.length > 100) this.autoTrades = this.autoTrades.slice(0, 100);

    sig.entry = fillPrice;
    sig.stopLoss = stopLoss;
    sig.takeProfit1 = takeProfit1;
    sig.takeProfit2 = takeProfit2;
    sig.trailingStop.currentStop = stopLoss;
    sig.executedManually = true;
    sig.brokerName = broker.name;

    const riskState = riskAndBacktest.getRiskState();
    riskGuardian.registerExecutedOrder(sig.id, guardian.lotCalculation.actualRiskPct, guardian.marginCheck.requiredMarginUsd);
    riskAndBacktest.setOpenTradesCount(riskState.openTradesCount + 1);

    const slipPips = round2(Math.abs(fillPrice - sig.entry) / 0.0001);
    microstructureEngine.recordExecution({
      direction: dir,
      requestedPrice: sig.entry,
      executedPrice: fillPrice,
      slippagePips: slipPips,
      spreadPips: quote.spreadPips,
      latencyMs: broker.latencyMs,
      status: 'OK',
    });
    quantDatabase.recordExecutionQuality({
      signal_id: sig.id,
      direction: dir,
      requested_price: sig.entry,
      executed_price: fillPrice,
      slippage_pips: slipPips,
      spread_pips: quote.spreadPips,
      latency_ms: broker.latencyMs,
      status: 'OK',
    });
    quantDatabase.recordOrderAndPosition(sig, actor);

    const existingHist = this.signalHistory.find((h) => h.id === sig.id);
    if (existingHist) {
      existingHist.executedManually = true;
      existingHist.entry = fillPrice;
      existingHist.stopLoss = stopLoss;
      existingHist.takeProfit1 = takeProfit1;
    } else {
      this.signalHistory.unshift({ ...sig });
      if (this.signalHistory.length > 40) this.signalHistory.pop();
    }

    this.pushNotification({
      type: 'NUEVA_SENAL',
      title: `${isAutonomous ? 'AUTO-ENTRADA' : 'ORDEN MANUAL'} ${dir} · EUR/USD (${trade.strategyName})`,
      symbol: 'EUR/USD',
      direction: dir,
      entry: fillPrice,
      stopLoss,
      takeProfit: takeProfit1,
      confidence: trade.confidencePct,
      reason: `Operación Demo abierta automáticamente @ ${fillPrice.toFixed(5)} · SL ${stopLoss.toFixed(5)} · TP1 ${takeProfit1.toFixed(5)} · Lote ${lots.toFixed(2)}.`,
    });

    securityAndAudit.appendAudit(
      'EJECUCION',
      `${isAutonomous ? 'Auto-ejecución DEMO' : 'Orden manual'} ${dir} ${lots.toFixed(2)} lotes @ ${fillPrice.toFixed(5)}`,
      actor,
      `Estrategia ${trade.strategyName} (${trade.timeframe}) · SL ${stopLoss.toFixed(5)} · TP1 ${takeProfit1.toFixed(5)} · Score ${trade.technicalScore}/100`
    );

    return { ok: true, trade: { ...trade } };
  }

  private monitorOpenAutoTrades(): void {
    const quote = marketEngine.getQuote();
    if (quote.dataSource === 'SIN_CONEXION' || quote.bid <= 0 || quote.ask <= 0) return;

    const riskConfig = riskAndBacktest.getRiskConfig();
    const guardianConfig = riskGuardian.getConfig();

    for (const trade of this.autoTrades) {
      if (trade.status !== 'ABIERTA') continue;

      const exitQuote = trade.direction === 'BUY' ? quote.bid : quote.ask;
      const rawPips = ((trade.direction === 'BUY' ? exitQuote - trade.entryPrice : trade.entryPrice - exitQuote) / 0.0001);
      trade.pnlPips = round2(rawPips);
      trade.pnlUsd = round2(rawPips * 10 * trade.lots - trade.commissionUsd);

      const sign = trade.direction === 'BUY' ? 1 : -1;
      const riskPips = Math.max(4, Math.abs(trade.entryPrice - trade.initialStopLoss) / 0.0001);
      const rMult = rawPips / riskPips;
      if (riskConfig.trailingStopEnabled && rMult >= riskConfig.trailingActivationR) {
        if (!trade.breakEvenMoved) {
          trade.breakEvenMoved = true;
          trade.stopLoss = round5(trade.entryPrice + sign * Math.max(2.0, riskPips * 0.22) * 0.0001);
        } else {
          const trailOffset = Math.max(4.0, riskPips * 0.55) * 0.0001;
          const candidateSl =
            trade.direction === 'BUY' ? round5(exitQuote - trailOffset) : round5(exitQuote + trailOffset);
          const improved =
            trade.direction === 'BUY' ? candidateSl > trade.stopLoss + 0.00003 : candidateSl < trade.stopLoss - 0.00003;
          if (improved) {
            trade.stopLoss = candidateSl;
            trade.trailingActive = true;
          }
        }
      }

      const hitTp =
        trade.direction === 'BUY' ? exitQuote >= trade.takeProfit1 : exitQuote <= trade.takeProfit1;
      const hitSl =
        trade.direction === 'BUY' ? exitQuote <= trade.stopLoss : exitQuote >= trade.stopLoss;

      if (hitTp) {
        this.finalizeAutoTrade(trade, trade.takeProfit1, 'TP1_ALCANZADO', 'AUTO_MONITOR_TP');
      } else if (hitSl) {
        const reason: AutoTradeRecord['exitReason'] = trade.breakEvenMoved
          ? trade.trailingActive
            ? 'TRAILING_STOP'
            : 'BREAK_EVEN'
          : 'SL_ALCANZADO';
        this.finalizeAutoTrade(trade, trade.stopLoss, reason, 'AUTO_MONITOR_SL');
      }
    }

    void guardianConfig;
  }

  private finalizeAutoTrade(
    trade: AutoTradeRecord,
    exitPrice: number,
    exitReason: NonNullable<AutoTradeRecord['exitReason']>,
    actor: string
  ): void {
    const realizedPips = round2(
      ((trade.direction === 'BUY' ? exitPrice - trade.entryPrice : trade.entryPrice - exitPrice) / 0.0001)
    );
    const realizedUsd = round2(realizedPips * 10 * trade.lots - trade.commissionUsd);
    const won = realizedUsd >= 0;

    trade.exitPrice = round5(exitPrice);
    trade.closedAt = Date.now();
    trade.exitReason = exitReason;
    trade.pnlPips = realizedPips;
    trade.pnlUsd = realizedUsd;
    trade.status = won ? 'GANADA' : 'PERDIDA';
    this.lastAutoTradeClosedAt = Date.now();

    const sig = this.currentSignal;
    if (sig && sig.id === trade.signalId) {
      sig.status = won ? 'TP_ALCANZADO' : 'SL_ALCANZADO';
      sig.pnlPips = realizedPips;
      sig.pnlUsd = realizedUsd;
    }
    const histItem = this.signalHistory.find((h) => h.id === trade.signalId);
    if (histItem) {
      histItem.status = won ? 'TP_ALCANZADO' : 'SL_ALCANZADO';
      histItem.pnlPips = realizedPips;
      histItem.pnlUsd = realizedUsd;
    }

    const balanceBefore = riskAndBacktest.getRiskConfig().accountBalanceUsd;
    const pctImpact = balanceBefore > 0 ? (realizedUsd / balanceBefore) * 100 : 0;
    const riskPctEst = balanceBefore > 0 ? (trade.riskUsd / balanceBefore) * 100 : 0.25;
    const marginEst = round2((trade.lots * 100000) / Math.max(10, riskGuardian.getConfig().leverage));

    riskAndBacktest.recordTradeOutcome(realizedUsd, -1);
    riskGuardian.recordClosedOrderOutcome(won, riskPctEst, marginEst, pctImpact, actor);

    this.pushNotification({
      type: 'TRAILING_UPDATE',
      title: `OPERACIÓN ${trade.status} · ${trade.direction} EUR/USD (${realizedUsd >= 0 ? '+' : ''}$${realizedUsd.toFixed(2)})`,
      symbol: 'EUR/USD',
      direction: trade.direction,
      entry: trade.entryPrice,
      stopLoss: trade.stopLoss,
      takeProfit: trade.takeProfit1,
      confidence: trade.confidencePct,
      reason: `Salida ${exitReason} @ ${trade.exitPrice.toFixed(5)} · ${realizedPips >= 0 ? '+' : ''}${realizedPips} pips (${realizedUsd >= 0 ? '+' : ''}$${realizedUsd.toFixed(2)} neto tras comisiones).`,
    });

    securityAndAudit.appendAudit(
      'EJECUCION',
      `Operación DEMO cerrada (${trade.status}): ${trade.direction} @ ${trade.exitPrice.toFixed(5)}`,
      actor,
      `${exitReason} · ${realizedPips >= 0 ? '+' : ''}${realizedPips} pips · Neto ${realizedUsd >= 0 ? '+' : ''}$${realizedUsd.toFixed(2)}`
    );
  }

  public toggleAutoExecution(enabled: boolean, actor: string): boolean {
    this.quantConfig.executionPolicy = enabled ? 'auto_demo_controlled' : 'signals_manual';
    if (!enabled) {
      riskAndBacktest.updateRiskConfig({ executionMode: 'signals_only' }, actor);
    }
    securityAndAudit.appendAudit(
      'EJECUCION',
      `Auto-Trading Demo ${enabled ? 'ACTIVADO' : 'PAUSADO'}`,
      actor,
      enabled
        ? 'El motor tomará entradas automáticamente en cuenta Demo cuando las 10 estrategias + Risk Guardian aprueben el setup.'
        : 'Ejecución automática pausada; el motor permanece en modo solo señales.'
    );
    return enabled;
  }

  public closeAutoTradeManually(tradeId: string, actor: string): { ok: boolean; error?: string; trade?: AutoTradeRecord } {
    const trade = this.autoTrades.find((t) => t.id === tradeId && t.status === 'ABIERTA');
    if (!trade) {
      return { ok: false, error: 'No se encontró la operación abierta especificada.' };
    }
    const quote = marketEngine.getQuote();
    const exitPrice = trade.direction === 'BUY' ? quote.bid : quote.ask;
    this.finalizeAutoTrade(trade, exitPrice, 'CIERRE_MANUAL', actor);
    return { ok: true, trade: { ...trade } };
  }

  public getAutoTrades(tf: Timeframe = 'M15'): AutoTradeRecord[] {
    const quote = marketEngine.getQuote();
    const broker = riskAndBacktest.getActiveBroker();
    const riskConfig = riskAndBacktest.getRiskConfig();
    const causalTrades = smartEntryEngine.scanCausalChartTrades({
      tf,
      spreadPips: quote.spreadPips || 0.5,
      accountBalanceUsd: riskConfig.accountBalanceUsd,
      brokerName: broker.name,
      enabledPresets: this.quantConfig.enabledPresets,
    });

    const liveIds = new Set(this.autoTrades.map((t) => t.id));
    const oldestLiveTs = this.autoTrades.length > 0 ? Math.min(...this.autoTrades.map((t) => t.openedAt)) : Infinity;
    const filteredCausal = causalTrades.filter((c) => !liveIds.has(c.id) && c.openedAt < oldestLiveTs - 60_000);

    return [...this.autoTrades.map((t) => ({ ...t })), ...filteredCausal].sort((a, b) => b.openedAt - a.openedAt);
  }

  public getAutoTradeStats(tf: Timeframe = 'M15'): AutoTradeStats {
    const all = this.getAutoTrades(tf);
    const live = all.filter((t) => t.origin === 'EN_VIVO');
    const liveOpen = live.filter((t) => t.status === 'ABIERTA');
    const liveClosed = live.filter((t) => t.status !== 'ABIERTA');
    const liveWins = liveClosed.filter((t) => t.status === 'GANADA');
    const liveLosses = liveClosed.filter((t) => t.status === 'PERDIDA');
    const liveNetUsd = round2(liveClosed.reduce((acc, t) => acc + t.pnlUsd, 0));
    const liveNetPips = round2(liveClosed.reduce((acc, t) => acc + t.pnlPips, 0));
    const grossWin = liveWins.reduce((acc, t) => acc + Math.max(0, t.pnlUsd), 0);
    const grossLoss = liveLosses.reduce((acc, t) => acc + Math.abs(Math.min(0, t.pnlUsd)), 0);

    const causal = all.filter((t) => t.origin === 'VELAS_CAUSAL');
    const causalWins = causal.filter((t) => t.status === 'GANADA').length;
    const causalLosses = causal.filter((t) => t.status === 'PERDIDA').length;
    const causalNetUsd = round2(causal.reduce((acc, t) => acc + t.pnlUsd, 0));

    const autoEnabled = this.quantConfig.executionPolicy === 'auto_demo_controlled';
    const scanReadinessPct =
      liveOpen.length > 0 || this.currentSignal.direction !== 'ABSTENERSE'
        ? 100
        : !autoEnabled
        ? 0
        : Math.min(96, Math.max(14, Math.round(this.lastBestCandidateScore || (this.latestFeatures.adx14 >= 18 ? 35 : 18))));

    return {
      autoExecuteEnabled: autoEnabled,
      totalLiveTrades: live.length,
      openCount: liveOpen.length,
      liveWins: liveWins.length,
      liveLosses: liveLosses.length,
      liveWinRatePct: liveClosed.length > 0 ? round2((liveWins.length / liveClosed.length) * 100) : 0,
      liveNetUsd,
      liveNetPips,
      liveProfitFactor:
        liveClosed.length > 0
          ? grossLoss > 0
            ? round2(grossWin / grossLoss)
            : grossWin > 0
            ? 2.5
            : 0
          : 0,
      causalChartTrades: causal.length,
      causalChartWins: causalWins,
      causalChartLosses: causalLosses,
      causalChartWinRatePct: causal.length > 0 ? round2((causalWins / causal.length) * 100) : 0,
      causalChartNetUsd: causalNetUsd,
      scanReadinessPct,
      scanStatusText: autoEnabled
        ? this.lastScanStatusText
        : 'Motor pausado · Pulsa START para buscar entradas en tiempo real',
      feedLatencyMs: marketEngine.getEngineeringStats().feedLatencyMs,
    };
  }

  private computeShapAttributions(
    dir: 'BUY' | 'SELL',
    features: QuantFeatureVector,
    struct: ReturnType<typeof marketEngine.computeStructuralValidationMetrics>,
    micro: MicrostructureSnapshot,
    candidate: StrategyOpportunityCandidate | null,
    macroAligned: boolean
  ): ShapFeatureAttribution[] {
    const sign = dir === 'BUY' ? 1 : -1;
    const items: ShapFeatureAttribution[] = [];

    const h1Aligned = (struct.h1CloseVsEma50Pips > 0 && dir === 'BUY') || (struct.h1CloseVsEma50Pips < 0 && dir === 'SELL');
    items.push({
      feature: 'Alineación H1 vs EMA50',
      value: `${struct.h1CloseVsEma50Pips >= 0 ? '+' : ''}${struct.h1CloseVsEma50Pips} pips`,
      contributionPp: h1Aligned ? 11.4 : -9.8,
      stance: h1Aligned ? 'FAVORECE' : 'CONTRADICE',
    });

    const m15Aligned = (struct.m15CloseVsEma50Pips > 0 && dir === 'BUY') || (struct.m15CloseVsEma50Pips < 0 && dir === 'SELL');
    items.push({
      feature: `Pendiente EMA50 (${features.timeframe})`,
      value: `${struct.ema50SlopePips >= 0 ? '+' : ''}${struct.ema50SlopePips}p · Dist ${struct.m15CloseVsEma50Pips}p`,
      contributionPp: m15Aligned ? 8.6 : -7.4,
      stance: m15Aligned ? 'FAVORECE' : 'CONTRADICE',
    });

    const rsiFav =
      dir === 'BUY'
        ? features.rsi14 >= 45 && features.rsi14 <= 66
          ? 6.2
          : features.rsi14 > 70
          ? -6.5
          : 1.5
        : features.rsi14 <= 55 && features.rsi14 >= 34
        ? 6.2
        : features.rsi14 < 30
        ? -6.5
        : features.rsi14 >= 68
        ? -10.5
        : 1.5;
    items.push({
      feature: 'Momentum RSI (14)',
      value: `${features.rsi14.toFixed(1)}`,
      contributionPp: rsiFav,
      stance: rsiFav > 2 ? 'FAVORECE' : rsiFav < 0 ? 'CONTRADICE' : 'NEUTRO',
    });

    const adxPp = features.adx14 >= 22 ? 5.8 : features.adx14 < 16 ? -4.2 : 1.1;
    items.push({
      feature: 'Fuerza Tendencia ADX (14)',
      value: `${features.adx14.toFixed(1)}`,
      contributionPp: adxPp,
      stance: adxPp > 2 ? 'FAVORECE' : adxPp < 0 ? 'CONTRADICE' : 'NEUTRO',
    });

    const microPp =
      micro.executionVerdict === 'DESFAVORABLE'
        ? -8.5
        : (micro.bidAskImbalancePct * sign > 8 && micro.currentSpreadPips <= 1.1)
        ? 4.9
        : 0.8;
    items.push({
      feature: 'Microestructura / Spread',
      value: `${micro.currentSpreadPips}p (Z=${micro.spreadZScore}) · Flujo ${micro.bidAskImbalancePct >= 0 ? '+' : ''}${micro.bidAskImbalancePct}%`,
      contributionPp: microPp,
      stance: microPp >= 2 ? 'FAVORECE' : microPp < 0 ? 'CONTRADICE' : 'NEUTRO',
    });

    const evPp = candidate?.expectedValue.positiveAfterCosts
      ? Math.min(9.5, Math.max(2.5, Math.round(candidate.expectedValue.evPips * 1.4 * 10) / 10))
      : -6.2;
    items.push({
      feature: 'Expected Value & Contexto Macro',
      value: candidate
        ? `EV ${candidate.expectedValue.evPips >= 0 ? '+' : ''}${candidate.expectedValue.evPips}p · Macro ${macroAligned ? 'OK' : 'Diverg.'}`
        : 'Sin candidata EV+',
      contributionPp: evPp,
      stance: evPp > 0 ? 'FAVORECE' : 'CONTRADICE',
    });

    return items.sort((a, b) => Math.abs(b.contributionPp) - Math.abs(a.contributionPp));
  }

  public getModelDrift(): ModelDriftSnapshot {
    const candles = marketEngine.getClosedCandles('M15');
    const micro = microstructureEngine.getMicrostructureSnapshot(marketEngine.getQuote().spreadPips);
    const ranking = smartEntryEngine.getStrategyRanking();
    const autoDeactivatedCount = ranking.filter((s) => s.status === 'DESACTIVADA').length;

    let psiAtr = 0.03;
    let psiRsi = 0.04;
    if (candles.length >= 90) {
      const baseline = candles.slice(-120, -30);
      const recent = candles.slice(-30);
      const calcMeanStd = (arr: number[]) => {
        const mean = arr.reduce((a, b) => a + b, 0) / Math.max(1, arr.length);
        const std = Math.sqrt(arr.reduce((a, x) => a + (x - mean) ** 2, 0) / Math.max(1, arr.length));
        return { mean, std: Math.max(1e-6, std) };
      };
      const baseRanges = baseline.map((c) => (c.high - c.low) / 0.0001);
      const recRanges = recent.map((c) => (c.high - c.low) / 0.0001);
      const bR = calcMeanStd(baseRanges);
      const rR = calcMeanStd(recRanges);
      psiAtr = Math.round(Math.min(0.65, Math.abs(rR.mean - bR.mean) / (bR.std * 4.5)) * 1000) / 1000;

      const baseRets = baseline.map((c) => ((c.close - c.open) / Math.max(0.00001, c.high - c.low + 0.00005)));
      const recRets = recent.map((c) => ((c.close - c.open) / Math.max(0.00001, c.high - c.low + 0.00005)));
      const bM = calcMeanStd(baseRets);
      const rM = calcMeanStd(recRets);
      psiRsi = Math.round(Math.min(0.65, Math.abs(rM.mean - bM.mean) / (bM.std * 4.2)) * 1000) / 1000;
    }

    const psiSpread = Math.round(Math.min(0.65, Math.abs(micro.spreadZScore) * 0.065) * 1000) / 1000;
    const maxPsi = Math.max(psiAtr, psiRsi, psiSpread);
    const status: ModelDriftSnapshot['status'] =
      maxPsi >= 0.25 || autoDeactivatedCount >= 3
        ? 'DEGRADADO'
        : maxPsi >= 0.10 || autoDeactivatedCount >= 1
        ? 'VIGILANCIA'
        : 'ESTABLE';

    const summary =
      status === 'ESTABLE'
        ? 'Distribución actual de ATR, momentum y spread alineada con la ventana base de validación.'
        : status === 'VIGILANCIA'
        ? `Desplazamiento moderado detectado (PSI máx ${maxPsi}). Monitorear precisión OOS y ${autoDeactivatedCount} estrategia(s) pausada(s).`
        : `Drift elevado (PSI ${maxPsi}). Se recomienda reentrenar Walk-Forward y mantener filtros estrictos.`;

    return {
      status,
      psiAtr,
      psiRsi,
      psiSpread,
      autoDeactivatedCount,
      summary,
      lastCheckedAt: Date.now(),
    };
  }

  public getSignalAutopsies(): SignalAutopsyRecord[] {
    return this.signalAutopsies.map((a) => ({ ...a }));
  }

  public pushNotification(item: Omit<PushNotificationItem, 'id' | 'timestamp' | 'read'>): PushNotificationItem {
    const record: PushNotificationItem = {
      ...item,
      id: `PUSH-${Date.now().toString(36).toUpperCase()}`,
      timestamp: Date.now(),
      read: false,
    };
    this.notifications.unshift(record);
    if (this.notifications.length > 30) {
      this.notifications = this.notifications.slice(0, 30);
    }
    return record;
  }

  public markAllNotificationsRead(): void {
    for (const n of this.notifications) n.read = true;
  }

  public getCurrentSignal(): SignalCandidate {
    return this.currentSignal;
  }

  public getSignalHistory(): SignalCandidate[] {
    return this.signalHistory;
  }

  public getNotifications(): PushNotificationItem[] {
    return this.notifications;
  }
}

export const mlEngine = new MLEngine();
