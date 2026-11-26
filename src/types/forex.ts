export type Timeframe = 'M1' | 'M5' | 'M15' | 'M30' | 'H1' | 'H4' | 'D1';

export type RiskProfile = 'conservador' | 'moderado' | 'agresivo';

export type SignalDirection = 'BUY' | 'SELL' | 'ABSTENERSE';

export type MarketRegime =
  | 'Tendencia Alcista'
  | 'Tendencia Bajista'
  | 'Rango / Lateral'
  | 'Volatilidad Errática';

export type ExecutionMode = 'signals_only' | 'manual_confirmed';

export type ProtectionLevel = 'NIVEL_1_NORMAL' | 'NIVEL_2_PREVENTIVO' | 'NIVEL_3_EMERGENCIA';

export type GuardianAutonomyMode = 'autonoma' | 'manual' | 'hibrido';

export type EmergencyActionMode = 'block_and_notify' | 'block_and_manage' | 'block_and_close_request';

export type GuardianVerdict =
  | 'APTA_EVALUACION'
  | 'CONFIRMACION_ADICIONAL'
  | 'NO_EJECUTAR'
  | 'RECHAZAR'
  | 'BLOQUEO_CRITICO';

export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface OrderBlock {
  id: string;
  type: 'bullish' | 'bearish';
  high: number;
  low: number;
  time: number;
  mitigated: boolean;
  strength: number;
}

export interface FairValueGap {
  id: string;
  type: 'bullish' | 'bearish';
  top: number;
  bottom: number;
  time: number;
  filled: boolean;
}

export interface LiquidityZone {
  id: string;
  type: 'BSL' | 'SSL';
  price: number;
  swept: boolean;
  label: string;
}

export interface StructureEvent {
  id: string;
  type: 'BOS' | 'CHoCH' | 'SWEEP' | 'RETEST';
  direction: 'bullish' | 'bearish';
  price: number;
  time: number;
  label: string;
}

export interface CandlePattern {
  name: string;
  bias: 'alcista' | 'bajista' | 'neutral';
  time: number;
  confidence: number;
}

export interface TechnicalSnapshot {
  timeframe: Timeframe;
  trend: 'ALCISTA' | 'BAJISTA' | 'LATERAL';
  ema20: number;
  ema50: number;
  ema200: number;
  rsi14: number;
  macdLine: number;
  macdSignal: number;
  macdHistogram: number;
  atr14Pips: number;
  supports: number[];
  resistances: number[];
  orderBlocks: OrderBlock[];
  fvgs: FairValueGap[];
  liquidityZones: LiquidityZone[];
  structureEvents: StructureEvent[];
  patterns: CandlePattern[];
  momentumScore: number;
}

export interface ModelVote {
  id: string;
  name: string;
  role: string;
  prediction: 'BUY' | 'SELL' | 'NEUTRAL';
  probability: number;
  weight: number;
  featureHighlights: string[];
}

export interface QualityFilterCheck {
  id: string;
  name: string;
  passed: boolean;
  detail: string;
}

export interface RiskScoreCategory {
  id: string;
  label: string;
  score: number;
  maxScore: number;
  detail: string;
  criticalFailure: boolean;
}

export interface MarginCheckResult {
  leverage: number;
  requiredMarginUsd: number;
  freeMarginUsd: number;
  projectedMarginLevelPct: number;
  minSafeMarginLevelPct: number;
  effectiveLeverage: number;
  openExposurePct: number;
  maxStopLossImpactUsd: number;
  passed: boolean;
}

export interface LotCalculationDetail {
  capitalUsd: number;
  riskPct: number;
  riskUsd: number;
  slPips: number;
  pipValuePerLotUsd: number;
  rawLots: number;
  brokerMinLot: number;
  brokerLotStep: number;
  adjustedLots: number;
  actualRiskUsd: number;
  actualRiskPct: number;
  estimatedSpreadCommissionUsd: number;
  rejectedForMinLotRisk: boolean;
}

export interface AISafetyControl {
  id: string;
  name: string;
  status: 'OK' | 'ALERTA' | 'BLOQUEO';
  metric: string;
  detail: string;
}

export interface TechnicalSafetyControl {
  id: string;
  name: string;
  status: 'OPERATIVO' | 'DEGRADADO' | 'FALLO';
  detail: string;
  lastChecked: number;
}

