import crypto from 'node:crypto';
import type {
  Candle,
  CandlePattern,
  DetailedMarketRegime,
  FairValueGap,
  LiquidityZone,
  Mt5BridgeStatus,
  OrderBlock,
  QuantFeatureVector,
  StructureEvent,
  TechnicalSnapshot,
  Timeframe,
} from '../src/types/forex.ts';
import { quantDatabase } from './quantDatabase.ts';

const TIMEFRAME_SECONDS: Record<Timeframe, number> = {
  M1: 60,
  M5: 300,
  M15: 900,
  M30: 1800,
  H1: 3600,
  H4: 14400,
  D1: 86400,
};

export const ALL_TIMEFRAMES: Timeframe[] = ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1'];

const YAHOO_PARAMS: Record<Exclude<Timeframe, 'H4'>, string> = {
  M1: 'interval=1m&range=1d',
  M5: 'interval=5m&range=5d',
  M15: 'interval=15m&range=5d',
  M30: 'interval=30m&range=1mo',
  H1: 'interval=60m&range=1mo',
  D1: 'interval=1d&range=6mo',
};

const KRAKEN_INTERVAL: Record<Timeframe, number> = {
  M1: 1,
  M5: 5,
  M15: 15,
  M30: 30,
  H1: 60,
  H4: 240,
  D1: 1440,
};

const TF_CACHE_TTL_MS: Record<Timeframe, number> = {
  M1: 45_000,
  M5: 75_000,
  M15: 90_000,
  M30: 180_000,
  H1: 240_000,
  H4: 480_000,
  D1: 900_000,
};

const BROWSER_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'application/json, text/plain, */*',
  'Accept-Language': 'en-US,en;q=0.9',
};

function round5(val: number): number {
  return Math.round(val * 100000) / 100000;
}

function calculateEMA(values: number[], period: number): number[] {
  if (values.length === 0) return [];
  const k = 2 / (period + 1);
  const result: number[] = [values[0]];
  for (let i = 1; i < values.length; i += 1) {
    result.push(values[i] * k + result[i - 1] * (1 - k));
  }
  return result;
}

function calculateRSI(closes: number[], period = 14): number {
  if (closes.length < period + 1) return 50;
  let gains = 0;
  let losses = 0;
  const start = closes.length - period;
  for (let i = start; i < closes.length; i += 1) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gains += diff;
    else losses += Math.abs(diff);
  }
  const avgGain = gains / period;
  const avgLoss = losses / period;
  if (avgLoss === 0) return 92;
  const rs = avgGain / avgLoss;
  return Math.round((100 - 100 / (1 + rs)) * 10) / 10;
}

function calculateATR(candles: Candle[], period = 14): number {
  if (candles.length < period + 1) return 0.0008;
  let sumTr = 0;
  const start = candles.length - period;
  for (let i = start; i < candles.length; i += 1) {
    const curr = candles[i];
    const prev = candles[i - 1];
    const tr = Math.max(
      curr.high - curr.low,
      Math.abs(curr.high - prev.close),
      Math.abs(curr.low - prev.close)
    );
    sumTr += tr;
  }
  return sumTr / period;
}

function calculateADX(candles: Candle[], period = 14): number {
  if (candles.length < period + 2) return 18;
  let sumPlusDm = 0;
  let sumMinusDm = 0;
  let sumTr = 0;
  const start = Math.max(1, candles.length - period);
  for (let i = start; i < candles.length; i += 1) {
    const curr = candles[i];
    const prev = candles[i - 1];
    const upMove = curr.high - prev.high;
    const downMove = prev.low - curr.low;
    sumPlusDm += upMove > downMove && upMove > 0 ? upMove : 0;
    sumMinusDm += downMove > upMove && downMove > 0 ? downMove : 0;
    sumTr += Math.max(
      curr.high - curr.low,
      Math.abs(curr.high - prev.close),
      Math.abs(curr.low - prev.close)
    );
  }
  if (sumTr <= 0.00001) return 15;
  const plusDi = (sumPlusDm / sumTr) * 100;
  const minusDi = (sumMinusDm / sumTr) * 100;
  const denom = plusDi + minusDi;
  if (denom <= 0.0001) return 15;
  const dx = (Math.abs(plusDi - minusDi) / denom) * 100;
  return Math.round(Math.max(8, Math.min(68, dx)) * 10) / 10;
}

function calculateBollinger(closes: number[], period = 20, mult = 2): { upper: number; middle: number; lower: number } {
  const slice = closes.slice(-period);
  if (slice.length === 0) return { upper: 1.095, middle: 1.094, lower: 1.093 };
  const mean = slice.reduce((a, b) => a + b, 0) / slice.length;
  const variance = slice.reduce((acc, v) => acc + (v - mean) ** 2, 0) / slice.length;
  const std = Math.sqrt(variance);
  return {
    upper: round5(mean + mult * std),
    middle: round5(mean),
    lower: round5(mean - mult * std),
  };
}

function deduplicateCandles(bars: Candle[]): { cleaned: Candle[]; duplicatesRemoved: number } {
  const map = new Map<number, Candle>();
  let duplicatesRemoved = 0;
  for (const b of bars) {
    if (!b || !Number.isFinite(b.time) || b.open <= 0.6 || b.open >= 1.6) continue;
    if (map.has(b.time)) duplicatesRemoved += 1;
    map.set(b.time, b);
  }
  const cleaned = Array.from(map.values()).sort((a, b) => a.time - b.time);
  return { cleaned, duplicatesRemoved };
}

class MarketEngine {
  private candlesByTf = new Map<Timeframe, Candle[]>();
  private lastCandleFetchByTf = new Map<Timeframe, number>();
  private yahooCooldownUntil = 0;
  private candleSource: 'MT5_BROKER_DIRECTO' | 'YAHOO_FINANCE_REAL' | 'KRAKEN_OHLC_REAL' | 'SWISSQUOTE_TICKS' | 'SIN_VELAS' = 'SIN_VELAS';
  private lastCandleSyncAt = 0;

