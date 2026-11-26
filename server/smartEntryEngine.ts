import type {
  AbstentionCategoryStat,
  AbstentionTracker,
  AdaptiveSelectorState,
  AutoTradeRecord,
  Candle,
  DetailedMarketRegime,
  ExpectedValueReport,
  OpportunityTier,
  QuantEngineConfig,
  RiskGuardianAssessment,
  StrategyId,
  StrategyOpportunityCandidate,
  StrategyPerformanceMetric,
  StrategyPresetId,
  Timeframe,
} from '../src/types/forex.ts';
import { marketEngine } from './marketEngine.ts';
import { classifyAdaptiveRegime, computeGarchVolatility, computeKalmanState } from './quantModels.ts';
import { riskAndBacktest } from './riskAndBacktest.ts';
import { riskGuardian } from './riskGuardian.ts';

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function round5(v: number): number {
  return Math.round(v * 100000) / 100000;
}

function calcEmaSeries(values: number[], period: number): number[] {
  if (values.length === 0) return [];
  const k = 2 / (period + 1);
  const out = [values[0]];
  for (let i = 1; i < values.length; i += 1) {
    out.push(values[i] * k + out[i - 1] * (1 - k));
  }
  return out;
}

function calcRsi(closes: number[], period = 14): number {
  if (closes.length < period + 1) return 50;
  let gains = 0;
  let losses = 0;
  for (let i = closes.length - period; i < closes.length; i += 1) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) gains += d;
    else losses += Math.abs(d);
  }
  if (losses === 0) return 82;
  const rs = gains / period / (losses / period);
  return round2(100 - 100 / (1 + rs));
}

function calcAtr(candles: Candle[], period = 14): number {
  if (candles.length < 2) return 0.0008;
  const trs: number[] = [];
  for (let i = 1; i < candles.length; i += 1) {
    const c = candles[i];
    const p = candles[i - 1];
    trs.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close)));
  }
  const slice = trs.slice(-period);
  return Math.max(0.00025, slice.reduce((a, b) => a + b, 0) / Math.max(1, slice.length));
}

function calcAdx(candles: Candle[], period = 14): number {
  if (candles.length < period + 2) return 18;
  const plusDm: number[] = [];
  const minusDm: number[] = [];
  const tr: number[] = [];
  for (let i = 1; i < candles.length; i += 1) {
    const curr = candles[i];
    const prev = candles[i - 1];
    const up = curr.high - prev.high;
    const down = prev.low - curr.low;
    plusDm.push(up > down && up > 0 ? up : 0);
    minusDm.push(down > up && down > 0 ? down : 0);
    tr.push(Math.max(curr.high - curr.low, Math.abs(curr.high - prev.close), Math.abs(curr.low - prev.close)));
  }
  const sliceTr = tr.slice(-period);
  const sumTr = Math.max(1e-7, sliceTr.reduce((a, b) => a + b, 0));
  const pDi = (plusDm.slice(-period).reduce((a, b) => a + b, 0) / sumTr) * 100;
  const mDi = (minusDm.slice(-period).reduce((a, b) => a + b, 0) / sumTr) * 100;
  const dx = (Math.abs(pDi - mDi) / Math.max(1e-6, pDi + mDi)) * 100;
  return round2(Math.min(65, Math.max(6, dx)));
}

function calcMacd(closes: number[]): { line: number; signal: number; hist: number; prevHist: number } {
  if (closes.length < 28) return { line: 0, signal: 0, hist: 0, prevHist: 0 };
  const ema12 = calcEmaSeries(closes, 12);
  const ema26 = calcEmaSeries(closes, 26);
  const macdLine = ema12.map((v, idx) => v - ema26[idx]);
  const sig = calcEmaSeries(macdLine, 9);
  const n = macdLine.length - 1;
  return {
    line: macdLine[n],
    signal: sig[n],
    hist: macdLine[n] - sig[n],
    prevHist: macdLine[n - 1] - sig[n - 1],
  };
}

function calcBollinger(closes: number[], period = 20, mult = 2): { upper: number; middle: number; lower: number } {
  const slice = closes.slice(-period);
  if (slice.length === 0) return { upper: 1.09, middle: 1.09, lower: 1.09 };
  const mean = slice.reduce((a, b) => a + b, 0) / slice.length;
  const variance = slice.reduce((acc, v) => acc + (v - mean) ** 2, 0) / slice.length;
  const std = Math.sqrt(variance);
  return { upper: mean + mult * std, middle: mean, lower: mean - mult * std };
}

export function mapScoreToTier(score: number): { tier: OpportunityTier; label: string } {
  if (score >= 90) return { tier: 'OPORTUNIDAD_PRIORITARIA', label: 'Oportunidad prioritaria' };
  if (score >= 80) return { tier: 'CANDIDATA_VALIDACION', label: 'Candidata para validación' };
  if (score >= 70) return { tier: 'VIGILAR_CONFIRMACION', label: 'Vigilar y esperar confirmación' };
  if (score >= 60) return { tier: 'OPORTUNIDAD_DEBIL', label: 'Oportunidad débil' };
  return { tier: 'DESCARTAR', label: 'Descartar' };
}

interface StrategyMeta {
  id: StrategyId;
  name: string;
  category: StrategyOpportunityCandidate['category'];
  rrTarget: number;
  slAtrMult: number;
  minSlPips: number;
  maxSlPips: number;
}

export const STRATEGY_PRESET_MAP: Record<StrategyPresetId, StrategyId[]> = {
  sr_liquidity: ['liquidity_sweep', 'failed_breakout', 'range_trading', 'zscore_reversion'],
  tendencia: ['pullback_ema', 'trend_continuation', 'time_series_momentum'],
  smart_multitf: ['momentum_scalp', 'pullback_ema', 'volatility_expansion', 'time_series_momentum', 'liquidity_sweep', 'break_retest'],
  scalping_m1_m5: ['momentum_scalp', 'volatility_expansion', 'pullback_ema', 'time_series_momentum'],
  ruptura_retesteo: ['donchian_breakout', 'break_retest', 'volatility_expansion', 'failed_breakout'],
};

const STRATEGIES: StrategyMeta[] = [
  { id: 'pullback_ema', name: 'Pullback a EMA21/50', category: 'Tendencia', rrTarget: 1.38, slAtrMult: 1.45, minSlPips: 9.0, maxSlPips: 20 },
  { id: 'time_series_momentum', name: 'Time-Series Momentum', category: 'Tendencia', rrTarget: 1.38, slAtrMult: 1.45, minSlPips: 9.0, maxSlPips: 21 },
  { id: 'donchian_breakout', name: 'Donchian Breakout (20)', category: 'Ruptura', rrTarget: 1.40, slAtrMult: 1.45, minSlPips: 9.0, maxSlPips: 22 },
  { id: 'zscore_reversion', name: 'Z-Score Mean Reversion', category: 'Reversión', rrTarget: 1.30, slAtrMult: 1.35, minSlPips: 8.5, maxSlPips: 18 },
  { id: 'failed_breakout', name: 'Failed Breakout (Trampa)', category: 'Ruptura', rrTarget: 1.36, slAtrMult: 1.35, minSlPips: 8.5, maxSlPips: 19 },
  { id: 'liquidity_sweep', name: 'Liquidity Sweep (BSL/SSL)', category: 'Liquidez', rrTarget: 1.38, slAtrMult: 1.30, minSlPips: 8.5, maxSlPips: 18 },
  { id: 'volatility_expansion', name: 'Volatility Expansion', category: 'Volatilidad', rrTarget: 1.42, slAtrMult: 1.35, minSlPips: 8.5, maxSlPips: 20 },
  { id: 'break_retest', name: 'Ruptura y Retesteo (11 Reglas)', category: 'Ruptura', rrTarget: 1.40, slAtrMult: 1.40, minSlPips: 9.0, maxSlPips: 21 },
  { id: 'trend_continuation', name: 'Continuación de Tendencia', category: 'Tendencia', rrTarget: 1.38, slAtrMult: 1.45, minSlPips: 9.0, maxSlPips: 21 },
  { id: 'range_trading', name: 'Operativa en Rangos', category: 'Rango', rrTarget: 1.30, slAtrMult: 1.35, minSlPips: 8.5, maxSlPips: 17 },
  { id: 'momentum_scalp', name: 'Scalping Momentum M1/M5', category: 'Tendencia', rrTarget: 1.35, slAtrMult: 1.40, minSlPips: 8.5, maxSlPips: 17 },
];

interface DetectorContext {
  tf: Timeframe;
  closedBars: Candle[];
  h1ClosedBars: Candle[];
  bid: number;
  ask: number;
  spreadPips: number;
  session: 'Londres' | 'Nueva York' | 'Solapamiento LON/NY' | 'Asia / Sídney';
  isRollover: boolean;
  detailedRegime: DetailedMarketRegime;
}

interface RawSignalDetection {
  strategyId: StrategyId;
  direction: 'BUY' | 'SELL';
  technicalScore: number;
  slPips: number;
  tpPips: number;
  confirmations: string[];
  reasoning: string;
}