export interface RiskGuardianAssessment {
  timestamp: number;
  guardianOnline: boolean;
  protectionLevel: ProtectionLevel;
  totalScore: number; // 0 - 100
  verdict: GuardianVerdict;
  verdictLabel: string;
  executionPermitted: boolean;
  criticalBlocks: string[];
  warnings: string[];
  categories: RiskScoreCategory[];
  lotCalculation: LotCalculationDetail;
  marginCheck: MarginCheckResult;
  aiSafetyControls: AISafetyControl[];
  technicalControls: TechnicalSafetyControl[];
  blackSwanDetected: boolean;
  blackSwanReason: string | null;
  overtradingBlocked: boolean;
  overtradingReason: string | null;
  cooldownRemainingMinutes: number;
  staleDataSeconds: number;
}

export interface GuardianConfig {
  accountType: 'DEMO' | 'REAL_SIN_AUTO';
  autonomyMode: GuardianAutonomyMode;
  emergencyAction: EmergencyActionMode;
  standardRiskPct: number; // 0.25%
  maxRiskPerTradePct: number; // 0.50%
  maxDailyLossPct: number; // 1.00%
  maxWeeklyLossPct: number; // 3.00%
  maxTotalDrawdownPct: number; // 5.00%
  maxConcurrentTrades: number; // 1
  maxOpenExposurePct: number; // 0.50%
  maxDailyTrades: number; // 5
  maxConsecutiveLossesPause: number; // 2
  maxConsecutiveLossesLock: number; // 3
  cooldownMinutesAfterLosses: number; // 30
  antiMartingaleLocked: boolean;
  maxSpreadPips: number; // 1.5
  maxSlippagePips: number; // 0.5
  newsBlockMinutes: number; // 15
  leverage: number; // 30
  minMarginLevelPct: number; // 250%
  minBrokerLot: number; // 0.01
  lotStep: number; // 0.01
  requireServerSideStopLoss: boolean;
  avoidLowLiquiditySessions: boolean;
  maxQuoteDelaySeconds: number; // 8
}

export interface LossAuditSubmission {
  timeframeUsed: Timeframe;
  signalOrigin: 'mt5_indicator' | 'python_ai' | 'chatgpt' | 'other';
  hadSlTp: 'both' | 'sl_only' | 'none';
  priorBalanceUsd: number;
  submittedAt: number;
  notes: string;
}

export interface ReportedTradeAuditItem {
  id: string;
  direction: 'SELL' | 'BUY';
  lots: number;
  entry: number;
  exit: number;
  pipsAgainst: number;
  pnlUsd: number;
  timestampLabel: string;
  rootCause: string;
}

export interface GuardianRuntimeState {
  killSwitchActive: boolean;
  killSwitchReason: string | null;
  guardianHealthy: boolean;
  lastHeartbeatAt: number;
  dailyTradesCount: number;
  weeklyPnlPct: number;
  consecutiveLosses: number;
  cooldownUntil: number;
  openExposurePct: number;
  usedMarginUsd: number;
  lastBackupAt: number;
  pendingEmergencyCloseApproval: boolean;
  preventiveRiskReductionActive: boolean;
  effectiveRiskPct: number;
  signalsSuspendedForReview: boolean;
  suspensionReason: string | null;
  reactivationValidationPassed: boolean;
  lastLossAudit: LossAuditSubmission | null;
}

export interface SignalValidationCheck {
  key: string;
  label: string;
  passed: boolean;
  expected: string;
  actual: string;
}

export interface SignalValidationReport {
  evaluatedFor: 'BUY' | 'SELL' | 'NONE';
  decision: 'BUY_CANDIDATE' | 'SELL_CANDIDATE' | 'WAIT';
  candleClosedVerified: boolean;
  ema50SlopePips: number;
  h1CloseVsEma50Pips: number;
  m15CloseVsEma50Pips: number;
  structureSummary: string;
  failedConditions: string[];
  checks: SignalValidationCheck[];
}

export type StrategyId =
  | 'momentum_scalp'
  | 'pullback_ema'
  | 'time_series_momentum'
  | 'donchian_breakout'
  | 'zscore_reversion'
  | 'failed_breakout'
  | 'volatility_expansion'
  | 'breakout_sr'
  | 'break_retest'
  | 'extreme_reversal'
  | 'liquidity_sweep'
  | 'trend_continuation'
  | 'range_trading';

export type AdaptiveRegimeKey = 'TENDENCIA' | 'LATERAL' | 'ALTA_VOLATILIDAD' | 'TRANSICION';

export type OpportunityTier =
  | 'OPORTUNIDAD_PRIORITARIA'
  | 'CANDIDATA_VALIDACION'
  | 'VIGILAR_CONFIRMACION'
  | 'OPORTUNIDAD_DEBIL'
  | 'DESCARTAR';