  private bid = 1.09445;
  private ask = 1.09457;
  private spreadPips = 1.2;
  private dataSource: 'MT5_BROKER_DIRECTO' | 'SWISSQUOTE_BBO_REAL' | 'YAHOO_FINANCE_REAL' | 'SIN_CONEXION' = 'SIN_CONEXION';
  private lastTickTimestamp = 0;
  private isFetchingQuote = false;
  private isFetchingCandles = false;

  // Engineering quality counters (Section 9)
  private duplicateCandlesRemoved = 0;
  private missedTicksDetected = 0;
  private outOfRangeRejected = 0;
  private mt5ReconnectCount = 0;
  private feedLatencyMs = 42;

  // Direct MetaTrader 5 Bridge State
  private mt5BridgeToken: string = crypto.randomBytes(20).toString('hex');
  private mt5Status: Mt5BridgeStatus = {
    connected: false,
    brokerServer: null,
    accountLoginMasked: null,
    lastTickAt: 0,
    lastBid: null,
    lastAsk: null,
    ticksReceived: 0,
    accountBalanceUsd: null,
    accountEquityUsd: null,
    freeMarginUsd: null,
    marginLevelPct: null,
  };

  constructor() {
    for (const tf of ALL_TIMEFRAMES) {
      this.candlesByTf.set(tf, []);
      this.lastCandleFetchByTf.set(tf, 0);
    }
  }

  public getMt5BridgeToken(): string {
    return this.mt5BridgeToken;
  }

  public rotateMt5BridgeToken(): string {
    this.mt5BridgeToken = crypto.randomBytes(20).toString('hex');
    return this.mt5BridgeToken;
  }

  public getMt5Status(): Mt5BridgeStatus {
    const now = Date.now();
    const active = this.mt5Status.lastTickAt > 0 && now - this.mt5Status.lastTickAt <= 15000;
    return { ...this.mt5Status, connected: active };
  }

  public isMt5LiveActive(): boolean {
    return this.mt5Status.lastTickAt > 0 && Date.now() - this.mt5Status.lastTickAt <= 12000;
  }

  public getEngineeringStats(): {
    duplicateCandlesRemoved: number;
    missedTicksDetected: number;
    outOfRangeRejected: number;
    mt5ReconnectCount: number;
    feedLatencyMs: number;
    candleSource: string;
    lastCandleSyncAt: number;
    candlesCountM15: number;
  } {
    return {
      duplicateCandlesRemoved: this.duplicateCandlesRemoved,
      missedTicksDetected: this.missedTicksDetected,
      outOfRangeRejected: this.outOfRangeRejected,
      mt5ReconnectCount: this.mt5ReconnectCount,
      feedLatencyMs: this.feedLatencyMs,
      candleSource: this.candleSource,
      lastCandleSyncAt: this.lastCandleSyncAt,
      candlesCountM15: (this.candlesByTf.get('M15') ?? []).length,
    };
  }

  public ingestMt5Tick(payload: {
    bid: number;
    ask: number;
    brokerServer?: string;
    accountLogin?: string;
    balance?: number;
    equity?: number;
    freeMargin?: number;
    marginLevel?: number;
    timeframe?: Timeframe;
    candles?: Candle[];
  }): void {
    const bid = round5(payload.bid);
    const ask = round5(payload.ask);
    const spreadCheck = (ask - bid) / 0.0001;
    if (bid < 0.7 || bid > 1.55 || ask < bid || spreadCheck > 35) {
      this.outOfRangeRejected += 1;
      return;
    }

    const now = Date.now();
    if (this.mt5Status.lastTickAt > 0 && now - this.mt5Status.lastTickAt > 15000) {
      this.mt5ReconnectCount += 1;
    }
    if (this.lastTickTimestamp > 0 && now - this.lastTickTimestamp > 8000) {
      this.missedTicksDetected += 1;
    }

    this.bid = bid;
    this.ask = ask;
    this.spreadPips = Math.max(0, Math.round(spreadCheck * 10) / 10);
    this.lastTickTimestamp = now;
    this.dataSource = 'MT5_BROKER_DIRECTO';
    this.feedLatencyMs = 14;

    const maskedLogin = payload.accountLogin
      ? `MT5-••••${payload.accountLogin.slice(-4)}`
      : this.mt5Status.accountLoginMasked;

    this.mt5Status = {
      connected: true,
      brokerServer: payload.brokerServer?.slice(0, 80) ?? this.mt5Status.brokerServer ?? 'MetaTrader 5 Terminal',
      accountLoginMasked: maskedLogin,
      lastTickAt: now,
      lastBid: bid,
      lastAsk: ask,
      ticksReceived: this.mt5Status.ticksReceived + 1,
      accountBalanceUsd: typeof payload.balance === 'number' ? payload.balance : this.mt5Status.accountBalanceUsd,
      accountEquityUsd: typeof payload.equity === 'number' ? payload.equity : this.mt5Status.accountEquityUsd,
      freeMarginUsd: typeof payload.freeMargin === 'number' ? payload.freeMargin : this.mt5Status.freeMarginUsd,
      marginLevelPct: typeof payload.marginLevel === 'number' ? payload.marginLevel : this.mt5Status.marginLevelPct,
    };

    if (payload.timeframe && Array.isArray(payload.candles) && payload.candles.length > 10) {
      const { cleaned, duplicatesRemoved } = deduplicateCandles(payload.candles);
      this.duplicateCandlesRemoved += duplicatesRemoved;
      if (cleaned.length > 10) {
        const sliced = cleaned.slice(-160);
        this.candlesByTf.set(payload.timeframe, sliced);
        this.candleSource = 'MT5_BROKER_DIRECTO';
        this.lastCandleSyncAt = now;
        const lastBar = sliced[sliced.length - 1];
        quantDatabase.syncCandleSnapshot(payload.timeframe, sliced.length, lastBar.close, lastBar.time);
      }
    }

    this.applyLivePriceToCandles(bid, Math.floor(now / 1000));
    quantDatabase.recordTick({
      symbol: 'EUR/USD',
      bid,
      ask,
      spreadPips: this.spreadPips,
      source: 'MT5_BROKER_DIRECTO',
      utcIso: new Date(now).toISOString(),
    });
  }