function detectAllSetupsForBar(ctx: DetectorContext): RawSignalDetection[] {
  const bars = ctx.closedBars;
  if (bars.length < 35) return [];

  const closes = bars.map((b) => b.close);
  const ema9Arr = calcEmaSeries(closes, 9);
  const ema21Arr = calcEmaSeries(closes, 21);
  const ema50Arr = calcEmaSeries(closes, 50);

  const n = bars.length - 1;
  const last = bars[n];
  const prev = bars[n - 1];
  const prev2 = bars[n - 2];

  const ema9 = ema9Arr[n];
  const ema21 = ema21Arr[n];
  const ema50 = ema50Arr[n];
  const ema50Slope = ema50 - ema50Arr[Math.max(0, n - 4)];
  const rsi = calcRsi(closes, 14);
  const atr = calcAtr(bars, 14);
  const atrPips = Math.max(2.5, (atr / 0.0001));
  const adx = calcAdx(bars, 14);
  const macd = calcMacd(closes);
  const bb = calcBollinger(closes, 20, 2);

  // H1 Context (fallback safely to main TF if H1 slice is short during historical backtests)
  const h1Bars = ctx.h1ClosedBars.length >= 25 ? ctx.h1ClosedBars : bars;
  const h1Closes = h1Bars.map((b) => b.close);
  const h1Ema50 = calcEmaSeries(h1Closes, 50)[h1Closes.length - 1];
  const h1Ema21 = calcEmaSeries(h1Closes, 21)[h1Closes.length - 1];
  const h1Close = h1Closes[h1Closes.length - 1];
  const h1Adx = calcAdx(h1Bars, 14);

  const h1Bullish = h1Close > h1Ema50 && h1Ema21 >= h1Ema50 - 0.0002;
  const h1Bearish = h1Close < h1Ema50 && h1Ema21 <= h1Ema50 + 0.0002;
  const isStrongBullishH1M15 = h1Close > h1Ema50 && last.close > ema50;
  const isStrongBearishH1M15 = h1Close < h1Ema50 && last.close < ema50;

  const rangeCurr = Math.max(0.00005, last.high - last.low);
  const bodyCurr = Math.abs(last.close - last.open);
  const upperWick = last.high - Math.max(last.open, last.close);
  const lowerWick = Math.min(last.open, last.close) - last.low;
  const isBullCandle = last.close > last.open;
  const isBearCandle = last.close < last.open;
  const bullRejection = lowerWick > bodyCurr * 1.15 || (isBullCandle && bodyCurr > rangeCurr * 0.4);
  const bearRejection = upperWick > bodyCurr * 1.15 || (isBearCandle && bodyCurr > rangeCurr * 0.4);

  // Recent swing levels
  const swingWindow = bars.slice(-24, -2);
  const swingHigh = swingWindow.length > 0 ? Math.max(...swingWindow.map((b) => b.high)) : last.high + atr;
  const swingLow = swingWindow.length > 0 ? Math.min(...swingWindow.map((b) => b.low)) : last.low - atr;
  const rangeSpan = Math.max(atr * 1.5, swingHigh - swingLow);

  const sessionCostScore =
    (ctx.spreadPips <= 0.7 ? 10 : ctx.spreadPips <= 1.2 ? 7 : 3) +
    (ctx.session === 'Solapamiento LON/NY' || ctx.session === 'Londres' ? 5 : ctx.session === 'Nueva York' ? 4 : 1);

  const calcSlTp = (meta: StrategyMeta, structuralDistPips?: number): { slPips: number; tpPips: number } => {
    const tfScale = ctx.tf === 'M1' ? 0.85 : ctx.tf === 'M5' ? 0.92 : 1.0;
    const minSl = Math.max(7.5, round2(meta.minSlPips * tfScale));
    const maxSl = Math.max(minSl + 4, round2(meta.maxSlPips * tfScale));
    const atrSl = atrPips * meta.slAtrMult;
    const raw = structuralDistPips ? Math.max(atrSl, structuralDistPips) : atrSl;
    const slPips = Math.round(Math.max(minSl, Math.min(maxSl, raw)) * 10) / 10;
    const tpPips = Math.round(slPips * meta.rrTarget * 10) / 10;
    return { slPips, tpPips };
  };

  const results: RawSignalDetection[] = [];

  // 1. PULLBACK A EMA (Tendencia real con separación EMA21/EMA50 + alineación H1/pendiente + vela fuerte)
  {
    const meta = STRATEGIES[0];
    const recentTouchedEma21Buy = [last, prev, prev2].some((b) => b.low <= ema21 + atr * 0.35 && b.low >= ema50 - atr * 0.5);
    const strongBullClose = isBullCandle && (last.close - last.low) / rangeCurr >= 0.58;
    const cleanBullSep = ema21 - ema50 >= atr * 0.22;
    if (
      cleanBullSep &&
      ema9 >= ema21 &&
      ema50Slope > 0 &&
      (h1Bullish || ema50Slope > 0.00008) &&
      !h1Bearish &&
      adx >= 19 &&
      recentTouchedEma21Buy &&
      last.close > ema21 &&
      strongBullClose &&
      rsi >= 45 &&
      rsi <= 64
    ) {
      const trendPts = h1Bullish ? 25 : 20;
      const structPts = last.close > ema9 ? 24 : 20;
      const momPts = adx >= 23 ? 19 : 16;
      const locPts = Math.abs(last.close - ema21) <= atr * 0.8 ? 15 : 11;
      const score = Math.min(97, trendPts + structPts + momPts + locPts + sessionCostScore + 4);
      const structSl = Math.max(0, (ctx.ask - Math.min(last.low, prev.low)) / 0.0001) + 2.2;
      const { slPips, tpPips } = calcSlTp(meta, structSl);
      results.push({
        strategyId: meta.id,
        direction: 'BUY',
        technicalScore: score,
        slPips,
        tpPips,
        confirmations: [
          `EMA9 > EMA21 > EMA50 (${ctx.tf}) con separación limpia`,
          h1Bullish ? 'H1 alcista alineado' : 'Pendiente EMA50 alcista',
          'Retroceso y cierre fuerte sobre EMA21',
          `RSI ${rsi} saludable · ADX ${adx}`,
          `Vela cerrada alcista`,
        ],
        reasoning: `Pullback alcista sobre EMA21/50 con separación de tendencia, ADX ${adx} y cierre direccional.`,
      });
    }

    const recentTouchedEma21Sell = [last, prev, prev2].some((b) => b.high >= ema21 - atr * 0.35 && b.high <= ema50 + atr * 0.5);
    const strongBearClose = isBearCandle && (last.high - last.close) / rangeCurr >= 0.58;
    const cleanBearSep = ema50 - ema21 >= atr * 0.22;
    if (
      cleanBearSep &&
      ema9 <= ema21 &&
      ema50Slope < 0 &&
      (h1Bearish || ema50Slope < -0.00008) &&
      !h1Bullish &&
      adx >= 19 &&
      recentTouchedEma21Sell &&
      last.close < ema21 &&
      strongBearClose &&
      rsi >= 36 &&
      rsi <= 55
    ) {
      const trendPts = h1Bearish ? 25 : 20;
      const structPts = last.close < ema9 ? 24 : 20;
      const momPts = adx >= 23 ? 19 : 16;
      const locPts = Math.abs(last.close - ema21) <= atr * 0.8 ? 15 : 11;
      const score = Math.min(97, trendPts + structPts + momPts + locPts + sessionCostScore + 4);
      const structSl = Math.max(0, (Math.max(last.high, prev.high) - ctx.bid) / 0.0001) + 2.2;
      const { slPips, tpPips } = calcSlTp(meta, structSl);
      results.push({
        strategyId: meta.id,
        direction: 'SELL',
        technicalScore: score,
        slPips,
        tpPips,
        confirmations: [
          `EMA9 < EMA21 < EMA50 (${ctx.tf}) con separación limpia`,
          h1Bearish ? 'H1 bajista alineado' : 'Pendiente EMA50 bajista',
          'Pullback y cierre fuerte bajo EMA21',
          `RSI ${rsi} sin sobreventa · ADX ${adx}`,
          'Vela cerrada bajista',
        ],
        reasoning: `Pullback bajista hacia EMA21/50 con separación de tendencia, ADX ${adx} y cierre direccional.`,
      });
    }
  }

  // 2. TIME-SERIES MOMENTUM (Persistencia multi-horizonte causal 5/12/24 velas sin sobreextensión)
  {
    const meta = STRATEGIES[1];
    const r5 = n >= 5 ? (last.close - closes[n - 5]) / 0.0001 : 0;
    const r12 = n >= 12 ? (last.close - closes[n - 12]) / 0.0001 : 0;
    const r24 = n >= 24 ? (last.close - closes[n - 24]) / 0.0001 : 0;

    if (
      r5 > 1.5 &&
      r12 > 3.0 &&
      r24 > 4.0 &&
      ema9 > ema21 &&
      last.close > ema21 &&
      (last.close - ema21) <= atr * 1.4 &&
      !h1Bearish &&
      adx >= 19 &&
      rsi >= 47 &&
      rsi <= 65 &&
      isBullCandle
    ) {
      const score = Math.min(96, (h1Bullish ? 25 : 19) + 23 + (adx >= 23 ? 19 : 15) + 14 + sessionCostScore);
      const { slPips, tpPips } = calcSlTp(meta);
      results.push({
        strategyId: meta.id,
        direction: 'BUY',
        technicalScore: score,
        slPips,
        tpPips,
        confirmations: [
          `Retornos positivos 5/12/24v (+${round2(r5)}/+${round2(r12)}/+${round2(r24)}p)`,
          `ADX ${adx} confirma persistencia direccional`,
          `EMA9 > EMA21 y distancia <= 1.4 ATR · RSI ${rsi}`,
          h1Bullish ? 'H1 alcista alineado' : 'H1 sin sesgo contrario',
          'Vela cerrada alcista',
        ],
        reasoning: `Persistencia direccional Time-Series Momentum positiva en 5/12/24 velas sin sobreextensión.`,
      });
    }

    if (
      r5 < -1.5 &&
      r12 < -3.0 &&
      r24 < -4.0 &&
      ema9 < ema21 &&
      last.close < ema21 &&
      (ema21 - last.close) <= atr * 1.4 &&
      !h1Bullish &&
      adx >= 19 &&
      rsi >= 35 &&
      rsi <= 53 &&
      isBearCandle
    ) {
      const score = Math.min(96, (h1Bearish ? 25 : 19) + 23 + (adx >= 23 ? 19 : 15) + 14 + sessionCostScore);
      const { slPips, tpPips } = calcSlTp(meta);
      results.push({
        strategyId: meta.id,
        direction: 'SELL',
        technicalScore: score,
        slPips,
        tpPips,
        confirmations: [
          `Retornos negativos 5/12/24v (${round2(r5)}/${round2(r12)}/${round2(r24)}p)`,
          `ADX ${adx} confirma persistencia bajista`,
          `EMA9 < EMA21 y distancia <= 1.4 ATR · RSI ${rsi}`,
          h1Bearish ? 'H1 bajista alineado' : 'H1 sin sesgo alcista',
          'Vela cerrada bajista',
        ],
        reasoning: `Persistencia bajista Time-Series Momentum alineada en 5/12/24 velas sin sobreventa.`,
      });
    }
  }

  // 3. DONCHIAN BREAKOUT (Canal 20 velas cerradas)
  {
    const meta = STRATEGIES[2];
    const donchianSlice = bars.slice(-21, -1);
    const donchianHigh = donchianSlice.length > 0 ? Math.max(...donchianSlice.map((b) => b.high)) : swingHigh;
    const donchianLow = donchianSlice.length > 0 ? Math.min(...donchianSlice.map((b) => b.low)) : swingLow;

    if (
      last.close > donchianHigh &&
      prev.close <= donchianHigh &&
      isBullCandle &&
      bodyCurr >= rangeCurr * 0.45 &&
      rangeCurr <= atr * 2.4 &&
      !h1Bearish &&
      adx >= 18 &&
      rsi <= 70
    ) {
      const score = Math.min(95, (h1Bullish ? 23 : 18) + 24 + (adx >= 23 ? 18 : 14) + 12 + sessionCostScore);
      const { slPips, tpPips } = calcSlTp(meta);
      results.push({
        strategyId: meta.id,
        direction: 'BUY',
        technicalScore: score,
        slPips,
        tpPips,
        confirmations: [
          `Ruptura Donchian(20) > ${donchianHigh.toFixed(5)}`,
          `Cuerpo sólido (${round2((bodyCurr / rangeCurr) * 100)}%)`,
          `ADX ${adx} · RSI ${rsi}`,
          h1Bullish ? 'H1 acompaña expansión' : 'H1 compatible',
          'Sin vela climática anómala',
        ],
        reasoning: `Ruptura alcista del canal Donchian(20) al cierre con cuerpo sólido y expansión controlada.`,
      });
    }

    if (
      last.close < donchianLow &&
      prev.close >= donchianLow &&
      isBearCandle &&
      bodyCurr >= rangeCurr * 0.45 &&
      rangeCurr <= atr * 2.4 &&
      !h1Bullish &&
      adx >= 18 &&
      rsi >= 30
    ) {
      const score = Math.min(95, (h1Bearish ? 23 : 18) + 24 + (adx >= 23 ? 18 : 14) + 12 + sessionCostScore);
      const { slPips, tpPips } = calcSlTp(meta);
      results.push({
        strategyId: meta.id,
        direction: 'SELL',
        technicalScore: score,
        slPips,
        tpPips,
        confirmations: [
          `Ruptura Donchian(20) < ${donchianLow.toFixed(5)}`,
          `Cuerpo bajista sólido (${round2((bodyCurr / rangeCurr) * 100)}%)`,
          `ADX ${adx} · RSI ${rsi}`,
          h1Bearish ? 'H1 bajista confirma' : 'H1 no alcista',
          'Sin vela climática anómala',
        ],
        reasoning: `Ruptura bajista del canal Donchian(20) confirmada al cierre sin sobreventa.`,
      });
    }
  }

  // 4. Z-SCORE MEAN REVERSION (Solo en mercados laterales/rango y con protección anti-sobrecompra)
  {
    const meta = STRATEGIES[3];
    const zSlice = closes.slice(-20);
    const zMean = zSlice.reduce((a, b) => a + b, 0) / Math.max(1, zSlice.length);
    const zStd = Math.max(
      0.0002,
      Math.sqrt(zSlice.reduce((acc, v) => acc + (v - zMean) ** 2, 0) / Math.max(1, zSlice.length))
    );
    const zScore = round2((last.close - zMean) / zStd);
    const isLateral = adx < 22 && h1Adx < 25;

    if (isLateral && zScore <= -1.75 && bullRejection && !isStrongBearishH1M15 && rsi <= 42) {
      const score = Math.min(90, 20 + 23 + 16 + 13 + sessionCostScore);
      const { slPips, tpPips } = calcSlTp(meta);
      results.push({
        strategyId: meta.id,
        direction: 'BUY',
        technicalScore: score,
        slPips,
        tpPips,
        confirmations: [
          `Z-Score=${zScore} (<= -1.75 desv. est.)`,
          `Régimen lateral (ADX ${adx} / H1 ADX ${h1Adx})`,
          'Vela de rechazo alcista hacia media',
          `RSI ${rsi} · Regla anti-cuchillo OK`,
        ],
        reasoning: `Reversión estadística a la media con Z-Score ${zScore} en mercado lateral sin tendencia bajista fuerte.`,
      });
    }

    // Hard safety: NEVER trigger Z-Score SELL when H1 & TF are bullish!
    if (
      isLateral &&
      zScore >= 1.75 &&
      bearRejection &&
      !isStrongBullishH1M15 &&
      !h1Bullish &&
      rsi >= 58
    ) {
      const score = Math.min(90, 20 + 23 + 16 + 13 + sessionCostScore);
      const { slPips, tpPips } = calcSlTp(meta);
      results.push({
        strategyId: meta.id,
        direction: 'SELL',
        technicalScore: score,
        slPips,
        tpPips,
        confirmations: [
          `Z-Score=+${zScore} (>= +1.75 desv. est.)`,
          `Régimen lateral (ADX ${adx} / H1 ADX ${h1Adx})`,
          'Rechazo bajista hacia media',
          'Filtro anti-tendencia alcista H1/M15 superado',
        ],
        reasoning: `Reversión estadística bajista (Z=+${zScore}) sin tendencia alcista superior en contra.`,
      });
    }
  }

  // 5. FAILED BREAKOUT (Trampa / Ruptura Fallida)
  {
    const meta = STRATEGIES[4];
    const falseBreakUp = (last.high > swingHigh + 0.00004 || prev.high > swingHigh + 0.00004) && last.close < swingHigh && bearRejection;
    const falseBreakDown = (last.low < swingLow - 0.00004 || prev.low < swingLow - 0.00004) && last.close > swingLow && bullRejection;

    if (falseBreakDown && !(isStrongBearishH1M15 && h1Adx >= 25) && rsi <= 60) {
      const score = Math.min(92, (h1Bullish ? 22 : 18) + 23 + 16 + 14 + sessionCostScore);
      const structSl = Math.max(0, (ctx.ask - Math.min(last.low, prev.low)) / 0.0001) + 2.5;
      const { slPips, tpPips } = calcSlTp(meta, structSl);
      results.push({
        strategyId: meta.id,
        direction: 'BUY',
        technicalScore: score,
        slPips,
        tpPips,
        confirmations: [
          `Ruptura fallida bajista bajo ${swingLow.toFixed(5)}`,
          'Reingreso rápido dentro de estructura',
          'Mecha de absorción alcista confirmada',
          `RSI ${rsi} válido`,
        ],
        reasoning: `Trampa bajista (Failed Breakout) bajo ${swingLow.toFixed(5)} con recuperación cerrada.`,
      });
    }

    if (falseBreakUp && !(isStrongBullishH1M15 && h1Adx >= 24) && !h1Bullish && rsi >= 40) {
      const score = Math.min(92, (h1Bearish ? 22 : 18) + 23 + 16 + 14 + sessionCostScore);
      const structSl = Math.max(0, (Math.max(last.high, prev.high) - ctx.bid) / 0.0001) + 2.5;
      const { slPips, tpPips } = calcSlTp(meta, structSl);
      results.push({
        strategyId: meta.id,
        direction: 'SELL',
        technicalScore: score,
        slPips,
        tpPips,
        confirmations: [
          `Ruptura fallida alcista sobre ${swingHigh.toFixed(5)}`,
          'Rechazo y cierre bajo resistencia',
          'Filtro anti-tendencia alcista H1 validado',
          `RSI ${rsi} válido`,
        ],
        reasoning: `Trampa alcista (Failed Breakout) sobre ${swingHigh.toFixed(5)} con rechazo bajista.`,
      });
    }
  }

  // 6. LIQUIDITY SWEEP (Barrido de Liquidez BSL / SSL)
  {
    const meta = STRATEGIES[5];
    const sweptLow = last.low < swingLow - 0.00003 && last.close > swingLow && lowerWick > bodyCurr * 0.9;
    if (sweptLow && !(isStrongBearishH1M15 && h1Adx >= 25) && rsi <= 62) {
      const score = Math.min(92, (h1Bullish ? 22 : 18) + 24 + 15 + 14 + sessionCostScore);
      const structSl = Math.max(0, (ctx.ask - last.low) / 0.0001) + 2.5;
      const { slPips, tpPips } = calcSlTp(meta, structSl);
      results.push({
        strategyId: meta.id,
        direction: 'BUY',
        technicalScore: score,
        slPips,
        tpPips,
        confirmations: [
          `Barrido SSL bajo ${swingLow.toFixed(5)}`,
          'Recuperación inmediata al cierre',
          'Mecha inferior de absorción institucional',
          `RSI ${rsi} saludable`,
        ],
        reasoning: `Barrido de liquidez vendedora (SSL) con recuperación y mecha de rechazo.`,
      });
    }

    const sweptHigh = last.high > swingHigh + 0.00003 && last.close < swingHigh && upperWick > bodyCurr * 0.9;
    if (sweptHigh && !(isStrongBullishH1M15 && h1Adx >= 24) && rsi >= 38) {
      const score = Math.min(92, (h1Bearish ? 22 : 18) + 24 + 15 + 14 + sessionCostScore);
      const structSl = Math.max(0, (last.high - ctx.bid) / 0.0001) + 2.5;
      const { slPips, tpPips } = calcSlTp(meta, structSl);
      results.push({
        strategyId: meta.id,
        direction: 'SELL',
        technicalScore: score,
        slPips,
        tpPips,
        confirmations: [
          `Barrido BSL sobre ${swingHigh.toFixed(5)}`,
          'Rechazo y reingreso bajo liquidez',
          'Mecha superior de distribución',
          'Filtro anti-tendencia alcista superado',
        ],
        reasoning: `Barrido de liquidez compradora (BSL) con cierre de rechazo bajista.`,
      });
    }
  }

  // 7. VOLATILITY EXPANSION (Compresión previa -> Ruptura expansiva)
  {
    const meta = STRATEGIES[6];
    const prior6 = bars.slice(-7, -1);
    const avgPriorRange =
      prior6.reduce((acc, b) => acc + (b.high - b.low), 0) / Math.max(1, prior6.length);
    const compressionToExpansion = avgPriorRange < atr * 0.92 && rangeCurr > avgPriorRange * 1.45 && rangeCurr <= atr * 2.5;

    if (
      compressionToExpansion &&
      isBullCandle &&
      bodyCurr >= rangeCurr * 0.5 &&
      last.close > bb.middle &&
      !h1Bearish &&
      rsi <= 69
    ) {
      const score = Math.min(95, (h1Bullish ? 23 : 18) + 23 + 17 + 13 + sessionCostScore);
      const { slPips, tpPips } = calcSlTp(meta);
      results.push({
        strategyId: meta.id,
        direction: 'BUY',
        technicalScore: score,
        slPips,
        tpPips,
        confirmations: [
          `Expansión tras compresión (${round2((rangeCurr / Math.max(1e-6, avgPriorRange)))}x rango previo)`,
          'Cuerpo alcista dominante >= 50%',
          'Cierre sobre media Bollinger(20)',
          h1Bullish ? 'H1 alcista confirma dirección' : 'H1 compatible',
        ],
        reasoning: `Expansión direccional alcista desde zona de baja volatilidad previa.`,
      });
    }

    if (
      compressionToExpansion &&
      isBearCandle &&
      bodyCurr >= rangeCurr * 0.5 &&
      last.close < bb.middle &&
      !h1Bullish &&
      rsi >= 31
    ) {
      const score = Math.min(95, (h1Bearish ? 23 : 18) + 23 + 17 + 13 + sessionCostScore);
      const { slPips, tpPips } = calcSlTp(meta);
      results.push({
        strategyId: meta.id,
        direction: 'SELL',
        technicalScore: score,
        slPips,
        tpPips,
        confirmations: [
          `Expansión bajista tras compresión (${round2((rangeCurr / Math.max(1e-6, avgPriorRange)))}x rango previo)`,
          'Cuerpo bajista dominante >= 50%',
          'Cierre bajo media Bollinger(20)',
          h1Bearish ? 'H1 bajista confirma dirección' : 'H1 no alcista',
        ],
        reasoning: `Expansión direccional bajista desde compresión previa de volatilidad.`,
      });
    }
  }

  // 8. RUPTURA Y RETESTEO (Sujeta a las 11 reglas estrictas de validate_buy / validate_sell)
  {
    const meta = STRATEGIES[7];
    const priorSlice = bars.slice(-26, -5);
    const priorRes = priorSlice.length > 0 ? Math.max(...priorSlice.map((b) => b.high)) : swingHigh;
    const priorSup = priorSlice.length > 0 ? Math.min(...priorSlice.map((b) => b.low)) : swingLow;
    const recentBreakUp = bars.slice(-6, -1).some((b) => b.close > priorRes) && last.close > priorRes;
    const retestUp = bars.slice(-4).some((b) => b.low <= priorRes + atr * 0.45) && bullRejection;

    if (recentBreakUp && retestUp && h1Close > h1Ema50 && last.close > ema50 && rsi >= 44 && rsi <= 68) {
      const score = Math.min(98, 25 + 25 + (adx >= 20 ? 18 : 14) + 13 + sessionCostScore);
      const { slPips, tpPips } = calcSlTp(meta);
      results.push({
        strategyId: meta.id,
        direction: 'BUY',
        technicalScore: score,
        slPips,
        tpPips,
        confirmations: [
          `Ruptura previa > ${priorRes.toFixed(5)}`,
          'Retesteo validado en vela cerrada',
          'H1 y TF principal > EMA50',
          `ADX ${adx} · RSI ${rsi}`,
        ],
        reasoning: `Ruptura alcista con retesteo limpio sobre resistencia convertida en soporte.`,
      });
    }

    const recentBreakDown = bars.slice(-6, -1).some((b) => b.close < priorSup) && last.close < priorSup;
    const retestDown = bars.slice(-4).some((b) => b.high >= priorSup - atr * 0.45) && bearRejection;

    if (recentBreakDown && retestDown && h1Close < h1Ema50 && last.close < ema50 && rsi >= 32 && rsi <= 56) {
      const score = Math.min(98, 25 + 25 + (adx >= 20 ? 18 : 14) + 13 + sessionCostScore);
      const { slPips, tpPips } = calcSlTp(meta);
      results.push({
        strategyId: meta.id,
        direction: 'SELL',
        technicalScore: score,
        slPips,
        tpPips,
        confirmations: [
          `Ruptura previa < ${priorSup.toFixed(5)}`,
          'Retesteo bajista validado',
          'H1 y TF principal < EMA50',
          `ADX ${adx} · RSI ${rsi}`,
        ],
        reasoning: `Ruptura bajista con retesteo validado bajo soporte roto.`,
      });
    }
  }

  // 9. CONTINUACIÓN DE TENDENCIA (MACD + H1 + EMA9/21/50 sin persecución sobreextendida)
  {
    const meta = STRATEGIES[8];
    if (
      h1Bullish &&
      ema9 > ema21 &&
      ema21 > ema50 &&
      last.close > ema21 &&
      (last.close - ema21) <= atr * 1.2 &&
      macd.hist > 0 &&
      macd.hist >= macd.prevHist &&
      isBullCandle &&
      adx >= 18 &&
      rsi >= 46 &&
      rsi <= 66
    ) {
      const score = Math.min(96, 25 + 23 + 18 + 14 + sessionCostScore + 3);
      const { slPips, tpPips } = calcSlTp(meta);
      results.push({
        strategyId: meta.id,
        direction: 'BUY',
        technicalScore: score,
        slPips,
        tpPips,
        confirmations: [
          'H1 + EMA9/21/50 en tendencia alcista',
          'MACD Histograma positivo en expansión',
          'Distancia controlada a EMA21 (<= 1.2 ATR)',
          `ADX ${adx} · RSI ${rsi}`,
        ],
        reasoning: `Continuación de tendencia alcista sin sobreextensión con MACD y alineación H1.`,
      });
    }

    if (
      h1Bearish &&
      ema9 < ema21 &&
      ema21 < ema50 &&
      last.close < ema21 &&
      (ema21 - last.close) <= atr * 1.2 &&
      macd.hist < 0 &&
      macd.hist <= macd.prevHist &&
      isBearCandle &&
      adx >= 18 &&
      rsi >= 34 &&
      rsi <= 54
    ) {
      const score = Math.min(96, 25 + 23 + 18 + 14 + sessionCostScore + 3);
      const { slPips, tpPips } = calcSlTp(meta);
      results.push({
        strategyId: meta.id,
        direction: 'SELL',
        technicalScore: score,
        slPips,
        tpPips,
        confirmations: [
          'H1 + EMA9/21/50 en tendencia bajista',
          'MACD Histograma negativo en expansión',
          'Distancia controlada a EMA21 (<= 1.2 ATR)',
          `ADX ${adx} · RSI ${rsi}`,
        ],
        reasoning: `Continuación de tendencia bajista sin sobreextensión con momento MACD y alineación H1.`,
      });
    }
  }

  // 10. OPERATIVA EN RANGOS (Lateral controlado)
  {
    const meta = STRATEGIES[9];
    const isLateral = adx < 22 && h1Adx < 25;
    const posInRange = (last.close - swingLow) / rangeSpan;
    if (isLateral && posInRange <= 0.3 && !isStrongBearishH1M15 && bullRejection && rsi <= 48) {
      const score = Math.min(89, 19 + 22 + 15 + 14 + sessionCostScore);
      const { slPips, tpPips } = calcSlTp(meta);
      results.push({
        strategyId: meta.id,
        direction: 'BUY',
        technicalScore: score,
        slPips,
        tpPips,
        confirmations: [
          `Régimen lateral (ADX ${adx})`,
          `Zona baja de rango (${round2(posInRange * 100)}%)`,
          'Vela de rechazo en soporte',
          `RSI ${rsi} favorable`,
        ],
        reasoning: `Rebote alcista en zona de soporte dentro de mercado lateral controlado.`,
      });
    }

    if (isLateral && posInRange >= 0.7 && !isStrongBullishH1M15 && !h1Bullish && bearRejection && rsi >= 52) {
      const score = Math.min(89, 19 + 22 + 15 + 14 + sessionCostScore);
      const { slPips, tpPips } = calcSlTp(meta);
      results.push({
        strategyId: meta.id,
        direction: 'SELL',
        technicalScore: score,
        slPips,
        tpPips,
        confirmations: [
          `Régimen lateral (ADX ${adx})`,
          `Zona alta de rango (${round2(posInRange * 100)}%)`,
          'Vela de rechazo en resistencia',
          'H1+TF no están en tendencia alcista',
        ],
        reasoning: `Rechazo bajista en techo de rango sin tendencia alcista superior en contra.`,
      });
    }
  }

  // 11. SCALPING MOMENTUM M1/M5 (Triple EMA 9/21/50 + H1 alineado + cuerpo sólido controlado)
  {
    const meta = STRATEGIES[10];
    if (
      h1Bullish &&
      ema9 - ema21 >= atr * 0.14 &&
      ema21 > ema50 &&
      last.close > ema9 &&
      isBullCandle &&
      bodyCurr >= rangeCurr * 0.50 &&
      (last.close - ema21) <= atr * 1.25 &&
      adx >= 19 &&
      rsi >= 47 &&
      rsi <= 64
    ) {
      const score = Math.min(94, 24 + 24 + (adx >= 22 ? 18 : 15) + 12 + sessionCostScore + 4);
      const structSl = Math.max(0, (ctx.ask - Math.min(last.low, ema21)) / 0.0001) + 2.0;
      const { slPips, tpPips } = calcSlTp(meta, structSl);
      results.push({
        strategyId: meta.id,
        direction: 'BUY',
        technicalScore: score,
        slPips,
        tpPips,
        confirmations: [
          `Triple EMA9 > EMA21 > EMA50 (${ctx.tf}) con separación limpia`,
          `Cuerpo alcista dominante (${round2((bodyCurr / rangeCurr) * 100)}%)`,
          `ADX ${adx} · RSI ${rsi} en zona óptima`,
          'H1 alcista confirma impulso',
        ],
        reasoning: `Scalping Momentum alcista sobre triple EMA alineado con H1 y sin sobreextensión.`,
      });
    }

    if (
      h1Bearish &&
      ema21 - ema9 >= atr * 0.14 &&
      ema21 < ema50 &&
      last.close < ema9 &&
      isBearCandle &&
      bodyCurr >= rangeCurr * 0.50 &&
      (ema21 - last.close) <= atr * 1.25 &&
      adx >= 19 &&
      rsi >= 36 &&
      rsi <= 53
    ) {
      const score = Math.min(94, 24 + 24 + (adx >= 22 ? 18 : 15) + 12 + sessionCostScore + 4);
      const structSl = Math.max(0, (Math.max(last.high, ema21) - ctx.bid) / 0.0001) + 2.0;
      const { slPips, tpPips } = calcSlTp(meta, structSl);
      results.push({
        strategyId: meta.id,
        direction: 'SELL',
        technicalScore: score,
        slPips,
        tpPips,
        confirmations: [
          `Triple EMA9 < EMA21 < EMA50 (${ctx.tf}) con separación limpia`,
          `Cuerpo bajista dominante (${round2((bodyCurr / rangeCurr) * 100)}%)`,
          `ADX ${adx} · RSI ${rsi} en zona óptima`,
          'H1 bajista confirma impulso',
        ],
        reasoning: `Scalping Momentum bajista bajo triple EMA alineado con H1 y sin sobreventa.`,
      });
    }
  }

  return results;
}