export interface ExpectedValueReport {
  winProbPct: number;
  lossProbPct: number;
  potentialGainUsd: number;
  potentialLossUsd: number;
  executionCostUsd: number;
  executionCostPips: number;
  evUsd: number;
  evPips: number;
  positiveAfterCosts: boolean;
}

export interface StrategyOpportunityCandidate {
  strategyId: StrategyId;
  strategyName: string;
  category: 'Tendencia' | 'Ruptura' | 'Reversión' | 'Rango' | 'Liquidez' | 'Volatilidad';
  direction: 'BUY' | 'SELL';
  timeframe: Timeframe;
  technicalScore: number; // 0 - 100 (distinct from calibrated win prob)
  tier: OpportunityTier;
  tierLabel: string;
  calibratedWinProbPct: number;
  entry: number;
  stopLoss: number;
  takeProfit1: number;
  takeProfit2: number;
  slPips: number;
  tpPips: number;
  riskReward: number;
  expectedValue: ExpectedValueReport;
  confirmations: string[];
  reasoning: string;
  passed: boolean;
  blockedByHardRule: string | null;
  filteredByAdaptiveSelector?: boolean;
  metaScorePct?: number;
}

export interface StrategyPerformanceMetric {
  strategyId: StrategyId;
  name: string;
  category: string;
  trades: number;
  buyTrades: number;
  sellTrades: number;
  winRatePct: number | null;
  profitFactor: number | null;
  expectancyR: number | null;
  maxDrawdownPct: number | null;
  netUsdAfterCosts: number;
  status: 'ACTIVA' | 'EVALUACION' | 'DESACTIVADA';
  reason: string;
}

export interface AbstentionCategoryStat {
  key:
    | 'no_trend'
    | 'pullback_incomplete'
    | 'price_extended'
    | 'high_spread'
    | 'negative_ev'
    | 'missing_structure'
    | 'risk_guardian';
  label: string;
  count: number;
  lastReason: string;
}

export interface AbstentionTracker {
  totalEvaluations: number;
  totalOpportunitiesFound: number;
  totalAbstentions: number;
  byCategory: AbstentionCategoryStat[];
}

export interface SignalCandidate {
  id: string;
  timestamp: number;
  symbol: 'EUR/USD';
  timeframe: Timeframe;
  direction: SignalDirection;
  confidence: number;
  regime: MarketRegime;
  entry: number;
  stopLoss: number;
  takeProfit1: number;
  takeProfit2: number;
  riskReward: number;
  atrPips: number;
  recommendedLots: number;
  riskAmountUsd: number;
  trailingStop: {
    enabled: boolean;
    activationR: number;
    trailDistancePips: number;
    currentStop: number;
    breakEvenMoved: boolean;
  };
  modelVotes: ModelVote[];
  filters: QualityFilterCheck[];
  confirmations: {
    label: string;
    value: string;
    status: 'ok' | 'warn' | 'block';
  }[];
  abstentionReason: string | null;
  status: 'ACTIVA' | 'ABSTENCION' | 'BREAK_EVEN' | 'TRAILING' | 'TP_ALCANZADO' | 'SL_ALCANZADO' | 'INVALIDADA';
  pnlPips?: number;
  pnlUsd?: number;
  executedManually?: boolean;
  brokerName?: string;
  guardianAssessment?: RiskGuardianAssessment;
  validationReport?: SignalValidationReport;
  strategyId?: StrategyId;
  strategyName?: string;
  opportunityScore?: number;
  opportunityTier?: OpportunityTier;
  opportunityTierLabel?: string;
  expectedValue?: ExpectedValueReport;
  evaluatedCandidates?: StrategyOpportunityCandidate[];
  shapAttributions?: ShapFeatureAttribution[];
}

export interface EconomicEvent {
  id: string;
  time: number;
  currency: 'USD' | 'EUR';
  title: string;
  impact: 'ALTO' | 'MEDIO' | 'BAJO';
  forecast: string;
  previous: string;
  actual?: string;
  minutesAway: number;
  blocksTrading: boolean;
}

export interface RiskConfig {
  accountBalanceUsd: number;
  profile: RiskProfile;
  riskPerTradePct: number;
  maxDailyLossPct: number;
  maxTotalDrawdownPct: number;
  maxConcurrentTrades: number;
  maxSpreadPips: number;
  newsBlockMinutes: number;
  trailingStopEnabled: boolean;
  trailingActivationR: number;
  trailingAtrMultiplier: number;
  activeTimeframes: Timeframe[];
  executionMode: ExecutionMode;
}

export interface RiskState {
  dailyPnlPct: number;
  currentDrawdownPct: number;
  openTradesCount: number;
  circuitBreakerActive: boolean;
  circuitBreakerReason: string | null;
}