  public async refreshAllTimeframes(force = false): Promise<void> {
    if (this.isFetchingCandles) return;
    this.isFetchingCandles = true;
    const now = Date.now();
    try {
      const entries = Object.entries(YAHOO_PARAMS) as Array<[Exclude<Timeframe, 'H4'>, string]>;
      for (const [tf, query] of entries) {
        const existingCount = (this.candlesByTf.get(tf) ?? []).length;
        const lastFetch = this.lastCandleFetchByTf.get(tf) ?? 0;
        const ttl = TF_CACHE_TTL_MS[tf];
        if (!force && existingCount >= 40 && now - lastFetch < ttl) {
          continue;
        }

        let loaded = false;
        if (now >= this.yahooCooldownUntil) {
          loaded = await this.fetchYahooCandles(tf, query);
        }
        if (!loaded) {
          await this.fetchKrakenCandles(tf);
        }
        this.lastCandleFetchByTf.set(tf, Date.now());
      }

      // Build/refresh H4 candles: prefer Kraken native 240m if H1 is sparse, else aggregate real H1 bars
      const h1 = this.candlesByTf.get('H1') ?? [];
      if (h1.length >= 20) {
        const h4Map = new Map<number, Candle>();
        for (const bar of h1) {
          const bucket = Math.floor(bar.time / 14400) * 14400;
          const existing = h4Map.get(bucket);
          if (!existing) {
            h4Map.set(bucket, { ...bar, time: bucket });
          } else {
            existing.high = Math.max(existing.high, bar.high);
            existing.low = Math.min(existing.low, bar.low);
            existing.close = bar.close;
            existing.volume += bar.volume;
          }
        }
        const h4List = Array.from(h4Map.values()).sort((a, b) => a.time - b.time).slice(-140);
        this.candlesByTf.set('H4', h4List);
      } else if (force || (this.candlesByTf.get('H4') ?? []).length < 20) {
        await this.fetchKrakenCandles('H4');
      }

      if (this.lastTickTimestamp === 0) {
        await this.fetchLiveSwissquoteTick();
      }
    } finally {
      this.isFetchingCandles = false;
    }
  }

  private async fetchYahooCandles(tf: Exclude<Timeframe, 'H4'>, query: string): Promise<boolean> {
    const hosts = ['query2.finance.yahoo.com', 'query1.finance.yahoo.com'];
    for (const host of hosts) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 4500);
        const res = await fetch(`https://${host}/v8/finance/chart/EURUSD=X?${query}`, {
          headers: BROWSER_HEADERS,
          signal: controller.signal,
        });
        clearTimeout(timer);

        if (res.status === 429) {
          this.yahooCooldownUntil = Date.now() + 5 * 60 * 1000;
          return false;
        }
        if (!res.ok) continue;

        const json = (await res.json()) as {
          chart?: {
            result?: Array<{
              meta?: { regularMarketPrice?: number; regularMarketTime?: number };
              timestamp?: number[];
              indicators?: {
                quote?: Array<{
                  open?: Array<number | null>;
                  high?: Array<number | null>;
                  low?: Array<number | null>;
                  close?: Array<number | null>;
                  volume?: Array<number | null>;
                }>;
              };
            }>;
          };
        };

        const result = json.chart?.result?.[0];
        if (!result || !Array.isArray(result.timestamp) || !result.indicators?.quote?.[0]) continue;
        const q = result.indicators.quote[0];
        const bars: Candle[] = [];

        for (let i = 0; i < result.timestamp.length; i += 1) {
          const o = q.open?.[i];
          const h = q.high?.[i];
          const l = q.low?.[i];
          const c = q.close?.[i];
          if (typeof o === 'number' && typeof h === 'number' && typeof l === 'number' && typeof c === 'number') {
            bars.push({
              time: result.timestamp[i],
              open: round5(o),
              high: round5(h),
              low: round5(l),
              close: round5(c),
              volume: typeof q.volume?.[i] === 'number' && q.volume[i]! > 0 ? Math.round(q.volume[i]!) : 1000,
            });
          }
        }