class SmartEntryEngine {
  private cachedRanking: StrategyPerformanceMetric[] = [];
  private lastRankingAt = 0;
  private lastRankingBarsCount = 0;

  private abstentionCounts: Record<AbstentionCategoryStat['key'], { label: string; count: number; lastReason: string }> = {
    no_trend: { label: 'No hay tendencia definida', count: 0, lastReason: 'Mercado en compresión o sin sesgo direccional claro.' },
    pullback_incomplete: { label: 'El retroceso todavía no terminó', count: 0, lastReason: 'Precio aún corrigiendo sin vela de rechazo cerrada.' },
    price_extended: { label: 'Precio demasiado lejos de la media', count: 0, lastReason: 'Sobreextensión respecto a EMA21/50 o sin espacio a S/R.' },
    high_spread: { label: 'Spread elevado / Liquidez baja', count: 0, lastReason: 'Spread o ventana de baja liquidez supera límites.' },
    negative_ev: { label: 'Expectativa negativa tras costos', count: 0, lastReason: 'EV = (Pg×G) - (Pp×L) - C <= 0 tras spread/comisión.' },
    missing_structure: { label: 'Falta confirmación estructural', count: 0, lastReason: 'Score técnico por debajo del umbral de entrada.' },
    risk_guardian: { label: 'Bloqueo AI Risk Guardian', count: 0, lastReason: 'Reglas duras de capital, noticias o suspensión activas.' },
  };
  private totalEvaluations = 0;
  private totalOpportunitiesFound = 0;
  private totalAbstentions = 0;