export interface BrokerAdapter {
  id: string;
  name: string;
  protocol: string;
  status: 'CONECTADO' | 'STANDBY' | 'DESCONECTADO';
  latencyMs: number;
  accountType: 'DEMO' | 'REAL_BLOQUEADO';
  accountIdMasked: string;
  hasApiKey: boolean;
  endpoint: string;
  lastHeartbeat: number;
}

export interface PushNotificationItem {
  id: string;
  timestamp: number;
  type: 'NUEVA_SENAL' | 'TRAILING_UPDATE' | 'INVALIDACION' | 'NOTICIA_ALTA' | 'DRAWDOWN_ALERTA' | 'GUARDIAN_EMERGENCIA';
  title: string;
  symbol: string;
  direction?: 'BUY' | 'SELL';
  entry?: number;
  stopLoss?: number;
  takeProfit?: number;
  confidence?: number;
  confirmations?: string[];
  reason: string;
  read: boolean;
}

export interface AuditLogEntry {
  id: string;
  timestamp: number;
  category: 'SENAL' | 'ABSTENCION' | 'EJECUCION' | 'RIESGO' | 'GUARDIAN' | 'BROKER' | 'SEGURIDAD_2FA' | 'LABORATORIO';
  action: string;
  actor: string;
  details: string;
  prevHash: string;
  hash: string;
}

export interface DirectionBreakdown {
  direction: 'BUY' | 'SELL';
  trades: number;
  winRate: number;
  profitFactor: number;
  netUsd: number;
}

export interface ApprovalCriterion {
  id: string;
  label: string;
  passed: boolean;
  metric: string;
  detail: string;
}

export interface BacktestRequest {
  modelId: string;
  timeframe: Timeframe;
  profile: RiskProfile;
  spreadPips: number;
  commissionPerLotUsd: number;
  slippagePips: number;
  lookbackBars: number;
}

export interface BacktestResult {
  modelId: string;
  timeframe: Timeframe;
  inSampleWinRate: number;
  outOfSampleWinRate: number;
  precisionPct: number;
  recallPct: number;
  f1Score: number;
  profitFactor: number;
  maxDrawdownPct: number;
  sharpeRatio: number;
  brierScore: number;
  netProfitUsd: number;
  totalTrades: number;
  abstainedSetups: number;
  expectancyR: number;
  driftStatus: 'ESTABLE' | 'VIGILANCIA' | 'DEGRADADO';
  driftScore: number;
  intrabarExecutionMode: boolean;
  historicalBarsUsed: number;
  equityCurve: { index: number; label: string; equity: number; drawdownPct: number }[];
  bySession: { session: string; trades: number; winRate: number; netUsd: number }[];
  byTimeframe: { timeframe: Timeframe; trades: number; winRate: number; profitFactor: number }[];
  byDirection: DirectionBreakdown[];
  approvalChecklist: ApprovalCriterion[];
  modelComparison: {
    model: string;
    oosWinRate: number;
    profitFactor: number;
    maxDdPct: number;
    sharpe: number;
    brierScore: number;
  }[];
  recentSimTrades: {
    id: string;
    timeLabel: string;
    direction: 'BUY' | 'SELL';
    entry: number;
    exit: number;
    pips: number;
    netUsd: number;
    outcome: 'WIN' | 'LOSS';
    confidence: number;
  }[];
  benchmarkComparison?: {
    strategy: string;
    trades: number;
    winRate: number;
    profitFactor: number;
    maxDdPct: number;
    netUsd: number;
    beatsBaseline: boolean;
  }[];
  monteCarlo?: {
    simulations: number;
    medianFinalEquity: number;
    p5WorstEquity: number;
    p95BestEquity: number;
    ruinProbPct: number;
    positiveReturnProbPct: number;
  };
  sensitivityMatrix?: {
    label: string;
    spreadPips: number;
    slippagePips: number;
    profitFactor: number;
    netUsd: number;
    viable: boolean;
  }[];
  cpcvFolds?: {
    fold: number;
    trainBars: number;
    testBars: number;
    embargoBars: number;
    oosWinRate: number;
    sharpe: number;
    profitFactor: number;
    netUsd: number;
  }[];
  pboAssessment?: {
    pboPct: number;
    overfittingRisk: 'BAJO' | 'MODERADO' | 'ALTO';
    isOosRankCorr: number;
    variantsTested: number;
    medianOosRankPct: number;
    summary: string;
  };
  calibrationCurve?: {
    binLabel: string;
    count: number;
    meanPredictedPct: number;
    actualWinRatePct: number;
    gapPp: number;
  }[];
  ecePct?: number;
  ablationTests?: {
    variant: string;
    removedModule: string;
    trades: number;
    winRate: number;
    profitFactor: number;
    sharpe: number;
    maxDdPct: number;
    netUsd: number;
    pfDelta: number;
    netDeltaUsd: number;
    moduleContributesValue: boolean;
  }[];
}