        if (bars.length > 15) {
          const flatCount = bars.filter((b) => Math.abs(b.high - b.low) < 0.00001).length;
          if (flatCount / bars.length >= 0.45) {
            return false;
          }
          const { cleaned, duplicatesRemoved } = deduplicateCandles(bars);
          this.duplicateCandlesRemoved += duplicatesRemoved;
          const sliced = cleaned.slice(-160);
          this.candlesByTf.set(tf, sliced);
          this.lastCandleSyncAt = Date.now();
          if (this.candleSource !== 'MT5_BROKER_DIRECTO') {
            this.candleSource = 'YAHOO_FINANCE_REAL';
          }
          const lastBar = sliced[sliced.length - 1];
          quantDatabase.syncCandleSnapshot(tf, sliced.length, lastBar.close, lastBar.time);
          if (!this.isMt5LiveActive() && this.dataSource === 'SIN_CONEXION' && typeof result.meta?.regularMarketPrice === 'number') {
            const spot = round5(result.meta.regularMarketPrice);
            this.bid = spot;
            this.ask = round5(spot + 0.00004);
            this.spreadPips = 0.4;
            this.lastTickTimestamp = Date.now();
            this.dataSource = 'YAHOO_FINANCE_REAL';
          }
          return true;
        }
      } catch {
        // try next Yahoo host or fallback
      }
    }
    return false;
  }

  private async fetchKrakenCandles(tf: Timeframe): Promise<boolean> {
    try {
      const interval = KRAKEN_INTERVAL[tf];
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      const res = await fetch(`https://api.kraken.com/0/public/OHLC?pair=EURUSD&interval=${interval}`, {
        headers: BROWSER_HEADERS,
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) return false;

      const json = (await res.json()) as {
        error?: string[];
        result?: Record<string, Array<[number, string, string, string, string, string, string, number]>>;
      };
      const pairKey = Object.keys(json.result ?? {}).find((k) => k !== 'last');
      const rows = pairKey ? json.result?.[pairKey] : undefined;
      if (!Array.isArray(rows) || rows.length < 15) return false;

      const bars: Candle[] = rows.map((r) => ({
        time: Number(r[0]),
        open: round5(Number(r[1])),
        high: round5(Number(r[2])),
        low: round5(Number(r[3])),
        close: round5(Number(r[4])),
        volume: Math.max(10, Math.round(Number(r[7]) || 100)),
      }));

      const { cleaned, duplicatesRemoved } = deduplicateCandles(bars);
      this.duplicateCandlesRemoved += duplicatesRemoved;
      if (cleaned.length < 15) return false;

      const sliced = cleaned.slice(-160);
      this.candlesByTf.set(tf, sliced);
      this.lastCandleSyncAt = Date.now();
      if (this.candleSource !== 'MT5_BROKER_DIRECTO') {
        this.candleSource = 'KRAKEN_OHLC_REAL';
      }
      const lastBar = sliced[sliced.length - 1];
      quantDatabase.syncCandleSnapshot(tf, sliced.length, lastBar.close, lastBar.time);
      return true;
    } catch {
      return false;
    }
  }

  public async fetchLiveSwissquoteTick(): Promise<{ bid: number; ask: number; spreadPips: number }> {
    // If direct MetaTrader 5 bridge is streaming live, prioritize MT5 broker quotes!
    if (this.isMt5LiveActive()) {
      this.dataSource = 'MT5_BROKER_DIRECTO';
      return { bid: this.bid, ask: this.ask, spreadPips: this.spreadPips };
    }

    if (this.isFetchingQuote) {
      return { bid: this.bid, ask: this.ask, spreadPips: this.spreadPips };
    }

    this.isFetchingQuote = true;
    const t0 = performance.now();
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      const res = await fetch('https://forex-data-feed.swissquote.com/public-quotes/bboquotes/instrument/EUR/USD', {
        headers: BROWSER_HEADERS,
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (res.ok) {
        const data = (await res.json()) as Array<{
          ts?: number;
          spreadProfilePrices?: Array<{ spreadProfile?: string; bid?: number; ask?: number }>;
        }>;
        const firstServer = data?.[0];
        const prime =
          firstServer?.spreadProfilePrices?.find((p) => p.spreadProfile === 'prime') ??
          firstServer?.spreadProfilePrices?.find((p) => p.spreadProfile === 'standard') ??
          firstServer?.spreadProfilePrices?.[0];

        if (prime && typeof prime.bid === 'number' && typeof prime.ask === 'number') {
          const b = round5(prime.bid);
          const a = round5(prime.ask);
          const spr = (a - b) / 0.0001;
          if (b < 0.7 || b > 1.55 || a < b || spr > 35) {
            this.outOfRangeRejected += 1;
            return { bid: this.bid, ask: this.ask, spreadPips: this.spreadPips };
          }
          const now = Date.now();
          if (this.lastTickTimestamp > 0 && now - this.lastTickTimestamp > 9000) {
            this.missedTicksDetected += 1;
          }
          this.bid = b;
          this.ask = a;
          this.spreadPips = Math.max(0, Math.round(spr * 10) / 10);
          this.lastTickTimestamp = now;
          this.dataSource = 'SWISSQUOTE_BBO_REAL';
          this.feedLatencyMs = Math.max(12, Math.round(performance.now() - t0));
          this.applyLivePriceToCandles(this.bid, Math.floor(now / 1000));
          quantDatabase.recordTick({
            symbol: 'EUR/USD',
            bid: this.bid,
            ask: this.ask,
            spreadPips: this.spreadPips,
            source: 'SWISSQUOTE_BBO_REAL',
            utcIso: new Date(now).toISOString(),
          });
          return { bid: this.bid, ask: this.ask, spreadPips: this.spreadPips };
        }
      }
    } catch {
      // Transient Swissquote error: keep last real quote
    } finally {
      this.isFetchingQuote = false;
    }

    return { bid: this.bid, ask: this.ask, spreadPips: this.spreadPips };
  }

  private applyLivePriceToCandles(price: number, nowSec: number): void {
    for (const tf of ALL_TIMEFRAMES) {
      const list = this.candlesByTf.get(tf) ?? [];
      const tfSec = TIMEFRAME_SECONDS[tf];
      const bucketTime = Math.floor(nowSec / tfSec) * tfSec;

      if (list.length === 0) {
        list.push({
          time: bucketTime,
          open: price,
          high: price,
          low: price,
          close: price,
          volume: 100,
        });
        this.candlesByTf.set(tf, list);
        if (this.candleSource === 'SIN_VELAS') this.candleSource = 'SWISSQUOTE_TICKS';
        continue;
      }

      const last = list[list.length - 1];
      const lastBucket = Math.floor(last.time / tfSec) * tfSec;

      if (bucketTime > lastBucket) {
        list.push({
          time: bucketTime,
          open: last.close,
          high: Math.max(last.close, price),
          low: Math.min(last.close, price),
          close: price,
          volume: 100,
        });
        if (list.length > 160) list.shift();
      } else {
        last.close = price;
        if (price > last.high) last.high = price;
        if (price < last.low) last.low = price;
      }
    }
  }

  public getCandles(tf: Timeframe): Candle[] {
    return this.candlesByTf.get(tf) ?? [];
  }

  public getClosedCandles(tf: Timeframe): Candle[] {
    const raw = this.getCandles(tf);
    return raw.length > 2 ? raw.slice(0, -1) : raw;
  }

  public getQuote(): {
    bid: number;
    ask: number;
    spreadPips: number;
    dataSource: 'MT5_BROKER_DIRECTO' | 'SWISSQUOTE_BBO_REAL' | 'YAHOO_FINANCE_REAL' | 'SIN_CONEXION';
    lastTickTimestamp: number;
    candleSource: 'MT5_BROKER_DIRECTO' | 'YAHOO_FINANCE_REAL' | 'KRAKEN_OHLC_REAL' | 'SWISSQUOTE_TICKS' | 'SIN_VELAS';
    lastCandleSyncAt: number;
  } {
    return {
      bid: this.bid,
      ask: this.ask,
      spreadPips: this.spreadPips,
      dataSource: this.dataSource,
      lastTickTimestamp: this.lastTickTimestamp,
      candleSource: this.candleSource,
      lastCandleSyncAt: this.lastCandleSyncAt,
    };
  }

  public getSessionInfo(): {
    session: 'Londres' | 'Nueva York' | 'Solapamiento LON/NY' | 'Asia / Sídney';
    utcHour: number;
    isRollover: boolean;
    isLowLiquidity: boolean;
  } {
    const nowUtc = new Date();
    const utcHour = nowUtc.getUTCHours();
    const utcMin = nowUtc.getUTCMinutes();
    let session: 'Londres' | 'Nueva York' | 'Solapamiento LON/NY' | 'Asia / Sídney';
    if (utcHour >= 12 && utcHour < 16) session = 'Solapamiento LON/NY';
    else if (utcHour >= 7 && utcHour < 12) session = 'Londres';
    else if (utcHour >= 16 && utcHour < 21) session = 'Nueva York';
    else session = 'Asia / Sídney';

    // Real broker rollover spread-widening window: 21:55 - 22:15 UTC
    const isRollover = (utcHour === 21 && utcMin >= 55) || (utcHour === 22 && utcMin < 15);
    const isLowLiquidity = utcHour >= 22 || utcHour < 6;
    return { session, utcHour, isRollover, isLowLiquidity };
  }

  public getSession(): 'Londres' | 'Nueva York' | 'Solapamiento LON/NY' | 'Asia / Sídney' {
    return this.getSessionInfo().session;
  }

  public analyzeTimeframe(tf: Timeframe): TechnicalSnapshot {
    const candles = this.getCandles(tf);
    if (candles.length < 5) {
      return {
        timeframe: tf,
        trend: 'LATERAL',
        ema20: this.bid,
        ema50: this.bid,
        ema200: this.bid,
        rsi14: 50,
        macdLine: 0,
        macdSignal: 0,
        macdHistogram: 0,
        atr14Pips: 8,
        supports: [round5(this.bid - 0.001)],
        resistances: [round5(this.bid + 0.001)],
        orderBlocks: [],
        fvgs: [],
        liquidityZones: [],
        structureEvents: [],
        patterns: [],
        momentumScore: 0,
      };
    }

    const closes = candles.map((c) => c.close);
    const ema20Arr = calculateEMA(closes, 20);
    const ema50Arr = calculateEMA(closes, 50);
    const ema200Arr = calculateEMA(closes, 200);
    const ema12Arr = calculateEMA(closes, 12);
    const ema26Arr = calculateEMA(closes, 26);

    const macdArr = ema12Arr.map((v, i) => v - ema26Arr[i]);
    const signalArr = calculateEMA(macdArr, 9);

    const lastIdx = candles.length - 1;
    const price = closes[lastIdx];
    const ema20 = round5(ema20Arr[lastIdx]);
    const ema50 = round5(ema50Arr[lastIdx]);
    const ema200 = round5(ema200Arr[lastIdx]);
    const rsi14 = calculateRSI(closes, 14);
    const macdLine = Math.round(macdArr[lastIdx] * 100000) / 100000;
    const macdSignal = Math.round(signalArr[lastIdx] * 100000) / 100000;
    const macdHistogram = Math.round((macdLine - macdSignal) * 100000) / 100000;
    const atr = calculateATR(candles, 14);
    const atr14Pips = Math.max(1.5, Math.round((atr / 0.0001) * 10) / 10);

    let trend: TechnicalSnapshot['trend'] = 'LATERAL';
    if (price > ema20 && ema20 > ema50) trend = 'ALCISTA';
    else if (price < ema20 && ema20 < ema50) trend = 'BAJISTA';

    const supportsSet: number[] = [];
    const resistancesSet: number[] = [];
    for (let i = Math.max(2, candles.length - 70); i < candles.length - 2; i += 1) {
      const c = candles[i];
      if (c.low < candles[i - 1].low && c.low < candles[i + 1].low && c.low < candles[i - 2].low && c.low < candles[i + 2].low) {
        supportsSet.push(round5(c.low));
      }
      if (c.high > candles[i - 1].high && c.high > candles[i + 1].high && c.high > candles[i - 2].high && c.high > candles[i + 2].high) {
        resistancesSet.push(round5(c.high));
      }
    }
    const supports = supportsSet.filter((s) => s < price).slice(-3);
    const resistances = resistancesSet.filter((r) => r > price).slice(-3);
    if (supports.length === 0) supports.push(round5(price - atr * 1.8));
    if (resistances.length === 0) resistances.push(round5(price + atr * 1.8));

    const orderBlocks: OrderBlock[] = [];
    for (let i = Math.max(2, candles.length - 45); i < candles.length - 3; i += 1) {
      const curr = candles[i];
      const next = candles[i + 1];
      const next2 = candles[i + 2];
      const bodyNext = Math.abs(next.close - next.open);
      if (curr.close < curr.open && next.close > next.open && next2.close > curr.high && bodyNext > atr * 0.75) {
        const mitigated = candles.slice(i + 3).some((b) => b.low <= curr.high);
        orderBlocks.push({
          id: `OB-B-${tf}-${i}`,
          type: 'bullish',
          high: curr.high,
          low: curr.low,
          time: curr.time,
          mitigated,
          strength: Math.min(96, Math.round(68 + (bodyNext / Math.max(0.00005, atr)) * 14)),
        });
      } else if (curr.close > curr.open && next.close < next.open && next2.close < curr.low && bodyNext > atr * 0.75) {
        const mitigated = candles.slice(i + 3).some((b) => b.high >= curr.low);
        orderBlocks.push({
          id: `OB-S-${tf}-${i}`,
          type: 'bearish',
          high: curr.high,
          low: curr.low,
          time: curr.time,
          mitigated,
          strength: Math.min(96, Math.round(68 + (bodyNext / Math.max(0.00005, atr)) * 14)),
        });
      }
    }

    const fvgs: FairValueGap[] = [];
    for (let i = Math.max(2, candles.length - 35); i < candles.length - 1; i += 1) {
      const c1 = candles[i - 1];
      const c3 = candles[i + 1];
      if (c3.low > c1.high + 0.00003) {
        const filled = candles.slice(i + 2).some((b) => b.low <= c1.high);
        fvgs.push({
          id: `FVG-B-${tf}-${i}`,
          type: 'bullish',
          top: c3.low,
          bottom: c1.high,
          time: candles[i].time,
          filled,
        });
      } else if (c3.high < c1.low - 0.00003) {
        const filled = candles.slice(i + 2).some((b) => b.high >= c1.low);
        fvgs.push({
          id: `FVG-S-${tf}-${i}`,
          type: 'bearish',
          top: c1.low,
          bottom: c3.high,
          time: candles[i].time,
          filled,
        });
      }
    }

    const recentSlice = candles.slice(-50);
    const maxRecentHigh = Math.max(...recentSlice.map((c) => c.high));
    const minRecentLow = Math.min(...recentSlice.map((c) => c.low));
    const liquidityZones: LiquidityZone[] = [
      {
        id: `BSL-${tf}`,
        type: 'BSL',
        price: round5(maxRecentHigh),
        swept: candles[lastIdx].high >= maxRecentHigh && candles[lastIdx].close < maxRecentHigh,
        label: 'Liquidez Buy-Side (BSL)',
      },
      {
        id: `SSL-${tf}`,
        type: 'SSL',
        price: round5(minRecentLow),
        swept: candles[lastIdx].low <= minRecentLow && candles[lastIdx].close > minRecentLow,
        label: 'Liquidez Sell-Side (SSL)',
      },
    ];

    const structureEvents: StructureEvent[] = [];
    if (candles.length > 24) {
      const prev20High = Math.max(...candles.slice(-24, -4).map((c) => c.high));
      const prev20Low = Math.min(...candles.slice(-24, -4).map((c) => c.low));
      if (price > prev20High) {
        structureEvents.push({
          id: `BOS-U-${tf}`,
          type: trend === 'ALCISTA' ? 'BOS' : 'CHoCH',
          direction: 'bullish',
          price: round5(prev20High),
          time: candles[lastIdx].time,
          label: trend === 'ALCISTA' ? 'Ruptura de Estructura (BOS Alcista)' : 'Cambio de Carácter (CHoCH Alcista)',
        });
      } else if (price < prev20Low) {
        structureEvents.push({
          id: `BOS-D-${tf}`,
          type: trend === 'BAJISTA' ? 'BOS' : 'CHoCH',
          direction: 'bearish',
          price: round5(prev20Low),
          time: candles[lastIdx].time,
          label: trend === 'BAJISTA' ? 'Ruptura de Estructura (BOS Bajista)' : 'Cambio de Carácter (CHoCH Bajista)',
        });
      }
    }

    const patterns: CandlePattern[] = [];
    const cPrev = candles[lastIdx - 1];
    const cCurr = candles[lastIdx];
    const bodyPrev = Math.abs(cPrev.close - cPrev.open);
    const bodyCurr = Math.abs(cCurr.close - cCurr.open);
    const rangeCurr = Math.max(0.00001, cCurr.high - cCurr.low);
    const lowerWick = Math.min(cCurr.open, cCurr.close) - cCurr.low;
    const upperWick = cCurr.high - Math.max(cCurr.open, cCurr.close);

    if (cPrev.close < cPrev.open && cCurr.close > cCurr.open && cCurr.close > cPrev.open && cCurr.open <= cPrev.close) {
      patterns.push({ name: 'Envolvente Alcista', bias: 'alcista', time: cCurr.time, confidence: 84 });
    } else if (cPrev.close > cPrev.open && cCurr.close < cCurr.open && cCurr.close < cPrev.open && cCurr.open >= cPrev.close) {
      patterns.push({ name: 'Envolvente Bajista', bias: 'bajista', time: cCurr.time, confidence: 84 });
    }
    if (lowerWick > bodyCurr * 2.1 && upperWick < rangeCurr * 0.25) {
      patterns.push({ name: 'Pin Bar Alcista (Martillo)', bias: 'alcista', time: cCurr.time, confidence: 79 });
    } else if (upperWick > bodyCurr * 2.1 && lowerWick < rangeCurr * 0.25) {
      patterns.push({ name: 'Pin Bar Bajista (Estrella Fugaz)', bias: 'bajista', time: cCurr.time, confidence: 79 });
    }
    if (bodyCurr < rangeCurr * 0.16 && bodyPrev > 0) {
      patterns.push({ name: 'Doji de Indecisión Institucional', bias: 'neutral', time: cCurr.time, confidence: 71 });
    }

    const emaDiffScore = ((ema20 - ema50) / Math.max(0.0001, atr)) * 22;
    const rsiScore = (rsi14 - 50) * 1.3;
    const macdScore = (macdHistogram / Math.max(0.00005, atr)) * 45;
    const momentumScore = Math.max(-100, Math.min(100, Math.round(emaDiffScore + rsiScore + macdScore)));

    return {
      timeframe: tf,
      trend,
      ema20,
      ema50,
      ema200,
      rsi14,
      macdLine,
      macdSignal,
      macdHistogram,
      atr14Pips,
      supports,
      resistances,
      orderBlocks: orderBlocks.slice(-4),
      fvgs: fvgs.slice(-4),
      liquidityZones,
      structureEvents,
      patterns,
      momentumScore,
    };
  }

  public analyzeAllTimeframes(): Record<Timeframe, TechnicalSnapshot> {
    const out = {} as Record<Timeframe, TechnicalSnapshot>;
    for (const tf of ALL_TIMEFRAMES) {
      out[tf] = this.analyzeTimeframe(tf);
    }
    return out;
  }

  public computeQuantFeatures(tf: Timeframe = 'M15'): QuantFeatureVector {
    const rawCandles = this.getCandles(tf);
    const snap = this.analyzeTimeframe(tf);
    const now = new Date();
    const utcHour = now.getUTCHours();
    const dayNames = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];

    // Use strictly closed candles for stable indicator features, flag forming candle separately
    const closedCandles = rawCandles.length > 25 ? rawCandles.slice(0, -1) : rawCandles;
    const formingCandle = rawCandles[rawCandles.length - 1];
    const closes = closedCandles.map((c) => c.close);

    const ema9Arr = calculateEMA(closes, 9);
    const ema21Arr = calculateEMA(closes, 21);
    const ema50Arr = calculateEMA(closes, 50);
    const ema200Arr = calculateEMA(closes, 200);

    const ema9 = round5(ema9Arr[ema9Arr.length - 1] ?? this.bid);
    const ema21 = round5(ema21Arr[ema21Arr.length - 1] ?? this.bid);
    const ema50 = round5(ema50Arr[ema50Arr.length - 1] ?? this.bid);
    const ema200 = round5(ema200Arr[ema200Arr.length - 1] ?? this.bid);
    const adx14 = calculateADX(closedCandles, 14);
    const bb = calculateBollinger(closes, 20, 2);
    const bollingerWidthPips = Math.round(((bb.upper - bb.lower) / 0.0001) * 10) / 10;

    // Tick-volume weighted VWAP (strictly labeled as tick-volume basis)
    const recent24 = closedCandles.slice(-24);
    let pvSum = 0;
    let vSum = 0;
    for (const c of recent24) {
      const typical = (c.high + c.low + c.close) / 3;
      const vol = Math.max(1, c.volume);
      pvSum += typical * vol;
      vSum += vol;
    }
    const tickVwap = vSum > 0 ? round5(pvSum / vSum) : this.bid;
    const avgVol = recent24.length > 0 ? vSum / recent24.length : 1000;
    const lastVol = formingCandle?.volume ?? 1000;
    const tickVolumeRatio = Math.round((lastVol / Math.max(1, avgVol)) * 100) / 100;

    // Daily High / Low distance
    const m15 = this.getCandles('M15');
    const dayBars = m15.slice(-96);
    const dayHigh = dayBars.length > 0 ? Math.max(...dayBars.map((b) => b.high)) : this.bid + 0.002;
    const dayLow = dayBars.length > 0 ? Math.min(...dayBars.map((b) => b.low)) : this.bid - 0.002;

    const nearestSupport = snap.supports[snap.supports.length - 1] ?? this.bid - 0.0015;
    const nearestResistance = snap.resistances[0] ?? this.bid + 0.0015;

    const lastClosed = closedCandles[closedCandles.length - 1] ?? formingCandle;
    const candleBodyPips = lastClosed ? Math.round((Math.abs(lastClosed.close - lastClosed.open) / 0.0001) * 10) / 10 : 0;
    const upperWickPips = lastClosed
      ? Math.round(((lastClosed.high - Math.max(lastClosed.open, lastClosed.close)) / 0.0001) * 10) / 10
      : 0;
    const lowerWickPips = lastClosed
      ? Math.round(((Math.min(lastClosed.open, lastClosed.close) - lastClosed.low) / 0.0001) * 10) / 10
      : 0;

    const volWindowPips = (tfTarget: Timeframe, bars: number): number => {
      const list = this.getCandles(tfTarget).slice(-bars);
      if (list.length < 2) return snap.atr14Pips;
      const hi = Math.max(...list.map((c) => c.high));
      const lo = Math.min(...list.map((c) => c.low));
      return Math.round(((hi - lo) / 0.0001) * 10) / 10;
    };

    const dirRatio = (count: number): number => {
      const slice = closedCandles.slice(-count);
      if (slice.length === 0) return 0;
      const bull = slice.filter((c) => c.close >= c.open).length;
      return Math.round(((bull / slice.length) * 2 - 1) * 100);
    };

    const fv: QuantFeatureVector = {
      utcTimestamp: now.toISOString(),
      timeframe: tf,
      isFormingCandle: Boolean(formingCandle),
      bid: this.bid,
      ask: this.ask,
      spreadPips: this.spreadPips,
      atr14Pips: snap.atr14Pips,
      rsi14: snap.rsi14,
      adx14,
      ema9,
      ema21,
      ema50,
      ema200,
      macdLine: snap.macdLine,
      macdSignal: snap.macdSignal,
      macdHistogram: snap.macdHistogram,
      bollingerUpper: bb.upper,
      bollingerMiddle: bb.middle,
      bollingerLower: bb.lower,
      bollingerWidthPips,
      tickVwap,
      tickVolume: Math.round(lastVol),
      tickVolumeRatio,
      distDailyHighPips: Math.round(((dayHigh - this.bid) / 0.0001) * 10) / 10,
      distDailyLowPips: Math.round(((this.bid - dayLow) / 0.0001) * 10) / 10,
      distSupportPips: Math.round(((this.bid - nearestSupport) / 0.0001) * 10) / 10,
      distResistancePips: Math.round(((nearestResistance - this.bid) / 0.0001) * 10) / 10,
      candleBodyPips,
      upperWickPips,
      lowerWickPips,
      vol5mPips: volWindowPips('M5', 6),
      vol15mPips: volWindowPips('M15', 8),
      vol60mPips: volWindowPips('H1', 6),
      dirLast10: dirRatio(10),
      dirLast20: dirRatio(20),
      dirLast50: dirRatio(50),
      londonSessionActive: utcHour >= 7 && utcHour < 16,
      nySessionActive: utcHour >= 12 && utcHour < 21,
      dayOfWeekUtc: dayNames[now.getUTCDay()],
      ema9To50DistPips: Math.round(((ema9 - ema50) / 0.0001) * 10) / 10,
    };

    return fv;
  }

  public classifyDetailedRegime(tf: Timeframe = 'M15'): DetailedMarketRegime {
    const fv = this.computeQuantFeatures(tf);
    if (fv.atr14Pips > 19 || fv.spreadPips > 2.2) return 'Mercado Desordenado';
    if (fv.atr14Pips > 13.5 || fv.bollingerWidthPips > 34) return 'Alta Volatilidad';
    if (fv.atr14Pips < 4.5 && fv.adx14 < 16) return 'Baja Volatilidad';
    if (fv.adx14 >= 26 && Math.abs(fv.ema9To50DistPips) >= 4) return 'Tendencia Fuerte';
    if (fv.adx14 >= 18) return 'Tendencia Débil';
    return 'Mercado Lateral';
  }

  public computeStructuralValidationMetrics(tf: Timeframe = 'M15'): {
    candleClosedVerified: boolean;
    closedBarsCount: number;
    h1ClosedCount: number;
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
  } {
    const closedMain = this.getClosedCandles(tf);
    const closedH1 = this.getClosedCandles('H1');
    const candleClosedVerified = closedMain.length >= 35 && closedH1.length >= 25;

    const h1Closes = closedH1.map((c) => c.close);
    const h1Ema50Arr = calculateEMA(h1Closes, 50);
    const h1Close = round5(h1Closes[h1Closes.length - 1] ?? this.bid);
    const h1Ema50 = round5(h1Ema50Arr[h1Ema50Arr.length - 1] ?? this.bid);
    const h1CloseVsEma50Pips = Math.round(((h1Close - h1Ema50) / 0.0001) * 10) / 10;

    const mainCloses = closedMain.map((c) => c.close);
    const ema21Arr = calculateEMA(mainCloses, 21);
    const ema50Arr = calculateEMA(mainCloses, 50);
    const ema200Arr = calculateEMA(mainCloses, 200);
    const lastIdx = closedMain.length - 1;

    const m15Close = round5(mainCloses[lastIdx] ?? this.bid);
    const m15Ema21 = round5(ema21Arr[lastIdx] ?? this.bid);
    const m15Ema50 = round5(ema50Arr[lastIdx] ?? this.bid);
    const m15Ema200 = round5(ema200Arr[lastIdx] ?? this.bid);
    const m15CloseVsEma50Pips = Math.round(((m15Close - m15Ema50) / 0.0001) * 10) / 10;

    const slopeLookbackIdx = Math.max(0, lastIdx - 4);
    const ema50Prev = ema50Arr[slopeLookbackIdx] ?? m15Ema50;
    const ema50SlopePips = Math.round(((m15Ema50 - ema50Prev) / 0.0001) * 10) / 10;

    // 2-bar fractal swing pivots strictly on closed candles
    const pivotHighs: number[] = [];
    const pivotLows: number[] = [];
    const scanStart = Math.max(2, closedMain.length - 48);
    for (let i = scanStart; i < closedMain.length - 2; i += 1) {
      const b = closedMain[i];
      if (
        b.high > closedMain[i - 1].high &&
        b.high > closedMain[i - 2].high &&
        b.high >= closedMain[i + 1].high &&
        b.high >= closedMain[i + 2].high
      ) {
        pivotHighs.push(round5(b.high));
      }
      if (
        b.low < closedMain[i - 1].low &&
        b.low < closedMain[i - 2].low &&
        b.low <= closedMain[i + 1].low &&
        b.low <= closedMain[i + 2].low
      ) {
        pivotLows.push(round5(b.low));
      }
    }

    const lastTwoHighs = pivotHighs.slice(-2);
    const lastTwoLows = pivotLows.slice(-2);
    const recentClosedLow = closedMain.length >= 3 ? Math.min(...closedMain.slice(-3).map((c) => c.low)) : m15Close;
    const recentClosedHigh = closedMain.length >= 3 ? Math.max(...closedMain.slice(-3).map((c) => c.high)) : m15Close;

    const lowerHighConfirmed = lastTwoHighs.length === 2 && lastTwoHighs[1] < lastTwoHighs[0];
    const lowerLowConfirmed =
      (lastTwoLows.length === 2 && lastTwoLows[1] < lastTwoLows[0]) ||
      (lastTwoLows.length >= 1 && recentClosedLow < lastTwoLows[lastTwoLows.length - 1]);

    const higherHighConfirmed =
      (lastTwoHighs.length === 2 && lastTwoHighs[1] > lastTwoHighs[0]) ||
      (lastTwoHighs.length >= 1 && recentClosedHigh > lastTwoHighs[lastTwoHighs.length - 1]);
    const higherLowConfirmed = lastTwoLows.length === 2 && lastTwoLows[1] > lastTwoLows[0];

    // Breakout & retest detection on closed candles
    const structureRefSlice = closedMain.slice(-26, -5);
    const priorSupport =
      structureRefSlice.length > 0 ? round5(Math.min(...structureRefSlice.map((c) => c.low))) : null;
    const priorResistance =
      structureRefSlice.length > 0 ? round5(Math.max(...structureRefSlice.map((c) => c.high))) : null;

    const recentBars = closedMain.slice(-6);
    const retestBars = closedMain.slice(-4);
    const lastClosedBar = closedMain[lastIdx];

    const supportBreakConfirmed =
      priorSupport !== null &&
      recentBars.some((b) => b.close < priorSupport - 0.00003) &&
      m15Close < priorSupport;
    const bearishRetestConfirmed =
      supportBreakConfirmed &&
      priorSupport !== null &&
      Boolean(lastClosedBar) &&
      retestBars.some((b) => b.high >= Math.min(priorSupport, m15Ema21) - 0.00010) &&
      (lastClosedBar.close <= lastClosedBar.open || lastClosedBar.close < m15Ema21);

    const resistanceBreakConfirmed =
      priorResistance !== null &&
      recentBars.some((b) => b.close > priorResistance + 0.00003) &&
      m15Close > priorResistance;
    const bullishRetestConfirmed =
      resistanceBreakConfirmed &&
      priorResistance !== null &&
      Boolean(lastClosedBar) &&
      retestBars.some((b) => b.low <= Math.max(priorResistance, m15Ema21) + 0.00010) &&
      (lastClosedBar.close >= lastClosedBar.open || lastClosedBar.close > m15Ema21);

    return {
      candleClosedVerified,
      closedBarsCount: closedMain.length,
      h1ClosedCount: closedH1.length,
      h1Close,
      h1Ema50,
      h1CloseVsEma50Pips,
      m15Close,
      m15Ema21,
      m15Ema50,
      m15Ema200,
      m15CloseVsEma50Pips,
      ema50SlopePips,
      lowerHighConfirmed,
      lowerLowConfirmed,
      higherHighConfirmed,
      higherLowConfirmed,
      supportBreakConfirmed,
      bearishRetestConfirmed,
      resistanceBreakConfirmed,
      bullishRetestConfirmed,
      nearestBrokenSupport: supportBreakConfirmed ? priorSupport : null,
      nearestBrokenResistance: resistanceBreakConfirmed ? priorResistance : null,
    };
  }
}

export const marketEngine = new MarketEngine();