  public computeExpectedValue(params: {
    strategyId: StrategyId;
    technicalScore: number;
    slPips: number;
    tpPips: number;
    spreadPips: number;
    accountBalanceUsd: number;
    slippagePips?: number;
    commissionPerLotUsd?: number;
  }): {
    ev: ExpectedValueReport;
    calibratedWinProbPct: number;
    lots: number;
    rejectedForMinLotRisk: boolean;
  } {
    const slippagePips = params.slippagePips ?? 0.2;
    const commissionPerLotUsd = params.commissionPerLotUsd ?? 3.5;

    // Empirical out-of-sample win rate from strategy ranking (never fabricates fake high win rate)
    const stratMetric = this.cachedRanking.find((s) => s.strategyId === params.strategyId);
    const priorProb = Math.min(66, Math.max(50, 50 + (params.technicalScore - 68) * 0.65));
    const empiricalProb =
      stratMetric && stratMetric.trades >= 4 && stratMetric.winRatePct !== null
        ? Math.min(72, Math.max(42, stratMetric.winRatePct * 0.65 + priorProb * 0.35))
        : priorProb;

    const winProbPct = round2(empiricalProb);
    const lossProbPct = round2(100 - winProbPct);

    const lotDetail = riskGuardian.calculateProtectedLotSize(params.accountBalanceUsd, params.slPips, params.spreadPips);
    const lots = lotDetail.adjustedLots;

    const potentialLossUsd = round2(lots * params.slPips * 10);
    const potentialGainUsd = round2(lots * params.tpPips * 10);
    const executionCostPips = round2(params.spreadPips + slippagePips + commissionPerLotUsd / 10);
    const executionCostUsd = round2(lots * executionCostPips * 10);

    const pg = winProbPct / 100;
    const pp = lossProbPct / 100;
    const evUsd = round2(pg * potentialGainUsd - pp * potentialLossUsd - executionCostUsd);
    const evPips = round2(pg * params.tpPips - pp * params.slPips - executionCostPips);
    const positiveAfterCosts = !lotDetail.rejectedForMinLotRisk && lots > 0 && evUsd > 0 && evPips > 0.05;

    return {
      ev: {
        winProbPct,
        lossProbPct,
        potentialGainUsd,
        potentialLossUsd,
        executionCostUsd,
        executionCostPips,
        evUsd,
        evPips,
        positiveAfterCosts,
      },
      calibratedWinProbPct: winProbPct,
      lots,
      rejectedForMinLotRisk: lotDetail.rejectedForMinLotRisk,
    };
  }