export interface AIExplanation {
  generatedAt: number;
  modelUsed: string;
  resumenEjecutivo: string;
  motivosTecnicos: string[];
  lecturaMultitemporal: string;
  riesgosDetectados: string[];
  veredictoAbstencion: string;
}

export interface Mt5BridgeStatus {
  connected: boolean;
  brokerServer: string | null;
  accountLoginMasked: string | null;
  lastTickAt: number;
  lastBid: number | null;
  lastAsk: number | null;
  ticksReceived: number;
  accountBalanceUsd: number | null;
  accountEquityUsd: number | null;
  freeMarginUsd: number | null;
  marginLevelPct: number | null;
}

export type DetailedMarketRegime =
  | 'Tendencia Fuerte'
  | 'Tendencia Débil'
  | 'Mercado Lateral'
  | 'Alta Volatilidad'
  | 'Baja Volatilidad'
  | 'Mercado Desordenado';

export type StrategyPresetId =
  | 'sr_liquidity'
  | 'tendencia'
  | 'smart_multitf'
  | 'scalping_m1_m5'
  | 'ruptura_retesteo';

export interface QuantEngineConfig {
  dataSourceScope: 'mt5_only' | 'mt5_historical' | 'mt5_hist_macro';
  aiArchitecture: 'single_primary' | 'tri_ai_consensus' | 'ensemble_5_tri_consensus';
  signalFrequency: 'max_quality' | 'balanced' | 'intraday_intensive';
  executionPolicy: 'signals_manual' | 'authorized_2fa' | 'auto_demo_controlled';
  enabledPresets?: StrategyPresetId[];
}

export interface MacroContextSnapshot {
  fedFundsRatePct: number | null;
  fedDate: string | null;
  ecbDepositRatePct: number | null;
  ecbRateDate: string | null;
  rateDifferentialPct: number | null;
  usCpiIndex: number | null;
  usCpiDate: string | null;
  ezHicpYoYPct: number | null;
  ezHicpDate: string | null;
  ecbReferenceEurUsd: number | null;
  ecbReferenceDate: string | null;
  macroBias: 'ALCISTA_EUR' | 'ALCISTA_USD' | 'NEUTRAL';
  summary: string;
  lastUpdatedAt: number;
  sources: {
    fredOk: boolean;
    ecbOk: boolean;
    historicalSeriesBars: number;
  };
}

export interface QuantFeatureVector {
  utcTimestamp: string;
  timeframe: Timeframe;
  isFormingCandle: boolean;
  bid: number;
  ask: number;
  spreadPips: number;
  atr14Pips: number;
  rsi14: number;
  adx14: number;
  ema9: number;
  ema21: number;
  ema50: number;
  ema200: number;
  macdLine: number;
  macdSignal: number;
  macdHistogram: number;
  bollingerUpper: number;
  bollingerMiddle: number;
  bollingerLower: number;
  bollingerWidthPips: number;
  tickVwap: number;
  tickVolume: number;
  tickVolumeRatio: number;
  distDailyHighPips: number;
  distDailyLowPips: number;
  distSupportPips: number;
  distResistancePips: number;
  candleBodyPips: number;
  upperWickPips: number;
  lowerWickPips: number;
  vol5mPips: number;
  vol15mPips: number;
  vol60mPips: number;
  dirLast10: number;
  dirLast20: number;
  dirLast50: number;
  londonSessionActive: boolean;
  nySessionActive: boolean;
  dayOfWeekUtc: string;
  ema9To50DistPips: number;
}

export interface TripleBarrierEvaluation {
  tpProbabilityPct: number;
  slProbabilityPct: number;
  timeoutProbabilityPct: number;
  horizonBars: number;
  expectedMinutesToTarget: number;
  estimatedVolatilityPips: number;
  riskReward: number;
  totalExecutionCostPips: number;
  netStatisticalEdgePips: number;
  hasPositiveEdgeAfterCosts: boolean;
}

export interface TriAIEngineVote {
  id: 'ia1_tecnica' | 'ia2_ml' | 'ia3_riesgo';
  name: string;
  focus: string;
  verdict: 'BUY' | 'SELL' | 'WAIT';
  confidencePct: number;
  rationale: string;
}

export interface TriAIConsensusResult {
  engines: TriAIEngineVote[];
  consensusAligned: boolean;
  contradictionDetected: boolean;
  contradictionReason: string | null;
  finalAction: 'BUY' | 'SELL' | 'WAIT';
}

export interface ModelVersionRecord {
  versionId: string;
  createdAt: number;
  algorithmBundle: string;
  oosWinRate: number;
  brierScore: number;
  profitFactor: number;
  active: boolean;
  notes: string;
}

export interface DataQualityTelemetry {
  utcNowIso: string;
  duplicateCandlesRemoved: number;
  missedTicksDetected: number;
  outOfRangeRejected: number;
  mt5ReconnectCount: number;
  queuedSignalsCount: number;
  feedLatencyMs: number;
  lastBackupAt: number;
  activeModelVersion: string;
  modelVersions: ModelVersionRecord[];
  candleSource?: string;
  lastCandleSyncAt?: number;
  candlesCountM15?: number;
}

export interface PipelineStageStatus {
  step: number;
  name: string;
  status: 'OK' | 'BLOQUEADO' | 'ESPERA';
  detail: string;
}

export interface QuantSchemaTableStats {
  name: string;
  purpose: string;
  rowCount: number;
  lastWriteAt: number | null;
}

export interface MicrostructureSnapshot {
  ticksSampled: number;
  tickRatePerMin: number;
  avgInterTickMs: number;
  currentSpreadPips: number;
  avgSpread5mPips: number;
  p95SpreadPips: number;
  spreadZScore: number;
  bidAskImbalancePct: number; // -100 (ask heavy) to +100 (bid heavy)
  uptickRatioPct: number;
  intraminuteVolPips: number;
  executionVerdict: 'OPTIMA' | 'NORMAL' | 'DESFAVORABLE';
  executionVerdictReason: string;
  hourlySpreadProfile: { utcHour: number; avgSpreadPips: number; samples: number }[];
}

export interface InstitutionalLiquiditySummary {
  sweptZonesCount: number;
  activeLiquidityPools: { type: 'BSL' | 'SSL'; price: number; swept: boolean; label: string }[];
  spreadToAtrPct: number;
  otcNotice: string;
}

export interface CotReportRow {
  reportDate: string;
  openInterest: number;
  nonCommLong: number;
  nonCommShort: number;
  nonCommNet: number;
  nonCommNetChange: number;
  commLong: number;
  commShort: number;
  commNet: number;
  pctOiNonCommLong: number;
  pctOiNonCommShort: number;
}

export interface CotIntelligenceSnapshot {
  available: boolean;
  source: string;
  contractName: string;
  latest: CotReportRow | null;
  history: CotReportRow[];
  positioningBias: 'LARGO_NETO_EUR' | 'CORTO_NETO_EUR' | 'NEUTRAL';
  disclaimer: string;
  lastUpdatedAt: number;
}

export interface CrossAssetCorrelationItem {
  symbol: string;
  name: string;
  lastPrice: number | null;
  change1dPct: number | null;
  corr20d: number | null;
  corr60d: number | null;
  regimeValid: boolean;
  interpretation: string;
}

export interface CurrencyStrengthItem {
  currency: 'EUR' | 'USD' | 'GBP' | 'JPY' | 'CHF';
  score: number; // -100 to +100
  change1dPct: number;
  change5dPct: number;
}

export interface GlobalMacroIntelligence {
  us10yYieldPct: number | null;
  ez10yYieldPct: number | null;
  usEz10ySpreadPct: number | null;
  dxyPrice: number | null;
  dxyChange1dPct: number | null;
  correlations: CrossAssetCorrelationItem[];
  currencyStrength: CurrencyStrengthItem[];
  lastUpdatedAt: number;
}

export interface ResearchNewsItem {
  id: string;
  institution: 'FED' | 'BCE' | 'BOE' | 'CALENDARIO';
  sourceName: string;
  sourceTier: 'FUENTE_PRIMARIA' | 'ESTADISTICA_OFICIAL' | 'AGENCIA_FINANCIERA';
  title: string;
  publishedUtc: string;
  url: string;
  stance: 'HAWKISH' | 'DOVISH' | 'NEUTRAL';
  relevanceEurUsd: 'ALTA' | 'MEDIA' | 'CONTEXTO';
  summary: string;
}

export interface CentralBankStance {
  bank: 'Reserva Federal (Fed)' | 'Banco Central Europeo (BCE)' | 'Banco de Inglaterra (BoE)';
  policyRatePct: number | null;
  stance: 'HAWKISH' | 'DOVISH' | 'NEUTRAL';
  latestTitle: string;
  latestDateUtc: string;
  implicationEurUsd: string;
}