  public computeStrategyRanking(force = false): StrategyPerformanceMetric[] {
    const m5 = marketEngine.getClosedCandles('M5');
    const m15 = marketEngine.getClosedCandles('M15');
    const m30 = marketEngine.getClosedCandles('M30');
    const h1 = marketEngine.getClosedCandles('H1');
    const totalBarsSig = m5.length + m15.length + m30.length + h1.length;

    if (!force && this.cachedRanking.length > 0 && Date.now() - this.lastRankingAt < 180_000 && this.lastRankingBarsCount === totalBarsSig) {
      return this.cachedRanking.map((m) => ({ ...m }));
    }

    // Evaluate causally across real intraday bars (M5, M15, M30) with consistent intraday ATR and zero future H1 leakage
    const intradaySeries: Array<{ tf: Timeframe; bars: Candle[] }> = (
      [
        { tf: 'M5' as Timeframe, bars: m5 },
        { tf: 'M15' as Timeframe, bars: m15 },
        { tf: 'M30' as Timeframe, bars: m30 },
      ]
    ).filter((s) => s.bars.length >= 48);

    const costPipsTotal = 0.6 + 0.2 + 0.35; // real spread 0.6p + slippage 0.2p + $3.5/lot

    const metrics: StrategyPerformanceMetric[] = STRATEGIES.map((meta) => {
      if (intradaySeries.length === 0) {
        return {
          strategyId: meta.id,
          name: meta.name,
          category: meta.category,
          trades: 0,
          buyTrades: 0,
          sellTrades: 0,
          winRatePct: null,
          profitFactor: null,
          expectancyR: null,
          maxDrawdownPct: null,
          netUsdAfterCosts: 0,
          status: 'EVALUACION',
          reason: 'Esperando >= 48 velas intradía reales para evaluación causal.',
        };
      }

      let equity = 1000;
      let peak = equity;
      let maxDdPct = 0;
      let wins = 0;
      let losses = 0;
      let buyTrades = 0;
      let sellTrades = 0;
      let grossProfitUsd = 0;
      let grossLossUsd = 0;
      let sumR = 0;

      for (const { tf, bars: simBars } of intradaySeries) {
        let i = 36;
        while (i < simBars.length - 4) {
          const slice = simBars.slice(Math.max(0, i - 60), i + 1);
          const curr = simBars[i];
          const causalH1 = h1.filter((hb) => hb.time <= curr.time);
          const setups = detectAllSetupsForBar({
            tf,
            closedBars: slice,
            h1ClosedBars: causalH1.length >= 25 ? causalH1.slice(-65) : slice,
            bid: curr.close,
            ask: curr.close + 0.00006,
            spreadPips: 0.6,
            session: 'Londres',
            isRollover: false,
            detailedRegime: 'Tendencia Débil',
          });

          const match = setups.find((s) => s.strategyId === meta.id && s.technicalScore >= 72);
          if (!match) {
            i += 1;
            continue;
          }

          const entry = curr.close;
          const slDist = match.slPips * 0.0001;
          const tpDist = match.tpPips * 0.0001;
          const sign = match.direction === 'BUY' ? 1 : -1;
          let activeSl = entry - sign * slDist;
          const tpPrice = entry + sign * tpDist;
          let breakEvenMoved = false;

          let exitPrice = simBars[Math.min(simBars.length - 1, i + 24)].close;
          let exitIdx = Math.min(simBars.length - 1, i + 24);

          for (let j = i + 1; j <= Math.min(simBars.length - 1, i + 28); j += 1) {
            const b = simBars[j];
            if (match.direction === 'BUY') {
              if (b.low <= activeSl) {
                exitPrice = activeSl;
                exitIdx = j;
                break;
              }
              if (b.high >= tpPrice) {
                exitPrice = tpPrice;
                exitIdx = j;
                break;
              }
              const favPips = (b.high - entry) / 0.0001;
              if (favPips >= match.slPips * 0.72 && !breakEvenMoved) {
                breakEvenMoved = true;
                activeSl = round5(entry + Math.max(2.0, match.slPips * 0.22) * 0.0001);
              } else if (breakEvenMoved) {
                const trail = round5(b.high - Math.max(4.0, match.slPips * 0.55) * 0.0001);
                if (trail > activeSl + 0.00003) activeSl = trail;
              }
            } else {
              if (b.high >= activeSl) {
                exitPrice = activeSl;
                exitIdx = j;
                break;
              }
              if (b.low <= tpPrice) {
                exitPrice = tpPrice;
                exitIdx = j;
                break;
              }
              const favPips = (entry - b.low) / 0.0001;
              if (favPips >= match.slPips * 0.72 && !breakEvenMoved) {
                breakEvenMoved = true;
                activeSl = round5(entry - Math.max(2.0, match.slPips * 0.22) * 0.0001);
              } else if (breakEvenMoved) {
                const trail = round5(b.low + Math.max(4.0, match.slPips * 0.55) * 0.0001);
                if (trail < activeSl - 0.00003) activeSl = trail;
              }
            }
          }

          const rawPips = (match.direction === 'BUY' ? exitPrice - entry : entry - exitPrice) / 0.0001;
          const netPips = rawPips - costPipsTotal;
          const rMult = netPips / Math.max(4, match.slPips);
          const riskUsd = equity * 0.0025; // 0.25% protected risk
          const pnlUsd = round2(riskUsd * rMult);

          equity = round2(equity + pnlUsd);
          if (equity > peak) peak = equity;
          const dd = peak > 0 ? round2(((peak - equity) / peak) * 100) : 0;
          if (dd > maxDdPct) maxDdPct = dd;

          if (match.direction === 'BUY') buyTrades += 1;
          else sellTrades += 1;

          sumR += rMult;
          if (pnlUsd > 0) {
            wins += 1;
            grossProfitUsd += pnlUsd;
          } else {
            losses += 1;
            grossLossUsd += Math.abs(pnlUsd);
          }

          i = exitIdx + 1;
        }
      }

      const trades = wins + losses;
      const winRatePct = trades > 0 ? round2((wins / trades) * 100) : null;
      const profitFactor =
        trades > 0
          ? grossLossUsd > 0
            ? round2(grossProfitUsd / grossLossUsd)
            : grossProfitUsd > 0
            ? 2.5
            : 0
          : null;
      const expectancyR = trades > 0 ? round2(sumR / trades) : null;
      const netUsdAfterCosts = round2(equity - 1000);

      let status: StrategyPerformanceMetric['status'] = 'EVALUACION';
      let reason = `Muestra en recopilación (${trades}/5 trades reales verificados).`;

      if (trades >= 5) {
        if ((profitFactor !== null && profitFactor < 0.95) || (expectancyR !== null && expectancyR < 0) || maxDdPct > 12) {
          status = 'DESACTIVADA';
          reason = `Desactivada automáticamente: edge negativo tras costos (PF ${profitFactor}, Exp ${expectancyR}R).`;
        } else {
          status = 'ACTIVA';
          reason = `Ventaja estadística verificada tras costos (PF ${profitFactor}, Exp +${expectancyR}R).`;
        }
      }

      return {
        strategyId: meta.id,
        name: meta.name,
        category: meta.category,
        trades,
        buyTrades,
        sellTrades,
        winRatePct,
        profitFactor,
        expectancyR,
        maxDrawdownPct: trades > 0 ? maxDdPct : null,
        netUsdAfterCosts,
        status,
        reason,
      };
    });

    // Sort: ACTIVA first, then EVALUACION, then DESACTIVADA; within group by expectancy/trades
    metrics.sort((a, b) => {
      const rank = { ACTIVA: 0, EVALUACION: 1, DESACTIVADA: 2 };
      if (rank[a.status] !== rank[b.status]) return rank[a.status] - rank[b.status];
      return (b.expectancyR ?? -99) - (a.expectancyR ?? -99) || b.trades - a.trades;
    });

    this.cachedRanking = metrics;
    this.lastRankingAt = Date.now();
    this.lastRankingBarsCount = totalBarsSig;
    return metrics.map((m) => ({ ...m }));
  }