export interface EconomicSurpriseSummary {
  usdPositiveSurprises: number;
  usdNegativeSurprises: number;
  eurPositiveSurprises: number;
  eurNegativeSurprises: number;
  netSurpriseBias: 'FAVORECE_EUR' | 'FAVORECE_USD' | 'EQUILIBRADO';
  recentSurprises: {
    currency: 'USD' | 'EUR';
    title: string;
    actual: string;
    forecast: string;
    previous: string;
    surpriseDirection: 'POSITIVA' | 'NEGATIVA' | 'EN_LINEA';
  }[];
}

export interface ShapFeatureAttribution {
  feature: string;
  value: string;
  contributionPp: number;
  stance: 'FAVORECE' | 'CONTRADICE' | 'NEUTRO';
}

export interface ModelDriftSnapshot {
  status: 'ESTABLE' | 'VIGILANCIA' | 'DEGRADADO';
  psiAtr: number;
  psiRsi: number;
  psiSpread: number;
  autoDeactivatedCount: number;
  summary: string;
  lastCheckedAt: number;
}

export interface SignalAutopsyRecord {
  id: string;
  signalId: string;
  timestampUtc: string;
  direction: 'BUY' | 'SELL';
  strategyName: string;
  entry: number;
  exit: number;
  pnlPips: number;
  pnlUsd: number;
  regimeAtEntry: string;
  spreadAtEntry: number;
  rsiAtEntry: number;
  rootCause: 'ESTRATEGIA_CONTRA_TENDENCIA' | 'MICROESTRUCTURA_COSTOS' | 'FALTA_CONFIRMACION' | 'EVENTO_MACRO' | 'VOLATILIDAD_ANOMALA';
  explanation: string;
  preventiveRule: string;
}

export interface ExecutionQualitySnapshot {
  executionScore: number;
  avgLatencyMs: number;
  avgSlippagePips: number;
  rejectedOrdersCount: number;
  duplicateBlocksCount: number;
  recentExecutions: {
    id: string;
    utcTime: string;
    direction: 'BUY' | 'SELL';
    requestedPrice: number;
    executedPrice: number;
    slippagePips: number;
    spreadPips: number;
    latencyMs: number;
    status: 'OK' | 'RECHAZADA' | 'DUPLICADA_BLOQUEADA';
  }[];
}

export interface PortfolioExposureCheck {
  positions: { symbol: string; direction: 'BUY' | 'SELL'; lots: number }[];
  netUsdEquivalentLots: number;
  concentrationLevel: 'BAJA' | 'MODERADA' | 'ALTA_CONCENTRACION';
  warning: string | null;
}

export interface KalmanFilterState {
  statePrice: number;
  innovationPips: number;
  innovationZScore: number;
  kalmanSlopePips: number;
  trendBias: 'ALCISTA' | 'BAJISTA' | 'NEUTRAL';
}

export interface GarchVolatilityState {
  omega: number;
  alpha: number;
  beta: number;
  conditionalVolPips: number;
  baselineVolPips: number;
  volRatio: number;
  forecastNextBarPips: number;
  volRegime: 'COMPRESION' | 'NORMAL' | 'EXPANSION';
}

export interface MetaLabelingResult {
  primaryDirection: 'BUY' | 'SELL' | 'WAIT';
  metaScorePct: number;
  thresholdPct: number;
  takeTrade: boolean;
  reason: string;
}

export interface ConformalPredictionState {
  lowerProbPct: number;
  upperProbPct: number;
  uncertaintyWidthPp: number;
  maxAllowedWidthPp: number;
  abstainForUncertainty: boolean;
  coverageTargetPct: number;
}

export interface AdaptiveSelectorState {
  activeRegime: AdaptiveRegimeKey;
  regimeConfidencePct: number;
  allowedStrategies: StrategyId[];
  allowedStrategyNames: string[];
  riskMultiplier: number;
  rationale: string;
  flowSummary: string;
}

export interface StrategyDecayAlert {
  strategyId: StrategyId;
  strategyName: string;
  recentWinRatePct: number | null;
  baselineWinRatePct: number | null;
  decayStatus: 'SALUDABLE' | 'DESGASTE_LEVE' | 'DEGRADADA';
}

export interface QuantResearchState {
  kalman: KalmanFilterState;
  garch: GarchVolatilityState;
  adaptiveSelector: AdaptiveSelectorState;
  metaLabeling: MetaLabelingResult;
  conformal: ConformalPredictionState;
  bmaWeights: { model: string; weightPct: number; logScore: number }[];
  strategyDecay: StrategyDecayAlert[];
}