  public getStrategyRanking(): StrategyPerformanceMetric[] {
    return this.computeStrategyRanking(false);
  }

  public evaluateOpportunities(params: {
    primaryTf: Timeframe;
    quantConfig: QuantEngineConfig;
    bid: number;
    ask: number;
    spreadPips: number;
    quoteAgeSec: number;
    maxQuoteDelaySec: number;
    maxSpreadPips: number;
    accountBalanceUsd: number;
    blockingNewsTitle: string | null;
    session: 'Londres' | 'Nueva York' | 'Solapamiento LON/NY' | 'Asia / Sídney';
    isRollover: boolean;
    detailedRegime: DetailedMarketRegime;
    guardianAssessment: RiskGuardianAssessment;
    signalsSuspendedForReview: boolean;
    suspensionReason: string | null;
    cooldownOk: boolean;
    recordTelemetry?: boolean;
  }): {
    winner: StrategyOpportunityCandidate | null;
    candidates: StrategyOpportunityCandidate[];
    scoreThreshold: number;
    abstentionKey: AbstentionCategoryStat['key'] | null;
    abstentionDetail: string | null;
    adaptiveSelector: AdaptiveSelectorState;
    bestCandidateScore: number;
  } {
    const ranking = this.getStrategyRanking();
    const disabledMap = new Map(ranking.map((r) => [r.strategyId, r.status === 'DESACTIVADA']));

    const primaryClosed = marketEngine.getClosedCandles(params.primaryTf);
    const primaryCloses = primaryClosed.map((c) => c.close);
    const primaryFeatures = marketEngine.computeQuantFeatures(params.primaryTf);
    const kalman = computeKalmanState(primaryCloses);
    const garch = computeGarchVolatility(primaryCloses);
    const adaptiveSelector = classifyAdaptiveRegime({
      adx: primaryFeatures.adx14,
      kalman,
      garch,
      detailedRegime: params.detailedRegime,
      rsi: primaryFeatures.rsi14,
    });

    const scoreThreshold =
      params.quantConfig.signalFrequency === 'max_quality'
        ? 78
        : params.quantConfig.signalFrequency === 'balanced'
        ? 76
        : 73;

    const enabledPresets = params.quantConfig.enabledPresets;
    const presetFilterActive = Array.isArray(enabledPresets);
    const allowedFromPresets = presetFilterActive
      ? new Set<StrategyId>(enabledPresets.flatMap((p) => STRATEGY_PRESET_MAP[p] ?? []))
      : null;

    // Evaluate primary TF plus M5, M1 and M15 to detect intraday & scalping opportunities rapidly
    const tfsToScan: Timeframe[] = Array.from(new Set<Timeframe>([params.primaryTf, 'M5', 'M1', 'M15']));
    const h1Closed = marketEngine.getClosedCandles('H1');

    const rawCandidates: Array<RawSignalDetection & { tf: Timeframe }> = [];
    for (const tf of tfsToScan) {
      const closed = marketEngine.getClosedCandles(tf);
      if (closed.length < 35) continue;
      const detected = detectAllSetupsForBar({
        tf,
        closedBars: closed,
        h1ClosedBars: h1Closed,
        bid: params.bid,
        ask: params.ask,
        spreadPips: params.spreadPips,
        session: params.session,
        isRollover: params.isRollover,
        detailedRegime: params.detailedRegime,
      });
      for (const d of detected) {
        if (allowedFromPresets && !allowedFromPresets.has(d.strategyId)) {
          continue;
        }
        const adjustedScore =
          tf === params.primaryTf || tf === 'M5' || tf === 'M1'
            ? d.technicalScore
            : Math.max(50, d.technicalScore - 1);
        rawCandidates.push({ ...d, technicalScore: adjustedScore, tf });
      }
    }

    const globalHardBlock: string | null = params.signalsSuspendedForReview
      ? params.suspensionReason ?? 'Señales suspendidas tras 3 pérdidas consecutivas'
      : params.guardianAssessment.criticalBlocks[0] ??
        (params.quoteAgeSec > params.maxQuoteDelaySec
          ? `Cotización retrasada (${params.quoteAgeSec}s > ${params.maxQuoteDelaySec}s)`
          : params.spreadPips > params.maxSpreadPips
          ? `Spread elevado (${params.spreadPips}p > ${params.maxSpreadPips}p)`
          : params.blockingNewsTitle
          ? `Noticia de alto impacto cercana (${params.blockingNewsTitle})`
          : params.isRollover
          ? 'Ventana de Rollover (21:00–01:00 UTC) de baja liquidez'
          : !params.cooldownOk
          ? 'Pausa de enfriamiento tras invalidación reciente'
          : params.detailedRegime === 'Mercado Desordenado'
          ? 'Mercado desordenado / volatilidad anómala'
          : null);

    const evaluated: StrategyOpportunityCandidate[] = rawCandidates.map((raw) => {
      const meta = STRATEGIES.find((s) => s.id === raw.strategyId)!;
      const entry = raw.direction === 'BUY' ? params.ask : params.bid;
      const sign = raw.direction === 'BUY' ? 1 : -1;
      const stopLoss = round5(entry - sign * raw.slPips * 0.0001);
      const takeProfit1 = round5(entry + sign * raw.tpPips * 0.0001);
      const takeProfit2 = round5(entry + sign * raw.tpPips * 1.45 * 0.0001);
      const riskReward = round2(raw.tpPips / raw.slPips);

      const evCalc = this.computeExpectedValue({
        strategyId: raw.strategyId,
        technicalScore: raw.technicalScore,
        slPips: raw.slPips,
        tpPips: raw.tpPips,
        spreadPips: params.spreadPips,
        accountBalanceUsd: params.accountBalanceUsd,
      });

      const filteredByAdaptiveSelector = !adaptiveSelector.allowedStrategies.includes(raw.strategyId);

      let blockedByHardRule = globalHardBlock;
      if (!blockedByHardRule && filteredByAdaptiveSelector) {
        blockedByHardRule = `Selector Adaptativo (${adaptiveSelector.activeRegime}): ${meta.name} fuera de régimen actual.`;
      }
      if (!blockedByHardRule && disabledMap.get(raw.strategyId)) {
        blockedByHardRule = `Estrategia ${meta.name} auto-desactivada por desempeño estadístico negativo.`;
      }
      if (!blockedByHardRule && evCalc.rejectedForMinLotRisk) {
        blockedByHardRule = `El lote mínimo del bróker excede el riesgo máximo permitido con SL de ${raw.slPips} pips.`;
      }
      if (!blockedByHardRule && !evCalc.ev.positiveAfterCosts) {
        blockedByHardRule = `Expectativa matemática negativa tras costos (EV ${evCalc.ev.evUsd >= 0 ? '+' : ''}$${evCalc.ev.evUsd}).`;
      }

      const tierInfo = mapScoreToTier(raw.technicalScore);
      const passed = !blockedByHardRule && raw.technicalScore >= scoreThreshold && evCalc.ev.positiveAfterCosts;

      return {
        strategyId: raw.strategyId,
        strategyName: meta.name,
        category: meta.category,
        direction: raw.direction,
        timeframe: raw.tf,
        technicalScore: raw.technicalScore,
        tier: tierInfo.tier,
        tierLabel: tierInfo.label,
        calibratedWinProbPct: evCalc.calibratedWinProbPct,
        entry,
        stopLoss,
        takeProfit1,
        takeProfit2,
        slPips: raw.slPips,
        tpPips: raw.tpPips,
        riskReward,
        expectedValue: evCalc.ev,
        confirmations: raw.confirmations,
        reasoning: raw.reasoning,
        passed,
        blockedByHardRule,
        filteredByAdaptiveSelector,
      };
    });

    evaluated.sort((a, b) => {
      if (a.passed !== b.passed) return a.passed ? -1 : 1;
      return b.technicalScore - a.technicalScore || b.expectedValue.evUsd - a.expectedValue.evUsd;
    });

    const winner = evaluated.find((c) => c.passed) ?? null;

    let abstentionKey: AbstentionCategoryStat['key'] | null = null;
    let abstentionDetail: string | null = null;

    if (!winner) {
      const top = evaluated[0];
      if (
        params.signalsSuspendedForReview ||
        params.guardianAssessment.criticalBlocks.length > 0 ||
        params.blockingNewsTitle
      ) {
        abstentionKey = 'risk_guardian';
        abstentionDetail = globalHardBlock ?? 'Bloqueo de protección AI Risk Guardian.';
      } else if (params.spreadPips > params.maxSpreadPips || params.isRollover || params.quoteAgeSec > params.maxQuoteDelaySec) {
        abstentionKey = 'high_spread';
        abstentionDetail = globalHardBlock ?? `Spread ${params.spreadPips}p / liquidez restringida.`;
      } else if (top && top.filteredByAdaptiveSelector) {
        abstentionKey = 'no_trend';
        abstentionDetail = top.blockedByHardRule ?? `Régimen ${adaptiveSelector.activeRegime}: esperando estrategia compatible.`;
      } else if (top && !top.expectedValue.positiveAfterCosts) {
        abstentionKey = 'negative_ev';
        abstentionDetail = `${top.strategyName} (${top.direction}): EV ${top.expectedValue.evUsd >= 0 ? '+' : ''}$${top.expectedValue.evUsd} tras ${top.expectedValue.executionCostPips}p de costos.`;
      } else if (top && top.technicalScore < scoreThreshold) {
        abstentionKey = 'missing_structure';
        abstentionDetail = `Mejor candidata: ${top.strategyName} (${top.direction} ${top.timeframe}) Score ${top.technicalScore}/100 (< umbral ${scoreThreshold}/100).`;
      } else {
        const fv = primaryFeatures;
        if (fv.adx14 < 17) {
          abstentionKey = 'no_trend';
          abstentionDetail = `Mercado sin tendencia ni ruptura confirmada (ADX ${fv.adx14} < 17) en ${params.primaryTf}.`;
        } else if (Math.abs(fv.ema9To50DistPips) > Math.max(12, fv.atr14Pips * 1.9)) {
          abstentionKey = 'price_extended';
          abstentionDetail = `Precio sobreextendido (${fv.ema9To50DistPips >= 0 ? '+' : ''}${fv.ema9To50DistPips}p de EMA50) esperando corrección.`;
        } else {
          abstentionKey = 'pullback_incomplete';
          abstentionDetail = `Tendencia activa (ADX ${fv.adx14}), pero el retroceso/rechazo en vela cerrada todavía no terminó.`;
        }
      }
    }

    if (params.recordTelemetry !== false) {
      this.totalEvaluations += 1;
      if (winner) {
        this.totalOpportunitiesFound += 1;
      } else if (abstentionKey && abstentionDetail) {
        this.totalAbstentions += 1;
        this.abstentionCounts[abstentionKey].count += 1;
        this.abstentionCounts[abstentionKey].lastReason = abstentionDetail;
      }
    }

    return {
      winner,
      candidates: evaluated.slice(0, 6),
      scoreThreshold,
      abstentionKey,
      abstentionDetail,
      adaptiveSelector,
      bestCandidateScore: winner?.technicalScore ?? evaluated[0]?.technicalScore ?? 0,
    };
  }

  public getAbstentionTracker(): AbstentionTracker {
    return {
      totalEvaluations: this.totalEvaluations,
      totalOpportunitiesFound: this.totalOpportunitiesFound,
      totalAbstentions: this.totalAbstentions,
      byCategory: (Object.keys(this.abstentionCounts) as AbstentionCategoryStat['key'][]).map((key) => ({
        key,
        label: this.abstentionCounts[key].label,
        count: this.abstentionCounts[key].count,
        lastReason: this.abstentionCounts[key].lastReason,
      })),
    };
  }

  private causalScanCache = new Map<string, { key: string; trades: AutoTradeRecord[] }>();

  /**
   * Scans the visible closed candles causally (zero future leakage) using the exact
   * Smart Entry + Quant Research Pro rules to display verified chart entries (GANADA / PERDIDA).
   */
  public scanCausalChartTrades(params: {
    tf: Timeframe;
    spreadPips: number;
    accountBalanceUsd: number;
    brokerName: string;
    enabledPresets?: StrategyPresetId[];
  }): AutoTradeRecord[] {
    const closed = marketEngine.getClosedCandles(params.tf);
    const h1Closed = marketEngine.getClosedCandles('H1');
    if (closed.length < 44) return [];

    const windowStart = Math.max(0, closed.length - 120);
    const scanBars = closed.slice(windowStart);
    const lastBarTime = scanBars[scanBars.length - 1]?.time ?? 0;
    const presetSig = Array.isArray(params.enabledPresets) ? [...params.enabledPresets].sort().join(',') : 'all';
    const cacheKey = `${params.tf}-${scanBars.length}-${lastBarTime}-${presetSig}`;
    const cached = this.causalScanCache.get(params.tf);
    if (cached && cached.key === cacheKey) {
      return cached.trades.map((t) => ({ ...t }));
    }

    const ranking = this.getStrategyRanking();
    const disabledMap = new Map(ranking.map((r) => [r.strategyId, r.status === 'DESACTIVADA']));
    const allowedFromPresets = Array.isArray(params.enabledPresets)
      ? new Set<StrategyId>(params.enabledPresets.flatMap((p) => STRATEGY_PRESET_MAP[p] ?? []))
      : null;
    const effectiveSpread = Math.max(0.3, Math.min(1.3, params.spreadPips || 0.5));
    const commissionPerLot = 7.0; // $3.50 per side round-turn

    const trades: AutoTradeRecord[] = [];
    let i = 36;
    while (i < scanBars.length - 2) {
      const slice = scanBars.slice(0, i + 1);
      const curr = scanBars[i];
      const causalH1 = h1Closed.filter((hb) => hb.time <= curr.time);
      const closes = slice.map((c) => c.close);
      const adx = calcAdx(slice, 14);
      const rsi = calcRsi(closes, 14);
      const kalman = computeKalmanState(closes);
      const garch = computeGarchVolatility(closes);
      const detRegime: DetailedMarketRegime =
        garch.volRatio >= 1.42
          ? 'Alta Volatilidad'
          : adx >= 25
          ? 'Tendencia Fuerte'
          : adx >= 20
          ? 'Tendencia Débil'
          : 'Mercado Lateral';

      const adaptive = classifyAdaptiveRegime({
        adx,
        kalman,
        garch,
        detailedRegime: detRegime,
        rsi,
      });

      const setups = detectAllSetupsForBar({
        tf: params.tf,
        closedBars: slice,
        h1ClosedBars: causalH1.length >= 25 ? causalH1.slice(-65) : slice,
        bid: curr.close,
        ask: curr.close + effectiveSpread * 0.0001,
        spreadPips: effectiveSpread,
        session: 'Londres',
        isRollover: false,
        detailedRegime: detRegime,
      });

      const eligible = setups
        .filter((s) => !disabledMap.get(s.strategyId))
        .filter((s) => !allowedFromPresets || allowedFromPresets.has(s.strategyId))
        .filter((s) => adaptive.allowedStrategies.includes(s.strategyId))
        .filter((s) => s.technicalScore >= 72)
        .map((s) => {
          const evRes = this.computeExpectedValue({
            strategyId: s.strategyId,
            technicalScore: s.technicalScore,
            slPips: s.slPips,
            tpPips: s.tpPips,
            spreadPips: effectiveSpread,
            accountBalanceUsd: params.accountBalanceUsd,
          });
          const isBuy = s.direction === 'BUY';
          const kalmanOk =
            (isBuy && kalman.kalmanSlopePips >= -0.15) || (!isBuy && kalman.kalmanSlopePips <= 0.15);
          const metaScore = Math.round(
            Math.max(
              20,
              Math.min(
                94,
                36 +
                  (s.technicalScore - 65) * 0.95 +
                  (kalmanOk ? 9 : -8) +
                  (Math.abs(kalman.innovationZScore) <= 2.35 ? 6 : -14) +
                  8 +
                  6 +
                  (evRes.ev.positiveAfterCosts ? 7 : -14)
              )
            )
          );
          return { s, evRes, metaScore };
        })
        .filter((x) => !x.evRes.rejectedForMinLotRisk && x.evRes.ev.positiveAfterCosts && x.metaScore >= 60)
        .sort((a, b) => b.s.technicalScore - a.s.technicalScore);

      const pick = eligible[0];
      if (!pick) {
        i += 1;
        continue;
      }

      const { s, evRes } = pick;
      const meta = STRATEGIES.find((st) => st.id === s.strategyId)!;
      const sign = s.direction === 'BUY' ? 1 : -1;
      const entryPrice = round5(s.direction === 'BUY' ? curr.close + effectiveSpread * 0.0001 : curr.close);
      const initialSl = round5(entryPrice - sign * s.slPips * 0.0001);
      const tp1 = round5(entryPrice + sign * s.tpPips * 0.0001);
      const tp2 = round5(entryPrice + sign * s.tpPips * 1.45 * 0.0001);
      let activeSl = initialSl;
      let breakEvenMoved = false;
      let trailingActive = false;

      let exitPrice: number | null = null;
      let exitTime: number | null = null;
      let exitIdx = i;
      let exitReason: AutoTradeRecord['exitReason'] = 'TP1_ALCANZADO';

      for (let j = i + 1; j < scanBars.length; j += 1) {
        const b = scanBars[j];
        if (s.direction === 'BUY') {
          if (b.low <= activeSl) {
            exitPrice = activeSl;
            exitTime = b.time * 1000;
            exitIdx = j;
            exitReason = breakEvenMoved ? (trailingActive ? 'TRAILING_STOP' : 'BREAK_EVEN') : 'SL_ALCANZADO';
            break;
          }
          if (b.high >= tp1) {
            exitPrice = tp1;
            exitTime = b.time * 1000;
            exitIdx = j;
            exitReason = 'TP1_ALCANZADO';
            break;
          }
          const favPips = (b.high - entryPrice) / 0.0001;
          if (favPips >= s.slPips * 0.72 && !breakEvenMoved) {
            breakEvenMoved = true;
            activeSl = round5(entryPrice + Math.max(2.0, s.slPips * 0.22) * 0.0001);
          } else if (breakEvenMoved) {
            const trail = round5(b.high - Math.max(4.0, s.slPips * 0.55) * 0.0001);
            if (trail > activeSl + 0.00003) {
              activeSl = trail;
              trailingActive = true;
            }
          }
        } else {
          if (b.high >= activeSl) {
            exitPrice = activeSl;
            exitTime = b.time * 1000;
            exitIdx = j;
            exitReason = breakEvenMoved ? (trailingActive ? 'TRAILING_STOP' : 'BREAK_EVEN') : 'SL_ALCANZADO';
            break;
          }
          if (b.low <= tp1) {
            exitPrice = tp1;
            exitTime = b.time * 1000;
            exitIdx = j;
            exitReason = 'TP1_ALCANZADO';
            break;
          }
          const favPips = (entryPrice - b.low) / 0.0001;
          if (favPips >= s.slPips * 0.72 && !breakEvenMoved) {
            breakEvenMoved = true;
            activeSl = round5(entryPrice - Math.max(2.0, s.slPips * 0.22) * 0.0001);
          } else if (breakEvenMoved) {
            const trail = round5(b.low + Math.max(4.0, s.slPips * 0.55) * 0.0001);
            if (trail < activeSl - 0.00003) {
              activeSl = trail;
              trailingActive = true;
            }
          }
        }
      }

      if (exitPrice === null || exitTime === null) {
        i += 1;
        continue;
      }

      const lots = Math.max(0.01, Math.round((Math.max(1.5, params.accountBalanceUsd * 0.0025) / (s.slPips * 10)) * 100) / 100);
      const commissionUsd = round2(lots * commissionPerLot);
      const rawPips = ((s.direction === 'BUY' ? exitPrice - entryPrice : entryPrice - exitPrice) / 0.0001);
      const pnlPips = round2(rawPips - effectiveSpread * 0.5);
      const pnlUsd = round2(pnlPips * 10 * lots - commissionUsd);
      const status: AutoTradeRecord['status'] = pnlUsd >= 0 ? 'GANADA' : 'PERDIDA';

      trades.push({
        id: `CAUSAL-${params.tf}-${curr.time}`,
        signalId: `CAUSAL-${params.tf}-${curr.time}`,
        origin: 'VELAS_CAUSAL',
        openedAt: curr.time * 1000,
        closedAt: exitTime,
        symbol: 'EUR/USD',
        timeframe: params.tf,
        direction: s.direction,
        strategyId: s.strategyId,
        strategyName: meta.name,
        entryPrice,
        exitPrice: round5(exitPrice),
        stopLoss: round5(activeSl),
        initialStopLoss: initialSl,
        takeProfit1: tp1,
        takeProfit2: tp2,
        lots,
        riskUsd: round2(lots * s.slPips * 10),
        confidencePct: evRes.calibratedWinProbPct,
        technicalScore: s.technicalScore,
        status,
        exitReason,
        pnlPips,
        pnlUsd,
        commissionUsd,
        breakEvenMoved,
        trailingActive,
        brokerName: params.brokerName,
      });

      i = exitIdx + 2;
    }

    const latestFirst = trades.reverse().slice(0, 24);
    this.causalScanCache.set(params.tf, { key: cacheKey, trades: latestFirst });
    return latestFirst.map((t) => ({ ...t }));
  }
}

export const smartEntryEngine = new SmartEntryEngine();