export interface AutoTradeRecord {
  id: string;
  signalId: string;
  origin: 'EN_VIVO' | 'VELAS_CAUSAL';
  openedAt: number;
  closedAt?: number;
  symbol: 'EUR/USD';
  timeframe: Timeframe;
  direction: 'BUY' | 'SELL';
  strategyId: StrategyId;
  strategyName: string;
  entryPrice: number;
  exitPrice?: number;
  stopLoss: number;
  initialStopLoss: number;
  takeProfit1: number;
  takeProfit2: number;
  lots: number;
  riskUsd: number;
  confidencePct: number;
  technicalScore: number;
  status: 'ABIERTA' | 'GANADA' | 'PERDIDA';
  exitReason?: 'TP1_ALCANZADO' | 'SL_ALCANZADO' | 'TRAILING_STOP' | 'BREAK_EVEN' | 'INVALIDADA' | 'CIERRE_MANUAL';
  pnlPips: number;
  pnlUsd: number;
  commissionUsd: number;
  breakEvenMoved: boolean;
  trailingActive: boolean;
  brokerName: string;
  executionLatencyMs?: number;
  marketMode?: 'REAL' | 'MT5';
}

export interface AutoTradeStats {
  autoExecuteEnabled: boolean;
  totalLiveTrades: number;
  openCount: number;
  liveWins: number;
  liveLosses: number;
  liveWinRatePct: number;
  liveNetUsd: number;
  liveNetPips: number;
  liveProfitFactor: number;
  causalChartTrades: number;
  causalChartWins: number;
  causalChartLosses: number;
  causalChartWinRatePct: number;
  causalChartNetUsd: number;
  scanReadinessPct?: number;
  scanStatusText?: string;
  feedLatencyMs?: number;
}

export interface MarketOverviewPayload {
  symbol: 'EUR/USD';
  bid: number;
  ask: number;
  spreadPips: number;
  dataSource: 'MT5_BROKER_DIRECTO' | 'SWISSQUOTE_BBO_REAL' | 'YAHOO_FINANCE_REAL' | 'SIN_CONEXION';
  lastTickTimestamp: number;
  session: 'Londres' | 'Nueva York' | 'Solapamiento LON/NY' | 'Asia / Sídney';
  serverTime: number;
  selectedTimeframe: Timeframe;
  candles: Candle[];
  technicals: Record<Timeframe, TechnicalSnapshot>;
  currentSignal: SignalCandidate;
  signalHistory: SignalCandidate[];
  calendar: EconomicEvent[];
  riskConfig: RiskConfig;
  riskState: RiskState;
  guardianConfig: GuardianConfig;
  guardianState: GuardianRuntimeState;
  guardianAssessment: RiskGuardianAssessment;
  brokers: BrokerAdapter[];
  mt5Bridge: Mt5BridgeStatus;
  notifications: PushNotificationItem[];
  lastTrainedAt: number;
  driftAlert: boolean;
  quantConfig: QuantEngineConfig;
  macroContext: MacroContextSnapshot;
  quantFeatures: QuantFeatureVector;
  detailedRegime: DetailedMarketRegime;
  tripleBarrier: TripleBarrierEvaluation;
  triConsensus: TriAIConsensusResult;
  dataQuality: DataQualityTelemetry;
  pipelineStages: PipelineStageStatus[];
  databaseTables: QuantSchemaTableStats[];
  strategyRanking: StrategyPerformanceMetric[];
  abstentionTracker: AbstentionTracker;
  microstructure: MicrostructureSnapshot;
  institutionalLiquidity: InstitutionalLiquiditySummary;
  cotIntelligence: CotIntelligenceSnapshot;
  globalMacro: GlobalMacroIntelligence;
  researchIntelligence: {
    items: ResearchNewsItem[];
    centralBanks: CentralBankStance[];
    surpriseSummary: EconomicSurpriseSummary;
    lastUpdatedAt: number;
  };
  modelDrift: ModelDriftSnapshot;
  executionQuality: ExecutionQualitySnapshot;
  signalAutopsies: SignalAutopsyRecord[];
  quantResearch?: QuantResearchState;
  autoTrades?: AutoTradeRecord[];
  autoTradeStats?: AutoTradeStats;
}

export interface SecurityStatus {
  passcodeConfigured: boolean;
  isAuthenticated: boolean;
  twoFactorEnabled: boolean;
  twoFactorVerifiedInSession: boolean;
  fullPlatformLock: boolean;
  operatorEmail: string;
}
